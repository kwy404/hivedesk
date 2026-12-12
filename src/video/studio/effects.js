// The editor's pro effects as ffmpeg filters (pure, import free, unit tested; the window loads it at
// /api/studio/lib/effects.js for its live preview approximations). Each builder takes the normalized values of
// a clip or a track and returns filter strings for render.js:
//   video: blur, sharpen, glow, curves, levels, color wheels (lift, gamma, gain), HSL, white balance, vignette,
//          chroma key, masks (rectangle and ellipse with feather and invert), crop with keyframes, blend modes
//   transitions: a library of wipes and shapes drawn as an alpha mask over the incoming clip
//   audio: pan, a three band EQ, compressor, noise reduction, loudness normalization to platform targets
//   encoders: the GPU H.264 and HEVC encoders ffmpeg may have (NVENC, QuickSync, AMF, VideoToolbox, VAAPI)
//   with the arguments each needs and the CPU fallback.

const n4 = (v) => String(Math.round(Number(v) * 10000) / 10000);
const num = (v, d, lo = -Infinity, hi = Infinity) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'softlight', 'hardlight', 'add', 'subtract', 'darken', 'lighten', 'difference', 'exclusion'];
export const CURVE_PRESETS = ['none', 'contrast', 'strong_contrast', 'lighter', 'darker', 'vintage', 'cross_process', 'negative'];
export const MASK_SHAPES = ['none', 'rect', 'ellipse'];
/** The transitions library: the first seven are the classic ones (model.js TRANSITIONS), the rest are masks. */
export const MASK_TRANSITIONS = ['wipeleft', 'wiperight', 'wipeup', 'wipedown', 'circleopen', 'diamond', 'clock', 'blinds', 'barn', 'zoomout', 'spin', 'dissolve'];
export const LOUDNESS_TARGETS = { youtube: -14, spotify: -14, instagram: -14, tiktok: -14, apple: -16, podcast: -16, broadcast: -23, cinema: -27 };

/** The default pro fx (everything off). */
export const FX_DEFAULTS = Object.freeze({
  blur: 0, glow: 0, vignette: 0, curves: 'none', levels: null, wheels: null, hsl: null, wb: null, chroma: null, mask: null, blend: 'normal'
});

const rgb = (o, d = 0) => ({ r: num(o?.r, d, -1, 1), g: num(o?.g, d, -1, 1), b: num(o?.b, d, -1, 1) });

/** The pro fx fields of a clip, normalized (unknown or out of range values fixed). Returns only what is on. */
export function normalizeProFx(f = {}) {
  const out = {};
  const blur = num(f.blur, 0, 0, 1); if (blur > 0) out.blur = blur;
  const glow = num(f.glow, 0, 0, 1); if (glow > 0) out.glow = glow;
  const vig = num(f.vignette, 0, 0, 1); if (vig > 0) out.vignette = vig;
  if (CURVE_PRESETS.includes(f.curves) && f.curves !== 'none') out.curves = f.curves;
  if (f.levels && typeof f.levels === 'object') {
    const l = { inBlack: num(f.levels.inBlack, 0, 0, 0.9), inWhite: num(f.levels.inWhite, 1, 0.1, 1), gamma: num(f.levels.gamma, 1, 0.1, 4), outBlack: num(f.levels.outBlack, 0, 0, 0.9), outWhite: num(f.levels.outWhite, 1, 0.1, 1) };
    if (l.inWhite <= l.inBlack) l.inWhite = Math.min(1, l.inBlack + 0.05);
    if (l.inBlack || l.inWhite !== 1 || l.gamma !== 1 || l.outBlack || l.outWhite !== 1) out.levels = l;
  }
  if (f.wheels && typeof f.wheels === 'object') {
    const w = { lift: rgb(f.wheels.lift), gamma: rgb(f.wheels.gamma), gain: rgb(f.wheels.gain) };
    if (Object.values(w).some((x) => x.r || x.g || x.b)) out.wheels = w;
  }
  if (f.hsl && typeof f.hsl === 'object') {
    const s = { hue: num(f.hsl.hue, 0, -180, 180), saturation: num(f.hsl.saturation, 1, 0, 3), lightness: num(f.hsl.lightness, 0, -1, 1) };
    if (s.hue || s.saturation !== 1 || s.lightness) out.hsl = s;
  }
  if (f.wb && typeof f.wb === 'object') {
    const w = { temp: num(f.wb.temp, 0, -100, 100), tint: num(f.wb.tint, 0, -100, 100) };
    if (w.temp || w.tint) out.wb = w;
  }
  if (f.chroma && hex(f.chroma.color, null)) out.chroma = { color: hex(f.chroma.color, null), similarity: num(f.chroma.similarity, 0.12, 0.01, 0.6), blend: num(f.chroma.blend, 0.06, 0, 0.5), spill: num(f.chroma.spill, 0.5, 0, 1) };
  if (f.mask && MASK_SHAPES.includes(f.mask.shape) && f.mask.shape !== 'none') {
    out.mask = { shape: f.mask.shape, x: num(f.mask.x, 0.5, 0, 1), y: num(f.mask.y, 0.5, 0, 1), w: num(f.mask.w, 0.6, 0.01, 2), h: num(f.mask.h, 0.6, 0.01, 2), feather: num(f.mask.feather, 0.05, 0, 0.5), invert: !!f.mask.invert };
  }
  if (BLEND_MODES.includes(f.blend) && f.blend !== 'normal') out.blend = f.blend;
  return out;
}

