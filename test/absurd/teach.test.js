// Watch me and learn: recorded clicks and keys become steps with variables, a click is found again by its
// picture after the button moved, irreversible steps wait for a yes, and the OS recorders' parsers.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createTeach, eventsToSteps, varName, fill } from '../../src/absurd/teach.js';
import { findTemplate } from '../../src/absurd/match.js';
import { parseXmodmap, keysymToKey, xinputParser, vkToKey, helperLine, macKey, recorderSupport, createRecorder } from '../../src/absurd/recorder.js';
import { itemStore } from '../../src/absurd/common.js';
import { encodePng, decodePng, cropImage } from '../../src/control/png.js';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const store = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-tw-')); homes.push(d); return itemStore(d, 'teach', 'tw'); };

/** A 640 x 400 screen with two "buttons": a striped one and a checkered one, at the given places. */
function screen(btnA, btnB) {
  const W = 640, H = 400;
  const data = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; data[i] = 230; data[i + 1] = 232; data[i + 2] = 236; }
  const box = (bx, by, fn) => { for (let y = 0; y < 50; y++) for (let x = 0; x < 110; x++) { const i = ((by + y) * W + bx + x) * 3; const c = fn(x, y); data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; } };
  box(btnA.x, btnA.y, (x, y) => (Math.floor(x / 9) % 2 ? [30, 90, 200] : [250, 250, 250]).map((v) => (y < 4 || y > 45 ? 20 : v)));
  box(btnB.x, btnB.y, (x, y) => ((Math.floor(x / 12) + Math.floor(y / 12)) % 2 ? [200, 40, 40] : [20, 20, 20]));
  return { png: encodePng({ width: W, height: H, channels: 3, data }), width: W, height: H };
}

function fakeInput() {
  const log = [];
  const stopFns = [];
  return { log, stopFns, make: () => ({ click: async (x, y, o) => log.push(['click', x, y, o?.button]), type: async (t) => log.push(['type', t]), key: async (k) => log.push(['key', k]), onStop: (fn) => { stopFns.push(fn); return () => {}; }, release() {} }) };
}

describe('steps and names', () => {
  it('joins typed keys, keeps special keys and merges double clicks', () => {
    const s = eventsToSteps([
      { t: 'click', x: 10, y: 10, at: 0 }, { t: 'click', x: 11, y: 10, at: 200 },
      { t: 'key', key: 'h', at: 300 }, { t: 'key', key: 'x', at: 310 }, { t: 'key', key: 'backspace', at: 320 }, { t: 'key', key: 'i', at: 330 },
      { t: 'key', key: 'enter', at: 400 }, { t: 'click', x: 50, y: 60, at: 2000 }]);
    expect(s.map((x) => x.kind)).toEqual(['click', 'type', 'key', 'click']);
    expect(s[0].double).toBe(true);
    expect(s[1].text).toBe('hi');
    expect(varName('Nome do Cliente', new Set())).toBe('nome_do_cliente');
    expect(fill('Hi {name}, {x}', { name: 'Ana' })).toBe('Hi Ana, {x}');
  });

  it('finds a button by its picture after it moved', () => {
    const a = screen({ x: 60, y: 80 }, { x: 400, y: 250 });
    const b = screen({ x: 300, y: 200 }, { x: 40, y: 40 });
    const tpl = cropImage(decodePng(a.png), { x: 60 + 55 - 70, y: 80 + 25 - 45, w: 140, h: 90 });
    const m = findTemplate(decodePng(b.png), tpl);
    expect(m.score).toBeGreaterThan(0.9);
    expect(Math.abs(m.x + m.w / 2 - (300 + 55))).toBeLessThanOrEqual(2);
    expect(Math.abs(m.y + m.h / 2 - (200 + 25))).toBeLessThanOrEqual(2);
    // a flat picture cannot be found reliably
    expect(findTemplate(decodePng(b.png), { width: 30, height: 30, channels: 3, data: Buffer.alloc(2700, 128) })).toBeNull();
  });
});

