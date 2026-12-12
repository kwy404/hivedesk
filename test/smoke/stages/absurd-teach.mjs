// Smoke stage "absurd-teach": watch me and learn, against the PACKAGED engine. Like the phone control stage it starts a
// second engine from the same package with HIVEDESK_INPUT_RECORD=1: every click and key the replay sends reaches a
// recording input layer (read back with teach.input.recent) instead of the runner's real mouse.
//   record    with the yes, a session records a click, typed text, Enter and a second click (the events the OS
//             recorder delivers, sent through teach.event; screen shots are taken when this runner has a screen)
//   build     the steps are click, type (the text becomes a variable), key Enter, click
//   edit      the variable gets a new value and the last click is marked "ask me first"
//   repeat    the replay clicks where the first click was (found by its picture when it has detail, else by its
//             position), types the NEW value, presses Enter, then stops and asks before the marked click; the
//             answer No ends the run there and that click never reaches the computer
// The repeat part is skipped only when this runner cannot take a screen shot (no display), a real hardware limit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startEngine, freePort } from '../lib/engine.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      const id = `t${++seq}`;
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, type }); ws.send(JSON.stringify({ kind: 'command', id, type, data })); });
    },
    onLive(fn) { live.add(fn); return () => live.delete(fn); },
    close() { try { ws.close(); } catch { /* closed */ } }
  };
}

export default async function stage(ctx) {
  const { log, fail } = ctx;
  if (typeof globalThis.WebSocket !== 'function') throw fail('this Node.js has no WebSocket (Node 22 or later is needed to drive the second engine)');
  const detail = { steps: [] };
  const step = (name, extra = {}) => { detail.steps.push({ name, ...extra }); log(`${name} ${JSON.stringify(extra)}`); };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-teach-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-teach-dir-'));
  const port = await freePort();
  const engine = startEngine({
    node: ctx.node, app: ctx.app, args: ['--no-download', '--no-open', '--yes', '--dir', project, '--port', String(port)],
    env: { ...process.env, HIVEDESK_HOME: home, HIVEDESK_INPUT_RECORD: '1' }, logFile: path.join(ctx.out, 'engine-teach.log'), timeoutMs: 180000
  });
  let ws = null;
  try {
    const appUrl = new URL(await engine.url);
    ws = wsClient(`${appUrl.protocol}//${appUrl.host}`, appUrl.searchParams.get('t') || '');
    await ws.opened;
    const confirms = [];
    ws.onLive((type, d) => { if (type === 'teach.confirm') confirms.push(d); });
    const before = await ws.command('teach.status');
    step('second engine up', { support: before.support });

    // ---- record (events as the OS recorder delivers them)
    const noYes = await ws.command('teach.start', { name: 'Send a note' }).then(() => null, (e) => e);
    if (!noYes) throw fail('recording started without the yes');
    const s = await ws.command('teach.start', { name: 'Send a note', yes: true, os: false });
    await sleep(1500);
    const ev = [{ t: 'click', x: 210, y: 160 }, ...'hello'.split('').map((key) => ({ t: 'key', key })), { t: 'key', key: 'enter' }, { t: 'click', x: 420, y: 330 }];
    for (const e of ev) { await ws.command('teach.event', e); await sleep(60); }
    const stopped = await ws.command('teach.stop');
    if (stopped.steps !== 4) throw fail(`the recording gave ${stopped.steps} steps, not 4`, stopped);
    step('recorded', { events: stopped.events, steps: stopped.steps, id: s.id });

    // ---- build
    const b = await ws.command('teach.build', { id: stopped.id, lang: 'en' });
    const w = b.workflow;
    const kinds = w.steps.map((x) => x.kind).join(',');
    if (kinds !== 'click,type,key,click') throw fail(`the steps are ${kinds}`, w);
    if (w.variables.length !== 1 || w.variables[0].value !== 'hello') throw fail('the typed text did not become a variable', w);
    if (w.steps[1].text !== `{${w.variables[0].name}}`) throw fail('the type step does not use the variable', w.steps[1]);
    const shots = w.steps.filter((x) => x.kind === 'click' && x.screen).length;
    step('built', { kinds, variable: w.variables[0].name, withScreen: shots, withPicture: w.steps.filter((x) => x.spot).length });

    // ---- edit
    const edited = { title: w.title, variables: [{ ...w.variables[0], value: 'goodbye' }], steps: w.steps.map((x, i) => (i === 3 ? { n: x.n, label: 'Send', irreversible: true } : { n: x.n })) };
    const u = await ws.command('teach.update', { id: stopped.id, workflow: edited });
    if (!u.workflow.steps[3].irreversible || u.workflow.variables[0].value !== 'goodbye') throw fail('the edit was not kept', u.workflow);
    step('edited', { value: 'goodbye', askFirst: 4 });

    // ---- repeat: needs a screen shot to look before each click
    if (!shots) {
      detail.repeat = 'skipped: this runner cannot take a screen shot (no display)';
      step('repeat skipped', { reason: detail.repeat });
    } else {
      const answering = ws.onLive((type, d) => { if (type === 'teach.confirm') ws.command('teach.answer', { confirmId: d.confirmId, yes: false }).catch(() => {}); });
      const run = await ws.command('teach.run', { id: stopped.id, values: { [w.variables[0].name]: 'goodbye' } });
      answering();
      if (run.done || run.stoppedBy !== 'refused' || run.failedAt !== 4) throw fail('the run did not stop at the marked step after No', run);
      if (!confirms.some((c) => c.n === 4)) throw fail('the person was not asked before the marked step', { confirms });
      const got = ((await ws.command('teach.input.recent')).events || []).filter((e) => ['click', 'type', 'key'].includes(e.k));
      const seq = got.map((e) => e.k).join(',');
      if (seq !== 'click,type,key') throw fail(`the computer got ${seq}, not click,type,key`, { got });
      if (Math.abs(got[0].x - 210) > 3 || Math.abs(got[0].y - 160) > 3) throw fail('the first click is not where it was taught', got[0]);
      if (got[1].text !== 'goodbye') throw fail(`the replay typed "${got[1].text}", not the new value`, got[1]);
      if (got[2].key !== 'enter') throw fail(`the replay pressed ${got[2].key}, not Enter`, got[2]);
      step('repeated', { how: run.steps?.[0]?.how, typed: got[1].text, stoppedAt: run.failedAt });
    }
  } finally {
    ws?.close();
    await engine.stop().catch(() => {});
    try { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(project, { recursive: true, force: true }); } catch { /* busy files on Windows */ }
  }
  return { ok: true, detail };
}
