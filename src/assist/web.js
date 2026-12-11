// Web search and page reading for the chat tools, without API keys: the DuckDuckGo HTML page or a SearXNG
// instance the person set, and a page reader that fetches a public page and keeps its readable text.
// Off unless the person turned web search on (or the effort plan asks for it and the person allowed it).
// Pages on this computer or the local network are never fetched by the reader.
import { parseDuckDuckGo } from '../mcp/builtin.js';
import { htmlToText } from '../extract/text.js';

export const WEB_LIMITS = Object.freeze({ results: 6, pageBytes: 2 * 1024 * 1024, pageChars: 12000, timeoutMs: 15000, redirects: 4 });
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const fail = (code, message) => Object.assign(new Error(message), { code });

/** True for addresses on this computer or a private network (literal hosts only; names are not resolved). */
export function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return true;
  if (/^\d+$/.test(h)) return true; // 2130706433 style addresses
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (h.includes(':')) return h === '::' || h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h.startsWith('::ffff:');
  return false;
}

function withTimeout(ms, outer) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  outer?.addEventListener('abort', () => ctrl.abort(), { once: true });
  return { signal: ctrl.signal, done: () => clearTimeout(t) };
}

/** Parses the JSON of a SearXNG /search?format=json answer. */
export function parseSearx(json, max = WEB_LIMITS.results) {
  const list = Array.isArray(json?.results) ? json.results : [];
  return list.filter((r) => r && /^https?:\/\//.test(r.url || '')).slice(0, max)
    .map((r) => ({ title: String(r.title || r.url).slice(0, 200), url: String(r.url), snippet: String(r.content || '').replace(/\s+/g, ' ').slice(0, 400) }));
}

/**
 * Searches the web.
 * @param {string} query
 * @param {{ fetch?: typeof fetch, searxUrl?: string, signal?: AbortSignal, max?: number }} [o]
 * @returns {Promise<{ engine: 'searxng'|'duckduckgo', results: Array<{ title: string, url: string, snippet: string }> }>}
 */
export async function webSearch(query, o = {}) {
  const q = String(query || '').trim().slice(0, 300);
  if (!q) throw fail('bad_request', 'Say what to search for.');
  const f = o.fetch || globalThis.fetch;
  const max = Math.min(10, o.max || WEB_LIMITS.results);
  const tm = withTimeout(WEB_LIMITS.timeoutMs, o.signal);
  try {
    if (o.searxUrl) {
      let base;
      try { base = new URL(o.searxUrl); } catch { throw fail('bad_setting', 'The SearXNG address is not a web address.'); }
      if (!['http:', 'https:'].includes(base.protocol)) throw fail('bad_setting', 'The SearXNG address must start with http or https.');
      const u = new URL('search', base.href.endsWith('/') ? base.href : `${base.href}/`);
      u.searchParams.set('q', q);
      u.searchParams.set('format', 'json');
      const res = await f(u.href, { headers: { accept: 'application/json', 'user-agent': UA }, signal: tm.signal });
      if (!res.ok) throw fail('http_error', `The SearXNG search did not work (HTTP ${res.status}). JSON output must be on in its settings.`);
      return { engine: 'searxng', results: parseSearx(await res.json(), max) };
    }
    const res = await f(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: tm.signal });
    if (!res.ok) throw fail('http_error', `The search did not work (HTTP ${res.status}).`);
    return { engine: 'duckduckgo', results: parseDuckDuckGo(await res.text(), max) };
  } finally { tm.done(); }
}

const NOISE = /<(nav|header|footer|aside|form|noscript|svg|iframe|button|figure)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/** The readable text of an HTML page: the article or main part when there is one, without menus and footers. */
export function readableText(html) {
  const src = String(html || '');
  const { title } = htmlToText(src.slice(0, 20000).replace(/<body[\s\S]*$/i, ''));
  const stripped = src.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<style\b[\s\S]*?<\/style\s*>/gi, '').replace(NOISE, ' ');
  let best = '';
  for (const tag of ['article', 'main']) {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'gi');
    let m;
    while ((m = re.exec(stripped))) { const t = htmlToText(m[1]).text; if (t.length > best.length) best = t; }
    if (best.length > 400) break;
  }
  const text = best.length > 400 ? best : htmlToText(stripped).text;
  return { title, text: text.replace(/\n{3,}/g, '\n\n').trim() };
}

/**
 * Fetches a public web page and returns its readable text (cut to WEB_LIMITS.pageChars).
 * @param {string} url
 * @param {{ fetch?: typeof fetch, signal?: AbortSignal, maxChars?: number }} [o]
 * @returns {Promise<{ url: string, title: string, text: string, truncated: boolean }>}
 */
export async function readPage(url, o = {}) {
  const f = o.fetch || globalThis.fetch;
  let u;
  try { u = new URL(String(url)); } catch { throw fail('bad_request', 'That is not a web address.'); }
  const tm = withTimeout(WEB_LIMITS.timeoutMs, o.signal);
  try {
    let res;
    for (let hop = 0; ; hop++) {
      if (!['http:', 'https:'].includes(u.protocol)) throw fail('bad_request', 'Only http and https pages are read.');
      if (isPrivateHost(u.hostname)) throw fail('denied', 'Pages on this computer or the local network are not read.');
      res = await f(u.href, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,text/plain;q=0.9,*/*;q=0.5' }, signal: tm.signal });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        if (hop >= WEB_LIMITS.redirects) throw fail('http_error', 'The page redirects too many times.');
        u = new URL(res.headers.get('location'), u);
        continue;
      }
      break;
    }
    if (!res.ok) throw fail('http_error', `The page did not open (HTTP ${res.status}).`);
    const type = String(res.headers.get('content-type') || '');
    if (type && !/text\/|html|xml|json/.test(type)) throw fail('unsupported', `This address is not a web page (${type.split(';')[0]}).`);
    const buf = await readCapped(res, WEB_LIMITS.pageBytes);
    const raw = new TextDecoder('utf-8').decode(buf);
    const page = /html/.test(type) || /<html|<body|<p[\s>]/i.test(raw.slice(0, 4000)) ? readableText(raw) : { title: '', text: raw.trim() };
    const max = o.maxChars || WEB_LIMITS.pageChars;
    return { url: u.href, title: page.title || u.hostname, text: page.text.slice(0, max), truncated: page.text.length > max };
  } finally { tm.done(); }
}

async function readCapped(res, max) {
  if (!res.body?.getReader) { const b = new Uint8Array(await res.arrayBuffer()); return b.slice(0, max); }
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.length;
    if (n >= max) { try { await reader.cancel(); } catch { /* fine */ } break; }
  }
  const out = new Uint8Array(Math.min(n, max));
  let at = 0;
  for (const p of parts) { const take = Math.min(p.length, out.length - at); out.set(p.subarray(0, take), at); at += take; if (at >= out.length) break; }
  return out;
}