/** Curves for a preset (ffmpeg's own presets plus two written here). */
export function curvesFilter(preset) {
  if (!preset || preset === 'none') return null;
  if (preset === 'contrast') return "curves=master='0/0 0.25/0.2 0.75/0.8 1/1'";
  if (preset === 'strong_contrast') return 'curves=preset=strong_contrast';
  if (preset === 'lighter') return 'curves=preset=lighter';
  if (preset === 'darker') return 'curves=preset=darker';
  if (preset === 'vintage') return 'curves=preset=vintage';
  if (preset === 'cross_process') return 'curves=preset=cross_process';
  if (preset === 'negative') return 'curves=preset=negative';
  return null;
}

/** Levels: input black and white points, gamma, output range. */
export function levelsFilters(l) {
  if (!l) return [];
  const f = [];
  if (l.inBlack || l.inWhite !== 1 || l.outBlack || l.outWhite !== 1) {
    const a = n4(l.inBlack), b = n4(l.inWhite), c = n4(l.outBlack), d = n4(l.outWhite);
    f.push(`colorlevels=rimin=${a}:gimin=${a}:bimin=${a}:rimax=${b}:gimax=${b}:bimax=${b}:romin=${c}:gomin=${c}:bomin=${c}:romax=${d}:gomax=${d}:bomax=${d}`);
  }
  if (l.gamma !== 1) f.push(`eq=gamma=${n4(l.gamma)}`);
  return f;
}

/** Color wheels: lift (shadows), gamma (midtones) and gain (highlights) per channel, -1 to 1. */
export function wheelsFilter(w) {
  if (!w) return null;
  const k = (v) => n4(v * 0.6);
  return `colorbalance=rs=${k(w.lift.r)}:gs=${k(w.lift.g)}:bs=${k(w.lift.b)}:rm=${k(w.gamma.r)}:gm=${k(w.gamma.g)}:bm=${k(w.gamma.b)}:rh=${k(w.gain.r)}:gh=${k(w.gain.g)}:bh=${k(w.gain.b)}`;
}

/** White balance: temperature (Kelvin around 6500) and tint (green to magenta on the midtones). */
export function wbFilters(wb) {
  if (!wb) return [];
  const f = [];
  if (wb.temp) f.push(`colortemperature=temperature=${Math.round(6500 - wb.temp * 30)}:pl=0.5`);
  if (wb.tint) f.push(`colorbalance=gm=${n4(-wb.tint / 250)}:rm=${n4(wb.tint / 500)}:bm=${n4(wb.tint / 500)}`);
  return f;
}

/**
 * The look filters of the pro fx, in order (color first, then detail). Keyframed brightness, contrast,
 * saturation and hue come as expressions of clip time (exprs: { brightness?, contrast?, saturation?, hue? }).
 */
