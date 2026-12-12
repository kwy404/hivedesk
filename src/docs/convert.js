// Opening any supported file as an editor model and saving a model in any supported format: one place for
// the engine commands (src/docs/index.js), the tests and the smoke stage. Isomorphic (no node: imports).
//   Documents: DOCX, ODT, Markdown, HTML, plain text in; DOCX, ODT, PDF, Markdown, HTML out.
//   Workbooks: XLSX, ODS, CSV, TSV in; XLSX, ODS, CSV, PDF, HTML, Markdown out.
//   Decks:     PPTX, ODP in (and Markdown with "---" slides when asked); PPTX, ODP, PDF, HTML, Markdown out.
import { readDocx, writeDocx } from './docx.js';
import { readXlsx, writeXlsx } from './xlsx.js';
import { readPptx, writePptx } from './pptx.js';
import { readOdt, writeOdt, readOds, writeOds, readOdp, writeOdp } from './odf.js';
import { readCsv, writeCsv } from './csv.js';
import { readMarkdown, readMarkdownDeck, readHtml, writeMarkdown, writeHtml } from './markup.js';
import { normalize, normDoc, runsOf } from './model.js';
import { modelPdf } from './pdf.js';

export const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  pdf: 'application/pdf',
  csv: 'text/csv; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8'
};

/** The kind of editor each file extension opens in. */
export const OPENS = {
  docx: 'doc', odt: 'doc', md: 'doc', markdown: 'doc', txt: 'doc', html: 'doc', htm: 'doc',
  xlsx: 'sheet', ods: 'sheet', csv: 'sheet', tsv: 'sheet',
  pptx: 'deck', odp: 'deck'
};

/** The formats each kind saves to, the native Office one first. */
export const SAVES = {
  doc: ['docx', 'pdf', 'odt', 'md', 'html'],
  sheet: ['xlsx', 'pdf', 'ods', 'csv', 'html', 'md'],
  deck: ['pptx', 'pdf', 'odp', 'html', 'md']
};

const bad = (code, msg) => Object.assign(new Error(msg), { code });
export const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(String(name || ''))?.[1] || '').toLowerCase();
const baseOf = (name) => String(name || '').replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '');
const enc = (s) => new TextEncoder().encode(s);

/** The editor kind of a file name, or null when the editors cannot open it. */
export const kindOfName = (name) => OPENS[extOf(name)] || null;

/**
 * Opens a file as an editor model.
 * @param {string} name file name (the extension decides the reader)
 * @param {Uint8Array} bytes
 * @param {{ as?: 'deck', column?: (values: string[]) => Array<number | null> }} [o] Markdown opens as a document unless as is
 *   'deck'; column reads CSV numbers a whole column at a time (the engine passes numberparrot's)
 */
export async function importFile(name, bytes, o = {}) {
  const ext = extOf(name);
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes || []);
  let model;
  switch (ext) {
    case 'docx': model = await readDocx(bytes); break;
    case 'odt': model = await readOdt(bytes); break;
    case 'xlsx': model = await readXlsx(bytes); break;
    case 'ods': model = await readOds(bytes); break;
    case 'pptx': model = await readPptx(bytes); break;
    case 'odp': model = await readOdp(bytes); break;
    case 'csv': case 'tsv': model = readCsv(bytes, { name: baseOf(name), ...(ext === 'tsv' ? { delimiter: '\t' } : {}), ...(o.column ? { column: o.column } : {}) }); break;
    case 'md': case 'markdown': model = o.as === 'deck' ? readMarkdownDeck(bytes) : readMarkdown(bytes); break;
    case 'html': case 'htm': model = readHtml(bytes); break;
    case 'txt': {
      const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
      model = normDoc({ blocks: text.split(/\r?\n/).map((l) => ({ t: 'p', runs: runsOf(l) })) });
      break;
    }
    default: throw bad('unsupported', `the editors cannot open .${ext || '?'} files`);
  }
  model = normalize(model);
  if (!model.title) model.title = baseOf(name);
  return model;
}

/**
 * Saves a model in a format.
 * @param {object} model a document, workbook or deck model
 * @param {string} format docx | xlsx | pptx | odt | ods | odp | pdf | csv | md | html
 * @param {{ name?: string }} [o]
 * @returns {Promise<{ name: string, mime: string, bytes: Uint8Array, notes?: string[] }>}
 */
export async function exportModel(model, format, o = {}) {
  const m = normalize(model);
  const fmt = String(format || '').toLowerCase();
  if (!SAVES[m.kind].includes(fmt)) throw bad('bad_request', `a ${m.kind} cannot be saved as ${format}`);
  let bytes;
  let notes;
  switch (fmt) {
    case 'docx': bytes = await writeDocx(m); break;
    case 'xlsx': bytes = await writeXlsx(m); break;
    case 'pptx': bytes = await writePptx(m); break;
    case 'odt': bytes = await writeOdt(m); break;
    case 'ods': bytes = await writeOds(m); break;
    case 'odp': bytes = await writeOdp(m); break;
    case 'csv': bytes = enc(writeCsv(m, { bom: true })); break;
    case 'md': bytes = enc(writeMarkdown(m)); break;
    case 'html': bytes = enc(writeHtml(m)); break;
    case 'pdf': { const r = modelPdf(m); bytes = r.bytes; notes = r.notes; break; }
    default: throw bad('bad_request', `unknown format ${format}`);
  }
  const base = (baseOf(o.name) || m.title || { doc: 'Document', sheet: 'Spreadsheet', deck: 'Presentation' }[m.kind])
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 100) || 'document';
  return { name: `${base}.${fmt}`, mime: MIME[fmt], bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), ...(notes?.length ? { notes } : {}) };
}
