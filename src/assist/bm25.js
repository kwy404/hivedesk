// Text chunking and BM25 ranking for local document search (RAG) and for finding similar past requests.
// No embeddings, no model: words folded to lower case without accents, common Portuguese and English words
// dropped, a light suffix trim. Isomorphic, no imports.

const STOP = new Set(('a o os as um uma uns umas de da do das dos em no na nos nas por para pra com sem que e ou se '
  + 'ao aos como mais mas foi ser sao era esta este isso isto essa esse ela ele eles elas eu voce voces me te lhe '
  + 'seu sua seus suas meu minha nao sim ja muito qual quais quando onde porque entre sobre ate tem ter '
  + 'the an of to in on at for from by with and or is are was were be been it its this that these those as '
  + 'i you he she we they my your his her our their what which who how do does did not no yes can will would '
  + 'el la los las del un una y es por con para lo le les des du et est pour dans une der die das und ist').split(' '));

/** Lower case, accents removed. */
export function fold(s) {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** The search terms of a text. */
export function terms(text) {
  const out = [];
  for (const raw of fold(text).split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || raw.length < 2 || STOP.has(raw)) continue;
    let w = raw;
    // A light plural and verb ending trim, enough for "celulas" to meet "celula".
    if (w.length > 4) w = w.replace(/(oes|aes|ies|es|s)$/, (m) => (m === 'ies' ? 'y' : m === 'oes' || m === 'aes' ? 'ao' : ''));
    out.push(w);
  }
  return out;
}

/**
 * Cuts a document into overlapping chunks that keep their page number. Pages are found from the
 * "[page N]" markers src/extract/pdf.js writes.
 * @param {string} text
 * @param {{ size?: number, overlap?: number }} [o] size in characters
 * @returns {Array<{ text: string, page: number|null }>}
 */
export function chunkText(text, o = {}) {
  const size = Math.max(200, o.size || 900);
  const overlap = Math.min(Math.floor(size / 3), Math.max(0, o.overlap ?? 150));
  const s = String(text ?? '');
  const parts = [];
  const re = /\[page (\d+)\]\n?/g;
  let m, last = 0, page = null;
  while ((m = re.exec(s))) {
    if (m.index > last) parts.push({ page, text: s.slice(last, m.index) });
    page = Number(m[1]);
    last = m.index + m[0].length;
  }
  parts.push({ page, text: s.slice(last) });
  const out = [];
  for (const p of parts) {
    const t = p.text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (!t) continue;
    let i = 0;
    while (i < t.length) {
      let end = Math.min(t.length, i + size);
      if (end < t.length) {
        // End at a paragraph or sentence break when one is near.
        const win = t.slice(i + Math.floor(size * 0.6), end);
        const br = Math.max(win.lastIndexOf('\n\n'), win.lastIndexOf('. '), win.lastIndexOf('\n'));
        if (br > 0) end = i + Math.floor(size * 0.6) + br + 1;
      }
      out.push({ text: t.slice(i, end).trim(), page: p.page });
      if (end >= t.length) break;
      i = Math.max(i + 1, end - overlap);
    }
  }
  return out.filter((c) => c.text);
}

/**
 * A BM25 index over items { id, text, ... }.
 * @param {{ k1?: number, b?: number }} [o]
 */
export function createIndex(o = {}) {
  const k1 = o.k1 ?? 1.4, b = o.b ?? 0.75;
  /** @type {Map<string, { item: any, tf: Map<string, number>, len: number }>} */
  const docs = new Map();
  const df = new Map();
  let totalLen = 0;

  function add(item) {
    if (docs.has(item.id)) remove(item.id);
    const ts = terms(`${item.title || ''} ${item.text || ''}`);
    const tf = new Map();
    for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    docs.set(item.id, { item, tf, len: ts.length });
    totalLen += ts.length;
  }

  function remove(id) {
    const d = docs.get(id);
    if (!d) return false;
    for (const t of d.tf.keys()) { const n = (df.get(t) || 1) - 1; if (n) df.set(t, n); else df.delete(t); }
    totalLen -= d.len;
    docs.delete(id);
    return true;
  }

  /**
   * @param {string} query
   * @param {{ limit?: number, filter?: (item: any) => boolean, minScore?: number }} [so]
   * @returns {Array<{ item: any, score: number }>}
   */
  function search(query, so = {}) {
    const q = [...new Set(terms(query))];
    if (!q.length || !docs.size) return [];
    const N = docs.size;
    const avg = totalLen / N || 1;
    const res = [];
    for (const d of docs.values()) {
      if (so.filter && !so.filter(d.item)) continue;
      let score = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const n = df.get(t) || 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / avg));
      }
      if (score > (so.minScore ?? 0)) res.push({ item: d.item, score });
    }
    res.sort((x, y) => y.score - x.score);
    return res.slice(0, so.limit || 5);
  }

  return { add, remove, search, get size() { return docs.size; }, items: () => [...docs.values()].map((d) => d.item) };
}

/** Word overlap of two texts, 0..1 (Jaccard over terms), to tell how similar two requests are. */
export function similarity(a, b) {
  const x = new Set(terms(a)), y = new Set(terms(b));
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}
