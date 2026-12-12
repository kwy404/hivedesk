// The GIF studio's pure parts (import free; the window loads it at /api/gif/lib/frames.js): frame list edits
// (move, delete, duplicate, delays, reverse, boomerang, speed, trim), the size targets of the apps people send
// GIFs to and the steps that fit a GIF under one, caption layout, sticker shapes, and the ffmpeg arguments for a
// video clip to GIF and for GIF to animated WebP, APNG or MP4.

/**
 * Size targets. maxBytes and maxSide are what the app takes well (a GIF over them is refused, turned into a
 * still or shrunk by the app); fps is a sensible top frame rate.
 */
export const TARGETS = {
  none: { maxBytes: 0, maxSide: 0, fps: 0 },
  whatsapp: { maxBytes: 6 * 1024 * 1024, maxSide: 640, fps: 20 },
  discord: { maxBytes: 10 * 1024 * 1024, maxSide: 640, fps: 25 },
  discordEmoji: { maxBytes: 256 * 1024, maxSide: 128, fps: 20, square: true },
  slack: { maxBytes: 2 * 1024 * 1024, maxSide: 480, fps: 20 },
  slackEmoji: { maxBytes: 128 * 1024, maxSide: 128, fps: 15, square: true },
  x: { maxBytes: 15 * 1024 * 1024, maxSide: 1280, fps: 30 },
  telegram: { maxBytes: 10 * 1024 * 1024, maxSide: 640, fps: 25 }
};

export const MIN_DELAY = 20; // ms; browsers play shorter delays at 100 ms
export const MAX_FRAMES = 600;

const clone = (frames) => frames.map((f) => ({ ...f }));

/** Moves frame `from` to position `to`. */
export function moveFrame(frames, from, to) {
  const out = clone(frames);
  if (from < 0 || from >= out.length) return out;
  const [f] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, f);
  return out;
}

/** Deletes frames by index (at least one frame stays). */
export function removeFrames(frames, idxs) {
  const drop = new Set(idxs);
  const out = frames.filter((_, i) => !drop.has(i)).map((f) => ({ ...f }));
  return out.length ? out : clone(frames.slice(0, 1));
}

/** Duplicates frames by index, each copy right after its frame. `copy` makes the duplicate's own data. */
export function duplicateFrames(frames, idxs, copy = (f) => ({ ...f })) {
  const dup = new Set(idxs);
  const out = [];
  frames.forEach((f, i) => { out.push({ ...f }); if (dup.has(i) && out.length < MAX_FRAMES) out.push(copy(f)); });
  return out;
}

/** Sets the delay (ms) of frames by index (all when idxs is empty). */
export function setDelay(frames, idxs, ms) {
  const d = Math.max(MIN_DELAY, Math.min(60000, Math.round(Number(ms) || 100)));
  const sel = new Set(idxs?.length ? idxs : frames.map((_, i) => i));
  return frames.map((f, i) => (sel.has(i) ? { ...f, delay: d } : { ...f }));
}

export const reverseFrames = (frames) => clone(frames).reverse();

/** Forward then back (the end frames are not shown twice). */
export function boomerang(frames) {
  if (frames.length < 3) return clone(frames).concat(clone(frames).reverse().slice(1));
  return clone(frames).concat(clone(frames.slice(1, -1)).reverse());
}

/**
 * Plays `factor` times faster. Delays shorter than MIN_DELAY drop frames instead (the kept frame takes the time of
 * the dropped ones), so the GIF really plays at that speed everywhere.
 */
export function speedFrames(frames, factor) {
  const f = Math.max(0.1, Math.min(10, Number(factor) || 1));
  const out = [];
  let carry = 0;
  for (const fr of frames) {
    const d = (fr.delay || 100) / f + carry;
    if (d < MIN_DELAY && out.length) { carry = d; continue; }
    out.push({ ...fr, delay: Math.max(MIN_DELAY, Math.round(d)) });
    carry = 0;
  }
  if (carry && out.length) out[out.length - 1].delay += Math.round(carry);
  return out;
}

/** Keeps frames from..to (inclusive). */
export const trimFrames = (frames, from, to) => clone(frames.slice(Math.max(0, from), Math.min(frames.length, to + 1)));

/** Keeps every n-th frame, each one taking the time of the frames it replaces. */
export function everyNth(frames, n) {
  const k = Math.max(1, Math.round(n));
  const out = [];
  frames.forEach((f, i) => { if (i % k === 0) out.push({ ...f, delay: f.delay || 100 }); else out[out.length - 1].delay += f.delay || 100; });
  return out;
}