export function proFxFilters(fx, exprs = {}) {
  const f = [];
  if (!fx) fx = {};
  f.push(...wbFilters(fx.wb));
  const w = wheelsFilter(fx.wheels); if (w) f.push(w);
  f.push(...levelsFilters(fx.levels));
  const c = curvesFilter(fx.curves); if (c) f.push(c);
  if (exprs.brightness || exprs.contrast || exprs.saturation) {
    f.push(`eq=brightness='${exprs.brightness || '0'}':contrast='${exprs.contrast || '1'}':saturation='${exprs.saturation || '1'}':eval=frame`);
  }
  if (fx.hsl || exprs.hue) {
    const h = fx.hsl || { hue: 0, saturation: 1, lightness: 0 };
    const parts = [];
    if (exprs.hue) parts.push(`h='${exprs.hue}'`); else if (h.hue) parts.push(`h=${n4(h.hue)}`);
    if (h.saturation !== 1) parts.push(`s=${n4(h.saturation)}`);
    if (h.lightness) parts.push(`b=${n4(h.lightness * 5)}`);
    if (parts.length) f.push(`hue=${parts.join(':')}`);
  }
  if (fx.blur > 0) f.push(`gblur=sigma=${n4(fx.blur * 24)}`);
  if (fx.vignette > 0) f.push(`vignette=angle=${n4(0.2 + fx.vignette * 0.9)}`);
  return f;
}

