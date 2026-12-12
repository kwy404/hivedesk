// Ad and tracker blocking for the agent browser. Network rules in the Adblock Plus syntax that EasyList and
// EasyPrivacy use (||host^, |anchors|, * and ^, /regex/, @@exceptions, $third-party, resource types and
// $domain=) are parsed into an index by host and by token, and every request a tab makes is checked through
// the DevTools protocol (Fetch.requestPaused in session.js): a match fails the request with BlockedByClient.
// Element hiding rules (##) are counted but not applied.
//
// The lists: a small built-in list (adblock-builtin.js) always works offline; EasyList and EasyPrivacy are
// downloaded only after the person says yes, kept under <home>/browser/filters with the SHA-256 of each copy
// (a copy that does not match its digest is ignored), and offered again for update after a week.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BUILTIN_FILTERS } from './adblock-builtin.js';
import { createCosmetic } from './privacy.js';

/** The open lists offered for download (their licenses are shown before asking). */
export const FILTER_LISTS = Object.freeze([
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt', homepage: 'https://easylist.to/', license: 'GPL-3.0-or-later / CC BY-SA 3.0', approxBytes: 1_900_000 },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt', homepage: 'https://easylist.to/', license: 'GPL-3.0-or-later / CC BY-SA 3.0', approxBytes: 1_400_000 }
]);

const MAX_LIST_BYTES = 12 * 1024 * 1024;
const STALE_MS = 7 * 24 * 3600 * 1000;
const MAX_REGEX_RULES = 400;

const TYPES = new Set(['script', 'image', 'stylesheet', 'xmlhttprequest', 'subdocument', 'font', 'media', 'object', 'ping', 'websocket', 'other']);
const TYPE_ALIASES = { xhr: 'xmlhttprequest', css: 'stylesheet', frame: 'subdocument', 'object-subrequest': 'object', beacon: 'ping' };
// Options that change what a rule does in ways this engine does not follow: such rules are skipped, never
// applied wrongly (a $redirect rule applied as a plain block could break a page the list meant to fix).
const SKIP_OPTIONS = new Set(['redirect', 'redirect-rule', 'csp', 'removeparam', 'rewrite', 'popup', 'popunder', 'document', 'doc', 'elemhide', 'ehide', 'generichide', 'ghide', 'genericblock', 'specifichide', 'shide', 'badfilter', 'replace', 'header', 'permissions', 'urltransform', 'cookie', 'empty', 'mp4', 'inline-script', 'inline-font', 'webrtc', 'jsonprune', 'urlskip', 'to', 'denyallow', 'method', 'strict1p', 'strict3p', 'all']);
// Options that only matter for priority or casing (kept or ignored safely).
const NEUTRAL_OPTIONS = new Set(['important', 'match-case', 'first-party', '1p', 'third-party', '3p', 'domain', 'from']);

// Two level public suffixes common enough to matter for first or third party (a full public suffix list is
// 200 KB; this short one covers the usual country second levels).
const SECOND_LEVEL = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br', 'com.au', 'net.au', 'org.au', 'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'or.kr', 'com.cn', 'net.cn', 'org.cn', 'com.mx', 'com.ar', 'co.in', 'co.nz', 'co.za', 'com.tr', 'com.ru', 'com.tw', 'com.hk', 'com.sg', 'co.id', 'com.pt', 'com.es', 'co.it', 'com.de', 'github.io', 'blogspot.com', 'appspot.com', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev']);

/** The host of a URL in lower case, or ''. */
export function hostOf(url) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]*)/i.exec(String(url || ''));
  return m ? m[1].toLowerCase().replace(/\.$/, '') : '';
}

/** The registrable part of a host (example.com for a.b.example.com, example.com.br for x.example.com.br). */
export function baseDomain(host) {
  const h = String(host || '').toLowerCase();
  if (!h || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.startsWith('[')) return h;
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return SECOND_LEVEL.has(last2) ? parts.slice(-3).join('.') : last2;
}

