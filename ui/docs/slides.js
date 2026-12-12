// The slide editor: the slides on the left, the slide on a stage you edit directly (text boxes, shapes and
// pictures you move with the mouse and resize by their handles, text you edit in place with bold, italic,
// underline, size, color, alignment and bullets), master layouts for new slides and for changing a slide, the
// themes of src/docs/themes.js, background colors, speaker notes under the slide, tables (cells edited in
// place, rows and columns added or removed) and charts (data typed in a small grid), slide transitions and
// entrance animations of the elements, "Redesign this slide" (src/docs/redesign.js through docs.redesign),
// presenting full screen (arrow keys, space or a click to go on, N shows the notes, Esc ends), a rotation
// handle above the selected element (Shift snaps to 15 degrees) and the presenter view: the audience sees the
// slides in a second window placed on the other screen, while this window shows the current and next slide,
// the notes, a timer and the buttons.
import { h, clear, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';
import * as net from '../js/net.js';
import { openDialog } from '../js/dialog.js';
import { tb, choice, colorWell, sep, pickFile, fileDataUrl, popMenu, clamp } from './common.js';
import { runsNodes, runsOf } from './doc.js';
import { chartSvg } from './sheet.js';

const PT_PX = 4 / 3;
const SHAPES = {
  rect: '<rect x="0" y="0" width="100" height="100"/>',
  roundRect: '<rect x="0" y="0" width="100" height="100" rx="12" ry="12"/>',
  ellipse: '<ellipse cx="50" cy="50" rx="50" ry="50"/>',
  triangle: '<polygon points="50,0 100,100 0,100"/>',
  diamond: '<polygon points="50,0 100,50 50,100 0,50"/>',
  rightArrow: '<polygon points="0,30 60,30 60,0 100,50 60,100 60,70 0,70"/>',
  leftArrow: '<polygon points="100,30 40,30 40,0 0,50 40,100 40,70 100,70"/>',
  star5: '<polygon points="50,0 61,35 98,35 68,57 79,91 50,70 21,91 32,57 2,35 39,35"/>',
  hexagon: '<polygon points="25,0 75,0 100,50 75,100 25,100 0,50"/>',
  chevron: '<polygon points="0,0 75,0 100,50 75,100 0,100 25,50"/>',
  pentagon: '<polygon points="50,0 100,38 82,100 18,100 0,38"/>',
  parallelogram: '<polygon points="25,0 100,0 75,100 0,100"/>',
  plus: '<polygon points="35,0 65,0 65,35 100,35 100,65 65,65 65,100 35,100 35,65 0,65 0,35 35,35"/>',
  heart: '<path d="M50 95 C 10 65 0 45 0 28 C 0 10 14 0 27 0 C 38 0 46 7 50 16 C 54 7 62 0 73 0 C 86 0 100 10 100 28 C 100 45 90 65 50 95 Z"/>',
  cloud: '<ellipse cx="50" cy="55" rx="48" ry="38"/>',
  line: '<line x1="0" y1="0" x2="100" y2="100"/>'
};
const PICK_SHAPES = ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'rightArrow', 'star5', 'hexagon', 'chevron', 'line'];
const LAYOUT_IDS = ['title', 'title-content', 'two-content', 'section', 'title-only', 'blank'];
const TRANSITIONS = ['none', 'fade', 'push', 'wipe', 'split', 'cover', 'zoom', 'dissolve'];
const ANIMS = ['none', 'appear', 'fade', 'fly', 'zoom', 'wipe'];
const CHART_TYPES = ['col', 'bar', 'line', 'area', 'pie'];

/** Chart data as tab separated text: a head row (blank, series names) then one row per category. */
export function chartToText(e) {
  const head = ['', ...e.series.map((x) => x.name)].join('\t');
  return [head, ...e.categories.map((c, i) => [c, ...e.series.map((x) => x.values[i] ?? 0)].join('\t'))].join('\n');
}