describe('watch me and learn', () => {
  it('records, builds a workflow with a variable, and repeats it on a changed screen with confirmation', async () => {
    const s = store();
    let cur = screen({ x: 60, y: 80 }, { x: 400, y: 250 });
    const inp = fakeInput();
    const live = [];
    const vision = { status: () => ({ ready: true }), ask: async ({ prompt }) => ({ text: /clicked/.test(prompt) ? (inp.log.length ? 'x' : (labels.shift() || 'the field')) : '' }) };
    const labels = ['the Name field', 'the Send button'];
    const t = createTeach({ store: s, capture: async () => cur, input: inp.make, vision, ask: async () => ({ text: '', json: { title: 'Send a greeting', variables: ['greeting'] } }), live: (ty, d) => live.push([ty, d]), stepMs: 0, shotMs: 50 });
    await expect(t.start({})).rejects.toMatchObject({ code: 'bad_request' });
    const r = await t.start({ yes: true, name: 'demo' });
    t.event({ t: 'click', x: 115, y: 105 });
    for (const k of 'hello') t.event({ t: 'key', key: k });
    t.event({ t: 'click', x: 455, y: 275 });
    const st = await t.stop();
    expect(st.steps).toBe(3);
    const b = await t.build({ id: r.id, lang: 'en' });
    expect(b.workflow.title).toBe('Send a greeting');
    expect(b.workflow.variables).toEqual([{ name: 'greeting', value: 'hello', label: '' }]);
    expect(b.workflow.steps.map((x) => x.kind)).toEqual(['click', 'type', 'click']);
    expect(b.workflow.steps[1].text).toBe('{greeting}');
    expect(b.workflow.steps[2]).toMatchObject({ label: 'the Send button', irreversible: true });
    expect(fs.existsSync(s.file(r.id, 'spot-1.png'))).toBe(true);

    // the window moved: both buttons are elsewhere now
    cur = screen({ x: 300, y: 200 }, { x: 40, y: 300 });
    const running = t.run({ id: r.id, values: { greeting: 'world' } });
    await new Promise((res) => { const iv = setInterval(() => { if (live.some((x) => x[0] === 'teach.confirm')) { clearInterval(iv); res(); } }, 5); });
    expect(t.answer({ yes: true })).toEqual({ answered: true });
    const out = await running;
    expect(out).toMatchObject({ done: true, stoppedBy: null });
    expect(inp.log[0][0]).toBe('click');
    expect(Math.abs(inp.log[0][1] - 355)).toBeLessThanOrEqual(3);
    expect(Math.abs(inp.log[0][2] - 225)).toBeLessThanOrEqual(3);
    expect(inp.log[1]).toEqual(['type', 'world']);
    expect(Math.abs(inp.log[2][1] - 95)).toBeLessThanOrEqual(3);
    expect(out.steps[0].how).toBe('picture');

    // a no stops before the irreversible step
    inp.log.length = 0;
    live.length = 0;
    const again = t.run({ id: r.id });
    await new Promise((res) => { const iv = setInterval(() => { if (live.some((x) => x[0] === 'teach.confirm')) { clearInterval(iv); res(); } }, 5); });
    t.answer({ yes: false });
    expect(await again).toMatchObject({ done: false, stoppedBy: 'refused', failedAt: 3 });
    expect(inp.log.map((x) => x[0])).toEqual(['click', 'type']);

    // edits: the person unmarks the step and changes the text
    const u = t.update({ id: r.id, workflow: { title: 'Greeting', variables: [{ name: 'greeting', value: 'oi' }], steps: [{ n: 1 }, { n: 2 }, { n: 3, irreversible: false }] } });
    expect(u.workflow.steps[2].irreversible).toBe(false);
    inp.log.length = 0;
    expect((await t.run({ id: r.id })).done).toBe(true);
    expect(inp.log[1]).toEqual(['type', 'oi']);
  });

  it('stops with the step it could not find', async () => {
    const s = store();
    let cur = screen({ x: 60, y: 80 }, { x: 400, y: 250 });
    const inp = fakeInput();
    const t = createTeach({ store: s, capture: async () => cur, input: inp.make, stepMs: 0 });
    const r = await t.start({ yes: true, os: false });
    t.event({ t: 'click', x: 115, y: 105 });
    await t.stop();
    await t.build({ id: r.id });
    const W = 640, H = 400;
    cur = { png: encodePng({ width: W, height: H, channels: 3, data: Buffer.alloc(W * H * 3, 200) }), width: W, height: H };
    expect(await t.run({ id: r.id })).toMatchObject({ done: false, stoppedBy: 'not_found', failedAt: 1 });
    expect(inp.log).toEqual([]);
  });
});

describe('OS recorders', () => {
  it('parses the Linux streams', () => {
    const map = parseXmodmap('keycode  38 = a A a A\nkeycode  36 = Return NoSymbol Return\nkeycode  65 = space NoSymbol space\nkeycode  10 = 1 exclam 1 exclam');
    expect(map['38']).toEqual(['a', 'A']);
    expect(keysymToKey(map['36'][0])).toBe('enter');
    expect(keysymToKey('exclam')).toBe('!');
    const got = [];
    const feed = xinputParser((type, d) => got.push([type, d]));
    feed('EVENT type 15 (RawButtonPress)\n    device: 2 (11)\n    detail: 1\nEVENT type 13 (RawKeyPress)\n    detail: 38\nEVENT type 6 (Motion)\n    detail: 0\n');
    expect(got).toEqual([['RawButtonPress', 1], ['RawKeyPress', 38]]);
  });

  it('maps Windows and macOS keys', () => {
    expect(vkToKey(65, false)).toBe('a');
    expect(vkToKey(65, true)).toBe('A');
    expect(vkToKey(49, true)).toBe('!');
    expect(vkToKey(13, false)).toBe('enter');
    expect(helperLine('{"t":"click","b":1,"x":100,"y":50}', 5)).toEqual({ t: 'click', x: 100, y: 50, button: 'left', at: 5 });
    expect(helperLine('{"t":"key","vk":190,"shift":false}', 5)).toEqual({ t: 'key', key: '.', at: 5 });
    expect(helperLine('noise')).toBeNull();
    expect(macKey(0, true)).toBe('A');
    expect(macKey(36, false)).toBe('enter');
  });

  it('says what is missing and reads a helper process', async () => {
    expect(recorderSupport({ platform: 'linux', env: { WAYLAND_DISPLAY: 'w' }, has: () => true })).toMatchObject({ ok: false, code: 'wayland' });
    expect(recorderSupport({ platform: 'linux', env: { DISPLAY: ':0' }, has: () => false })).toMatchObject({ ok: false, code: 'no_xinput' });
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill() {} });
    const r = createRecorder({ platform: 'win32', spawn: () => child });
    const got = [];
    r.events.on('event', (e) => got.push(e));
    await r.start();
    child.stdout.emit('data', '{"t":"ready"}\n{"t":"click","b":2,"x":5,"y":6}\n{"t":"key","vk":72,"shift":true}\n');
    await new Promise((res) => setTimeout(res, 0));
    expect(got.map((e) => [e.t, e.key || e.button])).toEqual([['click', 'right'], ['key', 'H']]);
    r.stop();
  });
});
