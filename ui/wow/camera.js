// Camera that explains the world: point the webcam (or the phone's camera in the app) at homework, a plant, a sign,
// a label or an engine and press Explain; the local vision model answers with a short explanation, steps and
// labels drawn over the live picture where the parts are. No camera: open a picture, it goes the same way.
import { h, icon, clear } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { fileToDataUrl, frameOf, errorView, needsCard, tryCall, lang } from './common.js';

const ID = 'wow-camera';

/** Where a point of the picture (0..1000) is on an element showing it with object-fit: contain. */
export function placeOn(el, w, hh, x, y) {
  const bw = el.clientWidth || 1;
  const bh = el.clientHeight || 1;
  const k = Math.min(bw / (w || bw), bh / (hh || bh));
  const cw = (w || bw) * k;
  const ch = (hh || bh) * k;
  return { left: (bw - cw) / 2 + (x / 1000) * cw, top: (bh - ch) / 2 + (y / 1000) * ch };
}

function build(host, ctx) {
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  let stream = null;
  let auto = null;
  const stop = () => { clearInterval(auto); auto = null; stream?.getTracks().forEach((tr) => tr.stop()); stream = null; };
  ctx.onDispose?.(stop);

  (async () => {
    const st = await call('vision.status', {}, { quiet: true });
    const stage = h('div', { class: 'wow-stage' });
    const video = h('video', { autoplay: true, muted: true, playsInline: true, 'aria-hidden': 'true' });
    const still = h('img', { alt: '', hidden: true });
    stage.append(video, still);
    const labels = h('div', { style: 'position:absolute;inset:0;pointer-events:none' });
    stage.append(labels);
    const q = h('input', { class: 'wp-in wp-grow', tp: 'wow.camera.askPh', ta: 'wow.camera.ask' });
    const out = h('div', { class: 'wp-list', 'aria-live': 'polite' });
    const status = h('span', { class: 'wp-muted', role: 'status' });
    const fileIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, on: { change: async () => {
      const f = fileIn.files[0];
      if (!f) return;
      stop();
      still.src = await fileToDataUrl(f);
      still.hidden = false;
      video.hidden = true;
      explain(still.src, { w: still.naturalWidth, h: still.naturalHeight });
    } } });
    let busy = false;
    async function explain(image, size) {
      if (busy) return;
      busy = true;
      status.textContent = t('wow.camera.looking');
      const r = await tryCall('wow.camera.explain', { image, question: q.value.trim(), lang: lang() }, 300000);
      busy = false;
      status.textContent = '';
      clear(labels);
      if (!r.ok) { out.replaceChildren(errorView(r.err)); return; }
      const e = r.data;
      if (e.refused) { out.replaceChildren(h('p', { class: 'wp-err', tx: e.key || 'wow.refused' })); return; }
      const shown = video.hidden ? still : video;
      for (const l of e.labels || []) {
        const p = placeOn(shown, size.w, size.h, l.x, l.y);
        labels.append(h('span', { class: 'wow-label', style: `left:${p.left}px;top:${p.top}px`, text: l.text }));
      }
      out.replaceChildren(h('div', { class: 'wp-card' }, e.title ? h('h3', { text: e.title }) : null, h('p', { text: e.summary }),
        e.steps?.length ? h('ol', { class: 'wow-steps' }, e.steps.map((s) => h('li', { text: s }))) : null,
        h('p', { class: 'wp-muted', text: t('wow.camera.by', { s: Math.max(1, Math.round((e.ms || 0) / 1000)) }) })));
    }
    const grab = () => { if (!video.hidden && video.videoWidth) explain(frameOf(video), { w: video.videoWidth, h: video.videoHeight }); };
    const camBtn = h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => {
      try {
        stop();
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
        video.srcObject = stream;
        video.hidden = false;
        still.hidden = true;
      } catch { out.replaceChildren(h('p', { class: 'wp-err', role: 'alert', tx: 'wow.camera.noCamera' })); }
    } } }, icon('camera'), h('span', { tx: 'wow.camera.start' }));
    const autoBox = h('input', { type: 'checkbox', on: { change: () => { clearInterval(auto); auto = autoBox.checked ? setInterval(grab, 8000) : null; } } });
    clear(root);
    root.append(h('p', { class: 'wow-lead', tx: 'wow.camera.intro' }));
    if (!st?.ready) root.append(needsCard('vision', { onDone: () => {} }), h('p', { class: 'wp-muted', text: t('wow.camera.size', { size: st?.download?.size || '' }) }));
    root.append(
      h('div', { class: 'wp-row' }, camBtn, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => fileIn.click() } }, icon('image'), h('span', { tx: 'wow.camera.picture' })), fileIn),
      stage,
      h('form', { class: 'wp-row', on: { submit: (e) => { e.preventDefault(); if (!video.hidden) grab(); else if (still.src) explain(still.src, { w: still.naturalWidth, h: still.naturalHeight }); } } }, q,
        h('button', { type: 'submit', class: 'btn btn-sm btn-primary' }, icon('eye'), h('span', { tx: 'wow.camera.explain' }))),
      h('label', { class: 'wp-row wp-muted' }, autoBox, h('span', { tx: 'wow.camera.auto' })), status, out);
  })();
}

definePanel({ id: ID, titleKey: 'wow.camera.title', icon: 'camera', size: [720, 680], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
