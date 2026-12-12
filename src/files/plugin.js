// The files.make command: the desktop chat's "save as PDF / DOCX / XLSX / PPTX ..." under an answer. The chat
// called it since 1.4 but no engine part answered, so every file from an answer failed with "unknown command"
// (found by the packaged app smoke test). Files are kept under <home>/files so a link in the chat history still
// opens after a restart; GET /api/files/file?id=... serves them.
// The person's own PDF templates live in <home>/templates/mine.json:
//   files.template.design { description, name? }   a template from words (describe.js) and a preview PDF
//   files.template.save { template }                saves it (checked) -> { template, mine }
//   files.template.mine {} / files.template.remove { id }
//   files.make { format: 'pdf', template: <bundled or saved id>, content, title? }   a designed PDF with that template
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeFile, MIME } from './index.js';
import { designFromDescription, normalizeTemplate } from './describe.js';
import { getTemplate } from './templates/index.js';

const ID = /^[a-z0-9]{6,40}$/;

/**
 * @param {{ server: { command: Function, route: Function }, config: { home: string }, keep?: number }} o
 */
export default function filesPlugin({ server, config, keep = 300 }) {
  const dir = path.join(config.home, 'files');
  const prune = () => {
    let list;
    try { list = fs.readdirSync(dir).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })); } catch { return; }
    list.sort((a, b) => b.t - a.t);
    for (const x of list.slice(keep)) fs.rmSync(path.join(dir, x.n), { recursive: true, force: true });
  };

  const keepFile = (f) => {
    const id = `f${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
    fs.mkdirSync(path.join(dir, id), { recursive: true });
    fs.writeFileSync(path.join(dir, id, f.name), f.bytes);
    prune();
    return { id, name: f.name, mime: f.mime, bytes: f.bytes.length, url: `/api/files/file?id=${id}` };
  };

  /* ---------- the person's own templates ---------- */
  const mineFile = path.join(config.home, 'templates', 'mine.json');
  const mine = () => { try { const v = JSON.parse(fs.readFileSync(mineFile, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
  const saveMine = (list) => {
    fs.mkdirSync(path.dirname(mineFile), { recursive: true });
    const tmp = `${mineFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list.slice(-100)));
    fs.renameSync(tmp, mineFile);
  };
  const info = (t) => ({ id: t.id, name: t.name, category: t.category, description: t.description, tags: t.tags, from: t.from, page: t.page || 'A4', tokens: t.tokens, layout: t.layout, saved: t.saved });
  const templateOf = (id) => {
    const t = getTemplate(String(id || '')) || mine().find((x) => x.id === id);
    if (!t) throw Object.assign(new Error(`no template called ${id}`), { code: 'not_found' });
    return t;
  };
  const templateFile = async (tpl, content, d = {}) => {
    const { templatePdf } = await import('./template.js');
    const input = typeof content === 'string' ? { markdown: content, title: d.title, lang: d.lang } : { ...(content || {}), lang: d.lang || content?.lang };
    const r = templatePdf(tpl, input, { lang: d.lang });
    const title = input.title || (/^#\s+(.+)$/m.exec(String(input.markdown || '')) || [])[1] || tpl.name || 'documento';
    const name = String(d.name || `${String(title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'documento'}.pdf`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);
    return { file: keepFile({ name: /\.pdf$/i.test(name) ? name : `${name}.pdf`, mime: MIME.pdf, bytes: r.bytes }), pages: r.pages, notes: r.notes };
  };
  server.command('files.template.design', async (d = {}) => {
    const { template, understood } = designFromDescription(String(d.description || ''), { name: d.name });
    const preview = await templateFile(template, template.sample, { name: 'preview.pdf', lang: d.lang });
    const { sample, ...shown } = template;
    return { template: shown, understood, preview: { ...preview.file, pages: preview.pages } };
  });
  server.command('files.template.save', async (d = {}) => {
    const t = normalizeTemplate(d.template || {});
    delete t.sample;
    const all = mine();
    const i = t.id ? all.findIndex((x) => x.id === t.id) : -1;
    if (i < 0) t.id = `my-${t.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'modelo'}-${crypto.randomBytes(3).toString('hex')}`;
    t.saved = Date.now();
    if (i >= 0) all[i] = t; else all.push(t);
    saveMine(all);
    return { template: info(t), mine: all.map(info) };
  });
  server.command('files.template.mine', async () => ({ templates: mine().map(info) }));
  server.command('files.template.remove', async (d = {}) => {
    const all = mine();
    const keep = all.filter((x) => x.id !== d.id);
    saveMine(keep);
    return { removed: all.length - keep.length };
  });

  server.command('files.make', async (d = {}) => {
    if (d.template && String(d.format || 'pdf').toLowerCase() === 'pdf') {
      const r = await templateFile(templateOf(d.template), d.content, d);
      return { ...r.file, pages: r.pages, template: d.template };
    }
    return keepFile(await makeFile({ format: d.format, name: d.name, content: d.content, title: d.title, lang: d.lang }));
  });

  server.route('GET', '/api/files/file', (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    let name = null;
    if (ID.test(id)) { try { name = fs.readdirSync(path.join(dir, id))[0] || null; } catch { name = null; } }
    if (!name) { res.writeHead(404, { 'content-type': 'application/json', ...head }); return res.end(JSON.stringify({ error: { code: 'not_found' } })); }
    const bytes = fs.readFileSync(path.join(dir, id, name));
    const ext = name.split('.').pop().toLowerCase();
    const disp = url.searchParams.get('download') === '0' ? 'inline' : 'attachment';
    // HTML is served as a download only (never rendered on the engine origin).
    const mime = ext === 'html' ? 'application/octet-stream' : MIME[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': mime, 'content-length': bytes.length, 'content-disposition': `${ext === 'html' ? 'attachment' : disp}; filename="${name.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`, ...head });
    res.end(bytes);
  });

  return { dir };
}
