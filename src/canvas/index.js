// Live build canvas plug-in: folds the crew's real bus events into canvas steps (src/canvas/model.js),
// streams each step to the window as it happens, serves the page being built with the canvas bridge
// on its own origin (src/canvas/frame-server.js), and turns a click or a drag on the canvas into a
// change request for an agent.
//
// Commands:
//   canvas.info {}                      -> { origin, rootRel }
//   canvas.timeline { jobId? }          -> { job, steps, agents, files, entry, jobs, origin, rootRel }
//   canvas.ask { text, workerId?, jobId?, path?, target?: { css, n?, label?, text? }, targets?: [...], area?: { x, y, w, h } }
//                                       -> { mode: 'note' | 'job', jobId, workerId }
//   canvas.restore { jobId?, seq }      -> { backup, written, removed, unknown, same } (src/canvas/restore.js:
//                                          the project's files as they were at that step, with a backup)
//   canvas.restore.undo { backup }      -> { restored }
// Live frames:
//   canvas.step { step, agent }         every new step (agent: { id, name, role, color } of step.workerId)
//   canvas.asked { jobId, workerId, path, target, text }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvasModel } from './model.js';
import { createFrameServer } from './frame-server.js';
import { checkContent } from '../policy/content.js';
import { restoreStep, undoRestore } from './restore.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
export const BRIDGE_FILE = path.join(ROOT, 'ui', 'canvas', 'bridge.js');
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'append_file', 'delete_file']);
const SEED_MAX = 512 * 1024;
const ACTIVE = new Set(['planning', 'refining', 'awaiting_brief', 'running']);

const bad = (message) => Object.assign(new Error(message), { code: 'bad_request' });

/** The text an agent reads for a change asked on the canvas (the crew's prompts are in English). */
export function askText({ text, path: page, target, targets, area }) {
  const parts = [];
  const where = page ? ` on the page ${page}` : '';
  if (target?.css) {
    const nth = Number(target.n) > 0 ? `, match number ${Number(target.n) + 1}` : '';
    const reads = target.text ? `, it reads "${String(target.text).slice(0, 80)}"` : '';
    parts.push(`Change${where}: the element "${String(target.label || target.css).slice(0, 60)}" (CSS selector ${String(target.css).slice(0, 120)}${nth}${reads}).`);
  } else if (Array.isArray(targets) && targets.length) {
    const list = targets.slice(0, 6).map((t) => `"${String(t.label || t.css).slice(0, 40)}" (${String(t.css).slice(0, 80)})`).join(', ');
    parts.push(`Change${where}: the area the user marked, with ${list}.`);
  } else if (area) {
    parts.push(`Change${where}: the area the user marked at x ${Math.round(area.x)}, y ${Math.round(area.y)}, ${Math.round(area.w)} by ${Math.round(area.h)} pixels.`);
  } else if (page) parts.push(`Change the page ${page}.`);
  parts.push(`The user asks: ${String(text).trim().slice(0, 1500)}`);
  parts.push('Change only what is asked, keep the rest of the page as it is.');
  return parts.join(' ');
}

/** The agent best placed to change a target: the last one who wrote it, else the designer, else dev. */
export function suggestWorker(steps, target, crewIds = []) {
  const css = target?.css;
  if (css) {
    // a change asked on the page is about how it looks: the agent who styled or laid out the element
    // comes first, then whoever touched it last (a script)
    const looks = new Set(['style', 'page', 'component']);
    for (const pass of [true, false]) {
      for (let i = steps.length - 1; i >= 0; i--) {
        const s = steps[i];
        if (s.kind !== 'write' || !s.workerId || s.workerId === 'user') continue;
        if (pass && !looks.has(s.fileKind)) continue;
        const hit = [...(s.targets || []), ...(s.pops || [])].some((t) => t.css === css && (t.n === undefined || target.n === undefined || t.n === target.n));
        if (hit && crewIds.includes(s.workerId)) return s.workerId;
      }
    }
  }
  if (crewIds.includes('designer')) return 'designer';
  if (crewIds.includes('dev')) return 'dev';
  return crewIds.find((id) => id !== 'mel') || 'dev';
}

/**
 * @param {{ bus: any, hive?: any, toolbox: any, server: { route?: Function, command: Function }, config?: { host?: string, listen?: boolean } }} ctx
 */
