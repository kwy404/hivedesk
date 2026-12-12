// Finds a small picture (the spot the person clicked while teaching) on a new screenshot, so a learned workflow
// still clicks the right thing when a window moved or the layout changed. Gray scale, normalized cross
// correlation, a coarse pass on a small copy of the screen and a fine pass around the best candidates. Pure JS.

/** Gray copy of a decoded image ({ width, height, channels, data }) reduced by an integer factor (box filter). */
export function grayDown(img, f = 1) {
  const w = Math.max(1, Math.floor(img.width / f)), h = Math.max(1, Math.floor(img.height / f));
  const out = new Float32Array(w * h);
  const c = img.channels;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let yy = 0; yy < f; yy++) {
        const row = (y * f + yy) * img.width;
        for (let xx = 0; xx < f; xx++) {
          const i = (row + x * f + xx) * c;
          s += c >= 3 ? img.data[i] * 0.299 + img.data[i + 1] * 0.587 + img.data[i + 2] * 0.114 : img.data[i];
        }
      }
      out[y * w + x] = s / (f * f);
    }
  }
  return { w, h, px: out };
}

function stats(t) {
  let m = 0;
  for (let i = 0; i < t.px.length; i++) m += t.px[i];
  m /= t.px.length;
  let v = 0;
  for (let i = 0; i < t.px.length; i++) v += (t.px[i] - m) ** 2;
  return { m, sd: Math.sqrt(v) };
}

/** NCC of template t at (x, y) of screen s (both from grayDown). */
function nccAt(s, t, ts, x, y) {
  let sm = 0;
  for (let j = 0; j < t.h; j++) { const r = (y + j) * s.w + x; for (let i = 0; i < t.w; i++) sm += s.px[r + i]; }
  sm /= t.w * t.h;
  let num = 0, sv = 0;
  for (let j = 0; j < t.h; j++) {
    const r = (y + j) * s.w + x;
    for (let i = 0; i < t.w; i++) {
      const a = s.px[r + i] - sm;
      num += a * (t.px[j * t.w + i] - ts.m);
      sv += a * a;
    }
  }
  const den = Math.sqrt(sv) * ts.sd;
  return den > 1e-6 ? num / den : 0;
}

/**
 * Where the template is on the screen: { x, y, w, h, score } in screen pixels (score -1..1), or null when the
 * template has no detail (a flat color cannot be found reliably).
 * @param {{ width, height, channels, data }} screen decoded screenshot
 * @param {{ width, height, channels, data }} tpl decoded template
 */
/** Whether a picture has enough detail to be found again (a plain color area has not). */
export function hasDetail(tpl) {
  const f = Math.max(1, Math.min(8, Math.floor(Math.min(tpl.width, tpl.height) / 10)));
  const Tt = grayDown(tpl, f);
  return stats(Tt).sd / Math.sqrt(Tt.px.length) >= 2;
}

export function findTemplate(screen, tpl, { coarse = 0, keep = 6 } = {}) {
  const f = coarse || Math.max(1, Math.min(8, Math.floor(Math.min(tpl.width, tpl.height) / 10)));
  const S = grayDown(screen, f), Tt = grayDown(tpl, f);
  const ts = stats(Tt);
  if (ts.sd / Math.sqrt(Tt.px.length) < 2) return null;
  const best = [];
  for (let y = 0; y + Tt.h <= S.h; y++) {
    for (let x = 0; x + Tt.w <= S.w; x++) {
      const v = nccAt(S, Tt, ts, x, y);
      if (best.length < keep || v > best[best.length - 1].v) {
        best.push({ x, y, v });
        best.sort((a, b) => b.v - a.v);
        if (best.length > keep) best.pop();
      }
    }
  }
  if (f === 1) { const b = best[0]; return b ? { x: b.x, y: b.y, w: tpl.width, h: tpl.height, score: b.v } : null; }
  // fine pass at full size around each candidate
  const S1 = grayDown(screen, 1), T1 = grayDown(tpl, 1);
  const t1 = stats(T1);
  let top = null;
  for (const c of best) {
    for (let y = Math.max(0, c.y * f - f); y <= Math.min(S1.h - T1.h, c.y * f + f); y++) {
      for (let x = Math.max(0, c.x * f - f); x <= Math.min(S1.w - T1.w, c.x * f + f); x++) {
        const v = nccAt(S1, T1, t1, x, y);
        if (!top || v > top.score) top = { x, y, w: tpl.width, h: tpl.height, score: v };
      }
    }
  }
  return top;
}