/** Chroma key (green or blue screen) with spill removal; the clip gets an alpha channel. */
export function chromaFilters(ch) {
  if (!ch) return [];
  const f = ['format=yuva420p', `chromakey=0x${ch.color.slice(1)}:${n4(ch.similarity)}:${n4(ch.blend)}`];
  if (ch.spill > 0) {
    const n = parseInt(ch.color.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    // pull the key color's dominant channel down where it spills
    if (g >= r && g >= b) f.push(`colorbalance=gm=${n4(-0.3 * ch.spill)}:gh=${n4(-0.2 * ch.spill)}`);
    else if (b >= r) f.push(`colorbalance=bm=${n4(-0.3 * ch.spill)}:bh=${n4(-0.2 * ch.spill)}`);
  }
  return f;
}

/**
 * An alpha expression (geq, X Y W H) for a mask: 1 inside, 0 outside, a soft edge of `feather` (fraction of
 * the frame) between. Rect and ellipse; invert swaps.
 */
export function maskExpr(m) {
  if (!m) return null;
  const fe = Math.max(0.001, m.feather);
  const cx = `(${n4(m.x)}*W)`, cy = `(${n4(m.y)}*H)`, rx = `(${n4(m.w / 2)}*W)`, ry = `(${n4(m.h / 2)}*H)`;
  let e;
  if (m.shape === 'ellipse') e = `clip((1-hypot((X-${cx})/${rx},(Y-${cy})/${ry}))/${n4(fe * 2)},0,1)`;
  else e = `clip(min((${rx}-abs(X-${cx}))/(${n4(fe)}*W),(${ry}-abs(Y-${cy}))/(${n4(fe)}*H)),0,1)`;
  return m.invert ? `(1-${e})` : e;
}

/**
 * An alpha expression for a crop with keyframes: everything outside the four edges (fractions, each a number
 * or an expression of T) is transparent.
 */
export function cropExpr({ l = '0', r = '0', t = '0', b = '0' } = {}) {
  return `(gte(X,(${l})*W)*lte(X,W-(${r})*W)*gte(Y,(${t})*H)*lte(Y,H-(${b})*H))`;
}

/**
 * The alpha of a mask transition at progress p (an expression from 0 to 1): what of the incoming clip shows.
 * @returns {string|null} a geq alpha expression, null for the transitions that are not masks
 */
export function transitionAlpha(type, p) {
  const P = `(${p})`;
  switch (type) {
    case 'wipeleft': return `lte(W-X,W*${P})`;
    case 'wiperight': return `lte(X,W*${P})`;
    case 'wipeup': return `lte(H-Y,H*${P})`;
    case 'wipedown': return `lte(Y,H*${P})`;
    case 'circleopen': return `lte(hypot(X-W/2,Y-H/2),hypot(W,H)/2*${P})`;
    case 'diamond': return `lte(abs(X-W/2)/W+abs(Y-H/2)/H,${P})`;
    case 'clock': return `lte(mod(atan2(X-W/2,H/2-Y)+2*PI,2*PI),2*PI*${P})`;
    case 'blinds': return `lte(mod(Y,H/8),H/8*${P})`;
    case 'barn': return `lte(abs(X-W/2),W/2*${P})`;
    case 'dissolve': return `gte(${P},random(1)*0.999)`;
    default: return null;
  }
}

/** Scale and rotation expressions for the transitions that move the incoming clip (zoomout, spin). */
export function transitionMotion(type, p) {
  const P = `(${p})`;
  if (type === 'zoomout') return { scale: `(1.6-0.6*${P})`, rotation: null };
  if (type === 'spin') return { scale: `(0.4+0.6*${P})`, rotation: `(1-${P})*180` };
  return null;
}

/** ffmpeg's blend mode name for the editor's. */
export const blendModeName = (m) => ({ add: 'addition', softlight: 'softlight', hardlight: 'hardlight' }[m] || m);

// ---------- audio ----------

/** The audio fx of a track or clip, normalized. */
export function normalizeAudioFx(a = {}) {
  const out = {};
  const pan = num(a.pan, 0, -1, 1); if (pan) out.pan = pan;
  if (a.eq && typeof a.eq === 'object') {
    const eq = { low: num(a.eq.low, 0, -24, 24), mid: num(a.eq.mid, 0, -24, 24), high: num(a.eq.high, 0, -24, 24) };
    if (eq.low || eq.mid || eq.high) out.eq = eq;
  }
  if (a.comp && typeof a.comp === 'object' && a.comp.on !== false) {
    out.comp = { threshold: num(a.comp.threshold, -18, -60, 0), ratio: num(a.comp.ratio, 3, 1, 20), attack: num(a.comp.attack, 20, 0.01, 2000), release: num(a.comp.release, 250, 0.01, 9000), makeup: num(a.comp.makeup, 2, 0, 24) };
  }
  const nr = num(a.nr, 0, 0, 1); if (nr > 0) out.nr = nr;
  return out;
}

/** Filters for pan, EQ, compressor and noise reduction (empty when all are off). */
export function audioFxFilters(a) {
  const f = [];
  if (!a) return f;
  if (a.nr > 0) f.push(`afftdn=nr=${n4(6 + a.nr * 34)}:nf=-40`);
  if (a.eq) {
    if (a.eq.low) f.push(`bass=g=${n4(a.eq.low)}:f=120:w=0.7`);
    if (a.eq.mid) f.push(`equalizer=f=1200:t=q:w=1:g=${n4(a.eq.mid)}`);
    if (a.eq.high) f.push(`treble=g=${n4(a.eq.high)}:f=6000:w=0.7`);
  }
  if (a.comp) {
    const lin = (db) => n4(10 ** (db / 20));
    f.push(`acompressor=threshold=${lin(a.comp.threshold)}:ratio=${n4(a.comp.ratio)}:attack=${n4(a.comp.attack)}:release=${n4(a.comp.release)}:makeup=${lin(a.comp.makeup)}`);
  }
  if (a.pan) {
    const L = Math.min(1, 1 - a.pan), R = Math.min(1, 1 + a.pan);
    f.push(`pan=stereo|c0=${n4(L)}*c0|c1=${n4(R)}*c1`);
  }
  return f;
}

/** Loudness normalization to a target (LUFS) with a true peak ceiling. */
export function loudnessFilter(target) {
  const t = typeof target === 'string' ? LOUDNESS_TARGETS[target] : Number(target);
  if (!Number.isFinite(t)) return null;
  const i = Math.max(-36, Math.min(-6, t));
  return `loudnorm=I=${n4(i)}:TP=-1.5:LRA=11`;
}

// ---------- encoders ----------

/** GPU encoders by vendor, best first. */
export const GPU_ENCODERS = [
  { id: 'nvenc', vendor: 'NVIDIA', h264: 'h264_nvenc', hevc: 'hevc_nvenc', os: ['win32', 'linux'] },
  { id: 'qsv', vendor: 'Intel', h264: 'h264_qsv', hevc: 'hevc_qsv', os: ['win32', 'linux'] },
  { id: 'amf', vendor: 'AMD', h264: 'h264_amf', hevc: 'hevc_amf', os: ['win32'] },
  { id: 'videotoolbox', vendor: 'Apple', h264: 'h264_videotoolbox', hevc: 'hevc_videotoolbox', os: ['darwin'] },
  { id: 'vaapi', vendor: 'VAAPI', h264: 'h264_vaapi', hevc: 'hevc_vaapi', os: ['linux'] }
];

/** The GPU encoders an `ffmpeg -encoders` listing names, for this OS. */
export function listedGpuEncoders(encodersText, platform) {
  const has = (name) => new RegExp(`^\\s*V[.A-Z]*\\s+${name}\\b`, 'm').test(String(encodersText || ''));
  return GPU_ENCODERS.filter((g) => g.os.includes(platform) && has(g.h264)).map((g) => g.id);
}

/** The ffmpeg arguments that test one encoder on a tiny frame (a GPU encoder can be listed and still fail). */
export function encoderTestArgs(id) {
  const g = GPU_ENCODERS.find((x) => x.id === id);
  if (!g) return null;
  const pre = id === 'vaapi' ? ['-vaapi_device', '/dev/dri/renderD128'] : [];
  const vf = id === 'vaapi' ? ['-vf', 'format=nv12,hwupload'] : ['-pix_fmt', id === 'qsv' ? 'nv12' : 'yuv420p'];
  return ['-hide_banner', '-nostdin', ...pre, '-f', 'lavfi', '-i', 'color=c=black:s=256x144:r=30:d=0.2', ...vf, '-c:v', g.h264, '-frames:v', '4', '-f', 'null', '-'];
}

/**
 * The encoder to use: the person's choice when it works, else the first working GPU encoder when asked for
 * 'auto', else the CPU encoder.
 * @param {{ want?: string, working?: string[], cpu?: string }} o want: 'cpu' | 'auto' | a GPU id
 */
export function pickEncoder({ want = 'cpu', working = [], cpu = 'libx264' } = {}) {
  if (want && want !== 'cpu' && want !== 'auto' && working.includes(want)) return { id: want, codec: GPU_ENCODERS.find((g) => g.id === want).h264, gpu: true };
  if (want === 'auto' && working.length) { const g = GPU_ENCODERS.find((x) => working.includes(x.id)); return { id: g.id, codec: g.h264, gpu: true }; }
  return { id: 'cpu', codec: cpu, gpu: false, fallback: !!(want && want !== 'cpu') };
}

/** Video codec arguments for an encoder at a bitrate (kbit/s). */
export function encoderArgs(codec, { vbr = 8000, fps = 30, draft = false } = {}) {
  const g = String(codec);
  if (g === 'libx264') return ['-c:v', 'libx264', '-preset', draft ? 'ultrafast' : 'veryfast', '-crf', draft ? '30' : '20', '-maxrate', `${vbr}k`, '-bufsize', `${vbr * 2}k`, '-profile:v', 'high', '-g', String(Math.round(fps * 2))];
  if (g.endsWith('_nvenc')) return ['-c:v', g, '-preset', draft ? 'p1' : 'p5', '-rc', 'vbr', '-cq', draft ? '32' : '21', '-b:v', `${vbr}k`, '-maxrate', `${vbr}k`, '-bufsize', `${vbr * 2}k`, '-g', String(Math.round(fps * 2))];
  if (g.endsWith('_qsv')) return ['-c:v', g, '-preset', draft ? 'veryfast' : 'medium', '-global_quality', draft ? '30' : '22', '-b:v', `${vbr}k`, '-g', String(Math.round(fps * 2))];
  if (g.endsWith('_amf')) return ['-c:v', g, '-quality', draft ? 'speed' : 'balanced', '-rc', 'vbr_peak', '-b:v', `${vbr}k`, '-maxrate', `${vbr}k`, '-g', String(Math.round(fps * 2))];
  if (g.endsWith('_videotoolbox')) return ['-c:v', g, '-b:v', `${vbr}k`, '-allow_sw', '1', '-g', String(Math.round(fps * 2))];
  if (g.endsWith('_vaapi')) return ['-c:v', g, '-b:v', `${vbr}k`, '-g', String(Math.round(fps * 2))];
  if (g === 'mpeg4') return ['-c:v', 'mpeg4', '-q:v', '3'];
  return ['-c:v', g, '-b:v', `${vbr}k`];
}