export default function canvasPlugin({ bus, hive, toolbox, server, config = {} }) {
  const crew = () => (bus.state?.crew || []).map((w) => ({ id: w.id, name: w.name, role: w.role, color: w.color }));
  const model = createCanvasModel({ crew });
  const workspace = () => toolbox.ws.root;
  const frames = createFrameServer({ workspace, model, bridgeFile: BRIDGE_FILE, host: config.host });
  const ready = config.listen === false ? Promise.resolve(null) : frames.listen(0).catch(() => null);

  const agentOf = (id) => {
    const w = crew().find((x) => x.id === id);
    return { id, name: w?.name || (id === 'user' ? 'You' : id), role: w?.role || '', color: w?.color || '#8A8F98' };
  };

  // The content a file had before the crew's first write, read from the disk at tool.called time
  // (the tool runs after the event), so the first diff and the replay of earlier steps are real.
  const seedFrom = (ev) => {
    if (ev.type !== 'tool.called' || !WRITE_TOOLS.has(ev.data?.tool)) return;
    const rel = typeof ev.data?.args?.path === 'string' ? ev.data.args.path.replace(/\\/g, '/').replace(/^\.\//, '') : '';
    if (!rel || model.known(rel)) return;
    let content = null;
    try {
      const abs = toolbox.ws.resolve(rel);
      const st = fs.statSync(abs);
      content = st.isFile() && st.size <= SEED_MAX ? fs.readFileSync(abs, 'utf8') : null;
      if (st.isFile() && st.size > SEED_MAX) return;
    } catch { content = null; }
    model.seed(rel, content);
  };

  // The jobs already in the log (a restart): their steps come back, without the seeds.
  try {
    const from = bus.restore?.snapshotSeq || 0;
    for (const ev of bus.since(from, 200000)) model.apply(ev);
  } catch { /* an empty or unreadable log: start fresh */ }

  const off = bus.on((ev) => {
    try {
      seedFrom(ev);
      const step = model.apply(ev);
      if (step) bus.live('canvas.step', { step, agent: agentOf(step.workerId) });
    } catch { /* the canvas must never break the crew */ }
  });

  const info = async () => {
    await ready;
    return { origin: frames.origin(), rootRel: frames.rootRel() };
  };

  server.command('canvas.info', () => info());
  server.command('canvas.timeline', async (d = {}) => {
    const jobId = typeof d.jobId === 'string' && d.jobId ? d.jobId : undefined;
    return { ...model.timeline(jobId), ...(await info()) };
  });
  server.command('canvas.restore', (d = {}) => {
    const r = restoreStep({ model, root: workspace(), resolve: (rel) => toolbox.ws.resolve(rel), jobId: typeof d.jobId === 'string' && d.jobId ? d.jobId : undefined, seq: d.seq });
    bus.live('canvas.restored', { backup: r.backup, seq: Number(d.seq), files: r.written.length + r.removed.length });
    return r;
  });
  server.command('canvas.restore.undo', (d = {}) => undoRestore({ root: workspace(), resolve: (rel) => toolbox.ws.resolve(rel), backup: d.backup }));
  server.command('canvas.ask', async (d = {}) => {
    const text = String(d.text || '').trim();
    if (!text) throw bad('say what should change');
    const verdict = checkContent(text, { kind: 'text' });
    if (verdict.blocked) throw Object.assign(new Error(verdict.message), { code: 'refused', rule: verdict.rule });
    const target = d.target && typeof d.target.css === 'string' ? { css: d.target.css.slice(0, 200), n: Number.isInteger(d.target.n) ? d.target.n : undefined, label: String(d.target.label || '').slice(0, 80), text: String(d.target.text || '').slice(0, 120) } : null;
    const targets = Array.isArray(d.targets) ? d.targets.filter((t) => t && typeof t.css === 'string').slice(0, 8) : null;
    const area = d.area && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(d.area[k])) ? d.area : null;
    const page = typeof d.path === 'string' ? d.path.slice(0, 300) : '';
    const ids = crew().map((w) => w.id);
    const jobs = bus.state?.jobs || [];
    const running = [...jobs].reverse().find((j) => ACTIVE.has(j.status));
    const jobId = typeof d.jobId === 'string' && jobs.some((j) => j.id === d.jobId && ACTIVE.has(j.status)) ? d.jobId : running?.id;
    const steps = model.timeline(jobId || d.jobId || undefined).steps;
    const workerId = typeof d.workerId === 'string' && ids.includes(d.workerId) ? d.workerId : suggestWorker(steps, target || targets?.[0], ids);
    const message = askText({ text, path: page, target, targets, area });
    let mode = 'job';
    let out = jobId;
    if (jobId && hive?.addNote?.(jobId, workerId, message)) mode = 'note';
    else {
      if (!hive?.createJob) throw Object.assign(new Error('the crew is not available'), { code: 'conflict' });
      const r = hive.createJob({ request: message, lead: workerId === 'mel' ? undefined : workerId });
      out = r?.jobId;
    }
    bus.live('canvas.asked', { jobId: out, workerId, path: page, target, text: text.slice(0, 300), mode });
    return { mode, jobId: out, workerId };
  });

  // Strings for the window until the coordinator merges i18n/parts/canvas.* into the locale files.
  server.route?.('GET', '/api/canvas/strings', (req, res, url) => {
    const lang = LOCALES.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'en';
    let body = '{}';
    try { body = fs.readFileSync(path.join(ROOT, 'i18n', 'parts', `canvas.${lang}.json`), 'utf8'); } catch { /* none yet */ }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(body);
  });

  return {
    model,
    frames,
    ready,
    async close() {
      off();
      await frames.close();
    }
  };
}
