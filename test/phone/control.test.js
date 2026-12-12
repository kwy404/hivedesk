// The phone and the computer controlling each other: the phone as touchpad, keyboard, air mouse and presentation
// remote (src/phone/input.js through the computer control input layer), its notifications on the computer
// (src/phone/alerts.js), the grant per phone and the one tap disconnect, and the computer controlling the phone
// through adb (src/phone/adb.js) with a fake adb.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import registerPhone from '../../src/phone/index.js';
import { createInput } from '../../src/control/input.js';
import { normalizeEvents, gestureKeys, mediaCommand, recordingBackend, createPhoneInput } from '../../src/phone/input.js';
import { cleanAlert, PhoneAlerts } from '../../src/phone/alerts.js';
import { parseDevices, adbText, cleanHostPort, createAdb } from '../../src/phone/adb.js';
import { PhoneClient } from '../../ui/phone/core/client.js';
import { readInviteHash, deriveInvite } from '../../ui/phone/core/invite.js';
import { GRANT_NAMES, OPS } from '../../ui/phone/core/grants.js';
import { messageSpec } from '../../ui/phone/core/messages.js';
import { linkPair, phoneIdentity, until } from './helpers.js';

describe('phone input, pure parts', () => {
  it('cleans a batch: known kinds, bounded numbers, cut strings', () => {
    const out = normalizeEvents([
      { k: 'move', dx: 99999, dy: -3 }, { k: 'abs', x: 2, y: -1 }, { k: 'click', b: 'evil', n: 3 }, { k: 'btn', b: 'right' },
      { k: 'wheel', dx: 0.4, dy: -900 }, { k: 'key', combo: 'ctrl+c' }, { k: 'text', text: 'x'.repeat(5000) }, { k: 'gesture', g: 'rm -rf' },
      { k: 'media', m: 'mute' }, { k: 'laser', x: 0.5, y: 0.5 }, { k: 'nope' }, null
    ]);
    expect(out).toEqual([
      { k: 'move', dx: 4000, dy: -3 }, { k: 'abs', x: 1, y: 0, d: 0 }, { k: 'click', b: 'left', n: 1 },
      { k: 'wheel', dx: 0, dy: -50 }, { k: 'key', combo: 'ctrl+c' }, { k: 'text', text: 'x'.repeat(4000) },
      { k: 'media', m: 'mute' }, { k: 'laser', x: 0.5, y: 0.5, on: true }
    ]);
    expect(normalizeEvents(Array(300).fill({ k: 'click' }))).toHaveLength(200);
  });

  it('maps gestures and presentation keys per system', () => {
    expect(gestureKeys('back', 'win32')).toBe('alt+left');
    expect(gestureKeys('back', 'darwin')).toBe('meta+bracketleft');
    expect(gestureKeys('apps', 'win32')).toBe('meta+tab');
    expect(gestureKeys('desktop_right', 'darwin')).toBe('ctrl+right');
    expect(gestureKeys('desktop_left', 'linux')).toBe('ctrl+alt+left');
    expect(gestureKeys('slide_next', 'linux')).toBe('pagedown');
    expect(gestureKeys('slide_start', 'win32')).toBe('f5');
    expect(gestureKeys('nothing')).toBe(null);
    expect(mediaCommand('volume_up', { platform: 'linux' })).toEqual({ cmd: 'xdotool', args: ['key', 'XF86AudioRaiseVolume'] });
    expect(mediaCommand('mute', { platform: 'win32' }).args.at(-1)).toMatch(/\[char\]173/);
    expect(mediaCommand('play_pause', { platform: 'darwin' }).args.at(-1)).toBe('16');
    expect(mediaCommand('mute', { platform: 'linux', wayland: true })).toBe(null);
  });
});

