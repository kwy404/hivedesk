// The fast code plug-in (loaded by src/index.js): speed numbers of the coding turns, fast apply of search and
// replace edits, ghost text through /infill, scaffolds, the code router's choice and the speculative decoding
// plan of this PC.
//
// Commands (the person at this computer; a guest of a shared session never reaches them):
//   fastcode.status   {}                                   -> { speed, fim, plan, scaffolds, parallel }
//   fastcode.apply    { source, edits: [{ search, replace }] } | { source, text }  (text: SEARCH/REPLACE blocks)
//                                                           -> { text, results: [{ ok, how?, line?, error? }] }
//   fastcode.fim      { prefix, suffix, maxTokens? }       -> { text, ms } | { text: '', reason }
//   fastcode.fim.accept { chars }                          the person pressed Tab on a suggestion
//   fastcode.scaffold { id, title?, folder? }              writes into the workspace -> { written, skipped, needs, run, dir }
//   fastcode.route    { text, files? }                     -> { kind, profile, coder }
//   fastcode.stats.reset {}
// Live frames: fastcode.stats (the summary after each coding turn).
import os from 'node:os';
import path from 'node:path';
import { applyEdit, parseBlocks, savedByDiff } from './apply.js';
import { createFim, installedPicks, fimModel } from './fim.js';
import { createSpeedStats, CODE_WORKERS } from './stats.js';
import { SCAFFOLDS, SCAFFOLD_IDS, writeScaffold } from './scaffolds.js';
import { classifyCodeTask, profileOf, pickCoder } from './route.js';
import { speedConfig } from './flags.js';
import { parallelLimit } from './parallel.js';
import { findLlamaServer } from './server-bin.js';

export class FastError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const MAX_SOURCE = 2 * 1024 * 1024;

/**
 * The engine side, without the server (unit tested).
 * @param {{ home: string, workspace?: string, bus?: any, fim?: any, picks?: () => any[], llamaBin?: () => string | null, freeRam?: () => number, current?: () => any }} o
 */
