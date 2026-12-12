// GIF in plain JavaScript, import free (the GIF studio window loads it at /api/gif/lib/codec.js and encodes in the
// browser; the engine uses it in tests and for frame imports): a median cut palette, error diffusion dithering,
// LZW, frame differencing (only the changed rectangle, unchanged pixels transparent) and a decoder that follows
// the disposal methods, interlacing, local palettes and transparency.

/**
 * A palette of at most maxColors colors for RGBA pixels (median cut on a 15 bit histogram).
 * @param {Array<Uint8Array|Uint8ClampedArray>} images RGBA pixel arrays
 * @returns {Uint8Array} r,g,b triplets
 */
export function quantize(images, maxColors = 256, { step = 0 } = {}) {
  const hist = new Uint32Array(32768);
  const sums = new Float64Array(32768 * 3); // the real colors of each bin, so few-color pictures stay exact
  let total = 0;
  for (const px of images) {
    const n = px.length / 4;
    const s = step || Math.max(1, Math.floor((n * images.length) / 400000));
    for (let i = 0; i < n; i += s) {
      const o = i * 4;
      if (px[o + 3] < 128) continue;
      const k = ((px[o] >> 3) << 10) | ((px[o + 1] >> 3) << 5) | (px[o + 2] >> 3);
      hist[k]++;
      sums[k * 3] += px[o]; sums[k * 3 + 1] += px[o + 1]; sums[k * 3 + 2] += px[o + 2];
      total++;
    }
  }
  const colors = [];
  for (let k = 0; k < 32768; k++) if (hist[k]) colors.push(k);
  if (!total) return new Uint8Array([0, 0, 0]);
  const chan = (k, c) => (c === 0 ? (k >> 10) & 31 : c === 1 ? (k >> 5) & 31 : k & 31);
  const boxOf = (list) => {
    const lo = [31, 31, 31], hi = [0, 0, 0];
    let count = 0;
    for (const k of list) { for (let c = 0; c < 3; c++) { const v = chan(k, c); if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } count += hist[k]; }
    return { list, lo, hi, count };
  };
  const boxes = [boxOf(colors)];
  while (boxes.length < maxColors) {
    // split the box with the most pixels times its widest side
    let bi = -1, best = 0;
    boxes.forEach((b, i) => {
      if (b.list.length < 2) return;
      const span = Math.max(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]);
      const score = span * Math.sqrt(b.count);
      if (score > best) { best = score; bi = i; }
    });
    if (bi < 0) break;
    const b = boxes[bi];
    const spans = [0, 1, 2].map((c) => b.hi[c] - b.lo[c]);
    const c = spans.indexOf(Math.max(...spans));
    b.list.sort((x, y) => chan(x, c) - chan(y, c));
    let acc = 0, cut = 1;
    for (let i = 0; i < b.list.length; i++) { acc += hist[b.list[i]]; if (acc >= b.count / 2) { cut = Math.max(1, Math.min(b.list.length - 1, i + 1)); break; } }
    boxes.splice(bi, 1, boxOf(b.list.slice(0, cut)), boxOf(b.list.slice(cut)));
  }
  const pal = new Uint8Array(boxes.length * 3);
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0, n = 0;
    for (const k of b.list) { r += sums[k * 3]; g += sums[k * 3 + 1]; bl += sums[k * 3 + 2]; n += hist[k]; }
    pal[i * 3] = Math.round(r / n); pal[i * 3 + 1] = Math.round(g / n); pal[i * 3 + 2] = Math.round(bl / n);
  });
  return pal;
}

/** Nearest palette index for a color, cached by 15 bit color. */
function nearestFn(pal, skip = -1) {
  const n = pal.length / 3;
  const cache = new Int16Array(32768).fill(-1);
  return (r, g, b) => {
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const hit = cache[k];
    if (hit >= 0) return hit;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) {
      if (i === skip) continue;
      const dr = pal[i * 3] - r, dg = pal[i * 3 + 1] - g, db = pal[i * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bd) { bd = d; best = i; }
    }
    cache[k] = best;
    return best;
  };
}

/**
 * Palette indices for RGBA pixels. Pixels with alpha under 128 get `transparent` (when given).
 * dither: Floyd-Steinberg error diffusion (strength 0..1).
 */
