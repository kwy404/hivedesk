// Publish to Cloudflare Pages with one click, through Cloudflare's public API (Direct Upload) and the person's own
// API token (permission: Account, Cloudflare Pages, Edit). Like Netlify (src/devchat/netlify.js), the token lives
// only in the system keychain (git's credential helper, host api.cloudflare.com) and is read when publishing.
// The account and the project made the first time are remembered by name (no secret) in
// <home>/publish/cloudflare.json, so later publishes update the same address.
//
// Steps, the same ones Cloudflare's own upload tool takes: every file is named by blake3(base64 + extension)
// (32 hex), an upload token (JWT) is asked for the project, only the files Cloudflare does not have yet are sent
// (base64 JSON in buckets), the names are confirmed, and a deployment is made from the manifest
// { "/path": name }. Then it waits until the deployment is live.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { credentialInput, saveCredential } from './git.js';
import { blake3Hex } from './blake3.js';
import { previewType } from '../tools/preview.js';

export const API = 'https://api.cloudflare.com/client/v4';
export const HOST = 'api.cloudflare.com';
export const TOKEN_PAGE = 'https://dash.cloudflare.com/profile/api-tokens';
const MAX_FILE = 25 * 1024 * 1024;
const MAX_FILES = 20000;
const BUCKET_BYTES = 40 * 1024 * 1024;
const BUCKET_FILES = 2000;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The token from the system keychain, or null (never throws, never prints it). */
export function readToken({ git = 'git' } = {}) {
  try {
    const r = spawnSync(git, ['credential', 'fill'], { input: credentialInput({ host: HOST, username: 'cloudflare' }), encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' } });
    if (r.status !== 0) return null;
    const m = /^password=(.+)$/m.exec(r.stdout || '');
    return m ? m[1].trim() || null : null;
  } catch { return null; }
}

/** Keeps the token in the system keychain. */
export function saveToken(token, o = {}) {
  const tok = String(token || '').trim();
  if (!/^[\w-]{30,200}$/.test(tok)) throw fail('bad_request', 'that does not look like a Cloudflare API token');
  return saveCredential({ host: HOST, username: 'cloudflare', token: tok, git: o.git });
}

/** A Pages project name from a folder name: lower case letters, digits and dashes, at most 58. */
export function projectName(folder) {
  const n = String(folder || '').toLowerCase().normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  return n || 'site';
}

/** The name Cloudflare gives a file: blake3(base64 of the bytes + extension without the dot), 32 hex. */
export function fileHash(data, name) {
  return blake3Hex(Buffer.from(Buffer.from(data).toString('base64') + path.extname(name).slice(1))).slice(0, 32);
}

/** Every file of the folder: { path: '/a/b.html', hash, type, data }. */
export function folderFiles(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const a = path.join(d, e.name);
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(a, r);
      else if (e.isFile()) {
        if (e.name === '_headers' || e.name === '_redirects' || e.name === '_routes.json' || e.name === '_worker.js') continue;
        const data = fs.readFileSync(a);
        if (data.length > MAX_FILE) throw fail('too_big', `${r.slice(1)} is over 25 MB, the most Cloudflare Pages takes for one file`);
        out.push({ path: r, hash: fileHash(data, e.name), type: previewType(a).split(';')[0], data });
        if (out.length > MAX_FILES) throw fail('too_big', 'the site has over 20000 files');
      }
    }
  };
  walk(dir, '');
  return out;
}

const sitesFile = (home) => path.join(home, 'publish', 'cloudflare.json');
const readSites = (home) => { try { return JSON.parse(fs.readFileSync(sitesFile(home), 'utf8')); } catch { return {}; } };
const writeSites = (home, v) => { fs.mkdirSync(path.dirname(sitesFile(home)), { recursive: true }); fs.writeFileSync(sitesFile(home), JSON.stringify(v, null, 2)); };

/**
 * Sends a built folder to Cloudflare Pages.
 * @param {{ dir: string, root: string, home: string, token: string, fetch?: typeof fetch, wait?: (ms: number) => Promise<void>, timeoutMs?: number }} o
 * @returns {Promise<{ url: string, deployUrl: string, project: string, account: string, created: boolean, sent: number, files: number, ready: boolean }>}
 */
