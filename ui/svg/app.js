// The SVG studio window: drawings from words (an icon, a set of icons in one style, a logo, an illustration, a
// pattern, a chart, a diagram), pictures traced into vectors, and a vector editor (select, move, scale, rotate, pen
// with curves, shapes, text, fills, strokes, gradients, layers, align and distribute, snapping, artboards, boolean
// operations, edit by prompt, motion) with exports to SVG, PNG of any size, PDF, ICO, a favicon set and Lottie.
// The drawing code (src/svg/*.js) runs here, loaded from the engine; the engine runs the model and keeps the files.
import { h, icon, clear } from '../js/dom.js';
import { t } from '../js/i18n.js';
import * as net from '../js/net.js';
import { call } from '../js/panel.js';
import { openDialog } from '../js/dialog.js';
import { notify } from '../js/notify.js';

const NS = 'http://www.w3.org/2000/svg';
const LIBS = ['path', 'sanitize', 'optimize', 'trace', 'generate', 'animate', 'export'];
let libP = null;
/** { path, sanitize, optimize, trace, generate, animate, export } from the engine (tests set globalThis.hivedeskSvgLib). */
export function lib() {
  if (globalThis.hivedeskSvgLib) return Promise.resolve(globalThis.hivedeskSvgLib);
  if (!libP) {
    const get = (n) => import(/* @vite-ignore */ `/api/svg/lib/${n}.js`);
    libP = Promise.all(LIBS.map(get)).then((mods) => Object.fromEntries(LIBS.map((n, i) => [n, mods[i]]))).catch((e) => { libP = null; throw e; });
  }
  return libP;
}

const KINDS = ['icon', 'icons', 'logo', 'art', 'pattern', 'chart', 'diagram'];
const STYLES = ['line', 'bold', 'solid', 'duo'];
const SIZES = [['icon24', 24, 24], ['icon512', 512, 512], ['square', 1080, 1080], ['wide', 1920, 1080], ['story', 1080, 1920], ['a4', 794, 1123]];
const TOOLS = [['select', 'pointer', 'V'], ['pen', 'pen', 'P'], ['rect', 'square', 'R'], ['ellipse', 'circle', 'E'], ['line', 'line', 'L'], ['text', 'text', 'T'], ['hand', 'hand', 'H']];
const INHERIT = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'color', 'font-family', 'font-size', 'font-weight', 'opacity', 'style'];
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const META = new Set(['defs', 'style', 'title', 'desc', 'metadata']);
const FONT = 'Inter, system-ui, sans-serif';
const r2 = (v) => Math.round(v * 100) / 100;
const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v)); return e; };
const attrsOf = (e) => Object.fromEntries([...e.attributes].map((a) => [a.name, a.value]));
const safeName = (s) => String(s || 'drawing').replace(/[^\p{L}\p{N} ._()-]+/gu, '').trim().slice(0, 60) || 'drawing';
const pngOk = (b) => b && b.length > 8 && b[0] === 137 && b[1] === 80;

/** Saves bytes or text as a download. */
function saveBlob(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
/** An SVG drawn into PNG bytes at w x h. */
export async function svgToPng(svg, w, hh) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await (img.decode ? img.decode() : new Promise((ok, no) => { img.onload = ok; img.onerror = no; }));
    const c = h('canvas', { width: w, height: hh });
    c.getContext('2d').drawImage(img, 0, 0, w, hh);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}
function loadImage(src) { return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; }); }
/** Waits for an engine job (svg.done / svg.error), with a poll in case a live message was missed. */
function waitJob(jobId, onProgress) {
  return new Promise((ok, no) => {
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; off?.(); clearInterval(poll); fn(v); };
    const off = net.on('live', (f) => {
      if (f?.data?.jobId !== jobId) return;
      if (f.type === 'svg.progress') onProgress?.(f.data);
      if (f.type === 'svg.done') finish(ok, f.data.items || []);
      if (f.type === 'svg.error') finish(no, Object.assign(new Error(f.data.message || 'failed'), { code: f.data.code }));
    });
    const poll = setInterval(async () => {
      const j = await call('svg.job', { jobId }, { quiet: true });
      if (j?.state === 'done') finish(ok, j.items || []);
      else if (j?.state === 'error' || j?.state === 'unknown') finish(no, new Error('failed'));
    }, 4000);
  });
}

