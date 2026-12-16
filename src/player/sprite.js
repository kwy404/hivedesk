// The video player's pure parts (import free; the window loads it at /api/player/lib/sprite.js): the plan of a
// seek preview sprite sheet (how many thumbnails, how often, the grid), which tile shows a time, the ffmpeg
// arguments that make the sheet, chapters from scene changes or from a transcript, streams listed by ffmpeg,
// WebVTT text from cues, resume positions and the A to B loop.

/**
 * The sprite sheet plan for a video: one thumbnail every `interval` seconds (at most maxTiles), tiles of tileW
 * pixels wide in a grid of cols columns.
 */
export function spritePlan(duration, { maxTiles = 100, tileW = 160, aspect = 16 / 9, cols = 10 } = {}) {
  const d = Math.max(0.1, Number(duration) || 0.1);
  const steps = [0.5, 1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 300];
  const interval = steps.find((s) => d / s <= maxTiles) || Math.ceil(d / maxTiles);
  const count = Math.max(1, Math.min(maxTiles, Math.ceil(d / interval)));
  const c = Math.min(cols, count);
  const rows = Math.ceil(count / c);
  const tileH = Math.max(2, Math.round(tileW / Math.max(0.2, aspect) / 2) * 2);
  return { interval, count, cols: c, rows, tileW, tileH, width: c * tileW, height: rows * tileH, duration: d };
}

/** The tile for time t: its index and its box on the sheet. */
export function tileAt(plan, t) {
  const i = Math.max(0, Math.min(plan.count - 1, Math.floor(Math.max(0, t) / plan.interval)));
  const col = i % plan.cols, row = Math.floor(i / plan.cols);
  return { i, col, row, x: col * plan.tileW, y: row * plan.tileH, w: plan.tileW, h: plan.tileH };
}

/** ffmpeg arguments that write the sheet (a JPEG) for a plan. */
export function spriteArgs(input, plan, output) {
  return ['-hide_banner', '-nostdin', '-y', '-i', input, '-an', '-sn',
    '-vf', `fps=1/${plan.interval},scale=${plan.tileW}:${plan.tileH}:force_original_aspect_ratio=decrease,pad=${plan.tileW}:${plan.tileH}:(ow-iw)/2:(oh-ih)/2:color=black,tile=${plan.cols}x${plan.rows}`,
    '-frames:v', '1', '-q:v', '5', output];
}

// ffmpeg's select filter scores a YUV frame on the luma plane only, so a hard cut between two shots of about the
// same brightness and another hue (red to green: a luma step of about 20 of 255) scored about 0.2 and was missed.
// The frames go to planar RGB first (format=gbrp, as the studio's scene finder does): every color channel counts
// and such a cut scores near 1. Extra cuts are harmless: chaptersFromScenes keeps a minimum gap and a maximum count.
export const SCENE_THRESHOLD = 0.25;

