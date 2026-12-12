// Spreadsheet operations that change a range of cells: sort, fill (the drag handle at the corner of the
// selection), merge and unmerge, and the values a column filter offers. Pure functions over one sheet of the
// book model (src/docs/model.js) and the formula module (src/docs/formula.js), so they run in the editor and
// in unit tests the same way. A range is { c1, r1, c2, r2 } (zero based, inclusive).

/**
 * The value a cell shows, for sorting and filtering (formulas give their computed value).
 * @param {object} sh sheet
 * @param {object} F formula module
 * @param {{ value: (sh: object, a: string) => any }} calc
 */
export function valueAt(sh, F, calc, c, r) {
  const cell = sh.cells[F.addr(c, r)];
  if (!cell) return null;
  const v = cell.f ? calc.value(sh, F.addr(c, r)) : cell.v;
  return F.isErr(v) ? null : v ?? null;
}

/** Compares two cell values like spreadsheet programs: numbers before text, empty cells always last. */
export function compareValues(a, b, desc = false) {
  const ea = a === null || a === '';
  const eb = b === null || b === '';
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  const na = typeof a === 'number';
  const nb = typeof b === 'number';
  let d;
  if (na && nb) d = a - b;
  else if (na !== nb) d = na ? -1 : 1;
  else d = String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return desc ? -d : d;
}

/**
 * Sorts the rows of a range by one column. Whole rows of the range move together; formulas inside move
 * with their row (relative references shift by the distance moved). The first row stays put when it is a
 * header.
 * @returns {boolean} true when something moved
 */
export function sortRange(sh, F, calc, g, col, { desc = false, header = false } = {}) {
  const top = g.r1 + (header ? 1 : 0);
  if (top >= g.r2) return false;
  const rows = [];
  for (let r = top; r <= g.r2; r++) {
    const cells = [];
    for (let c = g.c1; c <= g.c2; c++) cells.push(sh.cells[F.addr(c, r)] ? structuredClone(sh.cells[F.addr(c, r)]) : null);
    rows.push({ r, key: valueAt(sh, F, calc, col, r), cells });
  }
  const order = rows.map((x, i) => ({ ...x, i })).sort((a, b) => compareValues(a.key, b.key, desc) || a.i - b.i);
  if (order.every((x, i) => x.i === i)) return false;
  order.forEach((x, i) => {
    const r = top + i;
    x.cells.forEach((cell, k) => {
      const a = F.addr(g.c1 + k, r);
      if (!cell) { delete sh.cells[a]; return; }
      if (cell.f) cell.f = F.shiftFormula(cell.f, r - x.r, 0);
      sh.cells[a] = cell;
    });
  });
  return true;
}

/** Guesses the next values of a run: numbers with a common step, or text ending in a number ("Item 1"). */
function series(values) {
  if (values.length && values.every((v) => typeof v === 'number')) {
    if (values.length === 1) return null;
    const step = values[1] - values[0];
    const linear = values.every((v, i) => i === 0 || Math.abs(v - values[i - 1] - step) < 1e-9);
    return linear ? (k) => round(values[0] + step * k) : null;
  }
  const m = values.map((v) => (typeof v === 'string' ? /^(.*?)(\d+)$/.exec(v) : null));
  if (values.length && m.every((x) => x && x[1] === m[0][1])) {
    const nums = m.map((x) => Number(x[2]));
    const step = nums.length > 1 ? nums[1] - nums[0] : 1;
    if (nums.every((n, i) => i === 0 || n - nums[i - 1] === step)) {
      const width = m[0][2].length;
      return (k) => { const n = nums[0] + step * k; return `${m[0][1]}${n >= 0 ? String(n).padStart(width, '0') : n}`; };
    }
  }
  return null;
}
const round = (v) => Math.round(v * 1e10) / 1e10;

/**
 * Fills a target range from a source range at its edge (the fill handle). Down or right continues a
 * series when the source is one (1, 2, 3 or "Item 1", "Item 2"), else repeats the source; formulas shift
 * like a paste; styles are copied. Up and left work the same way backwards.
 * @param {{c1:number,r1:number,c2:number,r2:number}} src
 * @param {{c1:number,r1:number,c2:number,r2:number}} dst the whole range after the drag (contains src)
 * @returns {boolean}
 */