/** Tab, semicolon or comma separated text back into categories and series (numbers with , or . decimals). */
export function chartFromText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length < 2) return null;
  const sepOf = (l) => (l.includes('\t') ? '\t' : l.includes(';') ? ';' : ',');
  const cells = lines.map((l) => l.split(sepOf(l)).map((x) => x.trim()));
  const names = cells[0].slice(1);
  if (!names.length) return null;
  const num = (v) => { const n = Number(String(v).replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const rows = cells.slice(1);
  return { categories: rows.map((r) => r[0] || ''), series: names.map((name, k) => ({ name, values: rows.map((r) => num(r[k + 1] ?? 0)) })) };
}

/** One slide drawn at its own size (deck pixels); `editable` marks the elements for the editor. */
export function renderSlide(slide, deck, theme, themes, o = {}) {
  const { cssFont } = themes;
  const el = h('div', { class: 'dk-slide', style: `width:${deck.size.w}px;height:${deck.size.h}px;background:${slide.bg && slide.bg.startsWith('#') ? slide.bg : theme.colors.background};color:${theme.colors.text};font-family:${cssFont(theme.fonts.body)}` });
  if (slide.bg && slide.bg.startsWith('data:')) { el.style.backgroundImage = `url("${slide.bg}")`; el.style.backgroundSize = 'cover'; }
  for (const e of slide.elements) el.append(renderEl(e, theme, themes, o));
  return el;
}

function textBox(e, theme, cssFont, def) {
  const tx = h('div', { class: 'dk-tx', style: `justify-content:${{ middle: 'center', bottom: 'flex-end' }[e.valign] || 'flex-start'}` });
  const title = e.role === 'title';
  if (title) { tx.style.fontFamily = cssFont(theme.fonts.heading); tx.style.color = theme.colors.primary; tx.style.fontWeight = '600'; }
  let n = 0;
  for (const p of e.paras || []) {
    const pe = h('p', {});
    if (p.bullet) { pe.dataset.bullet = p.bullet === 'number' ? 'number' : '1'; n++; pe.dataset.n = String(n); } else n = 0;
    if (p.level) pe.dataset.level = String(p.level);
    const size = p.size || e.size || def;
    pe.style.fontSize = `${size * PT_PX}px`;
    pe.dataset.size = String(size);
    if (p.align) pe.style.textAlign = p.align;
    pe.append(...runsNodes(p.runs));
    if (!pe.firstChild) pe.append(h('br'));
    tx.append(pe);
  }
  return tx;
}

function renderEl(e, theme, themes, o) {
  const { cssFont } = themes;
  const box = h('div', { class: `dk-el dk-${e.type}`, dataset: { id: e.id }, style: `left:${e.x}px;top:${e.y}px;width:${e.w}px;height:${e.h}px${e.rot ? `;transform:rotate(${e.rot}deg)` : ''}` });
  if (e.type === 'text') {
    if (e.fill) box.style.background = e.fill;
    if (e.line?.color) box.style.border = `${e.line.width || 1}px solid ${e.line.color}`;
    box.append(textBox(e, theme, cssFont, e.role === 'title' ? 32 : 18));
  } else if (e.type === 'shape') {
    const fill = e.shape === 'line' ? 'none' : e.fill || theme.colors.primary;
    const stroke = e.line?.color || (e.shape === 'line' ? e.fill || theme.colors.primary : 'none');
    box.insertAdjacentHTML('beforeend', `<svg class="dk-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g fill="${fill}" stroke="${stroke}" stroke-width="${e.line?.width || (e.shape === 'line' ? 3 : 0)}" vector-effect="non-scaling-stroke">${(SHAPES[e.shape] || SHAPES.rect).replace(/\/>/g, ' vector-effect="non-scaling-stroke"/>')}</g></svg>`);
    if (e.paras?.length || o.editable) {
      const tx = textBox({ ...e, valign: e.valign || 'middle' }, theme, cssFont, 18);
      if (fill !== 'none' && e.role !== 'title') tx.style.color = themes.inkOn(fill);
      for (const p of tx.children) if (!p.style.textAlign) p.style.textAlign = 'center';
      box.append(tx);
    }
  } else if (e.type === 'image') {
    box.append(h('img', { src: e.src, alt: e.alt || '', draggable: false }));
  } else if (e.type === 'table') {
    const table = h('table', { class: 'dk-table' });
    e.rows.forEach((r, ri) => table.append(h('tr', {}, r.map((c) => h(e.header !== false && ri === 0 ? 'th' : 'td', { style: c.fill ? `background:${c.fill}` : '' }, runsNodes(c.runs))))));
    box.append(table);
  } else if (e.type === 'chart') {
    box.append(chartSvg(e.chart, { categories: { values: e.categories }, series: e.series }, theme.chart || [theme.colors.primary], e.w, e.h, theme.colors.text));
  }
  return box;
}

/** Paragraphs of an edited text box (bullets and levels kept from the paragraph marks). */
function parasFrom(tx) {
  const out = [];
  const blocks = [...tx.childNodes].filter((n) => n.nodeType === 1 || n.nodeValue.trim());
  for (const n of blocks) {
    if (n.nodeType === 3) { out.push({ runs: [{ text: n.nodeValue }] }); continue; }
    const p = { runs: runsOf(n) };
    if (n.dataset?.bullet) p.bullet = n.dataset.bullet === 'number' ? 'number' : true;
    if (n.dataset?.level) p.level = Number(n.dataset.level);
    if (n.dataset?.size) p.size = Number(n.dataset.size);
    if (n.style?.textAlign) p.align = n.style.textAlign;
    out.push(p);
  }
  return out.length ? out : [{ runs: [] }];
}

/**
 * Mounts the slide editor.
 * @param {HTMLElement} host
 * @param {{ model: object, lib: object, onChange: () => void }} o
 */
export function mountSlides(host, o) {
  const { lib } = o;
  const D = structuredClone(o.model);
  const S = { cur: 0, sel: null, editing: null, scale: 1 };
  const undo = [];
  const redo = [];
  const theme = () => lib.themes.themeById(D.theme);
  const slide = () => D.slides[S.cur];
  const elOf = (id) => slide().elements.find((e) => e.id === id);

  const bar = h('div', { class: 'dc-bar', role: 'toolbar', ta: 'docs.slides.toolbar' });
  const list = h('div', { class: 'dk-list', role: 'listbox', ta: 'docs.slides.list' });
  const stageInner = h('div', { class: 'dk-stage-in' });
  const stage = h('div', { class: 'dk-stage' }, stageInner);
  const notes = h('textarea', { class: 'dk-notes', tp: 'docs.slides.notesPh', ta: 'docs.slides.notes', on: { input: () => { slide().notes = notes.value; o.onChange(); }, keydown: (e) => e.stopPropagation() } });
  const main = h('div', { class: 'dk-main' }, stage, notes);
  host.append(bar, h('div', { class: 'dk-body' }, list, main));

  const snap = () => JSON.stringify({ slides: D.slides, theme: D.theme, cur: S.cur });
  function before() { undo.push(snap()); if (undo.length > 100) undo.shift(); redo.length = 0; }
  function back(from, to) {
    if (!from.length) return;
    endEdit();
    to.push(snap());
    const s = JSON.parse(from.pop());
    D.slides = s.slides;
    D.theme = s.theme;
    S.cur = Math.min(s.cur, D.slides.length - 1);
    S.sel = null;
    changed();
  }
  function changed() { paintList(); paintStage(); o.onChange(); }

  /* the slide list */
  function paintList() {
    clear(list);
    const th = theme();
    const k = 148 / D.size.w;
    D.slides.forEach((s, i) => {
      const mini = renderSlide(s, D, th, lib.themes);
      mini.style.transform = `scale(${k})`;
      const item = h('button', { type: 'button', role: 'option', class: 'dk-thumb', 'aria-selected': String(i === S.cur), ta: 'docs.slides.slideN', txArgs: { n: i + 1 }, on: { click: () => go(i) } },
        h('span', { class: 'dk-num', text: String(i + 1) }), h('span', { class: 'dk-mini', style: `width:${Math.round(D.size.w * k)}px;height:${Math.round(D.size.h * k)}px` }, mini));
      list.append(item);
    });
  }

  function go(i) {
    endEdit();
    S.cur = clamp(i, 0, D.slides.length - 1);
    S.sel = null;
    paintList();
    paintStage();
    list.children[S.cur]?.scrollIntoView?.({ block: 'nearest' });
  }

  /* the stage */
  function fit() {
    const w = stage.clientWidth || 640;
    S.scale = Math.max(0.2, Math.min(1.5, (w - 24) / D.size.w));
    stageInner.style.width = `${Math.round(D.size.w * S.scale)}px`;
    stageInner.style.height = `${Math.round(D.size.h * S.scale)}px`;
    const sl = stageInner.firstChild;
    if (sl) sl.style.transform = `scale(${S.scale})`;
  }

  function paintStage() {
    clear(stageInner);
    const sl = renderSlide(slide(), D, theme(), lib.themes, { editable: true });
    stageInner.append(sl);
    for (const box of sl.querySelectorAll('.dk-el')) {
      box.addEventListener('pointerdown', (e) => pointerDown(e, box));
      box.addEventListener('dblclick', () => startEdit(box));
    }
    sl.addEventListener('pointerdown', (e) => { if (e.target === sl) { endEdit(); S.sel = null; paintSel(); } });
    notes.value = slide().notes || '';
    fit();
    paintSel();
  }

  function paintSel() {
    const sl = stageInner.firstChild;
    if (!sl) return;
    for (const x of sl.querySelectorAll('.dk-handle')) x.remove();
    for (const b of sl.querySelectorAll('.dk-el.on')) b.classList.remove('on');
    const box = S.sel && sl.querySelector(`[data-id="${S.sel}"]`);
    if (box) {
      box.classList.add('on');
      if (S.editing !== S.sel) for (const corner of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
        box.append(h('span', { class: `dk-handle dk-h-${corner}`, style: `--k:${1 / S.scale}`, on: { pointerdown: (e) => resize(e, corner) } }));
      }
      if (S.editing !== S.sel) box.append(h('span', { class: 'dk-rot', style: `--k:${1 / S.scale}`, ta: 'docs.slides.rotate', title: t('docs.slides.rotate'), on: { pointerdown: (e) => rotate(e) } }));
    }
    syncBar();
  }

  function pointerDown(e, box) {
    if (e.button !== 0) return;
    const id = box.dataset.id;
    if (S.editing === id) return;
    endEdit();
    if (e.target.classList.contains('dk-handle')) return;
    e.preventDefault();
    S.sel = id;
    paintSel();
    stage.focus();
    const el = elOf(id);
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = el.x;
    const oy = el.y;
    let moved = false;
    const onMove = (ev) => {
      const dx = (ev.clientX - sx) / S.scale;
      const dy = (ev.clientY - sy) / S.scale;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      if (!moved) { before(); moved = true; }
      el.x = Math.round(clamp(ox + dx, -el.w + 10, D.size.w - 10));
      el.y = Math.round(clamp(oy + dy, -el.h + 10, D.size.h - 10));
      box.style.left = `${el.x}px`;
      box.style.top = `${el.y}px`;
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); if (moved) { paintList(); o.onChange(); } };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function resize(e, corner) {
    e.preventDefault();
    e.stopPropagation();
    const el = elOf(S.sel);
    const box = stageInner.querySelector(`[data-id="${S.sel}"]`);
    if (!el || !box) return;
    before();
    const sx = e.clientX;
    const sy = e.clientY;
    const o0 = { x: el.x, y: el.y, w: el.w, h: el.h };
    const keep = el.type === 'image' && el.h ? el.w / el.h : 0;
    const onMove = (ev) => {
      const dx = (ev.clientX - sx) / S.scale;
      const dy = (ev.clientY - sy) / S.scale;
      let { x, y, w, h: hh } = o0;
      if (corner.includes('e')) w = o0.w + dx;
      if (corner.includes('s')) hh = o0.h + dy;
      if (corner.includes('w')) { w = o0.w - dx; x = o0.x + dx; }
      if (corner.includes('n')) { hh = o0.h - dy; y = o0.y + dy; }
      if (keep && corner.length === 2 && !ev.shiftKey) { hh = w / keep; if (corner.includes('n')) y = o0.y + o0.h - hh; }
      if (w < 12) { if (corner.includes('w')) x -= 12 - w; w = 12; }
      if (hh < 12) { if (corner.includes('n')) y -= 12 - hh; hh = 12; }
      Object.assign(el, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) });
      Object.assign(box.style, { left: `${el.x}px`, top: `${el.y}px`, width: `${el.w}px`, height: `${el.h}px` });
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); paintStage(); paintList(); o.onChange(); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /** Turns the selected element around its center; Shift snaps to 15 degrees, near a right angle it sticks. */
  function rotate(e) {
    e.preventDefault();
    e.stopPropagation();
    const el = elOf(S.sel);
    const box = stageInner.querySelector(`[data-id="${S.sel}"]`);
    if (!el || !box) return;
    before();
    const r = box.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const tip = h('span', { class: 'dk-rot-tip', style: `--k:${1 / S.scale}` });
    box.append(tip);
    const onMove = (ev) => {
      let a = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
      if (ev.shiftKey) a = Math.round(a / 15) * 15;
      a = ((Math.round(a) % 360) + 360) % 360;
      for (const k of [0, 90, 180, 270, 360]) if (Math.abs(a - k) <= 3) a = k % 360;
      if (a) el.rot = a; else delete el.rot;
      box.style.transform = a ? `rotate(${a}deg)` : '';
      tip.textContent = `${a}\u00b0`;
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); paintStage(); paintList(); o.onChange(); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /* editing text in place */
  function startEdit(box) {
    const el = elOf(box.dataset.id);
    if (el?.type === 'chart') { chartData(el); return; }
    if (el?.type === 'table') { editTable(box, el); return; }
    if (!el || (el.type !== 'text' && el.type !== 'shape')) return;
    endEdit();
    before();
    S.sel = el.id;
    S.editing = el.id;
    paintSel();
    const tx = box.querySelector('.dk-tx');
    if (!tx) return;
    tx.contentEditable = 'true';
    tx.spellcheck = true;
    tx.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); endEdit(); }
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(k)) { e.preventDefault(); document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[k]); }
      if (e.key === 'Tab') {
        e.preventDefault();
        const p = currentPara(tx);
        if (p) { const lv = clamp(Number(p.dataset.level || 0) + (e.shiftKey ? -1 : 1), 0, 4); if (lv) p.dataset.level = String(lv); else delete p.dataset.level; }
      }
    });
    tx.addEventListener('paste', (e) => { const text = e.clipboardData?.getData('text/plain'); if (text == null) return; e.preventDefault(); document.execCommand('insertText', false, text); });
    tx.focus();
    const r = document.createRange();
    r.selectNodeContents(tx);
    r.collapse(false);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(r);
  }

  function currentPara(tx) {
    let n = document.getSelection()?.anchorNode;
    if (n?.nodeType === 3) n = n.parentNode;
    while (n && n.parentNode !== tx) n = n.parentNode;
    return n && n.nodeType === 1 ? n : null;
  }

  /** Table cells become editable in place; Tab goes to the next cell. */
  function editTable(box, el) {
    endEdit();
    before();
    S.sel = el.id;
    S.editing = el.id;
    paintSel();
    const cells = [...box.querySelectorAll('th, td')];
    cells.forEach((c, i) => {
      c.contentEditable = 'true';
      c.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); endEdit(); }
        if (e.key === 'Tab') { e.preventDefault(); cells[clamp(i + (e.shiftKey ? -1 : 1), 0, cells.length - 1)].focus(); }
      });
      c.addEventListener('paste', (e) => { const text = e.clipboardData?.getData('text/plain'); if (text == null) return; e.preventDefault(); document.execCommand('insertText', false, text); });
    });
    cells[0]?.focus();
  }

  /** The text of each table cell back into the model (formatting kept when a cell's text did not change). */
  function tableFrom(box, el) {
    const trs = [...box.querySelectorAll('tr')];
    el.rows = el.rows.map((row, ri) => row.map((cell, ci) => {
      const node = trs[ri]?.children[ci];
      if (!node) return cell;
      const text = node.innerText ?? node.textContent ?? '';
      const clean = text.replace(/\n+$/, '');
      return clean === lib.model.runsText(cell.runs) ? cell : { ...cell, runs: clean ? [{ text: clean }] : [] };
    }));
  }

  function tableOp(op) {
    const el = elOf(S.sel);
    if (el?.type !== 'table') return;
    endEdit();
    before();
    const cols = el.rows[0]?.length || 1;
    if (op === 'row+') el.rows.push(Array.from({ length: cols }, () => ({ runs: [] })));
    if (op === 'col+') el.rows = el.rows.map((r) => [...r, { runs: [] }]);
    if (op === 'row-' && el.rows.length > 1) el.rows.pop();
    if (op === 'col-' && cols > 1) el.rows = el.rows.map((r) => r.slice(0, -1));
    if (op === 'head') el.header = el.header === false;
    changed();
  }

  /** The data of a chart in a small dialog: type, then the numbers as rows (pasted from a sheet works too). */
  function chartData(el) {
    endEdit();
    const area = h('textarea', { class: 'dk-chart-data', rows: '8', spellcheck: false, ta: 'docs.slides.chartData', value: chartToText(el) });
    const type = choice('docs.sheet.chartType', CHART_TYPES.map((k) => [k, t(`docs.chart.${k}`)]), el.chart, () => {});
    const err = h('p', { class: 'dk-chart-err', hidden: true, tx: 'docs.slides.chartBad' });
    const save = h('button', { type: 'button', class: 'dc-btn dc-btn-p', tx: 'docs.slides.chartSave' });
    const body = h('div', { class: 'dk-chart-dlg' }, h('p', { class: 'dk-chart-help', tx: 'docs.slides.chartHelp' }), type, area, err, h('div', { class: 'dk-chart-acts' }, save));
    const dlg = openDialog({ titleKey: 'docs.slides.chartData', body });
    area.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); document.execCommand('insertText', false, '\t'); } });
    save.addEventListener('click', () => {
      const data = chartFromText(area.value);
      if (!data) { err.hidden = false; return; }
      before();
      Object.assign(el, data, { chart: type.value });
      dlg.close();
      changed();
    });
  }

  function endEdit() {
    if (!S.editing) return;
    const id = S.editing;
    S.editing = null;
    const box = stageInner.querySelector(`[data-id="${id}"]`);
    const el = elOf(id);
    const tx = box?.querySelector('.dk-tx');
    if (el?.type === 'table' && box) tableFrom(box, el);
    if (el && tx) { el.paras = parasFrom(tx); tx.contentEditable = 'false'; }
    paintStage();
    paintList();
    o.onChange();
  }

  /* adding and changing */
  function add(el) {
    endEdit();
    before();
    const e = { id: lib.model.uid(), ...el };
    slide().elements.push(e);
    S.sel = e.id;
    changed();
    return e;
  }
  const addText = () => add({ type: 'text', x: 200, y: 200, w: 560, h: 80, paras: [{ runs: [{ text: t('docs.slides.newText') }], size: 24 }] });
  const addTable = (rows, cols) => add({ type: 'table', header: true, x: 80, y: 140, w: 800, h: Math.min(360, 44 * rows), rows: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => ({ runs: r === 0 ? [{ text: t('docs.slides.colN', { n: c + 1 }) }] : [] }))) });
  const addChart = () => {
    const e = add({ type: 'chart', chart: 'col', x: 160, y: 130, w: 640, h: 360, categories: ['T1', 'T2', 'T3', 'T4'], series: [{ name: t('docs.slides.seriesN', { n: 1 }), values: [12, 19, 15, 24] }] });
    chartData(e);
  };
  const addShape = (shape) => add({ type: 'shape', shape, x: 380, y: 170, w: 200, h: shape === 'line' ? 120 : 200, fill: theme().colors.accent, ...(shape === 'line' ? { line: { color: theme().colors.primary, width: 3 } } : {}) });
  async function addImage() {
    const f = await pickFile('image/png,image/jpeg,image/gif,image/webp');
    if (!f) return;
    const src = await fileDataUrl(f);
    const img = new Image();
    await new Promise((r) => { img.onload = r; img.onerror = r; img.src = src; });
    const w0 = img.naturalWidth || 400;
    const h0 = img.naturalHeight || 300;
    const k = Math.min(1, 480 / w0, 360 / h0);
    add({ type: 'image', src, alt: f.name.replace(/\.[^.]+$/, ''), x: Math.round((D.size.w - w0 * k) / 2), y: Math.round((D.size.h - h0 * k) / 2), w: Math.round(w0 * k), h: Math.round(h0 * k) });
  }

  function newSlide(layout) {
    endEdit();
    before();
    const s = lib.model.slideFromLayout(layout, []);
    D.slides.splice(S.cur + 1, 0, s);
    S.cur += 1;
    S.sel = null;
    changed();
  }

  /** Applies a master layout to the current slide: the texts of title and body boxes move to the new boxes. */
  function setLayout(layout) {
    endEdit();
    before();
    const s = slide();
    const byRole = (role) => s.elements.filter((e) => e.type === 'text' && e.role === role);
    const fresh = lib.model.slideFromLayout(layout, []);
    const used = new Set();
    for (const ph of fresh.elements) {
      const old = byRole(ph.role).find((e) => !used.has(e.id));
      if (old) { used.add(old.id); ph.paras = old.paras; }
    }
    s.elements = [...fresh.elements, ...s.elements.filter((e) => !(e.type === 'text' && e.role && used.has(e.id)) && !(e.type === 'text' && e.role && !used.has(e.id) && !lib.model.parasText(e.paras).trim()))];
    s.layout = layout;
    S.sel = null;
    changed();
  }

  function removeSel() {
    if (!S.sel) return;
    endEdit();
    before();
    slide().elements = slide().elements.filter((e) => e.id !== S.sel);
    S.sel = null;
    changed();
  }

  function arrange(where) {
    const els = slide().elements;
    const i = els.findIndex((e) => e.id === S.sel);
    if (i < 0) return;
    before();
    const [e] = els.splice(i, 1);
    if (where === 'front') els.push(e); else els.unshift(e);
    changed();
  }

  function slideOp(op) {
    endEdit();
    before();
    const i = S.cur;
    if (op === 'dup') { const c = structuredClone(D.slides[i]); c.id = lib.model.uid('s'); for (const e of c.elements) e.id = lib.model.uid(); D.slides.splice(i + 1, 0, c); S.cur = i + 1; }
    if (op === 'del') { if (D.slides.length > 1) { D.slides.splice(i, 1); S.cur = Math.min(i, D.slides.length - 1); } }
    if (op === 'up' && i > 0) { [D.slides[i - 1], D.slides[i]] = [D.slides[i], D.slides[i - 1]]; S.cur = i - 1; }
    if (op === 'down' && i < D.slides.length - 1) { [D.slides[i + 1], D.slides[i]] = [D.slides[i], D.slides[i + 1]]; S.cur = i + 1; }
    S.sel = null;
    changed();
  }

  /** Changes the paragraphs of the selected box (or the paragraph being edited). */
  function paraStyle(fn) {
    if (S.editing) {
      const tx = stageInner.querySelector(`[data-id="${S.editing}"] .dk-tx`);
      const p = tx && currentPara(tx);
      const targets = p ? [p] : tx ? [...tx.children] : [];
      for (const pe of targets) fn(null, pe);
      return;
    }
    const el = elOf(S.sel);
    if (!el?.paras) return;
    before();
    for (const p of el.paras) fn(p, null);
    changed();
  }
  const setSize = (size) => paraStyle((p, pe) => { if (p) p.size = size; else { pe.dataset.size = String(size); pe.style.fontSize = `${size * PT_PX}px`; } });
  const setAlign = (a) => paraStyle((p, pe) => { if (p) p.align = a; else pe.style.textAlign = a; });
  const toggleBullets = () => paraStyle((p, pe) => { if (p) { if (p.bullet) delete p.bullet; else p.bullet = true; } else if (pe.dataset.bullet) delete pe.dataset.bullet; else pe.dataset.bullet = '1'; });
  const mark = (cmd, key) => { if (S.editing) { document.execCommand(cmd); return; } paraStyle((p) => { const on = !p.runs.every((r) => r[key]); for (const r of p.runs) { if (on) r[key] = true; else delete r[key]; } }); };
  function setColor(c) {
    if (S.editing) { document.execCommand('foreColor', false, c); return; }
    paraStyle((p) => { for (const r of p.runs) r.color = c; });
  }
  function setFill(c) {
    const el = elOf(S.sel);
    if (!el) { before(); slide().bg = c; changed(); return; }
    if (el.type !== 'shape' && el.type !== 'text') return;
    before();
    if (el.shape === 'line') el.line = { ...(el.line || {}), color: c }; else el.fill = c;
    changed();
  }

  /* transitions, animations and redesign */
  function setTransition(type) {
    before();
    if (type === 'none') delete slide().transition; else slide().transition = { type, dur: 500 };
    changed();
  }
  function setAnim(type) {
    const el = elOf(S.sel);
    if (!el) { o.notify?.(t('docs.slides.animHelp')); return; }
    before();
    if (type === 'none') delete el.anim;
    else el.anim = { type, order: el.anim?.order ?? 1 + Math.max(0, ...slide().elements.filter((x) => x.anim).map((x) => x.anim.order || 0)) };
    changed();
  }
  const lastDesign = new Map();
  async function redesignSlide(btn) {
    endEdit();
    const s = slide();
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      const r = await net.command('docs.redesign', { slide: s, theme: D.theme, after: lastDesign.get(s.id), size: D.size });
      if (slide() !== s) return;
      before();
      const keep = { notes: s.notes, ...(s.transition ? { transition: s.transition } : {}), ...(s.bg ? { bg: s.bg } : {}) };
      D.slides[S.cur] = { ...r.slide, ...keep, id: s.id };
      lastDesign.set(s.id, r.design);
      S.sel = null;
      changed();
      o.notify?.(t('docs.slides.redesigned', { name: t(`docs.slides.design.${r.design}`) }));
    } catch (err) {
      o.notify?.(err?.message || t('docs.slides.redesignFail'));
    } finally {
      btn.disabled = false;
      btn.classList.remove('busy');
    }
  }

  /* presenting */
  function present(from = S.cur) {
    endEdit();
    let i = from;
    let showNotes = false;
    const view = h('div', { class: 'dk-present', role: 'dialog', 'aria-modal': 'true', ta: 'docs.slides.present', tabindex: '-1' });
    const count = h('div', { class: 'dk-count' });
    const note = h('div', { class: 'dk-pnotes', hidden: true });
    const holder = h('div', { class: 'dk-pslide' });
    view.append(holder, note, count);
    // Elements with an entrance animation wait for a click, in their order; then the next slide comes in
    // with its transition.
    let steps = [];
    let shown = 0;
    let enter = '';
    const animated = (sl) => [...sl.elements].filter((e) => e.anim && e.anim.type !== 'none').sort((a, b) => (a.anim.order || 0) - (b.anim.order || 0)).map((e) => e.id);
    const reveal = () => {
      const id = steps[shown++];
      const node = holder.querySelector(`[data-id="${id}"]`);
      const el = D.slides[i].elements.find((e) => e.id === id);
      if (node) { node.style.visibility = ''; node.classList.add(`dk-an-${el?.anim?.type || 'appear'}`); }
    };
    const forward = () => { if (shown < steps.length) reveal(); else if (i < D.slides.length - 1) { i++; enter = D.slides[i].transition?.type || ''; paint(true); } else close(); };
    const backward = () => { if (i > 0) { i--; enter = ''; paint(true, true); } };
    const paint = (fresh = false, all = false) => {
      if (fresh) { steps = animated(D.slides[i]); shown = all ? steps.length : 0; }
      clear(holder);
      const sl = renderSlide(D.slides[i], D, theme(), lib.themes);
      for (const id of steps.slice(shown)) { const n = sl.querySelector(`[data-id="${id}"]`); if (n) n.style.visibility = 'hidden'; }
      holder.className = `dk-pslide${enter ? ` dk-tr-${enter}` : ''}`;
      enter = '';
      const k = Math.min((view.clientWidth || window.innerWidth) / D.size.w, ((view.clientHeight || window.innerHeight) - (showNotes ? 120 : 0)) / D.size.h);
      sl.style.transform = `scale(${k})`;
      holder.style.width = `${D.size.w * k}px`;
      holder.style.height = `${D.size.h * k}px`;
      holder.append(sl);
      count.textContent = `${i + 1} / ${D.slides.length}`;
      note.hidden = !showNotes;
      note.textContent = D.slides[i].notes || t('docs.slides.noNotes');
    };
    const onFull = () => { if (!document.fullscreenElement && view.isConnected) paint(); };
    const onResize = () => paint();
    const close = () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('fullscreenchange', onFull);
      window.removeEventListener('resize', onResize);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      view.remove();
      go(i);
    };
    const key = (e) => {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); forward(); } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); backward(); } else if (e.key === 'Home') { e.preventDefault(); i = 0; paint(true); } else if (e.key === 'End') { e.preventDefault(); i = D.slides.length - 1; paint(true, true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key.toLowerCase() === 'n') { showNotes = !showNotes; paint(); }
    };
    view.addEventListener('click', (e) => { if (e.clientX < (view.clientWidth || window.innerWidth) / 4) backward(); else forward(); });
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFull);
    document.body.append(view);
    try { view.requestFullscreen?.().catch(() => {}); } catch { /* the overlay covers the window anyway */ }
    view.focus();
    paint(true);
  }

  /**
   * The presenter view: the audience window goes to the second screen (the browser asks once for the screens),
   * this window keeps the current slide, the next one, the notes, a timer and the buttons. Keys and clicks work
   * in both windows. When the second window cannot open, the normal full screen show starts.
   */
  function presenter(from = S.cur) {
    endEdit();
    const pop = window.open('', 'hivedesk-audience', 'popup=yes,width=960,height=540');
    if (!pop) { o.notify?.(t('docs.slides.pv.blocked')); present(from); return; }
    const pd = pop.document;
    pd.open();
    pd.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    pd.close();
    pd.title = t('docs.slides.pv.audience');
    pd.documentElement.dataset.theme = document.documentElement.dataset.theme || '';
    const base = pd.createElement('base');
    base.href = location.href;
    pd.head.append(base);
    for (const n of document.querySelectorAll('link[rel="stylesheet"], style')) pd.head.append(pd.importNode(n, true));
    const css = pd.createElement('style');
    css.textContent = 'html,body{margin:0;height:100%;background:#000;overflow:hidden;cursor:none}.dk-aud{position:fixed;inset:0;display:flex;align-items:center;justify-content:center}';  // i18n-ok: CSS
    pd.head.append(css);
    const aud = pd.createElement('div');
    aud.className = 'dk-aud';
    const audHolder = pd.createElement('div');
    audHolder.className = 'dk-pslide';
    aud.append(audHolder);
    pd.body.append(aud);
    // to the other screen when the browser knows the screens (Window Management); otherwise it stays a window
    // the person drags there, and a double click makes it full screen
    (async () => {
      try {
        if (!('getScreenDetails' in window)) return;
        const det = await window.getScreenDetails();
        const other = det.screens.find((x) => x !== det.currentScreen);
        if (other && !pop.closed) { pop.moveTo(other.availLeft, other.availTop); pop.resizeTo(other.availWidth, other.availHeight); paint(); }
      } catch { /* no permission: the window stays where it opened */ }
    })();

    let i = from;
    let steps = [];
    let shown = 0;
    let enter = '';
    const started = Date.now();
    const animated = (sl) => [...sl.elements].filter((e) => e.anim && e.anim.type !== 'none').sort((a, b) => (a.anim.order || 0) - (b.anim.order || 0)).map((e) => e.id);
    const cur = h('div', { class: 'dk-pslide dk-pv-cur' });
    const next = h('div', { class: 'dk-pslide dk-pv-next' });
    const notesBox = h('div', { class: 'dk-pv-notes' });
    const clock = h('span', { class: 'dk-pv-time', role: 'timer' });
    const count = h('span', { class: 'dk-pv-count' });
    const view = h('div', { class: 'dk-pv', role: 'dialog', 'aria-modal': 'true', ta: 'docs.slides.pv.title', tabindex: '-1' },
      h('div', { class: 'dk-pv-main' }, h('div', { class: 'dk-pv-left' }, cur),
        h('div', { class: 'dk-pv-side' }, h('div', { class: 'dk-pv-label', tx: 'docs.slides.pv.next' }), next, h('div', { class: 'dk-pv-label', tx: 'docs.slides.notes' }), notesBox)),
      h('div', { class: 'dk-pv-bar' },
        h('button', { type: 'button', class: 'dc-btn', on: { click: () => backward() } }, h('span', { tx: 'docs.slides.pv.prev' })),
        h('button', { type: 'button', class: 'dc-btn dc-btn-p', on: { click: () => forward() } }, h('span', { tx: 'docs.slides.pv.nextBtn' })),
        count, h('span', { class: 'wp-grow' }), clock,
        h('button', { type: 'button', class: 'dc-btn', on: { click: () => close() } }, icon('x'), h('span', { tx: 'docs.slides.pv.end' }))));
    const fitInto = (holder, slideNode, w, hh) => {
      const k = Math.max(0.05, Math.min(w / D.size.w, hh / D.size.h));
      slideNode.style.transform = `scale(${k})`;
      holder.style.width = `${D.size.w * k}px`;
      holder.style.height = `${D.size.h * k}px`;
      holder.replaceChildren(slideNode);
    };
    const slideWith = (n, hideFrom) => {
      const sl = renderSlide(D.slides[n], D, theme(), lib.themes);
      if (hideFrom != null) for (const id of steps.slice(hideFrom)) { const x = sl.querySelector(`[data-id="${id}"]`); if (x) x.style.visibility = 'hidden'; }
      return sl;
    };
    function paint(fresh = false, all = false) {
      if (fresh) { steps = animated(D.slides[i]); shown = all ? steps.length : 0; }
      if (!pop.closed) {
        audHolder.className = `dk-pslide${enter ? ` dk-tr-${enter}` : ''}`;
        fitInto(audHolder, pd.importNode(slideWith(i, shown), true), pop.innerWidth || 960, pop.innerHeight || 540);
      }
      enter = '';
      const left = view.querySelector('.dk-pv-left');
      fitInto(cur, slideWith(i, shown), (left?.clientWidth || 640) - 16, (left?.clientHeight || 400) - 16);
      if (i < D.slides.length - 1) fitInto(next, slideWith(i + 1, null), 260, 146); else next.replaceChildren(h('div', { class: 'dk-pv-end', tx: 'docs.slides.pv.last' }));
      notesBox.textContent = D.slides[i].notes || t('docs.slides.noNotes');
      count.textContent = `${i + 1} / ${D.slides.length}`;
    }
    const reveal = () => {
      const id = steps[shown++];
      const el = D.slides[i].elements.find((e) => e.id === id);
      for (const root of [audHolder, cur]) { const n = root.querySelector(`[data-id="${id}"]`); if (n) { n.style.visibility = ''; n.classList.add(`dk-an-${el?.anim?.type || 'appear'}`); } }
    };
    const forward = () => { if (shown < steps.length) reveal(); else if (i < D.slides.length - 1) { i++; enter = D.slides[i].transition?.type || ''; paint(true); } else close(); };
    const backward = () => { if (i > 0) { i--; enter = ''; paint(true, true); } };
    const tick = () => { const s = Math.floor((Date.now() - started) / 1000); clock.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const timer = setInterval(() => { tick(); if (pop.closed && view.isConnected) close(); }, 1000);
    const key = (e) => {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); forward(); } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); backward(); } else if (e.key === 'Home') { e.preventDefault(); i = 0; paint(true); } else if (e.key === 'End') { e.preventDefault(); i = D.slides.length - 1; paint(true, true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', onResize);
      try { pop.close(); } catch { /* gone */ }
      view.remove();
      go(i);
    }
    const onResize = () => paint();
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onResize);
    pd.addEventListener('keydown', key, true);
    aud.addEventListener('click', (e) => { if (e.clientX < (pop.innerWidth || 960) / 4) backward(); else forward(); });
    aud.addEventListener('dblclick', () => { try { if (pd.fullscreenElement) pd.exitFullscreen(); else pd.documentElement.requestFullscreen(); } catch { /* not allowed */ } });
    pop.addEventListener('resize', onResize);
    pop.addEventListener('pagehide', () => { if (!closed) setTimeout(() => { if (pop.closed) close(); }, 50); });
    document.body.append(view);
    view.focus();
    tick();
    requestAnimationFrame(() => paint(true));
  }

  /* toolbar */
  const sizeSel = choice('docs.slides.size', [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 60, 72].map((n) => [n, String(n)]), 18, (v) => setSize(Number(v)), 'dc-sel-s');
  const themeSel = choice('docs.theme', lib.themes.THEMES.map((x) => [x.id, x.name]), typeof D.theme === 'string' ? D.theme : D.theme?.id, (v) => { endEdit(); before(); D.theme = v; changed(); });
  if (typeof D.theme === 'object' && D.theme?.id) themeSel.prepend(h('option', { value: D.theme.id, text: D.theme.name, selected: true }));
  const redesignBtn = h('button', { type: 'button', class: 'dc-btn', ta: 'docs.slides.redesignTip', title: t('docs.slides.redesignTip'), on: { click: () => redesignSlide(redesignBtn) } }, icon('sparkle'), h('span', { tx: 'docs.slides.redesign' }));
  bar.append(
    tb('undo', 'docs.undo', () => back(undo, redo)), tb('redo', 'docs.redo', () => back(redo, undo)), sep(),
    tb('plus', 'docs.slides.new', (e) => popMenu(e.currentTarget, LAYOUT_IDS.map((l) => ({ label: t(`docs.layout.${l}`), run: () => newSlide(l) }))), { text: 'docs.slides.newShort' }),
    tb('slides', 'docs.slides.layout', (e) => popMenu(e.currentTarget, LAYOUT_IDS.map((l) => ({ label: t(`docs.layout.${l}`), run: () => setLayout(l) })))),
    tb('more', 'docs.slides.slide', (e) => popMenu(e.currentTarget, [
      { label: t('docs.slides.dup'), glyph: 'copy', run: () => slideOp('dup') },
      { label: t('docs.slides.up'), run: () => slideOp('up') },
      { label: t('docs.slides.down'), run: () => slideOp('down') },
      { label: t('docs.slides.del'), glyph: 'trash', run: () => slideOp('del') }
    ])), sep(),
    tb('text', 'docs.slides.textBox', addText),
    tb('shape', 'docs.slides.shape', (e) => popMenu(e.currentTarget, PICK_SHAPES.map((s) => ({ label: t(`docs.shape.${s}`), run: () => addShape(s) })))),
    tb('image', 'docs.image', addImage),
    tb('table', 'docs.slides.table', (e) => {
      const el = elOf(S.sel);
      if (el?.type === 'table') {
        popMenu(e.currentTarget, [
          { label: t('docs.slides.rowAdd'), glyph: 'plus', run: () => tableOp('row+') },
          { label: t('docs.slides.colAdd'), glyph: 'plus', run: () => tableOp('col+') },
          { label: t('docs.slides.rowDel'), glyph: 'trash', run: () => tableOp('row-') },
          { label: t('docs.slides.colDel'), glyph: 'trash', run: () => tableOp('col-') },
          { label: t('docs.slides.headRow'), run: () => tableOp('head') }
        ]);
        return;
      }
      popMenu(e.currentTarget, [[2, 2], [3, 3], [4, 3], [5, 4], [6, 5]].map(([r, c]) => ({ label: t('docs.slides.tableSize', { rows: r, cols: c }), run: () => addTable(r, c) })));
    }),
    tb('chart', 'docs.slides.chart', () => { const el = elOf(S.sel); if (el?.type === 'chart') chartData(el); else addChart(); }),
    tb('trash', 'docs.slides.removeEl', removeSel),
    tb('copy', 'docs.slides.arrange', (e) => popMenu(e.currentTarget, [{ label: t('docs.slides.front'), run: () => arrange('front') }, { label: t('docs.slides.back'), run: () => arrange('back') }])), sep(),
    tb('bold', 'docs.doc.bold', () => mark('bold', 'b')), tb('italic', 'docs.doc.italic', () => mark('italic', 'i')), tb('underline', 'docs.doc.underline', () => mark('underline', 'u')),
    sizeSel, colorWell('docs.doc.color', '#000000', setColor),
    tb('align-left', 'docs.align.left', () => setAlign('left')), tb('align-center', 'docs.align.center', () => setAlign('center')), tb('align-right', 'docs.align.right', () => setAlign('right')),
    tb('list', 'docs.doc.bullets', toggleBullets), sep(),
    colorWell('docs.slides.fill', '#2f6fdb', setFill), themeSel, sep(),
    tb('film', 'docs.slides.transition', (e) => popMenu(e.currentTarget, TRANSITIONS.map((k) => ({ label: `${(slide().transition?.type || 'none') === k ? '\u2713 ' : ''}${t(`docs.slides.tr.${k}`)}`, run: () => setTransition(k) })))),
    tb('play', 'docs.slides.anim', (e) => popMenu(e.currentTarget, ANIMS.map((k) => ({ label: `${(elOf(S.sel)?.anim?.type || 'none') === k ? '\u2713 ' : ''}${t(`docs.slides.an.${k}`)}`, run: () => setAnim(k) })))),
    redesignBtn, sep(),
    tb('theater', 'docs.slides.pv.title', () => presenter()),
    h('button', { type: 'button', class: 'dc-btn dc-btn-p', on: { click: () => present() } }, h('span', { tx: 'docs.slides.present' })));

  function syncBar() {
    const el = elOf(S.sel);
    const size = el?.paras?.[0]?.size || el?.size;
    if (size) sizeSel.value = String(size);
  }

  stage.tabIndex = 0;
  stage.addEventListener('keydown', (e) => {
    if (S.editing || e.target !== stage) return;
    const el = elOf(S.sel);
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); back(undo, redo); return; }
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); back(redo, undo); return; }
    if (!el) {
      if (e.key === 'PageDown' || e.key === 'ArrowDown') { e.preventDefault(); go(S.cur + 1); }
      if (e.key === 'PageUp' || e.key === 'ArrowUp') { e.preventDefault(); go(S.cur - 1); }
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge) { e.preventDefault(); before(); el.x += nudge[0]; el.y += nudge[1]; paintStage(); paintList(); o.onChange(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); return; }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); const box = stageInner.querySelector(`[data-id="${el.id}"]`); if (box) startEdit(box); return; }
    if (mod && k === 'd') { e.preventDefault(); const c = structuredClone(el); delete c.id; c.x += 20; c.y += 20; add(c); }
    if (e.key === 'Escape') { e.stopPropagation(); S.sel = null; paintSel(); }
  });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  ro?.observe(stage);

  paintList();
  paintStage();

  return {
    model() {
      // The text being typed goes into the model without leaving the box (autosave runs while typing).
      if (S.editing) { const tx = stageInner.querySelector(`[data-id="${S.editing}"] .dk-tx`); const el = elOf(S.editing); if (tx && el) el.paras = parasFrom(tx); }
      return lib.model.normDeck(D);
    },
    focus() { stage.focus(); },
    present,
    presenter,
    dispose() { ro?.disconnect(); }
  };
}
