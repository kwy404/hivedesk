// The personal knowledge base: the person's documents, notes and the chats they opted in, cut into chunks and
// ranked with BM25 for the document search tool and for citations (document name and page). Stored in one
// JSON file under the learn folder; nothing leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import { chunkText, createIndex, terms } from '../assist/bm25.js';
import { extractPdf } from '../extract/pdf.js';
import { extractDocx } from '../extract/docx.js';
import { decodeText, htmlToText, rtfToText, looksBinary } from '../extract/text.js';
import { openZip } from '../extract/zip.js';
import { decodeEntities } from '../extract/xml.js';

export const KB_LIMITS = Object.freeze({ docs: 500, totalChars: 6_000_000, docChars: 1_500_000, nameChars: 200 });
const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * Reads the text of a file by its name and bytes (PDF with page markers, DOCX, HTML, RTF, plain text).
 * @returns {Promise<{ text: string, pages?: number, error?: { code: string, message: string } }>}
 */
export async function extractFile(name, bytes) {
  const ext = path.extname(String(name || '')).toLowerCase();
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (ext === '.pdf' || buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    const r = await extractPdf(buf, { pageMarkers: true });
    return { text: r.text, pages: r.pages, ...(r.error ? { error: r.error } : {}) };
  }
  if (ext === '.docx') return { text: extractDocx(buf).text };
  if (['.pptx', '.xlsx', '.odt', '.odp', '.ods'].includes(ext)) {
    try { return officeText(ext, buf); } catch (err) { return { text: '', error: { code: err.code || 'corrupt', message: 'This file could not be opened.' } }; }
  }
  if (looksBinary(buf)) return { text: '', error: { code: 'unsupported', message: 'This kind of file cannot be read as text.' } };
  const raw = decodeText(buf);
  if (ext === '.html' || ext === '.htm') return { text: htmlToText(raw).text };
  if (ext === '.rtf') return { text: rtfToText(raw) };
  return { text: raw };
}

const xmlText = (x) => decodeEntities(String(x).replace(/<[^>]+>/g, ''));
const byNumber = (re) => (a, b) => Number(re.exec(a)?.[1] || 0) - Number(re.exec(b)?.[1] || 0);

/**
 * The text of PPTX (one "[page N]" per slide, with speaker notes), XLSX (one per sheet, cells separated by tabs)
 * and OpenDocument text, slides and sheets (paragraphs and cells of content.xml).
 */
export function officeText(ext, buf) {
  const zip = openZip(buf);
  const parts = [];
  if (ext === '.pptx') {
    const re = /^ppt\/slides\/slide(\d+)\.xml$/;
    const slides = zip.names.filter((n) => re.test(n)).sort(byNumber(re));
    slides.forEach((n, i) => {
      const xml = zip.text(n) || '';
      const paras = [...xml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)].map((m) => [...m[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => xmlText(t[1])).join('')).filter((t) => t.trim());
      const num = re.exec(n)[1];
      const notes = zip.text(`ppt/notesSlides/notesSlide${num}.xml`);
      const noteText = notes ? [...notes.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => xmlText(t[1])).join(' ').replace(/\s+/g, ' ').trim() : '';
      parts.push(`[page ${i + 1}]\n${paras.join('\n')}${noteText && !/^\d+$/.test(noteText) ? `\nNotes: ${noteText}` : ''}`);
    });
    return { text: parts.join('\n'), pages: slides.length };
  }
  if (ext === '.xlsx') {
    const shared = [...(zip.text('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join(''));
    const re = /^xl\/worksheets\/sheet(\d+)\.xml$/;
    const sheets = zip.names.filter((n) => re.test(n)).sort(byNumber(re));
    sheets.forEach((n, i) => {
      const rows = [...(zip.text(n) || '').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
        const type = /\bt="([^"]+)"/.exec(c[1])?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] || '')?.[1];
        if (type === 's') return shared[Number(v)] ?? '';
        if (type === 'inlineStr') return xmlText(/<is>([\s\S]*?)<\/is>/.exec(c[2] || '')?.[1] || '');
        return v != null ? xmlText(v) : '';
      }).join('\t').replace(/\t+$/, '')).filter((r) => r.trim());
      parts.push(`[page ${i + 1}]\n${rows.join('\n')}`);
    });
    return { text: parts.join('\n'), pages: sheets.length };
  }
  const xml = zip.text('content.xml') || '';
  if (ext === '.odp') {
    const pages = [...xml.matchAll(/<draw:page\b[\s\S]*?<\/draw:page>/g)];
    pages.forEach((p, i) => parts.push(`[page ${i + 1}]\n${[...p[0].matchAll(/<text:(?:p|h)\b[^>]*>([\s\S]*?)<\/text:(?:p|h)>/g)].map((m) => xmlText(m[1])).filter((t) => t.trim()).join('\n')}`));
    return { text: parts.join('\n'), pages: pages.length };
  }
  if (ext === '.ods') {
    const rows = [...xml.matchAll(/<table:table-row\b[\s\S]*?<\/table:table-row>/g)].map((r) => [...r[0].matchAll(/<table:table-cell\b[^>]*?(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)].map((c) => xmlText((c[1] || '').replace(/<\/text:p>/g, ' '))).join('\t').trim()).filter(Boolean);
    return { text: rows.join('\n') };
  }
  return { text: [...xml.matchAll(/<text:(?:p|h)\b[^>]*>([\s\S]*?)<\/text:(?:p|h)>/g)].map((m) => xmlText(m[1].replace(/<text:(?:s|tab|line-break)\b[^>]*\/>/g, ' '))).join('\n').trim() };
}

/**
 * @param {{ file?: string | null, now?: () => number }} o  file: null keeps everything in memory (tests)
 */