export function fillRange(sh, F, src, dst) {
  const down = dst.r2 > src.r2;
  const up = dst.r1 < src.r1;
  const right = dst.c2 > src.c2;
  const left = dst.c1 < src.c1;
  const vertical = down || up;
  if (!vertical && !right && !left) return false;
  const lanes = vertical ? range(src.c1, src.c2) : range(src.r1, src.r2);
  const along = vertical ? range(src.r1, src.r2) : range(src.c1, src.c2);
  const n = along.length;
  const at = (lane, i) => (vertical ? [lane, i] : [i, lane]);
  const targets = vertical ? (down ? range(src.r2 + 1, dst.r2) : range(dst.r1, src.r1 - 1).reverse()) : (right ? range(src.c2 + 1, dst.c2) : range(dst.c1, src.c1 - 1).reverse());
  const back = up || left;
  for (const lane of lanes) {
    const cells = along.map((i) => sh.cells[F.addr(...at(lane, i))] || null);
    const plain = cells.every((x) => x && !x.f && x.v != null);
    const next = plain ? series(cells.map((x) => x.v)) : null;
    targets.forEach((pos, k) => {
      const a = F.addr(...at(lane, pos));
      const j = back ? (n - 1 - (k % n)) : k % n;
      const from = cells[j];
      if (next) {
        const idx = back ? -(k + 1) : n + k;
        sh.cells[a] = { v: next(idx), ...(cells[back ? 0 : n - 1].s ? { s: structuredClone(cells[back ? 0 : n - 1].s) } : {}) };
        return;
      }
      if (!from) { delete sh.cells[a]; return; }
      const cell = structuredClone(from);
      if (cell.f) {
        const d = pos - along[j];
        cell.f = vertical ? F.shiftFormula(cell.f, d, 0) : F.shiftFormula(cell.f, 0, d);
      }
      sh.cells[a] = cell;
    });
  }
  return true;
}
const range = (a, b) => { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; };

/** The merged area ({ c1, r1, c2, r2, ref }) that covers a cell, or null. */
export function mergeAt(sh, F, c, r) {
  for (const ref of sh.merges || []) {
    const m = box(F, ref);
    if (m && c >= m.c1 && c <= m.c2 && r >= m.r1 && r <= m.r2) return { ...m, ref };
  }
  return null;
}

function box(F, ref) {
  const [a, b] = String(ref).split(':');
  const p = F.parseAddr(a);
  const q = F.parseAddr(b || a);
  if (!p || !q) return null;
  return { c1: Math.min(p.c, q.c), r1: Math.min(p.r, q.r), c2: Math.max(p.c, q.c), r2: Math.max(p.r, q.r) };
}

/**
 * Merges a range into one cell. Like spreadsheet programs it keeps the top left value and clears the others;
 * merged areas that overlap the range are replaced.
 * @returns {{ merged: boolean, dropped: number }} dropped: how many other non empty cells were cleared
 */
export function mergeRange(sh, F, g) {
  if (g.c1 === g.c2 && g.r1 === g.r2) return { merged: false, dropped: 0 };
  sh.merges = (sh.merges || []).filter((ref) => { const m = box(F, ref); return !(m && m.c1 <= g.c2 && m.c2 >= g.c1 && m.r1 <= g.r2 && m.r2 >= g.r1); });
  let dropped = 0;
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
    if (c === g.c1 && r === g.r1) continue;
    const a = F.addr(c, r);
    const cell = sh.cells[a];
    if (!cell) continue;
    if (cell.f || (cell.v != null && cell.v !== '')) dropped++;
    delete sh.cells[a];
  }
  sh.merges.push(`${F.addr(g.c1, g.r1)}:${F.addr(g.c2, g.r2)}`);
  return { merged: true, dropped };
}

/** Removes every merged area that touches a range. @returns {number} how many were removed */
export function unmergeRange(sh, F, g) {
  const before = (sh.merges || []).length;
  sh.merges = (sh.merges || []).filter((ref) => { const m = box(F, ref); return !(m && m.c1 <= g.c2 && m.c2 >= g.c1 && m.r1 <= g.r2 && m.r2 >= g.r1); });
  return before - sh.merges.length;
}

/** The merged areas as boxes, for drawing. */
export function mergeBoxes(sh, F) {
  return (sh.merges || []).map((ref) => box(F, ref)).filter(Boolean);
}

/**
 * The distinct shown values of a column below a header row, for the filter list (at most 200, sorted).
 * @returns {string[]}
 */
export function columnValues(sh, F, calc, col, fromRow, toRow, loc) {
  const seen = new Set();
  for (let r = fromRow; r <= toRow; r++) {
    const cell = sh.cells[F.addr(col, r)];
    const v = cell ? (cell.f ? calc.value(sh, F.addr(col, r)) : cell.v) : null;
    seen.add(v == null ? '' : F.displayValue(v, cell?.s?.fmt, loc));
    if (seen.size >= 200) break;
  }
  return [...seen].sort((a, b) => compareValues(a === '' ? null : a, b === '' ? null : b));
}

/**
 * The rows a filter hides: filter is { col, from, to, keep: Set<string> } (shown values to keep).
 * @returns {Set<number>}
 */
export function hiddenRows(sh, F, calc, filter, loc) {
  const out = new Set();
  if (!filter) return out;
  for (let r = filter.from; r <= filter.to; r++) {
    const cell = sh.cells[F.addr(filter.col, r)];
    const v = cell ? (cell.f ? calc.value(sh, F.addr(filter.col, r)) : cell.v) : null;
    const shown = v == null ? '' : F.displayValue(v, cell?.s?.fmt, loc);
    if (!filter.keep.has(shown)) out.add(r);
  }
  return out;
}

/** Function names that start with what the person typed after "=" or "(" (for the formula hints). */
export function functionHints(F, text, max = 8) {
  const m = /([A-Za-z][A-Za-z0-9.]*)$/.exec(String(text || ''));
  if (!m || !/^=/.test(String(text).trim())) return [];
  const p = m[1].toUpperCase();
  return Object.keys(F.FUNCTIONS || {}).filter((n) => n.startsWith(p)).sort().slice(0, max);
}
