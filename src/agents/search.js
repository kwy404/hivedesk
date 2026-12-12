// Knowledge search of a custom assistant: the person's files cut into passages, ranked by BM25 with accents and
// case folded, so an answer can quote the passages it used and say which file each came from.
// Isomorphic (no node: imports): the Android app can run it on its own files too.

const STOP = new Set(('a o e de da do das dos em no na nos nas um uma uns umas para por com sem que se como mais mas ou ao aos as os ' +
  'the of and to in on for with is are was be by an at or as it this that from what which who how why when where do does ' +
  'el la los las y del en con por para que es un una lo al le les des du et est une pour dans qui ne pas sur der die das und ist zu den mit von il di che non per una sono').split(/\s+/));

/** Lower case, without accents. */
export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Words of a text (letters and digits, 2 or more characters, common words left out; CJK characters one by one). */
export function tokenize(s) {
  const out = [];
  for (const m of fold(s).matchAll(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu)) {
    const w = m[0];
    if (/[぀-ヿ㐀-鿿가-힯]/.test(w)) { for (const ch of w) out.push(ch); continue; }
    if (w.length < 2 || STOP.has(w)) continue;
    out.push(w);
  }
  return out;
}

/**
 * Cuts a text into passages of about `size` characters at paragraph or sentence ends, with a small overlap.
 * @returns {string[]}
 */
export function chunkText(text, { size = 700, overlap = 120 } = {}) {
  const s = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!s) return [];
  if (s.length <= size) return [s];
  const out = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(s.length, i + size);
    if (end < s.length) {
      const win = s.slice(i + Math.floor(size * 0.5), end);
      const cut = Math.max(win.lastIndexOf('\n\n'), win.lastIndexOf('. '), win.lastIndexOf('\n'));
      if (cut > 0) end = i + Math.floor(size * 0.5) + cut + 1;
    }
    const piece = s.slice(i, end).trim();
    if (piece) out.push(piece);
    if (end >= s.length) break;
    i = Math.max(i + 1, end - overlap);
  }
  return out;
}

/**
 * An index over files: [{ id, name, text }] -> passages with their word counts.
 * @param {Array<{ id: string, name: string, text: string }>} files
 */
export function buildIndex(files, o = {}) {
  const passages = [];
  for (const f of files || []) {
    chunkText(f.text, o).forEach((text, i) => {
      const words = tokenize(`${i === 0 ? `${f.name} ` : ''}${text}`);
      const tf = new Map();
      for (const w of words) tf.set(w, (tf.get(w) || 0) + 1);
      passages.push({ file: f.name, fileId: f.id, i, text, tf, len: words.length });
    });
  }
  const df = new Map();
  for (const p of passages) for (const w of p.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  const avg = passages.reduce((n, p) => n + p.len, 0) / Math.max(1, passages.length);
  return { passages, df, avg, n: passages.length };
}

/**
 * The best passages for a question (BM25, k1 1.2, b 0.75). Without any shared word, the first passages of
 * each file (a short file is still context for "what does my file say").
 * @returns {Array<{ file: string, fileId: string, i: number, text: string, score: number }>}
 */
export function searchIndex(index, query, k = 4) {
  if (!index?.n) return [];
  const q = [...new Set(tokenize(query))];
  const scored = [];
  for (const p of index.passages) {
    let s = 0;
    for (const w of q) {
      const f = p.tf.get(w);
      if (!f) continue;
      const idf = Math.log(1 + (index.n - index.df.get(w) + 0.5) / (index.df.get(w) + 0.5));
      s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (p.len / (index.avg || 1)))));
    }
    if (s > 0) scored.push({ file: p.file, fileId: p.fileId, i: p.i, text: p.text, score: Math.round(s * 1000) / 1000 });
  }
  if (!scored.length) {
    const seen = new Set();
    return index.passages.filter((p) => p.i === 0 && !seen.has(p.fileId) && seen.add(p.fileId)).slice(0, k).map((p) => ({ file: p.file, fileId: p.fileId, i: p.i, text: p.text, score: 0 }));
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, k);
}

/**
 * The knowledge block of the system prompt: numbered passages with their file names, and how to cite them.
 * @param {Array<{ file: string, text: string }>} hits
 * @returns {{ text: string, sources: Array<{ n: number, file: string, quote: string }> }}
 */
export function knowledgeBlock(hits, { maxChars = 2400 } = {}) {
  if (!hits?.length) return { text: '', sources: [] };
  const sources = [];
  const lines = [];
  let used = 0;
  for (const h of hits) {
    const quote = h.text.slice(0, Math.max(200, maxChars - used));
    if (used && used + quote.length > maxChars) break;
    used += quote.length;
    let n = sources.findIndex((s) => s.file === h.file) + 1;
    if (!n) { sources.push({ n: sources.length + 1, file: h.file, quote: quote.slice(0, 280) }); n = sources.length; }
    lines.push(`[${n}] (${h.file})\n${quote}`);
  }
  const text = 'Knowledge from the files the person gave this assistant. Use it when it answers the question, '
    + 'and cite the file you used by its name in square brackets, like [' + sources[0].file + '].\n\n' + lines.join('\n\n');
  return { text, sources };
}