export function mapPixels(px, w, h, pal, { dither = 0, transparent = -1 } = {}) {
  const out = new Uint8Array(w * h);
  const near = nearestFn(pal, transparent);
  if (!dither) {
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      out[i] = transparent >= 0 && px[o + 3] < 128 ? transparent : near(px[o], px[o + 1], px[o + 2]);
    }
    return out;
  }
  const err = new Float32Array((w + 2) * 2 * 3);
  const rowA = (y) => (y % 2) * (w + 2) * 3;
  for (let y = 0; y < h; y++) {
    const cur = rowA(y), nxt = rowA(y + 1);
    err.fill(0, nxt, nxt + (w + 2) * 3);
    for (let x = 0; x < w; x++) {
      const i = y * w + x, o = i * 4;
      if (transparent >= 0 && px[o + 3] < 128) { out[i] = transparent; continue; }
      const e = cur + (x + 1) * 3;
      const r = Math.max(0, Math.min(255, px[o] + err[e] * dither));
      const g = Math.max(0, Math.min(255, px[o + 1] + err[e + 1] * dither));
      const b = Math.max(0, Math.min(255, px[o + 2] + err[e + 2] * dither));
      const k = near(r, g, b);
      out[i] = k;
      const er = r - pal[k * 3], eg = g - pal[k * 3 + 1], eb = b - pal[k * 3 + 2];
      const spread = (base, f) => { err[base] += er * f; err[base + 1] += eg * f; err[base + 2] += eb * f; };
      spread(e + 3, 7 / 16);
      spread(nxt + x * 3, 3 / 16);
      spread(nxt + (x + 1) * 3, 5 / 16);
      spread(nxt + (x + 2) * 3, 1 / 16);
    }
  }
  return out;
}

/** GIF LZW of palette indices. */
export function lzwEncode(indices, minCode) {
  const out = [];
  let cur = 0, bits = 0;
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1;
  const emit = (code) => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  let dict = new Map();
  emit(clear);
  if (!indices.length) { emit(eoi); if (bits) out.push(cur & 255); return Uint8Array.from(out); }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << size) && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map(); size = minCode + 1; next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits) out.push(cur & 255);
  return Uint8Array.from(out);
}

/** Palette indices from GIF LZW data. */
export function lzwDecode(data, minCode, count) {
  const out = new Uint8Array(count);
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1;
  const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), lenOf = new Uint16Array(4096);
  for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; lenOf[i] = 1; }
  let pos = 0, cur = 0, bits = 0, prev = -1, p = 0;
  const first = (code) => { while (prefix[code] >= 0) code = prefix[code]; return suffix[code]; };
  const write = (code) => {
    const L = lenOf[code];
    let at = p + L - 1;
    if (at >= count) { // a broken file: write what fits
      let c = code; const tmp = [];
      while (c >= 0) { tmp.push(suffix[c]); c = prefix[c]; }
      for (let i = tmp.length - 1; i >= 0 && p < count; i--) out[p++] = tmp[i];
      return;
    }
    let c = code;
    while (c >= 0) { out[at--] = suffix[c]; c = prefix[c]; }
    p += L;
  };
  while (p < count) {
    while (bits < size && pos < data.length) { cur |= data[pos++] << bits; bits += 8; }
    if (bits < size) break;
    const code = cur & ((1 << size) - 1);
    cur >>>= size; bits -= size;
    if (code === clear) { size = minCode + 1; next = eoi + 1; prev = -1; continue; }
    if (code === eoi) break;
    if (prev < 0) { write(code); prev = code; continue; }
    if (code < next) {
      write(code);
      if (next < 4096) { prefix[next] = prev; suffix[next] = first(code); lenOf[next] = lenOf[prev] + 1; next++; }
    } else {
      if (next < 4096) { prefix[next] = prev; suffix[next] = first(prev); lenOf[next] = lenOf[prev] + 1; next++; }
      write(next - 1);
    }
    if (next >= (1 << size) && size < 12) size++;
    prev = code;
  }
  return out;
}

function bytesWriter() {
  let buf = new Uint8Array(1 << 16), n = 0;
  const grow = (k) => { if (n + k > buf.length) { const b = new Uint8Array(Math.max(buf.length * 2, n + k)); b.set(buf.subarray(0, n)); buf = b; } };
  return {
    byte(v) { grow(1); buf[n++] = v & 255; },
    u16(v) { grow(2); buf[n++] = v & 255; buf[n++] = (v >> 8) & 255; },
    bytes(a) { grow(a.length); buf.set(a, n); n += a.length; },
    str(s) { for (const ch of s) this.byte(ch.charCodeAt(0)); },
    done: () => buf.slice(0, n)
  };
}