/** ffmpeg arguments that print the scene changes (showinfo lines with pts_time). */
export function sceneArgs(input, threshold = SCENE_THRESHOLD) {
  return ['-hide_banner', '-nostdin', '-i', input, '-an', '-sn', '-vf', `scale=160:-2,format=gbrp,select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'];
}

/** Scene change times from showinfo output. */
export function parseScenes(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/pts_time:\s*([\d.]+)/g)) out.push(Number(m[1]));
  return out.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
}

/**
 * Chapters from scene change times: a chapter starts at 0 and at the scene changes that are at least minGap
 * seconds from the last chapter (and from the end), at most max chapters.
 */
export function chaptersFromScenes(times, duration, { minGap = 0, max = 12 } = {}) {
  const d = Number(duration) || 0;
  const gap = minGap || Math.max(8, d / (max * 1.5));
  const starts = [0];
  for (const t of times) if (t - starts[starts.length - 1] >= gap && d - t >= gap / 2) starts.push(t);
  while (starts.length > max) {
    // drop the start that makes the shortest chapter
    let k = 1, best = Infinity;
    for (let i = 1; i < starts.length; i++) { const len = (starts[i + 1] ?? d) - starts[i - 1]; if (len < best) { best = len; k = i; } }
    starts.splice(k, 1);
  }
  return starts.map((s, i) => ({ s: Math.round(s * 100) / 100, e: Math.round((starts[i + 1] ?? d) * 100) / 100, title: '' }));
}

/**
 * Chapters from transcript cues: a new chapter after a long pause or every `every` seconds at a sentence end,
 * titled with the first words of its first sentence.
 */
export function chaptersFromTranscript(cues, duration, { every = 60, pause = 2.5, words = 6 } = {}) {
  if (!cues?.length) return [];
  const out = [];
  let cur = null;
  cues.forEach((c, i) => {
    const prev = cues[i - 1];
    const brk = !cur || (prev && c.s - prev.e >= pause) || (c.s - cur.s >= every && prev && /[.!?]$/.test(prev.text.trim()));
    if (brk) { cur = { s: i ? c.s : 0, e: c.e, title: c.text.split(/\s+/).slice(0, words).join(' ').replace(/[,;:]$/, '') }; out.push(cur); } else cur.e = c.e;
  });
  for (let i = 0; i < out.length; i++) out[i].e = i < out.length - 1 ? out[i + 1].s : Number(duration) || out[i].e;
  return out;
}

/** The chapter at time t. */
export const chapterAt = (chapters, t) => (chapters || []).find((c) => t >= c.s && t < c.e) || null;

/**
 * Streams from `ffmpeg -i` stderr: audio tracks and subtitles with their language and title.
 * @returns {{ audio: Array<{ index: number, n: number, lang: string, title: string, codec: string }>, subs: Array<{ index: number, n: number, lang: string, title: string, codec: string }> }}
 */
export function parseStreams(text) {
  const audio = [], subs = [];
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((line, k) => {
    const m = /Stream #0:(\d+)(?:\[0x[0-9a-f]+\])?(?:\((\w+)\))?: (Audio|Subtitle): ([^\s,]+)/.exec(line);
    if (!m) return;
    let title = '';
    for (let j = k + 1; j < Math.min(lines.length, k + 6); j++) {
      if (/Stream #/.test(lines[j])) break;
      const tm = /^\s+title\s*:\s*(.+)$/.exec(lines[j]);
      if (tm) { title = tm[1].trim(); break; }
    }
    const item = { index: Number(m[1]), lang: m[2] && m[2] !== 'und' ? m[2] : '', title, codec: m[4] };
    if (m[3] === 'Audio') audio.push({ ...item, n: audio.length }); else subs.push({ ...item, n: subs.length });
  });
  return { audio, subs };
}

const ts = (t) => {
  const v = Math.max(0, Number(t) || 0);
  const h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), s = v % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
};

/** WebVTT text of cues ({ s, e, text }). */
export function toVtt(cues) {
  return `WEBVTT\n\n${(cues || []).map((c, i) => `${i + 1}\n${ts(c.s)} --> ${ts(c.e)}\n${String(c.text).replace(/-->/g, '->')}\n`).join('\n')}`;
}

/** Cues from WebVTT or SubRip text. */
export function parseCues(text) {
  const out = [];
  const sec = (s) => { const p = s.replace(',', '.').split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
  for (const block of String(text || '').replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const m = /([\d:.,]+)\s*-->\s*([\d:.,]+)/.exec(lines[i]);
    if (!m) continue;
    const text2 = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (text2) out.push({ s: sec(m[1]), e: sec(m[2]), text: text2 });
  }
  return out;
}

/** Where to resume: the saved time, unless it is near the start or the end (then from the start). */
export function resumeAt(saved, duration) {
  const t = Number(saved) || 0;
  const d = Number(duration) || 0;
  if (t < 5 || (d && t > d - 8) || (d && t / d > 0.97)) return 0;
  return t;
}

/** A to B loop: where to jump when time t passed B (null when no jump). */
export function loopJump(loop, t) {
  if (!loop || loop.a == null || loop.b == null || loop.b - loop.a < 0.2) return null;
  return t >= loop.b || t < loop.a - 0.5 ? loop.a : null;
}

/** Transcript cues that talk about a query (all words, accents and case ignored), best first. */
export function searchTranscript(cues, query, { context = 1 } = {}) {
  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  const hits = [];
  cues.forEach((c, i) => {
    const win = cues.slice(Math.max(0, i - context), i + context + 1).map((x) => fold(x.text)).join(' ');
    const own = fold(c.text);
    const all = words.every((w) => win.includes(w));
    const score = words.filter((w) => own.includes(w)).length + (all ? words.length : 0);
    if (score > 0 && (all || words.some((w) => own.includes(w)))) hits.push({ ...c, i, score });
  });
  return hits.sort((a, b) => b.score - a.score || a.s - b.s);
}