describe('phone input through the control layer', () => {
  const setup = (o = {}) => {
    const rec = recordingBackend({ width: 1000, height: 800 });
    const input = createInput({ backend: rec });
    const live = [];
    const paused = [];
    const pi = createPhoneInput({
      makeInput: () => input, platform: 'win32', displays: async () => [{ x: 0, y: 0, width: 1000, height: 800, primary: true }],
      live: (t, d) => live.push({ t, d }), onPaused: (id, reason) => paused.push({ id, reason }), media: async (m) => rec.log.push({ k: 'media', m }), recorded: () => rec.log, ...o
    });
    return { rec, input, pi, live, paused };
  };

  it('moves from the cursor, clicks, drags, scrolls, types, presses keys and gestures', async () => {
    const { rec, pi, live } = setup();
    const r = await pi.apply('ph1', 'Pixel', [
      { k: 'move', dx: 30, dy: -20 }, { k: 'click', b: 'left', n: 1 }, { k: 'click', b: 'right' },
      { k: 'btn', b: 'left', down: true }, { k: 'move', dx: 10, dy: 0 }, { k: 'btn', b: 'left', down: false },
      { k: 'wheel', dx: 0, dy: 3 }, { k: 'text', text: 'Olá mundo' }, { k: 'key', combo: 'ctrl+s' }, { k: 'gesture', g: 'apps' },
      { k: 'key', combo: 'ctrl+alt+delete' }, { k: 'media', m: 'volume_up' }, { k: 'move', dx: 99999, dy: 99999 }
    ]);
    expect(r.applied).toBe(12);
    const got = rec.log.filter((e) => e.k !== 'indicator').map(({ at, ...e }) => e);
    expect(got).toEqual([
      { k: 'move', x: 530, y: 380 }, { k: 'click', x: 530, y: 380, button: 'left', double: false }, { k: 'click', x: 530, y: 380, button: 'right', double: false },
      { k: 'button', x: 530, y: 380, button: 'left', down: true }, { k: 'move', x: 540, y: 380 }, { k: 'button', x: 540, y: 380, button: 'left', down: false },
      { k: 'scroll', dx: 0, dy: 3 }, { k: 'type', text: 'Olá mundo' }, { k: 'key', mods: ['ctrl'], key: 's' }, { k: 'key', mods: ['meta'], key: 'tab' },
      { k: 'media', m: 'volume_up' }, { k: 'move', x: 999, y: 799 }
    ]);
    // the "controlling" bar went on and the window was told who controls
    expect(rec.log.some((e) => e.k === 'indicator' && e.on)).toBe(true);
    expect(live[0]).toEqual({ t: 'phone.input', d: { active: [expect.objectContaining({ deviceId: 'ph1', name: 'Pixel', paused: false })] } });
  });

  it('an absolute point maps to the display; the laser goes to the overlay callback', async () => {
    const lasers = [];
    const { rec, pi } = setup({ laser: (p) => lasers.push(p) });
    await pi.apply('ph1', 'Pixel', [{ k: 'abs', x: 0.5, y: 1 }, { k: 'laser', x: 0, y: 0 }]);
    expect(rec.log.find((e) => e.k === 'move')).toMatchObject({ x: 500, y: 799 });
    expect(lasers).toEqual([{ x: 0, y: 0, on: true, deviceId: 'ph1' }]);
  });

  it('the stop key at the computer pauses the phone until the person resumes it; stop lets go of a held button', async () => {
    const { rec, input, pi, paused } = setup();
    await pi.apply('ph1', 'Pixel', [{ k: 'move', dx: 1, dy: 1 }]);
    rec.events.emit('stop', 'esc');
    expect(paused).toEqual([{ id: 'ph1', reason: 'esc' }]);
    expect(await pi.apply('ph1', 'Pixel', [{ k: 'click' }])).toMatchObject({ applied: 0, paused: true });
    expect(pi.resume('ph1')).toEqual({ resumed: true });
    await pi.apply('ph1', 'Pixel', [{ k: 'btn', b: 'left', down: true }]);
    pi.stop('ph1');
    await new Promise((r) => setTimeout(r, 0));
    expect(rec.log.filter((e) => e.k === 'button').map((e) => e.down)).toEqual([true, false]);
    expect(pi.status().active).toEqual([]);
    input.close();
  });
});

