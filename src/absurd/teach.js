// Watch me and learn: the person turns on recording (opt in, local), does a task once on the computer, and the
// assistant turns it into a workflow they can read and edit: numbered steps ("Click Save", "Type {name}"),
// variables for what was typed, and the steps that cannot be undone marked. Then it repeats the workflow on
// request with new values:
//   - clicks find their spot again on the new screen by the picture around it (src/absurd/match.js), so a moved
//     window or button still works; when the picture is not found and the vision model is installed, it asks the
//     vision model where the described element is now; otherwise it stops and says which step it could not find;
//   - before every step marked as irreversible it asks the person (live frame teach.confirm, answer with
//     teach.answer) and stops on no;
//   - Esc, the stop hotkey or a hard mouse move stop it at once (the computer control input layer).
// Recording: screenshots every ~0.7 s while recording (kept only around each click) and the OS input events
// (src/absurd/recorder.js), or events sent with teach.event (the window's own test page, the phone).
// Item: <home>/absurd/teach/<tw_id>/ (item.json, shot-<n>.png, spot-<n>.png).
import fs from 'node:fs';
import { AbsurdError, str, langName, langOf } from './common.js';
import { decodePng, encodePng, cropImage } from '../control/png.js';
import { classifyAction } from '../control/gate.js';
import { findTemplate, hasDetail } from './match.js';

const SPOT_W = 140, SPOT_H = 90;
const NAMES_SCHEMA = { type: 'object', properties: { title: { type: 'string' }, variables: { type: 'array', items: { type: 'string' } } }, required: ['title', 'variables'] };

/** Raw recorded events to steps: clicks, typed text (joined) and special keys. */
export function eventsToSteps(events) {
  const steps = [];
  let typing = null;
  const endTyping = () => { if (typing && typing.text) steps.push(typing); typing = null; };
  for (const e of events) {
    if (e.t === 'click') { endTyping(); steps.push({ kind: 'click', x: e.x, y: e.y, button: e.button || 'left', at: e.at, shot: e.shot ?? null }); } else if (e.t === 'key') {
      if (e.key.length === 1) { typing ||= { kind: 'type', text: '', at: e.at }; typing.text += e.key; } else if (e.key === 'backspace') { if (typing?.text) typing.text = typing.text.slice(0, -1); else steps.push({ kind: 'key', keys: 'backspace', at: e.at }); } else { endTyping(); steps.push({ kind: 'key', keys: e.key, at: e.at }); }
    }
  }
  endTyping();
  // a double click arrives as two clicks on the same spot
  const out = [];
  for (const s of steps) {
    const prev = out[out.length - 1];
    if (s.kind === 'click' && prev?.kind === 'click' && Math.abs(prev.x - s.x) < 6 && Math.abs(prev.y - s.y) < 6 && s.at - prev.at < 450) { prev.double = true; continue; }
    out.push(s);
  }
  return out.map((s, i) => ({ ...s, n: i + 1 }));
}

/** Variable names: letters, digits and underscores, unique. */
export function varName(s, used) {
  let base = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'text';
  if (/^\d/.test(base)) base = `v_${base}`;
  let n = base, k = 2;
  while (used.has(n)) n = `${base}_${k++}`;
  used.add(n);
  return n;
}

/** {name} in a step's text to the given values (unknown names stay as they are). */
export const fill = (text, values) => String(text || '').replace(/\{([a-z0-9_]+)\}/g, (m, k) => (values && k in values ? String(values[k]) : m));

/**
 * @param {{ store: any, capture?: () => Promise<{ png: Buffer, width: number, height: number }>, recorder?: () => any,
 *   recorderSupport?: () => { ok, code?, hint? }, input?: () => any, vision?: any, ask?: Function|null, live?: Function,
 *   shotMs?: number, stepMs?: number, sleep?: Function, confirmMs?: number }} o
 */
