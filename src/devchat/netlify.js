// Publish to Netlify with one click, through Netlify's public API and the person's own personal access token.
// The token lives only in the system keychain (git's credential helper, host api.netlify.com, the same place
// the GitHub login goes); it is read when publishing and never written into the project or HiveDesk's files.
// The site made the first time is remembered by its id (not a secret) in <home>/publish/netlify.json, so
// later publishes update the same address. The folder goes up as one ZIP (POST /sites/{id}/deploys).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { zip } from '../files/zip.js';
import { credentialInput, saveCredential } from './git.js';

export const API = 'https://api.netlify.com/api/v1';
export const HOST = 'api.netlify.com';
export const TOKEN_PAGE = 'https://app.netlify.com/user/applications#personal-access-tokens';
const MAX_BYTES = 200 * 1024 * 1024;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The token from the system keychain, or null (never throws, never prints it). */
export function readToken({ git = 'git' } = {}) {
  try {
    const r = spawnSync(git, ['credential', 'fill'], { input: credentialInput({ host: HOST, username: 'netlify' }), encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' } });
    if (r.status !== 0) return null;
    const m = /^password=(.+)$/m.exec(r.stdout || '');
    return m ? m[1].trim() || null : null;
  } catch { return null; }
}

/** Keeps the token in the system keychain. */
export function saveToken(token, o = {}) {
  const tok = String(token || '').trim();
  if (!/^[\w-]{20,200}$/.test(tok)) throw fail('bad_request', 'that does not look like a Netlify token');
  return saveCredential({ host: HOST, username: 'netlify', token: tok, git: o.git });
}

/** Every file of a folder as ZIP entries (names with forward slashes). */
export function folderEntries(dir) {
  const out = [];
  let bytes = 0;
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const a = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(a, r);
      else if (e.isFile()) { const data = fs.readFileSync(a); bytes += data.length; if (bytes > MAX_BYTES) throw fail('too_big', 'the site is over 200 MB'); out.push({ name: r, data: new Uint8Array(data) }); }
    }
  };
  walk(dir, '');
  return out;
}

const sitesFile = (home) => path.join(home, 'publish', 'netlify.json');
const readSites = (home) => { try { return JSON.parse(fs.readFileSync(sitesFile(home), 'utf8')); } catch { return {}; } };
const writeSites = (home, v) => { fs.mkdirSync(path.dirname(sitesFile(home)), { recursive: true }); fs.writeFileSync(sitesFile(home), JSON.stringify(v, null, 2)); };

/**
 * Sends a built folder to Netlify: creates the site the first time, uploads the ZIP, waits until it is live.
 * @param {{ dir: string, root: string, home: string, token: string, fetch?: typeof fetch, wait?: (ms: number) => Promise<void>, timeoutMs?: number }} o
 * @returns {Promise<{ url: string, siteId: string, deployId: string, admin?: string, created: boolean }>}
 */
export async function deployNetlify(o) {
  const f = o.fetch || globalThis.fetch;
  const wait = o.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const auth = { authorization: `Bearer ${o.token}`, 'user-agent': 'HiveDesk' };
  const call = async (method, url, body, type = 'application/json') => {
    let res;
    try { res = await f(`${API}${url}`, { method, headers: { ...auth, ...(body ? { 'content-type': type } : {}) }, body }); } catch { throw fail('offline', 'Netlify could not be reached; check the internet connection'); }
    if (res.status === 401 || res.status === 403) throw fail('auth', 'Netlify did not accept the token; make a new one and paste it again');
    if (!res.ok) throw fail('netlify_failed', `Netlify answered ${res.status}`);
    return res.json();
  };
  const sites = readSites(o.home);
  const key = path.resolve(o.root);
  let siteId = sites[key]?.id;
  let created = false;
  if (siteId) {
    // The site may have been deleted on Netlify since; then a new one is made.
    try { await call('GET', `/sites/${encodeURIComponent(siteId)}`); } catch (err) { if (err.code === 'auth' || err.code === 'offline') throw err; siteId = null; }
  }
  if (!siteId) {
    const site = await call('POST', '/sites', JSON.stringify({}));
    siteId = site.id;
    created = true;
    sites[key] = { id: site.id, name: site.name, url: site.ssl_url || site.url };
    writeSites(o.home, sites);
  }
  const body = zip(folderEntries(o.dir));
  let deploy = await call('POST', `/sites/${encodeURIComponent(siteId)}/deploys`, body, 'application/zip');
  const end = Date.now() + (o.timeoutMs ?? 120000);
  while (!['ready', 'error'].includes(deploy.state) && Date.now() < end) {
    await wait(2000);
    deploy = await call('GET', `/deploys/${encodeURIComponent(deploy.id)}`);
  }
  if (deploy.state === 'error') throw fail('netlify_failed', String(deploy.error_message || 'Netlify could not publish the site').slice(0, 300));
  const url = deploy.ssl_url || deploy.url || sites[key]?.url;
  return { url, siteId, deployId: deploy.id, admin: deploy.admin_url, created, ready: deploy.state === 'ready' };
}
