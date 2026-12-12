// SVG path geometry, import free (the SVG studio window loads it at /api/svg/lib/path.js): path data parsed to
// absolute commands, written back short, transformed by a matrix, measured, flattened to polygons; the basic
// shapes as paths; transform attributes as matrices.

const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/**
 * Path data to absolute commands: M, L, C, Q, A, Z only (H and V become L, S becomes C, T becomes Q).
 * @returns {Array<{ c: string, p: number[] }>}
 */
export function parsePath(d) {
  const out = [];
  const tokens = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) || [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null;
  const num = () => Number(tokens[i++]);
  const flag = () => {
    // arc flags may be written together ("a1 1 0 011 1"): read one digit
    const t = tokens[i];
    if (t && t.length > 1 && /^[01]/.test(t) && !/[.eE]/.test(t.slice(0, 2))) { tokens[i] = t.slice(1); return Number(t[0]); }
    i++; return Number(t);
  };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const C = cmd.toUpperCase(), rel = cmd !== C;
    if (C === 'Z') { out.push({ c: 'Z', p: [] }); x = sx; y = sy; lc = lq = null; cmd = ''; continue; }
    if (i + ARGS[C] > tokens.length || tokens.slice(i, i + (C === 'A' ? 3 : ARGS[C])).some((t) => /[A-Za-z]/.test(t))) break;
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'M') { x = ox + num(); y = oy + num(); sx = x; sy = y; out.push({ c: 'M', p: [x, y] }); cmd = rel ? 'l' : 'L'; lc = lq = null; continue; }
    if (C === 'L') { x = ox + num(); y = oy + num(); out.push({ c: 'L', p: [x, y] }); lc = lq = null; continue; }
    if (C === 'H') { x = ox + num(); out.push({ c: 'L', p: [x, y] }); lc = lq = null; continue; }
    if (C === 'V') { y = oy + num(); out.push({ c: 'L', p: [x, y] }); lc = lq = null; continue; }
    if (C === 'C') { const p = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()]; out.push({ c: 'C', p }); lc = [p[2], p[3]]; lq = null; x = p[4]; y = p[5]; continue; }
    if (C === 'S') { const c1 = lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y]; const p = [c1[0], c1[1], ox + num(), oy + num(), ox + num(), oy + num()]; out.push({ c: 'C', p }); lc = [p[2], p[3]]; lq = null; x = p[4]; y = p[5]; continue; }
    if (C === 'Q') { const p = [ox + num(), oy + num(), ox + num(), oy + num()]; out.push({ c: 'Q', p }); lq = [p[0], p[1]]; lc = null; x = p[2]; y = p[3]; continue; }
    if (C === 'T') { const c1 = lq ? [2 * x - lq[0], 2 * y - lq[1]] : [x, y]; const p = [c1[0], c1[1], ox + num(), oy + num()]; out.push({ c: 'Q', p }); lq = c1; lc = null; x = p[2]; y = p[3]; continue; }
    if (C === 'A') { const rx = num(), ry = num(), rot = num(), la = flag(), sw = flag(); x = ox + num(); y = oy + num(); out.push({ c: 'A', p: [rx, ry, rot, la, sw, x, y] }); lc = lq = null; continue; }
    i++;
  }
  return out.filter((s) => s.p.every((v) => Number.isFinite(v)));
}

const fmt = (v, prec) => {
  const k = 10 ** prec;
  let s = String(Math.round(v * k) / k);
  if (s === '-0') s = '0';
  return s.replace(/^(-?)0\./, '$1.');
};
/** Numbers joined with the fewest separators ("1-2.5.5"). */
function join(nums) {
  let out = '';
  for (const s of nums) {
    if (!out) out = s;
    else if (s[0] === '-' || (s[0] === '.' && /\.\d*$/.test(out.split(/[ -]/).pop()))) out += s;
    else out += ` ${s}`;
  }
  return out;
}

