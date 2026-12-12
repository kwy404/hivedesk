// Shared pieces of the in-world apps of Chirp (Prive, the .hive web, Rumo and Panela): the engine link, F$ money,
// the app frame with its own brand mark and tabs, skeleton placeholders while loading, picture placeholders and
// small building blocks. Everything shown here is a game with fictional money and fictional brands.
import { h, icon, clear } from '../../js/dom.js';
import * as net from '../../js/net.js';
import { t, fmtNumber } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';

let link = {
  command: (type, data) => net.command(type, data, { timeout: 60000 }),
  on: (fn) => net.on('live', (f) => { if (f && typeof f.type === 'string') fn(f.type, f.data || {}); }),
  imageUrl: (id) => net.withToken(`/api/image/file?id=${encodeURIComponent(id)}`)
};
/** Replaces the engine link (tests). */
export function setLink(next) { link = { ...link, ...next }; }
export const cmd = (type, data = {}) => link.command(type, data);
export const imageUrl = (id) => link.imageUrl(id);
export const onLive = (fn) => link.on(fn);

/** The text for an engine error: apps.err.<code> when known. */
export function errText(err) {
  const code = err?.code || String(err?.message || '').replace(/^apps\.err\./, '');
  const key = `apps.err.${code}`;
  const s = t(key);
  return s && s !== key ? s : t('apps.err.generic');
}
/** Runs a command; shows the failure and returns null. */
export async function run(type, data) {
  try { return await cmd(type, data); } catch (err) { toast(errText(err), 'warn'); return null; }
}
export function toast(body, tone = 'ok') { try { notify({ title: t('apps.title'), body, tone, timeout: 4000 }); } catch { /* none */ } }

/** F$ 1.234,56 in the person's number format (Favo's money key when it is there). */
export function money(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const s = fmtNumber(Math.abs(v), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const k = t('favo.money', { n: s });
  const body = (k && k !== 'favo.money' ? k : `F$ ${s}`).replace(/ /g, ' ');
  return v < 0 ? `-${body}` : body;
}

/** The brand marks: simple geometric line marks, one per app. */
const MARKS = {
  prive: 'M16 4l10 6v12l-10 6-10-6V10z M12 20v-8h5a3 3 0 010 6h-5',
  web: 'M16 4a12 12 0 100 24 12 12 0 000-24z M4 16h24 M16 4c4 4 4 20 0 24 M16 4c-4 4-4 20 0 24',
  rumo: 'M6 22l10-16 10 16 M10 16h12 M16 6v20',
  panela: 'M6 14h20v4a8 8 0 01-8 8h-4a8 8 0 01-8-8z M10 14V10 M16 14V8 M22 14v-4'
};
export const mark = (app, size = 26) => h('svg', { class: `ap-mark ap-mark-${app}`, attrs: { viewBox: '0 0 32 32', width: size, height: size, 'aria-hidden': 'true' } }, h('svg:path', { attrs: { d: MARKS[app] || MARKS.web } }));

/**
 * The frame of an app: brand bar (mark, name, simulation badge, balance) and tabs. Returns { body, setTab, setBalance, el }.
 * @param {string} app prive | web | rumo | panela
 * @param {Array<{ id: string, key: string, icon: string }>} tabs
 * @param {(id: string) => void} onTab
 */
export function frame(app, tabs, onTab) {
  const bal = h('span', { class: 'ap-bal', 'aria-live': 'polite' });
  const bar = h('nav', { class: 'ap-tabs', role: 'tablist' });
  const body = h('div', { class: 'ap-body' });
  const el = h('div', { class: `ap-app ap-${app}` },
    h('header', { class: 'ap-top' }, mark(app), h('b', { class: 'ap-brand', tx: `apps.${app}.brand` }), h('span', { class: 'ap-sim', tx: 'apps.sim' }), h('span', { class: 'grow' }), bal),
    bar, body);
  let cur = tabs[0]?.id;
  const paint = () => clear(bar).append(...tabs.map((x) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(x.id === cur), class: ['ap-tab', x.id === cur ? 'is-on' : ''], on: { click: () => setTab(x.id) } }, icon(x.icon), h('span', { tx: x.key }))));
  function setTab(id) { cur = id; paint(); onTab(id); }
  paint();
  return { el, body, setTab, get tab() { return cur; }, setBalance: (n) => { bal.textContent = Number.isFinite(n) ? money(n) : ''; } };
}

/** Skeleton placeholders while a view loads. */
export const skeleton = (rows = 3, kind = 'card') => h('div', { class: `ap-skel ap-skel-${kind}`, role: 'status', ta: 'apps.loading' }, Array.from({ length: rows }, () => h('div', { class: 'ap-skel-i' }, h('span', { class: 'ap-skel-b' }), h('span', { class: 'ap-skel-l' }), h('span', { class: 'ap-skel-l ap-skel-s' }))));

