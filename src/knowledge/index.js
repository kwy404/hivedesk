// Offline knowledge packs: Kiwix ZIM files (Wikipedia, Wiktionary, Wikibooks, Gutenberg and more) picked from the
// Kiwix catalog in the size that fits (mini, nopic, maxi), downloaded with resume and SHA-256 check (the same
// downloader as the models, src/brain/models.js), kept in <home>/knowledge, searched by title and read offline.
// The chat gets the tool offline_encyclopedia, so answers can say "Segundo a Wikipedia offline: ...".
//
// Commands (person at this computer only):
//   knowledge.state {}                          -> { packs, downloads, free, dir }
//   knowledge.catalog { lang?, category?, q?, count?, start? } -> { total, items (grouped by size), free }
//   knowledge.download { url, title?, category?, lang?, flavour? } -> { job }   live knowledge.progress
//   knowledge.cancel { id }
//   knowledge.add { path }                      a ZIM file already on this computer
//   knowledge.remove { id }
//   knowledge.search { query, pack?, limit? }  -> { hits: [{ pack, packTitle, title, url }] }
//   knowledge.read { pack, url, max? }          -> { title, url, text, pack, packTitle, source, license }
import fs from 'node:fs';
import path from 'node:path';
import { openZim } from './zim.js';
import { createCatalog, groupFlavours, kiwixLang, KnowledgeError, LICENSES } from './catalog.js';
import { downloadModel } from '../brain/models.js';
import { diskFree } from '../brain/hardware.js';
import { htmlToText } from '../extract/text.js';

export { KnowledgeError };
const ID_RE = /^[\w.-]{1,160}$/;

/** Plain text of an article page (no scripts, styles or navigation). */
export function articleText(html) {
  const s = String(html || '').replace(/<(script|style|nav|footer|noscript)[\s\S]*?<\/\1>/gi, ' ');
  const t = htmlToText(s);
  return String(typeof t === 'string' ? t : t.text || '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * @param {{ home: string, fetch?: typeof fetch, live?: (type: string, data: object) => void, now?: () => number,
 *   freeBytes?: () => number|null, download?: typeof downloadModel, onRead?: (article: object) => void }} o
 *   onRead: an article the person opened (the second brain keeps it when reading is on)
 */
