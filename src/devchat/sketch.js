// Screenshot or sketch to layout: reads a picture of a page the person likes (a PNG; the window turns any picture
// into one) and finds its structure only: horizontal bands (a top bar, a large opening area, rows of cards, a
// footer), their relative heights, light or dark, and how many columns each has. Then builds an editable page with
// that structure and the person's own name, words and color. Nothing of the original is copied: no text is read,
// no logo, no picture, no brand.
import zlib from 'node:zlib';
import { escapeText } from './html.js';

/** Decodes an 8 bit, non interlaced PNG (gray, RGB, palette, gray alpha, RGBA) to RGBA. */
export function decodePng(buf) {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) !== 0x89504e47) throw Object.assign(new Error('not a PNG picture'), { code: 'bad_image' });
  let i = 8;
  let w = 0; let h = 0; let depth = 0; let type = 0; let interlace = 0;
  let palette = null; let trns = null;
  const idat = [];
  while (i < b.length) {
    const len = b.readUInt32BE(i);
    const name = b.toString('ascii', i + 4, i + 8);
    const data = b.subarray(i + 8, i + 8 + len);
    if (name === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    i += 12 + len;
  }
  if (depth !== 8 || interlace) throw Object.assign(new Error('this PNG kind is not supported (8 bit, not interlaced)'), { code: 'bad_image' });
  if (w * h > 40_000_000) throw Object.assign(new Error('the picture is too large'), { code: 'too_large' });
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!ch) throw Object.assign(new Error('unknown PNG color type'), { code: 'bad_image' });
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? line[x - ch] : 0;
      const up = prev[x];
      const c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c; const pa = Math.abs(p - a); const pb = Math.abs(p - up); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      line[x] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const s = x * ch;
      if (type === 0) { out[o] = out[o + 1] = out[o + 2] = line[s]; out[o + 3] = 255; }
      else if (type === 2) { out[o] = line[s]; out[o + 1] = line[s + 1]; out[o + 2] = line[s + 2]; out[o + 3] = 255; }
      else if (type === 3) { const k = line[s] * 3; out[o] = palette[k]; out[o + 1] = palette[k + 1]; out[o + 2] = palette[k + 2]; out[o + 3] = trns && line[s] < trns.length ? trns[line[s]] : 255; }
      else if (type === 4) { out[o] = out[o + 1] = out[o + 2] = line[s]; out[o + 3] = line[s + 1]; }
      else { out[o] = line[s]; out[o + 1] = line[s + 1]; out[o + 2] = line[s + 2]; out[o + 3] = line[s + 3]; }
    }
    prev = line;
  }
  return { width: w, height: h, data: out };
}

const lumAt = (img, x, y) => { const o = (y * img.width + x) * 4; const a = img.data[o + 3] / 255; return (0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2]) * a + 255 * (1 - a); };

/**
 * The bands of a page picture, top to bottom: colored bands that cross the whole width (a top bar, an opening
 * area), and blocks of content on the page background (rows of cards, text), with their columns.
 * @returns {Array<{ top: number, height: number, dark: boolean, ink: number, columns: number, role: string }>} top and height as fractions
 */
