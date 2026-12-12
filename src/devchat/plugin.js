// Engine plug-in of the chat first Dev mode (ui/devchat): opening folders like a real editor and the Dev "wow"
// tools. Everything is for the person at this computer only (local commands).
//
// Folders:
//   folder.info {}                          -> { home, platform, actions, integration }
//   folder.open { path, from? }             -> { root, file, name } (a file opens its folder with the file selected);
//                                              live folder.open { root, file, from } so the window shows it
//   folder.pending {}                       -> { open: [{ root, file, from }] } opens asked before a window was there
//   folder.recent {} | folder.pin { root, pinned } | folder.forget { root } -> { recent, pinned }
//   folder.fs { root, op, path?, name?, to?, dry? } -> the action's result (newFile, newFolder, rename, duplicate,
//                                              trash, reveal, terminal, open, vscode, copyPath)
//   folder.watch { root } / folder.unwatch { root } -> { watching, mode }; live folder.changed { root, changes }
//   git.find { text } -> { urls }; git.clone { url, parent?, name?, depth?, interactive? } -> { root, name, shallow,
//                                              ms, project }; live git.clone { url, phase, pct } and folder.open after it
//   git.login.status { url? } -> { host, helper, keychain, suggested }; git.login.save { url|host, username?, token }
//   shell.integration { enable?: boolean } -> { enabled, platform } ("Open with HiveDesk" in the OS file manager)
// Adaptive pane:
//   devchat.scan { root? } -> { kind, files, endpoints, tables, outputs }
//   devchat.try { url, method?, body?, headers? } -> { status, headers, body, ms } (127.0.0.1 and localhost only)
// Wow:
//   wow.share { root?, page?, labels? } -> { local, lan, sealed, qr: { text, svg, size }, key, port }  (phone QR and
//                 multiplayer link; the LAN links are end to end encrypted, their key rides in the #k= fragment)
//   wow.share.stop {} ; wow.cursor { x, y, page, name? } (this computer's cursor to the guests); live wow.cursor, wow.left
//   wow.edit { root?, page?, file?, at: { path, tag, text }, change } -> { file, did }
//   wow.publish { root?, target: 'folder'|'github'|'netlify'|'cloudflare', baseUrl? } -> { dir, files, url?, command? }
//                 netlify: sent through Netlify's API with the person's token from the system keychain
//                 (src/devchat/netlify.js); without a token: { command, needsToken: true, tokenPage }
//   wow.netlify.token { token } -> { saved } (into the system keychain, never into HiveDesk's files)
//                 cloudflare: Cloudflare Pages Direct Upload with the person's API token from the system keychain
//                 (src/devchat/cloudflare.js); without a token: { command, needsToken: true, tokenPage }
//   wow.cloudflare.token { token } -> { saved }
//   wow.kit { root?, business, words } -> { written, page, pix }
//   wow.personas { root?, fix?, live? } -> { pages, personas, fixed, replay, total }  (live: in a real headless
//                                              browser with speed and accessibility checks, src/devchat/personas-live.js)
//   wow.say { root?, page?, file?, at, text } -> { file, did, understood, ask? }  a typed or spoken change of a clicked
//                                              part (src/devchat/say.js); ask: true when the words need the crew
//   wow.sketch { image (PNG data URL or base64), brand, words, root?, file? } -> { bands, html, file? }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileAction, capabilities } from './fsops.js';
import { watchFolder } from './watch.js';
import { clone, describeProject, credentialStatus, saveCredential, defaultParent, redact } from './git.js';
import { findRepoUrls, kindOf } from '../../ui/devchat/logic.js';
import { integration } from './osopen.js';
import { createShareServer } from './lan.js';
import { applyEdit, locate, getAttr } from './html.js';
import { understand } from './say.js';
import { buildSite, pushPages, originOf, hostCommands, pagesUrl } from './publish.js';
import { readToken, saveToken, deployNetlify, TOKEN_PAGE } from './netlify.js';
import * as cloudflare from './cloudflare.js';
import { applyKit } from './kit.js';
import { runPersonas } from './personas.js';
import { runPersonasLive } from './personas-live.js';
import { decodePng, findBands, layoutHtml } from './sketch.js';
import { previewRoot } from '../tools/preview.js';
import { encodeQR, qrSvg } from '../../ui/lend/core/qr.js';
import { checkContent } from '../policy/content.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const MAX_RECENT = 12;

