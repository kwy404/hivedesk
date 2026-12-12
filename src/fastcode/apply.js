// Fast apply: merges search and replace edits into a file without asking a model. A small model often copies
// the text to replace with a wrong indent, a missing trailing space or one changed word; rewriting the whole
// file to fix that costs thousands of tokens. Here the edit lands anyway, by steps that get looser only when
// the stricter one finds nothing:
//   exact      the search text is in the file once
//   trailing   the same lines when spaces at line ends are ignored
//   indent     the same lines when the indentation is ignored; the replacement is re-indented to fit
//   fuzzy      the most similar block of lines (character similarity, at least 0.85, and clearly better
//              than the second best), so a typo in the copied text still finds its place
// Pure functions, no node: imports (the editor in the browser and the Android app can share them).

/** @typedef {{ ok: true, text: string, how: 'exact'|'trailing'|'indent'|'fuzzy'|'append', line: number, score?: number }} Applied */
/** @typedef {{ ok: false, code: 'not_found'|'ambiguous'|'empty', error: string, near?: Array<{ line: number, score: number }> }} NotApplied */

export const FUZZY_MIN = 0.85;
const FUZZY_GAP = 0.04;
const MAX_FUZZY_CELLS = 4e6;

const splitLines = (s) => String(s).split('\n');
const lead = (l) => /^[ \t]*/.exec(l)[0];

/** Levenshtein distance with a row buffer; stops early when it already exceeds max. */
export function editDistance(a, b, max = Infinity) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** 0..1, 1 when equal. */
export function similarity(a, b) {
  const n = Math.max(a.length, b.length);
  if (!n) return 1;
  return 1 - editDistance(a, b) / n;
}

/** Start indexes (line numbers) where `want` lines match `lines` under `eq`. */
function findLineMatches(lines, want, eq) {
  const out = [];
  for (let i = 0; i + want.length <= lines.length; i++) {
    let ok = true;
    for (let k = 0; k < want.length; k++) { if (!eq(lines[i + k], want[k])) { ok = false; break; } }
    if (ok) out.push(i);
  }
  return out;
}

/** The smallest indentation of the non blank lines. */
function baseIndent(lines) {
  let best = null;
  for (const l of lines) {
    if (!l.trim()) continue;
    const s = lead(l);
    if (best == null || s.length < best.length) best = s;
  }
  return best || '';
}

/** Moves the replacement from the indentation the model used to the one the file has. */
export function reindent(replaceLines, fromIndent, toIndent) {
  if (fromIndent === toIndent) return replaceLines;
  return replaceLines.map((l) => {
    if (!l.trim()) return l;
    if (l.startsWith(fromIndent)) return toIndent + l.slice(fromIndent.length);
    return toIndent + l.replace(/^[ \t]*/, '');
  });
}

function spliceLines(lines, at, count, repl) {
  return [...lines.slice(0, at), ...repl, ...lines.slice(at + count)].join('\n');
}

/** Drops one trailing empty line a model adds after a block ("a\nb\n" searched in a file as "a\nb"). */
function trimBlock(s) {
  const l = splitLines(s);
  while (l.length > 1 && l[l.length - 1].trim() === '') l.pop();
  while (l.length > 1 && l[0].trim() === '') l.shift();
  return l;
}

/**
 * Applies one search and replace edit.
 * @param {string} source the file now
 * @param {string} search text the model says is in the file ('' appends replace at the end)
 * @param {string} replace the new text
 * @param {{ fuzzy?: boolean, min?: number }} [o]
 * @returns {Applied | NotApplied}
 */