export function createKb(o = {}) {
  const now = o.now || Date.now;
  let data = { docs: [], chunks: [] };
  if (o.file) { try { const d = JSON.parse(fs.readFileSync(o.file, 'utf8')); if (Array.isArray(d.docs) && Array.isArray(d.chunks)) data = d; } catch { /* a new base */ } }
  const index = createIndex();
  const docsById = () => new Map(data.docs.map((d) => [d.id, d]));
  for (const c of data.chunks) index.add(c);
  let seq = 0;

  function save() {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, o.file);
  }

  const totalChars = () => data.chunks.reduce((s, c) => s + c.text.length, 0);

  /**
   * Adds (or replaces, by source key) a document.
   * @param {{ name: string, text: string, kind?: 'file'|'chat'|'note', key?: string, chatId?: string }} spec
   */
  function addText(spec) {
    const name = String(spec?.name || '').trim().slice(0, KB_LIMITS.nameChars) || 'untitled';
    const text = String(spec?.text || '').slice(0, KB_LIMITS.docChars);
    if (!text.trim()) throw fail('empty', 'There is no text to add.');
    const key = spec.key ? String(spec.key).slice(0, 300) : null;
    if (key) { const old = data.docs.find((d) => d.key === key); if (old) remove(old.id, { keep: true }); }
    if (data.docs.length >= KB_LIMITS.docs) throw fail('full', `The knowledge base holds at most ${KB_LIMITS.docs} documents. Remove some first.`);
    if (totalChars() + text.length > KB_LIMITS.totalChars) throw fail('full', 'The knowledge base is full. Remove some documents first.');
    const id = `d${now().toString(36)}${(++seq).toString(36)}`;
    const kind = ['file', 'chat', 'note'].includes(spec.kind) ? spec.kind : 'file';
    const chunks = chunkText(text).map((c, i) => ({ id: `${id}_${i}`, docId: id, page: c.page, text: c.text }));
    const pages = chunks.reduce((m, c) => Math.max(m, c.page || 0), 0) || null;
    const doc = { id, name, kind, ...(key ? { key } : {}), ...(spec.chatId ? { chatId: String(spec.chatId).slice(0, 80) } : {}), chars: text.length, chunks: chunks.length, pages, addedAt: new Date(now()).toISOString() };
    data.docs.push(doc);
    for (const c of chunks) { data.chunks.push(c); index.add(c); }
    save();
    return doc;
  }

  /** Adds a file by name and bytes, read with src/extract. */
  async function addFile({ name, bytes }) {
    const r = await extractFile(name, bytes);
    if (!r.text.trim()) throw fail(r.error?.code || 'no_text', r.error?.message || 'No text was found in this file.');
    return addText({ name, text: r.text, kind: 'file', key: `file:${name}` });
  }

  /** Adds or refreshes a chat the person opted in (its messages as one document). */
  function addChat({ chatId, title, messages }) {
    const text = (Array.isArray(messages) ? messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content)}`).join('\n\n');
    return addText({ name: title || 'Chat', text, kind: 'chat', key: `chat:${chatId}`, chatId });
  }

  function remove(id, { keep = false } = {}) {
    const before = data.docs.length;
    data.docs = data.docs.filter((d) => d.id !== id);
    if (data.docs.length === before) return false;
    for (const c of data.chunks) if (c.docId === id) index.remove(c.id);
    data.chunks = data.chunks.filter((c) => c.docId !== id);
    if (!keep) save();
    return true;
  }

  function removeChat(chatId) {
    const d = data.docs.find((x) => x.key === `chat:${chatId}`);
    return d ? remove(d.id) : false;
  }

  /**
   * @param {string} query
   * @param {{ limit?: number, kinds?: string[] }} [so]
   * @returns {Array<{ doc: string, docId: string, kind: string, page: number|null, text: string, score: number }>}
   */
  function search(query, so = {}) {
    const byId = docsById();
    const kinds = so.kinds ? new Set(so.kinds) : null;
    const hits = index.search(query, { limit: (so.limit || 5) * 3, filter: (c) => byId.has(c.docId) && (!kinds || kinds.has(byId.get(c.docId).kind)) });
    // At most two chunks from one page of one document, so one long file does not fill every slot.
    const seen = new Map();
    const out = [];
    const q = [...new Set(terms(query))];
    for (const h of hits) {
      const k = `${h.item.docId}:${h.item.page}`;
      if ((seen.get(k) || 0) >= 2) continue;
      seen.set(k, (seen.get(k) || 0) + 1);
      const d = byId.get(h.item.docId);
      // coverage: the share of the query words found in the chunk (BM25 alone is small while the base has few chunks).
      const words = new Set(terms(h.item.text));
      const coverage = q.length ? Math.round((q.filter((t) => words.has(t)).length / q.length) * 100) / 100 : 0;
      out.push({ doc: d.name, docId: d.id, kind: d.kind, page: h.item.page ?? null, text: h.item.text, score: Math.round(h.score * 1000) / 1000, coverage });
      if (out.length >= (so.limit || 5)) break;
    }
    return out;
  }

  return {
    addText, addFile, addChat, remove, removeChat, search,
    list: () => data.docs.map((d) => ({ ...d })),
    /** The chunks of one document (for the export), with their pages. */
    chunksOf: (id) => data.chunks.filter((c) => c.docId === id).map((c) => ({ page: c.page, text: c.text })),
    hasChat: (chatId) => data.docs.some((d) => d.key === `chat:${chatId}`),
    clear() { data = { docs: [], chunks: [] }; for (const c of index.items()) index.remove(c.id); save(); },
    get size() { return data.docs.length; },
    stats: () => ({ docs: data.docs.length, chunks: data.chunks.length, chars: totalChars() })
  };
}