/** Commands to short path data: each segment absolute or relative, whichever is shorter. */
export function serializePath(cmds, prec = 2) {
  let out = '', x = 0, y = 0, sx = 0, sy = 0, last = '';
  for (const s of cmds) {
    if (s.c === 'Z') { out += 'z'; x = sx; y = sy; last = 'z'; continue; }
    const n = s.p.length;
    const ex = s.p[n - 2], ey = s.p[n - 1];
    let absC = s.c, relC = s.c.toLowerCase(), absP, relP;
    if (s.c === 'A') {
      absP = [fmt(s.p[0], prec), fmt(s.p[1], prec), fmt(s.p[2], prec), String(s.p[3] ? 1 : 0), String(s.p[4] ? 1 : 0), fmt(ex, prec), fmt(ey, prec)];
      relP = [...absP.slice(0, 5), fmt(ex - x, prec), fmt(ey - y, prec)];
    } else if (s.c === 'L' && Math.abs(ey - y) < 10 ** -prec / 2 && s !== cmds[0]) { absC = 'H'; relC = 'h'; absP = [fmt(ex, prec)]; relP = [fmt(ex - x, prec)]; }
    else if (s.c === 'L' && Math.abs(ex - x) < 10 ** -prec / 2 && s !== cmds[0]) { absC = 'V'; relC = 'v'; absP = [fmt(ey, prec)]; relP = [fmt(ey - y, prec)]; }
    else { absP = s.p.map((v) => fmt(v, prec)); relP = s.p.map((v, k) => fmt(v - (k % 2 ? y : x), prec)); }
    const a = join(absP), r = join(relP);
    const useRel = r.length < a.length;
    const letter = useRel ? relC : absC;
    const body = useRel ? r : a;
    // a repeated command letter can be left out (M is followed by implicit L, so not after M)
    const same = letter === last && letter.toLowerCase() !== 'm';
    out += same ? (body[0] === '-' ? body : ` ${body}`) : `${letter}${body}`;
    last = letter === 'M' ? 'L' : letter === 'm' ? 'l' : letter;
    x = ex; y = ey;
    if (s.c === 'M') { sx = x; sy = y; }
  }
  return out;
}

