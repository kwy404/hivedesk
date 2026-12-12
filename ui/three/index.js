// 3D models ("Modelos 3D"): describe an object or give one picture, get a 3D model to turn around in the viewer and
// save as GLB, OBJ or STL. Made on this computer (src/three/plugin.js). Reached from the chat tools and Ctrl K in
// Chat mode, and as a window on the Dev desk.
import { h, clear, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { createViewer, parseGlb } from './viewer.js';

const S = { models: [], current: null, busy: false, prompt: '', drawFirst: false, pending: new Map(), status: null };
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };
const fileUrl = (id, format, download = false) => net.withToken(`/api/three/file?id=${encodeURIComponent(id)}&format=${format}${download ? '&download=1' : ''}`);

async function refresh() {
  const r = await call('three.list', {}, { quiet: true });
  S.models = r?.models || [];
  if (!S.current && S.models[0]) S.current = S.models[0];
  changed();
}

/** Any picture the browser can open, as a PNG data URL of at most 512 px. */
async function toPng(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const s = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Makes a model. Resolves with the model record (also when the picture engine draws first), or null.
 * @param {{ prompt?: string, image?: string, from?: 'auto'|'shape'|'picture' }} d
 */
export async function make(d) {
  S.busy = true;
  changed();
  let r = await call('three.make', d, { timeout: 60000 });
  if (r?.pending) {
    r = await new Promise((resolve) => S.pending.set(r.jobId, resolve));
  } else if (!(r?.model || r?.refused || r?.needsInstall)) r = null;
  S.busy = false;
  if (r?.refused) { notify({ title: t(r.key), tone: 'bad' }); changed(); return null; }
  if (r?.needsInstall) { notify({ title: t('three.needsPicture'), tone: 'info', timeout: 8000 }); changed(); return null; }
  if (r?.model) {
    S.current = r.model;
    await refresh();
    if (r.model.method === 'shape' && r.model.matched === false) notify({ title: t('three.unknown'), body: t('three.unknownBody'), tone: 'info', timeout: 9000 });
  }
  changed();
  return r?.model || null;
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  net.on('live', (f) => {
    const d = f.data || {};
    if (f.type === 'three.done' || f.type === 'three.error') {
      const fn = S.pending.get(d.jobId);
      S.pending.delete(d.jobId);
      if (f.type === 'three.error') notify({ title: t('three.failed'), body: String(d.message || d.code || ''), tone: 'bad' });
      fn?.(f.type === 'three.done' ? { model: d.model } : null);
    }
  });
}

function build(host, ctx) {
  const body = h('div', { class: 'wp wp-three' });
  const canvas = h('canvas', { class: 'th-view', tabindex: 0, role: 'img', 'aria-label': t('three.viewer') });
  const viewer = createViewer(canvas);
  let shownId = null;
  const showCurrent = async () => {
    const m = S.current;
    if (!m || !viewer.ok || shownId === m.id) return;
    shownId = m.id;
    try {
      const r = await fetch(fileUrl(m.id, 'glb'));
      const mesh = parseGlb(await r.arrayBuffer());
      if (mesh && shownId === m.id) viewer.show(mesh);
    } catch (err) { console.error(err); }
  };
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, on: { change: async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) make({ image: await toPng(f), prompt: f.name.replace(/\.[^.]+$/, '') }); } } });
  function paint() {
    const m = S.current;
    const prompt = h('input', { class: 'wp-in th-prompt', tp: 'three.promptPh', 'aria-label': t('three.promptLabel'), value: S.prompt,
      on: { input: (e) => { S.prompt = e.target.value; }, keydown: (e) => { if (e.key === 'Enter' && S.prompt.trim()) make({ prompt: S.prompt, from: S.drawFirst ? 'picture' : 'auto' }); } } });
    const go = h('button', { type: 'button', class: 'btn btn-primary', disabled: S.busy, on: { click: () => S.prompt.trim() && make({ prompt: S.prompt, from: S.drawFirst ? 'picture' : 'auto' }) } }, icon('cube'), h('span', { tx: S.busy ? 'three.making' : 'three.make' }));
    const draw = h('label', { class: 'th-check' }, h('input', { type: 'checkbox', checked: S.drawFirst, disabled: !S.status?.picture?.ready, on: { change: (e) => { S.drawFirst = e.target.checked; } } }), h('span', { tx: S.status?.picture?.ready ? 'three.drawFirst' : 'three.drawFirstOff' }));
    const info = m ? h('p', { class: 'wp-muted small th-info', text: t(m.method === 'picture' ? 'three.infoPicture' : 'three.infoShape', { triangles: m.triangles, name: m.name || '' }) }) : null;
    const exportRow = m ? h('div', { class: 'wp-row th-export' },
      ...['glb', 'obj', 'stl'].map((f) => h('a', { class: 'btn btn-sm', href: fileUrl(m.id, f, true), download: `${(m.name || 'model').replace(/[\\/:*?"<>|]+/g, '').trim() || 'model'}.${f}` }, icon('download'), h('span', { text: t('three.save', { format: f.toUpperCase() }) })))) : null;
    const list = S.models.slice(0, 30).map((x) => h('div', { class: `th-item${x.id === m?.id ? ' on' : ''}` },
      h('button', { type: 'button', class: 'th-open grow', on: { click: () => { S.current = x; changed(); } } }, h('b', { text: x.name || t('three.untitled') }), h('span', { class: 'wp-muted', text: ` ${t(x.method === 'picture' ? 'three.byPicture' : 'three.byShape')}` })),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', ta: 'three.remove', on: { click: async () => { if (await call('three.remove', { id: x.id })) { if (S.current?.id === x.id) { S.current = null; shownId = null; } refresh(); } } } }, icon('trash'))));
    clear(body).append(...[
      h('p', { class: 'wp-muted', tx: 'three.intro' }),
      h('div', { class: 'wp-row th-make' }, prompt, go),
      h('div', { class: 'wp-row th-row2' },
        h('button', { type: 'button', class: 'btn btn-sm', disabled: S.busy, on: { click: () => file.click() } }, icon('image'), h('span', { tx: 'three.fromPicture' })), draw),
      S.busy ? h('p', { class: 'th-busy', role: 'status', tx: S.drawFirst ? 'three.busyPicture' : 'three.busy' }) : null,
      h('div', { class: 'th-stage' }, canvas, viewer.ok ? null : h('p', { class: 'th-nogl', tx: 'three.noWebgl' }), m ? null : h('p', { class: 'th-empty wp-muted', tx: 'three.empty' })),
      m ? h('div', { class: 'wp-row th-under' }, h('span', { class: 'wp-muted small', tx: 'three.howTurn' }), h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'three.resetView', on: { click: () => viewer.reset() } })) : null,
      info, exportRow,
      h('p', { class: 'wp-muted small', tx: 'three.honest' }),
      S.models.length ? h('h3', { class: 'th-h', tx: 'three.past' }) : null,
      ...list, file].filter(Boolean));
    showCurrent();
  }
  paint();
  host.append(body);
  const fn = () => paint();
  listeners.add(fn);
  const offL = onLocale(() => paint());
  call('three.status', {}, { quiet: true }).then((st) => { S.status = st; paint(); });
  refresh();
  ctx?.onDispose?.(() => { listeners.delete(fn); offL(); viewer.destroy(); });
}