describe('alerts and adb, pure parts', () => {
  it('cleans and keeps notifications, answers only answerable ones', () => {
    expect(cleanAlert({ title: 'x' })).toBe(null);
    const sent = [];
    const a = new PhoneAlerts({ send: (id, t, b) => { sent.push({ id, t, b }); return 1; } });
    a.post('ph1', 'Pixel', { key: 'k1', app: 'WhatsApp', title: 'Ana\u0007', text: 'Chego as 8', canReply: true, at: 2 });
    a.post('ph1', 'Pixel', { key: 'k2', app: 'Banco', title: 'Codigo', text: '123456', at: 3 });
    expect(a.list().map((x) => x.key)).toEqual(['k2', 'k1']);
    expect(a.list()[1].title).toBe('Ana');
    expect(() => a.reply('ph1', 'k2', 'oi')).toThrow(/cannot be answered/);
    expect(a.reply('ph1', 'k1', 'Ok, te espero')).toEqual({ sent: true });
    expect(sent).toEqual([{ id: 'ph1', t: 'alert.reply', b: { key: 'k1', text: 'Ok, te espero' } }]);
    a.dismiss('ph1', 'k2');
    expect(a.list().map((x) => x.key)).toEqual(['k1']);
    a.forget('ph1');
    expect(a.list()).toEqual([]);
  });

  it('parses adb devices, escapes typed text, checks addresses', () => {
    const list = parseDevices('List of devices attached\nR58M123ABC device usb:1-1 product:a52 model:SM_A525F device:a52q transport_id:2\n192.168.0.20:5555 unauthorized transport_id:3\nemulator-5554 offline\n\n');
    expect(list).toEqual([
      expect.objectContaining({ serial: 'R58M123ABC', state: 'device', model: 'SM A525F', wireless: false }),
      expect.objectContaining({ serial: '192.168.0.20:5555', state: 'unauthorized', wireless: true }),
      expect.objectContaining({ serial: 'emulator-5554', state: 'offline' })
    ]);
    expect(adbText('ola mundo & (teste)')).toBe('ola%smundo%s\\&%s\\(teste\\)');
    expect(adbText('olá')).toBe(null);
    expect(cleanHostPort('192.168.0.20:37099')).toBe('192.168.0.20:37099');
    expect(cleanHostPort('evil; rm -rf /:1')).toBe(null);
  });

  it('runs adb with fixed arguments: tap, text, key, screen, scrcpy missing', async () => {
    const calls = [];
    const png = Buffer.alloc(40);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(1080, 16);
    png.writeUInt32BE(2400, 20);
    const adb = createAdb({
      env: { PATH: '', HIVEDESK_ADB: '/fake/adb' }, platform: 'linux', exists: (p) => p === '/fake/adb',
      run: async (cmd, args, o = {}) => { calls.push([cmd, ...args]); if (args.includes('screencap')) return { stdout: o.binary ? png : '' }; if (args[0] === 'devices') return { stdout: 'List of devices attached\nabc device model:Pixel_8\n' }; return { stdout: '' }; }
    });
    expect(await adb.status()).toMatchObject({ adb: true, scrcpy: false, devices: [{ serial: 'abc', model: 'Pixel 8' }] });
    await adb.tap('abc', 100.4, 200);
    await adb.text('abc', 'oi tudo bem');
    await adb.key('abc', 'home');
    expect(await adb.screen('abc')).toMatchObject({ width: 1080, height: 2400 });
    await expect(adb.tap('abc; reboot', 1, 1)).rejects.toMatchObject({ code: 'bad_request' });
    await expect(adb.key('abc', 'format_disk')).rejects.toMatchObject({ code: 'bad_key' });
    expect(() => adb.scrcpy('abc')).toThrow(/scrcpy/);
    expect(calls.slice(1, 5)).toEqual([
      ['/fake/adb', '-s', 'abc', 'shell', 'input', 'tap', '100', '200'],
      ['/fake/adb', '-s', 'abc', 'shell', 'input', 'text', 'oi%studo%sbem'],
      ['/fake/adb', '-s', 'abc', 'shell', 'input', 'keyevent', '3'],
      ['/fake/adb', '-s', 'abc', 'exec-out', 'screencap', '-p']
    ]);
    const none = createAdb({ env: { PATH: '' }, platform: 'linux', exists: () => false });
    expect(await none.status()).toMatchObject({ adb: false, devices: [] });
  });
});