/* ---------- matrices: [a, b, c, d, e, f] maps (x, y) to (a x + c y + e, b x + d y + f) ---------- */
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return IDENTITY.slice();
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** A transform attribute as one matrix. */
export function parseTransform(str) {
  let m = IDENTITY.slice();
  for (const [, name, args] of String(str || '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const a = (args.match(NUM) || []).map(Number);
    let n = IDENTITY;
    if (name === 'matrix' && a.length === 6) n = a;
    else if (name === 'translate') n = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (name === 'scale') n = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
    else if (name === 'rotate') {
      const r = ((a[0] || 0) * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
      n = [cos, sin, -sin, cos, 0, 0];
      if (a.length >= 3) n = multiply(multiply([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
    } else if (name === 'skewX') n = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewY') n = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = multiply(m, n);
  }
  return m;
}
export const matrixString = (m, prec = 4) => (m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9) ? '' : `matrix(${m.map((v) => fmt(v, prec)).join(' ')})`);

/** An elliptical arc as cubic curves (from the current point). */
export function arcToCubics(x1, y1, rx, ry, rot, la, sw, x2, y2) {
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (rot * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const co = (la === sw ? -1 : 1) * Math.sqrt(Math.max(0, num2 / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sw && dt > 0) dt -= 2 * Math.PI; else if (sw && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / n, k = (4 / 3) * Math.tan(step / 4);
  const out = [];
  let t = t1;
  const pt = (a) => [cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos];
  const dpt = (a) => [-rx * Math.sin(a) * cos - ry * Math.cos(a) * sin, -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos];
  for (let i = 0; i < n; i++) {
    const a = t, b = t + step;
    const p0 = pt(a), p3 = pt(b), d0 = dpt(a), d3 = dpt(b);
    out.push([p0[0] + k * d0[0], p0[1] + k * d0[1], p3[0] - k * d3[0], p3[1] - k * d3[1], p3[0], p3[1]]);
    t = b;
  }
  if (out.length) { out[out.length - 1][4] = x2; out[out.length - 1][5] = y2; }
  return out;
}

/** Commands with arcs and quadratics turned into cubics (only M, L, C, Z left). */
export function toCubics(cmds) {
  const out = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const s of cmds) {
    if (s.c === 'M') { out.push(s); x = sx = s.p[0]; y = sy = s.p[1]; } else if (s.c === 'L') { out.push(s); [x, y] = s.p; } else if (s.c === 'C') { out.push(s); x = s.p[4]; y = s.p[5]; } else if (s.c === 'Q') {
      const [qx, qy, ex, ey] = s.p;
      out.push({ c: 'C', p: [x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey] });
      x = ex; y = ey;
    } else if (s.c === 'A') {
      for (const c of arcToCubics(x, y, ...s.p)) out.push({ c: 'C', p: c });
      x = s.p[5]; y = s.p[6];
    } else if (s.c === 'Z') { out.push(s); x = sx; y = sy; }
  }
  return out;
}

/** The path moved by a matrix (arcs become cubics). */
export function transformPath(cmds, m) {
  return toCubics(cmds).map((s) => {
    if (s.c === 'Z') return s;
    const p = [];
    for (let i = 0; i < s.p.length; i += 2) p.push(...apply(m, s.p[i], s.p[i + 1]));
    return { c: s.c, p };
  });
}

/** Polygons (one per subpath) close to the path, within `tol` units. */
export function flatten(cmds, tol = 0.25) {
  const polys = [];
  let cur = null, x = 0, y = 0;
  for (const s of toCubics(cmds)) {
    if (s.c === 'M') { cur = [[s.p[0], s.p[1]]]; polys.push(cur); x = s.p[0]; y = s.p[1]; continue; }
    if (!cur) { cur = [[x, y]]; polys.push(cur); }
    if (s.c === 'L') { cur.push([s.p[0], s.p[1]]); [x, y] = s.p; } else if (s.c === 'C') {
      const [x1, y1, x2, y2, x3, y3] = s.p;
      const len = Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
      const n = Math.max(2, Math.min(200, Math.ceil(Math.sqrt(len / tol))));
      for (let k = 1; k <= n; k++) {
        const t = k / n, u = 1 - t;
        cur.push([u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
      }
      x = x3; y = y3;
    } else if (s.c === 'Z') { if (cur.length) { [x, y] = cur[0]; } cur = null; }
  }
  return polys.filter((p) => p.length > 1);
}

/** The bounding box of a path: { x, y, w, h } (null for an empty path). */
export function pathBBox(cmds) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of flatten(cmds, 0.5)) for (const [x, y] of poly) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

const n = (v, d = 0) => { const k = parseFloat(v); return Number.isFinite(k) ? k : d; };
/** Path data of a basic shape from its attributes (null when the element is not a shape). */
export function shapeToPath(tag, a) {
  if (tag === 'path') return a.d || '';
  if (tag === 'rect') {
    const x = n(a.x), y = n(a.y), w = n(a.width), h = n(a.height);
    if (w <= 0 || h <= 0) return '';
    let rx = a.rx != null ? n(a.rx) : a.ry != null ? n(a.ry) : 0, ry = a.ry != null ? n(a.ry) : rx;
    rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
    if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
    return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const cx = n(a.cx), cy = n(a.cy), rx = tag === 'circle' ? n(a.r) : n(a.rx), ry = tag === 'circle' ? n(a.r) : n(a.ry);
    if (rx <= 0 || ry <= 0) return '';
    return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
  }
  if (tag === 'line') return `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`;
  if (tag === 'polyline' || tag === 'polygon') {
    const v = (String(a.points || '').match(NUM) || []).map(Number);
    if (v.length < 4) return '';
    let d = `M${v[0]} ${v[1]}`;
    for (let i = 2; i + 1 < v.length; i += 2) d += `L${v[i]} ${v[i + 1]}`;
    return tag === 'polygon' ? `${d}Z` : d;
  }
  return null;
}

/** Signed area of a polygon (positive: clockwise in screen coordinates). */
export const polyArea = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; s += x1 * y2 - x2 * y1; } return s / 2; };