export function createKnowledge(o) {
  const dir = path.join(o.home, 'knowledge');
  const libFile = path.join(dir, 'library.json');
  const catalog = createCatalog({ fetch: o.fetch, now: o.now });
  const live = o.live || (() => {});
  const now = o.now || Date.now;
  const download = o.download || downloadModel;
  const free = () => (o.freeBytes ? o.freeBytes() : diskFree(fs.existsSync(dir) ? dir : o.home));
  const open = new Map(); // pack id -> Promise<Zim>
  const jobs = new Map(); // job id -> { id, title, received, total, state, error?, ctrl }
  let lib = [];
  try { lib = JSON.parse(fs.readFileSync(libFile, 'utf8')); if (!Array.isArray(lib)) lib = []; } catch { lib = []; }

  const save = () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${libFile}.tmp`, JSON.stringify(lib, null, 1));
    fs.renameSync(`${libFile}.tmp`, libFile);
  };
  const zimOf = (id) => {
    const p = lib.find((x) => x.id === id);
    if (!p) throw new KnowledgeError('not_found', 'That knowledge pack is not installed.');
    if (!open.has(id)) {
      const pr = openZim(p.file);
      pr.catch(() => open.delete(id));
      open.set(id, pr);
    }
    return open.get(id);
  };

  /** Registers a ZIM file (reads its metadata to check it opens). */
  async function register(file, extra = {}) {
    const zim = await openZim(file);
    try {
      const id = path.basename(file).replace(/\.zim$/i, '').replace(/[^\w.-]/g, '_').slice(0, 160);
      const m = zim.meta;
      const category = extra.category || (/(wikipedia|wiktionary|wikibooks|wikiquote|wikivoyage|wikisource|wikiversity|gutenberg|stack_?exchange)/i.exec(m.Name || id)?.[1] || 'other').toLowerCase().replace('stackexchange', 'stack_exchange');
      const pack = {
        id, file, title: extra.title || m.Title || id, description: m.Description || '', lang: m.Language || extra.lang || '',
        flavour: extra.flavour || m.Flavour || '', category, creator: m.Creator || '', publisher: m.Publisher || '', source: m.Source || extra.source || '',
        license: m.License || LICENSES[category] || '', date: m.Date || '', articles: zim.entryCount, bytes: fs.statSync(file).size,
        own: file.startsWith(dir + path.sep), addedAt: new Date(now()).toISOString()
      };
      lib = lib.filter((x) => x.id !== id);
      lib.push(pack);
      save();
      return pack;
    } finally { await zim.close(); }
  }

  /** ZIM files dropped in the folder by hand join the library. */
  async function scan() {
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => /\.zim$/i.test(f)); } catch { return; }
    for (const f of names) {
      const file = path.join(dir, f);
      if (lib.some((x) => x.file === file)) continue;
      try { await register(file); } catch { /* not a ZIM file, or still being written */ }
    }
    const before = lib.length;
    lib = lib.filter((x) => fs.existsSync(x.file));
    if (lib.length !== before) save();
  }
  const ready = scan();

  const jobView = (j) => ({ id: j.id, title: j.title, received: j.received, total: j.total, state: j.state, ...(j.error ? { error: j.error } : {}), ...(j.pack ? { pack: j.pack } : {}) });

  const api = {
    dir,
    ready,
    onRead: o.onRead || null,
    async state() {
      await ready;
      return { packs: lib.map((p) => ({ ...p, file: undefined })), downloads: [...jobs.values()].map(jobView), free: free(), dir };
    },

    async catalog(q = {}) {
      const r = await catalog.list({ lang: !q.lang || q.lang === 'all' ? undefined : /^[a-z]{3}$/.test(q.lang) ? q.lang : kiwixLang(q.lang), category: q.category, q: q.q, count: q.count, start: q.start });
      const f = free();
      const installed = new Set(lib.map((p) => p.id));
      const items = groupFlavours(r.entries).map((g) => ({ ...g, flavours: g.flavours.map((x) => ({ ...x, fits: f == null || x.size + 100e6 < f, installed: installed.has(path.basename(x.url).replace(/\.zim$/, '')) })) }));
      return { total: r.total, items, free: f };
    },

    /** Starts a download (returns at once; progress in live frames and knowledge.state). */
    async download(d = {}) {
      const meta = await catalog.meta4(d.url);
      if (!meta.sha256) throw new KnowledgeError('checksum', 'This file has no SHA-256 to check it against, so it is not downloaded.');
      if (!meta.size) throw new KnowledgeError('bad_meta4', 'The size of this file is unknown.');
      const file = path.basename(meta.name);
      if (!/^[\w.-]+\.zim$/.test(file)) throw new KnowledgeError('bad_request', 'Unexpected file name.');
      const f = free();
      if (f != null && f < meta.size + 100e6) throw Object.assign(new KnowledgeError('no_disk', 'There is not enough free disk space for this pack.'), { need: meta.size + 100e6, free: f });
      const id = file.replace(/\.zim$/, '');
      if (jobs.get(id)?.state === 'running') return { job: jobView(jobs.get(id)) };
      const ctrl = new AbortController();
      const job = { id, title: d.title || id, received: 0, total: meta.size, state: 'running', ctrl };
      jobs.set(id, job);
      const url = String(d.url).replace(/\.meta4$/, '');
      job.done = (async () => {
        try {
          const out = await download({ name: job.title, files: [{ file, bytes: meta.size, sha256: meta.sha256, url }] }, {
            home: o.home, dir, signal: ctrl.signal, netRetries: 3, ...(o.fetch ? { fetchImpl: o.fetch } : {}),
            freeBytes: o.freeBytes ? o.freeBytes() : undefined,
            onProgress: (p) => { job.received = p.received; live('knowledge.progress', jobView(job)); }
          });
          job.pack = await register(out, { title: d.title, category: d.category, flavour: d.flavour, lang: d.lang, source: url });
          job.state = 'done';
          job.received = job.total;
        } catch (err) {
          job.state = err.code === 'aborted' ? 'stopped' : 'failed';
          job.error = { code: err.code || 'failed', message: String(err.message || err), ...(err.hint ? { hint: err.hint } : {}) };
        }
        live('knowledge.progress', jobView(job));
        return jobView(job);
      })();
      return { job: jobView(job) };
    },

    /** Waits for a download (tests and the smoke stage). */
    wait: (id) => jobs.get(id)?.done || Promise.resolve(null),

    cancel(d = {}) {
      const j = jobs.get(String(d.id || ''));
      if (j?.state === 'running') j.ctrl.abort();
      return { stopped: !!j };
    },

    async add(d = {}) {
      const file = path.resolve(String(d.path || ''));
      if (!/\.zim$/i.test(file) || !fs.existsSync(file)) throw new KnowledgeError('not_found', 'Pick a .zim file that exists on this computer.');
      return { pack: await register(file) };
    },

    async remove(d = {}) {
      const id = String(d.id || '');
      const p = lib.find((x) => x.id === id);
      if (!p) return { removed: false };
      const z = open.get(id);
      open.delete(id);
      if (z) await z.then((x) => x.close(), () => {});
      if (p.own) { try { fs.rmSync(p.file, { force: true }); } catch { /* in use: it goes on the next start */ } }
      lib = lib.filter((x) => x.id !== id);
      save();
      return { removed: true };
    },

    /** Title search over one pack or all of them. */
    async search(d = {}) {
      await ready;
      const query = String(d.query || '').trim().slice(0, 200);
      const limit = Math.max(1, Math.min(50, Number(d.limit) || 10));
      if (!query) return { hits: [] };
      const packs = d.pack ? lib.filter((p) => p.id === d.pack) : lib;
      const hits = [];
      for (const p of packs) {
        try {
          const zim = await zimOf(p.id);
          for (const x of await zim.searchTitles(query, { limit })) hits.push({ pack: p.id, packTitle: p.title, category: p.category, lang: p.lang, title: x.title, url: x.url });
        } catch { /* a damaged pack does not stop the others */ }
      }
      return { hits: hits.slice(0, limit * Math.max(1, packs.length)) };
    },

    async read(d = {}) {
      await ready;
      const id = String(d.pack || '');
      if (!ID_RE.test(id)) throw new KnowledgeError('bad_request', 'Which pack?');
      const p = lib.find((x) => x.id === id);
      const zim = await zimOf(id);
      const url = String(d.url || '');
      const a = url ? await zim.article(zim.contentNs, url) : await zim.mainPage();
      if (!a) throw new KnowledgeError('not_found', 'That article is not in this pack.');
      const isHtml = /html/.test(a.mime || '');
      const raw = Buffer.from(a.content).toString('utf8');
      const max = Math.max(500, Math.min(200_000, Number(d.max) || 60_000));
      const text = (isHtml ? articleText(raw) : /^text\//.test(a.mime || '') ? raw : '').slice(0, max);
      return { pack: id, packTitle: p.title, title: a.title, url: a.url, mime: a.mime, text, source: p.source || p.creator, creator: p.creator, license: p.license };
    },

    /** The chat tool (src/assist toolset shape). */
    chatToolset() {
      return {
        list: () => (lib.length ? [{
          name: 'offline_encyclopedia',
          description: `Looks up articles in the offline encyclopedias, dictionaries and books on this computer (${lib.map((p) => p.title).slice(0, 4).join(', ')}). Works without internet. Search with the subject's name. When you use an article, say where it came from, for example "Segundo a Wikipedia offline: ..." or "According to the offline Wikipedia: ...".`,
          params: { query: 'string' }
        }] : []),
        run: async (call) => {
          const q = String(call?.args?.query || '').trim();
          if (!q) return { error: true, text: 'Say what to look up.' };
          const { hits } = await api.search({ query: q, limit: 3 });
          if (!hits.length) return { text: `Nothing about "${q}" in the offline packs.` };
          const sources = [];
          for (const h of hits.slice(0, 2)) {
            try {
              const r = await api.read({ pack: h.pack, url: h.url, max: 3000 });
              if (r.text) sources.push({ kind: 'doc', title: `${r.title} (${r.packTitle}, offline)`, doc: `${r.packTitle} offline: ${r.title}`, text: r.text + (r.license ? `\n[${r.creator || r.packTitle}, ${r.license}]` : '') });
            } catch { /* next hit */ }
          }
          return sources.length ? { sources } : { text: 'The articles could not be read.' };
        }
      };
    },

    async close() {
      for (const j of jobs.values()) if (j.state === 'running') j.ctrl.abort();
      for (const z of open.values()) await z.then((x) => x.close(), () => {});
      open.clear();
    }
  };
  return api;
}

