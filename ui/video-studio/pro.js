// The editor's pro side (the engine's effects.js, edits.js, scopes.js and shortcuts.js do the work): effect,
// key, mask, blend, speed, sound and title sections for the inspector; the side tabs with the scopes (waveform,
// vectorscope, histogram computed from the preview's pixels), the audio mixer (volume, pan, EQ, compressor, noise
// reduction, mute and solo per track, loudness target) and the undo history; the edit tools (select, ripple,
// roll, slip, slide) and the keyboard presets.
import { h, icon, clear } from '../js/dom.js';
import { t } from '../js/i18n.js';

export const TOOLS = ['select', 'ripple', 'roll', 'slip', 'slide'];
const KEY_PRESETS = ['hivedesk', 'vegas', 'premiere', 'resolve', 'finalcut'];
const LOUDNESS = ['', 'youtube', 'spotify', 'apple', 'podcast', 'broadcast'];

/** The shortcut preset the person chose (kept on this computer). */
export function keyPreset() {
  try { const v = localStorage.getItem('hd.vs.keys'); return KEY_PRESETS.includes(v) ? v : 'hivedesk'; } catch { return 'hivedesk'; }
}
export function setKeyPreset(v) { try { localStorage.setItem('hd.vs.keys', v); } catch { /* private mode */ } }
export { KEY_PRESETS };

/**
 * Inspector sections for a clip.
 * @param {object} c the clip
 * @param {{ ctl, section, slider, select, number, check, commitClip, keyed, paint }} ui the inspector's helpers
 */