export function createFastCode(o) {
  const stats = createSpeedStats({ file: o.home ? path.join(o.home, 'fastcode', 'stats.json') : null });
  const picks = o.picks || (() => { try { return installedPicks(o.home); } catch { return []; } });
  const fim = o.fim || createFim({ home: o.home, picks, bin: o.llamaBin || (() => null) });
  const live = (type, data) => { try { o.bus?.live?.(type, data); } catch { /* no window */ } };

  // tokens per second of every coding turn, from the scheduler
  const off = o.bus?.on?.((e) => {
    if (e?.type !== 'turn.ended' || !e.data || e.data.error) return;
    if (!CODE_WORKERS.includes(String(e.data.workerId || ''))) return;
    stats.turn(e.data);
    live('fastcode.stats', stats.summary());
  });

  function plan() {
    const list = picks();
    const cur = o.current ? o.current() : null;
    const model = cur ? list.find((p) => p.id === cur || p.path === cur || p.file === cur) || null : null;
    const code = model ? speedConfig({ task: 'edit', model: { id: model.modelId || model.id, params: model.params, family: model.family, arch: model.arch }, installed: list.map((p) => ({ id: p.modelId, path: p.path, params: p.params, vocab: p.arch?.vocab })), freeRam: o.freeRam ? o.freeRam() : os.freemem(), draftBytes: 6e8 }) : null;
    return {
      model: model ? model.id : null,
      code,
      coder: { edit: pickCoder(list.map((p) => ({ id: p.id, params: p.params, quality: p.quality })), 'edit'), think: pickCoder(list.map((p) => ({ id: p.id, params: p.params, quality: p.quality })), 'think') },
      fimModel: fimModel(list)?.id || null
    };
  }

  return {
    stats,
    fim,
    status() {
      return {
        speed: stats.summary(), fim: fim.status(), plan: plan(),
        scaffolds: SCAFFOLD_IDS.map((id) => ({ id, label: SCAFFOLDS[id].label, needs: SCAFFOLDS[id].needs, run: SCAFFOLDS[id].run })),
        parallel: parallelLimit({ freeRam: o.freeRam ? o.freeRam() : os.freemem(), slots: 2, max: 4 })
      };
    },
    apply(d = {}) {
      const source = String(d.source ?? '');
      if (source.length > MAX_SOURCE) throw new FastError('too_large', 'the file is too large');
      let edits = Array.isArray(d.edits) ? d.edits : [];
      if (!edits.length && typeof d.text === 'string') edits = parseBlocks(d.text).blocks;
      if (!edits.length) throw new FastError('bad_request', 'no edits');
      let text = source;
      const results = [];
      let editChars = 0;
      for (const e of edits.slice(0, 50)) {
        const r = applyEdit(text, String(e.search ?? ''), String(e.replace ?? ''));
        if (r.ok) { text = r.text; editChars += String(e.search ?? '').length + String(e.replace ?? '').length; results.push({ ok: true, how: r.how, line: r.line, ...(r.score ? { score: r.score } : {}) }); }
        else results.push({ ok: false, code: r.code, error: r.error });
      }
      if (results.some((r) => r.ok)) stats.saved('diff', savedByDiff(text.length, editChars, stats.tps()).tokens);
      return { text, results };
    },
    async complete(d = {}) {
      const st = fim.status();
      if (!st.available) return { text: '', reason: st.reason };
      try {
        return await fim.complete({ prefix: String(d.prefix || ''), suffix: String(d.suffix || ''), maxTokens: d.maxTokens });
      } catch (err) {
        return { text: '', reason: err.code || 'fim_failed' };
      }
    },
    accept(d = {}) {
      fim.accepted();
      stats.saved('fim', Math.round((Number(d.chars) || 0) / 3.5));
      return { ok: true };
    },
    scaffold(d = {}) {
      const id = String(d.id || '');
      if (!SCAFFOLDS[id]) throw new FastError('not_found', `no scaffold "${id}"`);
      if (!o.workspace) throw new FastError('conflict', 'no workspace folder');
      const folder = String(d.folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (folder.split('/').some((p) => p === '..')) throw new FastError('bad_request', 'the folder must be inside the workspace');
      const dir = path.join(o.workspace, folder);
      const r = writeScaffold(id, dir, { title: d.title });
      stats.saved('scaffold', Math.round(r.chars / 3.5));
      live('fastcode.stats', stats.summary());
      return { ...r, dir: folder || '.' };
    },
    route(d = {}) {
      const kind = classifyCodeTask(String(d.text || ''), { files: d.files, lines: d.lines });
      const list = picks();
      return { kind, profile: profileOf(kind), coder: pickCoder(list.map((p) => ({ id: p.id, params: p.params, quality: p.quality })), kind) };
    },
    reset() { stats.reset(); return { ok: true }; },
    close() { off?.(); fim.stop(); stats.flush(); }
  };
}

/** Registers the commands. */
export function registerFastCode({ server, engine }) {
  const wrap = (fn) => async (d, _client, ctx) => {
    if (d && typeof d === 'object' && d.as) throw new FastError('forbidden', 'only the person at this computer');
    const kind = ctx?.origin?.kind;
    if (kind && kind !== 'user' && kind !== 'system') throw new FastError('forbidden', 'only the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      throw new FastError(['bad_request', 'not_found', 'conflict', 'forbidden', 'too_large'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  };
  server.command('fastcode.status', wrap(() => engine.status()));
  server.command('fastcode.apply', wrap((d) => engine.apply(d)));
  server.command('fastcode.fim', wrap((d) => engine.complete(d)));
  server.command('fastcode.fim.accept', wrap((d) => engine.accept(d)));
  server.command('fastcode.scaffold', wrap((d) => engine.scaffold(d)));
  server.command('fastcode.route', wrap((d) => engine.route(d)));
  server.command('fastcode.stats.reset', wrap(() => engine.reset()));
}

/** The plug-in entry (same shape as the others). */
export default function fastCodePlugin({ bus, server, config = {}, brain = null }) {
  if (!config.home) return null;
  let bin;
  // the llama.cpp build the pooled and tuned runtimes use, when it is already installed (never downloaded here)
  const llamaBin = () => (bin === undefined ? (bin = findLlamaServer(config.home)) : bin) || null;
  const engine = createFastCode({ home: config.home, workspace: config.workspace, bus, llamaBin, current: () => brain?.currentPick?.id || null });
  registerFastCode({ server, engine });
  return engine;
}
