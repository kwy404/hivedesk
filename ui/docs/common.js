// Small parts shared by the three editors: toolbar buttons, menus of choices, colors, file reading and the
// download of an exported file.
import { h, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';
import * as net from '../js/net.js';
import { place } from '../js/position.js';

/** A toolbar button with an icon and a translated label (tooltip and screen readers). */
export function tb(glyph, key, run, o = {}) {
  const b = h('button', { type: 'button', class: `dc-tb${o.cls ? ` ${o.cls}` : ''}`, ta: key, title: t(key), 'aria-pressed': o.toggle ? 'false' : null, on: { mousedown: (e) => { if (o.keepFocus !== false) e.preventDefault(); }, click: (e) => run(e) } }, icon(glyph));
  if (o.text) b.append(h('span', { class: 'dc-tb-t', tx: o.text }));
  return b;
}

/** A labelled select; options are [value, label] (labels already translated). */
export function choice(key, options, value, onChange, cls = '') {
  const s = h('select', { class: `dc-sel ${cls}`.trim(), ta: key, title: t(key), on: { change: () => onChange(s.value) } },
    options.map(([v, label]) => h('option', { value: v, text: label, selected: String(v) === String(value) })));
  return s;
}

/** A color well (input type color) with a label. */
export function colorWell(key, value, onChange) {
  const i = h('input', { type: 'color', class: 'dc-color', ta: key, title: t(key), value: value || '#000000', on: { input: () => onChange(i.value), mousedown: (e) => e.stopPropagation() } });
  return i;
}

/** A separator in a toolbar. */
export const sep = () => h('span', { class: 'dc-sep', 'aria-hidden': 'true' });

/** The bytes of a File as base64. */
export async function fileBase64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A File as a data URL (pictures). */
export function fileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Asks for a file (accept like ".docx,.xlsx"); resolves the File or null. */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, style: 'display:none', on: { change: () => { resolve(i.files?.[0] || null); i.remove(); } } });
    document.body.append(i);
    i.click();
  });
}

/** Starts the download of a file the engine keeps (an /api/files/file?id= link). */
export function download(f) {
  const a = h('a', { href: net.withToken(`${f.url}&download=1`), download: f.name || '' });
  document.body.append(a);
  a.click();
  a.remove();
}

/** A small popup menu under an anchor; items are { label, glyph?, run } (labels translated). */
export function popMenu(anchor, items) {
  document.querySelector('.dc-menu')?.remove();
  const box = h('div', { class: 'dc-menu', role: 'menu' });
  const close = () => { box.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  const away = (e) => { if (!box.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  for (const it of items) {
    box.append(h('button', { type: 'button', role: 'menuitem', class: 'dc-mi', on: { mousedown: (e) => e.preventDefault(), click: () => { close(); it.run(); } } }, it.glyph ? icon(it.glyph) : null, h('span', { text: it.label })));
  }
  // On the page, placed by the shared helper: it flips above the button near the bottom edge, shifts inside
  // the screen and scrolls inside when taller than the room left (it used to overflow a small window).
  document.body.append(box);
  place(box, anchor, { placement: 'bottom-start', offset: 4 });
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); });
  box.querySelector('button')?.focus();
  return close;
}

/** Clamps a number. */
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