export function proSections(c, ui) {
  const { ctl, section, select, number, check, commitClip, keyed, paint } = ui;
  const L = ctl.lib;
  const E = L.effects, X = L.edits, M = L.model;
  const out = [];
  const fx = c.fx || {};
  const visual = M.VISUAL.has(c.kind);
  const edit = (fn) => { ctl.edit(fn); paint(true); };
  const fxSet = (patch, key = null) => commitClip(c.id, { fx: { ...fx, ...patch } }, key);
  const slide = (labelKey, value, range, onValue) => ui.slider(labelKey, value, range, onValue).row;

  if (visual && c.kind !== 'color') {
    out.push(section('vs.pro.look',
      keyed(c, 'blur', 'vs.pro.blur'),
      slide('vs.pro.glow', fx.glow || 0, [0, 1, 0.01], (v) => fxSet({ glow: v }, `glow:${c.id}`)),
      slide('vs.pro.sharpen', fx.sharpen || 0, [0, 1, 0.01], (v) => fxSet({ sharpen: v }, `sh:${c.id}`)),
      slide('vs.pro.vignette', fx.vignette || 0, [0, 1, 0.01], (v) => fxSet({ vignette: v }, `vg:${c.id}`)),
      select('vs.pro.curves', fx.curves || 'none', E.CURVE_PRESETS.map((x) => [x, t(`vs.pro.curve.${x}`)]), (v) => fxSet({ curves: v })),
      check('vs.pro.stabilize', fx.stabilize, (v) => fxSet({ stabilize: v })),
      h('p', { class: 'wp-muted', tx: 'vs.pro.exportOnly' })));
    const lv = fx.levels || { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 };
    const wh = fx.wheels || { lift: { r: 0, g: 0, b: 0 }, gamma: { r: 0, g: 0, b: 0 }, gain: { r: 0, g: 0, b: 0 } };
    const hs = fx.hsl || { hue: 0, saturation: 1, lightness: 0 };
    const wb = fx.wb || { temp: 0, tint: 0 };
    const wheel = (part) => h('div', { class: 'vs-wheel' }, h('b', { tx: `vs.pro.${part}` }),
      ...['r', 'g', 'b'].map((ch) => slide(`vs.pro.ch.${ch}`, wh[part][ch], [-1, 1, 0.01], (v) => fxSet({ wheels: { ...wh, [part]: { ...wh[part], [ch]: v } } }, `wh:${c.id}:${part}:${ch}`))));
    out.push(section('vs.pro.grade',
      keyed(c, 'hue', 'vs.pro.hue'),
      slide('vs.pro.hslSat', hs.saturation, [0, 3, 0.01], (v) => fxSet({ hsl: { ...hs, saturation: v } }, `hs:${c.id}`)),
      slide('vs.pro.lightness', hs.lightness, [-1, 1, 0.01], (v) => fxSet({ hsl: { ...hs, lightness: v } }, `hl:${c.id}`)),
      slide('vs.pro.wbTemp', wb.temp, [-100, 100, 1], (v) => fxSet({ wb: { ...wb, temp: v } }, `wt:${c.id}`)),
      slide('vs.pro.wbTint', wb.tint, [-100, 100, 1], (v) => fxSet({ wb: { ...wb, tint: v } }, `wn:${c.id}`)),
      h('h5', { tx: 'vs.pro.levels' }),
      slide('vs.pro.inBlack', lv.inBlack, [0, 0.9, 0.01], (v) => fxSet({ levels: { ...lv, inBlack: v } }, `lb:${c.id}`)),
      slide('vs.pro.inWhite', lv.inWhite, [0.1, 1, 0.01], (v) => fxSet({ levels: { ...lv, inWhite: v } }, `lw:${c.id}`)),
      slide('vs.pro.gamma', lv.gamma, [0.2, 3, 0.01], (v) => fxSet({ levels: { ...lv, gamma: v } }, `lg:${c.id}`)),
      h('h5', { tx: 'vs.pro.wheels' }), wheel('lift'), wheel('gamma'), wheel('gain'),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'vs.pro.resetGrade', on: { click: () => { fxSet({ levels: null, wheels: null, hsl: null, wb: null, curves: 'none' }); paint(true); } } })));
    const ch = fx.chroma;
    const mk = fx.mask;
    out.push(section('vs.pro.keymask',
      check('vs.pro.chroma', !!ch, (v) => { fxSet({ chroma: v ? { color: '#00ff00', similarity: 0.12, blend: 0.06, spill: 0.5 } : null }); paint(true); }),
      ch ? h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.pro.keyColor' }), h('input', { type: 'color', value: ch.color, on: { input: (e) => fxSet({ chroma: { ...ch, color: e.target.value } }, `kc:${c.id}`) } })) : null,
      ch ? slide('vs.pro.similarity', ch.similarity, [0.01, 0.6, 0.01], (v) => fxSet({ chroma: { ...ch, similarity: v } }, `ks:${c.id}`)) : null,
      ch ? slide('vs.pro.spill', ch.spill, [0, 1, 0.01], (v) => fxSet({ chroma: { ...ch, spill: v } }, `kp:${c.id}`)) : null,
      select('vs.pro.mask', mk?.shape || 'none', E.MASK_SHAPES.map((x) => [x, t(`vs.pro.mask.${x}`)]), (v) => { fxSet({ mask: v === 'none' ? null : { ...(mk || { x: 0.5, y: 0.5, w: 0.6, h: 0.6, feather: 0.05 }), shape: v } }); paint(true); }),
      mk ? slide('vs.pro.maskX', mk.x, [0, 1, 0.01], (v) => fxSet({ mask: { ...mk, x: v } }, `mx:${c.id}`)) : null,
      mk ? slide('vs.pro.maskY', mk.y, [0, 1, 0.01], (v) => fxSet({ mask: { ...mk, y: v } }, `my:${c.id}`)) : null,
      mk ? slide('vs.pro.maskW', mk.w, [0.02, 2, 0.01], (v) => fxSet({ mask: { ...mk, w: v } }, `mw:${c.id}`)) : null,
      mk ? slide('vs.pro.maskH', mk.h, [0.02, 2, 0.01], (v) => fxSet({ mask: { ...mk, h: v } }, `mh:${c.id}`)) : null,
      mk ? slide('vs.pro.feather', mk.feather, [0, 0.5, 0.01], (v) => fxSet({ mask: { ...mk, feather: v } }, `mf:${c.id}`)) : null,
      mk ? check('vs.pro.invert', mk.invert, (v) => fxSet({ mask: { ...mk, invert: v } })) : null,
      select('vs.pro.blend', fx.blend || 'normal', E.BLEND_MODES.map((x) => [x, t(`vs.pro.blend.${x}`)]), (v) => fxSet({ blend: v })),
      h('h5', { tx: 'vs.pro.crop' }), keyed(c, 'cropL', 'vs.pro.cropL'), keyed(c, 'cropR', 'vs.pro.cropR'), keyed(c, 'cropT', 'vs.pro.cropT'), keyed(c, 'cropB', 'vs.pro.cropB'),
      h('h5', { tx: 'vs.pro.pip' }),
      h('div', { class: 'vs-pip' }, Object.keys(X.PIP_PLACES).map((place) => h('button', { type: 'button', class: 'btn btn-xs', tx: `vs.pro.pip.${place}`, on: { click: () => edit((p) => X.pictureInPicture(p, c.id, place, 0.3)) } })))));
  }
  if (c.kind === 'text') {
    out.push(section('vs.pro.templates', h('div', { class: 'vs-tpls' }, Object.keys(X.TITLE_TEMPLATES).map((name) => h('button', { type: 'button', class: 'btn btn-xs', tx: `vs.pro.tpl.${name}`, on: { click: () => edit((p) => X.applyTitleTemplate(p, c.id, name)) } })))));
  }
  if (M.SOURCED.has(c.kind)) {
    let from = 1, to = 2.5;
    out.push(section('vs.pro.speed',
      check('vs.pro.reverse', c.reverse, () => edit((p) => X.toggleReverse(p, c.id))),
      h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.pro.rampFrom' }), h('input', { type: 'number', min: 0.25, max: 4, step: 0.05, value: from, on: { change: (e) => { from = Number(e.target.value); } } })),
      h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.pro.rampTo' }), h('input', { type: 'number', min: 0.25, max: 4, step: 0.05, value: to, on: { change: (e) => { to = Number(e.target.value); } } })),
      h('button', { type: 'button', class: 'btn btn-xs', tx: 'vs.pro.ramp', on: { click: () => edit((p) => X.speedRamp(p, c.id, { from, to, steps: 8 })) } })));
  }
  if (c.kind === 'video' || c.link) {
    const linked = c.link ? ctl.project.clips.find((x) => x.link === c.link && x.id !== c.id) : null;
    const v = c.kind === 'video' ? c : linked;
    const a = c.kind === 'audio' ? c : linked;
    const lead = v && a ? Math.round((v.start - a.start) * 100) / 100 : 0;
    const lag = v && a ? Math.round((a.start + M.clipLength(a) - (v.start + M.clipLength(v))) * 100) / 100 : 0;
    out.push(section('vs.pro.jl',
      !c.link ? h('button', { type: 'button', class: 'btn btn-xs', tx: 'vs.pro.detach', on: { click: () => edit((p) => X.detachAudio(p, c.id)) } }) : null,
      v && a ? number('vs.pro.lead', lead, { min: -30, max: 30, step: 0.1 }, (x) => edit((p) => X.jlCut(p, v.id, { lead: x, lag }, ctl.media(v.media)?.duration || Infinity))) : null,
      v && a ? number('vs.pro.lag', lag, { min: -30, max: 30, step: 0.1 }, (x) => edit((p) => X.jlCut(p, v.id, { lead, lag: x }, ctl.media(v.media)?.duration || Infinity))) : null,
      h('p', { class: 'wp-muted', tx: 'vs.pro.jlHint' })));
  }
  if (M.AUDIBLE.has(c.kind)) out.push(section('vs.pro.clipAudio', ...audioFxRows(c.afx || {}, (afx, key) => commitClip(c.id, { afx }, key), ui.slider, check, `c:${c.id}`)));
  if (c.kind === 'nest') out.push(section('vs.pro.nested', h('button', { type: 'button', class: 'btn btn-xs', tx: 'vs.pro.unnest', on: { click: () => edit((p) => X.unnestClip(p, c.id)) } })));
  return out;
}

