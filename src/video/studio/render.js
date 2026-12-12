// The editor's render: a project in, the ffmpeg arguments out (pure, unit tested). Every visual clip becomes
// one input fitted to the frame, colored (eq, colortemperature, a .cube LUT), moved, scaled, turned and faded
// by its keyframes, then laid over the layers below it at its place on the timeline; titles and captions are
// drawtext from text files (no escaping of what the person typed); every audible clip is trimmed, sped up,
// faded, set to its volume curve and delayed to its place, then mixed (music ducked under the voices when
// asked). The frame is then fitted to the export preset: same shape, or cropped, padded or put over a blurred
// copy of itself when the shapes differ.
import { VISUAL, clipLength, r3 } from './model.js';

const n4 = (v) => String(Math.round(Number(v) * 10000) / 10000);
const even = (v) => Math.max(2, Math.round(v / 2) * 2);
const colorHex = (c) => `0x${String(c || '#000000').slice(1)}`;

/** A value inside a filter option: forward slashes, colons and quotes escaped, in single quotes. */
export function filterPath(p) {
  return `'${String(p).replace(/\\/g, '/').replace(/'/g, "'\\''").replace(/:/g, '\\:')}'`;
}

/**
 * An ffmpeg expression for a keyframed value at time variable `tv` (a string like "(t-2)").
 * Linear, smooth (ease) and hold segments; flat before the first and after the last key.
 */
export function keyExpr(keys, base, tv) {
  if (!keys || !keys.length) return n4(base);
  if (keys.length === 1) return n4(keys[0].v);
  let expr = n4(keys[keys.length - 1].v);
  for (let i = keys.length - 2; i >= 0; i--) {
    const a = keys[i], b = keys[i + 1];
    const span = Math.max(0.0001, b.t - a.t);
    const x = `((${tv}-${n4(a.t)})/${n4(span)})`;
    const e = a.ease === 'hold' ? '0' : a.ease === 'ease' ? `(${x}*${x}*(3-2*${x}))` : x;
    expr = `if(lt(${tv},${n4(b.t)}),${n4(a.v)}+(${n4(b.v - a.v)})*${e},${expr})`;
  }
  return `if(lt(${tv},${n4(keys[0].t)}),${n4(keys[0].v)},${expr})`;
}

/** atempo filters for a speed (each atempo takes 0.5 to 2). */
export function atempoChain(speed) {
  const out = [];
  let s = speed;
  while (s > 2.0001) { out.push('atempo=2'); s /= 2; }
  while (s < 0.4999) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 0.0001) out.push(`atempo=${n4(s)}`);
  return out;
}

/** ffmpeg colortemperature Kelvin for the editor's warmth (-100 cool .. 100 warm). */
export const kelvinOf = (warmth) => Math.round(warmth >= 0 ? 6500 - warmth * 30 : 6500 - warmth * 35);

/** The color filters of a clip (empty when nothing changes). */
export function colorFilters(color, lutFile) {
  const f = [];
  if (!color) return f;
  if (color.brightness || color.contrast !== 1 || color.saturation !== 1) f.push(`eq=brightness=${n4(color.brightness)}:contrast=${n4(color.contrast)}:saturation=${n4(color.saturation)}`);
  if (color.temperature) f.push(`colortemperature=temperature=${kelvinOf(color.temperature)}:pl=0.5`);
  if (lutFile) f.push(`lut3d=file=${filterPath(lutFile)}:interp=tetrahedral`);
  return f;
}

/** The look and clean up filters of a clip's fx (after scaling): a grade, sharpening, a color key. */
export function fxFilters(fx) {
  const f = [];
  if (!fx) return f;
  if (fx.grade === 'cinema') f.push('colorbalance=rs=-0.05:bs=0.06:rh=0.06:bh=-0.05', 'vignette=PI/5');
  else if (fx.grade === 'vintage') f.push('curves=preset=vintage', 'vignette=PI/4');
  else if (fx.grade === 'bw') f.push('hue=s=0');
  if (fx.sharpen > 0) f.push(`unsharp=5:5:${n4(0.3 + fx.sharpen * 1.2)}:5:5:0`);
  if (fx.key) f.push(`colorkey=0x${fx.key.color.slice(1)}:${n4(fx.key.similarity)}:${n4(fx.key.blend)}`, 'format=yuva420p');
  return f;
}

