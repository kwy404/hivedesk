// Files made from an SVG (the window loads it at /api/svg/lib/export.js; pictures come from the window's canvas):
// a vector PDF (paths, shapes, solid colors, opacity and simple text), an ICO holding PNG pictures, a favicon set
// (ICO, SVG, PNG sizes, a web manifest and the HTML lines) packed in a ZIP.
import { parseXml, cleanTree, fixRoot } from './sanitize.js';
import { parsePath, toCubics, shapeToPath, parseTransform, multiply, transformPath } from './path.js';
import { lottieColor } from './animate.js';

const enc = new TextEncoder();
const bytesOf = (d) => (typeof d === 'string' ? enc.encode(d) : d instanceof Uint8Array ? d : new Uint8Array(d));
function concat(parts) {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b) { let c = ~0 >>> 0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }

/** A ZIP with STORED entries: [{ name, data: Uint8Array|string }]. */
export function zipStore(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name), data = bytesOf(e.data), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    local.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cd = concat(central);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cd.length, true); end.setUint32(16, offset, true);
  return concat([...local, cd, new Uint8Array(end.buffer)]);
}

/** An ICO file holding PNG pictures: [{ size, png }] (sizes up to 256). */
export function icoFromPngs(list) {
  const items = list.filter((x) => x.png && x.size > 0 && x.size <= 256).sort((a, b) => a.size - b.size);
  const head = new DataView(new ArrayBuffer(6 + 16 * items.length));
  head.setUint16(0, 0, true); head.setUint16(2, 1, true); head.setUint16(4, items.length, true);
  let off = 6 + 16 * items.length;
  items.forEach((it, i) => {
    const b = 6 + i * 16;
    head.setUint8(b, it.size >= 256 ? 0 : it.size); head.setUint8(b + 1, it.size >= 256 ? 0 : it.size);
    head.setUint16(b + 4, 1, true); head.setUint16(b + 6, 32, true);
    head.setUint32(b + 8, it.png.length, true); head.setUint32(b + 12, off, true);
    off += it.png.length;
  });
  return concat([new Uint8Array(head.buffer), ...items.map((x) => bytesOf(x.png))]);
}

export const FAVICON_SIZES = [16, 32, 48, 180, 192, 512];

/**
 * The files of a favicon set: favicon.ico (16, 32, 48), favicon.svg, apple-touch-icon.png (180), icon-192.png,
 * icon-512.png, site.webmanifest and favicon.html (the lines for the page head).
 * @param {{ svg: string, pngs: Record<number, Uint8Array>, name?: string, color?: string }} o
 */
export function faviconFiles(o) {
  const p = o.pngs || {};
  const name = String(o.name || 'App').slice(0, 40);
  const manifest = JSON.stringify({ name, short_name: name.slice(0, 12), icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }], theme_color: o.color || '#ffffff', background_color: o.color || '#ffffff', display: 'standalone' }, null, 2);
  const html = ['<link rel="icon" href="/favicon.ico" sizes="32x32">', '<link rel="icon" href="/favicon.svg" type="image/svg+xml">', '<link rel="apple-touch-icon" href="/apple-touch-icon.png">', '<link rel="manifest" href="/site.webmanifest">'].join('\n');
  const files = [
    { name: 'favicon.ico', data: icoFromPngs([16, 32, 48].filter((s) => p[s]).map((s) => ({ size: s, png: p[s] }))) },
    { name: 'favicon.svg', data: o.svg },
    p[180] && { name: 'apple-touch-icon.png', data: p[180] },
    p[192] && { name: 'icon-192.png', data: p[192] },
    p[512] && { name: 'icon-512.png', data: p[512] },
    { name: 'site.webmanifest', data: manifest },
    { name: 'favicon.html', data: `${html}\n` }
  ].filter(Boolean);
  return files;
}

/* ---------- PDF ---------- */
const f2 = (v) => { const r = Math.round(v * 1000) / 1000; return String(Object.is(r, -0) ? 0 : r); };
const pdfText = (s) => `(${String(s).replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, (c) => `\\${c}`)})`;

/**
 * A vector PDF of an SVG: one page the drawing's size (px to pt at 96 dpi, or `width` points wide).
 * Gradients use their first color, patterns and filters are left out, text uses Helvetica.
 * @returns {Uint8Array}
 */