export const totalMs = (frames) => frames.reduce((s, f) => s + (f.delay || 100), 0);

/** The size that fits a side limit (even numbers, aspect kept). */
export function fitSize(w, h, maxSide) {
  if (!maxSide || (w <= maxSide && h <= maxSide)) return { width: w, height: h };
  const k = maxSide / Math.max(w, h);
  return { width: Math.max(2, Math.round((w * k) / 2) * 2), height: Math.max(2, Math.round((h * k) / 2) * 2) };
}

/**
 * The first try for a target: the size, the colors and how many frames to keep.
 * @returns {{ scale: number, colors: number, nth: number, dither: number }}
 */
export function firstTry(target, { width, height, frames }) {
  const t = TARGETS[target] || TARGETS.none;
  const side = Math.max(width, height);
  const scale = t.maxSide && side > t.maxSide ? t.maxSide / side : 1;
  let nth = 1;
  if (t.fps && frames?.length) {
    const avg = totalMs(frames) / frames.length;
    if (avg > 0 && 1000 / avg > t.fps * 1.2) nth = Math.max(1, Math.round(1000 / avg / t.fps));
  }
  return { scale, colors: 256, nth, dither: 0.75 };
}

/**
 * The next try after an encode came out at `bytes` (null when it fits or nothing is left to give).
 * Order: fewer colors while that is cheap in looks, then a smaller picture, then fewer frames.
 */
export function nextTry(target, tried, bytes, { width, height, frames } = {}) {
  const t = TARGETS[target] || TARGETS.none;
  if (!t.maxBytes || bytes <= t.maxBytes) return null;
  const ratio = t.maxBytes / bytes;
  const next = { ...tried };
  const side = Math.max(width || 0, height || 0) * tried.scale;
  if (ratio > 0.75 && tried.colors > 128) { next.colors = 128; return next; }
  if (ratio > 0.6 && tried.dither > 0) { next.dither = 0; return next; }
  if (side > 96) {
    next.scale = tried.scale * Math.max(0.5, Math.min(0.92, Math.sqrt(ratio) * 0.95));
    if (Math.max(width, height) * next.scale < 64) next.scale = 64 / Math.max(width, height);
    if (next.scale < tried.scale) return next;
  }
  if (tried.colors > 64) { next.colors = 64; return next; }
  if ((frames?.length || 0) / tried.nth > 8) { next.nth = tried.nth + 1; return next; }
  if (tried.colors > 16) { next.colors = 16; return next; }
  return null;
}

/**
 * Lines and font size of a caption for a picture of w x h. measure(text, px) gives the width of text at a size.
 * size: 's' | 'm' | 'l' (a share of the picture height); the box is 90 percent of the width.
 */
export function captionLayout(text, w, h, { size = 'm', pos = 'bottom', measure } = {}) {
  const share = { s: 0.07, m: 0.1, l: 0.14 }[size] || 0.1;
  let px = Math.max(10, Math.round(h * share));
  const maxW = w * 0.9;
  const m = measure || ((s, p) => s.length * p * 0.55);
  const wrap = (p) => {
    const lines = [];
    for (const para of String(text || '').split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const tryLine = line ? `${line} ${word}` : word;
        if (m(tryLine, p) <= maxW || !line) line = tryLine; else { lines.push(line); line = word; }
      }
      if (line) lines.push(line);
    }
    return lines;
  };
  let lines = wrap(px);
  while (px > 10 && (lines.length * px * 1.15 > h * 0.45 || lines.some((l) => m(l, px) > maxW))) { px = Math.max(10, Math.round(px * 0.9)); lines = wrap(px); }
  const lh = Math.round(px * 1.15);
  const block = lines.length * lh;
  const pad = Math.round(h * 0.05);
  const top = pos === 'top' ? pad : pos === 'middle' ? Math.round((h - block) / 2) : h - pad - block;
  return { px, lineHeight: lh, lines, x: Math.round(w / 2), y: top, stroke: Math.max(2, Math.round(px / 8)) };
}

