// The calculators of the knowledge kits, by id. Packs name the tools they offer (pack.tools); the window
// gets their specs (fields without the code) and runs them through the engine command kits.tool, which
// checks every input here first. Isomorphic, no node: imports.
import { MEDICAL } from './medical.js';
import { ENGINEERING, UNITS } from './engineering.js';
import { FINANCE } from './finance.js';
import { SCIENCE } from './science.js';

export const TOOLS = Object.fromEntries([...MEDICAL, ...ENGINEERING, ...FINANCE, ...SCIENCE].map((t) => [t.id, t]));
export const TOOL_IDS = Object.keys(TOOLS);
export { UNITS };

const fail = (field, reason, msg) => Object.assign(new Error(msg || `${field}: ${reason}`), { code: 'bad_input', field, reason });

/** A number from user input: "1.5", "1,5", " 70 " (empty means missing). */
export function toNumber(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/\s+/g, '');
  if (!s) return null;
  const norm = /^-?\d{1,3}(\.\d{3})+,\d+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(',', '.');
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

/** The serializable spec of a tool (what the window needs to draw its form). */
export function toolSpec(id) {
  const t = TOOLS[id];
  if (!t) return null;
  const fields = t.fields.map((f) => ({ ...f, type: f.type || 'number' }));
  const spec = { id: t.id, group: t.group, fields };
  if (fields.some((f) => f.type === 'unit')) spec.units = Object.fromEntries(Object.entries(UNITS).map(([q, u]) => [q, Object.keys(u)]));
  return spec;
}

/**
 * Checks and converts the input of a tool.
 * @throws err.code 'bad_input' with err.field and err.reason ('required' | 'number' | 'range' | 'option')
 */
export function checkInput(id, input = {}) {
  const t = TOOLS[id];
  if (!t) throw Object.assign(new Error(`unknown tool ${id}`), { code: 'not_found' });
  const out = {};
  for (const f of t.fields) {
    const raw = input[f.id];
    const type = f.type || 'number';
    if (type === 'bool') { out[f.id] = raw === true || raw === 'true' || raw === 1 || raw === '1' || raw === 'on'; continue; }
    const empty = raw == null || String(raw).trim() === '';
    if (empty) {
      if (f.optional) continue;
      throw fail(f.id, 'required');
    }
    if (type === 'number') {
      const n = toNumber(raw);
      if (!Number.isFinite(n)) throw fail(f.id, 'number');
      if ((f.min != null && n < f.min) || (f.max != null && n > f.max)) throw fail(f.id, 'range');
      out[f.id] = n;
    } else if (type === 'select') {
      const v = String(raw);
      if (!f.options.includes(v)) throw fail(f.id, 'option');
      out[f.id] = v;
    } else if (type === 'unit') {
      const v = String(raw);
      const q = out[f.of] ?? input[f.of];
      if (!UNITS[q] || !(v in UNITS[q])) throw fail(f.id, 'option');
      out[f.id] = v;
    } else {
      out[f.id] = String(raw).slice(0, 20000);
    }
  }
  return out;
}

/**
 * Runs a tool.
 * @returns {{ tool: string, values: Array<{ id: string, value: number, unit?: string, digits?: number }>, category?: string, warnings: string[], notes: string[] }}
 */
export function runTool(id, input = {}) {
  const args = checkInput(id, input);
  let r;
  try {
    r = TOOLS[id].run(args);
  } catch (err) {
    if (err.code === 'bad_input') throw err;
    // The statistics engine says 'bad_data' (too few values, different lengths).
    throw Object.assign(new Error(err.message), { code: 'bad_input', field: TOOLS[id].fields[0].id, reason: 'data' });
  }
  return { tool: id, values: r.values || [], ...(r.category ? { category: r.category } : {}), warnings: r.warnings || [], notes: r.notes || [] };
}
