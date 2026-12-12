// Helpers of the studio smoke stages (svgstudio, gifstudio, vegas, player), on top of lib/stage.mjs:
//   studioExport(ctx, data, o)        -> { result, buf } a video editor export (studio.export) waited for and downloaded
//   pageFrames(page, url, times, o)   -> per time: the mean color of each probe box and the bright pixel share of each
//                                        band, read from the frames Chrome decodes (null when Chrome cannot play it)
//   checkGifHead / checkWebp / checkApng / checkIco / checkJpeg -> { ok, ...facts, error? } file checks
//   jpegSize(buf)                     -> { width, height } from the JPEG's SOF marker
import { crc32 } from './validate.mjs';

/** Starts a video editor export and waits for it (live frame or poll), then downloads the file. */
export async function studioExport(ctx, data, { ms = 15 * 60 * 1000, label = 'export' } = {}) {
  const cmd = (type, d = {}, t = 120000) => ctx.client.command(type, d, { timeoutMs: t });
  const t0 = Date.now();
  const e = await cmd('studio.export', data, 180000);
  if (e?.needsInstall) throw new Error(`${label}: studio.export says ${e.what} is not installed`);
  if (!e?.jobId) throw new Error(`${label}: studio.export gave no job (${JSON.stringify(e).slice(0, 200)})`);
  const result = await ctx.client.waitFor({
    label, ms, pollMs: 5000,
    test: (type, d) => {
      if (d.jobId !== e.jobId) return null;
      if (type === 'studio.error') throw new Error(`${label} failed: ${d.code} ${d.message}`);
      return type === 'studio.done' ? d.result : null;
    },
    poll: async () => {
      const s = await cmd('studio.status', {});
      if (s.queue?.running?.jobId === e.jobId || s.queue?.waiting) return null;
      const items = (await cmd('studio.exports', {})).items || [];
      return items.find((x) => x.createdAt && Date.parse(x.createdAt) >= t0 - 1000 && (!data.preset || x.preset === data.preset)) || null;
    }
  });
  const { bytes } = await ctx.client.getBytes(`/api/studio/export?id=${encodeURIComponent(result.id)}`);
  return { result, start: e, buf: Buffer.from(bytes), ms: Date.now() - t0 };
}

/**
 * Frames of a video as Chrome plays it: for each time, the mean RGB of each probe box ({ x, y, w, h } in shares
 * of the frame) and, for each band ({ y0, y1 }), the share of pixels brighter than 225 on every channel.
 * Returns { width, height, duration, frames: [{ t, probes: [[r, g, b]], bands: [share] }] } or { error }.
 */
export async function pageFrames(page, url, times, { probes = [], bands = [] } = {}) {
  return page.evaluate(async ({ url, times, probes, bands }) => {
    const net = await import('/js/net.js');
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    v.src = net.withToken(url);
    try {
      await new Promise((ok, no) => {
        const t = setTimeout(() => no(new Error('no frame after 60 s')), 60000);
        v.onloadeddata = () => { clearTimeout(t); ok(); };
        v.onerror = () => { clearTimeout(t); no(new Error(`the browser cannot play it (media error ${v.error?.code})`)); };
      });
    } catch (err) { return { error: String(err.message || err) }; }
    const W = v.videoWidth, H = v.videoHeight;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    const frames = [];
    for (const t of times) {
      await new Promise((ok) => { const k = setTimeout(ok, 10000); v.onseeked = () => { clearTimeout(k); ok(); }; v.currentTime = t; });
      await new Promise((ok) => requestAnimationFrame(() => ok()));
      g.drawImage(v, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data;
      const mean = (b) => {
        const x0 = Math.floor(b.x * W), y0 = Math.floor(b.y * H), x1 = Math.max(x0 + 1, Math.floor((b.x + b.w) * W)), y1 = Math.max(y0 + 1, Math.floor((b.y + b.h) * H));
        let r = 0, gg = 0, bl = 0, n = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; r += px[i]; gg += px[i + 1]; bl += px[i + 2]; n++; }
        return [Math.round(r / n), Math.round(gg / n), Math.round(bl / n)];
      };
      const bright = (b) => {
        let n = 0, hit = 0;
        for (let y = Math.floor(b.y0 * H); y < Math.floor(b.y1 * H); y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; n++; if (px[i] > 225 && px[i + 1] > 225 && px[i + 2] > 225) hit++; }
        return n ? Math.round((hit / n) * 10000) / 10000 : 0;
      };
      frames.push({ t, at: Math.round(v.currentTime * 1000) / 1000, probes: probes.map(mean), bands: bands.map(bright) });
    }
    v.removeAttribute('src'); v.load();
    return { width: W, height: H, duration: v.duration, frames };
  }, { url, times, probes, bands });
}

/** True when a color is a gray (the channels within tol of each other). */
export const isGray = ([r, g, b], tol = 22) => Math.max(r, g, b) - Math.min(r, g, b) <= tol;