export function svgToPdf(text, o = {}) {
  const tree = parseXml(text);
  tree.tag = tree.tag.replace(/^svg:/, '');
  cleanTree(tree);
  fixRoot(tree);
  const vb = tree.attrs.viewBox.split(/[\s,]+/).map(Number);
  const k = o.width ? o.width / vb[2] : 0.75;
  const W = vb[2] * k, H = vb[3] * k;
  const grads = {};
  const findGrads = (n) => { if (/Gradient$/.test(n.tag) && n.attrs.id) { const stop = n.children.find((c) => c.tag === 'stop'); grads[n.attrs.id] = stop?.attrs['stop-color'] || /stop-color:\s*([^;]+)/.exec(stop?.attrs.style || '')?.[1] || '#888888'; } for (const c of n.children || []) if (c.tag) findGrads(c); };
  findGrads(tree);
  const alphas = new Map();
  const gs = (a) => { const key = f2(a); if (!alphas.has(key)) alphas.set(key, `G${alphas.size}`); return `/${alphas.get(key)} gs`; };
  const ops = [`${f2(k)} 0 0 ${f2(-k)} ${f2(-vb[0] * k)} ${f2(H + vb[1] * k)} cm`];
  const styleOf = (n) => { const st = {}; for (const decl of String(n.attrs.style || '').split(';')) { const [a, v] = decl.split(':'); if (a && v) st[a.trim()] = v.trim(); } return { ...n.attrs, ...st }; };
  const walk = (n, m, inh) => {
    if (['defs', 'clipPath', 'mask', 'pattern', 'symbol', 'marker', 'title', 'desc', 'style', 'linearGradient', 'radialGradient', 'filter'].includes(n.tag)) return;
    const a = styleOf(n);
    if (a.display === 'none' || a.visibility === 'hidden') return;
    const mm = a.transform ? multiply(m, parseTransform(a.transform)) : m;
    const st = { fill: a.fill ?? inh.fill, stroke: a.stroke ?? inh.stroke, sw: a['stroke-width'] ?? inh.sw, op: (inh.op ?? 1) * Number(a.opacity ?? 1), fo: Number(a['fill-opacity'] ?? inh.fo ?? 1), so: Number(a['stroke-opacity'] ?? inh.so ?? 1), rule: a['fill-rule'] ?? inh.rule, cap: a['stroke-linecap'] ?? inh.cap, join: a['stroke-linejoin'] ?? inh.join, font: a['font-size'] ?? inh.font, anchor: a['text-anchor'] ?? inh.anchor, weight: a['font-weight'] ?? inh.weight };
    const d = shapeToPath(n.tag, n.attrs);
    if (d) {
      const fill = ['line', 'polyline'].includes(n.tag) ? null : lottieColor(st.fill === undefined ? '#000' : st.fill, grads);
      const stroke = lottieColor(st.stroke, grads);
      if (fill || stroke) {
        const sc = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2])) || 1;
        const segs = [];
        for (const s of toCubics(transformPath(parsePath(d), mm))) {
          if (s.c === 'M') segs.push(`${f2(s.p[0])} ${f2(s.p[1])} m`);
          else if (s.c === 'L') segs.push(`${f2(s.p[0])} ${f2(s.p[1])} l`);
          else if (s.c === 'C') segs.push(`${s.p.map(f2).join(' ')} c`);
          else if (s.c === 'Z') segs.push('h');
        }
        ops.push('q');
        if (fill) { ops.push(`${fill.slice(0, 3).map(f2).join(' ')} rg`); if (st.op * st.fo < 1) ops.push(gs(st.op * st.fo)); }
        if (stroke) {
          ops.push(`${stroke.slice(0, 3).map(f2).join(' ')} RG ${f2(Number(st.sw ?? 1) * sc)} w ${st.cap === 'round' ? 1 : st.cap === 'square' ? 2 : 0} J ${st.join === 'round' ? 1 : st.join === 'bevel' ? 2 : 0} j`);
          if (!fill && st.op * st.so < 1) ops.push(gs(st.op * st.so));
        }
        ops.push(segs.join(' '));
        ops.push(fill && stroke ? (st.rule === 'evenodd' ? 'B*' : 'B') : fill ? (st.rule === 'evenodd' ? 'f*' : 'f') : 'S');
        ops.push('Q');
      }
    }
    if (n.tag === 'text') {
      const words = [];
      const gather = (x) => { for (const c of x.children) { if (c.text != null) words.push(c.text); else if (c.tag === 'tspan') gather(c); } };
      gather(n);
      const str = words.join('').replace(/\s+/g, ' ').trim();
      const fill = lottieColor(st.fill === undefined ? '#000' : st.fill, grads);
      if (str && fill) {
        const size = parseFloat(st.font) || 16;
        const x = parseFloat(n.attrs.x) || 0, y = parseFloat(n.attrs.y) || 0;
        const wdt = str.length * size * 0.52;
        const dx = st.anchor === 'middle' ? -wdt / 2 : st.anchor === 'end' ? -wdt : 0;
        const t = multiply(mm, [1, 0, 0, -1, x + dx, y]);
        ops.push(`q BT /${/bold|[6-9]00/.test(String(st.weight)) ? 'F2' : 'F1'} ${f2(size)} Tf ${fill.slice(0, 3).map(f2).join(' ')} rg ${t.map(f2).join(' ')} Tm ${pdfText(str)} Tj ET Q`);
      }
    }
    for (const c of n.children) if (c.tag && n.tag !== 'text') walk(c, mm, st);
  };
  walk(tree, [1, 0, 0, 1, 0, 0], {});
  const content = ops.join('\n');
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  const ext = [...alphas.entries()].map(([a, nm]) => `/${nm} << /Type /ExtGState /ca ${a} /CA ${a} >>`).join(' ');
  objs[3] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(W)} ${f2(H)}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >>${ext ? ` /ExtGState << ${ext} >>` : ''} >> >>`;
  objs[4] = `<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`;
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = enc.encode(out).length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = enc.encode(out).length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offs.slice(1).map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return enc.encode(out);
}