/** Recent and pinned folders, kept in <home>/devchat/folders.json. */
export function folderStore(home) {
  const file = path.join(home, 'devchat', 'folders.json');
  const read = () => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return { recent: Array.isArray(v.recent) ? v.recent : [], pinned: Array.isArray(v.pinned) ? v.pinned : [] }; } catch { return { recent: [], pinned: [] }; } };
  const write = (v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); return v; };
  const view = (v = read()) => ({ recent: v.recent.filter((r) => fs.existsSync(r.root)), pinned: v.pinned.filter((p) => fs.existsSync(p)) });
  return {
    view,
    touch(root) { const v = read(); v.recent = [{ root, name: path.basename(root), at: Date.now() }, ...v.recent.filter((r) => r.root !== root)].slice(0, MAX_RECENT); return view(write(v)); },
    pin(root, on) { const v = read(); v.pinned = on ? [root, ...v.pinned.filter((p) => p !== root)] : v.pinned.filter((p) => p !== root); return view(write(v)); },
    forget(root) { const v = read(); v.recent = v.recent.filter((r) => r.root !== root); v.pinned = v.pinned.filter((p) => p !== root); return view(write(v)); }
  };
}

function realDir(p) {
  const raw = String(p || '').trim().replace(/^file:\/\//i, '');
  if (!raw) throw fail('bad_request', 'which folder?');
  let abs;
  try { abs = fs.realpathSync.native(path.resolve(raw.replace(/^~(?=$|[\\/])/, os.homedir()))); } catch { throw fail('not_found', `${raw} does not exist`); }
  return abs;
}

/** API routes in a project's source files (Express, Fastify, Koa, Flask, FastAPI, Django urls). */
export function findEndpoints(root, limit = 60) {
  const out = [];
  const seen = new Set();
  const walk = (dir, depth) => {
    if (depth > 5 || out.length >= limit) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || ['node_modules', 'dist', 'build', '__pycache__', 'venv', '.venv'].includes(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { walk(abs, depth + 1); continue; }
      if (!/\.(m?js|ts|py)$/.test(e.name)) continue;
      let text = '';
      try { if (fs.statSync(abs).size > 400_000) continue; text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const add = (method, route) => { const k = `${method} ${route}`; if (!seen.has(k) && out.length < limit) { seen.add(k); out.push({ method, path: route, file: rel }); } };
      for (const m of text.matchAll(/\b(?:app|router|server|fastify|api)\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`]*)['"`]/gi)) add(m[1].toUpperCase(), m[2]);
      for (const m of text.matchAll(/@(?:app|router|api|bp)\.(get|post|put|patch|delete)\(\s*['"](\/[^'"]*)['"]/gi)) add(m[1].toUpperCase(), m[2]);
      for (const m of text.matchAll(/@(?:app|bp|blueprint)\.route\(\s*['"](\/[^'"]*)['"](?:[^)]*methods\s*=\s*\[([^\]]*)\])?/gi)) for (const meth of (m[2] || "'GET'").match(/[A-Z]+/gi) || ['GET']) add(meth.toUpperCase(), m[1]);
    }
  };
  walk(root, 0);
  return out;
}

/** The first rows of the CSV files of a project (the data pane shows them as tables and a chart). */
export function findTables(root, limit = 4) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3 || out.length >= limit) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (/\.(csv|tsv)$/i.test(e.name) && out.length < limit) {
        let text = '';
        try { const fd = fs.openSync(abs, 'r'); const b = Buffer.alloc(64 * 1024); const n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); text = b.toString('utf8', 0, n); } catch { continue; }
        const sep = /\.tsv$/i.test(e.name) ? '\t' : (text.split('\n')[0].split(';').length > text.split('\n')[0].split(',').length ? ';' : ',');
        const rows = text.split(/\r?\n/).filter(Boolean).slice(0, 51).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '').trim()));
        out.push({ file: path.relative(root, abs).split(path.sep).join('/'), header: rows[0] || [], rows: rows.slice(1) });
      }
    }
  };
  walk(root, 0);
  return out;
}