/** The plug-in entry: registers the commands. */
export default function knowledgePlugin({ bus, server, config = {}, fetch: f, onRead }) {
  if (!config.home || !server) return null;
  const k = createKnowledge({ home: config.home, fetch: f, live: (type, data) => bus?.live?.(type, data), onRead });
  registerKnowledge(server, k);
  return k;
}

/** The knowledge.* commands over a createKnowledge() object. */
export function registerKnowledge(server, k) {
  const cmd = (name, fn) => server.command(name, async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user' || (d && typeof d === 'object' && d.as)) throw new KnowledgeError('forbidden', 'This is for the person at this computer.');
    return fn(d || {});
  }, { local: true });
  cmd('knowledge.state', () => k.state());
  cmd('knowledge.catalog', (d) => k.catalog(d));
  cmd('knowledge.download', (d) => k.download(d));
  cmd('knowledge.wait', async (d) => ({ job: await k.wait(String(d.id || '')) }));
  cmd('knowledge.cancel', (d) => k.cancel(d));
  cmd('knowledge.add', (d) => k.add(d));
  cmd('knowledge.remove', (d) => k.remove(d));
  cmd('knowledge.search', (d) => k.search(d));
  cmd('knowledge.read', async (d) => {
    const r = await k.read(d);
    try { k.onRead?.(r); } catch { /* the timeline is optional */ }
    return r;
  });
}