/** Loads into a host: skeleton first, then the nodes, or the error in words. */
export async function load(host, fn, rows = 3, kind = 'card') {
  clear(host).append(skeleton(rows, kind));
  try { const nodes = await fn(); clear(host).append(...[].concat(nodes).filter(Boolean)); } catch (err) {
    if (!err?.code) console.error('[chirp.apps]', err);
    clear(host).append(h('p', { class: 'ap-empty', text: errText(err) }));
  }
}

/** A picture: the image when it is ready, a calm patterned placeholder otherwise. */
export function pic(imageId, seed = 0, { locked = false, cls = '' } = {}) {
  const hue = (Number(seed) * 47) % 360;
  const box = h('div', { class: ['ap-pic', locked ? 'is-locked' : '', cls], style: { '--ap-h': String(hue) } });
  if (imageId && !locked) box.append(h('img', { src: imageUrl(imageId), alt: '', loading: 'lazy' }));
  else box.append(h('span', { class: 'ap-pic-ph', 'aria-hidden': 'true' }, icon(locked ? 'lock' : 'image')));
  return box;
}

export const btn = (key, onClick, { kind = 'quiet', ic = null, disabled = false, args } = {}) => h('button', { type: 'button', class: ['btn', 'btn-sm', kind === 'primary' ? 'btn-primary ap-primary' : kind === 'danger' ? 'btn-danger' : 'btn-quiet'], disabled, on: { click: onClick } }, ic ? icon(ic) : null, h('span', { tx: key, txArgs: args }));
export const empty = (key, args) => h('p', { class: 'ap-empty', tx: key, txArgs: args });
export const note = (key, args) => h('p', { class: 'ap-note', tx: key, txArgs: args });
export const pill = (key, cls = '', args) => h('span', { class: ['ap-pill', cls], tx: key, txArgs: args });
export const sec = (titleKey, ...children) => h('section', { class: 'ap-sec' }, titleKey ? h('h3', { class: 'ap-h', tx: titleKey }) : null, ...children);
export function field(labelKey, input) { return h('label', { class: 'ap-field' }, h('span', { class: 'ap-field-l', tx: labelKey }), input); }
export const input = (value = '', o = {}) => h('input', { class: 'input', type: o.type || 'text', value, maxLength: o.max || 200, ...(o.tp ? { tp: o.tp } : {}), ...(o.type === 'number' ? { min: o.min ?? 0, step: o.step ?? '0.01', inputMode: 'decimal' } : {}) });
export function select(options, value) { return h('select', { class: 'input' }, options.map((o) => h('option', { value: o.value, selected: o.value === value, ...(o.key ? { tx: o.key, txArgs: o.args } : { text: o.text }) }))); }
export const stars = (n) => h('span', { class: 'ap-stars', ta: 'apps.stars', txArgs: { n: fmtNumber(Number(n) || 0, { maximumFractionDigits: 1 }) } }, icon('star'), h('span', { text: fmtNumber(Number(n) || 0, { maximumFractionDigits: 1 }) }));

/** A modal sheet inside the app; build(body, close) fills it. */
export function sheet(titleKey, build, args) {
  const back = h('div', { class: 'ap-sheet-back', on: { click: (e) => { if (e.target === back) close(); } } });
  const body = h('div', { class: 'ap-sheet-body' });
  const box = h('div', { class: 'ap-sheet', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'ap-sheet-top' }, h('h3', { tx: titleKey, txArgs: args }), h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.close', on: { click: () => close() } }, icon('x'))), body);
  back.append(box);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() { document.removeEventListener('keydown', onKey); back.remove(); }
  document.addEventListener('keydown', onKey);
  (document.querySelector('.ap-app') || document.body).append(back);
  build(body, close);
  box.querySelector('input,select,textarea,button')?.focus?.();
  return { close };
}

/** A row with a lead, a title, a sub line and a value or actions. */
export function row({ lead = null, title, sub = null, value = null, on = null, extra = null }) {
  return h(on ? 'button' : 'div', { class: ['ap-row', on ? 'ap-row-btn' : ''], type: on ? 'button' : undefined, on: on ? { click: on } : undefined },
    lead ? h('span', { class: 'ap-row-lead' }, lead) : null,
    h('span', { class: 'ap-row-main' }, title instanceof Node ? title : h('span', { class: 'ap-row-t', text: title }), sub ? (sub instanceof Node ? sub : h('span', { class: 'ap-row-s', text: sub })) : null),
    value != null ? h('span', { class: 'ap-row-v' }, value instanceof Node ? value : String(value)) : null, extra);
}

/** Initials avatar (or the character portrait). */
export function face(p, size = 36) {
  const name = p?.name || '?';
  const initials = String(name).split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  return h('span', { class: 'ap-face', style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' }, p?.avatarImageId ? h('img', { src: imageUrl(p.avatarImageId), alt: '', loading: 'lazy' }) : initials);
}