/** Pan, EQ, compressor and noise reduction rows (a clip's or a track's sound). */
function audioFxRows(a, set, slider, check, key) {
  const eq = a.eq || { low: 0, mid: 0, high: 0 };
  const row = (k, v, r, fn) => slider(k, v, r, fn).row;
  return [
    row('vs.pro.pan', a.pan || 0, [-1, 1, 0.01], (v) => set({ ...a, pan: v }, `${key}:pan`)),
    row('vs.pro.eqLow', eq.low, [-12, 12, 0.5], (v) => set({ ...a, eq: { ...eq, low: v } }, `${key}:eql`)),
    row('vs.pro.eqMid', eq.mid, [-12, 12, 0.5], (v) => set({ ...a, eq: { ...eq, mid: v } }, `${key}:eqm`)),
    row('vs.pro.eqHigh', eq.high, [-12, 12, 0.5], (v) => set({ ...a, eq: { ...eq, high: v } }, `${key}:eqh`)),
    check('vs.pro.comp', !!a.comp, (v) => set({ ...a, comp: v ? { threshold: -18, ratio: 3 } : null }, null)),
    row('vs.pro.nr', a.nr || 0, [0, 1, 0.01], (v) => set({ ...a, nr: v }, `${key}:nr`))
  ];
}