definePanel({ id: 'three', titleKey: 'three.title', icon: 'cube', size: [720, 720], min: [320, 420], css: '/three/three.css', build });

/** Opens 3D models. */
export function open() {
  wire();
  return openPanel('three');
}

/** From the chat: makes the model from the words, puts the files in the chat and shows it in the viewer. */
async function fromChat({ prompt, text, chat } = {}) {
  const words = String(prompt || text || '').trim();
  open();
  if (!words) return;
  S.prompt = words;
  chat?.toast?.(t('three.chat.making'));
  const m = await make({ prompt: words });
  if (!m) return;
  const name = (m.name || 'model').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 40) || 'model';
  await chat?.addAssistant?.({ content: t(m.method === 'shape' && m.matched === false ? 'three.chat.unknown' : 'three.chat.done', { triangles: m.triangles }),
    files: [{ name: `${name}.glb`, mime: 'model/gltf-binary', url: fileUrl(m.id, 'glb') }, { name: `${name}.obj`, mime: 'model/obj', url: fileUrl(m.id, 'obj') }] });
}

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  wire();
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('three.group'), label: t('three.title'), icon: 'cube', chat: true, run: () => open() },
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ model3d: (o) => (o?.prompt ? fromChat(o) : open()) });
  globalThis.hivedeskThree = { open, make, fromChat, state: () => S };
}