const bitsFor = (n) => { let b = 1; while ((1 << b) < n) b++; return b; };

/**
 * Encodes an animated GIF.
 * @param {{ width: number, height: number, frames: Array<{ rgba: Uint8Array|Uint8ClampedArray, delay: number }>,
 *   loop?: number, colors?: number, dither?: number, palette?: 'global'|'local', optimize?: boolean }} o
 *   delay in milliseconds (GIF keeps hundredths), loop 0 forever, -1 play once
 * @returns {Uint8Array}
 */
export function encodeGif(o) {
  const { width: w, height: h, frames } = o;
  const colors = Math.max(2, Math.min(256, o.colors || 256));
  const optimize = o.optimize !== false;
  const hasAlpha = frames.some((f) => { for (let i = 3; i < f.rgba.length; i += 4 * 7) if (f.rgba[i] < 128) return true; return false; });
  const reserve = optimize || hasAlpha ? 1 : 0;
  const global = o.palette !== 'local';
  const mkPal = (imgs) => {
    const p = quantize(imgs, colors - reserve);
    const n = p.length / 3 + reserve;
    const size = 1 << bitsFor(Math.max(2, n));
    const full = new Uint8Array(size * 3);
    full.set(p);
    return { pal: full, used: p.length / 3, transparent: reserve ? p.length / 3 : -1, bits: bitsFor(Math.max(2, n)) };
  };
  const G = global ? mkPal(frames.map((f) => f.rgba)) : null;
  const wr = bytesWriter();
  wr.str('GIF89a'); wr.u16(w); wr.u16(h);
  if (G) { wr.byte(0x80 | ((G.bits - 1) << 4) | (G.bits - 1)); wr.byte(0); wr.byte(0); wr.bytes(G.pal); } else { wr.byte(0); wr.byte(0); wr.byte(0); }
  const loop = o.loop ?? 0;
  if (frames.length > 1 && loop >= 0) { wr.byte(0x21); wr.byte(0xff); wr.byte(11); wr.str('NETSCAPE2.0'); wr.byte(3); wr.byte(1); wr.u16(loop); wr.byte(0); }
  let prevIdx = null, prevPal = null;
  frames.forEach((f, fi) => {
    const P = G || mkPal([f.rgba]);
    const idx = mapPixels(f.rgba, w, h, P.pal.subarray(0, P.used * 3), { dither: o.dither ?? 0, transparent: P.transparent });
    // frame differencing: the changed rectangle only, unchanged pixels transparent (same palette only)
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
    let useTrans = hasAlpha;
    if (optimize && fi > 0 && prevIdx && prevPal === P && P.transparent >= 0 && !hasAlpha) {
      x0 = w; y0 = h; x1 = -1; y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (idx[i] !== prevIdx[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; }
      useTrans = true;
    }
    const fw = x1 - x0 + 1, fh = y1 - y0 + 1;
    const sub = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const i = (y + y0) * w + (x + x0);
      sub[y * fw + x] = useTrans && !hasAlpha && fi > 0 && prevIdx && idx[i] === prevIdx[i] ? P.transparent : idx[i];
    }
    prevIdx = idx; // what shows now (unchanged pixels were equal already)
    prevPal = P;
    const delay = Math.max(2, Math.round((f.delay || 100) / 10));
    const dispose = hasAlpha ? 2 : 1;
    wr.byte(0x21); wr.byte(0xf9); wr.byte(4);
    wr.byte((dispose << 2) | (useTrans && P.transparent >= 0 ? 1 : 0)); wr.u16(delay); wr.byte(Math.max(0, P.transparent)); wr.byte(0);
    wr.byte(0x2c); wr.u16(x0); wr.u16(y0); wr.u16(fw); wr.u16(fh);
    if (G) wr.byte(0); else { wr.byte(0x80 | (P.bits - 1)); wr.bytes(P.pal); }
    const minCode = Math.max(2, P.bits);
    wr.byte(minCode);
    const data = lzwEncode(sub, minCode);
    for (let i = 0; i < data.length; i += 255) { const chunk = data.subarray(i, i + 255); wr.byte(chunk.length); wr.bytes(chunk); }
    wr.byte(0);
  });
  wr.byte(0x3b);
  return wr.done();
}