/** Whether a request goes to another site than the page it is for. */
export function isThirdParty(url, pageUrl) {
  const a = baseDomain(hostOf(url));
  const b = baseDomain(hostOf(pageUrl));
  return !!(a && b && a !== b);
}

/** The Adblock resource type of a DevTools resource type (Fetch.requestPaused resourceType). */
export function typeOfCdp(resourceType, isSubframe = false) {
  switch (String(resourceType || '')) {
    case 'Document': return isSubframe ? 'subdocument' : 'document';
    case 'Stylesheet': return 'stylesheet';
    case 'Image': return 'image';
    case 'Media': return 'media';
    case 'Font': return 'font';
    case 'Script': return 'script';
    case 'XHR': case 'Fetch': case 'EventSource': return 'xmlhttprequest';
    case 'WebSocket': return 'websocket';
    case 'Ping': case 'CSPViolationReport': return 'ping';
    default: return 'other';
  }
}

const escapeRe = (s) => s.replace(/[.+?${}()|[\]\\]/g, '\\$&');

/** The regular expression of a rule's pattern (without @@ and options). */
export function patternToRegExp(pattern, matchCase = false) {
  let p = pattern;
  let src = '';
  if (p.startsWith('||')) { src = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^\\/?#]*\\.)?'; p = p.slice(2); } else if (p.startsWith('|')) { src = '^'; p = p.slice(1); }
  let end = '';
  if (p.endsWith('|')) { end = '$'; p = p.slice(0, -1); }
  src += p.split('*').map((part) => escapeRe(part).replace(/\^/g, '(?:[^\\w.%-]|$)')).join('.*');
  return new RegExp(src + end, matchCase ? '' : 'i');
}

/**
 * One line of a list to a rule, or null (comments, element hiding, unsupported options).
 * @returns {{ exception: boolean, host?: string, regex?: RegExp, raw: string, token?: string, types?: Set<string>, notTypes?: Set<string>,
 *   party?: 'first'|'third', domains?: string[], notDomains?: string[], important?: boolean } | { cosmetic: true } | null}
 */
export function parseRule(line) {
  const raw = String(line || '').trim();
  if (!raw || raw.startsWith('!') || raw.startsWith('[')) return null;
  if (/#[@?$%]?#|#@\$#|#\+js/.test(raw) && !raw.startsWith('/')) return { cosmetic: true };
  let text = raw;
  const exception = text.startsWith('@@');
  if (exception) text = text.slice(2);
  let opts = '';
  // A rule between slashes is a regular expression; its options follow the closing slash.
  const rx = /^(\/.+\/)(?:\$([^/]*))?$/.exec(text);
  const isRegex = !!rx;
  if (rx) { text = rx[1]; opts = rx[2] || ''; } else {
    const dollar = text.lastIndexOf('$');
    if (dollar >= 0) { opts = text.slice(dollar + 1); text = text.slice(0, dollar); }
  }
  const rule = { exception, raw };
  let matchCase = false;
  for (const o0 of opts ? opts.split(',') : []) {
    const o = o0.trim();
    if (!o) continue;
    const neg = o.startsWith('~');
    const [name0, value] = (neg ? o.slice(1) : o).split('=');
    const name = name0.toLowerCase();
    const type = TYPE_ALIASES[name] || name;
    if (TYPES.has(type)) { const k = neg ? 'notTypes' : 'types'; (rule[k] ||= new Set()).add(type); continue; }
    if (name === 'third-party' || name === '3p') { rule.party = neg ? 'first' : 'third'; continue; }
    if (name === 'first-party' || name === '1p') { rule.party = neg ? 'third' : 'first'; continue; }
    if (name === 'domain' || name === 'from') {
      for (const d of String(value || '').split('|').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
        if (d.startsWith('~')) (rule.notDomains ||= []).push(d.slice(1)); else (rule.domains ||= []).push(d);
      }
      continue;
    }
    if (name === 'important') { rule.important = true; continue; }
    if (name === 'match-case') { matchCase = true; continue; }
    if (SKIP_OPTIONS.has(name) || !NEUTRAL_OPTIONS.has(name)) return null;
  }
  if (isRegex) {
    const body = text.slice(1, text.lastIndexOf('/'));
    try { rule.regex = new RegExp(body, matchCase ? '' : 'i'); } catch { return null; }
    rule.isRegex = true;
    return rule;
  }
  if (!text || text === '*' || text === '|' || text === '||') {
    // A rule with no pattern needs a type or a domain to be specific; a bare one would block everything.
    if (!rule.types && !rule.domains) return null;
    text = '*';
  }
  const hostRule = /^\|\|([a-z0-9.-]+)(\^|\/|$)(.*)$/i.exec(text);
  if (hostRule && !hostRule[3].includes('*') && hostRule[2] === '^' && hostRule[3] === '') {
    rule.host = hostRule[1].toLowerCase();
    return rule;
  }
  rule.regex = patternToRegExp(text, matchCase);
  // The longest whole word of the pattern indexes it. A word at an open end (or next to *) may be part of a
  // longer word of the address, so it is not used.
  const anchoredStart = text.startsWith('|');
  const anchoredEnd = text.length > 1 && text.endsWith('|');
  const pieces = text.replace(/^\|\|?/, '').replace(/\|$/, '').split(/([^a-zA-Z0-9%]+)/);
  let best = '';
  for (let i = 0; i < pieces.length; i += 2) {
    const tok = pieces[i];
    if (tok.length < 3) continue;
    const before = i > 0 ? pieces[i - 1] : null;
    const after = i < pieces.length - 1 ? pieces[i + 1] : null;
    if (before === null ? !anchoredStart : before.endsWith('*')) continue;
    if (after === null ? !anchoredEnd : after.startsWith('*')) continue;
    if (tok.length > best.length) best = tok;
  }
  if (best) rule.token = best.toLowerCase();
  return rule;
}

/**
 * Parses a whole list.
 * @param {string} text
 * @returns {{ rules: object[], cosmetic: number, skipped: number, regex: number }}
 */
export function parseList(text) {
  const out = { rules: [], cosmetic: 0, skipped: 0, regex: 0 };
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('!') || t.startsWith('[')) continue;
    const r = parseRule(t);
    if (!r) { out.skipped++; continue; }
    if (r.cosmetic) { out.cosmetic++; continue; }
    if (r.isRegex && ++out.regex > MAX_REGEX_RULES) { out.skipped++; continue; }
    out.rules.push(r);
  }
  return out;
}