export function applyEdit(source, search, replace, o = {}) {
  const src = String(source ?? '');
  const s = String(search ?? '');
  const r = String(replace ?? '');
  if (!s.trim()) {
    if (s === '' && !src) return { ok: true, text: r, how: 'append', line: 1 };
    if (s === '') return { ok: true, text: src + (src.endsWith('\n') || !r ? '' : '\n') + r, how: 'append', line: splitLines(src).length + 1 };
    return { ok: false, code: 'empty', error: 'the text to replace is empty' };
  }
  // 1. exact, once
  const first = src.indexOf(s);
  if (first !== -1) {
    if (src.indexOf(s, first + 1) !== -1) {
      const near = [];
      let at = first;
      while (at !== -1 && near.length < 4) { near.push({ line: src.slice(0, at).split('\n').length, score: 1 }); at = src.indexOf(s, at + 1); }
      return { ok: false, code: 'ambiguous', error: `the text to replace appears ${near.length > 3 ? 'several' : near.length} times; add a line before or after it so it matches once`, near };
    }
    return { ok: true, text: src.slice(0, first) + r + src.slice(first + s.length), how: 'exact', line: src.slice(0, first).split('\n').length };
  }
  const lines = splitLines(src);
  const want = trimBlock(s);
  // line based matches swap whole lines: the blank lines around both blocks are dropped alike
  const replBlock = r.trim() === '' ? [] : trimBlock(r);
  const single = (matches, how, eq) => {
    if (matches.length === 1) {
      const at = matches[0];
      let out = replBlock;
      if (how === 'indent') out = reindent(replBlock, baseIndent(want), baseIndent(lines.slice(at, at + want.length)));
      return { ok: true, text: spliceLines(lines, at, want.length, out), how, line: at + 1 };
    }
    if (matches.length > 1) return { ok: false, code: 'ambiguous', error: `the text to replace matches ${matches.length} places when ${eq}; add a line before or after it so it matches once`, near: matches.slice(0, 4).map((m) => ({ line: m + 1, score: 1 })) };
    return null;
  };
  // 2. trailing spaces ignored
  const t = single(findLineMatches(lines, want, (a, b) => a.trimEnd() === b.trimEnd()), 'trailing', 'spaces at line ends are ignored');
  if (t) return t;
  // 3. indentation ignored
  const ind = single(findLineMatches(lines, want, (a, b) => a.trim() === b.trim()), 'indent', 'indentation is ignored');
  if (ind) return ind;
  if (o.fuzzy === false) return { ok: false, code: 'not_found', error: 'the text to replace was not found; read the file again and copy it exactly' };
  // 4. fuzzy: the most similar block of the same number of lines (one more or one less too)
  const min = o.min ?? FUZZY_MIN;
  const target = want.map((l) => l.trim()).join('\n');
  const scored = [];
  const sizes = [want.length, want.length - 1, want.length + 1].filter((n) => n >= 1 && n <= lines.length);
  const cells = target.length * target.length * lines.length * sizes.length;
  if (cells > MAX_FUZZY_CELLS) return { ok: false, code: 'not_found', error: 'the text to replace was not found (the block is too large to search loosely); copy it exactly' };
  const trimmed = lines.map((l) => l.trim());
  for (const n of sizes) {
    for (let i = 0; i + n <= lines.length; i++) {
      const block = trimmed.slice(i, i + n).join('\n');
      // cheap bound first: very different lengths can never reach the minimum
      if (Math.abs(block.length - target.length) > (1 - min) * Math.max(block.length, target.length)) continue;
      scored.push({ at: i, n, score: similarity(block, target) });
    }
  }
  scored.sort((a, b) => b.score - a.score || Math.abs(a.n - want.length) - Math.abs(b.n - want.length));
  const best = scored[0];
  const near = scored.slice(0, 3).map((x) => ({ line: x.at + 1, score: Math.round(x.score * 100) / 100 }));
  if (!best || best.score < min) return { ok: false, code: 'not_found', error: 'the text to replace was not found; read the file again and copy it exactly', near };
  // a second place that is almost as similar (and does not overlap) makes the choice a guess
  const rival = scored.find((x) => x !== best && (x.at >= best.at + best.n || x.at + x.n <= best.at));
  if (rival && best.score - rival.score < FUZZY_GAP) return { ok: false, code: 'ambiguous', error: 'the text to replace is similar to more than one place; copy it exactly', near };
  const out = reindent(replBlock, baseIndent(want), baseIndent(lines.slice(best.at, best.at + best.n)));
  return { ok: true, text: spliceLines(lines, best.at, best.n, out), how: 'fuzzy', line: best.at + 1, score: Math.round(best.score * 1000) / 1000 };
}

