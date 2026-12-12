// Smoke stage "phonecontrol": the phone controls the computer, against the PACKAGED engine, with no cloud.
// Like the continuity stage it starts a second engine from the same package (the computer, its own home) and
// plays the phone with the package's own phone protocol client (ui/phone/core/client.js) over the engine's
// phone pipe (phone.pipe.open / phone.pipe.in / live phone.pipe.out), the path the WebRTC data channel takes.
// The second engine runs its input layer in record mode (HIVEDESK_INPUT_RECORD): every call that reaches the
// computer control input (src/control/input.js createInput) is kept and read back with phone.input.recent.
// On a Linux runner with a display and xdotool the mode is 'tee-move': pointer moves also move the real pointer
// (clicks and typing stay recorded, so nothing is clicked or typed into the driver's own windows), and the stage
// reads the real pointer position back with xdotool.
//   pair      invite, handshake, the six words, Accept with status and notifications only (no phone.input)
//   denied    a touchpad move, a click and text from the phone are refused (not_granted) and nothing reaches input
//   granted   the person turns on "mouse and keyboard" for this phone; the phone is told; a touchpad move, a click
//             and typed text reach the input layer in that order, at the right point; the window lists the phone
//             as controlling (the indicator); a presentation "next slide" arrives as Page Down
//   real      (Linux with xdotool) an absolute move lands the real pointer where the input layer put it
//   notify    a phone notification shows on the computer (phone.alerts) with its text; an answer typed on the
//             computer reaches the phone
//   stop      the one tap disconnect on the computer turns the grant off and input is refused again
// Fails with the step that broke.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { startEngine, freePort } from '../lib/engine.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = 'oi do celular 42';

function wsClient(baseUrl, token) {
  const u = new URL(baseUrl);
  const ws = new globalThis.WebSocket(`ws://${u.host}/ws?t=${encodeURIComponent(token)}`);
  const pending = new Map();
  const live = new Set();
  let seq = 0;
  const opened = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the WebSocket of the second engine did not open')), 20000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('the WebSocket of the second engine failed')); });
  });
  ws.addEventListener('message', (e) => {
    let f;
    try { f = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8')); } catch { return; }
    if (f.kind === 'reply') {
      const p = pending.get(f.id);
      if (!p) return;
      pending.delete(f.id);
      if (f.ok) p.resolve(f.result); else p.reject(Object.assign(new Error(`${p.type}: ${f.error?.code}: ${f.error?.message}`), { code: f.error?.code }));
    } else if (f.kind === 'live') for (const fn of live) { try { fn(f.type, f.data || {}); } catch { /* listener */ } }
  });
  return {
    opened,
    command(type, data = {}) {
      const id = `s${++seq}`;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, type });
        ws.send(JSON.stringify({ kind: 'command', id, type, data }));
      });
    },
    onLive(fn) { live.add(fn); return () => live.delete(fn); },
    close() { try { ws.close(); } catch { /* closed */ } }
  };
}

