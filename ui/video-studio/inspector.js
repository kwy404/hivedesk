// The inspector: everything about the selected clip (place, speed, position, size, turn, opacity, color and
// LUT, text and its animation, sound, fades and ducking, the transition into it) with a keyframe button next to
// each value that can change over time: a filled diamond means a keyframe at the playhead, a click adds or
// removes it, and changing a value that has keyframes sets one at the playhead. Without a selection it shows
// the project: shape, frame rate and background.
import { h, icon, clear } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { proSections } from './pro.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const RANGES = {
  x: [-1, 1, 0.01], y: [-1, 1, 0.01], scale: [0.1, 4, 0.01], rotation: [-180, 180, 1], opacity: [0, 1, 0.01], volume: [0, 2, 0.01],
  brightness: [-0.5, 0.5, 0.01], contrast: [0.5, 2, 0.01], saturation: [0, 2.5, 0.01], temperature: [-100, 100, 1],
  cropL: [0, 0.49, 0.01], cropR: [0, 0.49, 0.01], cropT: [0, 0.49, 0.01], cropB: [0, 0.49, 0.01], hue: [-180, 180, 1], blur: [0, 1, 0.01]
};
const ONE = new Set(['scale', 'opacity', 'volume', 'contrast', 'saturation']);
/** The patch that sets a property's base (unkeyed) value on a clip. */
function basePatch(c, prop, v) {
  if (prop === 'volume') return { volume: v };
  if (prop === 'brightness' || prop === 'contrast' || prop === 'saturation') return { color: { [prop]: v } };
  if (prop === 'hue') return { fx: { ...(c.fx || {}), hsl: { ...(c.fx?.hsl || { saturation: 1, lightness: 0 }), hue: v } } };
  if (prop === 'blur') return { fx: { ...(c.fx || {}), blur: v } };
  return { transform: { [prop]: v } };
}

