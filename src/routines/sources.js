// What routine triggers read: prices and indicators (src/markets), the weather (src/world), any number or any
// change on a web page, new items of a feed, and a connector tool (MCP). Every reading returns
// { value?, text?, label, unit?, source, at, items? } for the engine and the message templates.
import crypto from 'node:crypto';
import { getText } from '../world/sources.js';
import { parseRss } from '../world/sources.js';
import { latest } from '../markets/indicators.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const digest = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);

/** The readable text of a page: no scripts, styles or tags, entities decoded, spaces folded. */
export function pageText(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

export const pageTitle = (html) => (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''))?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 120);

/** A number as people write it: "1.234,56" (pt-BR), "1,234.56" (en), "R$ 5,43", "12%". */
export function parseNumber(s) {
  let x = String(s || '').replace(/[^\d.,-]/g, '');
  if (!x || !/\d/.test(x)) return null;
  const lastComma = x.lastIndexOf(','), lastDot = x.lastIndexOf('.');
  if (lastComma > lastDot) x = x.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma && lastComma >= 0) x = x.replace(/,/g, '');
  else if (lastComma >= 0 && lastDot < 0) x = /,\d{3}$/.test(x) && !/^-?0,/.test(x) ? x.replace(/,/g, '') : x.replace(',', '.');
  else if ((x.match(/\./g) || []).length > 1) x = x.replace(/\./g, '');
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

const NUM = /-?\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d+)?|-?\d+(?:[.,]\d+)?/g;

/** The number of a page: the first capture of `pattern`, else the first number after the word `near`, else the first number. */
export function numberIn(text, { pattern, near } = {}) {
  const t = String(text || '');
  if (pattern) {
    let re;
    try { re = new RegExp(pattern, 'i'); } catch { throw fail('bad_request', 'the pattern is not valid'); }
    const m = re.exec(t);
    if (!m) return null;
    return parseNumber(m[1] ?? m[0]);
  }
  if (near) {
    const i = t.toLowerCase().indexOf(String(near).toLowerCase());
    if (i < 0) return null;
    const after = t.slice(i + String(near).length, i + String(near).length + 120);
    const m = after.match(NUM);
    return m ? parseNumber(m[0]) : null;
  }
  const m = t.match(NUM);
  return m ? parseNumber(m[0]) : null;
}

/**
 * @param {{ markets?: object, world?: object, mcp?: object, fetch?: typeof fetch, lang?: () => string }} deps
 */
