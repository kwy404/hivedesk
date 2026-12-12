// The picture editor, Photoshop style, for generated or uploaded pictures. Canvas with zoom and pan, selection
// tools (brush, eraser, rectangle, lasso, magic select by color), generative fill inside the selection, remove
// object, change with words (the instruction editor when installed, else a close redraw with a strength
// slider), variations, upscale, face and detail fix on a marked area, expand canvas, crop, rotate, flip,
// undo and redo over layers of edits, reference pictures, export PNG or JPG. Every AI step runs on this
// computer through the picture engine (src/image), which checks each prompt against the content rules.
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ii } from './icons.js';
import { cmd, start, jobDone, imageUrl, errorText } from './api.js';
import {
  newMask, maskRect, maskStroke, maskPolygon, maskMagic, maskInvert, maskGrow, maskCount, maskBounds, maskToRgba, maskResize,
  fitZoom, zoomAt, toImage, clampCrop, rotatedSize, createHistory, layer, withLayers, estimateWords, remaining, clamp,
  moveLayer, detailRegion, growBy, galleryInput, hasPhoto
} from './logic.js';

let open = null;

/** Loads a picture from an address or a data URL. */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('could not load the picture'));
    img.src = src;
  });
}

const sizeOf = (src) => ({ w: src.naturalWidth || src.width, h: src.naturalHeight || src.height });

function canvas(w, hh) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(hh));
  return c;
}

/** A layer's pixels after a change of the whole document (crop, rotate, flip). */
function transformSrc(src, fn, w, hh) {
  const c = canvas(w, hh);
  const g = c.getContext('2d');
  fn(g, src);
  return c;
}

/**
 * Opens the editor.
 * @param {{ imageId?: string, dataUrl?: string, prompt?: string, fromPhoto?: boolean, pickFile?: boolean }} o
 */
