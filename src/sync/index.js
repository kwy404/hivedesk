// Phone and computer continuity, end to end with no cloud: the chats (conversation list and messages, last
// writer wins per message id, tombstones for deletes; ui/chat/sync.js), the settings that mean the same on
// both (language, default thinking effort) and files sent from one to the other. This computer keeps the
// shared copy; the window syncs with local commands, the paired phone with sync.* and file.* commands over
// its encrypted session (src/phone/hub.js checks the phone.crew grant and the rate limits first).
//
// Window commands (local only):
//   sync.status                         -> { chats, seq, files: { toPc, toPhone }, phones }
//   sync.chats.push { convs, tombs }    -> { seq, changed }
//   sync.chats.pull { since }           -> { convs, tombs, seq, more }
//   sync.settings.get                   -> { settings: { key: { v, t } } }
//   sync.settings.put { settings }      -> { settings }
//   sync.file.begin { name, mime, size, sha256 } | .chunk { fileId, index, data } | .end { fileId } (to the phone)
//   sync.file.list { to? } | .read { fileId, offset } | .done { fileId } | .remove { fileId }
//   GET /api/sync/file?id=<fileId>      the file's bytes (a download for the window)
// Phone commands (run(op, args, { deviceId })): sync.push, sync.pull, sync.settings, file.begin, file.chunk,
// file.end, file.list, file.read, file.done. Live frame for the window: sync.changed { what, seq?, file? };
// session message to the phones: sync.changed { what, seq?, file? }.
import path from 'node:path';
import fs from 'node:fs';
import { createChatStore } from './chats.js';
import { createFileBox } from './files.js';

export const COMMANDS = ['sync.status', 'sync.chats.push', 'sync.chats.pull', 'sync.settings.get', 'sync.settings.put', 'sync.file.begin', 'sync.file.chunk', 'sync.file.end', 'sync.file.list', 'sync.file.read', 'sync.file.done', 'sync.file.remove'];

/** Settings that mean the same on the phone and on the computer, with what each may hold. */
export const SETTINGS = Object.freeze({
  locale: (v) => typeof v === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(v),
  effort: (v) => ['auto', 'fast', 'balanced', 'think', 'max'].includes(v)
});

const fail = (code, message) => Object.assign(new Error(message), { code });

/** A small last-writer-wins map: { key: { v, t } }, kept in <dir>/settings.json. */
export function createSettings(dir, now = () => Date.now()) {
  const file = path.join(dir, 'settings.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { data = {}; }
  return {
    get: () => ({ ...data }),
    put(next = {}) {
      let changed = false;
      for (const [k, e] of Object.entries(next && typeof next === 'object' ? next : {})) {
        const ok = SETTINGS[k];
        const t = Number(e?.t);
        if (!ok || !ok(e?.v) || !(t > 0) || t > now() + 864e5) continue;
        if (data[k] && data[k].t >= t) continue;
        data[k] = { v: e.v, t };
        changed = true;
      }
      if (changed) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      }
      return { settings: { ...data }, changed };
    }
  };
}

/**
 * @param {{ bus?: any, server?: { command: Function, route?: Function }, config: { home: string }, now?: () => number, saveMs?: number }} o
 * @returns {{ chats: any, files: any, settings: any, run: Function, attachPhone: (hub: any) => void, close: () => void }}
 */
export default function registerSync(o) {
  const dir = path.join(o.config.home, 'sync');
  const now = o.now || (() => Date.now());
  let hub = null;
  const tell = (what, extra = {}) => {
    const body = { what, ...extra };
    try { o.bus?.live?.('sync.changed', body); } catch { /* no window */ }
    try { hub?.notify?.('sync.changed', body); } catch { /* no phone */ }
  };
  const chats = createChatStore({ dir, now, saveMs: o.saveMs });
  const settings = createSettings(dir, now);
  const files = createFileBox({ dir: path.join(dir, 'files'), now, onChange: (e) => tell(e.type === 'file' ? 'file' : 'delivered', { file: e.file }) });

  const pushChats = (d) => {
    const r = chats.push(d || {});
    if (r.changed) tell('chats', { seq: r.seq });
    return r;
  };
  const putSettings = (d) => {
    const r = settings.put(d?.settings);
    if (r.changed) tell('settings');
    return { settings: r.settings };
  };
  const status = () => {
    const all = files.list({});
    return {
      chats: chats.count(), seq: chats.seq,
      files: { toPc: all.filter((f) => f.to === 'pc' && !f.delivered).length, toPhone: all.filter((f) => f.to === 'phone' && !f.delivered).length },
      phones: hub ? hub.phones().filter((p) => p.online).length : 0
    };
  };

  /** The commands a paired phone may send (after the hub checked the grant and the limits). */
  async function run(op, a = {}) {
    switch (op) {
      case 'sync.push': return pushChats(a);
      case 'sync.pull': return chats.pull(a.since);
      case 'sync.settings': return a.settings ? putSettings(a) : { settings: settings.get() };
      case 'file.begin': return files.begin(a, 'phone');
      case 'file.chunk': return files.chunk(a);
      case 'file.end': return files.end(a);
      case 'file.list': return { files: files.list({ to: 'phone' }) };
      case 'file.read': {
        const f = files.get(a.fileId);
        if (!f || f.to !== 'phone') throw fail('not_found', 'no such file');
        return files.read(a);
      }
      case 'file.done': {
        const f = files.get(a.fileId);
        if (!f || f.to !== 'phone') throw fail('not_found', 'no such file');
        return files.done(a);
      }
      default: throw fail('bad_request', 'unknown command');
    }
  }

  if (o.server) {
    const local = (fn) => async (d, client, c) => {
      if (c?.origin && c.origin.kind !== 'user') throw fail('forbidden', 'sync commands are for the person at this computer');
      return fn(d || {});
    };
    const cmd = (name, fn) => o.server.command(name, local(fn), { local: true });
    cmd('sync.status', status);
    cmd('sync.chats.push', pushChats);
    cmd('sync.chats.pull', (d) => chats.pull(d.since));
    cmd('sync.settings.get', () => ({ settings: settings.get() }));
    cmd('sync.settings.put', putSettings);
    cmd('sync.file.begin', (d) => files.begin({ ...d, to: 'phone' }, 'pc'));
    cmd('sync.file.chunk', (d) => files.chunk(d));
    cmd('sync.file.end', (d) => files.end(d));
    cmd('sync.file.list', (d) => ({ files: files.list({ to: d.to }) }));
    cmd('sync.file.read', (d) => files.read(d));
    cmd('sync.file.done', (d) => files.done(d));
    cmd('sync.file.remove', (d) => files.remove(d));
    o.server.route?.('GET', '/api/sync/file', (req, res, url) => {
      const id = url.searchParams.get('id') || '';
      const f = files.get(id);
      const p = f && files.pathOf(id);
      const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
      if (!p) { res.writeHead(404, { 'content-type': 'application/json', ...head }); return res.end(JSON.stringify({ error: { code: 'not_found' } })); }
      const bytes = fs.readFileSync(p);
      // Always a download: a file from the phone is never rendered on the engine origin.
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length, 'content-disposition': `attachment; filename="${f.name.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`, ...head });
      res.end(bytes);
    });
  }

  return {
    chats, files, settings, run, status,
    /** Gives the phone hub, so a change made here tells the paired phones to sync. */
    attachPhone(h) { hub = h; },
    close() { chats.close(); }
  };
}