/**
 * Decodes a GIF into full RGBA frames (each one what the screen shows), with delays in milliseconds.
 * @returns {{ width: number, height: number, loop: number|null, frames: Array<{ rgba: Uint8ClampedArray, delay: number }> }}
 */
export function decodeGif(bytes, { maxFrames = 1000 } = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const sig = String.fromCharCode(...b.subarray(0, 6));
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw Object.assign(new Error('not a GIF file'), { code: 'bad_request' });
  let p = 6;
  const u16 = () => { const v = b[p] | (b[p + 1] << 8); p += 2; return v; };
  const w = u16(), h = u16();
  if (!w || !h || w * h > 40e6) throw Object.assign(new Error('this GIF is too large'), { code: 'bad_request' });
  const flags = b[p++]; p++; p++;
  let gpal = null;
  if (flags & 0x80) { const n = 3 * (1 << ((flags & 7) + 1)); gpal = b.subarray(p, p + n); p += n; }
  const canvas = new Uint8ClampedArray(w * h * 4);
  const frames = [];
  let gce = { dispose: 0, delay: 100, trans: -1 };
  let loop = null;
  const blocks = () => { const parts = []; let len = 0; while (p < b.length) { const n = b[p++]; if (!n) break; parts.push(b.subarray(p, p + n)); len += n; p += n; } const out = new Uint8Array(len); let o = 0; for (const x of parts) { out.set(x, o); o += x.length; } return out; };
  while (p < b.length && frames.length < maxFrames) {
    const t = b[p++];
    if (t === 0x3b) break;
    if (t === 0x21) {
      const label = b[p++];
      if (label === 0xf9) {
        const data = blocks();
        gce = { dispose: (data[0] >> 2) & 7, delay: (data[1] | (data[2] << 8)) * 10, trans: data[0] & 1 ? data[3] : -1 };
      } else if (label === 0xff) {
        const data = blocks();
        const id = String.fromCharCode(...data.subarray(0, 11));
        if (/^NETSCAPE2\.0|ANIMEXTS1\.0/.test(id)) {
          // the sub-block after the id: 1, loop count
          const rest = data.subarray(11);
          if (rest[0] === 1) loop = rest[1] | (rest[2] << 8);
        }
      } else blocks();
      continue;
    }
    if (t !== 0x2c) break;
    const fx = u16(), fy = u16(), fw = u16(), fh = u16();
    const ff = b[p++];
    let pal = gpal;
    if (ff & 0x80) { const n = 3 * (1 << ((ff & 7) + 1)); pal = b.subarray(p, p + n); p += n; }
    const interlaced = !!(ff & 0x40);
    const minCode = b[p++];
    const data = blocks();
    const idx = lzwDecode(data, minCode, fw * fh);
    const before = gce.dispose === 3 ? canvas.slice() : null;
    const rowOf = (() => {
      if (!interlaced) return (r) => r;
      const order = [];
      for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = start; r < fh; r += step) order.push(r);
      return (r) => order[r];
    })();
    for (let r = 0; r < fh; r++) {
      const y = fy + rowOf(r);
      if (y >= h) continue;
      for (let x = 0; x < fw; x++) {
        const k = idx[r * fw + x];
        if (k === gce.trans || !pal || k * 3 + 2 >= pal.length) continue;
        const X = fx + x;
        if (X >= w) continue;
        const o = (y * w + X) * 4;
        canvas[o] = pal[k * 3]; canvas[o + 1] = pal[k * 3 + 1]; canvas[o + 2] = pal[k * 3 + 2]; canvas[o + 3] = 255;
      }
    }
    frames.push({ rgba: canvas.slice(), delay: gce.delay || 100 });
    if (gce.dispose === 2) {
      for (let y = fy; y < Math.min(h, fy + fh); y++) canvas.fill(0, (y * w + fx) * 4, (y * w + Math.min(w, fx + fw)) * 4);
    } else if (gce.dispose === 3 && before) canvas.set(before);
    gce = { dispose: 0, delay: 100, trans: -1 };
  }
  return { width: w, height: h, loop, frames };
}
