// Sketch to app: take a photo of a screen drawn by hand (or pick the picture), the local vision model lists its
// parts, the person fixes the list if needed, and a working app is written into the project folder. It opens in
// the preview at once; the developer crew then finishes it on the live build canvas.
import { h, icon, clear } from '../js/dom.js';
import { t } from '../js/i18n.js';
import * as net from '../js/net.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { previewSource } from '../editor/preview-source.js';
import { fileToDataUrl, frameOf, errorView, needsCard, tryCall, lang } from './common.js';

const ID = 'wow-sketch';
const KINDS = ['heading', 'text', 'button', 'input', 'list', 'image', 'nav', 'checkbox', 'card'];

function build(host, ctx) {
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const S = { image: null, spec: null, built: null };
  let stream = null;
  const stopCam = () => { stream?.getTracks().forEach((tr) => tr.stop()); stream = null; };
  ctx.onDispose?.(stopCam);

  async function paint() {
    clear(root);
    root.append(h('p', { class: 'wow-lead', tx: 'wow.sketch.intro' }));
    const st = await call('vision.status', {}, { quiet: true });
    if (!st?.ready) root.append(needsCard('vision', { onDone: () => {} }));
    if (S.built) return done();
    if (S.spec) return parts();
    pick();
  }

  function pick() {
    const out = h('div', { 'aria-live': 'polite' });
    const video = h('video', { autoplay: true, muted: true, playsInline: true, hidden: true, 'aria-hidden': 'true' });
    const fileIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, on: { change: async () => { if (fileIn.files[0]) read(await fileToDataUrl(fileIn.files[0], 1400), out); } } });
    const shot = h('button', { type: 'button', class: 'btn btn-sm btn-primary', hidden: true, on: { click: () => { const img = frameOf(video, 1400); stopCam(); read(img, out); } } }, icon('camera'), h('span', { tx: 'wow.sketch.shoot' }));
    const cam = h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1600 } }, audio: false });
        video.srcObject = stream;
        video.hidden = false;
        shot.hidden = false;
      } catch { out.replaceChildren(h('p', { class: 'wp-err', role: 'alert', tx: 'wow.camera.noCamera' })); }
    } } }, icon('camera'), h('span', { tx: 'wow.camera.start' }));
    root.append(h('div', { class: 'wp-card' },
      h('div', { class: 'wp-row' }, cam, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => fileIn.click() } }, icon('image'), h('span', { tx: 'wow.sketch.photo' })), fileIn),
      h('div', { class: 'wow-stage' }, video), shot, out));
  }

  async function read(image, out) {
    S.image = image;
    out.replaceChildren(h('img', { class: 'wow-thumb', src: image, alt: '' }), h('p', { class: 'wp-muted', role: 'status', tx: 'wow.sketch.reading' }));
    const r = await tryCall('wow.sketch.read', { image }, 300000);
    if (!r.ok) {
      out.replaceChildren(r.err?.code === 'unreadable' ? h('p', { class: 'wp-err', role: 'alert', tx: 'wow.sketch.unreadable' }) : errorView(r.err));
      return;
    }
    S.spec = r.data.spec;
    paint();
  }

  function parts() {
    const sp = S.spec;
    const title = h('input', { class: 'wp-in wp-grow', value: sp.title || '', ta: 'wow.sketch.appName', on: { input: (e) => { sp.title = e.target.value; } } });
    const list = h('ol', { class: 'wp-list' }, sp.parts.map((p, i) => h('li', { class: 'wp-item' },
      h('select', { class: 'wp-sel', ta: 'wow.sketch.kind', on: { change: (e) => { p.kind = e.target.value; } } }, KINDS.map((k) => h('option', { value: k, selected: k === p.kind, text: t(`wow.sketch.k.${k}`) }))),
      h('input', { class: 'wp-in wp-grow', value: p.text || '', ta: 'wow.sketch.words', on: { input: (e) => { p.text = e.target.value; } } }),
      ['list', 'nav'].includes(p.kind) ? h('input', { class: 'wp-in', value: (p.items || []).join(', '), tp: 'wow.sketch.itemsPh', ta: 'wow.sketch.itemsPh', on: { input: (e) => { p.items = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); } } }) : null,
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'wow.remove', on: { click: () => { sp.parts.splice(i, 1); paint(); } } }, icon('trash')))));
    const err = h('div', { 'aria-live': 'polite' });
    const crew = h('input', { type: 'checkbox', checked: true });
    const go = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      go.disabled = true;
      err.replaceChildren(h('p', { class: 'wp-muted', role: 'status', tx: 'wow.sketch.building' }));
      const labels = { add: t('wow.sketch.l.add'), empty: t('wow.sketch.l.empty'), remove: t('wow.sketch.l.remove'), done: t('wow.sketch.l.done') };
      const r = await tryCall('wow.sketch.build', { spec: sp, lang: lang(), labels, crew: crew.checked }, 60000);
      go.disabled = false;
      if (!r.ok) { err.replaceChildren(errorView(r.err)); return; }
      if (r.data.refused) { err.replaceChildren(h('p', { class: 'wp-err', tx: r.data.key || 'wow.refused' })); return; }
      S.built = r.data;
      paint();
    } } }, icon('wand'), h('span', { tx: 'wow.sketch.build' }));
    root.append(h('div', { class: 'wp-row' }, S.image ? h('img', { class: 'wow-thumb', src: S.image, alt: '' }) : null, h('p', { class: 'wp-muted wp-grow', tx: 'wow.sketch.check' })),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.sketch.appName' }), title),
      list,
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { sp.parts.push({ kind: 'button', text: '', items: [] }); paint(); } } }, icon('plus'), h('span', { tx: 'wow.sketch.addPart' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { S.spec = null; S.image = null; paint(); } } }, icon('undo'), h('span', { tx: 'wow.sketch.again' }))),
      h('label', { class: 'wp-row wp-muted' }, crew, h('span', { tx: 'wow.sketch.crew' })),
      h('div', { class: 'wp-row' }, go), err);
  }

  async function done() {
    const b = S.built;
    const info = await call('preview.info', {}, { quiet: true, timeout: 8000 });
    const p = previewSource({ path: b.entry, root: info?.root || '', origin: info?.origin || null, pageHost: location.hostname, nonce: Date.now() });
    const frame = h('iframe', { class: 'wow-preview', src: p.src.startsWith('/') ? net.withToken(p.src) : p.src, sandbox: p.sandbox, title: b.title });
    root.append(
      h('div', { class: 'wp-card' }, h('h3', { text: b.title }), h('p', { class: 'wp-muted', text: t('wow.sketch.saved', { folder: b.folder }) }),
        h('p', { tx: b.jobId ? 'wow.sketch.crewOn' : 'wow.sketch.crewOff' }),
        h('div', { class: 'wp-row' },
          b.jobId ? h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => import('../canvas/canvas.js').then((m) => m.openCanvas()).catch(() => {}) } }, icon('canvas'), h('span', { tx: 'wow.sketch.canvas' })) : null,
          h('a', { class: 'btn btn-sm', href: p.shown || p.src, target: '_blank', rel: 'noopener' }, icon('preview'), h('span', { tx: 'wow.sketch.newTab' })),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { S.built = null; S.spec = null; S.image = null; paint(); } } }, icon('plus'), h('span', { tx: 'wow.sketch.another' })))),
      frame);
  }
  paint();
}

definePanel({ id: ID, titleKey: 'wow.sketch.title', icon: 'design', size: [820, 720], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