describe('a paired phone controls the computer, by grant', () => {
  let phone;
  let home;
  const frames = [];
  const handlers = new Map();
  const bus = { state: {}, live: (type, data) => frames.push({ type, data }), on: () => () => {} };
  const server = { command: (name, fn) => handlers.set(name, fn), route: () => {} };
  const cmd = (name, data = {}) => handlers.get(name)(data, null, { origin: { kind: 'user' } });

  beforeAll(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'hivedesk-phonectl-'));
    phone = await registerPhone({ bus, server, home, run: async () => ({}), hostName: () => 'Studio PC', hubOptions: { handshakesPerMinute: 1000 }, inputRecord: '1' });
  });
  afterAll(async () => { await phone?.close(); fs.rmSync(home, { recursive: true, force: true }); });

  async function pair(grants) {
    const id = await phoneIdentity('ed25519');
    const inv = await phone.hub.createInvite();
    const { secret, pin } = readInviteHash(new URL(inv.url).hash);
    const d = await deriveInvite(secret);
    const { conn, link } = linkPair();
    phone.hub.accept(conn);
    const client = new PhoneClient({ identity: id.identity, deviceId: id.deviceId, name: 'Pixel 9' });
    const r = await client.pair(link, { topicId: d.topicId, psk: d.psk, pin });
    const req = await until(() => phone.hub.pairRequests().find((x) => x.device.deviceId === id.deviceId));
    const welcome = new Promise((res) => client.on('welcome', res));
    phone.hub.answerPair(req.requestId, { accept: true, sasMatches: true, grants: Object.fromEntries(GRANT_NAMES.map((n) => [n, n === 'phone.status' || grants.includes(n)])) });
    await r.decision;
    await welcome;
    return { client, deviceId: id.deviceId };
  }

  it('the new grants, operations and messages exist', () => {
    expect(GRANT_NAMES).toEqual(expect.arrayContaining(['phone.input', 'phone.alerts']));
    expect(OPS.input.grant).toBe('phone.input');
    expect(OPS['alert.post'].grant).toBe('phone.alerts');
    for (const t of ['input.state', 'alert.reply', 'alert.dismiss']) expect(messageSpec(t)?.down).toBe(true);
  });

  it('without phone.input the phone cannot move the mouse; with it, moves, clicks and text reach the input layer', async () => {
    const denied = await pair([]);
    await expect(denied.client.cmd('input', { events: [{ k: 'move', dx: 5, dy: 5 }, { k: 'click' }] })).rejects.toMatchObject({ code: 'not_granted' });
    await expect(denied.client.cmd('alert.post', { key: 'k', title: 'x' })).rejects.toMatchObject({ code: 'not_granted' });
    expect((await cmd('phone.input.recent')).events.filter((e) => e.k !== 'indicator')).toEqual([]);
    denied.client.close();

    const { client, deviceId } = await pair(['phone.input', 'phone.alerts']);
    const r = await client.cmd('input', { events: [{ k: 'move', dx: 40, dy: 10 }, { k: 'click', b: 'left' }, { k: 'text', text: 'oi do celular' }] });
    expect(r.applied).toBe(3);
    const kinds = (await cmd('phone.input.recent')).events.map((e) => e.k).filter((k) => k !== 'indicator');
    expect(kinds).toEqual(['move', 'click', 'type']);
    expect((await cmd('phone.input.status')).active).toEqual([expect.objectContaining({ deviceId, name: 'Pixel 9' })]);
    expect(frames.some((f) => f.type === 'phone.input' && f.data.active.length === 1)).toBe(true);

    // its notification shows on the computer, and an answer goes back
    const replies = [];
    client.on('remote', (m) => { if (m.t === 'alert.reply') replies.push(m.body); });
    await client.cmd('alert.post', { key: '0|com.whatsapp|1', app: 'WhatsApp', title: 'Ana', text: 'Chego as 8', canReply: true });
    const { alerts } = await cmd('phone.alerts');
    expect(alerts).toEqual([expect.objectContaining({ title: 'Ana', text: 'Chego as 8', phone: 'Pixel 9', deviceId })]);
    expect(frames.some((f) => f.type === 'phone.alert' && !('text' in f.data))).toBe(true);
    await cmd('phone.alerts.reply', { deviceId, key: '0|com.whatsapp|1', text: 'Ok' });
    await until(() => replies.length);
    expect(replies[0]).toEqual({ key: '0|com.whatsapp|1', text: 'Ok' });

    // one tap disconnect at the computer: the grant goes off and input is refused again
    await cmd('phone.input.stop', { deviceId });
    expect((await cmd('phone.input.status')).active).toEqual([]);
    await until(() => !client.grants.includes('phone.input'));
    await expect(client.cmd('input', { events: [{ k: 'click' }] })).rejects.toMatchObject({ code: 'not_granted' });
    // turning alerts off forgets the phone's notifications
    phone.hub.setGrants(deviceId, { 'phone.alerts': false });
    expect((await cmd('phone.alerts')).alerts).toEqual([]);
    client.close();
  });
});
