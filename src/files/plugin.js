// The files.make command: the desktop chat's "save as PDF / DOCX / XLSX / PPTX ..." under an answer. The chat
// called it since 1.4 but no engine part answered, so every file from an answer failed with "unknown command"
// (found by the packaged app smoke test). Files are kept under <home>/files so a link in the chat history still
// opens after a restart; GET /api/files/file?id=... serves them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeFile, MIME } from './index.js';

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

  server.command('files.make', async (d = {}) => {
    const f = await makeFile({ format: d.format, name: d.name, content: d.content, title: d.title, lang: d.lang });
    const id = `f${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
    fs.mkdirSync(path.join(dir, id), { recursive: true });
    fs.writeFileSync(path.join(dir, id, f.name), f.bytes);
    prune();
    return { id, name: f.name, mime: f.mime, bytes: f.bytes.length, url: `/api/files/file?id=${id}` };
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