function hasXdotool() {
  if (process.platform !== 'linux' || !process.env.DISPLAY || process.env.WAYLAND_DISPLAY) return false;
  try { execFileSync('xdotool', ['version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

export default async function stage(ctx) {
  const { log, fail } = ctx;
  if (typeof globalThis.WebSocket !== 'function') throw fail('this Node.js has no WebSocket (Node 22 or later is needed to drive the second engine)');
  const mod = async (rel) => {
    const inApp = path.join(ctx.app, rel);
    return import(pathToFileURL(fs.existsSync(inApp) ? inApp : path.join(ctx.repo, rel)).href);
  };
  const { PhoneClient } = await mod('ui/phone/core/client.js');
  const { readInviteHash, deriveInvite } = await mod('ui/phone/core/invite.js');
  const { newIdentityKey, deviceIdOf } = await mod('ui/phone/core/crypto.js');
  const { identityOf } = await mod('ui/phone/core/handshake.js');

  const real = hasXdotool();
  const detail = { steps: [], mode: real ? 'tee-move (real pointer too)' : 'recorded' };
  const step = (name, extra = {}) => { detail.steps.push({ name, ...extra }); log(`${name} ${JSON.stringify(extra)}`); };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-pcctl-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-pcctl-dir-'));
  const port = await freePort();
  const engine = startEngine({
    node: ctx.node, app: ctx.app, args: ['--no-download', '--no-open', '--yes', '--dir', project, '--port', String(port)],
    env: { ...process.env, HIVEDESK_HOME: home, HIVEDESK_INPUT_RECORD: real ? 'tee-move' : '1' }, logFile: path.join(ctx.out, 'engine-phonecontrol.log'), timeoutMs: 180000
  });
  let ws = null;
  let client = null;
  try {
    const appUrl = new URL(await engine.url);
    const token = appUrl.searchParams.get('t') || '';
    ws = wsClient(`${appUrl.protocol}//${appUrl.host}`, token);
    await ws.opened;
    const frames = [];
    ws.onLive((type, data) => { if (type === 'phone.input' || type === 'phone.alert') frames.push({ type, data }); });
    step('second engine up', { url: appUrl.host });

    // ---- pair with status and notifications, not the mouse and keyboard
    const inv = await ws.command('phone.invite.create');
    const { secret, pin } = readInviteHash(new URL(inv.url).hash);
    const d = await deriveInvite(secret);
    const { pipeId } = await ws.command('phone.pipe.open');
    let chain = Promise.resolve();
    const link = {
      send: (text) => { chain = chain.then(() => ws.command('phone.pipe.in', { pipeId, data: text })).catch((err) => log(`pipe in: ${err.message}`)); return true; },
      close: (reason) => { ws.command('phone.pipe.close', { pipeId, reason: String(reason || 'closed') }).catch(() => {}); },
      onmessage: null,
      onclose: null
    };
    ws.onLive((type, data) => {
      if (data.pipeId !== pipeId) return;
      if (type === 'phone.pipe.out') link.onmessage?.(data.data);
      else if (type === 'phone.pipe.closed') link.onclose?.(data.reason);
    });
    const k = await newIdentityKey();
    client = new PhoneClient({ identity: identityOf(k.alg, k.privateKey, k.publicRaw), deviceId: await deviceIdOf(k.alg, k.publicRaw), name: 'Smoke phone' });
    const downs = [];
    client.on('remote', (m) => downs.push(m));
    const pairing = await client.pair(link, { topicId: d.topicId, psk: d.psk, pin });
    let req = null;
    for (let i = 0; i < 100 && !req; i++) { req = (await ws.command('phone.status')).requests?.[0] || null; if (!req) await sleep(100); }
    if (!req) throw fail('the computer never showed the pairing request');
    if (req.sas && pairing.sas && JSON.stringify(req.sas) !== JSON.stringify(pairing.sas)) throw fail('the six words differ between the phone and the computer');
    const welcome = new Promise((resolve) => client.on('welcome', resolve));
    await ws.command('phone.pair.answer', { requestId: req.requestId, accept: true, sasMatches: true, grants: { 'phone.status': true, 'phone.alerts': true } });
    if (!(await pairing.decision).accepted) throw fail('the computer did not accept the phone');
    await Promise.race([welcome, sleep(15000).then(() => { throw fail('no welcome after Accept'); })]);
    const deviceId = req.device.deviceId;
    step('paired', { grants: client.grants });

    // ---- denied: no phone.input, nothing reaches the input layer
    const batch = [{ k: 'move', dx: 120, dy: 80 }, { k: 'click', b: 'left', n: 1 }, { k: 'text', text: TEXT }];
    const refused = await client.cmd('input', { events: batch }).then(() => null, (e) => e);
    if (!refused) throw fail('the phone moved the mouse without the "mouse and keyboard" permission');
    if (refused.code !== 'not_granted') throw fail(`input without the permission failed with ${refused.code}, not not_granted`, { message: refused.message });
    const before = (await ws.command('phone.input.recent', { n: 500 })).events || [];
    if (before.some((e) => ['move', 'click', 'type'].includes(e.k))) throw fail('input reached the computer although it was refused', { before });
    step('input refused without the permission', { code: refused.code });

    // ---- granted: the person turns it on, the phone is told
    await ws.command('phone.grants', { deviceId, grants: { 'phone.input': true } });
    for (let i = 0; i < 50 && !client.grants.includes('phone.input'); i++) await sleep(100);
    if (!client.grants.includes('phone.input')) throw fail('the phone was not told that it may use the mouse and keyboard', { grants: client.grants });
    const r = await client.cmd('input', { events: batch });
    if (r.applied !== 3) throw fail(`the computer applied ${r.applied} of 3 events`, r);
    await client.cmd('input', { events: [{ k: 'gesture', g: 'slide_next' }] });
    const events = ((await ws.command('phone.input.recent', { n: 500 })).events || []).filter((e) => e.k !== 'indicator');
    const seq = events.map((e) => e.k);
    const iMove = seq.indexOf('move');
    const move = events[iMove];
    const click = events[iMove + 1];
    const typed = events[iMove + 2];
    const next = events[iMove + 3];
    if (!move || !click || click.k !== 'click' || typed?.k !== 'type' || next?.k !== 'key') throw fail(`the input layer got ${seq.join(',')}, not move,click,type,key`, { events });
    if (click.x !== move.x || click.y !== move.y || click.button !== 'left' || click.double) throw fail('the click was not where the touchpad moved the pointer', { move, click });
    if (typed.text !== TEXT) throw fail(`the computer typed "${typed.text}", not "${TEXT}"`);
    if (next.key !== 'pagedown') throw fail(`next slide pressed ${next.key}, not pagedown`, next);
    const status = await ws.command('phone.input.status');
    const shown = status.active.find((a) => a.deviceId === deviceId);
    if (!shown) throw fail('the computer does not show which phone is controlling it', status);
    if (!frames.some((f) => f.type === 'phone.input' && f.data.active?.some((a) => a.deviceId === deviceId))) throw fail('no live phone.input frame for the window indicator');
    step('touchpad, click and text reach the input layer', { move: { x: move.x, y: move.y }, click: click.button, typed: typed.text, next: next.key, indicator: shown.name });

    // ---- real pointer (Linux runner with xdotool): an absolute move lands where the layer put it
    if (real) {
      await client.cmd('input', { events: [{ k: 'abs', x: 0.25, y: 0.3 }] });
      const last = ((await ws.command('phone.input.recent', { n: 20 })).events || []).filter((e) => e.k === 'move').pop();
      await sleep(300);
      const loc = String(execFileSync('xdotool', ['getmouselocation', '--shell'])).match(/X=(\d+)\s+Y=(\d+)/);
      const at = loc ? { x: Number(loc[1]), y: Number(loc[2]) } : null;
      if (!at || Math.abs(at.x - last.x) > 2 || Math.abs(at.y - last.y) > 2) throw fail('the real pointer is not where the phone put it', { want: last, at });
      step('real pointer moved', { at });
    } else step('real pointer not checked', { reason: 'no X display with xdotool on this runner: the recorded input layer was checked' });

    // ---- a phone notification on the computer, and an answer back
    const key = '0|com.whatsapp|42|null|10101';
    await client.cmd('alert.post', { key, app: 'WhatsApp', title: 'Ana', text: 'Chego as 8, pode ser?', canReply: true, at: Date.now() });
    const alerts = (await ws.command('phone.alerts')).alerts || [];
    const al = alerts.find((a) => a.key === key);
    if (!al || al.title !== 'Ana' || al.text !== 'Chego as 8, pode ser?' || al.deviceId !== deviceId) throw fail('the phone notification is not on the computer', { alerts });
    if (!frames.some((f) => f.type === 'phone.alert')) throw fail('no live phone.alert frame for the window');
    if (frames.some((f) => f.type === 'phone.alert' && JSON.stringify(f.data).includes('Chego'))) throw fail('a live frame carried the notification text');
    await ws.command('phone.alerts.reply', { deviceId, key, text: 'Pode sim' });
    for (let i = 0; i < 50 && !downs.some((m) => m.t === 'alert.reply'); i++) await sleep(100);
    const reply = downs.find((m) => m.t === 'alert.reply');
    if (!reply || reply.body.key !== key || reply.body.text !== 'Pode sim') throw fail('the answer typed on the computer did not reach the phone', { reply });
    step('phone notification shown and answered', { app: al.app, title: al.title });

    // ---- one tap disconnect
    await ws.command('phone.input.stop', { deviceId });
    for (let i = 0; i < 50 && client.grants.includes('phone.input'); i++) await sleep(100);
    const after = await client.cmd('input', { events: [{ k: 'click' }] }).then(() => null, (e) => e);
    if (!after || after.code !== 'not_granted') throw fail('input still works after the disconnect', { code: after?.code });
    step('disconnect stops input', { code: after.code });

    detail.ok = true;
    return { ok: true, detail };
  } finally {
    try { client?.close(); } catch { /* closed */ }
    ws?.close();
    await engine.stop().catch(() => {});
    for (const d of [home, project]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the runner cleans its temp */ } }
  }
}