/** The side tabs (inspector, scopes, mixer, history) around the inspector's host. */
export function createSide(ctl, inspectorHost) {
  const S = ctl.S;
  S.side ||= 'inspector';
  const bodies = { inspector: inspectorHost, scopes: h('div', { class: 'vs-side-b vs-scopes' }), mixer: h('div', { class: 'vs-side-b vs-mixer' }), history: h('div', { class: 'vs-side-b vs-hist' }) };
  const tabs = h('div', { class: 'vs-side-t', role: 'tablist' });
  const wrap = h('div', { class: 'vs-side' }, tabs, ...Object.values(bodies));
  function paintTabs() {
    clear(tabs);
    for (const id of Object.keys(bodies)) {
      tabs.append(h('button', { type: 'button', role: 'tab', class: ['vs-side-tab', S.side === id && 'on'], 'aria-selected': String(S.side === id), tx: `vs.side.${id}`, on: { click: () => show(id) } }));
      bodies[id].hidden = S.side !== id;
    }
  }
  function show(id) { S.side = id; paintTabs(); update(); }

  // ---- scopes ----
  const scopeCanvas = { wave: h('canvas', { width: 256, height: 128, class: 'vs-scope', 'aria-label': t('vs.scope.wave') }), vec: h('canvas', { width: 160, height: 160, class: 'vs-scope vs-scope-sq', 'aria-label': t('vs.scope.vector') }), hist: h('canvas', { width: 256, height: 100, class: 'vs-scope', 'aria-label': t('vs.scope.hist') }) };
  const expo = h('p', { class: 'wp-muted vs-expo' });
  bodies.scopes.append(h('h4', { tx: 'vs.scope.wave' }), scopeCanvas.wave, h('h4', { tx: 'vs.scope.vector' }), scopeCanvas.vec, h('h4', { tx: 'vs.scope.hist' }), scopeCanvas.hist, expo, h('p', { class: 'wp-muted', tx: 'vs.scope.hint' }));
  let scopeAt = 0;
  function paintScopes(force = false) {
    if (S.side !== 'scopes') return;
    const now = performance.now();
    if (!force && now - scopeAt < 120) return;
    scopeAt = now;
    const src = document.querySelector('.vs-canvas');
    const SC = ctl.lib.scopes;
    if (!src || !SC || !src.width) return;
    let data;
    try { data = src.getContext('2d').getImageData(0, 0, src.width, src.height).data; } catch { return; }
    const step = Math.max(1, Math.round((src.width * src.height) / 60000));
    // waveform: luma per column, brighter where more pixels sit
    const W = SC.waveform(data, src.width, src.height, { columns: 256, levels: 128, step });
    drawGrid(scopeCanvas.wave, W.grid, W.columns, W.levels, true);
    const V = SC.vectorscope(data, { size: 160, step });
    drawGrid(scopeCanvas.vec, V.grid, 160, 160, false);
    const g = scopeCanvas.vec.getContext('2d');
    const T = SC.vectorTargets(160);
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1;
    for (const k of ['R', 'G', 'B', 'Cy', 'Mg', 'Yl']) { g.strokeRect(T[k].x - 4, T[k].y - 4, 8, 8); }
    g.beginPath(); g.moveTo(80, 80); g.lineTo(80 + Math.cos(T.skin) * 78, 80 - Math.sin(T.skin) * 78); g.stroke();
    const H = SC.histogram(data, { step });
    drawHist(scopeCanvas.hist, H);
    const ex = SC.exposure(H);
    expo.textContent = t('vs.scope.expo', { crushed: Math.round(ex.crushed * 100), clipped: Math.round(ex.clipped * 100), mean: Math.round(ex.mean) });
  }

  // ---- mixer ----
  function paintMixer() {
    clear(bodies.mixer);
    const p = ctl.project;
    if (!p) return;
    const tracks = p.tracks.filter((x) => x.kind === 'audio' || x.kind === 'video');
    const set = (id, patch, key) => ctl.commit({ ...ctl.project, tracks: ctl.project.tracks.map((x) => (x.id === id ? { ...x, ...patch } : x)) }, { coalesce: key });
    const slider = (labelKey, value, [min, max, step], fn) => {
      const out = h('output', { class: 'vs-val', text: Number(value).toFixed(step >= 1 ? 0 : 2) });
      const input = h('input', { type: 'range', min, max, step, value, 'aria-label': t(labelKey), on: { input: () => { out.textContent = Number(input.value).toFixed(step >= 1 ? 0 : 2); fn(Number(input.value)); } } });
      return { row: h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: labelKey }), input, out) };
    };
    const check = (k, v, fn) => h('label', { class: 'vs-check' }, h('input', { type: 'checkbox', checked: !!v, on: { change: (e) => fn(e.target.checked) } }), h('span', { tx: k }));
    tracks.forEach((tk, i) => {
      bodies.mixer.append(h('section', { class: 'vs-is vs-chan' },
        h('h4', { text: tk.name || `${t(`vs.track.${tk.kind}`)} ${i + 1}` }),
        h('div', { class: 'wp-row' },
          h('button', { type: 'button', class: ['btn', 'btn-xs', tk.muted && 'on'], 'aria-pressed': String(!!tk.muted), tx: 'vs.mix.mute', on: { click: () => { set(tk.id, { muted: !tk.muted }); paintMixer(); } } }),
          tk.kind === 'audio' ? h('button', { type: 'button', class: ['btn', 'btn-xs', tk.solo && 'on'], 'aria-pressed': String(!!tk.solo), tx: 'vs.mix.solo', on: { click: () => { set(tk.id, { solo: !tk.solo }); paintMixer(); } } }) : null),
        slider('vs.f.volume', tk.volume ?? 1, [0, 2, 0.01], (v) => set(tk.id, { volume: v }, `tv:${tk.id}`)).row,
        ...audioFxRows(tk.afx || {}, (afx, key) => set(tk.id, { afx }, key), slider, check, `t:${tk.id}`)));
    });
    bodies.mixer.append(h('section', { class: 'vs-is' }, h('h4', { tx: 'vs.mix.master' }),
      h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.mix.loudness' }),
        h('select', { on: { change: (e) => ctl.commit({ ...ctl.project, loudness: e.target.value || undefined }) } },
          LOUDNESS.map((x) => h('option', { value: x, selected: (p.loudness || '') === x, text: x ? t('vs.mix.lufs', { name: t(`vs.mix.target.${x}`), v: ctl.lib.effects.LOUDNESS_TARGETS[x] }) : t('vs.mix.noNorm') })))),
      h('p', { class: 'wp-muted', tx: 'vs.mix.hint' })));
  }

  // ---- history ----
  function paintHistory() {
    clear(bodies.history);
    const list = h('ol', { class: 'vs-hist-l' });
    const past = S.history.length;
    S.history.forEach((_, i) => list.append(h('li', {}, h('button', { type: 'button', class: 'vs-hist-i', text: S.labels?.[i] ? t(`vs.h.${S.labels[i]}`) : t('vs.h.step', { n: i + 1 }), on: { click: () => ctl.undoTo(i) } }))));
    list.append(h('li', { class: 'on' }, h('span', { class: 'vs-hist-i', tx: 'vs.h.now' })));
    S.future.slice().reverse().forEach((_, i) => list.append(h('li', { class: 'vs-hist-f' }, h('button', { type: 'button', class: 'vs-hist-i', text: t('vs.h.redo', { n: i + 1 }), on: { click: () => ctl.redoN(i + 1) } }))));
    bodies.history.append(h('p', { class: 'wp-muted', text: t('vs.h.count', { n: past }) }), list, h('p', { class: 'wp-muted', tx: 'vs.h.autosave' }));
  }

  function update() {
    if (S.side === 'mixer' && !bodies.mixer.contains(document.activeElement)) paintMixer();
    if (S.side === 'history') paintHistory();
    if (S.side === 'scopes') paintScopes(true);
  }
  paintTabs();
  return { el: wrap, update, frame: () => paintScopes(false), show };
}

