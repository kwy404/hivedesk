// The timeline: a ruler, one row per track (name, sound, visibility and lock), clips with their thumbnails,
// waveforms, keyframes and transitions, and the playhead. Drag a clip to move it (it snaps to the edges of the
// others and to the playhead, and changes track when the kinds fit), drag its edges to trim it, drop files from
// the media bin on a row, click or drag on the ruler to move the playhead, Ctrl + wheel to zoom. The ruler shows
// the analysis: shot changes, best moments and the music's beats.
import { h, icon, clear } from '../js/dom.js';
import { t } from '../js/i18n.js';
import * as net from '../js/net.js';

const HEAD_W = 132;
const ROW_H = { video: 52, image: 52, text: 34, audio: 44 };
const EDGE = 7;

export function createTimeline(host, ctl) {
  const S = ctl.S;
  const zoomOut = () => zoom(S.pps / 1.5);
  const zoomIn = () => zoom(S.pps * 1.5);
  const top = h('div', { class: 'vs-tl-top' },
    h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => addTrack('video') } }, icon('plus'), h('span', { tx: 'vs.track.addVideo' })),
    h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => addTrack('text') } }, icon('plus'), h('span', { tx: 'vs.track.addText' })),
    h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => addTrack('audio') } }, icon('plus'), h('span', { tx: 'vs.track.addAudio' })),
    h('span', { class: 'wp-grow' }),
    h('button', { type: 'button', class: 'ibtn', ta: 'vs.zoomOut', tip: 'vs.zoomOut', on: { click: zoomOut } }, h('span', { class: 'vs-zl', text: '−' })),
    h('button', { type: 'button', class: 'ibtn', ta: 'vs.zoomIn', tip: 'vs.zoomIn', on: { click: zoomIn } }, icon('plus')));
  const inner = h('div', { class: 'vs-tl-inner' });
  const scroll = h('div', { class: 'vs-tl-scroll', role: 'region', 'aria-label': t('vs.timeline') }, inner);
  const ph = h('div', { class: 'vs-ph', 'aria-hidden': 'true' });
  host.append(h('div', { class: 'vs-tl' }, top, scroll));
  let drag = null;

  const M = () => ctl.lib.model;
  const x2t = (x) => Math.max(0, x / S.pps);

  function zoom(pps, anchorT = S.t) {
    const before = anchorT * S.pps - scroll.scrollLeft;
    S.pps = Math.max(4, Math.min(600, pps));
    update();
    scroll.scrollLeft = Math.max(0, anchorT * S.pps - before);
  }

  function addTrack(kind) { ctl.edit((p) => M().addTrack(p, kind)); }

  function trackPatch(id, patch) {
    ctl.edit((p) => ({ ...p, tracks: p.tracks.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  }
  function removeTrack(id) {
    if (ctl.project.clips.some((c) => c.track === id) || ctl.project.tracks.length < 2) return;
    ctl.edit((p) => ({ ...p, tracks: p.tracks.filter((x) => x.id !== id) }));
  }

  function ruler(width) {
    const r = h('div', { class: 'vs-ruler' }, h('div', { class: 'vs-head vs-head-r' }));
    const lane = h('div', { class: 'vs-ruler-lane', style: `width:${width}px` });
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((s) => s * S.pps >= 70) || 600;
    const end = width / S.pps;
    for (let x = 0; x <= end; x += step) {
      const m = Math.floor(x / 60), s = x % 60;
      lane.append(h('span', { class: 'vs-tick', style: `left:${x * S.pps}px`, text: step < 1 ? `${s.toFixed(1)}` : `${m}:${String(Math.floor(s)).padStart(2, '0')}` }));
    }
    lane.append(...marks());
    lane.addEventListener('pointerdown', (e) => {
      const rect = lane.getBoundingClientRect();
      const seek = (ev) => ctl.seek(x2t(ev.clientX - rect.left));
      seek(e);
      lane.setPointerCapture?.(e.pointerId);
      const move = (ev) => seek(ev);
      const up = () => { lane.removeEventListener('pointermove', move); lane.removeEventListener('pointerup', up); };
      lane.addEventListener('pointermove', move);
      lane.addEventListener('pointerup', up);
    });
    r.append(lane);
    return r;
  }

  /** Markers on the ruler: shots and best moments of the analysis (on the project), beats and best ranges while the analysed clip is unchanged. */
  function marks() {
    const out = [];
    for (const r of ctl.project.regions || []) out.push(h('i', { class: 'vs-region', style: `left:${r.s * S.pps}px;width:${Math.max(2, (r.e - r.s) * S.pps)}px;--rc:${r.color}`, title: r.label || t('vs.pro.region') }));
    if (S.inPoint != null && S.outPoint != null && S.outPoint > S.inPoint) out.push(h('i', { class: 'vs-io', style: `left:${S.inPoint * S.pps}px;width:${(S.outPoint - S.inPoint) * S.pps}px`, title: t('vs.pro.inout') }));
    for (const m of ctl.project.markers || []) {
      const [kind, n] = String(m.label).split(' ');
      const known = kind === 'shot' || kind === 'best';
      out.push(h('i', { class: ['vs-mk', known && `vs-mk-${kind}`], style: `left:${m.t * S.pps}px`, title: known ? t(`vs.mk.${kind}`, { n }) : m.label }));
    }
    const a = S.analysis;
    const c = a?.clip && ctl.project.clips.find((x) => x.id === a.clip.id);
    if (!c || c.start !== a.clip.start || c.in !== a.clip.in || c.out !== a.clip.out) return out;
    for (const r of a.highlights) out.push(h('i', { class: 'vs-mk-hl', style: `left:${r.s * S.pps}px;width:${Math.max(2, (r.e - r.s) * S.pps)}px`, title: t('vs.mk.range') }));
    // beats only when they are far enough apart to see
    const gap = a.beats.length > 1 ? (a.beats[a.beats.length - 1] - a.beats[0]) / (a.beats.length - 1) : 0;
    if (gap * S.pps >= 5) for (const b of a.beats) out.push(h('i', { class: 'vs-mk vs-mk-beat', style: `left:${b * S.pps}px`, 'aria-hidden': 'true' }));
    return out;
  }

  function waveform(c, m, w, hgt) {
    if (!m?.peaks?.length || !m.duration || w < 4) return null;
    const per = m.duration / m.peaks.length;
    const pts = Math.max(2, Math.min(Math.round(w / 2), 600));
    let d = '';
    for (let i = 0; i < pts; i++) {
      const src = c.in + ((c.out - c.in) * i) / (pts - 1);
      const v = m.peaks[Math.min(m.peaks.length - 1, Math.floor(src / per))] || 0;
      const x = (w * i) / (pts - 1), y = (v * hgt) / 2;
      d += `M${x.toFixed(1)} ${(hgt / 2 - y).toFixed(1)}V${(hgt / 2 + y + 0.5).toFixed(1)}`;
    }
    return h('svg', { class: 'vs-wave', attrs: { viewBox: `0 0 ${w} ${hgt}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' } }, h('svg:path', { attrs: { d } }));
  }

  /** Frames from the media's film strip across the clip, one tile per frame width, each at its source time. */
  function filmstrip(c, m, w, hgt) {
    const st = m.strip;
    if (!st?.n || !m.duration) return null;
    const tileW = Math.max(16, Math.round((hgt * st.w) / st.h));
    const k = Math.min(80, Math.ceil(w / tileW));
    const url = net.withToken(m.stripUrl);
    const box = h('span', { class: 'vs-strip', 'aria-hidden': 'true' });
    for (let i = 0; i < k; i++) {
      const at = c.in + ((i + 0.5) * tileW / S.pps) * c.speed;
      const j = Math.max(0, Math.min(st.n - 1, Math.floor((at / m.duration) * st.n)));
      box.append(h('i', { style: `left:${i * tileW}px;width:${tileW}px;background-image:url("${url}");background-size:${st.n * tileW}px ${hgt}px;background-position:${-j * tileW}px 0` }));
    }
    return box;
  }

  function clipEl(c, track) {
    const m = c.media ? ctl.media(c.media) : null;
    const len = M().clipLength(c);
    const w = Math.max(3, len * S.pps);
    const hgt = (ROW_H[track.kind] || 44) - 8;
    const label = c.kind === 'text' ? (c.text.value || t('vs.kind.text')) : c.kind === 'color' ? t('vs.kind.color') : c.kind === 'tone' ? t('vs.kind.tone') : c.kind === 'nest' ? (c.name || ctl.project.nested?.[c.nest]?.name || t('vs.kind.nest')) : (c.name || m?.name || '');
    const el = h('div', {
      class: ['vs-clip', `vs-clip-${c.kind}`, S.sel.has(c.id) && 'sel', c.caption && 'vs-clip-cap', c.muted && 'muted'],
      style: `left:${c.start * S.pps}px;width:${w}px;${(c.kind === 'video' || c.kind === 'image') && m?.thumbUrl ? `background-image:url("${net.withToken(m.thumbUrl)}")` : ''}${c.kind === 'color' ? `;--fill:${c.fill}` : ''}`,
      dataset: { id: c.id }, tabindex: '0', role: 'button', 'aria-pressed': String(S.sel.has(c.id)), 'aria-label': `${label} ${len.toFixed(1)}s`
    },
    c.kind === 'video' && m?.stripUrl ? filmstrip(c, m, w, hgt) : null,
    c.kind === 'audio' || (c.kind === 'video' && m?.hasAudio && track.kind !== 'text') ? waveform(c, m, w, hgt) : null,
    c.group || c.link ? h('span', { class: 'vs-clip-g', title: t(c.link ? 'vs.pro.linked' : 'vs.pro.grouped') }, icon('link')) : null,
    c.reverse ? h('span', { class: 'vs-clip-g', title: t('vs.pro.reverse') }, icon('undo')) : null,
    h('span', { class: 'vs-clip-n', text: `${c.speed !== 1 ? `${c.speed}x ` : ''}${label}` }),
    c.transition ? h('span', { class: 'vs-clip-tr', style: `width:${Math.max(6, c.transition.duration * S.pps)}px`, title: t(`vs.tr.${c.transition.type}`) }) : null,
    h('span', { class: 'vs-h vs-h-l', 'aria-hidden': 'true' }), h('span', { class: 'vs-h vs-h-r', 'aria-hidden': 'true' }));
    for (const [prop, keys] of Object.entries(c.keyframes || {})) for (const k of keys) el.append(h('i', { class: 'vs-kf', title: prop, style: `left:${k.t * S.pps}px` }));
    el.addEventListener('pointerdown', (e) => startDrag(e, c, el));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { ctl.select(c.id, { add: e.shiftKey }); } });
    return el;
  }

  function startDrag(e, c, el) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const track = ctl.project.tracks.find((x) => x.id === c.track);
    if (!S.sel.has(c.id) || e.shiftKey) ctl.select(c.id, { add: e.shiftKey });
    if (track?.locked) return;
    const r = el.getBoundingClientRect();
    const off = e.clientX - r.left;
    const edge = off < EDGE ? 'start' : r.right - e.clientX < EDGE ? 'end' : null;
    const tool = e.altKey ? 'slip' : S.tool || 'select';
    let mode = edge || 'move';
    if (edge && (tool === 'ripple' || tool === 'roll')) mode = `${tool}-${edge}`;
    else if (!edge && (tool === 'slip' || tool === 'slide')) mode = tool;
    drag = { id: c.id, mode, x0: e.clientX, y0: e.clientY, orig: ctl.project, clip: c, key: `drag-${Date.now()}`, moved: false, group: ctl.lib.edits.groupOf(ctl.project, c.id) };
    // on the window: every move repaints the timeline, so the clip element under the pointer is a new one
    const move = (ev) => onDrag(ev);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); drag = null; update(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function onDrag(e) {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 3 && Math.abs(e.clientY - drag.y0) < 4) return;
    drag.moved = true;
    const m = M();
    const c = drag.clip;
    const pts = [...m.snapPoints(drag.orig, c.id), S.t, ...(drag.orig.regions || []).flatMap((r) => [r.s, r.e])];
    const tol = S.snap === false ? 0 : 8 / S.pps;
    const X = ctl.lib.edits;
    const srcLen = (cl) => (cl.media ? ctl.media(cl.media)?.duration || Infinity : cl.kind === 'nest' ? m.nestedDuration(drag.orig, cl.nest) : Infinity);
    const lengths = Object.fromEntries([...ctl.S.media.values()].map((x) => [x.id, x.duration || Infinity]));
    let p;
    try {
      if (drag.mode === 'move' && drag.group.length > 1) {
        let start = Math.max(0, c.start + dx / S.pps);
        const a = m.snap(pts, start, tol); if (a !== start) start = a;
        p = X.moveClipsBy(drag.orig, drag.group, start - c.start);
      } else if (drag.mode === 'ripple-start' || drag.mode === 'ripple-end') {
        p = X.rippleTrim(drag.orig, c.id, drag.mode.slice(7), drag.mode === 'ripple-end' ? dx / S.pps : -dx / S.pps, srcLen(c));
      } else if (drag.mode === 'roll-end') {
        p = X.rollEdit(drag.orig, c.id, dx / S.pps, lengths);
      } else if (drag.mode === 'roll-start') {
        const before = X.neighbors(drag.orig, c).before;
        if (!before) return;
        p = X.rollEdit(drag.orig, before.id, dx / S.pps, lengths);
      } else if (drag.mode === 'slip') {
        p = X.slipEdit(drag.orig, c.id, -dx / S.pps, srcLen(c));
      } else if (drag.mode === 'slide') {
        p = X.slideEdit(drag.orig, c.id, dx / S.pps, lengths);
      } else if (drag.mode === 'move') {
        let start = Math.max(0, c.start + dx / S.pps);
        const len = m.clipLength(c);
        const a = m.snap(pts, start, tol), b = m.snap(pts, start + len, tol);
        if (a !== start) start = a; else if (b !== start + len) start = b - len;
        const row = rowAt(e);
        const track = row && row !== c.track && m.fits(c.kind, drag.orig.tracks.find((x) => x.id === row)?.kind) ? row : undefined;
        p = m.moveClip(drag.orig, c.id, { start, track });
      } else {
        const edgeT = drag.mode === 'start' ? c.start + dx / S.pps : c.start + m.clipLength(c) + dx / S.pps;
        p = m.trimClip(drag.orig, c.id, drag.mode, m.snap(pts, edgeT, tol), srcLen(c));
      }
    } catch { return; }
    ctl.commit(p, { coalesce: drag.key });
  }

  function rowAt(e) {
    const el = document.elementFromPoint?.(e.clientX, e.clientY)?.closest?.('.vs-row');
    return el?.dataset.track || null;
  }

  function row(track) {
    const kindIcon = track.kind === 'audio' ? 'volume' : track.kind === 'text' ? 'text' : 'film';
    const tb = (key, glyph, on, fn) => h('button', { type: 'button', class: ['ibtn', 'vs-tk', on && 'on'], 'aria-pressed': String(!!on), ta: key, tip: key, on: { click: fn } }, icon(glyph));
    const empty = !ctl.project.clips.some((c) => c.track === track.id);
    const head = h('div', { class: 'vs-head' },
      h('span', { class: 'vs-head-i' }, icon(kindIcon)),
      h('span', { class: 'vs-head-n', text: track.name === 'captions' ? t('vs.track.captions') : track.name || t(`vs.track.${track.kind}`) }),
      track.kind !== 'text' ? tb(track.kind === 'audio' ? 'vs.track.mute' : 'vs.track.muteVideo', 'volume', track.muted, () => trackPatch(track.id, { muted: !track.muted })) : null,
      track.kind === 'audio' ? tb('vs.mix.solo', 'star', track.solo, () => trackPatch(track.id, { solo: !track.solo })) : null,
      track.kind !== 'audio' ? tb('vs.track.hide', 'eye', track.hidden, () => trackPatch(track.id, { hidden: !track.hidden })) : null,
      tb('vs.track.lock', 'lock', track.locked, () => trackPatch(track.id, { locked: !track.locked })),
      empty && ctl.project.tracks.length > 1 ? tb('vs.track.remove', 'x', false, () => removeTrack(track.id)) : null);
    const lane = h('div', { class: 'vs-lane' });
    for (const c of ctl.project.clips) if (c.track === track.id) lane.append(clipEl(c, track));
    const r = h('div', { class: ['vs-row', `vs-row-${track.kind}`, track.locked && 'locked', track.hidden && 'hidden'], style: `height:${ROW_H[track.kind] || 44}px`, dataset: { track: track.id } }, head, lane);
    lane.addEventListener('pointerdown', (e) => {
      if (e.target !== lane) return;
      ctl.select([]);
      const rect = lane.getBoundingClientRect();
      ctl.seek(x2t(e.clientX - rect.left));
    });
    lane.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('application/x-hd-media')) { e.preventDefault(); lane.classList.add('drop'); } });
    lane.addEventListener('dragleave', () => lane.classList.remove('drop'));
    lane.addEventListener('drop', (e) => {
      lane.classList.remove('drop');
      const id = e.dataTransfer?.getData('application/x-hd-media');
      if (!id) return;
      e.preventDefault();
      const rect = lane.getBoundingClientRect();
      ctl.addMedia(ctl.media(id), { track: track.id, start: M().snap(M().snapPoints(ctl.project), x2t(e.clientX - rect.left), 8 / S.pps) });
    });
    return r;
  }

  function update() {
    if (!ctl.project) return;
    const left = scroll.scrollLeft, topS = scroll.scrollTop;
    const width = Math.max(scroll.clientWidth - HEAD_W, (ctl.duration() + 30) * S.pps);
    clear(inner);
    inner.style.width = `${width + HEAD_W}px`;
    inner.append(ruler(width));
    for (const track of ctl.project.tracks) inner.append(row(track));
    inner.append(ph);
    playhead();
    scroll.scrollLeft = left; scroll.scrollTop = topS;
  }

  function playhead(follow = false) {
    const x = HEAD_W + S.t * S.pps;
    ph.style.transform = `translateX(${x}px)`;
    if (follow) {
      const view = scroll.clientWidth;
      if (x - scroll.scrollLeft > view - 40 || x < scroll.scrollLeft + HEAD_W) scroll.scrollLeft = Math.max(0, x - HEAD_W - 40);
    }
  }

  scroll.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const rect = scroll.getBoundingClientRect();
    const at = x2t(e.clientX - rect.left - HEAD_W + scroll.scrollLeft);
    const before = e.clientX - rect.left;
    S.pps = Math.max(4, Math.min(600, S.pps * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
    update();
    scroll.scrollLeft = Math.max(0, HEAD_W + at * S.pps - before);
  }, { passive: false });

  return { update, playhead, zoomBy: (k) => zoom(S.pps * k), dispose() {} };
}