const domainMatches = (host, d) => host === d || host.endsWith(`.${d}`);

/**
 * The matcher of one or more parsed lists.
 * @param {Array<{ id: string, rules: object[] }>} lists
 */
export function createMatcher(lists) {
  const byHost = new Map();
  const byToken = new Map();
  const generic = [];
  const add = (r, list) => {
    const item = Object.assign(r, { list });
    if (item.host) { const a = byHost.get(item.host) || []; a.push(item); byHost.set(item.host, a); return; }
    if (item.token) { const a = byToken.get(item.token) || []; a.push(item); byToken.set(item.token, a); return; }
    generic.push(item);
  };
  let count = 0;
  for (const l of lists) for (const r of l.rules) { add(r, l.id); count++; }

  function applies(r, ctx) {
    if (r.types && !r.types.has(ctx.type)) return false;
    if (r.notTypes && r.notTypes.has(ctx.type)) return false;
    // A rule without a type never blocks the page itself (the address the person or the agent opened).
    if (!r.types && ctx.type === 'document') return false;
    if (r.party === 'third' && !ctx.third) return false;
    if (r.party === 'first' && ctx.third) return false;
    if (r.domains && !r.domains.some((d) => domainMatches(ctx.pageHost, d))) return false;
    if (r.notDomains && r.notDomains.some((d) => domainMatches(ctx.pageHost, d))) return false;
    if (r.host) return domainMatches(ctx.host, r.host);
    return r.regex.test(ctx.url);
  }

  function candidates(ctx) {
    const out = [];
    const parts = ctx.host.split('.');
    for (let i = 0; i < parts.length - 1; i++) { const a = byHost.get(parts.slice(i).join('.')); if (a) out.push(...a); }
    const seen = new Set();
    for (const tok of ctx.url.toLowerCase().split(/[^a-z0-9%]+/)) {
      if (tok.length < 3 || seen.has(tok)) continue;
      seen.add(tok);
      const a = byToken.get(tok);
      if (a) out.push(...a);
    }
    out.push(...generic);
    return out;
  }

  return {
    size: count,
    /**
     * @param {{ url: string, type?: string, pageUrl?: string }} req
     * @returns {{ blocked: boolean, rule?: string, list?: string, exception?: string }}
     */
    match(req) {
      const url = String(req.url || '');
      if (!/^(https?|wss?):/i.test(url)) return { blocked: false };
      const host = hostOf(url);
      const pageUrl = req.pageUrl || url;
      const ctx = { url, host, type: req.type || 'other', pageHost: hostOf(pageUrl), third: isThirdParty(url, pageUrl) };
      let block = null;
      let important = null;
      const cands = candidates(ctx);
      for (const r of cands) {
        if (r.exception || !applies(r, ctx)) continue;
        if (r.important) { important = r; break; }
        if (!block) block = r;
      }
      if (important) return { blocked: true, rule: important.raw, list: important.list };
      if (!block) return { blocked: false };
      for (const r of cands) if (r.exception && applies(r, ctx)) return { blocked: false, exception: r.raw, list: r.list };
      return { blocked: true, rule: block.raw, list: block.list };
    }
  };
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Whether a downloaded text looks like a filter list (not an error page). */
export function looksLikeList(text) {
  const head = String(text || '').slice(0, 2000);
  return /^\s*\[Adblock Plus/i.test(head) || /^!\s*Title:/im.test(head);
}

/**
 * The blocker of one HiveDesk home: lists on disk, the on or off setting, the matcher and the counts.
 * @param {{ home: string, fetchImpl?: typeof fetch, now?: () => number }} o
 */
export function createAdblock(o) {
  const dir = path.join(o.home, 'browser', 'filters');
  const metaFile = path.join(dir, 'meta.json');
  const now = o.now || Date.now;
  let meta = { enabled: true, lists: {} };
  let matcher = null;
  let cosmetic = createCosmetic([]);
  let info = { rules: 0, cosmetic: 0, skipped: 0, builtin: 0, lists: [] };
  let blocked = 0;

  const loadMeta = () => {
    try { const j = JSON.parse(fs.readFileSync(metaFile, 'utf8')); meta = { enabled: j.enabled !== false, lists: j.lists && typeof j.lists === 'object' ? j.lists : {} }; } catch { /* first run */ }
  };
  const saveMeta = () => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${metaFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 1));
    fs.renameSync(tmp, metaFile);
  };

  /** Builds the matcher from the built-in list and every cached list whose digest still matches. */
  function build() {
    const lists = [];
    const texts = [BUILTIN_FILTERS];
    const b = parseList(BUILTIN_FILTERS);
    lists.push({ id: 'builtin', rules: b.rules });
    info = { rules: b.rules.length, cosmetic: b.cosmetic, skipped: b.skipped, builtin: b.rules.length, lists: [] };
    for (const l of FILTER_LISTS) {
      const m = meta.lists[l.id];
      if (!m) continue;
      let buf;
      try { buf = fs.readFileSync(path.join(dir, `${l.id}.txt`)); } catch { continue; }
      if (sha256(buf) !== m.sha256) { info.lists.push({ id: l.id, error: 'changed_on_disk' }); continue; }
      const text = buf.toString('utf8');
      texts.push(text);
      const p = parseList(text);
      lists.push({ id: l.id, rules: p.rules });
      info.rules += p.rules.length;
      info.cosmetic += p.cosmetic;
      info.skipped += p.skipped;
      info.lists.push({ id: l.id, rules: p.rules.length });
    }
    matcher = createMatcher(lists);
    cosmetic = createCosmetic(texts);
  }

  loadMeta();
  build();

  const api = {
    get enabled() { return meta.enabled; },
    get blocked() { return blocked; },
    /** The element hiding rules (empty while the blocker is off). */
    get cosmetic() { return meta.enabled ? cosmetic : createCosmetic([]); },
    /** Checks one request; counts it when blocked. */
    check(req) {
      if (!meta.enabled) return { blocked: false };
      const r = matcher.match(req);
      if (r.blocked) blocked++;
      return r;
    },
    setEnabled(on) { meta.enabled = !!on; saveMeta(); return api.status(); },
    status() {
      return {
        enabled: meta.enabled,
        blocked,
        rules: info.rules,
        builtin: info.builtin,
        cosmetic: info.cosmetic,
        hiding: cosmetic.count,
        lists: FILTER_LISTS.map((l) => {
          const m = meta.lists[l.id];
          const loaded = info.lists.find((x) => x.id === l.id);
          return {
            id: l.id, name: l.name, url: l.url, homepage: l.homepage, license: l.license, approxBytes: l.approxBytes,
            installed: !!(m && loaded && !loaded.error), updatedAt: m?.updatedAt || null, bytes: m?.bytes || 0, rules: loaded?.rules || 0,
            stale: !!(m && now() - Date.parse(m.updatedAt) > STALE_MS), ...(loaded?.error ? { error: loaded.error } : {})
          };
        })
      };
    },
    /**
     * Downloads EasyList and EasyPrivacy (or the ids given). Only with consent: true.
     * @param {{ consent?: boolean, ids?: string[], onProgress?: (p: { id: string, received: number, total: number }) => void, signal?: AbortSignal }} [x]
     */
    async update(x = {}) {
      if (x.consent !== true) throw Object.assign(new Error('downloading the filter lists needs a yes'), { code: 'needs_consent' });
      const f = o.fetchImpl || globalThis.fetch;
      const want = FILTER_LISTS.filter((l) => !x.ids || x.ids.includes(l.id));
      const done = [];
      const failed = [];
      for (const l of want) {
        try {
          const res = await f(l.url, { signal: x.signal, headers: { accept: 'text/plain' } });
          if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'http' });
          const total = Number(res.headers?.get?.('content-length')) || l.approxBytes;
          const chunks = [];
          let received = 0;
          if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            for (;;) {
              const { value, done: end } = await reader.read();
              if (end) break;
              received += value.length;
              if (received > MAX_LIST_BYTES) throw Object.assign(new Error('the list is too large'), { code: 'too_large' });
              chunks.push(Buffer.from(value));
              x.onProgress?.({ id: l.id, received, total });
            }
          } else {
            const b = Buffer.from(await res.arrayBuffer());
            received = b.length;
            if (received > MAX_LIST_BYTES) throw Object.assign(new Error('the list is too large'), { code: 'too_large' });
            chunks.push(b);
            x.onProgress?.({ id: l.id, received, total });
          }
          const buf = Buffer.concat(chunks);
          const text = buf.toString('utf8');
          if (!looksLikeList(text)) throw Object.assign(new Error('the download is not a filter list'), { code: 'bad_list' });
          const p = parseList(text);
          if (p.rules.length < 50) throw Object.assign(new Error('the list has almost no rules'), { code: 'bad_list' });
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, `${l.id}.txt`);
          fs.writeFileSync(`${file}.tmp`, buf);
          fs.renameSync(`${file}.tmp`, file);
          meta.lists[l.id] = { updatedAt: new Date(now()).toISOString(), bytes: buf.length, sha256: sha256(buf), rules: p.rules.length, url: l.url };
          done.push(l.id);
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          failed.push({ id: l.id, code: err?.code || 'failed', message: String(err?.message || err).slice(0, 200) });
        }
      }
      saveMeta();
      build();
      return { updated: done, failed, status: api.status() };
    },
    /** Deletes the downloaded lists (the built-in list stays). */
    remove() {
      for (const l of FILTER_LISTS) { try { fs.rmSync(path.join(dir, `${l.id}.txt`), { force: true }); } catch { /* gone */ } }
      meta.lists = {};
      saveMeta();
      build();
      return api.status();
    },
    reload() { loadMeta(); build(); return api.status(); }
  };
  return api;
}
