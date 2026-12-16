// Shared pieces of the Chirp window: the engine link (chirp.* commands and live frames), the people cache,
// avatars with presence dots and the AI mark, names, rich text with clickable #tags and @mentions, times on
// the simulation clock, and the navigation the views use.
import { h, icon } from '../../js/dom.js';
import * as net from '../../js/net.js';
import { t, fmtAgo, fmtNumber } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';
import { hexAvatar } from '../logo.js';

export const ME = 'me';
/** The world state from chirp.state, the people by id, presence by id. */
export const S = { st: null, people: new Map(), presence: {}, typing: new Map(), unread: 0 };
export const nav = { go: () => {}, back: () => {}, refresh: () => {}, onLeave: () => {}, sheet: null, badge: null, compose: null };

export const cmd = (type, data = {}, timeout = 120000) => net.command(type, data, { timeout });
/** Runs a command; a failure shows a short notice and gives null. */
export async function run(type, data = {}, { quiet = false } = {}) {
  try { return await cmd(type, data); } catch (err) {
    if (!quiet) notify({ title: t('chirp.error'), body: String(err?.message || err), tone: 'warn', timeout: 5000 });
    return null;
  }
}

const liveFns = new Set();
let liveOff = null;
/** Every chirp.* live frame: fn(type, data). Returns the unsubscribe function. */
export function onLive(fn) {
  liveFns.add(fn);
  if (!liveOff) liveOff = net.on('live', (f) => { if (f && typeof f.type === 'string' && f.type.startsWith('chirp.')) for (const g of [...liveFns]) { try { g(f.type, f.data || {}); } catch (err) { console.error(err); } } });
  return () => liveFns.delete(fn);
}

export const imageUrl = (id) => net.withToken(`/api/image/file?id=${encodeURIComponent(id)}`);
export const authHeaders = (extra = {}) => ({ ...extra, ...(net.token ? { authorization: `Bearer ${net.token}` } : {}) });

/** Loads the world state and the people. */
export async function loadState() {
  const st = await run('chirp.state', {}, { quiet: true });
  if (!st) return null;
  S.st = st;
  S.people.clear();
  for (const c of st.cast) S.people.set(c.id, c);
  S.people.set(ME, { ...st.me, id: ME, human: true });
  S.presence = st.presence || {};
  S.unread = st.unread || 0;
  S.following = st.following || [];
  return st;
}

export const person = (id) => S.people.get(id) || { id, name: id == null ? '' : String(id), handle: id == null ? '' : String(id) };
export const isAi = (id) => id !== ME;

/** The simulation time now, from the clock anchors. */
export function simNow() {
  const c = S.st?.clock;
  if (!c) return Date.now();
  return c.anchorSim + (Date.now() - c.anchorReal) * (c.speed || 0);
}
/** "5 min", "2 h", a date: how long ago on the simulation clock. */
export const ago = (at) => fmtAgo(Date.now() - Math.max(0, simNow() - at));
export const num = (n) => fmtNumber(n || 0, { notation: n >= 10000 ? 'compact' : 'standard' });

/** An avatar: the portrait when there is one, else the hexagon with initials; a presence dot when online. */
export function avatar(id, size = 'md', { dot = true, click = true } = {}) {
  const p = person(id);
  const el = h(click ? 'button' : 'span', { class: `chp-av chp-av-${size}`, ...(click ? { type: 'button', ta: 'chirp.openProfile', on: { click: (e) => { e.stopPropagation(); nav.go('profile', { id }); } } } : {}) });
  el.dataset.person = id;
  if (p.avatarImageId) el.append(h('img', { src: imageUrl(p.avatarImageId), alt: '', loading: 'lazy' }));
  else el.innerHTML = hexAvatar(p.look?.seed ?? hashStr(id), p.name, { human: id === ME });
  if (dot && id !== ME) el.append(h('span', { class: 'chp-dot', hidden: !S.presence[id]?.online }));
  return el;
}

/** Name, AI mark and handle. */
export function nameRow(id, { title = true } = {}) {
  const p = person(id);
  // the user's default name ("You" in the world) is written in the app language
  const own = id === ME && (!p.name || p.name === 'You');
  return h('span', { class: 'chp-name' },
    h('button', { type: 'button', class: 'chp-name-n', ...(own ? { tx: 'chirp.social.you' } : { text: p.name }), on: { click: (e) => { e.stopPropagation(); nav.go('profile', { id }); } } }),
    id === ME ? h('span', { class: 'chp-human', tx: 'chirp.human' }) : h('span', { class: 'chp-ai', tx: 'chirp.ai', title: t('chirp.aiTip') }),
    h('span', { class: 'chp-handle', text: p.handle ? `@${p.handle}` : '' }),
    title && p.title ? h('span', { class: 'chp-badge', text: p.title }) : null);
}

/** Text with #tags and @mentions as links (built as nodes, never as HTML). */
export function rich(text) {
  const out = h('span', { class: 'chp-rich', 'data-user-content': '' }); // what a person or a character wrote
  const re = /(^|[\s(])([#@][\p{L}\p{N}_]{2,40})/gu;
  let last = 0;
  const s = String(text || '');
  for (const m of s.matchAll(re)) {
    const start = m.index + m[1].length;
    if (start > last) out.append(document.createTextNode(s.slice(last, start)));
    const word = m[2];
    const tag = word[0] === '#';
    out.append(h('button', { type: 'button', class: tag ? 'chp-tag' : 'chp-mention', text: word, on: { click: (e) => {
      e.stopPropagation();
      if (tag) nav.go('explore', { tag: word.slice(1).toLowerCase() });
      else { const who = [...S.people.values()].find((x) => x.handle === word.slice(1).toLowerCase()); if (who) nav.go('profile', { id: who.id }); }
    } } }));
    last = start + word.length;
  }
  if (last < s.length) out.append(document.createTextNode(s.slice(last)));
  return out;
}

export function hashStr(s) { let x = 2166136261; for (const ch of String(s)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); } return x >>> 0; }

/** An empty state line. */
export const empty = (key, args) => h('div', { class: 'chp-empty' }, h('span', { class: 'chp-empty-mark', html: '' }), h('p', { tx: key, txArgs: args }));

/** A small icon button. */
export const ib = (glyph, key, onClick, extra = {}) => h('button', { type: 'button', class: 'chp-ib', ta: key, title: t(key), on: { click: onClick }, ...extra }, icon(glyph));

/** Plays text with a character's local voice; resolves when done. */
let audioNow = null;
export async function speak(text, v = {}) {
  stopSpeaking();
  try {
    const r = await fetch('/api/voice/tts', { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ text: String(text).slice(0, 1200), lang: v.lang || 'en', voice: v.voice || undefined, rate: v.rate || 1 }) });
    if (!r.ok) { const b = await r.json().catch(() => ({})); throw Object.assign(new Error(b.error?.message || `tts ${r.status}`), { code: b.error?.code }); }
    const url = URL.createObjectURL(await r.blob());
    const a = new Audio(url);
    audioNow = a;
    await new Promise((res) => { a.onended = res; a.onerror = res; a.play().catch(res); });
    URL.revokeObjectURL(url);
  } catch (err) {
    if (err?.code === 'needs_download') notify({ title: t('chirp.voice.missing'), body: t('chirp.voice.missingHint'), tone: 'warn', timeout: 6000 });
    throw err;
  } finally { if (audioNow?.src) audioNow = null; }
}
export function stopSpeaking() { try { audioNow?.pause(); } catch { /* fine */ } audioNow = null; }