/** Wraps text into lines that fit a width (CJK counts one em per character); keeps the person's own line breaks. */
export function wrapText(text, { width, fontSize, maxLines = 6 }) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    const t = para.replace(/\s+/g, ' ').trim();
    if (!t) { out.push(''); continue; }
    const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t);
    const per = Math.max(6, Math.floor((width * 0.9) / (fontSize * (cjk ? 1 : 0.55))));
    if (cjk && !/\s/.test(t)) { for (let i = 0; i < t.length; i += per) out.push(t.slice(i, i + per)); continue; }
    let cur = '';
    for (const w of t.split(' ')) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length <= per) { cur = next; continue; }
      if (cur) out.push(cur);
      cur = w;
    }
    if (cur) out.push(cur);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.slice(0, maxLines).join('\n');
}

/**
 * The text pieces of a text clip, each with its own window in clip time: a title is one piece (or one per word
 * for the typewriter), captions follow their word timings: "line" the whole cue, "words" grows word by word,
 * "pop" one word at a time.
 * @returns {Array<{ text: string, s: number, e: number, pop?: boolean }>}
 */
export function textPieces(clip, length) {
  const t = clip.text;
  const words = t.words?.length ? t.words : null;
  if (!words) {
    if (t.anim !== 'typewriter') return [{ text: t.value, s: 0, e: length }];
    const ws = t.value.split(/(\s+)/);
    const real = ws.filter((x) => x.trim()).length;
    const step = Math.min(0.25, (length * 0.6) / Math.max(1, real));
    const out = [];
    let k = 0, acc = '';
    for (const w of ws) {
      acc += w;
      if (!w.trim()) continue;
      out.push({ text: acc, s: r3(k * step), e: 0 });
      k++;
    }
    out.forEach((p, i) => { p.e = i < out.length - 1 ? out[i + 1].s : length; });
    return out.slice(-60);
  }
  if (t.style === 'pop') {
    return words.slice(0, 120).map((w, i) => ({ text: w.w, s: w.s, e: i < words.length - 1 ? Math.max(w.e, words[i + 1].s) : Math.max(w.e, length), pop: true }));
  }
  if (t.style === 'words') {
    const out = [];
    let acc = '';
    words.slice(0, 60).forEach((w, i) => {
      acc = acc ? `${acc} ${w.w}` : w.w;
      out.push({ text: acc, s: i ? w.s : 0, e: i < words.length - 1 ? words[i + 1].s : length });
    });
    return out;
  }
  return [{ text: t.value || words.map((w) => w.w).join(' '), s: 0, e: length }];
}

/**
 * @param {object} project a normalized project (src/video/studio/model.js)
 * @param {{
 *   media: Record<string, { file: string, kind: string, duration?: number, width?: number, height?: number, hasAudio?: boolean }>,
 *   output: string, format?: 'mp4' | 'webm' | 'mov', preset?: object | null, encoders?: { h264?: string, vp9?: string | null, opus?: string | null },
 *   fontFile?: string | null, textDir?: string, range?: { from: number, to: number }, reframe?: 'crop' | 'fit' | 'blur', focusX?: number,
 *   draft?: boolean, threads?: number
 * }} o
 * @returns {{ args: string[], graph: string, total: number, files: Array<{ path: string, content: string }>, width: number, height: number, fps: number, warnings: string[] }}
 */
