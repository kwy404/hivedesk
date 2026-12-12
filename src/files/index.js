// One entry point for every file the chat makes from an answer (contracts: "Files"). Isomorphic: no node:
// imports, so the Android app runs the same code in its WebView (android/web/files.js) and the engine serves
// it through the files.make command (src/files/plugin.js).
import { toDocument } from './markdown.js';
import { documentPdf } from './pdf.js';
import { documentDocx } from './docx.js';
import { workbookXlsx, specFromTables } from './xlsx.js';
import { deckPptx } from './pptx.js';
import { documentHtml } from './html.js';
import { zip } from './zip.js';

export const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8', json: 'application/json', zip: 'application/zip'
};
export const FORMATS = Object.keys(MIME);

const enc = (s) => new TextEncoder().encode(s);
const textOf = (c) => (typeof c === 'string' ? c : c && typeof c.markdown === 'string' ? c.markdown : JSON.stringify(c ?? '', null, 2));
const bad = (msg) => Object.assign(new Error(msg), { code: 'bad_request' });

/** Markdown tables of a text as { header, rows } for specFromTables. */
function tables(md) {
  const lines = md.split(/\r?\n/);
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const out = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].includes('|') || !/^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) continue;
    const header = cells(lines[i]);
    const rows = [];
    let j = i + 2;
    while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(cells(lines[j++]));
    out.push({ header, rows });
    i = j - 1;
  }
  return out;
}

/** A workbook spec from what the chat sends: a spec, { columns, rows }, markdown with tables, or plain lines. */
function sheetSpec(content, title) {
  if (content && typeof content === 'object' && Array.isArray(content.sheets)) return content;
  if (content && typeof content === 'object' && Array.isArray(content.rows)) return { title, sheets: [{ name: title || 'Sheet1', columns: content.columns || content.header, rows: content.rows }] };
  const md = textOf(content);
  return specFromTables(tables(md), title) || { title, sheets: [{ name: 'Sheet1', columns: [title || 'Text'], rows: md.split(/\r?\n/).filter((l) => l.trim()).map((l) => [l]) }] };
}

/**
 * Makes a file.
 * @param {{ format: string, name?: string, content: any, title?: string, lang?: string }} spec
 * @returns {Promise<{ name: string, mime: string, bytes: Uint8Array }>}
 */
export async function makeFile({ format, name, content, title, lang } = {}) {
  const fmt = String(format || '').toLowerCase();
  if (!MIME[fmt]) throw bad(`unknown file format: ${format}`);
  const file = String(name || `hivedesk.${fmt}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || `hivedesk.${fmt}`;
  const base = title || file.replace(/\.[^.]+$/, '');
  let bytes;
  switch (fmt) {
    case 'pdf': bytes = documentPdf(toDocument(content)).bytes; break;
    case 'docx': bytes = documentDocx(toDocument(content)).bytes; break;
    case 'xlsx': bytes = workbookXlsx(sheetSpec(content, base)).bytes; break;
    case 'pptx': bytes = deckPptx(content && typeof content === 'object' ? content : textOf(content), { title: base, lang }).bytes; break;
    case 'html': bytes = enc(documentHtml(textOf(content), { lang }).html); break;
    case 'json': bytes = enc(typeof content === 'string' ? content : JSON.stringify(content, null, 2)); break;
    case 'zip': {
      const list = Array.isArray(content) ? content : content?.files;
      if (!Array.isArray(list) || !list.length) throw bad('a ZIP needs a list of files');
      const entries = [];
      for (const f of list) {
        const ext = String(f.format || String(f.name || '').split('.').pop() || 'txt').toLowerCase();
        const made = MIME[ext] && ext !== 'zip' ? await makeFile({ format: ext, name: f.name, content: f.content, lang }) : { name: f.name || 'file.txt', bytes: enc(textOf(f.content)) };
        entries.push({ name: made.name, data: made.bytes });
      }
      bytes = zip(entries);
      break;
    }
    default: bytes = enc(textOf(content)); // csv, txt, md
  }
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  return { name: file, mime: MIME[fmt], bytes };
}