/** Output files (documents, sheets, slides, PDFs, pictures) of a project, newest first. */
export function findOutputs(root, limit = 20) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (/\.(pdf|docx|xlsx|pptx|odt|ods|odp|png|jpe?g|svg|mp3|wav|mp4|txt|md)$/i.test(e.name)) {
        try { const st = fs.statSync(abs); out.push({ file: path.relative(root, abs).split(path.sep).join('/'), bytes: st.size, at: st.mtimeMs }); } catch { /* gone */ }
      }
    }
  };
  walk(root, 0);
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Files of a project (relative paths, a few hundred at most) for the kind of pane. */
function listFiles(root, limit = 400) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 4 || out.length >= limit) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (out.length < limit) out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  walk(root, 0);
  return out;
}

/**
 * @param {{ bus: any, server: { command: Function, route?: Function }, config: { home: string, workspace?: () => string }, toolbox?: any, log?: Function }} ctx
 */
export default function devchatPlugin({ bus, server, config, toolbox, log = () => {} }) {
  const home = config.home;
  const folders = folderStore(home);
  const live = (type, data) => { try { bus?.live?.(type, data); } catch { /* no window */ } };
  const pending = [];
  const watchers = new Map();
  let share = null;
  let shareRoot = null;
  let shareWatch = null;
  const workspace = () => {
    const w = config.workspace?.() || toolbox?.ws?.root;
    if (!w) throw fail('bad_request', 'which project?');
    return w;
  };
  const rootOf = (d) => (d?.root ? realDir(d.root) : workspace());

  const cmd = (type, fn) => server.command(type, async (d, client, c) => {
    const kind = c?.origin?.kind || 'user';
    if (kind !== 'user') throw fail('forbidden', `${type} is for the person at this computer`);
    return fn(d && typeof d === 'object' ? d : {});
  }, { local: true });

  /** Opens a folder (or a file's folder) in the window; queued until a window asks when none is open. */
  function openFolder(p, from = 'app') {
    const abs = realDir(p);
    const isFile = fs.statSync(abs).isFile();
    const root = isFile ? path.dirname(abs) : abs;
    const item = { root, file: isFile ? path.basename(abs) : null, name: path.basename(root), from };
    folders.touch(root);
    pending.push(item);
    if (pending.length > 8) pending.shift();
    live('folder.open', item);
    return item;
  }

  cmd('folder.info', () => ({ home, platform: process.platform, actions: capabilities(), integration: (() => { try { return integration().status(); } catch { return { enabled: false }; } })(), cloneParent: defaultParent() }));
  cmd('folder.open', (d) => openFolder(d.path || d.root, typeof d.from === 'string' ? d.from.slice(0, 20) : 'app'));
  cmd('folder.pending', () => ({ open: pending.splice(0) }));
  cmd('folder.recent', () => folders.view());
  cmd('folder.pin', (d) => folders.pin(realDir(d.root), d.pinned !== false));
  cmd('folder.forget', (d) => folders.forget(String(d.root || '')));
  cmd('folder.fs', (d) => {
    const root = realDir(d.root);
    const r = fileAction(root, d);
    if (['newFile', 'newFolder', 'rename', 'duplicate', 'trash'].includes(r.op)) live('folder.changed', { root, changes: [{ type: r.op === 'trash' ? 'remove' : 'add', path: r.path }], by: 'app' });
    return r;
  });
  cmd('folder.watch', (d) => {
    const root = realDir(d.root);
    const had = watchers.get(root);
    if (had) { had.n++; return { watching: true, mode: had.w.mode }; }
    const w = watchFolder(root, (changes) => live('folder.changed', { root, changes }), { poll: !!d.poll });
    watchers.set(root, { w, n: 1 });
    return { watching: true, mode: w.mode };
  });
  cmd('folder.unwatch', (d) => {
    const root = realDir(d.root);
    const had = watchers.get(root);
    if (had && --had.n <= 0) { had.w.close(); watchers.delete(root); }
    return { watching: watchers.has(root) };
  });

  cmd('git.find', (d) => ({ urls: findRepoUrls(String(d.text || '')) }));
  cmd('git.clone', async (d) => {
    const url = String(d.url || '').trim();
    const r = await clone({ url, parent: d.parent ? String(d.parent) : undefined, name: d.name ? String(d.name) : undefined, depth: d.depth === 0 ? 0 : 1, interactive: !!d.interactive, onProgress: (p) => live('git.clone', { url: redact(url), ...p }) });
    const project = describeProject(r.root);
    live('git.clone', { url: redact(url), phase: 'done', pct: 100, root: r.root });
    openFolder(r.root, 'clone');
    return { ...r, project, kind: kindOf('', listFiles(r.root)) };
  });
  cmd('git.login.status', (d) => credentialStatus({ url: d.url, host: d.host }));
  cmd('git.login.save', (d) => saveCredential({ url: d.url, host: d.host, username: d.username, token: String(d.token || '') }));
  cmd('shell.integration', (d) => {
    const i = integration();
    const keep = (r) => { try { fs.mkdirSync(path.join(home, 'devchat'), { recursive: true }); fs.writeFileSync(path.join(home, 'devchat', 'integration.json'), JSON.stringify({ enabled: !!r.enabled, by: 'settings', at: new Date().toISOString() })); } catch { /* read only home */ } return r; };
    if (d.enable === true) return keep(i.enable());
    if (d.enable === false) return keep(i.disable());
    return { ...i.status(), launcher: i.launcher.cmd };
  });

  cmd('devchat.scan', (d) => {
    const root = rootOf(d);
    const files = listFiles(root);
    return { root, kind: kindOf(String(d.text || ''), files), files: files.slice(0, 200), endpoints: findEndpoints(root), tables: findTables(root), outputs: findOutputs(root) };
  });
  cmd('devchat.try', async (d) => {
    let u;
    try { u = new URL(String(d.url || '')); } catch { throw fail('bad_request', 'that is not an address'); }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname) || !/^https?:$/.test(u.protocol)) throw fail('forbidden', 'only the project running on this computer can be tried here');
    const method = String(d.method || 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw fail('bad_request', 'unknown method');
    const t0 = Date.now();
    const ctl = AbortSignal.timeout(20000);
    const r = await fetch(u, { method, headers: { 'content-type': 'application/json', ...(d.headers && typeof d.headers === 'object' ? d.headers : {}) }, body: ['GET', 'DELETE'].includes(method) || d.body === undefined ? undefined : typeof d.body === 'string' ? d.body : JSON.stringify(d.body), signal: ctl });
    const text = await r.text();
    return { status: r.status, headers: Object.fromEntries([...r.headers].slice(0, 30)), body: text.slice(0, 64 * 1024), ms: Date.now() - t0 };
  });

  // ---- wow ----
  async function ensureShare(root) {
    if (share && shareRoot !== root) { shareWatch?.close(); await share.close(); share = null; }
    if (!share) {
      share = createShareServer({ root: () => shareRoot, host: config.host });
      shareRoot = root;
      await share.listen(0);
      share.on((ev, c) => live(ev === 'cursor' ? 'wow.cursor' : 'wow.left', c));
      shareWatch = watchFolder(root, () => share?.reload(), { debounceMs: 200 });
    }
    return share;
  }
  cmd('wow.share', async (d) => {
    const root = rootOf(d);
    const s = await ensureShare(root);
    if (d.labels) s.setLabels(d.labels);
    const urls = s.urls(String(d.page || ''));
    const text = urls.lan[0] || urls.local;
    const qr = encodeQR(text, { ecl: 'M' });
    return { ...urls, key: s.key, port: s.port, root, qr: { text, size: qr.size, svg: qrSvg(qr, { margin: 3, dark: '#111827', light: '#FFFFFF', title: 'QR' }) }, stats: s.stats() };
  });
  cmd('wow.share.stop', async () => { shareWatch?.close(); shareWatch = null; await share?.close(); share = null; shareRoot = null; return { stopped: true }; });
  cmd('wow.cursor', (d) => { if (!share) throw fail('conflict', 'nothing is shared now'); return share.cursor({ id: 'host', name: d.name || 'HiveDesk', x: d.x, y: d.y, page: d.page }, 'host'); });
  /** The page file a click on the preview is about, checked to be an HTML file of the project. */
  function pageFile(d) {
    const root = rootOf(d);
    const pr = previewRoot(root);
    let rel = String(d.file || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) {
      const page = String(d.page || '/').replace(/^\/s\/[0-9a-f]+\//, '/').replace(/^\/+/, '');
      rel = path.posix.join(pr.rel, !page || page.endsWith('/') ? `${page}index.html` : page);
    }
    const abs = path.resolve(root, rel);
    const back = path.relative(root, abs);
    if (back.startsWith('..') || path.isAbsolute(back) || !/\.html?$/i.test(abs)) throw fail('bad_request', 'only the pages of the project can be edited here');
    return { root, abs, rel: back.split(path.sep).join('/') };
  }

  /** Applies changes to a page in order, with one backup of the file as it was. */
  function editPage(d, changes, at) {
    const { root, abs, rel } = pageFile(d);
    for (const ch of changes) if (typeof ch?.text === 'string') { const c = checkContent(ch.text, { kind: 'text' }); if (c.blocked) throw Object.assign(fail('refused', c.message), { rule: c.rule }); }
    const before = fs.readFileSync(abs, 'utf8');
    let html = before;
    const did = [];
    for (const ch of changes) { const r = applyEdit(html, at || {}, ch || {}); html = r.html; did.push(r.did); }
    if (html !== before) {
      const bak = path.join(root, '.hivedesk', 'edits');
      fs.mkdirSync(bak, { recursive: true });
      fs.writeFileSync(path.join(bak, `${Date.now()}-${path.basename(abs)}`), before);
      fs.writeFileSync(abs, html);
    }
    live('wow.edited', { root, file: rel, did: did.join(', ') });
    return { file: rel, did: did.join(', '), changed: html !== before };
  }
  cmd('wow.edit', (d) => editPage(d, [d.change || {}], d.at));
  cmd('wow.say', (d) => {
    const text = String(d.text || '').trim();
    if (!text) throw fail('bad_request', 'say what should change');
    const c = checkContent(text, { kind: 'text' });
    if (c.blocked) throw Object.assign(fail('refused', c.message), { rule: c.rule });
    const { abs } = pageFile(d);
    const src = fs.readFileSync(abs, 'utf8');
    const node = locate(src, d.at || {});
    if (!node) throw fail('not_found', 'that part of the page was not found in the file');
    const { changes, understood } = understand(text, { tag: node.tag, style: getAttr(src.slice(node.start, node.openEnd), 'style') || '' });
    if (!changes.length) return { file: null, did: '', understood: [], ask: true, text };
    let at = d.at;
    const out = [];
    // a move changes the element's place: later changes find it by its tag and text
    for (const ch of changes) {
      const r = editPage(d, [ch], at);
      out.push(r.did);
      if (ch.move) at = { tag: node.tag, text: at?.text };
    }
    return { file: pageFile(d).rel, did: out.join(', '), understood, ask: false, text };
  });
  cmd('wow.publish', async (d) => {
    const root = rootOf(d);
    const target = ['folder', 'github', 'netlify', 'cloudflare'].includes(d.target) ? d.target : 'folder';
    const remote = target === 'github' ? originOf(root) : null;
    const baseUrl = d.baseUrl || (remote ? pagesUrl(remote) : undefined);
    const out = path.join(home, 'publish', `${path.basename(root).replace(/[^\w.-]+/g, '-') || 'site'}`);
    const site = buildSite({ root, out, baseUrl });
    const res = { ...site, target, url: null };
    if (target === 'github') Object.assign(res, pushPages({ dir: site.dir, remote }));
    if (target === 'netlify' || target === 'cloudflare') res.command = hostCommands(site.dir)[target];
    if (target === 'netlify') {
      const token = readToken();
      if (!token) Object.assign(res, { needsToken: true, tokenPage: TOKEN_PAGE });
      else { const dep = await deployNetlify({ dir: site.dir, root, home, token }); Object.assign(res, { url: dep.url, siteId: dep.siteId, admin: dep.admin, created: dep.created }); delete res.command; }
    }
    if (target === 'cloudflare') {
      const token = cloudflare.readToken();
      if (!token) Object.assign(res, { needsToken: true, tokenPage: cloudflare.TOKEN_PAGE });
      else { const dep = await cloudflare.deployCloudflare({ dir: site.dir, root, home, token }); Object.assign(res, { url: dep.url, deployUrl: dep.deployUrl, project: dep.project, created: dep.created, sent: dep.sent }); delete res.command; }
    }
    if (res.url) { const qr = encodeQR(res.url, { ecl: 'M' }); res.qr = { text: res.url, svg: qrSvg(qr, { margin: 3, dark: '#111827', light: '#FFFFFF', title: 'QR' }) }; }
    return res;
  });
  cmd('wow.netlify.token', (d) => ({ saved: !!saveToken(d.token).saved }));
  cmd('wow.cloudflare.token', (d) => ({ saved: !!cloudflare.saveToken(d.token).saved }));
  cmd('wow.kit', (d) => {
    const root = rootOf(d);
    const b = d.business && typeof d.business === 'object' ? d.business : {};
    const c = checkContent([b.name, b.description].join(' '), { kind: 'text' });
    if (c.blocked) throw Object.assign(fail('refused', c.message), { rule: c.rule });
    return applyKit(root, b, d.words && typeof d.words === 'object' ? d.words : {});
  });
  cmd('wow.personas', (d) => (d.live ? runPersonasLive(rootOf(d), { home, fix: !!d.fix }) : runPersonas(rootOf(d), { fix: !!d.fix })));
  cmd('wow.sketch', (d) => {
    const raw = String(d.image || '').replace(/^data:image\/png;base64,/, '');
    if (!raw) throw fail('bad_request', 'add a picture of the page');
    const buf = Buffer.from(raw, 'base64');
    if (buf.length > 25 * 1024 * 1024) throw fail('too_large', 'the picture is too large');
    const bands = findBands(decodePng(buf));
    const brand = d.brand && typeof d.brand === 'object' ? d.brand : {};
    if (!String(brand.name || '').trim()) throw fail('bad_request', 'what is the name of your brand?');
    const html = layoutHtml(bands, brand, d.words && typeof d.words === 'object' ? d.words : {});
    let file = null;
    if (d.write !== false && (d.root || toolbox?.ws?.root)) {
      const root = rootOf(d);
      const name = String(d.file || 'index.html').replace(/[^\w.-]+/g, '-');
      const abs = path.join(root, fs.existsSync(path.join(root, name)) && !d.replace ? `layout-${Date.now().toString(36)}.html` : name);
      fs.writeFileSync(abs, html);
      file = path.relative(root, abs).split(path.sep).join('/');
    }
    return { bands, html, file };
  });

  // The macOS app (a DMG has no installer) and the Linux packages used without the install script add "Open with
  // HiveDesk" on their first start; the person's choice in Settings is kept in <home>/devchat/integration.json.
  if (process.env.HIVEDESK_DESKTOP === '1' && (process.platform === 'darwin' || process.platform === 'linux')) {
    const flag = path.join(home, 'devchat', 'integration.json');
    if (!fs.existsSync(flag)) {
      try {
        const i = integration();
        const r = i.status().enabled ? { enabled: true } : i.enable();
        fs.mkdirSync(path.dirname(flag), { recursive: true });
        fs.writeFileSync(flag, JSON.stringify({ enabled: !!r.enabled, by: 'first-run', at: new Date().toISOString() }));
      } catch (err) { log(`dev chat: Open with HiveDesk was not added: ${err.message}`); }
    }
  }
  log('dev chat: folders, clone and the Dev tools ready');
  return {
    openFolder,
    folders,
    async close() {
      for (const { w } of watchers.values()) w.close();
      watchers.clear();
      shareWatch?.close();
      await share?.close();
    }
  };
}
