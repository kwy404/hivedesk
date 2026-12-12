// Phone remote plug-in (docs/1.0/protocol/phone.md). The engine calls the default export with
//   { bus, server, home, p2p?, run, hostName?, now? }
// and gets back { hub, port, close() }; `port` is the remote desktop port for phone sessions
// (src/phone/port.js), to give src/remote/ through combinePorts. Every phone.* command is for the
// local person only (spec local: true, and the handler checks the origin again). Live frames carry
// no content: the window pulls with phone.status, except the pipe frames, which go to one window only.

import path from 'node:path';
import { AuditLog } from '../p2p/audit.js';
import { PhoneHub, PhoneError } from './hub.js';
import { PhonePipeHub } from './pipe.js';
import { createPhonePort, combinePorts } from './port.js';
import { createPhoneInput, recordingBackend, mediaCommand } from './input.js';
import { PhoneAlerts } from './alerts.js';
import { createAdb } from './adb.js';
import { createEveryday } from './everyday.js';

export const COMMANDS = ['phone.status', 'phone.invite.create', 'phone.invite.cancel', 'phone.pair.answer', 'phone.grants', 'phone.revoke', 'phone.listen', 'phone.pipe.open', 'phone.pipe.in', 'phone.pipe.close',
  'phone.input.status', 'phone.input.stop', 'phone.input.resume', 'phone.input.recent', 'phone.alerts', 'phone.alerts.reply', 'phone.alerts.dismiss',
  'phone.adb.status', 'phone.adb.pair', 'phone.adb.connect', 'phone.adb.disconnect', 'phone.adb.screen', 'phone.adb.tap', 'phone.adb.swipe', 'phone.adb.text', 'phone.adb.key', 'phone.adb.push', 'phone.adb.mirror'];

/**
 * The input layer for phone control: the computer control input (src/control/input.js) on the real mouse and
 * keyboard, or a recording of every call when HIVEDESK_INPUT_RECORD is set ('1': record only, 'tee': record and
 * move the real pointer too; the smoke test checks what reached the input layer this way).
 */
async function phoneInputLayer(ctx) {
  const mode = String(ctx.inputRecord ?? process.env.HIVEDESK_INPUT_RECORD ?? '').toLowerCase();
  const recordOn = mode === '1' || mode === 'true' || mode.startsWith('tee');
  const control = await import('../control/input.js');
  const screen = await import('../control/screen.js');
  let rec = null;
  const makeInput = ctx.makeInput || (() => {
    const text = 'A phone is controlling this computer. Esc stops it.';
    if (!recordOn) return control.createInput({ indicatorText: text });
    let real = null;
    if (mode.startsWith('tee')) {
      try {
        const platform = process.platform;
        real = platform === 'win32' ? control.windowsBackend({}) : platform === 'darwin' ? control.macBackend({}) : control.linuxBackend({});
      } catch { real = null; }
    }
    rec = recordingBackend({ real, only: mode === 'tee-move' ? ['move', 'cursor'] : null });
    return control.createInput({ backend: rec, indicatorText: text });
  });
  const run = (cmd, args) => new Promise((resolve, reject) => {
    import('node:child_process').then(({ execFile }) => execFile(cmd, args, { timeout: 5000, windowsHide: true }, (e) => (e ? reject(e) : resolve())));
  });
  const media = async (m) => {
    if (rec) { rec.log.push({ k: 'media', m, at: Date.now() }); if (mode !== 'tee') return; }
    const c = mediaCommand(m, { wayland: screen.isWayland?.(process.env) });
    if (!c) throw Object.assign(new Error('media keys are not available here'), { code: 'unsupported' });
    await run(c.cmd, c.args);
  };
  return { makeInput, media, displays: () => (recordOn && !mode.startsWith('tee') ? Promise.resolve([{ x: 0, y: 0, width: 1920, height: 1080, primary: true }]) : screen.listDisplays()), recorded: recordOn ? () => rec?.log || [] : null, record: () => rec };
}

/**
 * @param {{ bus: any, server: { command: Function }, home: string, p2p?: any, run: (type: string, data: object) => Promise<any>,
 *   hostName?: () => string, now?: () => number, hubOptions?: object,
 *   ai?: { status?: () => Promise<object>, chat: (o: { messages, signal, onToken, options }) => Promise<{ text: string }>, image?: (o: { prompt, signal }) => Promise<object> } }} ctx
 *   ai: the computer's model for plain chat from the Android app (src/phone/ai.js); without it ai.chat answers no_model.
 *   sync: chats, settings and files shared with the phone (src/sync/index.js); without it sync.* answers old_desktop.
 */
