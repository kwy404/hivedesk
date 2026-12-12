// Video scopes computed from the preview's pixels (pure, import free; the window loads it at
// /api/studio/lib/scopes.js and draws the results on small canvases): the RGB and luma histogram, the luma
// waveform (brightness by column), the RGB parade and the vectorscope (color by hue and saturation). Inputs are
// RGBA bytes like ImageData.data; a step samples every n-th pixel so a big frame stays fast.

/** Rec. 709 luma (0..255) of an RGB pixel. */
export const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Histograms of red, green, blue and luma: 256 bins each, counts of the sampled pixels.
 * @param {Uint8ClampedArray|Uint8Array|number[]} data RGBA bytes
 */
export function histogram(data, { step = 1 } = {}) {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), y = new Uint32Array(256);
  const k = Math.max(1, step | 0) * 4;
  let n = 0;
  for (let i = 0; i + 3 < data.length; i += k) {
    const R = data[i], G = data[i + 1], B = data[i + 2];
    r[R]++; g[G]++; b[B]++; y[Math.min(255, Math.round(luma(R, G, B)))]++;
    n++;
  }
  return { r, g, b, y, n };
}

/**
 * The waveform: for each of `columns` columns of the picture, how many pixels have each brightness level
 * (`levels` levels, 0 at the bottom). Returns a columns x levels count grid (row major by column).
 * channel: 'y' luma, or 'r' | 'g' | 'b' for one part of the RGB parade.
 */
export function waveform(data, width, height, { columns = 128, levels = 64, step = 1, channel = 'y' } = {}) {
  const grid = new Uint32Array(columns * levels);
  const k = Math.max(1, step | 0);
  for (let yy = 0; yy < height; yy += k) {
    for (let x = 0; x < width; x += k) {
      const i = (yy * width + x) * 4;
      const R = data[i], G = data[i + 1], B = data[i + 2];
      const v = channel === 'r' ? R : channel === 'g' ? G : channel === 'b' ? B : luma(R, G, B);
      const col = Math.min(columns - 1, Math.floor((x / width) * columns));
      const lev = Math.min(levels - 1, Math.floor((v / 256) * levels));
      grid[col * levels + lev]++;
    }
  }
  return { grid, columns, levels };
}

/** BT.709 chroma of an RGB pixel, each from -0.5 to 0.5. */
export function chroma(r, g, b) {
  const R = r / 255, G = g / 255, B = b / 255;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  return { cb: (B - Y) / 1.8556, cr: (R - Y) / 1.5748 };
}

/**
 * The vectorscope: a size x size grid counting pixels by their chroma (Cb to the right, Cr up), the center is
 * gray. Skin tones fall along the line at about 123 degrees.
 */
export function vectorscope(data, { size = 128, step = 1 } = {}) {
  const grid = new Uint32Array(size * size);
  const k = Math.max(1, step | 0) * 4;
  const half = size / 2;
  for (let i = 0; i + 3 < data.length; i += k) {
    const { cb, cr } = chroma(data[i], data[i + 1], data[i + 2]);
    const x = Math.max(0, Math.min(size - 1, Math.floor(half + cb * size * 0.95)));
    const y = Math.max(0, Math.min(size - 1, Math.floor(half - cr * size * 0.95)));
    grid[y * size + x]++;
  }
  return { grid, size };
}

/** The angle (degrees, counterclockwise from Cb) where a color sits on the vectorscope (for the target boxes). */
export function vectorAngle(r, g, b) {
  const { cb, cr } = chroma(r, g, b);
  return ((Math.atan2(cr, cb) * 180) / Math.PI + 360) % 360;
}

/** The targets of the six primaries and the skin tone line, as points on a size x size vectorscope. */
export function vectorTargets(size = 128) {
  const half = size / 2;
  const at = (r, g, b) => { const { cb, cr } = chroma(r, g, b); return { x: half + cb * size * 0.95, y: half - cr * size * 0.95 }; };
  return { R: at(191, 0, 0), G: at(0, 191, 0), B: at(0, 0, 191), Cy: at(0, 191, 191), Mg: at(191, 0, 191), Yl: at(191, 191, 0), skin: (123 * Math.PI) / 180 };
}

/** Exposure warnings from a histogram: share of crushed blacks and clipped whites. */
export function exposure(h) {
  const n = h.n || 1;
  let lo = 0, hi = 0;
  for (let i = 0; i <= 4; i++) lo += h.y[i];
  for (let i = 251; i <= 255; i++) hi += h.y[i];
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * h.y[i];
  return { crushed: lo / n, clipped: hi / n, mean: sum / n };
}