export function buildRenderArgs(project, o) {
  const p = project;
  const preset = o.preset || null;
  const OW = even(preset ? preset.width : p.width), OH = even(preset ? preset.height : p.height);
  const fps = preset ? Math.min(preset.fps, p.fps || preset.fps) : p.fps;
  const sameShape = Math.abs(p.width / p.height - OW / OH) < 0.01;
  const reframe = sameShape ? 'none' : (['crop', 'fit', 'blur'].includes(o.reframe) ? o.reframe : 'crop');
  // the frame the layers are built in: the output itself, or the project shape sized for the reframe
  let CW = OW, CH = OH;
  if (!sameShape) {
    const k = reframe === 'crop' ? Math.max(OW / p.width, OH / p.height) : Math.min(OW / p.width, OH / p.height);
    CW = even(p.width * k); CH = even(p.height * k);
  }
  const full = p.clips.reduce((m, c) => Math.max(m, c.start + clipLength(c)), 0);
  const from = Math.max(0, o.range?.from || 0);
  const to = Math.min(full, o.range?.to ?? full);
  const total = r3(to - from);
  if (total <= 0.04) throw Object.assign(new Error('the timeline is empty'), { code: 'bad_request' });
  const warnings = [];
  const files = [];
  const inputs = [];
  const chains = [];
  let nIn = 0;
  const addInput = (args) => { inputs.push(...args); return nIn++; };
  const trackOf = new Map(p.tracks.map((t) => [t.id, t]));
  const fontSizeOf = (size) => Math.max(8, Math.round(size * CH));

  // the clips of the range, with their render window: S (start in the output), L (length), t0 (clip time at S)
  const parts = [];
  for (const c of p.clips) {
    const len = clipLength(c);
    const s = Math.max(c.start, from), e = Math.min(c.start + len, to);
    if (e - s < 0.02) continue;
    parts.push({ c, S: r3(s - from), L: r3(e - s), t0: r3(s - c.start), len });
  }
  // a transition into a clip lengthens the clip before it on the same track (they overlap for the transition)
  const tail = new Map();
  for (const x of parts) {
    const tr = x.c.transition;
    if (!tr || x.t0 > 0.001 || tr.type === 'fadeblack') continue;
    const prev = parts.filter((y) => y.c.track === x.c.track && y !== x && Math.abs(y.S + y.L - x.S) < 0.06).pop();
    if (prev) tail.set(prev, Math.min(tr.duration, x.L));
  }

  let base = 'base';
  chains.push(`color=c=${colorHex(p.background)}:s=${CW}x${CH}:r=${fps}:d=${total}[base]`);
  let layer = 0;
  // bottom track first, so the top track ends up on top
  const order = [...p.tracks].reverse();
  for (const track of order) {
    if (track.hidden || track.kind === 'audio') continue;
    for (const x of parts.filter((y) => y.c.track === track.id).sort((a, b) => a.S - b.S)) {
      const c = x.c;
      if (track.kind === 'text' || c.kind === 'text') {
        if (c.kind !== 'text') continue;
        base = drawText(x, base);
        continue;
      }
      if (!VISUAL.has(c.kind)) continue;
      base = overlayClip(x, base);
    }
  }

  function overlayClip(x, under) {
    const c = x.c;
    const ext = tail.get(x) || 0;
    const L = r3(x.L + ext);
    const chain = [];
    let src;
    if (c.kind === 'color') {
      src = `color=c=${colorHex(c.fill)}:s=${CW}x${CH}:r=${fps}:d=${L}`;
    } else {
      const m = o.media[c.media];
      if (!m) throw Object.assign(new Error(`a file of the project is missing (${c.media})`), { code: 'not_found' });
      if (c.kind === 'image' || m.kind === 'image') {
        const k = addInput(['-loop', '1', '-framerate', String(fps), '-t', String(L), '-i', m.file]);
        src = `[${k}:v]`;
        chain.push('setpts=PTS-STARTPTS');
      } else {
        const inP = r3(c.in + x.t0 * c.speed);
        const avail = m.duration ? Math.max(0.04, m.duration - inP) : Infinity;
        const want = r3(Math.min(avail, L * c.speed));
        const k = addInput(['-ss', String(inP), '-t', String(want), '-i', m.file]);
        x.input = k;
        src = `[${k}:v]`;
        if (c.fx?.stabilize) chain.push('deshake=rx=32:ry=32');
        chain.push(c.speed !== 1 ? `setpts=(PTS-STARTPTS)/${n4(c.speed)}` : 'setpts=PTS-STARTPTS');
        chain.push(`fps=${fps}`);
        if (want / c.speed < L - 0.02) chain.push(`tpad=stop_mode=clone:stop_duration=${n4(L - want / c.speed + 0.1)}`);
        chain.push(`trim=duration=${L}`);
      }
    }
    const tf = c.transform;
    if (c.kind !== 'color') {
      const flags = c.fx?.upscale ? ':flags=lanczos' : '';
      if (tf.fit === 'contain') chain.push(`scale=${CW}:${CH}:force_original_aspect_ratio=decrease${flags}`);
      else chain.push(`scale=${CW}:${CH}:force_original_aspect_ratio=increase${flags}`, `crop=${CW}:${CH}:(iw-ow)*${n4(tf.focusX)}:(ih-oh)*${n4(tf.focusY)}`);
    }
    chain.push('setsar=1');
    const lut = c.color?.lut ? o.media[c.color.lut]?.file : null;
    if (c.color?.lut && !lut) warnings.push('lut_missing');
    chain.push(...colorFilters(c.color, lut));
    chain.push(...fxFilters(c.fx));
    const K = c.keyframes || {};
    const lt = `(t+${n4(x.t0)})`; // clip time inside the clip's own chain (its frames start at 0)
    const tr = x.t0 < 0.001 ? c.transition : null;
    // scale: keyframes, a zoom in transition, or a fixed size
    let scaleExpr = K.scale ? keyExpr(K.scale, tf.scale, lt) : null;
    if (tr?.type === 'zoomin' && !scaleExpr) scaleExpr = `${n4(tf.scale)}*if(lt(t,${n4(tr.duration)}),1.15-0.15*t/${n4(tr.duration)},1)`;
    if (scaleExpr) chain.push(`scale=w='max(2,trunc(iw*(${scaleExpr})/2)*2)':h='max(2,trunc(ih*(${scaleExpr})/2)*2)':eval=frame`);
    else if (Math.abs(tf.scale - 1) > 0.0001) chain.push(`scale=${even(CW * tf.scale)}:-2`);
    const needsAlpha = K.rotation || tf.rotation || K.opacity || tf.opacity < 1 || (tr && tr.type !== 'fadeblack' && x.S > 0.001);
    if (needsAlpha) chain.push('format=yuva420p');
    if (K.rotation || tf.rotation) {
      const r = K.rotation ? keyExpr(K.rotation, tf.rotation, lt) : n4(tf.rotation);
      chain.push(`rotate=a='(${r})*PI/180':ow='hypot(iw,ih)':oh=ow:c=none`);
    }
    if (K.opacity) chain.push(`geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*clip(${keyExpr(K.opacity, tf.opacity, `(T+${n4(x.t0)})`)},0,1)'`);
    else if (tf.opacity < 1) chain.push(`colorchannelmixer=aa=${n4(tf.opacity)}`);
    if (tr && ['fade', 'slideleft', 'slideright', 'slideup', 'slidedown', 'zoomin'].includes(tr.type) && x.S > 0.001) chain.push(`fade=t=in:st=0:d=${n4(tr.duration)}:alpha=1`);
    if (tr?.type === 'fadeblack') chain.push(`fade=t=in:st=0:d=${n4(tr.duration)}`);
    const next = parts.find((y) => y.c.track === c.track && y.c.transition?.type === 'fadeblack' && y.t0 < 0.001 && Math.abs(y.S - (x.S + x.L)) < 0.06);
    if (next) chain.push(`fade=t=out:st=${n4(Math.max(0, x.L - next.c.transition.duration))}:d=${n4(next.c.transition.duration)}`);
    chain.push(`setpts=PTS+${n4(x.S)}/TB`);
    const label = `v${layer++}`;
    chains.push(`${src}${src.startsWith('[') ? '' : ','}${chain.join(',')}[${label}]`);
    // position: the clip's center plus its offset (fractions of the frame), keyframes in output time
    const ot = `(t-${n4(x.S)}+${n4(x.t0)})`;
    let X = `(W-w)/2+(${K.x ? keyExpr(K.x, tf.x, ot) : n4(tf.x)})*W`;
    let Y = `(H-h)/2+(${K.y ? keyExpr(K.y, tf.y, ot) : n4(tf.y)})*H`;
    if (tr && x.S > 0.001) {
      const d = n4(tr.duration);
      const p01 = `min(1,(t-${n4(x.S)})/${d})`;
      if (tr.type === 'slideleft') X = `${X}+W*(1-${p01})`;
      if (tr.type === 'slideright') X = `${X}-W*(1-${p01})`;
      if (tr.type === 'slideup') Y = `${Y}+H*(1-${p01})`;
      if (tr.type === 'slidedown') Y = `${Y}-H*(1-${p01})`;
    }
    const out = `L${layer}`;
    chains.push(`[${under}][${label}]overlay=x='${X}':y='${Y}':eof_action=pass:enable='between(t,${n4(x.S)},${n4(x.S + L)})'[${out}]`);
    return out;
  }

  function drawText(x, under) {
    const c = x.c;
    if (!o.fontFile) { warnings.push('text_unavailable'); return under; }
    const t = c.text;
    const fs = fontSizeOf(t.size);
    const pieces = textPieces(c, x.len).filter((pc) => pc.e > x.t0 && pc.s < x.t0 + x.L && pc.text.trim());
    if (!pieces.length) return under;
    const draws = [];
    pieces.forEach((pc, i) => {
      const file = `${(o.textDir || '.').replace(/[\\/]+$/, '')}/${c.id}_${i}.txt`;
      files.push({ path: file, content: wrapText(pc.text, { width: CW * 0.92, fontSize: fs * (pc.pop ? 1.25 : 1) }) });
      const a = r3(x.S + Math.max(0, pc.s - x.t0)), b = r3(x.S + Math.min(x.L, pc.e - x.t0));
      const T = `(t-${n4(x.S)}+${n4(x.t0)})`;
      const L = n4(x.len);
      let size = String(pc.pop ? Math.round(fs * 1.25) : fs);
      let alpha = '1';
      let yOff = '0';
      if (pc.pop) size = `'${Math.round(fs * 1.25)}*if(lt(t-${n4(a)},0.12),0.7+0.3*(t-${n4(a)})/0.12,1)'`;
      else if (t.anim === 'fade') alpha = `if(lt(${T},0.3),${T}/0.3,if(gt(${T},${L}-0.3),(${L}-${T})/0.3,1))`;
      else if (t.anim === 'pop') size = `'${fs}*if(lt(${T},0.2),0.6+0.4*${T}/0.2,1)'`;
      else if (t.anim === 'slide') { yOff = `if(lt(${T},0.35),(1-${T}/0.35)*h*0.06,0)`; alpha = `min(1,${T}/0.35)`; }
      const xs = t.align === 'left' ? `${n4(t.x)}*w` : t.align === 'right' ? `${n4(t.x)}*w-text_w` : `${n4(t.x)}*w-text_w/2`;
      const ys = `${n4(t.y)}*h-text_h/2+${yOff}`;
      const style = t.box
        ? `:box=1:boxcolor=${colorHex(t.boxColor)}@${n4(t.boxOpacity)}:boxborderw=${Math.round(fs * 0.35)}`
        : `:borderw=${Math.max(1, Math.round(fs * 0.06))}:bordercolor=black@0.65`;
      draws.push(`drawtext=fontfile=${filterPath(o.fontFile)}:textfile=${filterPath(file)}:expansion=none:fontsize=${size}:fontcolor=${colorHex(t.color)}`
        + `:line_spacing=${Math.round(fs / 5)}${style}:alpha='clip(${alpha},0,1)':x='${xs}':y='${ys}':enable='between(t,${n4(a)},${n4(b)})'`);
    });
    const out = `T${layer++}`;
    chains.push(`[${under}]${draws.join(',')}[${out}]`);
    return out;
  }

  // ---- the frame for the preset ----
  const FX = n4(o.focusX ?? 0.5);
  if (reframe === 'crop') chains.push(`[${base}]crop=${OW}:${OH}:(iw-ow)*${FX}:(ih-oh)/2,setsar=1,format=yuv420p[vout]`);
  else if (reframe === 'fit') chains.push(`[${base}]pad=${OW}:${OH}:(ow-iw)/2:(oh-ih)/2:color=${colorHex(p.background)},setsar=1,format=yuv420p[vout]`);
  else if (reframe === 'blur') {
    chains.push(`[${base}]split[rf_a][rf_b]`, `[rf_a]scale=${OW}:${OH}:force_original_aspect_ratio=increase,crop=${OW}:${OH},boxblur=${Math.round(Math.min(OW, OH) / 40)}:2[rf_bg]`,
      `[rf_bg][rf_b]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[vout]`);
  } else chains.push(`[${base}]setsar=1,format=yuv420p[vout]`);

  // ---- sound ----
  const voices = [], music = [];
  for (const x of o.still ? [] : parts) {
    const c = x.c;
    const track = trackOf.get(c.track);
    if (!track || track.muted || c.muted) continue;
    if (c.kind !== 'video' && c.kind !== 'audio' && c.kind !== 'tone') continue;
    const chain = [];
    let src;
    if (c.kind === 'tone') {
      src = `sine=f=${n4(c.frequency)}:sample_rate=48000:d=${x.L}`;
      for (const g of c.gaps || []) {
        const a = g.s - x.t0, b = g.e - x.t0;
        if (b > 0 && a < x.L) chain.push(`volume=0:enable='between(t,${n4(Math.max(0, a))},${n4(Math.min(x.L, b))})'`);
      }
    } else {
      const m = o.media[c.media];
      if (!m) throw Object.assign(new Error(`a file of the project is missing (${c.media})`), { code: 'not_found' });
      if (c.kind === 'video' && !m.hasAudio) continue;
      let k = x.input;
      if (k === undefined) {
        const inP = r3(c.in + x.t0 * c.speed);
        k = addInput(['-ss', String(inP), '-t', String(r3(x.L * c.speed)), '-i', m.file]);
      }
      src = `[${k}:a]`;
      chain.push('asetpts=PTS-STARTPTS', ...atempoChain(c.speed));
    }
    chain.push('aformat=sample_rates=48000:channel_layouts=stereo');
    const vol = c.keyframes?.volume ? keyExpr(c.keyframes.volume, c.volume, `(t+${n4(x.t0)})`) : n4(c.volume);
    const tv = n4(track.volume ?? 1);
    if (c.keyframes?.volume) chain.push(`volume='(${vol})*${tv}':eval=frame`);
    else if (Math.abs(c.volume * (track.volume ?? 1) - 1) > 0.0001) chain.push(`volume=${n4(c.volume * (track.volume ?? 1))}`);
    if (c.fadeIn && x.t0 < c.fadeIn) chain.push(`afade=t=in:st=0:d=${n4(c.fadeIn - x.t0)}`);
    if (c.fadeOut && x.t0 + x.L > x.len - c.fadeOut - 0.001) {
      const st = Math.max(0, x.len - c.fadeOut - x.t0);
      chain.push(`afade=t=out:st=${n4(st)}:d=${n4(Math.min(c.fadeOut, x.L - st))}`);
    }
    chain.push(`atrim=duration=${x.L}`);
    if (x.S > 0.0005) chain.push(`adelay=${Math.round(x.S * 1000)}:all=1`);
    const label = `a${voices.length + music.length}`;
    chains.push(`${src}${src.startsWith('[') ? '' : ','}${chain.join(',')}[${label}]`);
    (c.duck ? music : voices).push(label);
  }
  const mix = (labels, out) => {
    if (labels.length === 1) chains.push(`[${labels[0]}]anull[${out}]`);
    else chains.push(`${labels.map((l) => `[${l}]`).join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0[${out}]`);
  };
  if (o.still) { /* one picture: no sound */ } else if (!voices.length && !music.length) chains.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${total}[aout]`);
  else {
    if (voices.length && music.length) {
      mix(voices, 'vox'); mix(music, 'mus');
      chains.push('[vox]asplit[vox1][vox2]', '[mus][vox2]sidechaincompress=threshold=0.03:ratio=10:attack=15:release=350[duck]',
        '[vox1][duck]amix=inputs=2:normalize=0:dropout_transition=0[mixed]');
    } else mix(voices.length ? voices : music, 'mixed');
    chains.push(`[mixed]alimiter=limit=0.95:level=0,apad,atrim=duration=${total}[aout]`);
  }

  // ---- encoding ----
  const fmt = ['mp4', 'webm', 'mov'].includes(o.format) ? o.format : 'mp4';
  const enc = o.encoders || {};
  const vbr = preset?.vbr || 8000, abr = preset?.abr || 192;
  const draft = !!(o.draft || preset?.draft);
  let codec;
  if (fmt === 'webm') {
    if (!enc.vp9) throw Object.assign(new Error('this ffmpeg cannot write WebM (no VP9 encoder)'), { code: 'unavailable' });
    codec = ['-c:v', enc.vp9, '-b:v', `${vbr}k`, '-deadline', 'realtime', '-cpu-used', draft ? '8' : '5', '-row-mt', '1', '-pix_fmt', 'yuv420p',
      '-c:a', enc.opus || 'libopus', '-b:a', `${abr}k`, '-ar', '48000', '-ac', '2'];
  } else {
    const h = enc.h264 || 'libx264';
    const v = h === 'libx264'
      ? ['-c:v', 'libx264', '-preset', draft ? 'ultrafast' : 'veryfast', '-crf', draft ? '30' : '20', '-maxrate', `${vbr}k`, '-bufsize', `${vbr * 2}k`, '-profile:v', 'high', '-g', String(Math.round(fps * 2))]
      : h === 'mpeg4' ? ['-c:v', 'mpeg4', '-q:v', '3'] : ['-c:v', h, '-b:v', `${vbr}k`];
    codec = [...v, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', `${abr}k`, '-ar', '48000', '-ac', '2', '-movflags', '+faststart'];
    if (h !== 'libx264') warnings.push(h === 'mpeg4' ? 'not_h264' : 'system_encoder');
  }
  const graph = chains.join(';');
  if (o.still) {
    const args = ['-hide_banner', '-nostdin', '-y', ...inputs, '-filter_complex', graph, '-map', '[vout]', '-frames:v', '1', '-q:v', '3', o.output];
    return { args, graph, total, files, width: OW, height: OH, fps, warnings: [...new Set(warnings)], reframe };
  }
  const args = ['-hide_banner', '-nostdin', '-y', ...inputs, '-filter_complex', graph, '-map', '[vout]', '-map', '[aout]', ...codec,
    '-r', String(fps), '-t', String(total), ...(o.threads ? ['-threads', String(o.threads)] : []), '-progress', 'pipe:1', '-nostats', o.output];
  return { args, graph, total, files, width: OW, height: OH, fps, warnings: [...new Set(warnings)], reframe };
}