export default async function registerPhone(ctx) {
  const { bus, server, home } = ctx;
  if (typeof ctx.run !== 'function') throw new Error('phone: the engine must pass run(type, data) for the commands a phone may start');
  // One audit chain per home: the p2p node's when the control plane is there, else our own.
  let own = null;
  const audit = (entry) => {
    const node = ctx.p2p?.node?.();
    if (node?._audit) return node._audit(entry);
    own ??= new AuditLog({ dir: path.join(home, 'audit'), now: ctx.now });
    return own.append(entry);
  };
  const peerId = () => {
    try { return ctx.p2p?.started ? ctx.p2p.node().info().peerId : null; } catch { return null; }
  };
  // The phone as mouse and keyboard, and the phone's notifications on this computer.
  let hubRef = null;
  const layer = await phoneInputLayer(ctx).catch(() => null);
  let overlay = null;
  const laser = async (p) => {
    bus.live?.('phone.laser', { x: p.x, y: p.y, on: p.on });
    layer?.record()?.log.push({ k: 'laser', x: p.x, y: p.y, on: p.on, at: Date.now() });
    if (!layer || layer.recorded) return;
    try {
      overlay ??= (await import('../live/overlay.js')).createOverlay({});
      if (!(await overlay.available())) return;
      if (p.on) overlay.draw([{ t: 'circle', x: p.x, y: p.y, r: 14 }]); else overlay.clear();
    } catch { /* no overlay here: the window shows the dot */ }
  };
  const input = layer ? createPhoneInput({
    makeInput: layer.makeInput, displays: layer.displays, media: layer.media, recorded: layer.recorded, laser,
    live: (type, data) => bus.live?.(type, data),
    onPaused: (deviceId, reason) => hubRef?.sendTo(deviceId, 'input.state', { paused: true, reason })
  }) : null;
  const alerts = new PhoneAlerts({ send: (deviceId, type, body) => hubRef?.sendTo(deviceId, type, body) || 0 });
  let alertVersion = 0;
  alerts.on('changed', (c) => bus.live?.('phone.alert', { v: ++alertVersion, deviceId: c.deviceId, kind: c.kind }));
  const adb = ctx.adb || createAdb();

  const hub = new PhoneHub({
    home, run: ctx.run, state: () => bus.state, audit, now: ctx.now, peerId,
    hostName: ctx.hostName || (() => 'hivedesk'), ai: ctx.ai || null, sync: ctx.sync || null, input, alerts, ...(ctx.hubOptions || {})
  });
  hubRef = hub;
  // Chirp, routines and markets for the Android app: their ops and live frames (src/phone/everyday.js).
  hub.everyday = createEveryday({ hub, run: ctx.run, onLive: bus.onLive ? (fn) => bus.onLive(fn) : null, now: ctx.now });
  await hub.start();
  ctx.sync?.attachPhone?.(hub);
  const pipes = new PhonePipeHub();
  const port = createPhonePort(hub, { localPeerId: () => peerId() || 'local', now: ctx.now });

  let version = 0;
  hub.on('changed', () => bus.live?.('phone.changed', { v: ++version }));
  const offBus = bus.on?.((event) => hub.onEvent(event));

  const local = (fn) => async (d, client, c) => {
    if (c?.origin && c.origin.kind !== 'user') throw new PhoneError('forbidden', 'phone commands are for the person at this computer');
    return fn(d || {}, client);
  };
  const cmd = (name, fn) => server.command(name, local(fn), { local: true });

  cmd('phone.status', () => ({ phones: hub.phones(), requests: hub.pairRequests(), invites: [...hub.invites.values()].filter((i) => !i.used).map((i) => ({ inviteId: i.id, expiresAt: new Date(i.expiresAt).toISOString() })), sessions: [...hub.sessions.values()].filter((r) => r.accepted).map((r) => ({ deviceId: r.deviceId, sessionId: r.id, expiresAt: new Date(r.expiresAt).toISOString() })) }));
  cmd('phone.invite.create', () => hub.createInvite());
  cmd('phone.invite.cancel', (d) => ({ cancelled: hub.cancelInvite(String(d.inviteId || '')) }));
  cmd('phone.pair.answer', (d) => hub.answerPair(String(d.requestId || ''), { accept: d.accept === true, sasMatches: d.sasMatches, grants: d.grants }));
  cmd('phone.grants', (d) => ({ phone: hub.setGrants(String(d.deviceId || ''), d.grants) }));
  cmd('phone.revoke', (d) => hub.revoke(String(d.deviceId || '')));
  cmd('phone.listen', () => hub.listenKeys());
  cmd('phone.pipe.open', (d, client) => {
    const conn = pipes.open(client);
    hub.accept(conn);
    return { pipeId: conn.pipeId };
  });
  cmd('phone.pipe.in', (d, client) => {
    pipes.input(client, d.pipeId, d.data);
    return undefined;
  });
  cmd('phone.pipe.close', (d, client) => {
    pipes.remoteClosed(client, d.pipeId, typeof d.reason === 'string' ? d.reason : undefined);
    return {};
  });

  // The phone as mouse and keyboard: who is controlling now, the one tap disconnect, resume after Esc.
  const needInput = () => { if (!input) throw new PhoneError('unsupported', 'phone control is not available on this computer'); return input; };
  cmd('phone.input.status', () => ({ ...(input ? input.status() : { active: [] }), available: !!input }));
  cmd('phone.input.stop', (d) => {
    const deviceId = String(d.deviceId || '');
    const r = needInput().stop(deviceId);
    // Disconnect: the phone keeps its pairing but loses the mouse and keyboard until it is allowed again.
    if (d.revoke !== false && hub.store.get(deviceId)) hub.setGrants(deviceId, { 'phone.input': false });
    hub._audit('phone.input.stopped', { deviceId });
    return r;
  });
  cmd('phone.input.resume', (d) => {
    const deviceId = String(d.deviceId || '');
    const r = needInput().resume(deviceId);
    if (r.resumed) hub.sendTo(deviceId, 'input.state', { paused: false });
    return r;
  });
  cmd('phone.input.recent', (d) => ({ events: needInput().recent(Number(d.n) || 100) }));
  // The phone's notifications here
  cmd('phone.alerts', (d) => ({ alerts: alerts.list(typeof d.deviceId === 'string' ? d.deviceId : null) }));
  cmd('phone.alerts.reply', (d) => {
    const r = alerts.reply(String(d.deviceId || ''), String(d.key || ''), d.text);
    hub._audit('phone.alert.reply', { deviceId: String(d.deviceId || ''), chars: String(d.text || '').length });
    return r;
  });
  cmd('phone.alerts.dismiss', (d) => alerts.dismiss(String(d.deviceId || ''), String(d.key || '')));
  // The computer controls the phone through Android's debugging bridge (src/phone/adb.js)
  const adbCall = (fn) => async (d) => {
    try { return await fn(d); } catch (e) { throw new PhoneError(typeof e.code === 'string' ? e.code : 'adb_failed', e.message); }
  };
  cmd('phone.adb.status', adbCall(() => adb.status()));
  cmd('phone.adb.pair', adbCall((d) => adb.pair(d.address, d.code)));
  cmd('phone.adb.connect', adbCall((d) => adb.connect(d.address)));
  cmd('phone.adb.disconnect', adbCall((d) => adb.disconnect(d.address)));
  cmd('phone.adb.screen', adbCall(async (d) => { const s = await adb.screen(d.serial); return { width: s.width, height: s.height, png: s.png.toString('base64') }; }));
  cmd('phone.adb.tap', adbCall((d) => adb.tap(d.serial, Number(d.x), Number(d.y))));
  cmd('phone.adb.swipe', adbCall((d) => adb.swipe(d.serial, Number(d.x1), Number(d.y1), Number(d.x2), Number(d.y2), d.ms)));
  cmd('phone.adb.text', adbCall((d) => adb.text(d.serial, d.text)));
  cmd('phone.adb.key', adbCall((d) => adb.key(d.serial, d.key)));
  cmd('phone.adb.push', adbCall((d) => adb.push(d.serial, d.path)));
  cmd('phone.adb.mirror', adbCall((d) => adb.scrcpy(d.serial)));

  return {
    hub,
    port,
    pipes,
    input,
    alerts,
    adb,
    combine: (p2pPort) => combinePorts(p2pPort, port),
    async close() {
      offBus?.();
      hub.everyday?.close();
      input?.close();
      adb.close();
      try { overlay?.close(); } catch { /* closing */ }
      await hub.close();
    }
  };
}

export { combinePorts, createPhonePort };
