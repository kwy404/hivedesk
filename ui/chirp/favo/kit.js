// Shared pieces of the Favo app (the simulated bank, brokerage, marketplace, companies and work of the Chirp
// world): the engine link, money in fictional F$, small building blocks and sheets. Everything shown here is a
// game with fictional money.
import { h, icon, clear } from '../../js/dom.js';
import * as net from '../../js/net.js';
import { t, fmtNumber, fmtDate } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';
import { skeleton } from '../skeleton.js';

let link = {
  command: (type, data) => net.command(type, data, { timeout: 60000 }),
  on: (fn) => net.on('live', (f) => { if (f && typeof f.type === 'string') fn(f.type, f.data || {}); }),
  imageUrl: (id) => net.withToken(`/api/image/file?id=${encodeURIComponent(id)}`),
  fileUrl: (url) => net.withToken(url)
};
/** Replaces the engine link (tests). */
export function setLink(next) { link = { ...link, ...next }; }
export const linkOf = () => link;

export const cmd = (type, data = {}) => link.command(type, data);
/** Live frames of the economy (chirp.money, chirp.notify with kind favo). */
export const onMoney = (fn) => link.on((type, data) => { if (type === 'chirp.money' || (type === 'chirp.notify' && data?.kind === 'favo')) fn(type, data); });

/** The error text for an engine error: favo.err.<code> when known. */
export function errText(err) {
  const code = err?.code || String(err?.message || '').replace(/^favo\.err\./, '');
  const key = `favo.err.${code}`;
  const s = t(key);
  return s && s !== key ? s : t('favo.err.generic');
}
export function oops(err) {
  try { notify({ title: t('favo.title'), body: errText(err), tone: 'warn', timeout: 5000 }); } catch { console.warn(err); }
}
/** Runs a command; shows the failure and returns null. */
export async function run(type, data) {
  try { return await cmd(type, data); } catch (err) { oops(err); return null; }
}
export function toast(key, params) {
  try { notify({ title: t('favo.title'), body: t(key, params), tone: 'ok', timeout: 3500 }); } catch { /* none */ }
}

/**
 * F$ 1.234,56 in the person's number format, the way a bank writes it: always two decimals (compact only from
 * 100 thousand when asked), the sign before the currency (-F$ 12,00, +F$ 5,00 with sign), and a no-break space
 * between F$ and the number so an amount never splits over two lines. Rounded to cents, so -0,001 is F$ 0,00.
 */
