// The picture editor of the phone, made for touch: pinch to zoom and drag to move with two fingers,
// draw with one finger, crop with a frame you drag, rotate, flip, light and color sliders, undo and redo.
// Everything runs on a canvas in the app; nothing is uploaded. In connected mode a description can ask
// the computer for a new picture (the computer makes pictures from text, it does not edit this one).
// The pure helpers at the top are tested in node (test/android/editor.test.js).

/** Undo and redo over snapshots (any value), at most `max` steps back. */
export function createHistory(max = 20) {
  const back = [];
  const fwd = [];
  let cur = null;
  return {
    get current() { return cur; },
    get canUndo() { return back.length > 0; },
    get canRedo() { return fwd.length > 0; },
    reset(v) { back.length = 0; fwd.length = 0; cur = v; },
    push(v) {
      if (cur !== null) back.push(cur);
      if (back.length > max) back.shift();
      fwd.length = 0;
      cur = v;
    },
    undo() { if (!back.length) return cur; fwd.push(cur); cur = back.pop(); return cur; },
    redo() { if (!fwd.length) return cur; back.push(cur); cur = fwd.pop(); return cur; }
  };
}

/** A screen point (CSS px inside the canvas box) in picture pixels, for a view { scale, x, y }. */
export const toDoc = (view, px, py) => ({ x: (px - view.x) / view.scale, y: (py - view.y) / view.scale });

/** The view that fits a w x h picture in a box, centered, with a margin. */
export function fitView(w, h, boxW, boxH, margin = 16) {
  const scale = Math.max(0.01, Math.min((boxW - margin * 2) / w, (boxH - margin * 2) / h));
  return { scale, x: (boxW - w * scale) / 2, y: (boxH - h * scale) / 2 };
}

/** A crop rectangle from two corners, kept inside the picture and at least `min` px wide and tall. */
export function clampRect(a, b, w, h, min = 16) {
  let x0 = Math.max(0, Math.min(a.x, b.x));
  let y0 = Math.max(0, Math.min(a.y, b.y));
  let x1 = Math.min(w, Math.max(a.x, b.x));
  let y1 = Math.min(h, Math.max(a.y, b.y));
  if (x1 - x0 < min) { x1 = Math.min(w, x0 + min); x0 = Math.max(0, x1 - min); }
  if (y1 - y0 < min) { y1 = Math.min(h, y0 + min); y0 = Math.max(0, y1 - min); }
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}

/** Pinch: the new view from the old one, the two start points and the two current points. */
export function pinchView(view, s0, s1, p0, p1, limits = { min: 0.05, max: 12 }) {
  const d0 = Math.hypot(s1.x - s0.x, s1.y - s0.y) || 1;
  const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
  const scale = Math.max(limits.min, Math.min(limits.max, view.scale * (d1 / d0)));
  const c0 = { x: (s0.x + s1.x) / 2, y: (s0.y + s1.y) / 2 };
  const c1 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const doc = toDoc(view, c0.x, c0.y);
  return { scale, x: c1.x - doc.x * scale, y: c1.y - doc.y * scale };
}

/** The CSS filter of the light and color sliders (each -100..100, 0 is unchanged). */
export function filterOf(adj = {}) {
  const pct = (v) => Math.round(100 + Math.max(-100, Math.min(100, Number(v) || 0)));
  const parts = [];
  if (adj.brightness) parts.push(`brightness(${pct(adj.brightness)}%)`);
  if (adj.contrast) parts.push(`contrast(${pct(adj.contrast)}%)`);
  if (adj.saturation) parts.push(`saturate(${pct(adj.saturation)}%)`);
  if (adj.warmth) parts.push(`sepia(${Math.max(0, Math.round(Number(adj.warmth) || 0) / 2)}%)`);
  return parts.join(' ') || 'none';
}

export const COLORS = Object.freeze(['#ffffff', '#111111', '#e5675a', '#d9a54e', '#5fb88a', '#4f6bed', '#a46ad8']);

// ---------------------------------------------------------------- the editor UI

const MAX_SIDE = 2400;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('the picture could not be opened'));
    img.src = src;
  });
}

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c) n.append(c);
  return n;
}