export async function deployCloudflare(o) {
  const f = o.fetch || globalThis.fetch;
  const wait = o.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const call = async (method, url, { body, bearer = o.token, json = true, notFound = false } = {}) => {
    const headers = { authorization: `Bearer ${bearer}`, 'user-agent': 'HiveDesk' };
    if (body !== undefined && json) headers['content-type'] = 'application/json';
    let res;
    try { res = await f(`${API}${url}`, { method, headers, body: body === undefined ? undefined : json ? JSON.stringify(body) : body }); } catch { throw fail('offline', 'Cloudflare could not be reached; check the internet connection'); }
    if (res.status === 401 || res.status === 403) throw fail('auth', 'Cloudflare did not accept the token; make one with the Cloudflare Pages Edit permission and paste it again');
    if (notFound && res.status === 404) return null;
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok || data?.success === false) {
      const msg = data?.errors?.[0]?.message;
      throw fail('cloudflare_failed', `Cloudflare answered ${res.status}${msg ? `: ${String(msg).slice(0, 200)}` : ''}`);
    }
    return data?.result;
  };

  const sites = readSites(o.home);
  const key = path.resolve(o.root);
  let account = sites[key]?.account;
  if (!account) {
    const list = await call('GET', '/accounts?per_page=50');
    if (!Array.isArray(list) || !list.length) throw fail('auth', 'this token sees no Cloudflare account; give it the Cloudflare Pages Edit permission');
    account = list[0].id;
  }
  const A = `/accounts/${encodeURIComponent(account)}/pages/projects`;
  let name = sites[key]?.project || projectName(path.basename(key));
  let project = await call('GET', `${A}/${encodeURIComponent(name)}`, { notFound: true });
  let created = false;
  if (!project) {
    // the name may be taken by another project of this account made elsewhere: add a short suffix then
    for (let i = 0; i < 4 && !project; i++) {
      const tryName = i ? `${name.slice(0, 50)}-${Math.random().toString(36).slice(2, 6)}` : name;
      try { project = await call('POST', A, { body: { name: tryName, production_branch: 'main' } }); name = tryName; created = true; } catch (err) { if (err.code !== 'cloudflare_failed' || i === 3) throw err; }
    }
  }
  sites[key] = { account, project: name, url: project.subdomain ? `https://${project.subdomain}` : sites[key]?.url };
  writeSites(o.home, sites);

  const files = folderFiles(o.dir);
  const jwt = (await call('GET', `${A}/${encodeURIComponent(name)}/upload-token`))?.jwt;
  if (!jwt) throw fail('cloudflare_failed', 'Cloudflare gave no upload token');
  const hashes = [...new Set(files.map((x) => x.hash))];
  const missing = new Set(await call('POST', '/pages/assets/check-missing', { body: { hashes }, bearer: jwt }) || []);
  const todo = [];
  const seen = new Set();
  for (const x of files) if (missing.has(x.hash) && !seen.has(x.hash)) { seen.add(x.hash); todo.push(x); }
  let bucket = [];
  let bytes = 0;
  const flush = async () => {
    if (!bucket.length) return;
    await call('POST', '/pages/assets/upload', { body: bucket.map((x) => ({ key: x.hash, value: x.data.toString('base64'), metadata: { contentType: x.type }, base64: true })), bearer: jwt });
    bucket = [];
    bytes = 0;
  };
  for (const x of todo) {
    if (bucket.length && (bytes + x.data.length > BUCKET_BYTES || bucket.length >= BUCKET_FILES)) await flush();
    bucket.push(x);
    bytes += x.data.length;
  }
  await flush();
  await call('POST', '/pages/assets/upsert-hashes', { body: { hashes }, bearer: jwt });

  const form = new FormData();
  form.append('manifest', JSON.stringify(Object.fromEntries(files.map((x) => [x.path, x.hash]))));
  form.append('branch', 'main');
  let dep = await call('POST', `${A}/${encodeURIComponent(name)}/deployments`, { body: form, json: false });
  const end = Date.now() + (o.timeoutMs ?? 120000);
  const done = (d) => d?.latest_stage?.name === 'deploy' && d.latest_stage.status === 'success';
  while (!done(dep) && dep?.latest_stage?.status !== 'failure' && Date.now() < end) {
    await wait(2000);
    dep = await call('GET', `${A}/${encodeURIComponent(name)}/deployments/${encodeURIComponent(dep.id)}`);
  }
  if (dep?.latest_stage?.status === 'failure') throw fail('cloudflare_failed', 'Cloudflare could not publish the site');
  return { url: sites[key].url || dep.url, deployUrl: dep.url, project: name, account, created, sent: todo.length, files: files.length, ready: done(dep) };
}