export function createTeach(o) {
  const live = o.live || (() => {});
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let rec = null; // the recording in progress
  let replay = null; // the run in progress
  const asks = new Map(); // confirmId -> resolve

  /* ---------- recording ---------- */
  async function start({ name, yes, os = true } = {}) {
    if (yes !== true) throw new AbsurdError('bad_request', 'recording needs your yes');
    if (rec) throw new AbsurdError('busy', 'already recording');
    if (replay) throw new AbsurdError('busy', 'a workflow is running');
    const item = o.store.create({ name: str(name, 120) || 'Workflow', state: 'recording', events: [], shots: 0 });
    rec = { item, last: null, timer: null, osRec: null, n: 0, pending: Promise.resolve() };
    // keep the newest screenshot: a click is saved with the screen as it was just before it
    const grab = async () => { try { rec.last = await o.capture(); } catch { /* no screen right now */ } };
    if (o.capture) { await grab(); rec.timer = setInterval(() => { if (rec) rec.pending = rec.pending.then(grab); }, o.shotMs || 700); rec.timer.unref?.(); }
    if (os && o.recorder) {
      const sup = o.recorderSupport?.() || { ok: true };
      if (sup.ok) {
        try {
          const r = o.recorder();
          r.events.on('event', (e) => onEvent(e));
          r.events.on('error', () => {});
          await r.start();
          rec.osRec = r;
          item.recorder = r.kind;
        } catch (err) { item.recorder = null; item.recorderError = String(err.message || err).slice(0, 200); }
      } else { item.recorder = null; item.recorderError = sup.hint || sup.code; }
    }
    o.store.save(item);
    live('teach.recording', { id: item.id, on: true, recorder: item.recorder || null });
    return { id: item.id, recorder: item.recorder || null, note: item.recorderError || null };
  }

  function onEvent(e) {
    if (!rec || !e || (e.t !== 'click' && e.t !== 'key')) return;
    const ev = e.t === 'click'
      ? { t: 'click', x: Math.round(Number(e.x)), y: Math.round(Number(e.y)), button: e.button === 'right' ? 'right' : 'left', at: e.at || Date.now() }
      : { t: 'key', key: str(e.key, 20), at: e.at || Date.now() };
    if (ev.t === 'click' && (!Number.isFinite(ev.x) || !Number.isFinite(ev.y))) return;
    if (ev.t === 'click' && rec.last?.png) {
      const n = ++rec.n;
      fs.writeFileSync(o.store.file(rec.item.id, `shot-${n}.png`), rec.last.png);
      ev.shot = n;
    }
    rec.item.events.push(ev);
    live('teach.event', { id: rec.item.id, event: { t: ev.t, key: ev.t === 'key' && ev.key.length > 1 ? ev.key : undefined } });
  }

  async function stop() {
    if (!rec) throw new AbsurdError('bad_request', 'not recording');
    const r = rec;
    rec = null;
    clearInterval(r.timer);
    r.osRec?.stop();
    await r.pending.catch(() => {});
    const item = r.item;
    item.steps = eventsToSteps(item.events);
    item.state = 'recorded';
    o.store.save(item);
    live('teach.recording', { id: item.id, on: false });
    return { id: item.id, events: item.events.length, steps: item.steps.length };
  }

  /* ---------- understanding ---------- */
  async function describeSpot(img, s) {
    const box = { x: s.x - SPOT_W / 2, y: s.y - SPOT_H / 2, w: SPOT_W, h: SPOT_H };
    const spot = cropImage(img, box);
    let label = null;
    if (o.vision?.ask && o.vision.status?.()?.ready) {
      try {
        const r = await o.vision.ask({ images: [encodePng(spot)], prompt: 'The person clicked the center of this part of a screen. Name what they clicked in 2 to 5 words, like "the Save button" or "the search box". Only the name.', maxTokens: 24 });
        label = str(r.text, 60).replace(/^["'\s]+|["'.\s]+$/g, '') || null;
      } catch { label = null; }
    }
    return { spot, label };
  }

  async function build({ id, lang } = {}) {
    const item = o.store.must(id, 'workflow');
    if (!item.steps?.length) throw new AbsurdError('bad_request', 'nothing was recorded');
    const l = langOf(lang);
    const used = new Set();
    const steps = [];
    let vars = [];
    for (const s of item.steps) {
      const step = { n: steps.length + 1, kind: s.kind };
      if (s.kind === 'click') {
        Object.assign(step, { x: s.x, y: s.y, button: s.button, double: !!s.double, label: null, spot: null, irreversible: false });
        if (s.shot) {
          try {
            const img = decodePng(fs.readFileSync(o.store.file(item.id, `shot-${s.shot}.png`)));
            const { spot, label } = await describeSpot(img, s);
            // a plain color spot cannot be found again by its picture: the step keeps its position
            if (hasDetail(spot)) {
              const f = `spot-${step.n}.png`;
              fs.writeFileSync(o.store.file(item.id, f), encodePng(spot));
              Object.assign(step, { spot: f });
            }
            Object.assign(step, { label, screen: { w: img.width, h: img.height } });
          } catch { /* the step keeps its position */ }
        }
        step.irreversible = !!(step.label && classifyAction({ type: 'click', target: step.label }).irreversible);
      } else if (s.kind === 'type') {
        const v = { name: varName('text', used), value: s.text, label: '' };
        vars.push(v);
        Object.assign(step, { text: `{${v.name}}` });
      } else Object.assign(step, { keys: s.keys });
      steps.push(step);
    }
    // Plain names for the workflow and its variables, from the model when there is one.
    let title = item.name;
    if (o.ask) {
      try {
        const listing = steps.map((s) => (s.kind === 'click' ? `${s.n}. click ${s.label || 'somewhere'}` : s.kind === 'type' ? `${s.n}. type "${fill(s.text, Object.fromEntries(vars.map((v) => [v.name, v.value])))}"` : `${s.n}. press ${s.keys}`)).join('\n');
        const r = await o.ask({
          system: `Someone recorded a task on their computer. Give it a short title (in ${langName(l)}) and give each typed text a short variable name in English snake_case, in order (${vars.length} names). Answer only JSON: {"title":"...","variables":["..."]}`,
          user: listing, schema: NAMES_SCHEMA, maxTokens: 120, temperature: 0.2
        });
        if (r.json?.title) title = str(r.json.title, 120);
        const names = Array.isArray(r.json?.variables) ? r.json.variables : [];
        const again = new Set();
        vars = vars.map((v, i) => { const nn = varName(names[i] || v.name, again); steps.forEach((s) => { if (s.text === `{${v.name}}`) s.text = `{${nn}}`; }); return { ...v, name: nn }; });
      } catch { /* keep the plain names */ }
    }
    item.workflow = { title, steps, variables: vars };
    item.state = 'ready';
    o.store.save(item);
    return { id, workflow: item.workflow };
  }

  /** The person's edits: titles, labels, irreversible marks, typed text and variables, removed steps. */
  function update({ id, workflow } = {}) {
    const item = o.store.must(id, 'workflow');
    if (!item.workflow || !workflow) throw new AbsurdError('bad_request', 'nothing to change');
    const old = new Map(item.workflow.steps.map((s) => [s.n, s]));
    const used = new Set();
    const variables = (Array.isArray(workflow.variables) ? workflow.variables : item.workflow.variables).slice(0, 30).map((v) => ({ name: varName(v.name, used), value: str(v.value, 2000), label: str(v.label, 80) }));
    const steps = [];
    for (const s of Array.isArray(workflow.steps) ? workflow.steps : []) {
      const was = old.get(s.n);
      if (!was) continue;
      const next = { ...was, n: steps.length + 1 };
      if (was.kind === 'click') { next.label = str(s.label ?? was.label, 80) || null; next.irreversible = s.irreversible === true; }
      if (was.kind === 'type') next.text = str(s.text ?? was.text, 2000);
      if (was.kind === 'key') next.keys = str(s.keys ?? was.keys, 40);
      steps.push(next);
    }
    item.workflow = { title: str(workflow.title, 120) || item.workflow.title, steps, variables };
    o.store.save(item);
    return { id, workflow: item.workflow };
  }

  /* ---------- repeating ---------- */
  async function locate(step, item, shot) {
    if (step.spot) {
      try {
        const screen = decodePng(shot.png);
        const tpl = decodePng(fs.readFileSync(o.store.file(item.id, step.spot)));
        const m = findTemplate(screen, tpl);
        if (m && m.score >= 0.82) return { x: Math.round(m.x + m.w / 2), y: Math.round(m.y + m.h / 2), how: 'picture', score: Math.round(m.score * 100) / 100 };
      } catch { /* try the next way */ }
    }
    if (step.label && o.vision?.ask && o.vision.status?.()?.ready) {
      try {
        const r = await o.vision.ask({
          images: [shot.png], prompt: `Find ${step.label} on this screen. Answer only JSON {"found":true,"x":n,"y":n} with x and y from 0 to 1000 on the image, or {"found":false}.`,
          schema: { type: 'object', properties: { found: { type: 'boolean' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['found'] }, maxTokens: 40
        });
        if (r.json?.found && Number.isFinite(r.json.x) && Number.isFinite(r.json.y)) return { x: Math.round((r.json.x / 1000) * shot.width), y: Math.round((r.json.y / 1000) * shot.height), how: 'vision' };
      } catch { /* not found */ }
    }
    // the same place, only when there is no picture to compare (nothing was captured while teaching)
    if (!step.spot) return { x: step.x, y: step.y, how: 'position' };
    return null;
  }

  function askPerson(runId, step) {
    const confirmId = `${runId}:${step.n}`;
    return new Promise((resolve) => {
      const t = setTimeout(() => { asks.delete(confirmId); resolve(false); }, o.confirmMs || 120_000);
      asks.set(confirmId, (yes) => { clearTimeout(t); asks.delete(confirmId); resolve(yes === true); });
      live('teach.confirm', { runId, confirmId, n: step.n, label: step.label || '', kind: step.kind });
    });
  }

  function answer({ confirmId, yes } = {}) {
    const fn = asks.get(confirmId) || (confirmId ? null : [...asks.values()][0]);
    if (!fn) return { answered: false };
    fn(yes === true);
    return { answered: true };
  }

  async function run({ id, values } = {}) {
    const item = o.store.must(id, 'workflow');
    if (!item.workflow?.steps?.length) throw new AbsurdError('bad_request', 'build the workflow first');
    if (rec || replay) throw new AbsurdError('busy', 'recording or another workflow is running');
    if (!o.input || !o.capture) throw new AbsurdError('unavailable', 'this computer cannot be controlled');
    const vals = Object.fromEntries(item.workflow.variables.map((v) => [v.name, values && v.name in values ? str(values[v.name], 2000) : v.value]));
    const runId = `${id}-${Date.now().toString(36)}`;
    const ctrl = new AbortController();
    replay = { runId, ctrl };
    const input = o.input();
    const offStop = input.onStop?.(() => ctrl.abort());
    const done = [];
    let stoppedBy = null, failedAt = null;
    live('teach.run', { runId, id, state: 'running' });
    try {
      for (const step of item.workflow.steps) {
        if (ctrl.signal.aborted) { stoppedBy = 'user'; break; }
        live('teach.step', { runId, n: step.n, phase: 'look' });
        if (step.irreversible || (step.kind === 'key' && classifyAction({ type: 'key', keys: step.keys }).irreversible)) {
          const yes = await askPerson(runId, step);
          if (!yes) { stoppedBy = 'refused'; failedAt = step.n; break; }
        }
        if (step.kind === 'click') {
          const shot = await o.capture();
          const at = await locate(step, item, shot);
          if (!at) { stoppedBy = 'not_found'; failedAt = step.n; break; }
          await input.click(at.x, at.y, { button: step.button, double: step.double });
          done.push({ n: step.n, ok: true, ...at });
        } else if (step.kind === 'type') {
          await input.type(fill(step.text, vals));
          done.push({ n: step.n, ok: true });
        } else {
          await input.key(step.keys === 'enter' ? 'enter' : step.keys);
          done.push({ n: step.n, ok: true });
        }
        live('teach.step', { runId, n: step.n, phase: 'done', how: done[done.length - 1].how });
        await sleep(o.stepMs ?? 450);
      }
    } catch (err) {
      stoppedBy = ctrl.signal.aborted ? 'user' : 'error';
      failedAt = failedAt ?? (done.length + 1);
      item.lastError = String(err.message || err).slice(0, 200);
    } finally {
      offStop?.();
      try { input.release?.(); } catch { /* gone */ }
      replay = null;
    }
    const result = { runId, done: !stoppedBy, steps: done, stoppedBy, failedAt };
    item.runs = [...(item.runs || []).slice(-9), { at: Date.now(), done: result.done, stoppedBy, failedAt }];
    o.store.save(item);
    live('teach.run', { runId, id, state: result.done ? 'done' : 'stopped', stoppedBy, failedAt });
    return result;
  }

  const stopRun = () => { if (!replay) return { stopped: false }; replay.ctrl.abort(); for (const fn of asks.values()) fn(false); return { stopped: true }; };
  const status = () => ({ recording: rec ? { id: rec.item.id, events: rec.item.events.length, recorder: rec.item.recorder || null } : null, running: replay ? { runId: replay.runId } : null, support: o.recorderSupport?.() || null });

  return { start, stop, event: onEvent, build, update, run, answer, stopRun, status, close: () => { if (rec) { clearInterval(rec.timer); rec.osRec?.stop(); rec = null; } replay?.ctrl.abort(); } };
}