/** Sticker shapes (24 unit SVG paths) drawn over the frames, filled with a color, with an outline. */
export const STICKERS = {
  star: 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z',
  heart: 'M12 20.5s-8.5-5.2-8.5-11a4.8 4.8 0 0 1 8.5-3.1 4.8 4.8 0 0 1 8.5 3.1c0 5.8-8.5 11-8.5 11z',
  arrow: 'M3 10h11V5l7 7-7 7v-5H3z',
  bubble: 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  burst: 'M12 1.5l2.2 4.4 4.7-1.6-1.2 4.8 4.8 1.4-3.8 3.2 2.6 4.2-4.9.3-.6 4.9L12 20l-3.8 3.1-.6-4.9-4.9-.3 2.6-4.2-3.8-3.2 4.8-1.4-1.2-4.8 4.7 1.6z',
  circle: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19z',
  check: 'M2.5 12.5l3-3 4.5 4.5 8.5-8.5 3 3L10 20z',
  thumb: 'M2.5 10h4v11h-4zM8.5 21V10l4.5-7.5c1.6 0 2.5 1.2 2.2 2.8L14.5 9h5.3a2 2 0 0 1 2 2.4l-1.6 7.8a2.2 2.2 0 0 1-2.2 1.8z'
};

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * ffmpeg arguments that turn a video clip into a GIF in one pass (palettegen and paletteuse on the same frames).
 * @param {{ input: string, output: string, start?: number, duration?: number, fps?: number, width?: number,
 *   crop?: { x: number, y: number, w: number, h: number }, speed?: number, reverse?: boolean, boomerang?: boolean,
 *   colors?: number, dither?: 'bayer'|'sierra2_4a'|'floyd_steinberg'|'none', loop?: number }} o
 *   crop in shares of the picture (0..1)
 */
export function videoToGifArgs(o) {
  const fps = Math.max(1, Math.min(50, num(o.fps, 15)));
  const speed = Math.max(0.25, Math.min(4, num(o.speed, 1)));
  const colors = Math.max(2, Math.min(256, Math.round(num(o.colors, 256))));
  const pre = [];
  if (o.crop && o.crop.w > 0 && o.crop.h > 0) {
    const c = { x: Math.max(0, Math.min(1, o.crop.x)), y: Math.max(0, Math.min(1, o.crop.y)), w: Math.max(0.02, Math.min(1, o.crop.w)), h: Math.max(0.02, Math.min(1, o.crop.h)) };
    pre.push(`crop=trunc(iw*${c.w.toFixed(4)}/2)*2:trunc(ih*${c.h.toFixed(4)}/2)*2:trunc(iw*${c.x.toFixed(4)}):trunc(ih*${c.y.toFixed(4)})`);
  }
  if (speed !== 1) pre.push(`setpts=PTS/${speed}`);
  pre.push(`fps=${fps}`);
  if (o.width) pre.push(`scale=${Math.max(16, Math.round(o.width))}:-2:flags=lanczos`);
  if (o.reverse) pre.push('reverse');
  let chain = pre.join(',');
  if (o.boomerang) chain = `${chain},split[f][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[f][r]concat=n=2:v=1:a=0`;
  const dither = o.dither === 'none' ? 'dither=none' : `dither=${o.dither || 'sierra2_4a'}`;
  const graph = `[0:v]${chain},split[a][p];[p]palettegen=max_colors=${colors}:stats_mode=diff[pal];[a][pal]paletteuse=${dither}:diff_mode=rectangle`;
  const args = ['-hide_banner', '-nostdin', '-y'];
  if (o.start > 0) args.push('-ss', String(Math.round(o.start * 1000) / 1000));
  if (o.duration > 0) args.push('-t', String(Math.round(Math.min(60, o.duration) * 1000) / 1000));
  args.push('-i', o.input, '-filter_complex', graph, '-an', '-loop', String(o.loop ?? 0), '-f', 'gif', o.output);
  return args;
}

export const FORMATS = ['gif', 'webp', 'apng', 'mp4'];

/** ffmpeg arguments that turn a GIF into an animated WebP, an APNG or an MP4 (the MP4 for apps that turn GIFs into video). */
export function convertArgs(input, output, format, { loop = 0, quality = 80 } = {}) {
  const base = ['-hide_banner', '-nostdin', '-y', '-i', input];
  if (format === 'webp') return [...base, '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(Math.max(1, Math.min(100, quality))), '-compression_level', '4', '-loop', String(loop), '-an', '-f', 'webp', output];
  if (format === 'apng') return [...base, '-plays', String(loop), '-f', 'apng', output];
  if (format === 'mp4') return [...base, '-movflags', '+faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-an', '-f', 'mp4', output];
  throw Object.assign(new Error(`unknown format ${format}`), { code: 'bad_request' });
}
