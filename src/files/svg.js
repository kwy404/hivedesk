// SVG picture of a page laid out by src/files/pdf.js, for live previews (template gallery, file cards).
// It reads the page's own PDF drawing commands, so the preview is the same drawing as the PDF: a small
// interpreter for the operators the layout writes (paths, rectangles, colors, line widths, dashes, text
// with word and letter spacing, images placed with cm). JPEG images are embedded, PNG images show as a
// gray box. No node: imports.
import { fromWinAnsi } from './winansi.js';
import { toBase64, escXml } from './util.js';

const FAMILY = {
  Helvetica: 'Helvetica, Arial, sans-serif',
  Times: "'Times New Roman', Times, serif",
  Courier: "'Courier New', Courier, monospace"
};

const r2 = (n) => Math.round(n * 100) / 100;
const hex = (c) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

/** Splits a content stream into numbers, names, strings, arrays and operators. */
function tokens(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') { i++; continue; }
    if (c === '(') {
      let depth = 1;
      let s = '';
      i++;
      while (i < src.length && depth) {
        const d = src[i];
        if (d === '\\') {
          const n = src[i + 1];
          const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
          if (/[0-7]/.test(n)) { const m = /^[0-7]{1,3}/.exec(src.slice(i + 1)); s += String.fromCharCode(parseInt(m[0], 8)); i += 1 + m[0].length; continue; }
          s += map[n] ?? n;
          i += 2;
          continue;
        }
        if (d === '(') depth++;
        if (d === ')' && --depth === 0) { i++; break; }
        s += d;
        i++;
      }
      out.push({ s });
      continue;
    }
    if (c === '[') { out.push({ open: true }); i++; continue; }
    if (c === ']') {
      const arr = [];
      while (out.length && !out[out.length - 1].open) arr.unshift(out.pop());
      out.pop();
      out.push({ arr: arr.map((x) => x.n) });
      i++;
      continue;
    }
    const m = /^[^\s()[\]/]+|^\/[^\s()[\]/]+/.exec(src.slice(i));
    const w = m ? m[0] : src[i];
    i += w.length;
    if (w[0] === '/') out.push({ name: w.slice(1) });
    else if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(w)) out.push({ n: Number(w) });
    else out.push({ op: w });
  }
  return out;
}

/**
 * The SVG of one page of a layout.
 * @param {import('./pdf.js').Layout} L
 * @param {number} [index]
 * @param {{ width?: number }} [o] the width attribute in px (the view box stays in points)
 * @returns {string}
 */