export function build(host, ctx, opts = {}) {
  const S = {
    L: null, tool: 'select', sel: [], layer: null, abs: [], view: { x: 0, y: 0, w: 100, h: 100 }, name: 'drawing', id: null,
    grid: false, gridSize: 8, snap: true, style: { fill: '#3b5b7a', stroke: 'none', sw: 2, fontSize: 32 }, motion: null,
    past: [], future: [], clip: null, tab: 'props', nid: 1
  };
  const root = h('div', { class: 'sv', tabindex: '-1' });
  host.append(root);
  let E = null; // the editor's elements while it is shown
  const chatApi = () => (opts.chat?.addAssistant ? opts.chat : window.hivedeskChat?.chat?.addAssistant ? window.hivedeskChat.chat : null);
  const fail = (err) => notify({ title: t('svg.failed'), body: String(err?.message || err || ''), tone: 'bad' });
  const ensure = async () => { S.L ||= await lib(); return S.L; };

  /* ---------- start page ---------- */
  function showStart() {
    E = null;
    clear(root);
    const recent = h('div', { class: 'sv-recent' }, h('p', { class: 'sv-muted', tx: 'svg.loading' }));
    const pick = h('input', { type: 'file', accept: '.svg,image/svg+xml', hidden: true, on: { change: async () => { const f = pick.files?.[0]; if (f) openText(await f.text(), f.name.replace(/\.svg$/i, '')); } } });
    const src = (key, ic, run) => h('button', { type: 'button', class: 'sv-src', on: { click: run } }, icon(ic), h('span', { class: 'sv-src-n', tx: `svg.src.${key}` }), h('span', { class: 'sv-muted', tx: `svg.src.${key}.d` }));
    root.append(h('div', { class: 'sv-home' },
      h('h2', { tx: 'svg.title' }), h('p', { class: 'sv-muted', tx: 'svg.intro' }),
      h('div', { class: 'sv-srcs' },
        src('new', 'plus', () => newDialog()),
        src('icon', 'pen', () => generateDialog({ kind: 'icon' })),
        src('icons', 'layers', () => generateDialog({ kind: 'icons' })),
        src('logo', 'star', () => generateDialog({ kind: 'logo' })),
        src('art', 'image', () => generateDialog({ kind: 'art' })),
        src('trace', 'wand', () => traceDialog({})),
        src('pattern', 'table', () => generateDialog({ kind: 'pattern' })),
        src('chart', 'chart', () => generateDialog({ kind: 'chart' })),
        src('diagram', 'branch', () => generateDialog({ kind: 'diagram' })),
        src('open', 'folder', () => pick.click())),
      pick, h('h3', { tx: 'svg.recent' }), recent));
    root.addEventListener('dragover', (e) => e.preventDefault());
    root.ondrop = async (e) => {
      e.preventDefault();
      const f = [...(e.dataTransfer?.files || [])][0];
      if (!f) return;
      if (/svg/.test(f.type) || /\.svg$/i.test(f.name)) openText(await f.text(), f.name.replace(/\.svg$/i, ''));
      else if (/^image\//.test(f.type)) traceDialog({ file: f });
    };
    call('svg.list', {}, { quiet: true }).then((r) => {
      clear(recent);
      const items = (r?.items || []).slice(0, 30);
      if (!items.length) { recent.append(h('p', { class: 'sv-muted', tx: 'svg.none' })); return; }
      for (const it of items) {
        recent.append(h('div', { class: 'sv-rec' },
          h('button', { type: 'button', class: 'sv-rec-i', 'aria-label': it.name, on: { click: () => openSaved(it.id) } }, h('img', { src: net.withToken(it.url), alt: '', loading: 'lazy' })),
          h('span', { class: 'sv-rec-n', text: it.name }),
          h('div', { class: 'sv-rec-a' },
            h('button', { type: 'button', class: 'ibtn', ta: 'svg.open', tip: 'svg.open', on: { click: () => openSaved(it.id) } }, icon('writer')),
            h('button', { type: 'button', class: 'ibtn', ta: 'svg.remove', tip: 'svg.remove', on: { click: async () => { await call('svg.remove', { id: it.id }); showStart(); } } }, icon('trash')))));
      }
    });
  }
  async function openSaved(id) {
    const r = await call('svg.open', { id });
    if (r?.svg) { openText(r.svg, r.name); S.id = r.id; }
  }

  /* ---------- dialogs: new, generate, trace ---------- */
  function newDialog() {
    let pickW = 512, pickH = 512;
    const w = h('input', { type: 'number', min: 1, max: 20000, value: 512 }), hh = h('input', { type: 'number', min: 1, max: 20000, value: 512 });
    const presets = h('div', { class: 'sv-grid' }, ...SIZES.map(([k, a, b]) => h('button', { type: 'button', class: 'sv-chip', on: { click: () => { pickW = a; pickH = b; w.value = a; hh.value = b; } } }, h('span', { tx: `svg.size.${k}` }), h('span', { class: 'sv-muted', text: `${a} x ${b}` }))));
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => { pickW = Number(w.value) || pickW; pickH = Number(hh.value) || pickH; dlg.close(); openText(`<svg xmlns="${NS}" viewBox="0 0 ${pickW} ${pickH}"></svg>`, t('svg.untitled')); } } }, h('span', { tx: 'svg.create' }));
    const body = h('div', { class: 'sv-dlg' }, presets, h('div', { class: 'sv-row' }, h('label', { class: 'sv-field' }, h('span', { tx: 'svg.width' }), w), h('label', { class: 'sv-field' }, h('span', { tx: 'svg.height' }), hh)), h('div', { class: 'sv-row sv-end' }, go));
    const dlg = openDialog({ titleKey: 'svg.src.new', body });
  }

  function generateDialog({ kind = 'icon', prompt = '', auto = false } = {}) {
    const kindSel = h('select', {}, ...KINDS.map((k) => h('option', { value: k, selected: k === kind, text: t(`svg.kind.${k}`) })));
    kindSel.value = kind;
    const styleSel = h('select', {}, ...STYLES.map((s) => h('option', { value: s, text: t(`svg.style.${s}`) })));
    const count = h('input', { type: 'number', min: 2, max: 16, value: 8 });
    const area = h('textarea', { class: 'sv-prompt', rows: 3, value: prompt, attrs: { 'data-autofocus': true } });
    const hint = h('p', { class: 'sv-muted' });
    const status = h('p', { class: 'sv-muted', hidden: true, attrs: { 'aria-live': 'polite' } });
    const results = h('div', { class: 'sv-results' });
    const styleF = h('label', { class: 'sv-field' }, h('span', { tx: 'svg.style' }), styleSel), countF = h('label', { class: 'sv-field' }, h('span', { tx: 'svg.count' }), count);
    const sync = () => {
      const k = kindSel.value;
      styleF.hidden = !['icon', 'icons'].includes(k); countF.hidden = k !== 'icons';
      area.placeholder = t(`svg.ph.${k}`); hint.textContent = t(`svg.hint.${k}`);
    };
    kindSel.addEventListener('change', sync);
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => run() } }, icon('sparkle'), h('span', { tx: 'svg.make' }));
    const body = h('div', { class: 'sv-dlg sv-dlg-wide' },
      h('div', { class: 'sv-row' }, h('label', { class: 'sv-field' }, h('span', { tx: 'svg.kind' }), kindSel), styleF, countF),
      area, hint, h('div', { class: 'sv-row sv-end' }, go), status, results);
    const dlg = openDialog({ titleKey: 'svg.gen.title', body, wide: true });
    sync();
    async function run() {
      const text = area.value.trim();
      if (!text) { area.focus(); return; }
      go.disabled = true; status.hidden = false; status.textContent = t('svg.working'); clear(results);
      const k = kindSel.value;
      try {
        const r = await call('svg.generate', { kind: k, prompt: text, style: styleSel.value, count: Number(count.value) }, { timeout: 180000, quiet: true });
        if (!r) throw new Error(t('svg.failed'));
        if (r.refused) { status.textContent = r.key ? t(r.key) : r.message; return; }
        if (r.needsModel) { status.textContent = t('svg.needModel'); return; }
        if (r.needsData) { status.textContent = t(`svg.needData.${k}`); return; }
        if (r.svg) { dlg.close(); openText(r.svg, text.slice(0, 40)); return; }
        const items = await waitJob(r.jobId, (p) => { status.textContent = t('svg.drawing', { n: p.done, count: p.count }); if (p.item?.svg) results.append(card(p.item)); });
        const good = items.filter((x) => x.svg);
        if (!good.length) { status.textContent = t('svg.noSvg'); return; }
        if (k !== 'icons') { dlg.close(); openText(good[0].svg, text.slice(0, 40)); return; }
        status.textContent = t('svg.setDone', { n: good.length });
        clear(results);
        for (const it of good) results.append(card(it));
        results.append(h('div', { class: 'sv-row sv-end sv-span' },
          h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => saveAll(good) } }, icon('save'), h('span', { tx: 'svg.saveAll' })),
          h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => zipAll(good, text) } }, icon('download'), h('span', { tx: 'svg.zipAll' }))));
      } catch (err) { status.textContent = err.code === 'no_model' ? t('svg.needModel') : `${t('svg.failed')} ${err.message || ''}`.trim(); } finally { go.disabled = false; }
    }
    const card = (it) => h('div', { class: 'sv-card' },
      h('div', { class: 'sv-card-i', html: it.svg }), h('span', { class: 'sv-rec-n', text: it.name }),
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { dlg.close(); openText(it.svg, it.name); } } }, h('span', { tx: 'svg.edit' })));
    async function saveAll(items) {
      for (const it of items) await call('svg.save', { name: it.name, svg: it.svg }, { quiet: true });
      notify({ title: t('svg.savedN', { n: items.length }), tone: 'good' });
    }
    async function zipAll(items, title) {
      const L = await ensure();
      const used = new Set();
      const files = items.map((it) => { let n = safeName(it.name).replace(/\s+/g, '-').toLowerCase(); while (used.has(n)) n += '-2'; used.add(n); return { name: `${n}.svg`, data: L.optimize.optimizeSvg(it.svg).svg }; });
      saveBlob(`${safeName(title)}.zip`, L.export.zipStore(files), 'application/zip');
    }
    if (auto && prompt) run();
  }

  function traceDialog({ file = null, src = null } = {}) {
    const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, on: { change: () => { if (pick.files?.[0]) load(pick.files[0]); } } });
    const mode = h('select', {}, h('option', { value: 'color', text: t('svg.trace.color') }), h('option', { value: 'bw', text: t('svg.trace.bw') }));
    const colors = h('input', { type: 'range', min: 2, max: 16, value: 6 });
    const detail = h('input', { type: 'range', min: 1, max: 10, value: 6 });
    const smooth = h('input', { type: 'range', min: 1, max: 10, value: 5 });
    const specks = h('input', { type: 'range', min: 0, max: 10, value: 3 });
    const thr = h('input', { type: 'range', min: 20, max: 235, value: 128 });
    const bg = h('input', { type: 'checkbox', checked: true });
    const before = h('div', { class: 'sv-trace-a' }), after = h('div', { class: 'sv-trace-b' });
    const info = h('p', { class: 'sv-muted', attrs: { 'aria-live': 'polite' } });
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', disabled: true, on: { click: () => { if (last) { dlg.close(); openText(last.svg, name); } } } }, h('span', { tx: 'svg.trace.open' }));
    const f = (key, input) => h('label', { class: 'sv-field' }, h('span', { tx: key }), input);
    const thrF = f('svg.trace.threshold', thr), colorsF = f('svg.trace.colors', colors), bgF = h('label', { class: 'sv-field sv-check' }, bg, h('span', { tx: 'svg.trace.bg' }));
    const body = h('div', { class: 'sv-dlg sv-dlg-wide' },
      h('div', { class: 'sv-row' }, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => pick.click() } }, icon('upload'), h('span', { tx: 'svg.trace.pick' })), pick),
      h('div', { class: 'sv-trace' }, before, after),
      h('div', { class: 'sv-grid' }, f('svg.trace.mode', mode), colorsF, thrF, f('svg.trace.detail', detail), f('svg.trace.smooth', smooth), f('svg.trace.specks', specks), bgF),
      info, h('div', { class: 'sv-row sv-end' }, go));
    const dlg = openDialog({ titleKey: 'svg.src.trace', body, wide: true });
    let px = null, W = 0, H = 0, last = null, name = 'trace', timer = 0;
    const sync = () => { thrF.hidden = mode.value !== 'bw'; colorsF.hidden = bgF.hidden = mode.value === 'bw'; };
    for (const i of [mode, colors, detail, smooth, specks, thr, bg]) i.addEventListener('input', () => { sync(); clearTimeout(timer); timer = setTimeout(run, 180); });
    sync();
    async function load(fileOrUrl) {
      try {
        const url = typeof fileOrUrl === 'string' ? fileOrUrl : URL.createObjectURL(fileOrUrl);
        if (typeof fileOrUrl !== 'string') name = fileOrUrl.name.replace(/\.[^.]+$/, '');
        const img = await loadImage(url);
        const k = Math.min(1, 720 / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
        W = Math.max(2, Math.round((img.naturalWidth || img.width) * k)); H = Math.max(2, Math.round((img.naturalHeight || img.height) * k));
        const c = h('canvas', { width: W, height: H });
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, W, H);
        px = g.getImageData(0, 0, W, H).data;
        clear(before).append(h('img', { src: url, alt: '' }));
        run();
      } catch (err) { info.textContent = t('svg.trace.bad'); }
    }
    async function run() {
      if (!px) return;
      const L = await ensure();
      info.textContent = t('svg.working');
      await new Promise((r) => setTimeout(r, 0));
      last = L.trace.traceImage(px, W, H, { mode: mode.value, colors: Number(colors.value), threshold: Number(thr.value), eps: 0.3 + (10 - Number(detail.value)) * 0.25, corner: 30 + Number(smooth.value) * 8, minArea: Math.round(((Number(specks.value) ** 2) * W * H) / 40000) + 1, background: bg.checked });
      clear(after).append(h('div', { class: 'sv-card-i', html: last.svg }));
      info.textContent = t('svg.trace.info', { n: last.layers.length, kb: Math.max(1, Math.round(last.svg.length / 1024)) });
      go.disabled = false;
    }
    if (file) load(file); else if (src) load(src);
  }

  /* ---------- the document ---------- */
  function openText(text, name) {
    ensure().then((L) => {
      let clean;
      try { clean = L.sanitize.sanitizeSvg(text, { bbox: (tree) => treeBox(L, tree) }); } catch (err) { fail(t('svg.badFile')); return; }
      S.name = name || S.name; S.id = null; S.past = []; S.future = []; S.motion = null;
      showEditor();
      setDoc(clean.svg);
      fit();
      if (clean.warnings.length) notify({ title: t('svg.cleaned'), body: t('svg.cleanedBody'), tone: 'info' });
    }).catch(fail);
  }
  function treeBox(L, tree) {
    const all = [];
    const walk = (n, m) => {
      const mm = n.attrs?.transform ? L.path.multiply(m, L.path.parseTransform(n.attrs.transform)) : m;
      const d = n.tag && L.path.shapeToPath(n.tag, n.attrs || {});
      if (d) all.push(...L.path.transformPath(L.path.parsePath(d), mm));
      for (const c of n.children || []) if (c.tag && c.tag !== 'defs') walk(c, mm);
    };
    walk(tree, L.path.IDENTITY);
    return L.path.pathBBox(all);
  }

  /** Puts SVG text in the editor: root paint goes onto the layers, loose elements into a layer. */
  function setDoc(svgText) {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const src = doc.documentElement;
    if (!src || src.nodeName.toLowerCase() !== 'svg') throw new Error('bad svg');
    const C = E.content;
    clear(C);
    const vb = (src.getAttribute('viewBox') || '0 0 100 100').split(/[\s,]+/).map(Number);
    S.abs = parseArtboards(src.getAttribute('data-artboards')) || [{ name: t('svg.artboardN', { n: 1 }), x: vb[0], y: vb[1], w: vb[2], h: vb[3] }];
    S.motion = parseMotion(src.getAttribute('data-motion'));
    const paint = {};
    for (const k of INHERIT) if (src.getAttribute(k) != null) paint[k] = src.getAttribute(k);
    let loose = null;
    for (const node of [...src.childNodes]) {
      if (node.nodeType !== 1) continue;
      const n = document.importNode(node, true);
      if (META.has(n.nodeName)) { C.append(n); continue; }
      if (n.nodeName === 'g' && n.hasAttribute('data-layer')) { for (const [k, v] of Object.entries(paint)) if (!n.hasAttribute(k)) n.setAttribute(k, v); C.append(n); loose = null; continue; }
      if (!loose) { loose = el('g', { 'data-layer': t('svg.layerN', { n: layers().length + 1 }), ...paint }); C.append(loose); }
      loose.append(n);
    }
    if (!layers().length) C.append(el('g', { 'data-layer': t('svg.layerN', { n: 1 }), ...paint }));
    // every object gets an id the editor can find it by
    for (const e of C.querySelectorAll('*')) if (!e.id && !['stop', 'tspan', 'animate', 'animateTransform', 'set'].includes(e.nodeName) && !META.has(e.nodeName) && e.closest('defs') == null) e.id = `e${S.nid++}`;
    S.layer = layers()[layers().length - 1];
    S.sel = [];
    paint_();
  }
  const parseArtboards = (s) => { if (!s) return null; const out = String(s).split(';').map((p) => p.split('|')).filter((p) => p.length === 5).map(([name, x, y, w, hh]) => ({ name, x: +x, y: +y, w: +w, h: +hh })).filter((a) => a.w > 0 && a.h > 0); return out.length ? out : null; };
  const parseMotion = (s) => { if (!s) return null; const [motion, mode, seconds, loop, target] = String(s).split('|'); return motion ? { motion, mode: mode || 'css', seconds: Number(seconds) || 2, loop: loop !== '0', target: target || '' } : null; };
  const layers = () => (E ? [...E.content.children].filter((c) => c.nodeName === 'g' && c.hasAttribute('data-layer')) : []);
  const union = (boxes) => { const b = boxes.filter(Boolean); if (!b.length) return null; const x = Math.min(...b.map((q) => q.x)), y = Math.min(...b.map((q) => q.y)); return { x, y, w: Math.max(...b.map((q) => q.x + q.w)) - x, h: Math.max(...b.map((q) => q.y + q.h)) - y }; };
  const docBox = () => union(S.abs);

  /** The SVG text of the document (an artboard's area, or all of them). */
  function serialize({ artboard = null, editor = true } = {}) {
    const b = artboard || docBox();
    const r = el('svg', { xmlns: NS, viewBox: [b.x, b.y, b.w, b.h].map(r2).join(' ') });
    if (editor) {
      r.setAttribute('data-artboards', S.abs.map((a) => [a.name.replace(/[|;]/g, ' '), r2(a.x), r2(a.y), r2(a.w), r2(a.h)].join('|')).join(';'));
      if (S.motion) r.setAttribute('data-motion', [S.motion.motion, S.motion.mode, S.motion.seconds, S.motion.loop ? 1 : 0, S.motion.target || ''].join('|'));
    }
    for (const c of E.content.childNodes) r.append(c.cloneNode(true));
    if (!editor) {
      for (const e of r.querySelectorAll('[data-hidden]')) e.remove();
      for (const e of r.querySelectorAll('[data-layer], [data-locked], [data-name]')) for (const k of ['data-layer', 'data-locked', 'data-name']) e.removeAttribute(k);
    }
    return new XMLSerializer().serializeToString(r);
  }

  /* ---------- history ---------- */
  let pending = null;
  const begin = () => { if (!pending) pending = serialize(); };
  function commit() {
    if (!pending) return;
    const now = serialize();
    if (now !== pending) { S.past.push(pending); if (S.past.length > 100) S.past.shift(); S.future = []; }
    pending = null;
    paint_();
  }
  const change = (fn) => { begin(); fn(); commit(); };
  function restore(text) {
    const keep = S.sel.map((e) => e.id), lay = S.layer?.getAttribute('data-layer');
    setDoc(text);
    S.sel = keep.map((id) => E.content.querySelector(`#${CSS.escape(id)}`)).filter(Boolean);
    S.layer = layers().find((l) => l.getAttribute('data-layer') === lay) || S.layer;
    paint_();
  }
  function undo() { if (!S.past.length) return; S.future.push(serialize()); restore(S.past.pop()); }
  function redo() { if (!S.future.length) return; S.past.push(serialize()); restore(S.future.pop()); }

  /* ---------- geometry ---------- */
  const P = () => S.L.path;
  const matOf = (e) => (e.getAttribute?.('transform') ? P().parseTransform(e.getAttribute('transform')) : P().IDENTITY);
  /** The transform from an element's own space to the document (its ancestors' transforms only). */
  function parentCTM(e) {
    const chain = [];
    for (let p = e.parentNode; p && p !== E.content; p = p.parentNode) chain.unshift(p);
    return chain.reduce((m, p) => P().multiply(m, matOf(p)), P().IDENTITY);
  }
  const ctm = (e) => P().multiply(parentCTM(e), matOf(e));
  function boxOf(e, m = null) {
    m ||= parentCTM(e);
    const mm = P().multiply(m, matOf(e));
    const tag = e.nodeName;
    if (tag === 'g' || tag === 'a' || tag === 'switch') return union([...e.children].filter((c) => !META.has(c.nodeName) && !c.hasAttribute('data-hidden')).map((c) => boxOf(c, mm)));
    if (SHAPES.has(tag)) {
      const d = P().shapeToPath(tag, attrsOf(e));
      return d ? P().pathBBox(P().transformPath(P().parsePath(d), mm)) : null;
    }
    let rect = null;
    if (tag === 'text') {
      const fs = parseFloat(e.getAttribute('font-size') || getInherited(e, 'font-size')) || 16;
      const lines = [...e.querySelectorAll('tspan')].length || 1;
      const len = Math.max(...(e.querySelectorAll('tspan').length ? [...e.querySelectorAll('tspan')].map((s) => s.textContent.length) : [e.textContent.length]), 1);
      const w = len * fs * 0.56, x = parseFloat(e.getAttribute('x')) || 0, y = parseFloat(e.getAttribute('y')) || 0;
      const anchor = e.getAttribute('text-anchor');
      rect = { x: x - (anchor === 'middle' ? w / 2 : anchor === 'end' ? w : 0), y: y - fs * 0.82, w, h: fs * (1 + (lines - 1) * 1.2) };
    } else if (tag === 'image' || tag === 'use' || tag === 'foreignObject') {
      const w = parseFloat(e.getAttribute('width')), hh = parseFloat(e.getAttribute('height'));
      if (w > 0 && hh > 0) rect = { x: parseFloat(e.getAttribute('x')) || 0, y: parseFloat(e.getAttribute('y')) || 0, w, h: hh };
      else if (tag === 'use') { const ref = E.content.querySelector((e.getAttribute('href') || e.getAttribute('xlink:href') || '#x').replace(/^#(.+)$/, (m, id) => `#${CSS.escape(id)}`)); if (ref) return boxOf(ref, P().multiply(mm, [1, 0, 0, 1, parseFloat(e.getAttribute('x')) || 0, parseFloat(e.getAttribute('y')) || 0])); }
    }
    if (!rect) return null;
    return P().pathBBox(P().transformPath(P().parsePath(`M${rect.x} ${rect.y}H${rect.x + rect.w}V${rect.y + rect.h}H${rect.x}Z`), mm));
  }
  function getInherited(e, k) { for (let p = e; p && p !== E.content; p = p.parentNode) { const v = p.getAttribute?.(k) ?? styleProp(p, k); if (v != null && v !== '') return v; } return null; }
  function styleProp(e, k) { const m = new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`).exec(e.getAttribute?.('style') || ''); return m ? m[1].trim() : null; }
  /** Applies a document space transform T to an element (kept as its own transform attribute). */
  function applyDoc(e, T, base = null) {
    const Pm = parentCTM(e);
    const local = base || matOf(e);
    const next = P().multiply(P().multiply(P().invert(Pm), P().multiply(T, Pm)), local);
    const s = P().matrixString(next);
    if (s) e.setAttribute('transform', s); else e.removeAttribute('transform');
  }
  const objects = () => layers().flatMap((l) => [...l.children].filter((c) => !META.has(c.nodeName)));
  const visibleObjects = () => layers().filter((l) => !l.hasAttribute('data-hidden')).flatMap((l) => [...l.children].filter((c) => !META.has(c.nodeName) && !c.hasAttribute('data-hidden')));
  const selBox = () => union(S.sel.map((e) => boxOf(e)));
  const isLocked = (e) => !!e.closest('[data-locked]');
  /** The object under a pointer target: the child of a layer it sits in. */
  function objectOf(target) {
    let n = target;
    while (n && n.parentNode && !(n.parentNode.nodeName === 'g' && n.parentNode.hasAttribute?.('data-layer') && n.parentNode.parentNode === E.content)) n = n.parentNode;
    return n && n.parentNode && E.content.contains(n) ? n : null;
  }
  /** An element's outline in document coordinates (path data), for boolean operations. */
  function docPath(e) {
    const out = [];
    const walk = (n, m) => {
      const mm = P().multiply(m, matOf(n));
      if (SHAPES.has(n.nodeName)) { const d = P().shapeToPath(n.nodeName, attrsOf(n)); if (d) out.push(P().serializePath(P().transformPath(P().parsePath(d), mm), 3)); }
      for (const c of n.children) if (!META.has(c.nodeName)) walk(c, mm);
    };
    walk(e, parentCTM(e));
    return out.join('');
  }

  /* ---------- editor shell ---------- */
  function showEditor() {
    clear(root);
    const content = el('g', { class: 'sv-doc' });
    const boards = el('g', { class: 'sv-boards' });
    const grid = el('g', { class: 'sv-gridl' });
    const ov = el('g', { class: 'sv-ov' });
    const canvas = el('svg', { class: 'sv-canvas', preserveAspectRatio: 'xMidYMid meet', role: 'img' });
    canvas.setAttribute('aria-label', t('svg.canvas'));
    canvas.append(boards, grid, content, ov);
    const tools = h('div', { class: 'sv-tools', role: 'toolbar', 'aria-label': t('svg.tools') }, ...TOOLS.map(([id, ic, key]) => h('button', { type: 'button', class: 'ibtn sv-tool', dataset: { tool: id }, ta: `svg.tool.${id}`, tip: `svg.tool.${id}`, kb: key, on: { click: () => setTool(id) } }, icon(ic))));
    const zoomL = h('span', { class: 'sv-zoom' });
    const nameIn = h('input', { class: 'sv-name', value: S.name, 'aria-label': t('svg.name'), on: { change: () => { S.name = safeName(nameIn.value); } } });
    const motionB = h('span', { class: 'sv-badge', hidden: true });
    const bar = h('div', { class: 'sv-bar' },
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.home', tip: 'svg.home', on: { click: () => showStart() } }, icon('chevronL')), nameIn,
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.undo', tip: 'svg.undo', kb: 'Ctrl+Z', on: { click: undo } }, icon('undo')),
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.redo', tip: 'svg.redo', kb: 'Ctrl+Y', on: { click: redo } }, icon('redo')),
      h('span', { class: 'sv-sp' }),
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.zoomOut', tip: 'svg.zoomOut', kb: '-', on: { click: () => zoomBy(1.25) } }, h('span', { class: 'sv-pm', text: '-' })), zoomL,
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.zoomIn', tip: 'svg.zoomIn', kb: '+', on: { click: () => zoomBy(0.8) } }, icon('plus')),
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.fit', tip: 'svg.fit', kb: '0', on: { click: () => fit() } }, icon('fullscreen')),
      h('span', { class: 'sv-sp' }), motionB,
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => promptEditDialog() } }, icon('wand'), h('span', { class: 'sv-hide-s', tx: 'svg.byPrompt' })),
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => animateDialog() } }, icon('play'), h('span', { class: 'sv-hide-s', tx: 'svg.animate' })),
      h('button', { type: 'button', class: 'ibtn', ta: 'svg.save', tip: 'svg.save', kb: 'Ctrl+S', on: { click: () => saveDoc() } }, icon('save')),
      h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => exportDialog() } }, icon('download'), h('span', { tx: 'svg.export' })));
    const side = h('div', { class: 'sv-side' });
    const tabs = h('div', { class: 'sv-tabs', role: 'tablist' },
      ...['props', 'layers', 'doc'].map((k) => h('button', { type: 'button', role: 'tab', class: 'sv-tab', dataset: { tab: k }, tx: `svg.tab.${k}`, on: { click: () => { S.tab = k; paintSide(); } } })));
    const stage = h('div', { class: 'sv-stage' }, canvas);
    root.append(h('div', { class: 'sv-ed' }, bar, h('div', { class: 'sv-main' }, tools, stage, h('div', { class: 'sv-panel' }, tabs, side))));
    E = { content, boards, grid, ov, canvas, stage, side, tabs, tools, zoomL, nameIn, motionB };
    wire();
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (E) setView(S.view); }).observe(stage);
  }
  function setTool(id) {
    finishPen();
    S.tool = id;
    for (const b of E.tools.children) b.classList.toggle('on', b.dataset.tool === id);
    E.canvas.dataset.tool = id;
  }

  /* ---------- view ---------- */
  const rectOf = () => E.canvas.getBoundingClientRect();
  function scale() { const r = rectOf(); return Math.min(r.width / S.view.w, r.height / S.view.h) || 1; }
  function toDoc(e) {
    const r = rectOf(), s = scale();
    const ox = (r.width - S.view.w * s) / 2, oy = (r.height - S.view.h * s) / 2;
    return [S.view.x + (e.clientX - r.left - ox) / s, S.view.y + (e.clientY - r.top - oy) / s];
  }
  function setView(v) {
    S.view = { ...v };
    E.canvas.setAttribute('viewBox', [v.x, v.y, v.w, v.h].map(r2).join(' '));
    const r = rectOf();
    const pct = r.width ? Math.round(scale() * 100) : 100;
    E.zoomL.textContent = `${pct}%`;
    paintOverlay();
    paintGrid();
  }
  function fit() {
    const b = docBox() || { x: 0, y: 0, w: 100, h: 100 };
    const pad = Math.max(b.w, b.h) * 0.08;
    setView({ x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 });
  }
  function zoomBy(k, at = null) {
    const v = S.view;
    const [cx, cy] = at || [v.x + v.w / 2, v.y + v.h / 2];
    const w = Math.max(0.5, Math.min(200000, v.w * k)), hh = w * (v.h / v.w);
    setView({ x: cx - ((cx - v.x) * w) / v.w, y: cy - ((cy - v.y) * hh) / v.h, w, h: hh });
  }

  /* ---------- painting ---------- */
  function paint_() {
    if (!E) return;
    S.sel = S.sel.filter((e) => E.content.contains(e));
    if (!layers().includes(S.layer)) S.layer = layers()[layers().length - 1];
    clear(E.boards);
    for (const a of S.abs) {
      E.boards.append(el('rect', { class: 'sv-board', x: a.x, y: a.y, width: a.w, height: a.h }));
    }
    for (const l of layers()) { if (l.hasAttribute('data-hidden')) l.setAttribute('display', 'none'); else if (l.getAttribute('display') === 'none') l.removeAttribute('display'); }
    E.motionB.hidden = !S.motion;
    if (S.motion) E.motionB.textContent = t('svg.motionOn', { motion: t(`svg.motion.${S.motion.motion}`) });
    paintOverlay();
    paintGrid();
    paintSide();
  }
  function paintGrid() {
    if (!E) return;
    clear(E.grid);
    if (!S.grid) return;
    const s = scale(), g = S.gridSize;
    if (g * s < 4) return;
    const v = S.view, d = [];
    for (let x = Math.ceil(v.x / g) * g; x <= v.x + v.w; x += g) d.push(`M${r2(x)} ${r2(v.y)}V${r2(v.y + v.h)}`);
    for (let y = Math.ceil(v.y / g) * g; y <= v.y + v.h; y += g) d.push(`M${r2(v.x)} ${r2(y)}H${r2(v.x + v.w)}`);
    E.grid.append(el('path', { d: d.join(''), 'vector-effect': 'non-scaling-stroke' }));
  }
  function paintOverlay(guides = []) {
    if (!E) return;
    clear(E.ov);
    const s = scale(), hs = 8 / s;
    for (const a of S.abs) E.ov.append(Object.assign(el('text', { class: 'sv-ab-l', x: a.x, y: a.y - 6 / s, 'font-size': 11 / s }), { textContent: a.name }));
    for (const g of guides) E.ov.append(el('path', { class: 'sv-guide', d: g, 'vector-effect': 'non-scaling-stroke' }));
    if (S.pen) paintPen();
    if (!S.sel.length) return;
    for (const e of S.sel) { const b = boxOf(e); if (b) E.ov.append(el('rect', { class: 'sv-sel1', x: b.x, y: b.y, width: b.w, height: b.h, 'vector-effect': 'non-scaling-stroke' })); }
    const b = selBox();
    if (!b || S.tool !== 'select') return;
    E.ov.append(el('rect', { class: 'sv-selb', x: b.x, y: b.y, width: b.w, height: b.h, 'vector-effect': 'non-scaling-stroke' }));
    const xs = { w: b.x, c: b.x + b.w / 2, e: b.x + b.w }, ys = { n: b.y, m: b.y + b.h / 2, s: b.y + b.h };
    for (const [k, x, y] of [['nw', xs.w, ys.n], ['n', xs.c, ys.n], ['ne', xs.e, ys.n], ['e', xs.e, ys.m], ['se', xs.e, ys.s], ['s', xs.c, ys.s], ['sw', xs.w, ys.s], ['w', xs.w, ys.m]]) {
      E.ov.append(el('rect', { class: `sv-h sv-h-${k}`, 'data-h': k, x: x - hs / 2, y: y - hs / 2, width: hs, height: hs, 'vector-effect': 'non-scaling-stroke' }));
    }
    E.ov.append(el('path', { class: 'sv-selb', d: `M${xs.c} ${ys.n}V${ys.n - 22 / s}`, 'vector-effect': 'non-scaling-stroke' }));
    E.ov.append(el('circle', { class: 'sv-h sv-rot', 'data-h': 'rot', cx: xs.c, cy: ys.n - 22 / s, r: 5 / s, 'vector-effect': 'non-scaling-stroke' }));
  }

  /* ---------- pointer ---------- */
  let drag = null, spaceDown = false;
  function wire() {
    const C = E.canvas;
    C.addEventListener('pointerdown', down);
    C.addEventListener('pointermove', move);
    C.addEventListener('pointerup', up);
    C.addEventListener('pointercancel', up);
    C.addEventListener('dblclick', (e) => {
      if (S.tool === 'pen') { finishPen(); return; }
      const o = objectOf(e.target);
      if (o?.nodeName === 'text') textDialog(o);
    });
    C.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(e.deltaY * 0.0025 * (e.deltaMode === 1 ? 16 : 1)), toDoc(e));
      else { const s = scale(); setView({ ...S.view, x: S.view.x + (e.shiftKey ? e.deltaY : e.deltaX) / s, y: S.view.y + (e.shiftKey ? 0 : e.deltaY) / s }); }
    }, { passive: false });
    root.addEventListener('keydown', keys);
    root.addEventListener('keyup', (e) => { if (e.key === ' ') spaceDown = false; });
  }
  const snapV = (v) => (S.grid ? Math.round(v / S.gridSize) * S.gridSize : v);
  function down(e) {
    if (e.button === 2) return;
    root.focus({ preventScroll: true });
    const [x, y] = toDoc(e);
    E.canvas.setPointerCapture?.(e.pointerId);
    if (S.tool === 'hand' || spaceDown || e.button === 1) { drag = { kind: 'pan', cx: e.clientX, cy: e.clientY, v: { ...S.view } }; return; }
    if (S.tool === 'pen') return penDown(snapV(x), snapV(y));
    if (S.tool === 'text') { textDialog(null, snapV(x), snapV(y)); return; }
    if (['rect', 'ellipse', 'line'].includes(S.tool)) {
      if (!S.layer || isLocked(S.layer)) { notify({ title: t('svg.layerLocked'), tone: 'info' }); return; }
      begin();
      const st = S.style;
      const a = S.tool === 'line' ? { stroke: st.stroke === 'none' ? '#1f2937' : st.stroke, 'stroke-width': st.sw || 2, 'stroke-linecap': 'round', fill: 'none' } : { fill: st.fill, stroke: st.stroke === 'none' ? null : st.stroke, 'stroke-width': st.stroke === 'none' ? null : st.sw };
      const node = el(S.tool, { id: `e${S.nid++}`, ...a });
      S.layer.append(node);
      drag = { kind: 'shape', node, x0: snapV(x), y0: snapV(y) };
      shapeTo(drag, snapV(x), snapV(y), e.shiftKey);
      return;
    }
    const hnd = e.target.getAttribute?.('data-h');
    if (hnd && S.sel.length) {
      begin();
      const b = selBox();
      drag = { kind: hnd === 'rot' ? 'rot' : 'scale', h: hnd, b, x0: x, y0: y, base: S.sel.map((n) => [n, matOf(n)]) };
      return;
    }
    const o = objectOf(e.target);
    if (o && !isLocked(o)) {
      if (e.shiftKey) S.sel = S.sel.includes(o) ? S.sel.filter((n) => n !== o) : [...S.sel, o];
      else if (!S.sel.includes(o)) S.sel = [o];
      if (o.parentNode !== S.layer && o.parentNode?.hasAttribute('data-layer')) S.layer = o.parentNode;
      if (e.altKey && S.sel.length) { begin(); S.sel = S.sel.map((n) => { const c = cloneObj(n); n.after(c); return c; }); }
      begin();
      drag = { kind: 'move', x0: x, y0: y, b: selBox(), base: S.sel.map((n) => [n, matOf(n)]), moved: false };
      paint_();
      return;
    }
    if (!e.shiftKey) S.sel = [];
    drag = { kind: 'marquee', x0: x, y0: y, keep: S.sel.slice() };
    paint_();
  }
  function move(e) {
    if (S.tool === 'pen' && S.pen && !drag) { S.pen.hover = toDoc(e); paintOverlay(); return; }
    if (!drag) return;
    const [x, y] = toDoc(e);
    const M = P();
    if (drag.kind === 'pan') { const s = scale(); setView({ ...drag.v, x: drag.v.x - (e.clientX - drag.cx) / s, y: drag.v.y - (e.clientY - drag.cy) / s }); return; }
    if (drag.kind === 'shape') { shapeTo(drag, snapV(x), snapV(y), e.shiftKey); paintOverlay(); return; }
    if (drag.kind === 'pen') { const p = S.pen.pts[S.pen.pts.length - 1]; p.out = [x, y]; p.in = [2 * p.x - x, 2 * p.y - y]; paintOverlay(); return; }
    if (drag.kind === 'move') {
      let dx = x - drag.x0, dy = y - drag.y0;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const sn = snapMove(drag.b, dx, dy);
      dx = sn.dx; dy = sn.dy;
      drag.moved = drag.moved || Math.abs(dx) + Math.abs(dy) > 0;
      for (const [n, base] of drag.base) applyDoc(n, [1, 0, 0, 1, dx, dy], base);
      paintOverlay(sn.guides);
      return;
    }
    if (drag.kind === 'scale') {
      const b = drag.b, hk = drag.h;
      const ax = hk.includes('w') ? b.x + b.w : hk.includes('e') ? b.x : b.x + b.w / 2;
      const ay = hk.includes('n') ? b.y + b.h : hk.includes('s') ? b.y : b.y + b.h / 2;
      let sx = hk.includes('w') || hk.includes('e') ? (snapV(x) - ax) / ((hk.includes('w') ? b.x : b.x + b.w) - ax || 1) : 1;
      let sy = hk.includes('n') || hk.includes('s') ? (snapV(y) - ay) / ((hk.includes('n') ? b.y : b.y + b.h) - ay || 1) : 1;
      if (e.shiftKey && hk.length === 2) { const k = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * k; sy = Math.sign(sy || 1) * k; }
      if (Math.abs(sx) < 0.001) sx = 0.001; if (Math.abs(sy) < 0.001) sy = 0.001;
      const T = M.multiply([1, 0, 0, 1, ax, ay], M.multiply([sx, 0, 0, sy, 0, 0], [1, 0, 0, 1, -ax, -ay]));
      for (const [n, base] of drag.base) applyDoc(n, T, base);
      paintOverlay();
      return;
    }
    if (drag.kind === 'rot') {
      const b = drag.b, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      let a = Math.atan2(y - cy, x - cx) - Math.atan2(drag.y0 - cy, drag.x0 - cx);
      if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      const c = Math.cos(a), s = Math.sin(a);
      const T = M.multiply([1, 0, 0, 1, cx, cy], M.multiply([c, s, -s, c, 0, 0], [1, 0, 0, 1, -cx, -cy]));
      for (const [n, base] of drag.base) applyDoc(n, T, base);
      paintOverlay();
      return;
    }
    if (drag.kind === 'marquee') {
      const b = { x: Math.min(x, drag.x0), y: Math.min(y, drag.y0), w: Math.abs(x - drag.x0), h: Math.abs(y - drag.y0) };
      drag.box = b;
      paintOverlay();
      E.ov.append(el('rect', { class: 'sv-marq', x: b.x, y: b.y, width: b.w, height: b.h, 'vector-effect': 'non-scaling-stroke' }));
    }
  }
  function up() {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'shape') {
      const b = boxOf(d.node);
      if (!b || (b.w < 1 && b.h < 1)) { d.node.remove(); pending = null; paint_(); return; }
      S.sel = [d.node];
      commit();
      setTool('select');
      return;
    }
    if (d.kind === 'marquee') {
      if (d.box && (d.box.w > 1 || d.box.h > 1)) {
        const m = d.box;
        const hit = visibleObjects().filter((o) => { const b = boxOf(o); return b && !isLocked(o) && b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y; });
        S.sel = [...new Set([...d.keep, ...hit])];
      }
      paint_();
      return;
    }
    if (['move', 'scale', 'rot'].includes(d.kind)) commit();
    if (d.kind === 'pen') paintOverlay();
  }
  function shapeTo(d, x, y, shift) {
    let w = x - d.x0, hh = y - d.y0;
    if (shift && S.tool !== 'line') { const k = Math.max(Math.abs(w), Math.abs(hh)); w = Math.sign(w || 1) * k; hh = Math.sign(hh || 1) * k; }
    if (shift && S.tool === 'line') { const a = Math.round(Math.atan2(hh, w) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(w, hh); w = Math.cos(a) * l; hh = Math.sin(a) * l; }
    const n = d.node;
    if (S.tool === 'rect') { n.setAttribute('x', r2(Math.min(d.x0, d.x0 + w))); n.setAttribute('y', r2(Math.min(d.y0, d.y0 + hh))); n.setAttribute('width', r2(Math.abs(w))); n.setAttribute('height', r2(Math.abs(hh))); }
    else if (S.tool === 'ellipse') { n.setAttribute('cx', r2(d.x0 + w / 2)); n.setAttribute('cy', r2(d.y0 + hh / 2)); n.setAttribute('rx', r2(Math.abs(w / 2))); n.setAttribute('ry', r2(Math.abs(hh / 2))); }
    else { n.setAttribute('x1', r2(d.x0)); n.setAttribute('y1', r2(d.y0)); n.setAttribute('x2', r2(d.x0 + w)); n.setAttribute('y2', r2(d.y0 + hh)); }
  }
  /** Snaps a moving box to other objects' edges and centers and to the artboards (within 6 screen px). */
  function snapMove(b, dx, dy) {
    const guides = [];
    if (!b) return { dx, dy, guides };
    if (S.grid) { dx = snapV(b.x + dx) - b.x; dy = snapV(b.y + dy) - b.y; return { dx, dy, guides }; }
    if (!S.snap) return { dx, dy, guides };
    const tol = 6 / scale();
    const others = [...visibleObjects().filter((o) => !S.sel.includes(o)).map((o) => boxOf(o)).filter(Boolean), ...S.abs];
    const tx = others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w]), ty = others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h]);
    const best = (vals, targets) => { let r = null; for (const v of vals) for (const tv of targets) { const dd = tv - v; if (Math.abs(dd) <= tol && (!r || Math.abs(dd) < Math.abs(r.d))) r = { d: dd, at: tv }; } return r; };
    const bx = best([b.x + dx, b.x + b.w / 2 + dx, b.x + b.w + dx], tx), by = best([b.y + dy, b.y + b.h / 2 + dy, b.y + b.h + dy], ty);
    const v = S.view;
    if (bx) { dx += bx.d; guides.push(`M${bx.at} ${v.y}V${v.y + v.h}`); }
    if (by) { dy += by.d; guides.push(`M${v.x} ${by.at}H${v.x + v.w}`); }
    return { dx, dy, guides };
  }

  /* ---------- pen ---------- */
  function penDown(x, y) {
    if (!S.layer || isLocked(S.layer)) { notify({ title: t('svg.layerLocked'), tone: 'info' }); return; }
    S.pen ||= { pts: [], hover: null };
    const pts = S.pen.pts;
    if (pts.length > 1 && Math.hypot(x - pts[0].x, y - pts[0].y) < 8 / scale()) { finishPen(true); return; }
    pts.push({ x, y, in: null, out: null });
    drag = { kind: 'pen' };
    paintOverlay();
  }
  function penD(closed) {
    const p = S.pen.pts;
    let d = `M${r2(p[0].x)} ${r2(p[0].y)}`;
    const seg = (a, b) => (a.out || b.in ? `C${r2((a.out || [a.x, a.y])[0])} ${r2((a.out || [a.x, a.y])[1])} ${r2((b.in || [b.x, b.y])[0])} ${r2((b.in || [b.x, b.y])[1])} ${r2(b.x)} ${r2(b.y)}` : `L${r2(b.x)} ${r2(b.y)}`);
    for (let i = 1; i < p.length; i++) d += seg(p[i - 1], p[i]);
    if (closed) d += `${seg(p[p.length - 1], p[0])}Z`;
    return d;
  }
  function paintPen() {
    const p = S.pen.pts;
    if (!p.length) return;
    const s = scale();
    let d = penD(false);
    if (S.pen.hover && !drag) d += `L${r2(S.pen.hover[0])} ${r2(S.pen.hover[1])}`;
    E.ov.append(el('path', { class: 'sv-penp', d, 'vector-effect': 'non-scaling-stroke' }));
    for (const q of p) {
      if (q.out) E.ov.append(el('path', { class: 'sv-pent', d: `M${q.in[0]} ${q.in[1]}L${q.out[0]} ${q.out[1]}`, 'vector-effect': 'non-scaling-stroke' }));
      E.ov.append(el('rect', { class: 'sv-penk', x: q.x - 3 / s, y: q.y - 3 / s, width: 6 / s, height: 6 / s, 'vector-effect': 'non-scaling-stroke' }));
    }
  }
  function finishPen(closed = false) {
    const pen = S.pen;
    S.pen = null;
    if (!pen || pen.pts.length < 2) { paintOverlay(); return; }
    S.pen = pen;
    const d = penD(closed);
    S.pen = null;
    const st = S.style;
    change(() => {
      const n = el('path', { id: `e${S.nid++}`, d, fill: closed ? st.fill : 'none', stroke: closed ? st.stroke : (st.stroke === 'none' ? '#1f2937' : st.stroke), 'stroke-width': st.sw || 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      if (n.getAttribute('stroke') === 'none') { n.removeAttribute('stroke'); n.removeAttribute('stroke-width'); }
      S.layer.append(n);
      // the points were in document space; the layer may have its own transform
      const inv = P().invert(parentCTM(n));
      const s = P().matrixString(inv);
      if (s) n.setAttribute('transform', s);
      S.sel = [n];
    });
  }

  /* ---------- text ---------- */
  function textDialog(node, x = 0, y = 0) {
    const area = h('textarea', { class: 'sv-prompt', rows: 3, value: node ? [...node.querySelectorAll('tspan')].map((s) => s.textContent).join('\n') || node.textContent : '', attrs: { 'data-autofocus': true } });
    const size = h('input', { type: 'number', min: 1, max: 2000, value: node ? parseFloat(node.getAttribute('font-size')) || S.style.fontSize : S.style.fontSize });
    const ok = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => { apply(); dlg.close(); } } }, h('span', { tx: 'svg.ok' }));
    const body = h('div', { class: 'sv-dlg' }, area, h('label', { class: 'sv-field' }, h('span', { tx: 'svg.fontSize' }), size), h('div', { class: 'sv-row sv-end' }, ok));
    const dlg = openDialog({ titleKey: 'svg.tool.text', body });
    function apply() {
      const lines = area.value.replace(/\r/g, '').split('\n');
      if (!area.value.trim()) return;
      S.style.fontSize = Number(size.value) || S.style.fontSize;
      change(() => {
        let n = node;
        if (!n) {
          if (!S.layer || isLocked(S.layer)) return;
          n = el('text', { id: `e${S.nid++}`, x: r2(x), y: r2(y), 'font-family': FONT, fill: S.style.fill === 'none' ? '#1f2937' : S.style.fill });
          S.layer.append(n);
          const inv = P().matrixString(P().invert(parentCTM(n)));
          if (inv) n.setAttribute('transform', inv);
        }
        n.setAttribute('font-size', String(S.style.fontSize));
        clear(n);
        if (lines.length === 1) n.textContent = lines[0];
        else lines.forEach((line, i) => n.append(Object.assign(el('tspan', { x: n.getAttribute('x') || 0, dy: i ? '1.2em' : null }), { textContent: line })));
        S.sel = [n];
      });
      setTool('select');
    }
  }

  /* ---------- object commands ---------- */
  function cloneObj(n) {
    const c = n.cloneNode(true);
    for (const e of [c, ...c.querySelectorAll('[id]')]) if (e.id) e.id = `e${S.nid++}`;
    return c;
  }
  const del = () => { if (!S.sel.length) return; change(() => { for (const n of S.sel) n.remove(); S.sel = []; }); };
  const dup = () => { if (!S.sel.length) return; change(() => { S.sel = S.sel.map((n) => { const c = cloneObj(n); n.after(c); applyDoc(c, [1, 0, 0, 1, 10, 10]); return c; }); }); };
  const nudge = (dx, dy) => { if (!S.sel.length) return; change(() => { for (const n of S.sel) applyDoc(n, [1, 0, 0, 1, dx, dy]); }); };
  function arrange(where) {
    if (!S.sel.length) return;
    change(() => {
      const list = where === 'front' || where === 'forward' ? S.sel.slice().reverse() : S.sel.slice();
      for (const n of list) {
        const p = n.parentNode;
        if (where === 'front') p.append(n);
        else if (where === 'back') p.insertBefore(n, [...p.children].find((c) => !META.has(c.nodeName)) || null);
        else if (where === 'forward' && n.nextElementSibling) n.nextElementSibling.after(n);
        else if (where === 'backward' && n.previousElementSibling && !META.has(n.previousElementSibling.nodeName)) n.previousElementSibling.before(n);
      }
    });
  }
  function group() {
    if (S.sel.length < 2) return;
    change(() => {
      const order = objects().filter((o) => S.sel.includes(o));
      const last = order[order.length - 1];
      const g = el('g', { id: `e${S.nid++}` });
      last.after(g);
      for (const n of order) { const m = ctm(n); g.append(n); const s = P().matrixString(P().multiply(P().invert(parentCTM(n)), m)); if (s) n.setAttribute('transform', s); else n.removeAttribute('transform'); }
      S.sel = [g];
    });
  }
  function ungroup() {
    const gs = S.sel.filter((n) => n.nodeName === 'g');
    if (!gs.length) return;
    change(() => {
      const out = [];
      for (const g of gs) {
        const gm = matOf(g);
        for (const c of [...g.children]) {
          if (META.has(c.nodeName)) continue;
          const s = P().matrixString(P().multiply(gm, matOf(c)));
          if (s) c.setAttribute('transform', s); else c.removeAttribute('transform');
          for (const k of INHERIT) if (g.hasAttribute(k) && !c.hasAttribute(k) && k !== 'opacity') c.setAttribute(k, g.getAttribute(k));
          g.before(c); out.push(c);
        }
        g.remove();
      }
      S.sel = out;
    });
  }
  function align(how) {
    if (!S.sel.length) return;
    const one = S.sel.length === 1;
    const sb = selBox();
    const ref = one ? (S.abs.find((a) => sb && sb.x + sb.w / 2 >= a.x && sb.x + sb.w / 2 <= a.x + a.w && sb.y + sb.h / 2 >= a.y && sb.y + sb.h / 2 <= a.y + a.h) || S.abs[0]) : sb;
    change(() => {
      for (const n of S.sel) {
        const b = boxOf(n);
        if (!b) continue;
        let dx = 0, dy = 0;
        if (how === 'left') dx = ref.x - b.x; else if (how === 'hcenter') dx = ref.x + ref.w / 2 - (b.x + b.w / 2); else if (how === 'right') dx = ref.x + ref.w - (b.x + b.w);
        else if (how === 'top') dy = ref.y - b.y; else if (how === 'vmiddle') dy = ref.y + ref.h / 2 - (b.y + b.h / 2); else if (how === 'bottom') dy = ref.y + ref.h - (b.y + b.h);
        applyDoc(n, [1, 0, 0, 1, dx, dy]);
      }
    });
  }
  function distribute(axis) {
    if (S.sel.length < 3) return;
    const items = S.sel.map((n) => ({ n, b: boxOf(n) })).filter((x) => x.b).sort((a, b) => (axis === 'h' ? a.b.x - b.b.x : a.b.y - b.b.y));
    const first = items[0].b, last = items[items.length - 1].b;
    const span = axis === 'h' ? last.x + last.w - first.x : last.y + last.h - first.y;
    const total = items.reduce((s, x) => s + (axis === 'h' ? x.b.w : x.b.h), 0);
    const gap = (span - total) / (items.length - 1);
    change(() => {
      let at = axis === 'h' ? first.x : first.y;
      for (const x of items) {
        const d = at - (axis === 'h' ? x.b.x : x.b.y);
        applyDoc(x.n, axis === 'h' ? [1, 0, 0, 1, d, 0] : [1, 0, 0, 1, 0, d]);
        at += (axis === 'h' ? x.b.w : x.b.h) + gap;
      }
    });
  }
  function boolean(op) {
    const order = objects().filter((o) => S.sel.includes(o) && o.nodeName !== 'text');
    if (order.length < 2) { notify({ title: t('svg.boolNeedTwo'), tone: 'info' }); return; }
    const [a, ...rest] = order;
    let d = docPath(a);
    for (const b of rest) d = S.L.trace.booleanPath(d, docPath(b), op, { res: 700 });
    if (!d) { notify({ title: t('svg.boolEmpty'), tone: 'info' }); return; }
    change(() => {
      const fill = getInherited(a, 'fill') ?? '#000000', stroke = getInherited(a, 'stroke');
      const n = el('path', { id: `e${S.nid++}`, d, fill, 'fill-rule': 'nonzero', stroke: stroke && stroke !== 'none' ? stroke : null, 'stroke-width': stroke && stroke !== 'none' ? getInherited(a, 'stroke-width') : null });
      a.before(n);
      const s = P().matrixString(P().invert(parentCTM(n)));
      if (s) n.setAttribute('transform', s);
      for (const o of order) o.remove();
      S.sel = [n];
    });
  }
  function setPaint(n, k, v) {
    const targets = n.nodeName === 'g' ? [n, ...n.querySelectorAll('*')].filter((x) => SHAPES.has(x.nodeName) || x.nodeName === 'text' || x === n) : [n];
    for (const x of targets) {
      if (x !== n && !x.hasAttribute(k) && !styleProp(x, k)) continue;
      if (v == null) x.removeAttribute(k); else x.setAttribute(k, v);
      if (styleProp(x, k) != null) x.setAttribute('style', x.getAttribute('style').replace(new RegExp(`(?:^|;)\\s*${k}\\s*:[^;]*`), ''));
    }
  }
  function gradient(n, kind, c1, c2) {
    let defs = [...E.content.children].find((c) => c.nodeName === 'defs');
    if (!defs) { defs = el('defs'); E.content.prepend(defs); }
    const id = `g${S.nid++}`;
    const g = el(kind === 'radial' ? 'radialGradient' : 'linearGradient', kind === 'radial' ? { id } : { id, x1: 0, y1: 0, x2: 1, y2: 1 });
    g.append(el('stop', { offset: 0, 'stop-color': c1 }), el('stop', { offset: 1, 'stop-color': c2 }));
    defs.append(g);
    setPaint(n, 'fill', `url(#${id})`);
  }
  const hexOf = (v) => {
    const s = String(v || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) return `#${s.slice(1).split('').map((c) => c + c).join('')}`;
    const c = S.L?.animate?.lottieColor?.(s);
    return c ? `#${c.slice(0, 3).map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}` : '#000000';
  };
  const gradOf = (v) => { const m = /url\(\s*#([^)]+)\)/.exec(v || ''); if (!m) return null; const g = E.content.querySelector(`#${CSS.escape(m[1])}`); if (!g) return null; const st = [...g.querySelectorAll('stop')]; return { kind: g.nodeName === 'radialGradient' ? 'radial' : 'linear', c1: hexOf(st[0]?.getAttribute('stop-color')), c2: hexOf(st[st.length - 1]?.getAttribute('stop-color')) }; };

  /* ---------- side panel ---------- */
  function paintSide() {
    if (!E) return;
    for (const b of E.tabs.children) { b.classList.toggle('on', b.dataset.tab === S.tab); b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)); }
    for (const b of E.tools.children) b.classList.toggle('on', b.dataset.tool === S.tool);
    if (document.activeElement && E.side.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return;
    clear(E.side);
    if (S.tab === 'layers') return paintLayers();
    if (S.tab === 'doc' || !S.sel.length) return paintDocPanel();
    paintProps();
  }
  const sec = (key, ...kids) => h('section', { class: 'sv-sec' }, h('h4', { tx: key }), ...kids);
  const numIn = (value, onSet, o = {}) => h('input', { type: 'number', step: o.step || 'any', min: o.min, value: r2(value), 'aria-label': o.label ? t(o.label) : null, on: { change: (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onSet(v); } } });
  const fld = (key, input) => h('label', { class: 'sv-field' }, h('span', { tx: key }), input);
  const act = (key, ic, fn, extra = {}) => h('button', { type: 'button', class: 'ibtn', ta: key, tip: key, on: { click: fn }, ...extra }, icon(ic));
  const txtBtn = (key, fn) => h('button', { type: 'button', class: 'btn btn-sm', on: { click: fn } }, h('span', { tx: key }));
  function paintProps() {
    const b = selBox() || { x: 0, y: 0, w: 0, h: 0 };
    const first = S.sel[0];
    const resize = (w, hh) => change(() => { const T = P().multiply([1, 0, 0, 1, b.x, b.y], P().multiply([w / (b.w || 1), 0, 0, hh / (b.h || 1), 0, 0], [1, 0, 0, 1, -b.x, -b.y])); for (const n of S.sel) applyDoc(n, T); });
    const rot = (deg) => change(() => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), cx = b.x + b.w / 2, cy = b.y + b.h / 2; const T = P().multiply([1, 0, 0, 1, cx, cy], P().multiply([c, s, -s, c, 0, 0], [1, 0, 0, 1, -cx, -cy])); for (const n of S.sel) applyDoc(n, T); });
    E.side.append(sec('svg.p.position', h('div', { class: 'sv-g2' },
      fld('svg.x', numIn(b.x, (v) => nudge(v - b.x, 0))), fld('svg.y', numIn(b.y, (v) => nudge(0, v - b.y))),
      fld('svg.w', numIn(b.w, (v) => v > 0 && resize(v, b.h), { min: 0 })), fld('svg.h', numIn(b.h, (v) => v > 0 && resize(b.w, v), { min: 0 })),
      fld('svg.rotate', numIn(0, (v) => v && rot(v), { step: 1 })))));
    // paint
    const fillV = getInherited(first, 'fill') ?? '#000000', strokeV = getInherited(first, 'stroke') ?? 'none';
    const g = gradOf(fillV);
    const kindSel = h('select', { 'aria-label': t('svg.fillKind') }, ...['none', 'solid', 'linear', 'radial'].map((k) => h('option', { value: k, text: t(`svg.fill.${k}`), selected: k === (g ? g.kind : fillV === 'none' ? 'none' : 'solid') })));
    const c1 = h('input', { type: 'color', value: g ? g.c1 : hexOf(fillV === 'none' ? '#3b5b7a' : fillV), 'aria-label': t('svg.color') });
    const c2 = h('input', { type: 'color', value: g ? g.c2 : '#ffffff', 'aria-label': t('svg.color2'), hidden: !g });
    const applyFill = () => {
      const k = kindSel.value;
      c2.hidden = !['linear', 'radial'].includes(k);
      change(() => { for (const n of S.sel) { if (k === 'none') setPaint(n, 'fill', 'none'); else if (k === 'solid') setPaint(n, 'fill', c1.value); else gradient(n, k, c1.value, c2.value); } });
      if (k === 'solid') S.style.fill = c1.value;
    };
    for (const i of [kindSel, c1, c2]) i.addEventListener('change', applyFill);
    const sOn = h('input', { type: 'checkbox', checked: strokeV !== 'none', 'aria-label': t('svg.strokeOn') });
    const sc = h('input', { type: 'color', value: hexOf(strokeV === 'none' ? '#1f2937' : strokeV), 'aria-label': t('svg.strokeColor') });
    const sw = numIn(parseFloat(getInherited(first, 'stroke-width')) || 1, (v) => change(() => { for (const n of S.sel) setPaint(n, 'stroke-width', String(Math.max(0, v))); S.style.sw = v; }), { min: 0, label: 'svg.strokeWidth' });
    const applyStroke = () => { change(() => { for (const n of S.sel) setPaint(n, 'stroke', sOn.checked ? sc.value : 'none'); }); S.style.stroke = sOn.checked ? sc.value : 'none'; };
    sOn.addEventListener('change', applyStroke); sc.addEventListener('change', applyStroke);
    const op = h('input', { type: 'range', min: 0, max: 100, value: Math.round(Number(first.getAttribute('opacity') ?? 1) * 100), 'aria-label': t('svg.opacity'), on: { change: (e) => change(() => { for (const n of S.sel) { const v = Number(e.target.value) / 100; if (v >= 1) n.removeAttribute('opacity'); else n.setAttribute('opacity', String(v)); } }) } });
    E.side.append(sec('svg.p.fill', h('div', { class: 'sv-row' }, kindSel, c1, c2)),
      sec('svg.p.stroke', h('div', { class: 'sv-row' }, sOn, sc, sw)),
      sec('svg.opacity', op));
    if (first.nodeName === 'rect' && S.sel.length === 1) E.side.append(sec('svg.p.corner', numIn(parseFloat(first.getAttribute('rx')) || 0, (v) => change(() => { first.setAttribute('rx', String(Math.max(0, v))); first.setAttribute('ry', String(Math.max(0, v))); }), { min: 0, label: 'svg.p.corner' })));
    if (first.nodeName === 'text' && S.sel.length === 1) {
      E.side.append(sec('svg.p.text',
        h('div', { class: 'sv-row' }, txtBtn('svg.editText', () => textDialog(first)),
          numIn(parseFloat(first.getAttribute('font-size')) || 16, (v) => change(() => first.setAttribute('font-size', String(Math.max(1, v)))), { min: 1, label: 'svg.fontSize' }),
          act('svg.bold', 'bold', () => change(() => { const bold = /bold|[6-9]00/.test(first.getAttribute('font-weight') || ''); if (bold) first.removeAttribute('font-weight'); else first.setAttribute('font-weight', '700'); }))),
        h('div', { class: 'sv-acts' }, ...[['start', 'align-left'], ['middle', 'align-center'], ['end', 'align-right']].map(([a, ic]) => act(`svg.anchor.${a}`, ic, () => change(() => { const bb = boxOf(first); first.setAttribute('text-anchor', a); const nb = boxOf(first); if (bb && nb) applyDoc(first, [1, 0, 0, 1, bb.x - nb.x, 0]); }))))));
    }
    E.side.append(sec('svg.p.align', h('div', { class: 'sv-acts' },
      ...['left', 'hcenter', 'right', 'top', 'vmiddle', 'bottom'].map((k) => h('button', { type: 'button', class: 'btn btn-sm sv-mini', ta: `svg.al.${k}`, tip: `svg.al.${k}`, on: { click: () => align(k) } }, h('span', { tx: `svg.al.${k}.s` }))),
      S.sel.length > 2 ? h('button', { type: 'button', class: 'btn btn-sm sv-mini', tip: 'svg.dist.h', on: { click: () => distribute('h') } }, h('span', { tx: 'svg.dist.h.s' })) : null,
      S.sel.length > 2 ? h('button', { type: 'button', class: 'btn btn-sm sv-mini', tip: 'svg.dist.v', on: { click: () => distribute('v') } }, h('span', { tx: 'svg.dist.v.s' })) : null),
    h('p', { class: 'sv-muted', tx: S.sel.length === 1 ? 'svg.alignToBoard' : 'svg.alignToSel' })));
    E.side.append(sec('svg.p.arrange', h('div', { class: 'sv-acts' },
      txtBtn('svg.front', () => arrange('front')), txtBtn('svg.forward', () => arrange('forward')), txtBtn('svg.backward', () => arrange('backward')), txtBtn('svg.back', () => arrange('back')))),
    sec('svg.p.object', h('div', { class: 'sv-acts' },
      act('svg.duplicate', 'copy', dup), act('svg.delete', 'trash', del),
      S.sel.length > 1 ? txtBtn('svg.group', group) : null, S.sel.some((n) => n.nodeName === 'g') ? txtBtn('svg.ungroup', ungroup) : null)));
    if (S.sel.length > 1) E.side.append(sec('svg.p.bool', h('div', { class: 'sv-acts' }, ...S.L.trace.BOOLEAN_OPS.map((op2) => txtBtn(`svg.bool.${op2}`, () => boolean(op2)))), h('p', { class: 'sv-muted', tx: 'svg.boolNote' })));
  }
  function paintDocPanel() {
    const abList = h('div', { class: 'sv-list' });
    S.abs.forEach((a, i) => {
      abList.append(h('div', { class: 'sv-li' },
        h('button', { type: 'button', class: 'sv-li-n', text: a.name, on: { click: () => { const pad = Math.max(a.w, a.h) * 0.08; setView({ x: a.x - pad, y: a.y - pad, w: a.w + 2 * pad, h: a.h + 2 * pad }); } } }),
        numIn(a.w, (v) => { if (v > 0) { begin(); a.w = v; commit(); } }, { min: 1, label: 'svg.width' }),
        numIn(a.h, (v) => { if (v > 0) { begin(); a.h = v; commit(); } }, { min: 1, label: 'svg.height' }),
        act('svg.rename', 'writer', () => renameDialog(a.name, (n) => { begin(); a.name = n; commit(); })),
        S.abs.length > 1 ? act('svg.remove', 'trash', () => { begin(); S.abs.splice(i, 1); commit(); }) : null));
    });
    const addAb = () => { begin(); const last = S.abs[S.abs.length - 1]; S.abs.push({ name: t('svg.artboardN', { n: S.abs.length + 1 }), x: last.x + last.w + Math.max(20, last.w * 0.1), y: last.y, w: last.w, h: last.h }); commit(); fit(); };
    const gridOn = h('input', { type: 'checkbox', checked: S.grid, on: { change: (e) => { S.grid = e.target.checked; paintGrid(); } } });
    const snapOn = h('input', { type: 'checkbox', checked: S.snap, on: { change: (e) => { S.snap = e.target.checked; } } });
    E.side.append(
      ...[S.sel.length ? null : h('p', { class: 'sv-muted', tx: 'svg.pickHint' }),
      sec('svg.p.artboards', abList, h('div', { class: 'sv-acts' }, txtBtn('svg.addArtboard', addAb))),
      sec('svg.p.snapping', h('label', { class: 'sv-field sv-check' }, snapOn, h('span', { tx: 'svg.snapObjects' })),
        h('label', { class: 'sv-field sv-check' }, gridOn, h('span', { tx: 'svg.grid' })),
        fld('svg.gridSize', numIn(S.gridSize, (v) => { S.gridSize = Math.max(1, v); paintGrid(); }, { min: 1 }))),
      sec('svg.p.newStyle', h('div', { class: 'sv-row' },
        h('input', { type: 'color', value: hexOf(S.style.fill === 'none' ? '#3b5b7a' : S.style.fill), 'aria-label': t('svg.color'), on: { change: (e) => { S.style.fill = e.target.value; } } }),
        h('label', { class: 'sv-field sv-check' }, h('input', { type: 'checkbox', checked: S.style.stroke !== 'none', on: { change: (e) => { S.style.stroke = e.target.checked ? '#1f2937' : 'none'; } } }), h('span', { tx: 'svg.strokeOn' }))))].filter((x) => x != null && x !== false));
  }
  function paintLayers() {
    const list = h('div', { class: 'sv-list' });
    for (const l of layers().slice().reverse()) {
      const hidden = l.hasAttribute('data-hidden'), locked = l.hasAttribute('data-locked');
      const row = h('div', { class: ['sv-li', 'sv-layer', l === S.layer && 'on'] },
        act(hidden ? 'svg.show' : 'svg.hide', hidden ? 'offline' : 'eye', () => change(() => { if (hidden) l.removeAttribute('data-hidden'); else { l.setAttribute('data-hidden', '1'); S.sel = S.sel.filter((n) => !l.contains(n)); } }), { 'aria-pressed': String(!hidden) }),
        act(locked ? 'svg.unlock' : 'svg.lock', 'lock', () => change(() => { if (locked) l.removeAttribute('data-locked'); else { l.setAttribute('data-locked', '1'); S.sel = S.sel.filter((n) => !l.contains(n)); } }), { 'aria-pressed': String(locked), class: ['ibtn', locked && 'on'] }),
        h('button', { type: 'button', class: 'sv-li-n', text: l.getAttribute('data-layer'), on: { click: () => { S.layer = l; paintSide(); }, dblclick: () => renameDialog(l.getAttribute('data-layer'), (n) => change(() => l.setAttribute('data-layer', n))) } }),
        act('svg.layerUp', 'chevronL', () => change(() => { const nx = l.nextElementSibling; if (nx) nx.after(l); }), { class: 'ibtn sv-up' }),
        act('svg.layerDown', 'chevronL', () => change(() => { const pv = l.previousElementSibling; if (pv && pv.hasAttribute('data-layer')) pv.before(l); }), { class: 'ibtn sv-down' }),
        layers().length > 1 ? act('svg.remove', 'trash', () => change(() => { l.remove(); })) : null);
      list.append(row);
      for (const o of [...l.children].filter((c) => !META.has(c.nodeName)).reverse()) {
        list.append(h('div', { class: ['sv-li', 'sv-obj', S.sel.includes(o) && 'on'] },
          h('button', { type: 'button', class: 'sv-li-n', text: o.getAttribute('data-name') || `${t(`svg.el.${['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'g', 'image', 'use'].includes(o.nodeName) ? o.nodeName : 'path'}`)} ${o.id || ''}`.trim(), on: { click: (e) => { if (isLocked(o)) return; S.sel = e.shiftKey ? [...new Set([...S.sel, o])] : [o]; S.layer = l; paint_(); }, dblclick: () => renameDialog(o.getAttribute('data-name') || '', (n) => change(() => o.setAttribute('data-name', n))) } })));
      }
    }
    E.side.append(sec('svg.tab.layers', list, h('div', { class: 'sv-acts' }, txtBtn('svg.addLayer', () => change(() => { const l = el('g', { 'data-layer': t('svg.layerN', { n: layers().length + 1 }) }); if (S.layer) S.layer.after(l); else E.content.append(l); S.layer = l; })))));
  }
  function renameDialog(value, done) {
    const input = h('input', { class: 'sv-prompt', value, attrs: { 'data-autofocus': true }, on: { keydown: (e) => { if (e.key === 'Enter') ok.click(); } } });
    const ok = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => { const v = input.value.trim().slice(0, 60); if (v) done(v); dlg.close(); } } }, h('span', { tx: 'svg.ok' }));
    const dlg = openDialog({ titleKey: 'svg.rename', body: h('div', { class: 'sv-dlg' }, input, h('div', { class: 'sv-row sv-end' }, ok)) });
  }

  /* ---------- keys ---------- */
  function keys(e) {
    if (!E || e.target.closest('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.key === ' ') { spaceDown = true; e.preventDefault(); return; }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 's') { e.preventDefault(); saveDoc(); return; }
    if (mod && k === 'a') { e.preventDefault(); S.sel = visibleObjects().filter((o) => !isLocked(o)); paint_(); return; }
    if (mod && k === 'd') { e.preventDefault(); dup(); return; }
    if (mod && k === 'g') { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); return; }
    if (mod && k === 'c') { if (S.sel.length) { S.clip = S.sel.map((n) => n.cloneNode(true)); e.preventDefault(); } return; }
    if (mod && k === 'v') { if (S.clip && S.layer) { e.preventDefault(); change(() => { S.sel = S.clip.map((n) => { const c = cloneObj(n); S.layer.append(c); applyDoc(c, [1, 0, 0, 1, 10, 10]); return c; }); }); } return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); return; }
    if (e.key === 'Escape') { if (S.pen) finishPen(); else { S.sel = []; paint_(); } return; }
    if (e.key === 'Enter' && S.pen) { finishPen(); return; }
    if (e.key.startsWith('Arrow')) { e.preventDefault(); const d = e.shiftKey ? 10 : 1; nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0); return; }
    if (mod) return;
    if (e.key === '+' || e.key === '=') { zoomBy(0.8); return; }
    if (e.key === '-') { zoomBy(1.25); return; }
    if (e.key === '0') { fit(); return; }
    const tool = TOOLS.find(([, , key]) => key.toLowerCase() === k);
    if (tool) setTool(tool[0]);
  }

  /* ---------- prompt, motion, save, export ---------- */
  function promptEditDialog() {
    const area = h('textarea', { class: 'sv-prompt', rows: 3, tp: 'svg.ph.edit', attrs: { 'data-autofocus': true } });
    const status = h('p', { class: 'sv-muted', attrs: { 'aria-live': 'polite' } });
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: run } }, icon('wand'), h('span', { tx: 'svg.apply' }));
    const dlg = openDialog({ titleKey: 'svg.byPrompt', body: h('div', { class: 'sv-dlg' }, h('p', { class: 'sv-muted', tx: 'svg.byPromptHint' }), area, h('div', { class: 'sv-row sv-end' }, go), status) });
    async function run() {
      const request = area.value.trim();
      if (!request) { area.focus(); return; }
      go.disabled = true; status.textContent = t('svg.working');
      try {
        const r = await call('svg.edit', { svg: serialize(), request }, { timeout: 60000, quiet: true });
        if (!r) throw new Error('');
        if (r.refused) { status.textContent = r.key ? t(r.key) : r.message; return; }
        if (r.needsModel) { status.textContent = t('svg.needModel'); return; }
        const [it] = await waitJob(r.jobId);
        if (!it?.svg) { status.textContent = t('svg.noSvg'); return; }
        begin();
        const abs = S.abs.map((a) => ({ ...a }));
        setDoc(it.svg);
        if (!/data-artboards/.test(it.svg)) S.abs = abs;
        commit();
        dlg.close();
      } catch (err) { status.textContent = `${t('svg.failed')} ${err.message || ''}`.trim(); } finally { go.disabled = false; }
    }
  }

  function animateDialog() {
    const cur = S.motion || { motion: 'pulse', mode: 'css', seconds: 1.6, loop: true, target: S.sel.length === 1 ? S.sel[0].id : '' };
    const motion = h('select', {}, ...S.L.animate.MOTIONS.map((m) => h('option', { value: m, selected: m === cur.motion, text: t(`svg.motion.${m}`) })));
    const mode = h('select', {}, h('option', { value: 'css', selected: cur.mode === 'css', text: t('svg.mode.css') }), h('option', { value: 'smil', selected: cur.mode === 'smil', text: t('svg.mode.smil') }));
    motion.value = cur.motion; mode.value = cur.mode;
    const secs = h('input', { type: 'number', min: 0.2, max: 60, step: 0.1, value: cur.seconds });
    const loop = h('input', { type: 'checkbox', checked: cur.loop });
    const target = h('select', {}, h('option', { value: '', text: t('svg.wholeDrawing') }), ...objects().map((o) => h('option', { value: o.id, selected: o.id === cur.target, text: o.getAttribute('data-name') || `${o.nodeName} ${o.id}` })));
    target.value = cur.target || '';
    const preview = h('div', { class: 'sv-anim-p' });
    const now = () => ({ motion: motion.value, mode: mode.value, seconds: Number(secs.value) || 2, loop: loop.checked, target: target.value });
    const show = () => { clear(preview).append(h('img', { src: URL.createObjectURL(new Blob([animated(serialize({ editor: false }), now())], { type: 'image/svg+xml' })), alt: '' })); };
    for (const i of [motion, mode, secs, loop, target]) i.addEventListener('change', show);
    const body = h('div', { class: 'sv-dlg' }, preview,
      h('div', { class: 'sv-grid' }, fld('svg.motion', motion), fld('svg.mode', mode), fld('svg.seconds', secs), fld('svg.target', target), h('label', { class: 'sv-field sv-check' }, loop, h('span', { tx: 'svg.loop' }))),
      h('p', { class: 'sv-muted', tx: 'svg.motionHint' }),
      h('div', { class: 'sv-row sv-end' },
        S.motion ? txtBtn('svg.noMotion', () => { S.motion = null; paint_(); dlg.close(); }) : null,
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => { S.motion = now(); paint_(); dlg.close(); } } }, h('span', { tx: 'svg.keepMotion' }))));
    const dlg = openDialog({ titleKey: 'svg.animate', body });
    show();
  }
  /** The drawing with its motion (the target id must survive: motion goes on after optimizing). */
  const animated = (svg, m) => (m ? S.L.animate.animateSvg(svg, { ...m, target: m.target || undefined }) : svg);

  /** Clean export text: hidden layers out, optimized, colors for currentColor, motion when asked. */
  function exportText({ artboard = null, optimize = true, motion = true, color = null } = {}) {
    let svg = serialize({ artboard, editor: false });
    if (color) svg = svg.replace(/currentColor/g, color);
    if (optimize) svg = S.L.optimize.optimizeSvg(svg, { keepIds: !!(motion && S.motion) }).svg;
    return motion && S.motion ? animated(svg, S.motion) : svg;
  }
  async function saveDoc() {
    S.name = safeName(E?.nameIn.value || S.name);
    const r = await call('svg.save', { id: S.id, name: S.name, svg: serialize() });
    if (r?.id) { S.id = r.id; notify({ title: t('svg.saved'), tone: 'good' }); }
    return r;
  }
  function exportDialog() {
    const fmt = h('select', {}, ...['svg', 'png', 'pdf', 'ico', 'favicon', 'lottie'].map((f) => h('option', { value: f, text: t(`svg.fmt.${f}`) })));
    const ab = h('select', {}, h('option', { value: '-1', text: t('svg.allBoards') }), ...S.abs.map((a, i) => h('option', { value: String(i), selected: i === 0 && S.abs.length === 1, text: a.name })));
    const box = () => (Number(ab.value) >= 0 ? S.abs[Number(ab.value)] : docBox());
    const pw = h('input', { type: 'number', min: 1, max: 16384, value: Math.round(Math.max(box().w, 512)) });
    const ph = h('input', { type: 'number', min: 1, max: 16384, value: Math.round(Math.max(box().w, 512) * (box().h / box().w)) });
    pw.addEventListener('input', () => { ph.value = Math.round(Number(pw.value) * (box().h / box().w)); });
    ph.addEventListener('input', () => { pw.value = Math.round(Number(ph.value) * (box().w / box().h)); });
    const opt = h('input', { type: 'checkbox', checked: true });
    const mot = h('input', { type: 'checkbox', checked: !!S.motion, disabled: !S.motion });
    const hasCurrent = /currentColor/i.test(serialize());
    const col = h('input', { type: 'color', value: '#111111' });
    const appName = h('input', { value: S.name });
    const sizeF = h('div', { class: 'sv-row' }, fld('svg.width', pw), fld('svg.height', ph));
    const colF = fld('svg.iconColor', col), nameF = fld('svg.appName', appName);
    const optF = h('label', { class: 'sv-field sv-check' }, opt, h('span', { tx: 'svg.optimize' })), motF = h('label', { class: 'sv-field sv-check' }, mot, h('span', { tx: 'svg.withMotion' }));
    const note = h('p', { class: 'sv-muted' });
    const sync = () => {
      const f = fmt.value;
      sizeF.hidden = f !== 'png'; colF.hidden = !hasCurrent || f === 'svg'; nameF.hidden = f !== 'favicon';
      optF.hidden = f !== 'svg'; motF.hidden = !['svg', 'lottie'].includes(f) || !S.motion;
      note.textContent = t(`svg.fmtNote.${f}`);
    };
    fmt.addEventListener('change', sync); sync();
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => run().catch(fail) } }, icon('download'), h('span', { tx: 'svg.download' }));
    const lib2 = h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => saveDoc() } }, icon('save'), h('span', { tx: 'svg.saveLib' }));
    const toChat = chatApi() ? h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { const r = await saveDoc(); if (r?.id) { chatApi().addAssistant({ content: t('svg.chatDone', { name: `${S.name}.svg` }), images: [{ url: r.url, name: `${S.name}.svg` }] }); dlg.close(); } } } }, icon('chat'), h('span', { tx: 'svg.toChat' })) : null;
    const body = h('div', { class: 'sv-dlg' }, h('div', { class: 'sv-grid' }, fld('svg.format', fmt), fld('svg.artboard', ab)), sizeF, colF, nameF, optF, motF, note,
      h('div', { class: 'sv-row sv-end' }, toChat, lib2, go));
    const dlg = openDialog({ titleKey: 'svg.export', body });
    async function run() {
      const f = fmt.value, artboard = Number(ab.value) >= 0 ? S.abs[Number(ab.value)] : null;
      const color = hasCurrent ? col.value : null;
      const base = safeName(S.name).replace(/\s+/g, '-');
      const L = S.L;
      if (f === 'svg') { saveBlob(`${base}.svg`, exportText({ artboard, optimize: opt.checked, motion: mot.checked }), 'image/svg+xml'); return; }
      const flat = exportText({ artboard, optimize: true, motion: false, color });
      const b = artboard || docBox();
      if (f === 'png') {
        const w = Math.max(1, Math.min(16384, Number(pw.value) || 512)), hh = Math.max(1, Math.min(16384, Number(ph.value) || 512));
        const png = await svgToPng(flat, w, hh);
        saveBlob(`${base}-${w}x${hh}.png`, png, 'image/png');
        return;
      }
      if (f === 'pdf') { saveBlob(`${base}.pdf`, L.export.svgToPdf(flat), 'application/pdf'); return; }
      const square = async (s) => { const k = Math.max(b.w, b.h); const sq = flat.replace(/viewBox="[^"]*"/, `viewBox="${r2(b.x - (k - b.w) / 2)} ${r2(b.y - (k - b.h) / 2)} ${r2(k)} ${r2(k)}"`); return svgToPng(sq, s, s); };
      if (f === 'ico') {
        const list = [];
        for (const s of [16, 24, 32, 48, 64, 128, 256]) { const png = await square(s); if (pngOk(png)) list.push({ size: s, png }); }
        saveBlob(`${base}.ico`, L.export.icoFromPngs(list), 'image/x-icon');
        return;
      }
      if (f === 'favicon') {
        const pngs = {};
        for (const s of L.export.FAVICON_SIZES) pngs[s] = await square(s);
        const files = L.export.faviconFiles({ svg: flat, pngs, name: appName.value || S.name });
        saveBlob(`${base}-favicon.zip`, L.export.zipStore(files), 'application/zip');
        return;
      }
      if (f === 'lottie') {
        const m = mot.checked && S.motion ? S.motion : null;
        const json = L.animate.toLottie(flat, { motion: m?.motion, seconds: m?.seconds || 2, name: S.name });
        saveBlob(`${base}.json`, JSON.stringify(json), 'application/json');
      }
    }
  }

  /* ---------- outside requests ---------- */
  function lastChatImage() {
    const msgs = opts.chat?.current?.messages || window.hivedeskChat?.chat?.current?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) for (const im of [...(msgs[i].images || [])].reverse()) if (im?.url && im.kind !== 'video' && !/\.gif(?:$|\?)/.test(im.url)) return net.withToken(im.url);
    return null;
  }
  function handle(o = {}) {
    if (o.chat) opts.chat = o.chat;
    if (o.svg) return openText(o.svg, o.name || S.name);
    if (o.kind === 'trace') {
      const src = o.images?.[0]?.dataUrl || o.images?.[0]?.url || lastChatImage();
      if (!src && o.chat) notify({ title: t('svg.traceNoImage'), tone: 'info' });
      return traceDialog({ src });
    }
    if (o.kind && KINDS.includes(o.kind)) return generateDialog({ kind: o.kind, prompt: o.prompt || '', auto: !!o.auto });
    if (o.blank) return newDialog();
    return null;
  }

  showStart();
  if (Object.keys(opts).length) handle(opts);
  return { handle, dispose: () => { E = null; }, state: S, openText, serialize: () => (E ? serialize() : '') };
}
