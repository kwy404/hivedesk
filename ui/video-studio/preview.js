// The preview: the light copies (proxies) of the videos, the pictures and the titles drawn on one canvas in
// track order, with each clip's keyframes, opacity, transitions and an approximation of its color (the exact
// color, LUTs included, is in the export). Video and sound elements are kept in step with the playhead; when
// playing they play on their own and are corrected only when they drift. The safe zone of the project's
// network is shaded over the frame.
import { h } from '../js/dom.js';
import * as net from '../js/net.js';

const MAX_W = 960;

export function createPreview(host, ctl) {
  const canvas = h('canvas', { class: 'vs-canvas', 'aria-label': 'preview' });
  const safeEl = h('div', { class: 'vs-safe', 'aria-hidden': 'true' });
  const frame = h('div', { class: 'vs-frame' }, canvas, safeEl);
  host.append(frame);
  const g = canvas.getContext?.('2d') || null;
  const pool = new Map(); // clip id -> { el, kind, media }
  let showSafe = true;
  let lastSize = '';

  const lib = () => ctl.lib;
  // the project with nested sequences opened in place (cached while the project object is the same)
  let flatOf = null, flat = null;
  const view = () => {
    const p = ctl.project;
    if (flatOf !== p) { flatOf = p; flat = lib().edits?.flattenNested ? lib().edits.flattenNested(p) : p; }
    return flat;
  };

  function size() {
    const p = ctl.project;
    const k = Math.min(1, MAX_W / Math.max(p.width, p.height) * (p.width >= p.height ? 1 : p.height / p.width > 1.5 ? 1.2 : 1));
    const w = Math.max(64, Math.round(p.width * Math.min(1, k))), hh = Math.max(64, Math.round(p.height * Math.min(1, k)));
    const key = `${w}x${hh}:${p.preset}`;
    if (key !== lastSize) {
      lastSize = key;
      canvas.width = w; canvas.height = hh;
      frame.style.aspectRatio = `${p.width} / ${p.height}`;
      paintSafe();
    }
    return { W: w, H: hh };
  }

  function paintSafe() {
    const p = ctl.project;
    const pr = lib().presets.presetById(ctl.S.safePreset || p.preset);
    safeEl.replaceChildren();
    safeEl.hidden = !showSafe || !pr?.safe || Math.abs(pr.width / pr.height - p.width / p.height) > 0.01;
    if (safeEl.hidden) return;
    const s = pr.safe;
    const band = (style) => h('i', { style });
    safeEl.append(
      band(`left:0;top:0;width:100%;height:${s.top * 100}%`), band(`left:0;bottom:0;width:100%;height:${s.bottom * 100}%`),
      band(`left:0;top:${s.top * 100}%;width:${s.left * 100}%;bottom:${s.bottom * 100}%`), band(`right:0;top:${s.top * 100}%;width:${s.right * 100}%;bottom:${s.bottom * 100}%`),
      h('b', { style: `left:${s.left * 100}%;top:${s.top * 100}%;right:${s.right * 100}%;bottom:${s.bottom * 100}%` }));
  }

  /** The media element of a clip (made once, reused while the clip exists). */
  function elOf(c) {
    const m = ctl.media(c.media);
    if (!m) return null;
    let e = pool.get(c.id);
    if (e && e.media !== c.media) { drop(c.id); e = null; }
    if (e) return e;
    const src = net.withToken(m.kind === 'video' ? (m.proxyUrl || m.url) : m.kind === 'image' ? (m.proxyUrl || m.url) : m.url);
    let el;
    if (c.kind === 'image') { el = new Image(); el.decoding = 'async'; el.src = src; }
    else {
      el = document.createElement(c.kind === 'audio' ? 'audio' : 'video');
      el.preload = 'auto';
      el.playsInline = true;
      el.src = src;
    }
    e = { el, kind: c.kind, media: c.media, proxy: !!m.proxyUrl };
    pool.set(c.id, e);
    return e;
  }
  function drop(id) {
    const e = pool.get(id);
    if (!e) return;
    try { if (e.el.pause) { e.el.pause(); e.el.removeAttribute('src'); e.el.load?.(); } } catch { /* gone */ }
    pool.delete(id);
  }

  /** Keeps the media elements in step with time t. */
  function sync(t, playing, rate) {
    const p = view();
    const M = lib().model;
    const muted = new Set(p.tracks.filter((x) => x.muted).map((x) => x.id));
    const live = new Set();
    for (const c of p.clips) {
      if (c.kind !== 'video' && c.kind !== 'audio') continue;
      const len = M.clipLength(c);
      const on = t >= c.start - 0.25 && t < c.start + len;
      if (!on) { const e = pool.get(c.id); if (e && !e.el.paused) e.el.pause(); continue; }
      const e = elOf(c);
      if (!e) continue;
      live.add(c.id);
      const local = Math.max(0, t - c.start);
      const want = c.in + local * c.speed;
      const el = e.el;
      const vol = M.valueAt(c.keyframes?.volume, local, c.volume ?? 1) * (p.tracks.find((x) => x.id === c.track)?.volume ?? 1);
      el.volume = Math.max(0, Math.min(1, vol));
      el.muted = !!c.muted || muted.has(c.track) || rate < 0;
      const inside = t >= c.start;
      if (playing && inside && rate > 0) {
        el.playbackRate = Math.min(16, c.speed * rate);
        if (Math.abs((el.currentTime || 0) - want) > 0.3) { try { el.currentTime = want; } catch { /* not ready */ } }
        if (el.paused) el.play?.().catch(() => {});
      } else {
        if (!el.paused) el.pause();
        if (Math.abs((el.currentTime || 0) - want) > 0.5 / (p.fps || 30)) { try { el.currentTime = want; } catch { /* not ready */ } }
      }
    }
    for (const id of [...pool.keys()]) if (!p.clips.some((c) => c.id === id)) drop(id);
    return live;
  }

  function filterOf(col, c = null, local = 0) {
    const f = [];
    const M = lib().model;
    if (c) {
      const K = c.keyframes || {};
      const blur = M.valueAt(K.blur, local, c.fx?.blur || 0);
      if (blur > 0) f.push(`blur(${(blur * 24 * (canvas.width / Math.max(1, ctl.project.width))).toFixed(2)}px)`);
      const hue = M.valueAt(K.hue, local, c.fx?.hsl?.hue || 0);
      if (hue) f.push(`hue-rotate(${hue.toFixed(1)}deg)`);
      if (c.fx?.hsl && c.fx.hsl.saturation !== 1) f.push(`saturate(${c.fx.hsl.saturation.toFixed(3)})`);
      if (c.fx?.glow > 0) f.push(`brightness(${(1 + c.fx.glow * 0.15).toFixed(3)})`);
      if (K.brightness || K.contrast || K.saturation) {
        col = { ...col, brightness: M.valueAt(K.brightness, local, col?.brightness || 0), contrast: M.valueAt(K.contrast, local, col?.contrast ?? 1), saturation: M.valueAt(K.saturation, local, col?.saturation ?? 1) };
      }
    }
    if (!col) return f.length ? f.join(' ') : 'none';
    if (col.brightness) f.push(`brightness(${(1 + col.brightness).toFixed(3)})`);
    if (col.contrast !== 1) f.push(`contrast(${col.contrast.toFixed(3)})`);
    if (col.saturation !== 1) f.push(`saturate(${col.saturation.toFixed(3)})`);
    if (col.temperature > 0) f.push(`sepia(${(col.temperature / 100 * 0.35).toFixed(3)})`);
    if (col.temperature < 0) f.push(`hue-rotate(${(col.temperature / 100 * 12).toFixed(1)}deg)`, `saturate(${(1 + col.temperature / 400).toFixed(3)})`);
    return f.length ? f.join(' ') : 'none';
  }

  function drawVisual(c, t, W, H) {
    const M = lib().model;
    const local = t - c.start;
    const len = M.clipLength(c);
    const tf = c.transform;
    const K = c.keyframes || {};
    const v = (prop) => M.valueAt(K[prop], local, tf[prop]);
    let alpha = Math.max(0, Math.min(1, v('opacity')));
    let dx = v('x') * W, dy = v('y') * H;
    let scale = v('scale');
    const tr = c.transition;
    if (tr && local < tr.duration) {
      const k = local / tr.duration;
      if (tr.type === 'fade' || tr.type === 'zoomin' || tr.type.startsWith('slide') || tr.type === 'zoomout' || tr.type === 'spin') alpha *= c.start > 0.001 ? k : 1;
      if (lib().effects?.MASK_TRANSITIONS?.includes(tr.type) && c.start > 0.001) alpha *= k;
      if (tr.type === 'zoomout') scale *= 1.6 - 0.6 * k;
      if (tr.type === 'spin') scale *= 0.4 + 0.6 * k;
      if (tr.type === 'fadeblack') alpha *= k;
      if (tr.type === 'slideleft') dx += W * (1 - k);
      if (tr.type === 'slideright') dx -= W * (1 - k);
      if (tr.type === 'slideup') dy += H * (1 - k);
      if (tr.type === 'slidedown') dy -= H * (1 - k);
      if (tr.type === 'zoomin') scale *= 1.15 - 0.15 * k;
    }
    g.save();
    g.globalAlpha = alpha;
    g.filter = filterOf(c.color, c, local);
    if (c.fx?.blend) g.globalCompositeOperation = BLEND[c.fx.blend] || 'source-over';
    if (c.kind === 'color') {
      g.fillStyle = c.fill;
      g.translate(W / 2 + dx, H / 2 + dy);
      g.rotate((v('rotation') * Math.PI) / 180);
      g.scale(scale, scale);
      g.fillRect(-W / 2, -H / 2, W, H);
      g.restore();
      return;
    }
    const e = pool.get(c.id) || elOf(c);
    const el = e?.el;
    const iw = el?.videoWidth || el?.naturalWidth || 0, ih = el?.videoHeight || el?.naturalHeight || 0;
    if (!el || !iw || !ih || (el.readyState !== undefined && el.readyState < 2 && c.kind === 'video')) { g.restore(); return; }
    // fit: cover crops around the focus point, contain shows all of it
    const cover = tf.fit !== 'contain';
    const k = cover ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
    let sw = iw, sh = ih, sx = 0, sy = 0;
    let dw = iw * k, dh = ih * k;
    if (cover) {
      sw = W / k; sh = H / k;
      sx = (iw - sw) * tf.focusX; sy = (ih - sh) * tf.focusY;
      dw = W; dh = H;
    }
    g.translate(W / 2 + dx, H / 2 + dy);
    g.rotate((v('rotation') * Math.PI) / 180);
    g.scale(scale, scale);
    // crop edges and the mask shape (the soft edge is in the export)
    const cl = v('cropL') || 0, cr = v('cropR') || 0, ct = v('cropT') || 0, cb = v('cropB') || 0;
    if (cl || cr || ct || cb || c.fx?.mask) {
      g.beginPath();
      if (c.fx?.mask) {
        const mk = c.fx.mask;
        const mx = -W / 2 + mk.x * W, my = -H / 2 + mk.y * H;
        if (mk.invert) g.rect(-W / 2, -H / 2, W, H);
        if (mk.shape === 'ellipse') g.ellipse(mx, my, (mk.w / 2) * W, (mk.h / 2) * H, 0, 0, Math.PI * 2, !!mk.invert);
        else if (mk.invert) { g.moveTo(mx - (mk.w / 2) * W, my - (mk.h / 2) * H); g.lineTo(mx - (mk.w / 2) * W, my + (mk.h / 2) * H); g.lineTo(mx + (mk.w / 2) * W, my + (mk.h / 2) * H); g.lineTo(mx + (mk.w / 2) * W, my - (mk.h / 2) * H); g.closePath(); }
        else g.rect(mx - (mk.w / 2) * W, my - (mk.h / 2) * H, mk.w * W, mk.h * H);
        g.clip('evenodd');
        g.beginPath();
      }
      g.rect(-W / 2 + cl * W, -H / 2 + ct * H, W * (1 - cl - cr), H * (1 - ct - cb));
      g.clip();
    }
    try { g.drawImage(el, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh); } catch { /* not decodable yet */ }
    g.restore();
    // a dip to black at the end, before a clip that fades from black
    const next = ctl.project.clips.find((x) => x.track === c.track && x.transition?.type === 'fadeblack' && Math.abs(x.start - (c.start + len)) < 0.06);
    if (next && local > len - next.transition.duration) {
      g.save(); g.globalAlpha = (local - (len - next.transition.duration)) / next.transition.duration; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.restore();
    }
  }

  function drawText(c, t, W, H) {
    const R = lib().render;
    const M = lib().model;
    const local = t - c.start;
    const len = M.clipLength(c);
    const tx = c.text;
    const pieces = R.textPieces(c, len).filter((pc) => local >= pc.s && local < pc.e);
    for (const pc of pieces) {
      let fs = Math.max(6, tx.size * H * (pc.pop ? 1.25 : 1));
      let alpha = 1, yOff = 0;
      if (pc.pop) fs *= local - pc.s < 0.12 ? 0.7 + 0.3 * (local - pc.s) / 0.12 : 1;
      else if (tx.anim === 'fade') alpha = Math.min(1, local / 0.3, (len - local) / 0.3);
      else if (tx.anim === 'pop') fs *= local < 0.2 ? 0.6 + 0.4 * local / 0.2 : 1;
      else if (tx.anim === 'slide') { yOff = local < 0.35 ? (1 - local / 0.35) * H * 0.06 : 0; alpha = Math.min(1, local / 0.35); }
      // keyframed titles, as the render draws them
      const K = c.keyframes || {};
      alpha *= M.valueAt(K.opacity, local, 1);
      fs *= M.valueAt(K.scale, local, 1);
      const kx = M.valueAt(K.x, local, 0) * W, ky = M.valueAt(K.y, local, 0) * H;
      const lines = R.wrapText(pc.text, { width: W * 0.92, fontSize: fs }).split('\n');
      g.save();
      g.globalAlpha = Math.max(0, Math.min(1, alpha));
      g.font = `${tx.bold ? 700 : 400} ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      g.textBaseline = 'top';
      const lh = fs * 1.2;
      const blockH = lines.length * lh;
      const widths = lines.map((l) => g.measureText(l).width);
      const maxW = Math.max(...widths, 0);
      const cx = tx.x * W + kx;
      const top = tx.y * H - blockH / 2 + yOff + ky;
      const leftOf = (w) => (tx.align === 'left' ? cx : tx.align === 'right' ? cx - w : cx - w / 2);
      if (tx.box) {
        const pad = fs * 0.35;
        g.fillStyle = hexA(tx.boxColor, tx.boxOpacity);
        g.fillRect(leftOf(maxW) - pad, top - pad, maxW + pad * 2, blockH + pad * 2);
      }
      lines.forEach((l, i) => {
        const x = leftOf(widths[i]);
        const y = top + i * lh;
        if (!tx.box) { g.lineWidth = Math.max(1, fs * 0.12); g.strokeStyle = 'rgba(0,0,0,0.65)'; g.lineJoin = 'round'; g.strokeText(l, x, y); }
        g.fillStyle = tx.color;
        g.fillText(l, x, y);
      });
      g.restore();
    }
  }

  function draw(t, playing = false, rate = 1) {
    if (!ctl.project || !g || !lib()) return;
    const p = view();
    const { W, H } = size();
    sync(t, playing, rate);
    g.save();
    g.globalAlpha = 1;
    g.filter = 'none';
    g.fillStyle = p.background || '#000000';
    g.fillRect(0, 0, W, H);
    g.restore();
    const M = lib().model;
    for (const track of [...p.tracks].reverse()) {
      if (track.hidden || track.kind === 'audio') continue;
      for (const c of p.clips) {
        if (c.track !== track.id) continue;
        const len = M.clipLength(c);
        if (t < c.start || t >= c.start + len) continue;
        if (c.kind === 'text') drawText(c, t, W, H);
        else if (M.VISUAL.has(c.kind)) drawVisual(c, t, W, H);
      }
    }
    // the next frame of a paused video arrives after the seek: draw again then
    if (!playing) for (const e of pool.values()) if (e.kind === 'video' && !e.wired) { e.wired = true; e.el.addEventListener('seeked', () => { if (!ctl.S.playing) draw(ctl.S.t, false); }); e.el.addEventListener('loadeddata', () => { if (!ctl.S.playing) draw(ctl.S.t, false); }); }
    for (const e of pool.values()) if (e.kind === 'image' && !e.wired) { e.wired = true; e.el.addEventListener('load', () => { if (!ctl.S.playing) draw(ctl.S.t, false); }); }
  }

  return {
    draw,
    safe(on) { showSafe = on; lastSize = ''; if (ctl.project) size(); },
    dispose() { for (const id of [...pool.keys()]) drop(id); }
  };
}

const BLEND = { multiply: 'multiply', screen: 'screen', overlay: 'overlay', softlight: 'soft-light', hardlight: 'hard-light', add: 'lighter', subtract: 'difference', darken: 'darken', lighten: 'lighten', difference: 'difference', exclusion: 'exclusion' };

function hexA(hex, a) {
  const n = parseInt(String(hex || '#000000').slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