const OPEN = /^\s*<{5,9} ?SEARCH\s*$/;
const MID = /^\s*={5,9}\s*$/;
const CLOSE = /^\s*>{5,9} ?REPLACE\s*$/;
const FENCE = /^\s*```/;

/**
 * Reads SEARCH/REPLACE blocks from a model answer. The path is the last non empty line before the block that
 * looks like a file name (a fence line is skipped), or the previous block's path.
 *   src/app.js
 *   <<<<<<< SEARCH
 *   old lines
 *   =======
 *   new lines
 *   >>>>>>> REPLACE
 * @param {string} text
 * @returns {{ blocks: Array<{ path: string, search: string, replace: string }>, open: { path: string, search: string, replace: string, phase: 'search'|'replace' } | null }}
 */
export function parseBlocks(text) {
  const lines = splitLines(String(text ?? '').replace(/\r\n/g, '\n'));
  const blocks = [];
  let path = '';
  let cur = null;
  let lastText = '';
  for (const line of lines) {
    if (!cur) {
      if (OPEN.test(line)) { cur = { path: lastText || path, search: [], replace: [], phase: 'search' }; continue; }
      const s = line.trim().replace(/^[#*`]+|[*`:]+$/g, '').trim();
      if (s && !FENCE.test(line) && /^[\w./\\@+~-]+\.[\w]{1,8}$/.test(s)) lastText = s;
      continue;
    }
    if (cur.phase === 'search' && MID.test(line)) { cur.phase = 'replace'; continue; }
    if (cur.phase === 'replace' && CLOSE.test(line)) {
      blocks.push({ path: cur.path, search: cur.search.join('\n'), replace: cur.replace.join('\n') });
      path = cur.path;
      cur = null;
      continue;
    }
    cur[cur.phase].push(line);
  }
  return { blocks, open: cur ? { path: cur.path, search: cur.search.join('\n'), replace: cur.replace.join('\n'), phase: cur.phase } : null };
}

/**
 * Applies blocks to a set of files, in order (a later block sees the earlier ones). Files missing from the set
 * are read with `read` (null when they do not exist: an empty search then creates them).
 * @param {Record<string, string>} files
 * @param {Array<{ path: string, search: string, replace: string }>} blocks
 * @param {{ read?: (path: string) => string | null, fuzzy?: boolean }} [o]
 * @returns {{ files: Record<string, string>, results: Array<{ path: string, ok: boolean, how?: string, line?: number, error?: string }> }}
 */
export function applyBlocks(files, blocks, o = {}) {
  const out = { ...files };
  const results = [];
  for (const b of blocks || []) {
    const p = String(b.path || '').replace(/\\/g, '/');
    if (!p) { results.push({ path: '', ok: false, error: 'a block has no file name' }); continue; }
    if (!(p in out)) out[p] = o.read ? o.read(p) : null;
    const cur = out[p];
    if (cur == null && b.search.trim()) { results.push({ path: p, ok: false, error: `${p} does not exist` }); continue; }
    const r = applyEdit(cur ?? '', b.search, b.replace, { fuzzy: o.fuzzy });
    if (r.ok) { out[p] = r.text; results.push({ path: p, ok: true, how: r.how, line: r.line, ...(r.score ? { score: r.score } : {}) }); }
    else results.push({ path: p, ok: false, error: r.error });
  }
  for (const k of Object.keys(out)) if (out[k] == null) delete out[k];
  return { files: out, results };
}

/**
 * How many characters the model did not have to write: the file length against the edit length. The time
 * saved is that difference at the measured speed (about 3.5 characters per token).
 * @param {number} fileChars
 * @param {number} editChars
 * @param {number} tps tokens per second
 */
export function savedByDiff(fileChars, editChars, tps) {
  const chars = Math.max(0, (fileChars || 0) - (editChars || 0));
  const tokens = Math.round(chars / 3.5);
  return { chars, tokens, ms: tps > 0 ? Math.round((tokens / tps) * 1000) : 0 };
}
