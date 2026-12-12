// Speed numbers for the Dev screens: tokens per second of the coding turns (measured by the scheduler) and the
// time the fast paths saved (diffs instead of whole files, scaffolds instead of generated boilerplate, ghost
// text accepted), each estimated at the speed measured on this PC. Kept in <home>/fastcode/stats.json.
import fs from 'node:fs';
import path from 'node:path';

const KEEP = 200;
export const CODE_WORKERS = Object.freeze(['code', 'dev', 'designer', 'qa', 'devchat']);

/**
 * @param {{ file?: string | null, now?: () => number }} [o]
 */
export function createSpeedStats(o = {}) {
  const now = o.now || Date.now;
  let data = { turns: [], saved: { diff: 0, scaffold: 0, fim: 0 }, savedTokens: 0, since: now() };
  if (o.file) { try { const d = JSON.parse(fs.readFileSync(o.file, 'utf8')); if (Array.isArray(d.turns)) data = { ...data, ...d, saved: { ...data.saved, ...(d.saved || {}) } }; } catch { /* new */ } }
  let dirty = null;
  const save = () => {
    if (!o.file || dirty) return;
    dirty = setTimeout(() => {
      dirty = null;
      try { fs.mkdirSync(path.dirname(o.file), { recursive: true }); fs.writeFileSync(o.file, JSON.stringify(data)); } catch { /* read only home */ }
    }, 2000);
    dirty.unref?.();
  };

  /** Median of the recent measured speeds (0 when none). */
  function tps() {
    const v = data.turns.slice(-30).map((t) => t.tps).filter((x) => x > 0).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : 0;
  }

  return {
    /** One model turn of a coding worker. */
    turn({ workerId, tps: speed, completionTokens, promptTokens, ms, spec }) {
      if (!(speed > 0)) return;
      data.turns.push({ at: now(), w: String(workerId || ''), tps: Math.round(speed * 10) / 10, out: completionTokens || 0, in: promptTokens || 0, ms: ms || 0, ...(spec ? { spec } : {}) });
      if (data.turns.length > KEEP) data.turns.splice(0, data.turns.length - KEEP);
      save();
    },
    /** Tokens the model did not have to write: kind 'diff' | 'scaffold' | 'fim'. */
    saved(kind, tokens) {
      const n = Math.max(0, Math.round(Number(tokens) || 0));
      if (!n || !(kind in data.saved)) return;
      data.saved[kind] += n;
      data.savedTokens += n;
      save();
    },
    tps,
    summary() {
      const speed = tps() || 8;
      const last = data.turns[data.turns.length - 1] || null;
      const ms = (n) => Math.round((n / speed) * 1000);
      return {
        tps: tps(), last: last ? { tps: last.tps, at: last.at, tokens: last.out } : null, turns: data.turns.length,
        recent: data.turns.slice(-40).map((t) => ({ at: t.at, tps: t.tps })),
        saved: { tokens: data.savedTokens, ms: ms(data.savedTokens), diff: ms(data.saved.diff), scaffold: ms(data.saved.scaffold), fim: ms(data.saved.fim) },
        since: data.since, estimated: !tps()
      };
    },
    reset() { data = { turns: [], saved: { diff: 0, scaffold: 0, fim: 0 }, savedTokens: 0, since: now() }; save(); },
    flush() { if (dirty) { clearTimeout(dirty); dirty = null; } if (o.file) { try { fs.mkdirSync(path.dirname(o.file), { recursive: true }); fs.writeFileSync(o.file, JSON.stringify(data)); } catch { /* read only */ } } }
  };
}
