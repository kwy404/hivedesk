// What a media file holds, read from `ffmpeg -hide_banner -i <file>` (the small static build has no ffprobe):
// duration, video size, frame rate, rotation, and whether there is sound. Also the silencedetect report and
// a small raw-audio peaks list for the timeline waveform. Pure parsers, unit tested.

const time = (s) => {
  const m = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(String(s || '').trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/**
 * @param {string} text ffmpeg's stderr for `-i file`
 * @returns {{ duration: number | null, hasVideo: boolean, hasAudio: boolean, width?: number, height?: number, fps?: number,
 *   rotation?: number, vcodec?: string, acodec?: string, sampleRate?: number, still: boolean }}
 */
export function parseProbe(text) {
  const t = String(text || '');
  const d = /Duration:\s*([\d:.]+|N\/A)/.exec(t);
  const out = { duration: d ? time(d[1]) : null, hasVideo: false, hasAudio: false, still: false };
  for (const line of t.split(/\r?\n/)) {
    const v = /Stream #\d+:\d+.*?: Video: ([^\s,]+)/.exec(line);
    if (v && !out.hasVideo && !/attached pic/.test(line)) {
      out.hasVideo = true;
      out.vcodec = v[1];
      const sz = /,\s*(\d{2,5})x(\d{2,5})[\s,[]/.exec(line);
      if (sz) { out.width = Number(sz[1]); out.height = Number(sz[2]); }
      const f = /,\s*([\d.]+)\s*fps/.exec(line) || /,\s*([\d.]+)\s*tbr/.exec(line);
      if (f) out.fps = Number(f[1]);
      if (/^(png|mjpeg|webp|bmp|gif|tiff)$/.test(out.vcodec) && (!out.duration || out.duration <= 0.05 || /image2|png_pipe|jpeg_pipe|webp_pipe/.test(t))) out.still = true;
    }
    const a = /Stream #\d+:\d+.*?: Audio: ([^\s,]+)(?:[^,]*),\s*(\d+) Hz/.exec(line);
    if (a && !out.hasAudio) { out.hasAudio = true; out.acodec = a[1]; out.sampleRate = Number(a[2]); }
    const r = /rotation of (-?[\d.]+) degrees/.exec(line) || /^\s*rotate\s*:\s*(-?\d+)/.exec(line);
    if (r) out.rotation = Number(r[1]);
  }
  // ffmpeg turns rotated phone videos upright on decode: report the size as shown
  if (out.rotation && Math.abs(Math.round(out.rotation / 90)) % 2 === 1 && out.width) [out.width, out.height] = [out.height, out.width];
  return out;
}

/**
 * Silences from silencedetect's log lines.
 * @returns {Array<{ s: number, e: number }>} in the analysed file's time; an open silence at the end closes at `duration`
 */
export function parseSilences(text, duration = null) {
  const out = [];
  let open = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) { open = Math.max(0, Number(s[1])); continue; }
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e && open !== null) { out.push({ s: open, e: Number(e[1]) }); open = null; }
  }
  if (open !== null && duration) out.push({ s: open, e: duration });
  return out;
}

/**
 * The parts to keep when the silences are taken out: each silence shrinks by `pad` on both sides (a little
 * breath stays), silences shorter than minGap are kept.
 * @returns {Array<{ s: number, e: number }>}
 */
export function keepFromSilences(silences, { from = 0, to, pad = 0.12, minGap = 0.4 } = {}) {
  const cuts = silences
    .map((x) => ({ s: Math.max(from, x.s + (x.s <= from + 0.01 ? 0 : pad)), e: Math.min(to, x.e - (x.e >= to - 0.01 ? 0 : pad)) }))
    .filter((x) => x.e - x.s >= Math.max(0.05, minGap - 2 * pad))
    .sort((a, b) => a.s - b.s);
  const keep = [];
  let at = from;
  for (const c of cuts) {
    if (c.s > at + 0.02) keep.push({ s: at, e: c.s });
    at = Math.max(at, c.e);
  }
  if (to > at + 0.02) keep.push({ s: at, e: to });
  return keep.map((k) => ({ s: Math.round(k.s * 1000) / 1000, e: Math.round(k.e * 1000) / 1000 }));
}

/** Peaks (0..1) per bucket from 16 bit mono PCM. */
export function peaksOf(pcm, buckets) {
  const n = Math.floor(pcm.length / 2);
  if (!n || !buckets) return [];
  const per = Math.max(1, Math.floor(n / buckets));
  const out = [];
  for (let b = 0; b < buckets && b * per < n; b++) {
    let m = 0;
    for (let i = b * per; i < Math.min(n, (b + 1) * per); i++) { const v = Math.abs(pcm.readInt16LE(i * 2)); if (v > m) m = v; }
    out.push(Math.round((m / 32768) * 100) / 100);
  }
  return out;
}