function drawGrid(canvas, grid, cols, rows, waveform) {
  const g = canvas.getContext('2d');
  const img = g.createImageData(canvas.width, canvas.height);
  let max = 1;
  for (const v of grid) if (v > max) max = v;
  const k = 1 / Math.log(1 + max);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const cx = Math.floor((x / canvas.width) * cols);
      const ry = waveform ? rows - 1 - Math.floor((y / canvas.height) * rows) : Math.floor((y / canvas.height) * rows);
      const v = waveform ? grid[cx * rows + ry] : grid[ry * cols + cx];
      const a = v ? Math.min(255, 40 + Math.log(1 + v) * k * 215) : 0;
      const i = (y * canvas.width + x) * 4;
      img.data[i] = 120; img.data[i + 1] = 220; img.data[i + 2] = 150; img.data[i + 3] = a;
    }
  }
  g.fillStyle = '#0c0d0f';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const off = document.createElement('canvas');
  off.width = canvas.width; off.height = canvas.height;
  off.getContext('2d').putImageData(img, 0, 0);
  g.drawImage(off, 0, 0);
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  for (let i = 1; i < 4; i++) { const y = (canvas.height * i) / 4; g.beginPath(); g.moveTo(0, y); g.lineTo(canvas.width, y); g.stroke(); }
}

function drawHist(canvas, H) {
  const g = canvas.getContext('2d');
  g.fillStyle = '#0c0d0f';
  g.fillRect(0, 0, canvas.width, canvas.height);
  let max = 1;
  for (const arr of [H.r, H.g, H.b]) for (const v of arr) if (v > max) max = v;
  g.globalCompositeOperation = 'lighter';
  for (const [arr, color] of [[H.r, 'rgba(230,80,80,0.8)'], [H.g, 'rgba(80,200,110,0.8)'], [H.b, 'rgba(90,130,240,0.8)']]) {
    g.fillStyle = color;
    for (let i = 0; i < 256; i++) {
      const hgt = (Math.sqrt(arr[i] / max)) * canvas.height;
      g.fillRect((i / 256) * canvas.width, canvas.height - hgt, canvas.width / 256 + 0.5, hgt);
    }
  }
  g.globalCompositeOperation = 'source-over';
}