export function pageSvg(L, index = 0, o = {}) {
  const page = L.pages[index];
  if (!page) return '';
  const fonts = new Map([...L.fontKeys].map(([name, key]) => [key, name]));
  const images = new Map(L.images.map((im) => [im.key, im]));
  const decor = [...L.decorations(index), ...(L.decorate ? L.decorate(L, index) : [])];
  const H = L.ph;
  const out = [];
  let st = { fill: [0, 0, 0], stroke: [0, 0, 0], lw: 1, dash: null, ctm: [1, 0, 0, 1, 0, 0], tw: 0, tc: 0, font: null, size: 12, tm: [0, 0] };
  const stack = [];
  let path = '';
  const args = [];
  const paint = (fill, stroke, evenOdd = false) => {
    if (!path) return;
    const attrs = [`d="${path.trim()}"`, `fill="${fill ? hex(st.fill) : 'none'}"`];
    if (evenOdd && fill) attrs.push('fill-rule="evenodd"');
    if (stroke) {
      attrs.push(`stroke="${hex(st.stroke)}"`, `stroke-width="${r2(st.lw)}"`);
      if (st.dash?.length) attrs.push(`stroke-dasharray="${st.dash.join(' ')}"`);
    }
    out.push(`<path ${attrs.join(' ')}/>`);
    path = '';
  };
  const P = (x, y) => `${r2(x)} ${r2(H - y)}`;
  for (const tk of tokens([...page.ops, ...decor].join('\n'))) {
    if (!tk.op) { args.push(tk.n ?? tk.name ?? tk.s ?? tk.arr); continue; }
    const a = args.splice(0);
    switch (tk.op) {
      case 'q': stack.push({ ...st, ctm: st.ctm.slice() }); break;
      case 'Q': st = stack.pop() || st; break;
      case 'g': st.fill = [a[0], a[0], a[0]]; break;
      case 'G': st.stroke = [a[0], a[0], a[0]]; break;
      case 'rg': st.fill = a.slice(0, 3); break;
      case 'RG': st.stroke = a.slice(0, 3); break;
      case 'w': st.lw = a[0]; break;
      case 'd': st.dash = a[0] || null; break;
      case 'cm': st.ctm = a.slice(0, 6); break;
      case 'm': path += `M${P(a[0], a[1])} `; break;
      case 'l': path += `L${P(a[0], a[1])} `; break;
      case 'c': path += `C${P(a[0], a[1])} ${P(a[2], a[3])} ${P(a[4], a[5])} `; break;
      case 'h': path += 'Z '; break;
      case 're': path += `M${P(a[0], a[1])} L${P(a[0] + a[2], a[1])} L${P(a[0] + a[2], a[1] + a[3])} L${P(a[0], a[1] + a[3])} Z `; break;
      case 'S': paint(false, true); break;
      case 's': path += 'Z '; paint(false, true); break;
      case 'f': case 'F': paint(true, false); break;
      case 'f*': paint(true, false, true); break;
      case 'B': case 'b': paint(true, true); break;
      case 'B*': case 'b*': paint(true, true, true); break;
      case 'n': path = ''; break;
      case 'BT': st.tm = [0, 0]; break;
      case 'ET': break;
      case 'Tf': st.font = fonts.get(a[0]) || 'Helvetica'; st.size = a[1]; break;
      case 'Tw': st.tw = a[0]; break;
      case 'Tc': st.tc = a[0]; break;
      case 'Tm': st.tm = [a[4], a[5]]; break;
      case 'Td': st.tm = [st.tm[0] + a[0], st.tm[1] + a[1]]; break;
      case 'Tj': {
        const text = fromWinAnsi(String(a[0] ?? ''));
        if (!text.trim()) break;
        const name = st.font || 'Helvetica';
        const fam = FAMILY[name.split('-')[0]] || FAMILY.Helvetica;
        const attrs = [`x="${r2(st.tm[0])}"`, `y="${r2(H - st.tm[1])}"`, `font-family="${fam}"`, `font-size="${r2(st.size)}"`, `fill="${hex(st.fill)}"`];
        if (/Bold/.test(name)) attrs.push('font-weight="bold"');
        if (/Italic|Oblique/.test(name)) attrs.push('font-style="italic"');
        if (st.tw) attrs.push(`word-spacing="${r2(st.tw)}"`);
        if (st.tc) attrs.push(`letter-spacing="${r2(st.tc)}"`);
        out.push(`<text ${attrs.join(' ')} xml:space="preserve">${escXml(text)}</text>`);
        break;
      }
      case 'Do': {
        const im = images.get(a[0]);
        const [w, , , h, x, y] = st.ctm;
        if (im && im.dict.includes('/DCTDecode')) out.push(`<image x="${r2(x)}" y="${r2(H - y - h)}" width="${r2(w)}" height="${r2(h)}" preserveAspectRatio="none" href="data:image/jpeg;base64,${toBase64(im.stream)}"/>`);
        else out.push(`<rect x="${r2(x)}" y="${r2(H - y - h)}" width="${r2(w)}" height="${r2(h)}" fill="#d9dce1"/>`);
        break;
      }
      default: break;
    }
  }
  const width = o.width ? ` width="${o.width}" height="${r2((o.width * H) / L.pw)}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r2(L.pw)} ${r2(H)}"${width}><rect width="100%" height="100%" fill="#ffffff"/>${out.join('')}</svg>`;
}