/**
 * Opens the editor over the app. Resolves when it closes.
 * @param {{ src: string, t: (k: string, p?: object) => string, icon: (name: string) => SVGElement, haptic?: (k: string) => void,
 *   onShare?: (dataUrl: string) => void, onUse?: (dataUrl: string) => void, onAi?: (prompt: string) => Promise<string|null> }} o
 */
export async function openEditor(o) {
  const t = o.t;
  const img = await loadImage(o.src);
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  let doc = canvasOf(img.naturalWidth * k, img.naturalHeight * k);
  doc.getContext('2d').drawImage(img, 0, 0, doc.width, doc.height);
  const hist = createHistory(20);
  hist.reset(doc);

  let tool = 'draw';
  let color = COLORS[2];
  let size = 12;
  let adj = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 };
  let crop = null; // { x, y, w, h } in picture pixels
  let view = { scale: 1, x: 0, y: 0 };

  const view$ = el('canvas', { class: 'ed-canvas', 'aria-label': t('android.ed.canvas') });
  const stage = el('div', { class: 'ed-stage' }, view$);
  const btn = (icon, key, run, cls = '') => el('button', { type: 'button', class: `ed-b ${cls}`, 'aria-label': t(key), title: t(key), onclick: run }, o.icon(icon));
  const undoB = btn('undo', 'android.ed.undo', () => { doc = hist.undo(); paint(); sync(); });
  const redoB = btn('undo', 'android.ed.redo', () => { doc = hist.redo(); paint(); sync(); }, 'ed-flip');
  const top = el('header', { class: 'ed-top' },
    btn('close', 'android.ed.close', () => close()),
    el('span', { class: 'ed-grow' }), undoB, redoB,
    el('button', { type: 'button', class: 'ed-done', onclick: () => finish(), text: t('android.ed.done') }));
  const panel = el('div', { class: 'ed-panel' });
  const tabs = el('nav', { class: 'ed-tabs', role: 'tablist' });
  const TOOLS = [['draw', 'brush'], ['crop', 'image'], ['adjust', 'contrast'], ['turn', 'rotate']];
  if (o.onAi) TOOLS.push(['ai', 'sparkle']);
  for (const [id, icon] of TOOLS) {
    tabs.append(el('button', { type: 'button', role: 'tab', class: 'ed-tab', 'data-tool': id, onclick: () => setTool(id) }, o.icon(icon), el('span', { text: t(`android.ed.tool.${id}`) })));
  }
  const root = el('div', { class: 'ed', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('android.ed.title') }, top, stage, panel, tabs);
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add('in'));

  let done;
  const closed = new Promise((r) => { done = r; });
  function close() {
    root.classList.remove('in');
    setTimeout(() => root.remove(), 220);
    done();
  }
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  root.hiveBack = () => { if (crop) { crop = null; setTool('draw'); return true; } close(); return true; };

  function sync() {
    undoB.disabled = !hist.canUndo;
    redoB.disabled = !hist.canRedo;
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.tool === tool));
  }

  function commit(next) {
    doc = next;
    hist.push(doc);
    o.haptic?.('light');
    paint();
    sync();
  }

  /* ---------- painting the view ---------- */
  function resize() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    view$.width = Math.round(r.width * dpr);
    view$.height = Math.round(r.height * dpr);
    view$.style.width = `${r.width}px`;
    view$.style.height = `${r.height}px`;
    view = fitView(doc.width, doc.height, r.width, r.height);
    paint();
  }

  function paint() {
    const ctx = view$.getContext('2d');
    const dpr = view$.width / (parseFloat(view$.style.width) || view$.width);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, view$.width, view$.height);
    ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y);
    ctx.filter = tool === 'adjust' ? filterOf(adj) : 'none';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(doc, 0, 0);
    ctx.filter = 'none';
    if (crop) {
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.beginPath();
      ctx.rect(0, 0, doc.width, doc.height);
      ctx.rect(crop.x + crop.w, crop.y, -crop.w, crop.h);
      ctx.fill('evenodd');
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 / view.scale;
      ctx.strokeRect(crop.x, crop.y, crop.w, crop.h);
      ctx.lineWidth = 1 / view.scale;
      ctx.globalAlpha = 0.5;
      for (let i = 1; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(crop.x + (crop.w * i) / 3, crop.y); ctx.lineTo(crop.x + (crop.w * i) / 3, crop.y + crop.h);
        ctx.moveTo(crop.x, crop.y + (crop.h * i) / 3); ctx.lineTo(crop.x + crop.w, crop.y + (crop.h * i) / 3);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ---------- touch ---------- */
  const pts = new Map();
  let gesture = null; // { kind: 'pinch'|'draw'|'crop'|'pan', ... }
  const local = (e) => { const r = view$.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  view$.addEventListener('pointerdown', (e) => {
    view$.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, local(e));
    if (pts.size === 2) {
      // A second finger means zoom, not a stroke: drop the stroke the first finger started.
      if (gesture?.kind === 'draw') doc = gesture.keep;
      const [a, b] = [...pts.values()];
      gesture = { kind: 'pinch', view: { ...view }, a, b };
      return;
    }
    const p = toDoc(view, ...Object.values(local(e)));
    if (tool === 'draw') {
      const c = canvasOf(doc.width, doc.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(doc, 0, 0);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = size / view.scale;
      ctx.beginPath();
      ctx.arc(p.x, p.y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      gesture = { kind: 'draw', canvas: c, ctx, keep: doc };
      doc = c;
      paint();
    } else if (tool === 'crop') {
      gesture = { kind: 'crop', from: p };
    } else {
      gesture = { kind: 'pan', start: local(e), view: { ...view } };
    }
  });

  view$.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, local(e));
    if (!gesture) return;
    if (gesture.kind === 'pinch' && pts.size >= 2) {
      const [p0, p1] = [...pts.values()];
      view = pinchView(gesture.view, gesture.a, gesture.b, p0, p1);
      paint();
    } else if (gesture.kind === 'draw') {
      const p = toDoc(view, ...Object.values(local(e)));
      gesture.ctx.lineTo(p.x, p.y);
      gesture.ctx.stroke();
      gesture.ctx.beginPath();
      gesture.ctx.moveTo(p.x, p.y);
      paint();
    } else if (gesture.kind === 'crop') {
      crop = clampRect(gesture.from, toDoc(view, ...Object.values(local(e))), doc.width, doc.height);
      paint();
      applyCrop.disabled = false;
    } else if (gesture.kind === 'pan') {
      const p = local(e);
      view = { ...gesture.view, x: gesture.view.x + p.x - gesture.start.x, y: gesture.view.y + p.y - gesture.start.y };
      paint();
    }
  });

  const up = (e) => {
    pts.delete(e.pointerId);
    if (!gesture) return;
    if (gesture.kind === 'draw') {
      doc = gesture.keep;
      commit(gesture.canvas);
      gesture = null;
    } else if (gesture.kind === 'pinch') {
      if (pts.size === 0) gesture = null;
    } else {
      gesture = null;
    }
  };
  view$.addEventListener('pointerup', up);
  view$.addEventListener('pointercancel', up);

  /* ---------- tools ---------- */
  const applyCrop = el('button', { type: 'button', class: 'ed-btn ed-primary', text: t('android.ed.cropApply'), disabled: true, onclick: () => {
    if (!crop) return;
    const c = canvasOf(crop.w, crop.h);
    c.getContext('2d').drawImage(doc, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
    crop = null;
    commit(c);
    resize();
    applyCrop.disabled = true;
  } });

  function transform(kind) {
    const turn = kind === 'left' || kind === 'right';
    const c = canvasOf(turn ? doc.height : doc.width, turn ? doc.width : doc.height);
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    if (kind === 'left') ctx.rotate(-Math.PI / 2);
    if (kind === 'right') ctx.rotate(Math.PI / 2);
    if (kind === 'flipH') ctx.scale(-1, 1);
    if (kind === 'flipV') ctx.scale(1, -1);
    ctx.drawImage(doc, -doc.width / 2, -doc.height / 2);
    commit(c);
    resize();
  }

  function bakeAdjust() {
    if (!Object.values(adj).some(Boolean)) return;
    const c = canvasOf(doc.width, doc.height);
    const ctx = c.getContext('2d');
    ctx.filter = filterOf(adj);
    ctx.drawImage(doc, 0, 0);
    adj = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 };
    commit(c);
  }

  function setTool(next) {
    if (tool === 'adjust' && next !== 'adjust') bakeAdjust();
    if (next !== 'crop') crop = null;
    tool = next;
    o.haptic?.('select');
    panel.replaceChildren(...panelFor(next));
    paint();
    sync();
  }

  function slider(key) {
    const input = el('input', { type: 'range', min: '-100', max: '100', value: String(adj[key]), 'aria-label': t(`android.ed.adj.${key}`),
      oninput: () => { adj[key] = Number(input.value); paint(); } });
    return el('label', { class: 'ed-slider' }, el('span', { text: t(`android.ed.adj.${key}`) }), input);
  }

  function panelFor(id) {
    if (id === 'draw') {
      const sw = COLORS.map((c) => el('button', { type: 'button', class: `ed-swatch${c === color ? ' on' : ''}`, style: `--sw:${c}`, 'aria-label': c,
        onclick: (e) => { color = c; for (const s of e.currentTarget.parentNode.children) s.classList.toggle('on', s === e.currentTarget); o.haptic?.('select'); } }));
      const range = el('input', { type: 'range', min: '2', max: '64', value: String(size), 'aria-label': t('android.ed.size'), oninput: () => { size = Number(range.value); } });
      return [el('div', { class: 'ed-row' }, ...sw), el('label', { class: 'ed-slider' }, el('span', { text: t('android.ed.size') }), range), el('p', { class: 'ed-hint', text: t('android.ed.hint.draw') })];
    }
    if (id === 'crop') return [el('p', { class: 'ed-hint', text: t('android.ed.hint.crop') }), el('div', { class: 'ed-row' }, applyCrop)];
    if (id === 'adjust') {
      return [slider('brightness'), slider('contrast'), slider('saturation'), slider('warmth'),
        el('div', { class: 'ed-row' }, el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.reset'), onclick: () => { adj = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 }; setTool('adjust'); } }),
          el('button', { type: 'button', class: 'ed-btn ed-primary', text: t('android.ed.apply'), onclick: () => { bakeAdjust(); setTool('adjust'); } }))];
    }
    if (id === 'turn') {
      return [el('div', { class: 'ed-row' },
        el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.left'), onclick: () => transform('left') }),
        el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.right'), onclick: () => transform('right') }),
        el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.flipH'), onclick: () => transform('flipH') }),
        el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.flipV'), onclick: () => transform('flipV') }))];
    }
    if (id === 'ai') {
      const box = el('textarea', { class: 'ed-prompt', rows: '2', placeholder: t('android.ed.ai.ph') });
      const status = el('p', { class: 'ed-hint', text: t('android.ed.ai.hint') });
      const go = el('button', { type: 'button', class: 'ed-btn ed-primary', text: t('android.ed.ai.go'), onclick: async () => {
        const prompt = box.value.trim();
        if (!prompt) return;
        go.disabled = true;
        status.textContent = t('android.ed.ai.wait');
        try {
          const url = await o.onAi(prompt);
          if (url) {
            const im = await loadImage(url);
            const c = canvasOf(im.naturalWidth, im.naturalHeight);
            c.getContext('2d').drawImage(im, 0, 0);
            commit(c);
            resize();
            status.textContent = t('android.ed.ai.done');
          } else status.textContent = t('android.ed.ai.hint');
        } catch (err) {
          status.textContent = err?.message || t('android.ed.ai.failed');
        } finally {
          go.disabled = false;
        }
      } });
      return [box, status, el('div', { class: 'ed-row' }, go)];
    }
    return [];
  }

  function result() {
    bakeAdjust();
    return doc.toDataURL('image/jpeg', 0.9);
  }

  function finish() {
    const url = result();
    const sheet = el('div', { class: 'ed-sheet' },
      o.onUse ? el('button', { type: 'button', class: 'ed-btn ed-primary', text: t('android.ed.use'), onclick: () => { o.onUse(url); close(); } }) : null,
      o.onShare ? el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.share'), onclick: () => o.onShare(url) }) : null,
      el('button', { type: 'button', class: 'ed-btn', text: t('android.ed.keep'), onclick: () => sheet.remove() }));
    root.append(sheet);
  }

  const ro = new ResizeObserver(() => resize());
  ro.observe(stage);
  closed.then(() => ro.disconnect());
  setTool('draw');
  resize();
  return closed;
}
