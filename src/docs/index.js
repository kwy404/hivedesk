// The documents plug-in: the engine side of the Documentos window (ui/docs). Commands:
//   docs.import   { name, bytes (base64) } or { fileId } (a file the chat made)  -> { kind, model, name }
//   docs.export   { model, format, name? }   -> { id, name, mime, bytes, url } (a file under <home>/files, served
//                 by GET /api/files/file?id= like the chat's files, so the link still opens after a restart)
//   docs.new      { kind: doc|sheet|slides|deck, template?, title?, theme? } -> { kind, model }
//   docs.templates {}                       -> { templates, themes, formats }
//   docs.save     { id?, model }             -> { id, title, kind, updated } (the person's documents, <home>/documents)
//   docs.list     {}                         -> { documents: [{ id, title, kind, updated, size }] }
//   docs.open     { id }                     -> { id, model, updated }
//   docs.remove   { id }                     -> { removed }
//   docs.redesign { slide, theme, after?, design?, size? } -> { slide, design, designs, rewritten } (src/docs/redesign.js:
//                 the next designed layout of the slide's content; the local model shortens the words when loaded)
// The editors in the browser load the same model, formula and theme code the engine runs, from
// GET /api/docs/lib/<file>.js (src/docs) and /api/docs/files/<file>.js (the parts of src/files it imports).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { importFile, exportModel, kindOfName, SAVES } from './convert.js';
import { listTemplates, fromTemplate, themes } from './templates.js';
import { normalize } from './model.js';
import { columnReader } from '../libs/numbers.js';
import { redesign } from './redesign.js';
import { themeById } from './themes.js';
import { checkContent } from '../policy/content.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOC_ID = /^d[a-z0-9]{6,40}$/;
const FILE_ID = /^[a-z0-9]{6,40}$/;
const MAX_IMPORT = 60 * 1024 * 1024;
const bad = (code, msg) => Object.assign(new Error(msg), { code });
const KIND = { doc: 'doc', document: 'doc', sheet: 'sheet', spreadsheet: 'sheet', slides: 'deck', deck: 'deck', presentation: 'deck' };

/** Every browser module under a folder (no node: imports), as [url, file]. */
function libFiles(dir, prefix) {
  const out = [];
  const walk = (d, rel) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.isDirectory()) { walk(path.join(d, e.name), `${rel}${e.name}/`); continue; }
      if (!e.name.endsWith('.js')) continue;
      const file = path.join(d, e.name);
      if (/from\s+['"]node:|import\(\s*['"]node:/.test(fs.readFileSync(file, 'utf8'))) continue;
      out.push([`${prefix}${rel}${e.name}`, file]);
    }
  };
  walk(dir, '');
  return out;
}

/**
 * @param {{ server: { command: Function, route: Function }, config: { home: string }, turn?: Function }} o
 *   turn: a model turn ({ messages, options, signal }) -> { text } (src/image/enhance.js schedulerTurn), optional
 */