/** GIF header facts: version, size, frame count (image descriptors), loop block. */
export function checkGifHead(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 14) return { ok: false, error: 'too small' };
  const sig = buf.toString('latin1', 0, 6);
  if (sig !== 'GIF89a' && sig !== 'GIF87a') return { ok: false, error: `no GIF signature (${JSON.stringify(sig)})` };
  if (buf[buf.length - 1] !== 0x3b) return { ok: false, error: 'no GIF trailer (truncated?)' };
  return { ok: true, version: sig, width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), bytes: buf.length, loop: buf.includes(Buffer.from('NETSCAPE2.0', 'latin1')) };
}

/** Animated WebP: RIFF size, WEBP, a VP8X with the animation flag, an ANIM chunk and ANMF frames. */
export function checkWebp(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 30) return { ok: false, error: 'too small' };
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return { ok: false, error: 'no RIFF/WEBP header' };
  if (buf.readUInt32LE(4) + 8 !== buf.length) return { ok: false, error: `RIFF size ${buf.readUInt32LE(4) + 8} is not the file size ${buf.length}` };
  const chunks = [];
  let p = 12;
  while (p + 8 <= buf.length) {
    const type = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    chunks.push(type);
    p += 8 + size + (size & 1);
  }
  const out = { ok: true, bytes: buf.length, frames: chunks.filter((c) => c === 'ANMF').length, chunks: [...new Set(chunks)] };
  if (chunks[0] === 'VP8X') { out.width = 1 + buf.readUIntLE(24, 3); out.height = 1 + buf.readUIntLE(27, 3); out.animated = !!(buf[20] & 0x02); }
  if (!out.animated || !chunks.includes('ANIM') || out.frames < 2) return { ...out, ok: false, error: 'not an animated WebP (no VP8X animation flag, ANIM or frames)' };
  return out;
}

/** APNG: a PNG whose chunks (CRCs checked) hold acTL before IDAT, fcTL per frame, and IEND. */
export function checkApng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 45) return { ok: false, error: 'too small' };
  if (buf.readUInt32BE(0) !== 0x89504e47) return { ok: false, error: 'no PNG signature' };
  let p = 8;
  const chunks = [];
  let frames = null, plays = null, fctl = 0;
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    if (p + 12 + len > buf.length) return { ok: false, error: `chunk ${type} runs past the end` };
    if (buf.readUInt32BE(p + 8 + len) !== crc32(buf.subarray(p + 4, p + 8 + len))) return { ok: false, error: `CRC mismatch in ${type}` };
    chunks.push(type);
    if (type === 'acTL') { frames = buf.readUInt32BE(p + 8); plays = buf.readUInt32BE(p + 12); }
    if (type === 'fcTL') fctl++;
    p += 12 + len;
    if (type === 'IEND') break;
  }
  const out = { ok: true, bytes: buf.length, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), frames, plays, fctl };
  if (chunks[chunks.length - 1] !== 'IEND') return { ...out, ok: false, error: 'no IEND' };
  if (frames == null || chunks.indexOf('acTL') > chunks.indexOf('IDAT')) return { ...out, ok: false, error: 'no acTL before the first IDAT (not animated)' };
  if (fctl !== frames || frames < 2) return { ...out, ok: false, error: `acTL says ${frames} frames, ${fctl} fcTL chunks` };
  return out;
}

/** ICO: the header, one directory entry per picture, each a PNG of the size the entry gives. */
export function checkIco(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return { ok: false, error: 'too small' };
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return { ok: false, error: 'not an ICO header' };
  const n = buf.readUInt16LE(4);
  const sizes = [];
  for (let i = 0; i < n; i++) {
    const b = 6 + i * 16;
    const w = buf[b] || 256, h = buf[b + 1] || 256;
    const len = buf.readUInt32LE(b + 8), off = buf.readUInt32LE(b + 12);
    if (off + len > buf.length) return { ok: false, error: `entry ${i} runs past the end` };
    const png = buf.subarray(off, off + len);
    if (png.readUInt32BE(0) !== 0x89504e47) return { ok: false, error: `entry ${i} is not a PNG` };
    if (png.readUInt32BE(16) !== w || png.readUInt32BE(20) !== h) return { ok: false, error: `entry ${i} says ${w}x${h}, its PNG is ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` };
    sizes.push(w);
  }
  if (!n) return { ok: false, error: 'no pictures in the ICO' };
  return { ok: true, count: n, sizes, bytes: buf.length };
}

/** Width and height of a baseline or progressive JPEG (its SOF marker). */
export function jpegSize(buf) {
  if (!Buffer.isBuffer(buf) || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let p = 2;
  while (p + 9 < buf.length) {
    if (buf[p] !== 0xff) { p++; continue; }
    const m = buf[p + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7) };
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
    p += 2 + buf.readUInt16BE(p + 2);
  }
  return null;
}