export function money(n, { sign = false, compact = false } = {}) {
  const raw = Number(n);
  const v = Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
  const s = fmtNumber(Math.abs(v), compact && Math.abs(v) >= 100000 ? { notation: 'compact', maximumFractionDigits: 1 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const body = t('favo.money', { n: s }).replace(/ /g, '\u00a0');
  return v < 0 ? `-${body}` : sign && v > 0 ? `+${body}` : body;
}
export const pct = (n, digits = 2) => `${(Number(n) || 0) > 0 ? '+' : ''}${fmtNumber(Number(n) || 0, { maximumFractionDigits: digits })}%`;
export const qty = (n) => fmtNumber(Number(n) || 0, { maximumFractionDigits: 6 });
export const day = (ts) => (ts ? fmtDate(ts, { day: '2-digit', month: 'short' }) : '');
export const date = (ts) => (ts ? fmtDate(ts, { dateStyle: 'medium' }) : '');
export const monthName = (m) => { const [y, mo] = String(m ?? '').split('-').map(Number); return y && mo ? fmtDate(Date.UTC(y, mo - 1, 15), { month: 'long', year: 'numeric' }) : String(m ?? ''); };
export const tone = (n) => ((Number(n) || 0) > 0 ? 'up' : (Number(n) || 0) < 0 ? 'down' : '');

/** "Title . Company" without the parts that are missing. */
export const joinDot = (...parts) => parts.filter((x) => x != null && x !== '').join(' . ');

/** People of the world (id -> { name, handle, avatarImageId }). */
export const people = new Map();
export const remember = (list) => { for (const p of list || []) if (p?.id) people.set(p.id, p); };
export const nameOf = (id) => (id === 'me' ? t('favo.you') : people.get(id)?.name || (id === 'agency' ? t('favo.market.agency') : id === 'fund' ? t('favo.company.fund') : id || ''));
export function avatar(id, size = 32) {
  const p = people.get(id);
  const img = p?.avatarImageId;
  const initials = String(nameOf(id)).split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  return h('span', { class: 'fv-av', style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' },
    img ? h('img', { src: link.imageUrl(img), alt: '', loading: 'lazy' }) : initials);
}

/* ---------- building blocks ---------- */
export const section = (titleKey, ...children) => h('section', { class: 'fv-sec' }, titleKey ? h('h3', { class: 'fv-h', tx: titleKey }) : null, ...children);
export const stat = (labelKey, value, { cls = '', sub = null, args } = {}) => h('div', { class: ['fv-stat', cls] }, h('span', { class: 'fv-stat-l', tx: labelKey, txArgs: args }), h('b', { class: 'fv-stat-v', text: value }), sub ? h('span', { class: 'fv-stat-s', text: sub }) : null);
export const btn = (key, onClick, { kind = 'quiet', ic = null, disabled = false, args } = {}) => h('button', { type: 'button', class: ['btn', 'btn-sm', kind === 'primary' ? 'btn-primary fv-primary' : kind === 'danger' ? 'btn-danger' : 'btn-quiet'], disabled, on: { click: onClick } }, ic ? icon(ic) : null, h('span', { tx: key, txArgs: args }));
export const empty = (key) => h('p', { class: 'fv-empty', tx: key });
export const note = (key, args) => h('p', { class: 'fv-note', tx: key, txArgs: args });
export const pill = (key, cls = '', args) => h('span', { class: ['fv-pill', cls], tx: key, txArgs: args });
/** The line every money screen carries. */
export const simLine = () => h('p', { class: 'fv-sim', role: 'note' }, icon('approval'), h('span', { tx: 'favo.sim' }));

/** A labeled input. */
export function field(labelKey, input, hintKey = null) {
  return h('label', { class: 'fv-field' }, h('span', { class: 'fv-field-l', tx: labelKey }), input, hintKey ? h('span', { class: 'fv-field-h', tx: hintKey }) : null);
}
export const numInput = (value = '', o = {}) => h('input', { class: 'input', type: 'number', inputMode: 'decimal', min: o.min ?? 0, step: o.step ?? '0.01', value, ...(o.id ? { id: o.id } : {}) });
export const textInput = (value = '', o = {}) => h('input', { class: 'input', type: 'text', value, maxLength: o.max || 120, ...(o.tp ? { tp: o.tp } : {}) });
export function select(options, value) {
  return h('select', { class: 'input' }, options.map((o) => h('option', { value: o.value, selected: o.value === value, tx: o.key, txArgs: o.args })));
}

/** A modal sheet; build(body, close) fills it. Returns { close }. */
export function sheet(titleKey, build, args) {
  const back = h('div', { class: 'fv-sheet-back', on: { click: (e) => { if (e.target === back) close(); } } });
  const body = h('div', { class: 'fv-sheet-body' });
  const box = h('div', { class: 'fv-sheet', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'fv-sheet-top' }, h('h3', { tx: titleKey, txArgs: args }), h('button', { type: 'button', class: 'btn btn-sm btn-quiet fv-x', ta: 'favo.close', on: { click: () => close() } }, icon('x'))),
    body);
  back.append(box);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() { document.removeEventListener('keydown', onKey); back.remove(); }
  document.addEventListener('keydown', onKey);
  (document.querySelector('.fv-app') || document.body).append(back);
  build(body, close);
  box.querySelector('input,select,textarea,button:not(.fv-x)')?.focus?.();
  return { close };
}

/** Rows of a list with a leading icon or avatar. */
export function row({ lead = null, title, sub = null, value = null, valueCls = '', on = null, extra = null }) {
  const el = h(on ? 'button' : 'div', { class: ['fv-row', on ? 'fv-row-btn' : ''], type: on ? 'button' : undefined, on: on ? { click: on } : undefined },
    lead ? h('span', { class: 'fv-row-lead' }, lead) : null,
    h('span', { class: 'fv-row-main' }, title instanceof Node ? title : h('span', { class: 'fv-row-t', text: title }), sub ? (sub instanceof Node ? sub : h('span', { class: 'fv-row-s', text: sub })) : null),
    value != null ? h('span', { class: ['fv-row-v', valueCls] }, value instanceof Node ? value : String(value)) : null,
    extra);
  return el;
}

/** Async view helper: shows a quiet loading line, then the content or the error. */
export async function load(host, fn, shape = 'list') {
  if (typeof fn === 'string') [fn, shape] = [shape, fn]; // load(host, 'bank', fn) reads better at the call
  // a placeholder shaped like the screen shows until the engine answers
  clear(host).append(skeleton(shape));
  try { const nodes = await fn(); clear(host).append(...[].concat(nodes).filter(Boolean)); } catch (err) {
    if (!err?.code) console.error('[favo]', err);
    clear(host).append(h('p', { class: 'fv-empty', text: errText(err) }));
  }
}

/** A tiny bar for a 0..1 share. */
export const bar = (v, cls = '') => h('span', { class: ['fv-bar', cls], role: 'presentation' }, h('span', { style: { width: `${Math.max(0, Math.min(1, v)) * 100}%` } }));