export default function docsPlugin({ server, config, turn = null }) {
  const docsDir = path.join(config.home, 'documents');
  const filesDir = path.join(config.home, 'files');

  const storeFile = (name, bytes) => {
    const id = `f${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
    fs.mkdirSync(path.join(filesDir, id), { recursive: true });
    fs.writeFileSync(path.join(filesDir, id, name), bytes);
    return { id, url: `/api/files/file?id=${id}` };
  };

  const readStored = (fileId) => {
    const id = String(fileId || '').replace(/^.*[?&]id=/, '').replace(/&.*$/, '');
    if (!FILE_ID.test(id)) throw bad('bad_request', 'bad file id');
    let name;
    try { name = fs.readdirSync(path.join(filesDir, id))[0]; } catch { name = null; }
    if (!name) throw bad('not_found', 'that file is no longer here');
    return { name, bytes: new Uint8Array(fs.readFileSync(path.join(filesDir, id, name))) };
  };

  server.command('docs.import', async (d = {}) => {
    let name = String(d.name || '');
    let bytes;
    if (d.fileId || d.url) ({ name, bytes } = readStored(d.fileId || d.url));
    else if (typeof d.bytes === 'string') bytes = new Uint8Array(Buffer.from(d.bytes.replace(/^data:[^,]*;base64,/, ''), 'base64'));
    else if (typeof d.text === 'string') bytes = new TextEncoder().encode(d.text);
    else throw bad('bad_request', 'send the file as base64 bytes');
    if (bytes.length > MAX_IMPORT) throw bad('too_large', 'the file is too large to open here');
    if (!kindOfName(name)) throw bad('unsupported', `the editors cannot open ${path.extname(name) || 'this file'}`);
    // CSV numbers by column with numberparrot ("1,234" next to "12,5" is 1.234; "R$ 1.234,56" is 1234.56).
    const reader = /\.(csv|tsv)$/i.test(name) ? await columnReader({ lang: d.lang }) : null;
    const model = await importFile(name, bytes, { as: d.as, ...(reader ? { column: (v) => reader.column(v) } : {}) });
    return { kind: model.kind, model, name };
  });

  server.command('docs.export', async (d = {}) => {
    if (!d.model || typeof d.model !== 'object') throw bad('bad_request', 'no document to save');
    const f = await exportModel(d.model, d.format, { name: d.name });
    const { id, url } = storeFile(f.name, f.bytes);
    return { id, name: f.name, mime: f.mime, bytes: f.bytes.length, url, ...(f.notes ? { notes: f.notes } : {}) };
  });

  server.command('docs.new', (d = {}) => {
    const kind = KIND[d.kind] || (d.template ? undefined : 'doc');
    const model = fromTemplate({ kind, template: d.template, title: d.title, theme: d.theme });
    return { kind: model.kind, model };
  });

  server.command('docs.templates', () => ({ templates: listTemplates(), themes: themes(), formats: SAVES }));

  const docFile = (id) => {
    if (!DOC_ID.test(String(id || ''))) throw bad('bad_request', 'bad document id');
    return path.join(docsDir, `${id}.json`);
  };

  server.command('docs.save', (d = {}) => {
    const model = normalize(d.model);
    const id = d.id && DOC_ID.test(d.id) ? d.id : `d${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
    fs.mkdirSync(docsDir, { recursive: true });
    const updated = Date.now();
    const file = docFile(id);
    // Write then rename, so a crash mid write never leaves half a document.
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ id, kind: model.kind, title: model.title, updated, model }));
    fs.renameSync(`${file}.tmp`, file);
    return { id, kind: model.kind, title: model.title, updated };
  });

  server.command('docs.list', () => {
    let names = [];
    try { names = fs.readdirSync(docsDir).filter((n) => n.endsWith('.json')); } catch { /* none yet */ }
    const documents = [];
    for (const n of names) {
      try {
        const file = path.join(docsDir, n);
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        documents.push({ id: raw.id, title: raw.title || '', kind: raw.kind, updated: raw.updated || fs.statSync(file).mtimeMs, size: fs.statSync(file).size });
      } catch { /* a broken file is skipped */ }
    }
    documents.sort((a, b) => b.updated - a.updated);
    return { documents };
  });

  server.command('docs.open', (d = {}) => {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(docFile(d.id), 'utf8')); } catch (err) { throw err.code === 'bad_request' ? err : bad('not_found', 'that document is no longer here'); }
    return { id: raw.id, model: normalize(raw.model), updated: raw.updated };
  });

  server.command('docs.remove', (d = {}) => {
    const file = docFile(d.id);
    const removed = fs.existsSync(file);
    fs.rmSync(file, { force: true });
    return { removed };
  });

  server.command('docs.redesign', async (d = {}) => {
    const slide = d.slide;
    if (!slide || typeof slide !== 'object' || !Array.isArray(slide.elements)) throw bad('bad_request', 'a slide is needed');
    const theme = themeById(d.theme);
    const size = d.size && Number(d.size.w) > 0 && Number(d.size.h) > 0 ? { w: Number(d.size.w), h: Number(d.size.h) } : undefined;
    const r = await redesign({ ...slide, design: typeof d.after === 'string' ? d.after : slide.design }, theme, { turn, design: typeof d.design === 'string' ? d.design : undefined, size, check: (text) => checkContent(text, { kind: 'text' }) });
    const [clean] = normalize({ kind: 'deck', slides: [r.slide], size }).slides;
    return { ...r, slide: { ...clean, id: slide.id || clean.id } };
  });

  // The shared editor code for the browser (exact paths: the server matches routes one by one).
  const head = { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
  for (const [url, file] of [...libFiles(HERE, '/api/docs/lib/'), ...libFiles(path.join(HERE, '..', 'files'), '/api/docs/files/')]) {
    if (/\/(index|plugin)\.js$/.test(url) && url.startsWith('/api/docs/lib/')) continue;
    server.route('GET', url, (req, res) => {
      const body = fs.readFileSync(file);
      res.writeHead(200, { ...head, 'content-length': body.length });
      res.end(body);
    });
  }

  return { docsDir };
}