export function createSources(deps = {}) {
  const net = (signal) => ({ fetch: deps.fetch, signal, timeoutMs: 15000 });

  async function fetchPage(url, signal) {
    const html = await getText(url, net(signal));
    return { html, text: pageText(html), title: pageTitle(html) };
  }

  /**
   * @param {object} src a source ({ kind }) or a polled trigger ({ type: 'page' | 'feed' | 'mcp' })
   * @param {{ memory?: object, signal?: AbortSignal }} ctx
   */
  async function read(src, ctx = {}) {
    const kind = src.kind || src.type;
    const mem = ctx.memory || {};
    if (kind === 'quote') {
      if (!deps.markets) throw fail('unsupported', 'markets are not available');
      const q = await deps.markets.quote(src.symbol, ctx);
      return { value: q.price, label: q.name || q.symbol, symbol: q.symbol, unit: q.currency === '%' ? '%' : q.currency, source: q.source, at: q.at, delayMin: q.delayMin, change: q.change, changePct: q.changePct == null ? '' : Math.round(q.changePct * 100) / 100, stale: q.stale };
    }
    if (kind === 'indicator') {
      if (!deps.markets) throw fail('unsupported', 'markets are not available');
      const h = await deps.markets.history(src.symbol, src.range || '6m', ctx);
      const v = latest(src.name || 'rsi', h);
      if (v == null) throw fail('not_found', `not enough data for ${src.name}`);
      return { value: v, label: `${String(src.name || 'rsi').toUpperCase()} ${src.symbol}`, symbol: src.symbol, source: h.source || '', at: new Date(h.at(-1)?.t || Date.now()).toISOString(), price: h.at(-1)?.c };
    }
    if (kind === 'convert') {
      const c = await deps.markets.convert(src.amount || 1, src.from, src.to, ctx);
      return { value: c.value, label: `${src.amount || 1} ${src.from} em ${src.to}`, unit: src.to, source: c.source, at: c.at };
    }
    if (kind === 'weather') {
      if (!deps.world) throw fail('unsupported', 'live info is not available');
      const r = await deps.world.lookup('weather', { place: src.place || '' }, { lang: deps.lang?.() || 'pt-BR', signal: ctx.signal });
      const c = r.card;
      const day = c.days?.[src.day === 'tomorrow' ? 1 : 0] || {};
      const value = { temp: c.now?.temp, feels: c.now?.feels, wind: c.now?.wind, rain: day.rain, rainChance: day.rainChance, min: day.min, max: day.max }[src.field || 'temp'];
      return { value: value ?? null, label: c.place, place: c.place, unit: src.field === 'rainChance' ? '%' : src.field === 'rain' ? 'mm' : src.field === 'wind' ? 'km/h' : 'C', source: c.source?.name || '', at: c.at, text: r.text };
    }
    if (kind === 'page') {
      const p = await fetchPage(src.url, ctx.signal);
      if (src.pattern || src.near || src.kind === 'page') {
        const value = src.pattern || src.near ? numberIn(p.text, src) : undefined;
        if ((src.pattern || src.near) && value == null) throw fail('not_found', 'the number was not found on the page');
        if (value !== undefined) return { value, label: p.title || src.url, url: src.url, source: new URL(src.url).host, at: new Date().toISOString() };
      }
      // a page trigger: what changed is the text; `text` is a short digest so the memory stays small
      const body = src.mode === 'contains' ? p.text : p.text.slice(0, 200000);
      const excerpt = src.text ? (() => { const i = body.toLowerCase().indexOf(String(src.text).toLowerCase()); return i >= 0 ? body.slice(Math.max(0, i - 80), i + 160) : ''; })() : body.slice(0, 280);
      if (src.mode === 'contains') return { text: body.slice(0, 20000), label: p.title || src.url, url: src.url, excerpt, source: new URL(src.url).host, at: new Date().toISOString() };
      return { text: digest(body), label: p.title || src.url, url: src.url, excerpt, source: new URL(src.url).host, at: new Date().toISOString() };
    }
    if (kind === 'feed') {
      const xml = await getText(src.url, net(ctx.signal));
      let items = parseRss(xml, 20);
      if (!items.length) {
        items = [...String(xml).matchAll(/<entry\b[\s\S]*?<\/entry>/g)].map((m) => ({ title: (/<title[^>]*>([\s\S]*?)<\/title>/.exec(m[0])?.[1] || '').replace(/<[^>]+>/g, '').trim(), url: /<link[^>]*href="([^"]+)"/.exec(m[0])?.[1] || '' })).filter((x) => x.title).slice(0, 20);
      }
      const seen = new Set(mem.seen || []);
      const fresh = items.filter((x) => !seen.has(x.url || x.title));
      mem.seen = items.map((x) => x.url || x.title).slice(0, 50);
      if (!seen.size || !fresh.length) return { skip: true, items: [] };
      return { items: fresh, text: fresh.map((x) => x.title).join('\n'), label: fresh[0].title, url: fresh[0].url, count: fresh.length, source: new URL(src.url).host, at: new Date().toISOString() };
    }
    if (kind === 'mcp') {
      if (!deps.mcp?.call) throw fail('unsupported', 'connectors are not available');
      const tools = await Promise.resolve(deps.mcp.allTools?.() || []).catch(() => []);
      const tool = (Array.isArray(tools) ? tools : tools.tools || []).find((t) => (t.server === src.server || t.serverId === src.server || t.serverName === src.server) && (t.name === src.tool || t.id === src.tool));
      const toolId = tool?.id || tool?.toolId || `${src.server}:${src.tool}`;
      const r = await deps.mcp.call({ toolId, args: src.args || {} });
      const text = typeof r === 'string' ? r : (r?.content || []).map((c) => c.text || '').join('\n') || JSON.stringify(r || {});
      return { text: digest(text), label: text.slice(0, 160), excerpt: text.slice(0, 600), source: src.server, at: new Date().toISOString() };
    }
    throw fail('bad_request', `unknown source ${kind}`);
  }

  return { read };
}