export async function openEditor(o = {}) {
  if (open) open.close();
  if (!document.querySelector('link[href="/imagine/imagine.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: '/imagine/imagine.css' }));
  const ed = createEditor(o);
  open = ed;
  document.body.append(ed.el);
  ed.start();
  return ed;
}

function createEditor(o) {
  /* ---------- state ---------- */
  let hist = null;
  let mask = null;
  let maskDirty = true;
  const maskCanvas = canvas(1, 1);
  let view = { zoom: 1, x: 0, y: 0 };
  let tool = 'brush';
  let brush = 40;
  let tolerance = 32;
  let strength = 0.55;
  let active = 0; // index of the selected layer
  let busy = null; // { jobId, startedAt, fraction }
  let drag = null;
  let pointer = null; // last pointer position over the stage (screen px), for the brush cursor
  let cropBox = null;
  let faceBox = null;
  let spaceHand = false;
  let caps = { instruct: false, multiRef: 0, upscale: false };
  const refs = []; // data URLs of reference pictures
  const basePrompt = o.prompt || '';
  const thumbs = new WeakMap();

  /* ---------- the window ---------- */
  const stageCanvas = h('canvas');
  const emptyBox = h('div', { class: 'ie-empty' }, ii('image'), h('p', { tx: 'im.ed.empty' }),
    h('div', { class: 'im-row', style: 'justify-content:center' },
      h('button', { type: 'button', class: 'btn btn-primary', tx: 'im.ed.openFile', on: { click: () => pickFile() } }),
      h('button', { type: 'button', class: 'btn btn-quiet', tx: 'im.gal.title', on: { click: () => import('./gallery.js').then((m) => { close(); m.openGallery(); }) } })));
  const busyBar = h('div', { class: 'im-bar' }, h('i'));
  const busyText = h('span', { class: 'im-small' });
  const busyStop = h('button', { type: 'button', class: 'im-btn', title: t('im.stop'), ta: 'im.stop', on: { click: () => busy?.jobId && cmd('image.cancel', { jobId: busy.jobId }).catch(() => {}) } }, ii('stop'));
  const busyBox = h('div', { class: 'ie-busy', hidden: true, 'aria-live': 'polite' }, busyText, busyBar, busyStop);
  const stage = h('div', { class: 'ie-stage', tabindex: 0, ta: 'im.ed.canvas' }, stageCanvas, emptyBox, busyBox);

  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const refInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true });

  const btn = (icon, key, fn, extra = {}) => {
    const b = h('button', { type: 'button', class: 'im-btn', title: t(key), ta: key, ...extra }, ii(icon));
    b.addEventListener('click', fn);
    return b;
  };
  const tbtn = (icon, key, label, fn) => {
    const b = h('button', { type: 'button', class: 'im-btn' }, ii(icon), h('span', { tx: label || key }));
    b.addEventListener('click', fn);
    return b;
  };

  // tools: name, icon, key, shortcut
  const TOOLS = [
    ['hand', 'hand', 'im.ed.tool.hand', 'h'], ['brush', 'brush', 'im.ed.tool.brush', 'b'], ['eraser', 'eraser', 'im.ed.tool.eraser', 'e'],
    ['rect', 'rect', 'im.ed.tool.rect', 'm'], ['lasso', 'lasso', 'im.ed.tool.lasso', 'l'], ['wand', 'wand', 'im.ed.tool.wand', 'w'],
    ['face', 'face', 'im.ed.tool.face', 'f'], ['crop', 'crop', 'im.ed.tool.crop', 'c']
  ];
  const toolBtns = new Map();
  const toolsEl = h('div', { class: 'ie-tools', role: 'toolbar', 'aria-orientation': 'vertical', ta: 'im.ed.tools' },
    ...TOOLS.map(([id, icon, key, kb]) => {
      const b = btn(icon, key, () => setTool(id), { 'aria-pressed': 'false', title: `${t(key)} (${kb.toUpperCase()})` });
      toolBtns.set(id, b);
      return b;
    }));

  const undoBtn = btn('undo', 'im.ed.undo', () => undo(), { title: `${t('im.ed.undo')} (Ctrl Z)` });
  const redoBtn = btn('redo', 'im.ed.redo', () => redo(), { title: `${t('im.ed.redo')} (Ctrl Shift Z)` });
  const zoomLabel = h('span', { class: 'ie-zoom im-small' });
  const exportPng = tbtn('download', 'im.ed.exportPng', null, () => exportAs('png'));
  const exportJpg = tbtn('download', 'im.ed.exportJpg', null, () => exportAs('jpg'));
  const top = h('div', { class: 'ie-top' },
    h('span', { class: 'ie-title', tx: 'im.ed.title' }), h('span', { class: 'im-grow' }),
    btn('open', 'im.ed.openFile', () => pickFile()),
    btn('gallery', 'im.gal.title', () => import('./gallery.js').then((m) => m.openGallery({ onPick: (rec) => loadFrom({ imageId: rec.id, prompt: rec.prompt, fromPhoto: rec.fromPhoto }) }))),
    h('span', { class: 'ie-sep' }), undoBtn, redoBtn, h('span', { class: 'ie-sep' }),
    btn('zoomOut', 'im.ed.zoomOut', () => zoomBy(1 / 1.25)), zoomLabel, btn('zoomIn', 'im.ed.zoomIn', () => zoomBy(1.25)), btn('fit', 'im.ed.fit', () => fit()),
    h('span', { class: 'ie-sep' }), exportPng, exportJpg, h('span', { class: 'ie-sep' }),
    btn('close', 'im.ed.close', () => close(), { title: `${t('im.ed.close')} (Esc)` }));

  const promptEl = h('textarea', { class: 'im-input', rows: 1, tp: 'im.ed.promptPh' });
  const goBtn = h('button', { type: 'button', class: 'btn btn-primary' }, h('span'));
  const promptBar = h('div', { class: 'ie-prompt' }, promptEl, goBtn);

  // side panel
  const brushIn = h('input', { type: 'range', min: 4, max: 300, value: brush, ta: 'im.ed.brushSize' });
  const brushVal = h('span', { class: 'im-small im-muted' });
  const tolIn = h('input', { type: 'range', min: 0, max: 128, value: tolerance, ta: 'im.ed.tolerance' });
  const tolVal = h('span', { class: 'im-small im-muted' });
  const strIn = h('input', { type: 'range', min: 10, max: 95, value: Math.round(strength * 100), ta: 'im.ed.strength' });
  const strVal = h('span', { class: 'im-small im-muted' });
  const selInfo = h('span', { class: 'im-small im-muted' });
  const capsNote = h('p', { class: 'im-small im-muted', style: 'margin:0' });
  const layersEl = h('ul', { class: 'ie-layers' });
  const opacityIn = h('input', { type: 'range', min: 0, max: 100, value: 100, ta: 'im.ed.opacity' });
  const histEl = h('ul', { class: 'ie-hist' });
  const refsEl = h('div', { class: 'ie-refs' });
  const refSec = h('div', { class: 'ie-sec', hidden: true }, h('h3', { tx: 'im.ed.refs' }), h('p', { class: 'im-small im-muted', style: 'margin:0', tx: 'im.ed.refsHint' }), refsEl,
    tbtn('ref', 'im.ed.addRef', null, () => refInput.click()));
  const cropRow = h('div', { class: 'im-row', hidden: true },
    h('button', { type: 'button', class: 'btn btn-primary btn-sm', tx: 'im.ed.applyCrop', on: { click: () => applyCrop() } }),
    h('button', { type: 'button', class: 'btn btn-quiet btn-sm', tx: 'im.ed.cancel', on: { click: () => { cropBox = null; paintSide(); draw(); } } }));
  const growSides = { left: false, right: false, top: false, bottom: false };
  const growBtns = ['left', 'right', 'top', 'bottom'].map((s) => {
    const b = h('button', { type: 'button', class: 'im-btn', 'aria-pressed': 'false', tx: `im.ed.side.${s}` });
    b.addEventListener('click', () => { growSides[s] = !growSides[s]; b.setAttribute('aria-pressed', String(growSides[s])); });
    return b;
  });

  const side = h('aside', { class: 'ie-side' },
    h('div', { class: 'ie-sec' }, h('h3', { tx: 'im.ed.selection' }), selInfo,
      h('label', { class: 'ie-range' }, h('span', { class: 'im-small', tx: 'im.ed.brushSize' }), brushVal), brushIn,
      h('label', { class: 'ie-range' }, h('span', { class: 'im-small', tx: 'im.ed.tolerance' }), tolVal), tolIn,
      h('div', { class: 'ie-grid2' },
        tbtn('invert', 'im.ed.invert', null, () => { if (mask) { maskInvert(mask); maskChanged(); } }),
        tbtn('expand', 'im.ed.growSel', null, () => { if (mask) { maskGrow(mask, Math.max(4, Math.round(Math.max(mask.width, mask.height) / 100))); maskChanged(); } }),
        tbtn('clear', 'im.ed.clearSel', null, () => clearSelection()))),
    h('div', { class: 'ie-sec' }, h('h3', { tx: 'im.ed.ai' }), capsNote,
      h('div', { class: 'ie-grid2' },
        tbtn('fill', 'im.ed.fill', null, () => run('fill')),
        tbtn('remove', 'im.ed.remove', null, () => run('remove')),
        tbtn('chat', 'im.ed.change', null, () => run('change')),
        tbtn('retry', 'im.ed.redraw', null, () => run('redraw')),
        tbtn('variations', 'im.variations', null, () => run('variations')),
        tbtn('upscale', 'im.upscale', null, () => run('upscale')),
        tbtn('face', 'im.ed.faceFix', null, () => run('detail'))),
      h('label', { class: 'ie-range' }, h('span', { class: 'im-small', tx: 'im.ed.strength' }), strVal), strIn),
    h('div', { class: 'ie-sec' }, h('h3', { tx: 'im.ed.expand' }), h('div', { class: 'ie-grid2' }, ...growBtns),
      tbtn('expand', 'im.ed.expandGo', null, () => run('outpaint'))),
    h('div', { class: 'ie-sec' }, h('h3', { tx: 'im.ed.transform' }), cropRow,
      h('div', { class: 'ie-grid2' },
        tbtn('crop', 'im.ed.tool.crop', null, () => setTool('crop')),
        tbtn('rotL', 'im.ed.rotL', null, () => rotate(-90)),
        tbtn('rotR', 'im.ed.rotR', null, () => rotate(90)),
        tbtn('flip', 'im.ed.flip', null, () => flip()))),
    refSec,
    h('div', { class: 'ie-sec' }, h('h3', { tx: 'im.ed.layers' }), layersEl,
      h('label', { class: 'ie-range' }, h('span', { class: 'im-small', tx: 'im.ed.opacity' })), opacityIn,
      h('div', { class: 'ie-grid2' },
        tbtn('up', 'im.ed.layerUp', null, () => shiftLayer(1)),
        tbtn('down', 'im.ed.layerDown', null, () => shiftLayer(-1)),
        tbtn('trash', 'im.ed.layerDelete', null, () => deleteLayer()),
        tbtn('layers', 'im.ed.flatten', null, () => flatten()))),
    h('div', { class: 'ie-sec' }, h('h3', { tx: 'im.ed.history' }), histEl));

  const el = h('div', { class: 'ie', role: 'dialog', 'aria-modal': 'true', ta: 'im.ed.title' }, top, toolsEl, stage, promptBar, side, fileInput, refInput);

  /* ---------- painting ---------- */
  let raf = 0;
  function draw() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; paint(); });
  }

  const css = (name, fallback) => getComputedStyle(el).getPropertyValue(name).trim() || fallback;

  function paint() {
    const r = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (stageCanvas.width !== W || stageCanvas.height !== H) { stageCanvas.width = W; stageCanvas.height = H; }
    const g = stageCanvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    const st = hist?.state;
    emptyBox.hidden = !!st;
    if (!st) return;
    g.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.x, dpr * view.y);
    // checkerboard under the picture, so transparent areas read as transparent
    g.fillStyle = css('--panel-3', '#ddd');
    g.fillRect(0, 0, st.width, st.height);
    g.imageSmoothingEnabled = view.zoom < 2;
    for (const l of st.layers) {
      if (!l.visible || l.opacity <= 0) continue;
      g.globalAlpha = l.opacity;
      g.drawImage(l.src, 0, 0, st.width, st.height);
    }
    g.globalAlpha = 1;
    if (mask) {
      if (maskDirty) rebuildMaskCanvas();
      g.globalAlpha = 0.42;
      g.drawImage(maskCanvas, 0, 0, st.width, st.height);
      g.globalAlpha = 1;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const accent = css('--accent', '#3b6ef5');
    g.lineWidth = 1.5;
    g.strokeStyle = accent;
    const box = (b, dash) => {
      if (!b) return;
      g.setLineDash(dash ? [6, 4] : []);
      g.strokeRect(view.x + b.x * view.zoom, view.y + b.y * view.zoom, b.w * view.zoom, b.h * view.zoom);
      g.setLineDash([]);
    };
    if (cropBox) {
      g.fillStyle = 'rgba(0,0,0,.45)';
      const x = view.x + cropBox.x * view.zoom, y = view.y + cropBox.y * view.zoom, w = cropBox.w * view.zoom, hh = cropBox.h * view.zoom;
      const px = view.x, py = view.y, pw = st.width * view.zoom, ph = st.height * view.zoom;
      g.fillRect(px, py, pw, y - py); g.fillRect(px, y + hh, pw, py + ph - y - hh); g.fillRect(px, y, x - px, hh); g.fillRect(x + w, y, px + pw - x - w, hh);
      box(cropBox, false);
    }
    box(faceBox, true);
    if (drag?.kind === 'rect') box(normRect(drag.a, drag.b), true);
    if (drag?.kind === 'lasso' && drag.pts.length > 1) {
      g.setLineDash([5, 4]);
      g.beginPath();
      drag.pts.forEach(([x, y], i) => { const sx = view.x + x * view.zoom, sy = view.y + y * view.zoom; if (i) g.lineTo(sx, sy); else g.moveTo(sx, sy); });
      g.stroke();
      g.setLineDash([]);
    }
    if ((tool === 'brush' || tool === 'eraser') && pointer && !spaceHand) {
      g.beginPath();
      g.arc(pointer[0], pointer[1], Math.max(2, (brush / 2) * view.zoom), 0, Math.PI * 2);
      g.strokeStyle = tool === 'eraser' ? css('--muted', '#888') : accent;
      g.stroke();
    }
  }

  function rebuildMaskCanvas() {
    maskDirty = false;
    if (!mask) return;
    if (maskCanvas.width !== mask.width || maskCanvas.height !== mask.height) { maskCanvas.width = mask.width; maskCanvas.height = mask.height; }
    const g = maskCanvas.getContext('2d');
    const im = g.createImageData(mask.width, mask.height);
    const c = parseColor(css('--accent', '#3b6ef5'));
    for (let i = 0, n = mask.data.length; i < n; i++) {
      const v = mask.data[i];
      if (!v) continue;
      const k = i * 4;
      im.data[k] = c[0]; im.data[k + 1] = c[1]; im.data[k + 2] = c[2]; im.data[k + 3] = v;
    }
    g.putImageData(im, 0, 0);
  }

  function parseColor(s) {
    const g = canvas(1, 1).getContext('2d');
    g.fillStyle = s;
    g.fillRect(0, 0, 1, 1);
    return g.getImageData(0, 0, 1, 1).data;
  }

  const normRect = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) });

  /* ---------- side panel ---------- */
  function paintSide() {
    const st = hist?.state;
    undoBtn.disabled = !hist?.canUndo || !!busy;
    redoBtn.disabled = !hist?.canRedo || !!busy;
    zoomLabel.textContent = `${Math.round(view.zoom * 100)}%`;
    brushVal.textContent = `${brush} px`;
    tolVal.textContent = String(tolerance);
    strVal.textContent = `${Math.round(strength * 100)}%`;
    for (const [id, b] of toolBtns) { b.setAttribute('aria-pressed', String(id === tool)); b.classList.toggle('on', id === tool); }
    stage.dataset.tool = spaceHand ? 'hand' : tool;
    cropRow.hidden = !cropBox;
    const n = mask ? maskCount(mask) : 0;
    selInfo.textContent = n ? t('im.ed.selected', { p: Math.max(1, Math.round((n / (mask.width * mask.height)) * 100)) }) : t('im.ed.noSelection');
    goBtn.firstChild.textContent = t(n ? 'im.ed.fill' : 'im.ed.change');
    capsNote.textContent = caps.instruct ? t('im.ed.capsInstruct') : t('im.ed.capsClose');
    refSec.hidden = !caps.instruct || !caps.multiRef;
    refsEl.replaceChildren(...refs.map((r, i) => {
      const im = h('img', { src: r, alt: t('im.ed.refN', { n: i + 1 }), title: t('im.ed.removeRef') });
      im.addEventListener('click', () => { refs.splice(i, 1); paintSide(); });
      return im;
    }));
    for (const b of side.querySelectorAll('.ie-grid2 .im-btn')) b.disabled = !!busy || !st;
    goBtn.disabled = !!busy || !st;
    exportPng.disabled = exportJpg.disabled = !st;
    // layers, top first
    layersEl.replaceChildren(...(st ? st.layers.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => {
      const vis = btn(l.visible ? 'eye' : 'eyeOff', l.visible ? 'im.ed.hide' : 'im.ed.show', () => {
        commit(withLayers(hist.state, (ls) => { ls[i].visible = !ls[i].visible; return ls; }, t(l.visible ? 'im.ed.step.hide' : 'im.ed.step.show', { name: l.name })));
      });
      const name = h('span', { class: 'ie-ln', text: l.name, title: l.name });
      name.addEventListener('click', () => { active = i; paintSide(); });
      return h('li', { class: `ie-layer${i === active ? ' on' : ''}` }, h('img', { src: thumbOf(l.src), alt: '' }), name, vis);
    }) : []));
    const al = st?.layers[active];
    opacityIn.value = String(Math.round((al?.opacity ?? 1) * 100));
    opacityIn.disabled = !al;
    const steps = hist ? hist.steps() : { items: [], current: 0 };
    histEl.replaceChildren(...steps.items.map((label, i) => {
      const b = h('button', { type: 'button', class: i === steps.current ? 'cur' : i > steps.current ? 'fut' : '', text: label || t('im.ed.step.open') });
      b.addEventListener('click', () => { if (busy) return; hist.go(i); afterHistory(); });
      return h('li', null, b);
    }));
    histEl.lastChild?.scrollIntoView?.({ block: 'nearest' });
  }

  function thumbOf(src) {
    let u = thumbs.get(src);
    if (u) return u;
    const { w, h: hh } = sizeOf(src);
    const k = 64 / Math.max(w, hh);
    const c = canvas(w * k, hh * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    try { u = c.toDataURL('image/png'); } catch { u = ''; }
    thumbs.set(src, u);
    return u;
  }

  /* ---------- history ---------- */
  function commit(next) {
    if (!hist) return;
    hist.push(next);
    afterHistory();
  }
  function afterHistory() {
    const st = hist.state;
    active = clamp(active, 0, st.layers.length - 1);
    if (mask && (mask.width !== st.width || mask.height !== st.height)) mask = maskResize(mask, st.width, st.height);
    if (!mask) mask = newMask(st.width, st.height);
    maskDirty = true;
    if (cropBox) cropBox = clampCrop(cropBox, st.width, st.height);
    paintSide();
    draw();
  }
  const undo = () => { if (hist?.canUndo && !busy) { hist.undo(); afterHistory(); } };
  const redo = () => { if (hist?.canRedo && !busy) { hist.redo(); afterHistory(); } };

  /* ---------- view ---------- */
  function fit() {
    const st = hist?.state;
    if (!st) return;
    const r = stage.getBoundingClientRect();
    const z = fitZoom(st.width, st.height, r.width, r.height);
    view = { zoom: z, x: (r.width - st.width * z) / 2, y: (r.height - st.height * z) / 2 };
    paintSide();
    draw();
  }
  function zoomBy(f, sx, sy) {
    const r = stage.getBoundingClientRect();
    view = zoomAt(view, f, sx ?? r.width / 2, sy ?? r.height / 2);
    paintSide();
    draw();
  }
  function setTool(id) {
    tool = id;
    if (id !== 'crop') cropBox = null;
    paintSide();
    draw();
  }

  /* ---------- selection ---------- */
  function maskChanged() { maskDirty = true; paintSide(); draw(); }
  function clearSelection() { if (hist) { mask = newMask(hist.state.width, hist.state.height); faceBox = null; maskChanged(); } }

  /** The composite of the visible layers (optionally on white, for JPG). */
  function flat(bg) {
    const st = hist.state;
    const c = canvas(st.width, st.height);
    const g = c.getContext('2d');
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); }
    for (const l of st.layers) {
      if (!l.visible || l.opacity <= 0) continue;
      g.globalAlpha = l.opacity;
      g.drawImage(l.src, 0, 0, st.width, st.height);
    }
    return c;
  }

  function onPointerDown(e) {
    if (!hist || busy && tool !== 'hand') return;
    stage.focus();
    stage.setPointerCapture(e.pointerId);
    const r = stage.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const p = toImage(view, sx, sy);
    const st = hist.state;
    const useHand = spaceHand || tool === 'hand' || e.button === 1;
    if (useHand) { drag = { kind: 'pan', sx, sy, vx: view.x, vy: view.y }; stage.classList.add('drag'); return; }
    const value = e.altKey ? 0 : 255;
    if (tool === 'brush' || tool === 'eraser') {
      const v = tool === 'eraser' ? 0 : value;
      maskStroke(mask, p[0], p[1], p[0], p[1], brush / 2, v);
      drag = { kind: 'stroke', last: p, value: v };
      maskChanged();
    } else if (tool === 'rect' || tool === 'crop' || tool === 'face') {
      drag = { kind: tool === 'rect' ? 'rect' : tool, a: p, b: p, value, add: e.shiftKey || e.altKey };
    } else if (tool === 'lasso') {
      drag = { kind: 'lasso', pts: [p], value, add: e.shiftKey || e.altKey };
    } else if (tool === 'wand') {
      if (!e.shiftKey && !e.altKey) mask = newMask(st.width, st.height);
      const c = flat();
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      maskMagic(mask, px, Math.floor(p[0]), Math.floor(p[1]), tolerance, value);
      maskChanged();
    }
  }

  function onPointerMove(e) {
    const r = stage.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    pointer = [sx, sy];
    if (!drag) { if (tool === 'brush' || tool === 'eraser') draw(); return; }
    const p = toImage(view, sx, sy);
    if (drag.kind === 'pan') { view = { ...view, x: drag.vx + sx - drag.sx, y: drag.vy + sy - drag.sy }; draw(); return; }
    if (drag.kind === 'stroke') {
      maskStroke(mask, drag.last[0], drag.last[1], p[0], p[1], brush / 2, drag.value);
      drag.last = p;
      maskChanged();
      return;
    }
    if (drag.kind === 'lasso') { const l = drag.pts[drag.pts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) * view.zoom > 3) drag.pts.push(p); draw(); return; }
    drag.b = p;
    if (drag.kind === 'crop') cropBox = clampCrop(normRect(drag.a, drag.b), hist.state.width, hist.state.height);
    if (drag.kind === 'face') faceBox = clampCrop(normRect(drag.a, drag.b), hist.state.width, hist.state.height);
    draw();
  }

  function onPointerUp() {
    const d = drag;
    drag = null;
    stage.classList.remove('drag');
    if (!d || !hist) return;
    const st = hist.state;
    if (d.kind === 'rect') {
      const b = normRect(d.a, d.b);
      if (!d.add) mask = newMask(st.width, st.height);
      if (b.w >= 2 && b.h >= 2) maskRect(mask, b.x, b.y, b.x + b.w, b.y + b.h, d.value);
      maskChanged();
    } else if (d.kind === 'lasso') {
      if (!d.add) mask = newMask(st.width, st.height);
      if (d.pts.length > 2) maskPolygon(mask, d.pts, d.value);
      maskChanged();
    } else if (d.kind === 'crop') {
      if (cropBox && (cropBox.w < 8 || cropBox.h < 8)) cropBox = null;
      paintSide();
      draw();
    } else if (d.kind === 'face') {
      const b = normRect(d.a, d.b);
      faceBox = b.w >= 8 && b.h >= 8 ? clampCrop(b, st.width, st.height) : null;
      draw();
    }
  }

  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  stage.addEventListener('pointerleave', () => { pointer = null; draw(); });
  stage.addEventListener('wheel', (e) => {
    if (!hist) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    // wheel and pinch zoom around the pointer; Shift + wheel pans sideways, Alt + wheel pans up and down
    if (e.shiftKey) view = { ...view, x: view.x - (e.deltaY || e.deltaX) };
    else if (e.altKey) view = { ...view, y: view.y - e.deltaY };
    else return zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    draw();
  }, { passive: false });

  brushIn.addEventListener('input', () => { brush = Number(brushIn.value); paintSide(); });
  tolIn.addEventListener('input', () => { tolerance = Number(tolIn.value); paintSide(); });
  strIn.addEventListener('input', () => { strength = Number(strIn.value) / 100; paintSide(); });
  opacityIn.addEventListener('change', () => {
    const v = Number(opacityIn.value) / 100;
    const l = hist?.state.layers[active];
    if (!l || l.opacity === v) return;
    commit(withLayers(hist.state, (ls) => { ls[active].opacity = v; return ls; }, t('im.ed.step.opacity', { name: l.name })));
  });
  goBtn.addEventListener('click', () => run(mask && maskCount(mask) ? 'fill' : 'change'));
  promptEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); goBtn.click(); } });
  promptEl.addEventListener('input', () => { promptEl.style.height = 'auto'; promptEl.style.height = `${Math.min(140, promptEl.scrollHeight)}px`; });

  /* ---------- keyboard ---------- */
  function onKey(e) {
    if (!el.isConnected) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') && e.target.type !== 'range';
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (typing) { e.target.blur(); return; }
      e.preventDefault();
      if (cropBox) { cropBox = null; paintSide(); draw(); return; }
      if (drag) { drag = null; draw(); return; }
      close();
      return;
    }
    if (typing) return;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 'd') { e.preventDefault(); clearSelection(); return; }
    if (mod && e.shiftKey && k === 'i') { e.preventDefault(); if (mask) { maskInvert(mask); maskChanged(); } return; }
    if (mod && k === 's') { e.preventDefault(); exportAs('png'); return; }
    if (mod && k === 'o') { e.preventDefault(); pickFile(); return; }
    if (mod) return;
    if (k === ' ' && !spaceHand) { e.preventDefault(); spaceHand = true; paintSide(); return; }
    if (k === 'enter' && cropBox) { e.preventDefault(); applyCrop(); return; }
    if ((k === 'delete' || k === 'backspace') && mask && maskCount(mask)) { e.preventDefault(); run('remove'); return; }
    if (k === '+' || k === '=') { zoomBy(1.25); return; }
    if (k === '-') { zoomBy(1 / 1.25); return; }
    if (k === '0') { fit(); return; }
    if (k === '1') { const r = stage.getBoundingClientRect(); zoomBy(1 / view.zoom, r.width / 2, r.height / 2); return; }
    if (k === '[') { brush = Math.max(4, Math.round(brush / 1.2)); brushIn.value = String(brush); paintSide(); draw(); return; }
    if (k === ']') { brush = Math.min(300, Math.round(brush * 1.2)); brushIn.value = String(brush); paintSide(); draw(); return; }
    const tl = TOOLS.find((x) => x[3] === k);
    if (tl) { setTool(tl[0]); }
  }
  function onKeyUp(e) { if (e.key === ' ' && spaceHand) { spaceHand = false; paintSide(); } }
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keyup', onKeyUp, true);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => draw()) : null;
  ro?.observe(stage);

  /* ---------- documents ---------- */
  async function loadFrom(src) {
    try {
      const url = src.imageId ? imageUrl(src.imageId) : src.dataUrl;
      const img = await loadImage(url);
      const { w, h: hh } = sizeOf(img);
      const base = layer(src.name || t('im.ed.background'), img, { imageId: src.imageId, photo: !!src.fromPhoto });
      hist = createHistory({ width: w, height: hh, layers: [base], label: t('im.ed.step.open') });
      mask = newMask(w, hh);
      maskDirty = true;
      active = 0;
      cropBox = faceBox = null;
      if (src.prompt != null && !promptEl.value) promptEl.placeholder = t('im.ed.promptPh');
      requestAnimationFrame(() => fit());
      paintSide();
    } catch {
      toast(t('im.ed.loadFailed'));
    }
  }

  function pickFile() { fileInput.click(); }
  const readFile = (f) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(f); });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    loadFrom({ dataUrl: await readFile(f), fromPhoto: true, name: f.name.replace(/\.[^.]+$/, '') });
  });
  refInput.addEventListener('change', async () => {
    const max = Math.max(1, (caps.multiRef || 1) - 1);
    for (const f of [...(refInput.files || [])].slice(0, max - refs.length)) refs.push(await readFile(f));
    refInput.value = '';
    paintSide();
  });

  /* ---------- whole document changes ---------- */
  function applyCrop() {
    const st = hist?.state;
    if (!st || !cropBox) return;
    const b = cropBox;
    cropBox = null;
    commit({
      width: b.w, height: b.h, label: t('im.ed.step.crop'),
      layers: st.layers.map((l) => ({ ...l, transformed: true, src: transformSrc(l.src, (g, s) => g.drawImage(s, b.x * sizeOf(s).w / st.width, b.y * sizeOf(s).h / st.height, b.w * sizeOf(s).w / st.width, b.h * sizeOf(s).h / st.height, 0, 0, b.w, b.h), b.w, b.h) }))
    });
    if (mask) { const m = newMask(b.w, b.h); for (let y = 0; y < b.h; y++) m.data.set(mask.data.subarray((y + b.y) * mask.width + b.x, (y + b.y) * mask.width + b.x + b.w), y * b.w); mask = m; maskDirty = true; }
    setTool('rect');
    fit();
  }

  function rotate(deg) {
    const st = hist?.state;
    if (!st) return;
    const { width, height } = rotatedSize(st.width, st.height, deg);
    commit({
      width, height, label: t(deg < 0 ? 'im.ed.step.rotL' : 'im.ed.step.rotR'),
      layers: st.layers.map((l) => ({ ...l, transformed: true, src: transformSrc(l.src, (g, s) => { g.translate(width / 2, height / 2); g.rotate((deg * Math.PI) / 180); g.drawImage(s, -st.width / 2, -st.height / 2, st.width, st.height); }, width, height) }))
    });
    mask = newMask(width, height);
    maskDirty = true;
    faceBox = null;
    fit();
  }

  function flip() {
    const st = hist?.state;
    if (!st) return;
    commit({
      ...st, label: t('im.ed.step.flip'),
      layers: st.layers.map((l) => ({ ...l, transformed: true, src: transformSrc(l.src, (g, s) => { g.translate(st.width, 0); g.scale(-1, 1); g.drawImage(s, 0, 0, st.width, st.height); }, st.width, st.height) }))
    });
    clearSelection();
  }

  function shiftLayer(dir) {
    const st = hist?.state;
    if (!st || st.layers.length < 2) return;
    const j = active + dir;
    if (j < 0 || j >= st.layers.length) return;
    const name = st.layers[active].name;
    commit({ ...st, layers: moveLayer(st.layers, active, dir), label: t('im.ed.step.move', { name }) });
    active = j;
    paintSide();
  }
  function deleteLayer() {
    const st = hist?.state;
    if (!st || st.layers.length < 2) return;
    const name = st.layers[active].name;
    commit(withLayers(st, (ls) => { ls.splice(active, 1); return ls; }, t('im.ed.step.delete', { name })));
  }
  function flatten() {
    const st = hist?.state;
    if (!st || st.layers.length < 2) return;
    commit({ ...st, layers: [layer(t('im.ed.background'), flat(), { photo: hasPhoto(st), transformed: true })], label: t('im.ed.step.flatten') });
    active = 0;
  }

  async function exportAs(kind) {
    if (!hist) return;
    const jpg = kind === 'jpg';
    const c = flat(jpg ? '#ffffff' : null);
    const blob = await new Promise((resolve) => c.toBlob(resolve, jpg ? 'image/jpeg' : 'image/png', 0.92));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `hivedesk-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${jpg ? 'jpg' : 'png'}` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /* ---------- AI steps ---------- */
  function maskDataUrl() {
    const c = canvas(mask.width, mask.height);
    const g = c.getContext('2d');
    g.putImageData(new ImageData(maskToRgba(mask), mask.width, mask.height), 0, 0);
    return c.toDataURL('image/png');
  }

  /** The input picture for the engine: the gallery id when nothing changed, else the flattened PNG. */
  function input() {
    const st = hist.state;
    const g = galleryInput(st);
    if (g) return g;
    return { image: flat().toDataURL('image/png'), generated: !hasPhoto(st) };
  }

  /** A soft-edged copy of the mask as alpha, to keep everything outside the selection exactly as it was. */
  function clipToMask(src, w, hh) {
    const c = canvas(w, hh);
    const g = c.getContext('2d');
    g.drawImage(src, 0, 0, w, hh);
    const m = canvas(mask.width, mask.height);
    const mg = m.getContext('2d');
    const rgba = new Uint8ClampedArray(mask.width * mask.height * 4);
    for (let i = 0; i < mask.data.length; i++) rgba[i * 4 + 3] = mask.data[i];
    mg.putImageData(new ImageData(rgba, mask.width, mask.height), 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.filter = `blur(${Math.max(1, Math.round(Math.max(w, hh) / 400))}px)`;
    g.drawImage(m, 0, 0, w, hh);
    return c;
  }

  async function run(action) {
    if (busy || !hist) return;
    const st = hist.state;
    const words = promptEl.value.trim();
    const sel = mask && maskCount(mask) ? mask : null;
    let type = 'image.edit';
    let data;
    let label;
    if (action === 'fill') {
      if (!sel) return toast(t('im.ed.needSelection'));
      if (!words) { promptEl.focus(); return toast(t('im.ed.needWords')); }
      data = { mode: 'inpaint', ...input(), mask: maskDataUrl(), prompt: words };
      label = t('im.ed.step.fill', { what: words.slice(0, 40) });
    } else if (action === 'remove') {
      if (!sel) return toast(t('im.ed.needSelection'));
      const grown = { ...sel, data: sel.data.slice() };
      maskGrow(grown, Math.max(3, Math.round(Math.max(st.width, st.height) / 150)));
      const keep = mask;
      mask = grown;
      data = { mode: 'remove', ...input(), mask: maskDataUrl() };
      mask = keep;
      label = t('im.ed.step.remove');
    } else if (action === 'change') {
      if (!words) { promptEl.focus(); return toast(t('im.ed.needWords')); }
      if (caps.instruct) data = { mode: 'instruct', ...input(), prompt: words, refs: refs.length ? refs.slice() : undefined };
      // no editor: the words mode picks the strength by kind and masks the background, sky or clothes by itself
      else data = { mode: 'words', ...input(), prompt: words, basePrompt: basePrompt || undefined, preferClose: true };
      label = t('im.ed.step.change', { what: words.slice(0, 40) });
    } else if (action === 'redraw') {
      data = { mode: 'img2img', ...input(), prompt: words || basePrompt || t('im.ed.samePicture'), strength };
      label = t('im.ed.step.redraw', { p: Math.round(strength * 100) });
    } else if (action === 'variations') {
      data = { mode: 'variations', ...input(), prompt: words || basePrompt || undefined, count: 4 };
      label = t('im.ed.step.variations');
    } else if (action === 'upscale') {
      type = 'image.upscale';
      data = { ...input() };
      label = t('im.ed.step.upscale');
    } else if (action === 'detail') {
      const region = detailRegion(faceBox || (sel ? maskBounds(sel) : null), st.width, st.height);
      if (!region) { setTool('face'); return toast(t('im.ed.needFace')); }
      data = { mode: 'detail', ...input(), region, prompt: words || undefined };
      label = t('im.ed.step.detail');
    } else if (action === 'outpaint') {
      if (!Object.values(growSides).some(Boolean)) return toast(t('im.ed.needSide'));
      data = { mode: 'outpaint', ...input(), grow: growBy(st.width, st.height, growSides), prompt: words || basePrompt || undefined };
      label = t('im.ed.step.expand');
    } else return;
    for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];

    setBusy({ phase: 'writing' });
    let r;
    try { r = await start(type, data); } catch (err) { setBusy(null); return toast(errorText(err)); }
    if (!r) { setBusy(null); return toast(t('im.chat.notInstalled')); }
    if (r.refused) { setBusy(null); return toast(r.text); }
    setBusy({ jobId: r.jobId, estimate: r.estimate, startedAt: Date.now(), fraction: 0 });
    let done;
    try {
      done = await jobDone(r.jobId, (p) => { if (busy) { busy.fraction = p.fraction || 0; busy.phase = p.phase; paintBusy(); } });
    } catch (err) {
      setBusy(null);
      return toast(errorText(err));
    }
    try {
      const pics = await Promise.all((done.images || []).map(async (x) => ({ x, img: await loadImage(imageUrl(x.id)) })));
      if (!pics.length) throw new Error('no picture');
      applyResults(action, pics, label);
    } catch {
      toast(t('im.ed.loadFailed'));
    }
    setBusy(null);
  }

  function applyResults(action, pics, label) {
    const st = hist.state;
    if (action === 'outpaint' || action === 'upscale') {
      const { x, img } = pics[0];
      const { w, h: hh } = sizeOf(img);
      commit({ width: w, height: hh, layers: [layer(t('im.ed.background'), img, { imageId: x.id, photo: hasPhoto(st) })], label });
      active = 0;
      fit();
      return;
    }
    if (action === 'fill' || action === 'remove') {
      const { x, img } = pics[0];
      const clipped = clipToMask(img, st.width, st.height);
      commit({ ...st, layers: [...st.layers, layer(label, clipped, { photo: hasPhoto(st), from: x.id })], label });
      active = hist.state.layers.length - 1;
      clearSelection();
      return;
    }
    // whole picture results: one layer each, only the first visible (variations: pick by showing another)
    const added = pics.map(({ x, img }, i) => layer(pics.length > 1 ? t('im.ed.variationN', { n: i + 1 }) : label, img, { imageId: x.id, visible: i === 0, photo: hasPhoto(st) }));
    commit({ ...st, layers: [...st.layers, ...added], label });
    active = hist.state.layers.length - added.length;
    paintSide();
  }

  function setBusy(b) {
    busy = b;
    busyBox.hidden = !b;
    paintBusy();
    paintSide();
  }
  function paintBusy() {
    if (!busy) return;
    const f = busy.fraction || 0;
    busyBar.firstChild.style.width = `${Math.max(2, Math.round(f * 100))}%`;
    busyStop.hidden = !busy.jobId;
    const left = busy.startedAt ? remaining(f, Date.now() - busy.startedAt) : null;
    const est = estimateWords(busy.estimate, t);
    busyText.textContent = busy.phase === 'writing' ? t('im.ed.starting')
      : left != null ? t('im.est.left', { s: left > 90 ? `${Math.round(left / 60)} min` : `${left} s` })
        : est ? t('im.est.about', { e: est }) : t('im.ed.working');
  }

  /* ---------- small helpers ---------- */
  function toast(text) {
    if (!text) return;
    const c = window.hivedeskChat?.chat;
    if (c?.toast) { c.toast(text); return; }
    busyText.textContent = text;
  }

  function close() {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('keyup', onKeyUp, true);
    ro?.disconnect();
    if (raf) cancelAnimationFrame(raf);
    el.remove();
    if (open?.el === el) open = null;
  }

  async function startUp() {
    paintSide();
    setTool('brush');
    stage.focus();
    cmd('image.status').then((s) => { caps = { ...caps, ...(s.capabilities || {}) }; paintSide(); }).catch(() => {});
    if (o.imageId || o.dataUrl) await loadFrom({ imageId: o.imageId, dataUrl: o.dataUrl, prompt: o.prompt, fromPhoto: o.fromPhoto });
    else if (o.pickFile) pickFile();
    draw();
  }

  return { el, close, start: startUp, get state() { return hist?.state || null; } };
}