export function findBands(img) {
  const { width: w, height: h } = img;
  const sx = Math.max(1, Math.floor(w / 240));
  const xs = [];
  for (let x = 0; x < w; x += sx) xs.push(x);
  // the page background: the most common brightness of the picture
  const hist = new Map();
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 200))) for (const x of xs) { const k = Math.round(lumAt(img, x, y) / 16); hist.set(k, (hist.get(k) || 0) + 1); }
  const pageBg = [...hist].sort((p, q) => q[1] - p[1])[0][0] * 16;
  const gapCols = Math.max(2, Math.round(xs.length * 0.04));
  const edge = Math.max(1, Math.round(xs.length * 0.03));
  const rows = [];
  for (let y = 0; y < h; y++) {
    const ink = xs.map((x) => { const v = lumAt(img, x, y); return Math.abs(v - pageBg) > 40 ? v : null; });
    const n = ink.filter((v) => v !== null).length;
    const f = n / xs.length;
    const edges = ink.slice(0, edge).every((v) => v !== null) && ink.slice(-edge).every((v) => v !== null);
    let runs = 0; let gap = 99;
    for (const v of ink) { if (v !== null) { if (gap >= gapCols) runs++; gap = 0; } else gap++; }
    const band = edges && f > 0.5;
    rows.push({ f, runs, band, color: band ? ink.reduce((s, v) => s + (v ?? 0), 0) / n : 0 });
  }
  const minGap = Math.max(2, Math.round(h * 0.03));
  const blocks = [];
  let cur = null;
  let blank = 0;
  const close = () => { if (cur) { cur.end = cur.last + 1; blocks.push(cur); cur = null; } };
  for (let y = 0; y < h; y++) {
    const r = rows[y];
    if (r.f < 0.01) { blank++; if (cur && !cur.band && blank >= minGap) close(); if (cur?.band) close(); continue; }
    blank = 0;
    if (r.band) {
      if (cur && (!cur.band || Math.abs(cur.color - r.color) > 24)) close();
      if (!cur) cur = { band: true, start: y, color: r.color, colors: 0, n: 0, inkSum: 0, runs: [] };
    } else {
      if (cur?.band) close();
      if (!cur) cur = { band: false, start: y, color: pageBg, n: 0, inkSum: 0, runs: [] };
    }
    cur.last = y;
    cur.n++;
    cur.inkSum += r.f;
    if (!r.band) cur.runs.push(r.runs);
  }
  close();
  const out = blocks.filter((b) => b.end - b.start >= Math.max(2, h * 0.01)).map((b) => {
    const count = new Map();
    for (const r of b.runs) count.set(r, (count.get(r) || 0) + 1);
    const columns = b.band ? 1 : Math.max(1, Math.min(4, Math.max(...[...count.keys()].filter((k) => (count.get(k) || 0) >= b.runs.length * 0.3), 1)));
    return { top: b.start / h, height: (b.end - b.start) / h, dark: b.band && b.color < 128, band: b.band, ink: Math.round((b.inkSum / b.n) * 1000) / 1000, columns };
  });
  return out.map((b, i) => ({ ...b, role: roleOf(b, i, out.length) }));
}

function roleOf(b, i, n) {
  if (i === 0 && b.height < 0.14 && b.band) return 'nav';
  if (i === n - 1 && b.height < 0.16 && n > 2) return 'footer';
  if (i <= 1 && b.height >= 0.18) return 'hero';
  if (b.columns >= 2) return 'cards';
  return 'text';
}

/**
 * The editable page from the bands and the person's brand.
 * @param {ReturnType<typeof findBands>} bands
 * @param {{ name: string, tagline?: string, color?: string, sections?: string[], lang?: string }} brand
 * @param {Record<string, string>} words visible placeholder words in the person's language
 */
