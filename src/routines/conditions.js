// Conditions of a routine, with memory of the last value. Pure: evaluate(cond, ctx) -> { ok, why }.
//   { op: 'and' | 'or', items: [cond, ...] }                      groups nest
//   { kind: 'cmp', op: '>' | '>=' | '<' | '<=' | '==' | '!=', value }   compares the trigger value
//   { kind: 'crosses', dir: 'above' | 'below', value }            the value crossed a line since the last check ("passar de 6")
//   { kind: 'changed' }                                           "so avisa se mudou": differs from the last value seen
//   { kind: 'movedPct', pct, dir?: 'up' | 'down' | 'any', since?: 'notified' | 'last' }   "so se cair mais 5% desde o ultimo aviso"
//   { kind: 'contains', text, not? }                              the trigger text has (or lacks) a word
//   { kind: 'time', from: 'HH:MM', to: 'HH:MM' }                  only within a window of the day
//   { kind: 'weekday', days: [0..6] }                             only on some days (0 is Sunday)
//   { kind: 'not', item: cond }
// ctx: { value, text, memory: { last, notified }, now, tz }. memory.last is the value at the previous check;
// memory.notified the value when the routine last acted.
import { inWindow, partsIn } from './time.js';

const N = (x) => (x == null || x === '' ? null : Number(x));

/**
 * @param {object|null} cond
 * @param {{ value?: any, text?: string, memory?: { last?: any, notified?: any }, now?: number, tz?: string }} ctx
 * @returns {{ ok: boolean, why: string }}
 */
export function evaluate(cond, ctx = {}) {
  if (!cond) return { ok: true, why: 'no condition' };
  if (Array.isArray(cond)) return evaluate({ op: 'and', items: cond }, ctx);
  if (cond.op === 'and' || cond.op === 'or') {
    const items = Array.isArray(cond.items) ? cond.items : [];
    if (!items.length) return { ok: true, why: 'empty group' };
    const rs = items.map((c) => evaluate(c, ctx));
    const ok = cond.op === 'and' ? rs.every((r) => r.ok) : rs.some((r) => r.ok);
    return { ok, why: rs.map((r) => `${r.ok ? 'yes' : 'no'}: ${r.why}`).join(cond.op === 'and' ? ' AND ' : ' OR ') };
  }
  const v = N(ctx.value);
  const mem = ctx.memory || {};
  switch (cond.kind) {
    case 'cmp': {
      const x = N(cond.value);
      if (v == null || x == null) return { ok: false, why: 'no number to compare' };
      const ok = { '>': v > x, '>=': v >= x, '<': v < x, '<=': v <= x, '==': v === x, '!=': v !== x }[cond.op || '>'];
      return { ok: !!ok, why: `${v} ${cond.op || '>'} ${x}` };
    }
    case 'crosses': {
      const x = N(cond.value), prev = N(mem.last);
      if (v == null || x == null) return { ok: false, why: 'no number' };
      const above = cond.dir !== 'below';
      // The first check has no previous value: it counts when already past the line (the person wants to know now).
      const was = prev == null ? true : above ? prev <= x : prev >= x;
      const is = above ? v > x : v < x;
      return { ok: was && is, why: `${prev ?? '?'} -> ${v} ${above ? 'above' : 'below'} ${x}` };
    }
    case 'changed': {
      const cur = ctx.value ?? ctx.text;
      const ok = mem.last === undefined ? false : JSON.stringify(cur) !== JSON.stringify(mem.last);
      return { ok, why: ok ? 'changed since the last check' : mem.last === undefined ? 'first check, nothing to compare' : 'same as before' };
    }
    case 'movedPct': {
      const ref = N(cond.since === 'last' ? mem.last : mem.notified ?? mem.last);
      const pct = Math.abs(N(cond.pct) ?? 0);
      if (v == null) return { ok: false, why: 'no number' };
      if (ref == null || ref === 0) return { ok: mem.notified === undefined && cond.firstTime !== false, why: 'first value' };
      const move = ((v - ref) / Math.abs(ref)) * 100;
      const dir = cond.dir || 'any';
      const ok = dir === 'up' ? move >= pct : dir === 'down' ? move <= -pct : Math.abs(move) >= pct;
      return { ok, why: `moved ${Math.round(move * 100) / 100}% since ${ref}` };
    }
    case 'contains': {
      const has = String(ctx.text ?? ctx.value ?? '').toLowerCase().includes(String(cond.text || '').toLowerCase());
      return { ok: cond.not ? !has : has, why: `${cond.not ? 'lacks' : 'has'} "${cond.text}"` };
    }
    case 'time': return { ok: inWindow(ctx.now ?? Date.now(), cond.from || '00:00', cond.to || '23:59', ctx.tz), why: `between ${cond.from} and ${cond.to}` };
    case 'weekday': {
      const wd = partsIn(ctx.now ?? Date.now(), ctx.tz).wd;
      return { ok: (cond.days || []).map(Number).includes(wd), why: `weekday ${wd}` };
    }
    case 'not': { const r = evaluate(cond.item, ctx); return { ok: !r.ok, why: `not (${r.why})` }; }
    default: return { ok: false, why: `unknown condition ${cond.kind}` };
  }
}

/** Whether a condition (tree) needs a previous value (the engine then keeps one). */
export function usesMemory(cond) {
  if (!cond) return false;
  if (Array.isArray(cond)) return cond.some(usesMemory);
  if (cond.items) return cond.items.some(usesMemory);
  if (cond.item) return usesMemory(cond.item);
  return ['crosses', 'changed', 'movedPct'].includes(cond.kind);
}