export function createInspector(host, ctl) {
  const S = ctl.S;
  let editing = false;
  let shownFor = null;

  const M = () => ctl.lib.model;
  const fps = () => ctl.project?.fps || 30;

  function commitClip(id, patch, key) {
    editing = true;
    try { ctl.commit(M().updateClip(ctl.project, id, patch), { coalesce: key }); } catch { /* the model refused the value */ }
    editing = false;
  }

  function slider(labelKey, value, [min, max, step], onValue, extra = null) {
    const out = h('output', { class: 'vs-val', text: fmt(value, step) });
    const input = h('input', { type: 'range', min, max, step, value, 'aria-label': t(labelKey), on: { input: () => { out.textContent = fmt(Number(input.value), step); onValue(Number(input.value)); } } });
    const reset = h('button', { type: 'button', class: 'ibtn vs-reset', ta: 'vs.reset', tip: 'vs.reset', on: { dblclick: (e) => e.stopPropagation() } }, icon('undo'));
    return { row: h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: labelKey }), input, out, extra, reset), input, reset, out };
  }

  /** A keyframable value: slider + keyframe diamond. */
  function keyed(c, prop, labelKey) {
    const local = Math.max(0, Math.min(M().clipLength(c), S.t - c.start));
    const keys = c.keyframes?.[prop];
    const base = M().baseValue(c, prop);
    const value = M().valueAt(keys, local, base);
    const atKey = keys?.find((k) => Math.abs(k.t - local) < 0.5 / fps());
    const dia = h('button', { type: 'button', class: ['vs-dia', keys?.length && 'has', atKey && 'on'], 'aria-pressed': String(!!atKey), ta: atKey ? 'vs.kf.remove' : 'vs.kf.add', tip: atKey ? 'vs.kf.remove' : 'vs.kf.add',
      on: { click: () => {
        const cur = ctl.project.clips.find((x) => x.id === c.id);
        const n = atKey ? M().removeKeyframe(cur, prop, atKey.t) : M().setKeyframe(cur, prop, local, value);
        commitClip(c.id, { keyframes: { ...n.keyframes, [prop]: n.keyframes[prop] || [] } }, null);
        paint(true);
      } } });
    const ease = atKey ? h('select', { class: 'vs-ease', 'aria-label': t('vs.pro.ease'), title: t('vs.pro.ease'), on: { change: (e) => {
      const cur = ctl.project.clips.find((x) => x.id === c.id);
      const n = M().setKeyframe(cur, prop, atKey.t, atKey.v, e.target.value, e.target.value === 'bezier' ? [0.42, 0, 0.58, 1] : null);
      commitClip(c.id, { keyframes: { [prop]: n.keyframes[prop] } }, null);
    } } }, M().EASES.map((x) => h('option', { value: x, selected: x === atKey.ease, text: t(`vs.pro.ease.${x}`) }))) : null;
    const s = slider(labelKey, value, RANGES[prop], (v) => {
      const cur = ctl.project.clips.find((x) => x.id === c.id);
      // a title has no base transform: its values live in keyframes only
      if (cur.keyframes?.[prop]?.length || cur.kind === 'text') {
        const n = M().setKeyframe(cur, prop, local, v);
        commitClip(c.id, { keyframes: { [prop]: n.keyframes[prop] } }, `kf:${c.id}:${prop}`);
      } else commitClip(c.id, basePatch(cur, prop, v), `v:${c.id}:${prop}`);
    }, h('span', { class: 'vs-kfx' }, dia, ease));
    s.reset.addEventListener('click', () => {
      const def = ONE.has(prop) ? 1 : 0;
      const kf = { ...(ctl.project.clips.find((x) => x.id === c.id).keyframes || {}) };
      delete kf[prop];
      commitClip(c.id, { ...basePatch(ctl.project.clips.find((x) => x.id === c.id), prop, def), keyframes: { [prop]: [] } }, null);
      void kf;
      paint(true);
    });
    return s.row;
  }

  function plain(c, group, prop, labelKey) {
    const value = c[group][prop];
    const s = slider(labelKey, value, RANGES[prop], (v) => commitClip(c.id, { [group]: { [prop]: v } }, `p:${c.id}:${prop}`));
    s.reset.addEventListener('click', () => { commitClip(c.id, { [group]: { [prop]: prop === 'contrast' || prop === 'saturation' ? 1 : 0 } }, null); paint(true); });
    return s.row;
  }

  function select(labelKey, value, options, onChange) {
    return h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: labelKey }),
      h('select', { 'aria-label': t(labelKey), on: { change: (e) => onChange(e.target.value) } }, options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value), text: label }))));
  }
  function number(labelKey, value, { min = 0, max = 3600, step = 0.1 } = {}, onChange) {
    return h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: labelKey }),
      h('input', { type: 'number', min, max, step, value: Math.round(value * 1000) / 1000, 'aria-label': t(labelKey), on: { change: (e) => onChange(Number(e.target.value)) } }));
  }
  function check(labelKey, value, onChange) {
    return h('label', { class: 'vs-check' }, h('input', { type: 'checkbox', checked: !!value, on: { change: (e) => onChange(e.target.checked) } }), h('span', { tx: labelKey }));
  }
  const section = (key, ...kids) => h('section', { class: 'vs-is' }, h('h4', { tx: key }), ...kids);

  function clipView(c) {
    const kind = c.kind;
    const len = M().clipLength(c);
    const visual = M().VISUAL.has(kind);
    const audible = kind === 'video' || kind === 'audio' || kind === 'tone' || kind === 'nest';
    const out = [h('div', { class: 'vs-is-h' }, h('b', { text: c.kind === 'text' ? (c.text.value.split('\n')[0] || t('vs.kind.text')) : (c.name || ctl.media(c.media)?.name || t(`vs.kind.${kind}`)) }),
      h('span', { class: 'wp-muted', text: `${t(`vs.kind.${kind}`)} · ${len.toFixed(2)} s` }))];
    out.push(section('vs.is.clip',
      number('vs.f.start', c.start, {}, (v) => commitClip(c.id, { start: v }, null)),
      kind === 'video' || kind === 'audio' || kind === 'nest'
        ? select('vs.f.speed', c.speed, SPEEDS.map((s) => [s, `${s}x`]), (v) => commitClip(c.id, { speed: Number(v) }, null))
        : number('vs.f.length', len, { min: 0.1 }, (v) => commitClip(c.id, { in: 0, out: Math.max(0.1, v) }, null))));
    if (kind === 'text') {
      const tx = c.text;
      const area = h('textarea', { rows: 3, class: 'vs-text', value: tx.value, 'aria-label': t('vs.f.text'), on: { input: () => commitClip(c.id, { text: { value: area.value, words: tx.words && area.value !== tx.value ? null : tx.words } }, `tx:${c.id}`) } });
      out.push(section('vs.is.text', area,
        plainText(c, 'size', 'vs.f.size', [0.02, 0.25, 0.005]),
        h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.f.color' }), h('input', { type: 'color', value: tx.color, 'aria-label': t('vs.f.color'), on: { input: (e) => commitClip(c.id, { text: { color: e.target.value } }, `tc:${c.id}`) } })),
        check('vs.f.box', tx.box, (v) => commitClip(c.id, { text: { box: v } }, null)),
        select('vs.f.anim', tx.anim, ctl.lib.model.TEXT_ANIMS.map((a) => [a, t(`vs.anim.${a}`)]), (v) => commitClip(c.id, { text: { anim: v } }, null)),
        tx.words ? select('vs.f.capStyle', tx.style, ctl.lib.model.CAPTION_STYLES.map((a) => [a, t(`vs.cap.${a}`)]), (v) => commitClip(c.id, { text: { style: v } }, null)) : null,
        select('vs.f.align', tx.align, [['left', t('vs.align.left')], ['center', t('vs.align.center')], ['right', t('vs.align.right')]], (v) => commitClip(c.id, { text: { align: v } }, null)),
        plainText(c, 'x', 'vs.f.posX', [0, 1, 0.01]), plainText(c, 'y', 'vs.f.posY', [0, 1, 0.01])));
      // a title moves, grows and fades with keyframes (the render and the preview follow them)
      out.push(section('vs.is.transform', keyed(c, 'x', 'vs.f.x'), keyed(c, 'y', 'vs.f.y'), keyed(c, 'scale', 'vs.f.scale'), keyed(c, 'opacity', 'vs.f.opacity')));
    }
    if (visual) {
      out.push(section('vs.is.transform',
        keyed(c, 'x', 'vs.f.x'), keyed(c, 'y', 'vs.f.y'), keyed(c, 'scale', 'vs.f.scale'), keyed(c, 'rotation', 'vs.f.rotation'), keyed(c, 'opacity', 'vs.f.opacity'),
        kind !== 'color' ? select('vs.f.fit', c.transform.fit, [['cover', t('vs.fit.cover')], ['contain', t('vs.fit.contain')]], (v) => commitClip(c.id, { transform: { fit: v } }, null)) : null,
        kind !== 'color' && c.transform.fit === 'cover' ? plainT(c, 'focusX', 'vs.f.focusX') : null));
      if (kind === 'color') out.push(section('vs.is.color', h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.f.fill' }), h('input', { type: 'color', value: c.fill, on: { input: (e) => commitClip(c.id, { fill: e.target.value }, `fill:${c.id}`) } }))));
      else {
        const luts = [...ctl.S.media.values()].filter((m) => m.kind === 'lut');
        out.push(section('vs.is.color',
          keyed(c, 'brightness', 'vs.f.brightness'), keyed(c, 'contrast', 'vs.f.contrast'), keyed(c, 'saturation', 'vs.f.saturation'), plain(c, 'color', 'temperature', 'vs.f.temperature'),
          select('vs.f.lut', c.color.lut || '', [['', t('vs.lut.none')], ...luts.map((m) => [m.id, m.title || m.name])], (v) => commitClip(c.id, { color: { lut: v || null } }, null)),
          h('p', { class: 'wp-muted', tx: luts.length ? 'vs.lut.hint' : 'vs.lut.import' })));
      }
    }
    if (visual || kind === 'text') {
      out.push(section('vs.is.transition',
        select('vs.f.transition', c.transition?.type || '', [['', t('vs.tr.none')], ...ctl.lib.model.TRANSITIONS.map((x) => [x, t(`vs.tr.${x}`)])], (v) => commitClip(c.id, { transition: v ? { type: v, duration: c.transition?.duration || 0.5 } : null }, null)),
        c.transition ? number('vs.f.trDuration', c.transition.duration, { min: 0.1, max: 3 }, (v) => commitClip(c.id, { transition: { ...c.transition, duration: v } }, null)) : null));
    }
    out.push(...proSections(c, { ctl, section, slider, select, number, check, commitClip, keyed, paint }));
    if (audible) {
      out.push(section('vs.is.audio',
        keyed(c, 'volume', 'vs.f.volume'),
        number('vs.f.fadeIn', c.fadeIn, { max: 30 }, (v) => commitClip(c.id, { fadeIn: v }, null)),
        number('vs.f.fadeOut', c.fadeOut, { max: 30 }, (v) => commitClip(c.id, { fadeOut: v }, null)),
        check('vs.f.mute', c.muted, (v) => commitClip(c.id, { muted: v }, null)),
        kind !== 'video' ? check('vs.f.duck', c.duck, (v) => commitClip(c.id, { duck: v }, null)) : null,
        kind === 'tone' ? number('vs.f.frequency', c.frequency, { min: 20, max: 20000, step: 1 }, (v) => commitClip(c.id, { frequency: v }, null)) : null));
    }
    return out;
  }

  function plainText(c, prop, key, range) {
    const s = slider(key, c.text[prop], range, (v) => commitClip(c.id, { text: { [prop]: v } }, `t:${c.id}:${prop}`));
    s.reset.addEventListener('click', () => { commitClip(c.id, { text: { [prop]: prop === 'size' ? 0.07 : 0.5 } }, null); paint(true); });
    return s.row;
  }
  function plainT(c, prop, key) {
    const s = slider(key, c.transform[prop], [0, 1, 0.01], (v) => commitClip(c.id, { transform: { [prop]: v } }, `f:${c.id}:${prop}`));
    s.reset.addEventListener('click', () => { commitClip(c.id, { transform: { [prop]: 0.5 } }, null); paint(true); });
    return s.row;
  }

  function projectView() {
    const p = ctl.project;
    const presets = ctl.lib.presets.PRESETS;
    return [
      h('div', { class: 'vs-is-h' }, h('b', { tx: 'vs.is.project' }), h('span', { class: 'wp-muted', text: `${p.width}x${p.height} · ${p.fps} fps` })),
      section('vs.is.shape',
        select('vs.f.preset', p.preset, presets.filter((x) => !x.draft).map((x) => [x.id, `${x.name} (${ctl.lib.presets.aspectOf(x.width, x.height)})`]), (v) => {
          const pr = ctl.lib.presets.presetById(v);
          editing = true; ctl.commit({ ...p, preset: v, width: pr.width, height: pr.height, fps: pr.fps }); editing = false; paint(true);
        }),
        select('vs.f.fps', p.fps, [[24, '24'], [25, '25'], [30, '30'], [50, '50'], [60, '60']], (v) => { editing = true; ctl.commit({ ...p, fps: Number(v) }); editing = false; }),
        h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.f.background' }), h('input', { type: 'color', value: p.background, on: { change: (e) => ctl.commit({ ...ctl.project, background: e.target.value }) } }))),
      h('p', { class: 'wp-muted vs-hint', tx: 'vs.is.hint' })
    ];
  }

  function paint(force = false) {
    if (!ctl.project) return;
    const c = ctl.selected();
    const key = c ? c.id : 'project';
    if (!force && host.contains(document.activeElement) && shownFor === key && editing) return;
    shownFor = key;
    const st = host.scrollTop;
    clear(host);
    host.append(...(c ? clipView(c) : projectView()).filter(Boolean));
    host.scrollTop = st;
  }

  return {
    update() { if (editing) return; paint(); },
    /** The playhead moved: keyframed values change with it. */
    time() {
      const c = ctl.selected();
      if (c && Object.keys(c.keyframes || {}).length && !host.contains(document.activeElement)) paint(true);
    }
  };
}

function fmt(v, step) {
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  return Number(v).toFixed(d);
}