export function layoutHtml(bands, brand, words) {
  const e = (s) => escapeText(String(s ?? '')).replace(/"/g, '&quot;');
  const accent = /^#[0-9a-f]{6}$/i.test(brand.color || '') ? brand.color : '#2563EB';
  const H = 900;
  let k = 0;
  const parts = bands.map((b, i) => {
    const min = Math.max(48, Math.round(b.height * H));
    const cls = `s s-${b.role}${b.dark ? ' dark' : ''}`;
    const title = brand.sections?.[k++] || words[b.role] || words.text;
    if (b.role === 'nav') return `<header class="${cls}" style="min-height:${min}px"><strong>${e(brand.name)}</strong><nav>${[1, 2, 3].map((n) => `<a href="#s${n}">${e(words.link)} ${n}</a>`).join('')}</nav></header>`;
    if (b.role === 'footer') return `<footer class="${cls}" style="min-height:${min}px"><p>${e(brand.name)}</p></footer>`;
    if (b.role === 'hero') return `<section id="s${i}" class="${cls}" style="min-height:${min}px"><h1>${e(brand.name)}</h1><p>${e(brand.tagline || words.tagline)}</p><a class="btn" href="#s${i + 1}">${e(words.cta)}</a></section>`;
    if (b.role === 'cards') return `<section id="s${i}" class="${cls}" style="min-height:${min}px"><h2>${e(title)}</h2><div class="cards c${b.columns}">${Array.from({ length: b.columns }, (_, n) => `<article class="card"><h3>${e(words.card)} ${n + 1}</h3><p>${e(words.cardText)}</p></article>`).join('')}</div></section>`;
    return `<section id="s${i}" class="${cls}" style="min-height:${min}px"><h2>${e(title)}</h2><p>${e(words.textBody)}</p></section>`;
  });
  return `<!doctype html>
<html lang="${e(brand.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(brand.name)}</title>
<style>
  :root { --brand: ${accent}; --ink: #111827; --muted: #4B5563; --line: #E5E7EB; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: var(--ink); }
  .s { padding: 32px 24px; display: flex; flex-direction: column; justify-content: center; gap: 12px; }
  .s.dark { background: var(--brand); color: #fff; }
  .s-nav { flex-direction: row; align-items: center; justify-content: space-between; padding: 12px 24px; border-bottom: 1px solid var(--line); }
  .s-nav nav { display: flex; gap: 16px; }
  .s-nav a { color: inherit; text-decoration: none; }
  .s-hero { text-align: center; align-items: center; }
  .s-hero h1 { font-size: clamp(28px, 5vw, 48px); margin: 0; }
  .btn { display: inline-block; padding: 10px 18px; border-radius: 6px; background: var(--brand); color: #fff; text-decoration: none; font-weight: 600; }
  .s.dark .btn { background: #fff; color: var(--ink); }
  .cards { display: grid; gap: 16px; }
  .c2 { grid-template-columns: repeat(2, 1fr); } .c3 { grid-template-columns: repeat(3, 1fr); } .c4 { grid-template-columns: repeat(4, 1fr); }
  .card { border: 1px solid var(--line); border-radius: 8px; padding: 16px; background: #fff; color: var(--ink); }
  .s-footer { color: var(--muted); border-top: 1px solid var(--line); text-align: center; }
  @media (max-width: 640px) { .c2, .c3, .c4 { grid-template-columns: 1fr; } .s-nav nav { display: none; } }
</style>
</head>
<body>
${parts.join('\n')}
</body>
</html>
`;
}

const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };

/** Encodes RGBA pixels as a PNG (tests and the smoke stage draw their sketches with it). */
export function encodePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) data.copy ? Buffer.from(data.buffer, data.byteOffset, data.length).copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4) : null;
  const chunk = (type, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A wireframe of a page for tests: a dark top bar, a dark opening area, a row of n cards, a footer line.
 * @returns {Buffer} PNG
 */
export function wireframePng({ width = 400, height = 600, cards = 3 } = {}) {
  const data = Buffer.alloc(width * height * 4, 255);
  const rect = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * width + x) * 4; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255; } };
  const H = (f) => Math.round(f * height);
  rect(0, 0, width, H(0.08), 30);
  rect(0, H(0.08), width, H(0.4), 60);
  rect(Math.round(width * 0.3), H(0.2), Math.round(width * 0.7), H(0.24), 230);
  const gap = Math.round(width * 0.06);
  const cw = Math.floor((width - gap * (cards + 1)) / cards);
  for (let i = 0; i < cards; i++) rect(gap + i * (cw + gap), H(0.5), gap + i * (cw + gap) + cw, H(0.72), 150);
  rect(Math.round(width * 0.1), H(0.92), Math.round(width * 0.9), H(0.94), 120);
  return encodePng({ width, height, data });
}
