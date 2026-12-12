// A standalone HTML page from content with a template's design (colors, type scale, heading and table
// style): headings, paragraphs, lists, tables, quotes, code, callouts, key figures, columns and bar,
// line or pie charts as inline SVG. One file, no scripts, no external requests, light and print styles.
// No node: imports.
import { parseInline, plainText } from './markdown.js';
import { resolveTokens, mix } from './design.js';
import { normalizeInput } from './template.js';
import { chartData, niceScale, shortNumber } from './charts.js';
import { escHtml } from './util.js';

const FONTS = {
  Helvetica: "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  Times: "Georgia, 'Times New Roman', Times, serif",
  Courier: "ui-monospace, 'SFMono-Regular', Consolas, 'Courier New', monospace"
};

const safeUrl = (u) => (/^(https?:|mailto:|#)/i.test(String(u || '')) ? u : '#');

/** Inline markdown to HTML. */
export function inlineHtml(text) {
  return parseInline(text).map((r) => {
    let s = escHtml(r.text).replace(/\n/g, '<br>');
    if (r.code) s = `<code>${s}</code>`;
    if (r.b) s = `<strong>${s}</strong>`;
    if (r.i) s = `<em>${s}</em>`;
    if (r.link) s = `<a href="${escHtml(safeUrl(r.link))}">${s}</a>`;
    return s;
  }).join('');
}

function chartSvg(b, T) {
  const d = chartData(b);
  const colors = T.colors.chart;
  const W = 640;
  const H = 300;
  if (/^(pie|donut)$/.test(b.kind)) {
    const vals = (d.series[0]?.values || []).map((v) => Math.max(0, v));
    const sum = vals.reduce((a, v) => a + v, 0) || 1;
    let a0 = -Math.PI / 2;
    const cx = 150;
    const cy = 150;
    const r = 120;
    const parts = vals.map((v, i) => {
      const a1 = a0 + (v / sum) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = v >= sum ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${colors[i % colors.length]}"/>` : `<path d="M${cx} ${cy} L${(cx + r * Math.cos(a0)).toFixed(1)} ${(cy + r * Math.sin(a0)).toFixed(1)} A${r} ${r} 0 ${large} 1 ${(cx + r * Math.cos(a1)).toFixed(1)} ${(cy + r * Math.sin(a1)).toFixed(1)} Z" fill="${colors[i % colors.length]}"/>`;
      a0 = a1;
      return p;
    });
    if (b.kind === 'donut') parts.push(`<circle cx="${cx}" cy="${cy}" r="${r * 0.55}" fill="#fff"/>`);
    const legend = d.labels.map((l, i) => `<rect x="320" y="${40 + i * 26}" width="14" height="14" rx="2" fill="${colors[i % colors.length]}"/><text x="342" y="${52 + i * 26}">${escHtml(l)} (${Math.round(((vals[i] || 0) / sum) * 100)}%)</text>`);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escHtml(b.title || 'chart')}">${parts.join('')}${legend.join('')}</svg>`;
  }
  const all = d.series.flatMap((s) => s.values);
  const sc = niceScale(Math.min(0, ...all), Math.max(0, ...all));
  const left = 48;
  const top = 12;
  const pw = W - left - 12;
  const ph = H - top - 48;
  const y = (v) => top + ph - ((v - sc.min) / (sc.max - sc.min || 1)) * ph;
  const out = [];
  for (let v = sc.min; v <= sc.max + 1e-9; v += sc.step) out.push(`<line x1="${left}" x2="${left + pw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${T.colors.line}"/><text x="${left - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${shortNumber(v)}</text>`);
  const n = d.labels.length || 1;
  const gw = pw / n;
  if (b.kind === 'line') {
    d.series.forEach((s, j) => {
      const pts = s.values.map((v, i) => `${(left + gw * (i + 0.5)).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      out.push(`<polyline points="${pts}" fill="none" stroke="${colors[j % colors.length]}" stroke-width="2.5" stroke-linejoin="round"/>`);
    });
  } else {
    const k = Math.max(1, d.series.length);
    const bw = (gw * 0.7) / k;
    d.series.forEach((s, j) => s.values.forEach((v, i) => {
      const x = left + gw * i + gw * 0.15 + j * bw;
      const y0 = y(Math.max(0, v));
      const y1 = y(Math.min(0, v));
      out.push(`<rect x="${x.toFixed(1)}" y="${y0.toFixed(1)}" width="${(bw * 0.92).toFixed(1)}" height="${Math.max(0.5, y1 - y0).toFixed(1)}" rx="1.5" fill="${colors[j % colors.length]}"/>`);
    }));
  }
  d.labels.forEach((l, i) => out.push(`<text x="${(left + gw * (i + 0.5)).toFixed(1)}" y="${top + ph + 18}" text-anchor="middle" class="ax">${escHtml(l)}</text>`));
  if (d.series.length > 1) d.series.forEach((s, j) => out.push(`<rect x="${left + j * 120}" y="${H - 16}" width="12" height="12" rx="2" fill="${colors[j % colors.length]}"/><text x="${left + j * 120 + 18}" y="${H - 6}" class="ax">${escHtml(s.name || String(j + 1))}</text>`));
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escHtml(b.title || 'chart')}">${out.join('')}</svg>`;
}

/** Blocks to HTML with the design's classes. */
export function blocksHtml(blocks, T) {
  const out = [];
  for (const b of blocks || []) {
    switch (b.type) {
      case 'heading': { const lv = Math.min(6, Math.max(1, b.level || 1)); out.push(`<h${lv}>${inlineHtml(b.text)}</h${lv}>`); break; }
      case 'paragraph': out.push(`<p${b.align ? ` style="text-align:${b.align}"` : ''}>${inlineHtml(b.text)}</p>`); break;
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        out.push(`<${tag}${b.ordered && b.start > 1 ? ` start="${b.start}"` : ''}>${b.items.map((it) => `<li>${inlineHtml(it.text)}${it.children ? blocksHtml(it.children, T) : ''}</li>`).join('')}</${tag}>`);
        break;
      }
      case 'table': {
        const al = (i) => (b.align?.[i] ? ` style="text-align:${b.align[i]}"` : '');
        out.push(`<div class="tbl"><table>${b.header ? `<thead><tr>${b.header.map((c, i) => `<th${al(i)}>${inlineHtml(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${(b.rows || []).map((r) => `<tr>${r.map((c, i) => `<td${al(i)}>${inlineHtml(String(c ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        break;
      }
      case 'quote': out.push(`<blockquote>${blocksHtml(b.blocks || [{ type: 'paragraph', text: b.text || '' }], T)}</blockquote>`); break;
      case 'code': out.push(`<pre><code>${escHtml(b.text || '')}</code></pre>`); break;
      case 'hr': out.push('<hr>'); break;
      case 'pagebreak': out.push('<div class="pb"></div>'); break;
      case 'callout': out.push(`<aside class="callout ${escHtml(b.tone || 'tip')}">${b.title ? `<strong>${inlineHtml(b.title)}</strong>` : ''}${String(b.text || '').split(/\n{2,}/).map((p) => `<p>${inlineHtml(p)}</p>`).join('')}</aside>`); break;
      case 'stats': out.push(`<div class="stats">${(b.items || []).map((it) => `<div><b>${escHtml(String(it.value ?? ''))}</b><span>${escHtml(String(it.label ?? ''))}</span></div>`).join('')}</div>`); break;
      case 'chart': out.push(`<figure class="chart">${b.title ? `<figcaption>${escHtml(b.title)}</figcaption>` : ''}${chartSvg(b, T)}</figure>`); break;
      case 'columns': out.push(`<div class="cols">${(b.columns || []).map((c) => `<div>${blocksHtml(c, T)}</div>`).join('')}</div>`); break;
      case 'image': if (typeof b.src === 'string' && b.src.startsWith('data:image/')) out.push(`<img src="${escHtml(b.src)}" alt="${escHtml(b.alt || '')}">`); else out.push(`<p class="muted">[${escHtml(b.alt || 'image')}]</p>`); break;
      case 'toc': break;
      default: if (b.text) out.push(`<p>${inlineHtml(String(b.text))}</p>`);
    }
  }
  return out.join('\n');
}

/** The page CSS of a design. */
export function designCss(T) {
  const C = T.colors;
  const s = T.sizes;
  const pt = (v) => `${(v / 10.5).toFixed(3)}rem`;
  const head = T.headingStyle;
  const h12 = head === 'bar' ? `border-left:4px solid ${C.accent};padding-left:.55em` : head === 'band' ? `background:${mix(C.primary, '#ffffff', 0.9)};padding:.25em .5em;border-radius:${T.radius}px` : head === 'rule' ? `border-bottom:1px solid ${C.line};padding-bottom:.25em` : head === 'caps' ? 'text-transform:uppercase;letter-spacing:.12em;font-size:1rem' : '';
  const th = T.tableStyle === 'solid' ? `background:${C.primary};color:${C.onPrimary}` : T.tableStyle === 'grid' ? `background:${mix(C.primary, '#ffffff', 0.86)}` : `color:${C.heading}`;
  return `*{box-sizing:border-box}html{font-size:16px}body{margin:0;background:${T.background && T.background !== '#ffffff' ? T.background : '#f6f7f9'};color:${C.text};font-family:${FONTS[T.fonts.body]};line-height:${Math.max(1.4, T.lineSpacing + 0.2)};overflow-wrap:anywhere}`
    + `main{max-width:46rem;margin:2rem auto;background:#fff;padding:3rem clamp(1.2rem,5vw,3.5rem);border-radius:6px;border:1px solid ${C.line}}`
    + `header.cover{background:${C.primary};color:${C.onPrimary};margin:-3rem calc(-1 * clamp(1.2rem,5vw,3.5rem)) 2rem;padding:3rem clamp(1.2rem,5vw,3.5rem) 2rem;border-radius:6px 6px 0 0;border-bottom:4px solid ${C.accent}}`
    + `header.cover h1{color:inherit;margin:0 0 .3em;font-size:${pt(s.display)}}header.cover p{margin:0;opacity:.85}`
    + `h1,h2,h3,h4,h5,h6{font-family:${FONTS[T.fonts.heading]};color:${C.heading};line-height:1.2;margin:1.6em 0 .5em}h1{font-size:${pt(s.h1)}}h2{font-size:${pt(s.h2)};${h12}}h3{font-size:${pt(s.h3)}}h4{font-size:${pt(s.h4)}}`
    + `p{margin:0 0 .8em;text-align:${T.align === 'justify' ? 'justify' : 'left'}}a{color:${C.accent}}li::marker{color:${C.accent}}`
    + `.tbl{overflow-x:auto;margin:1em 0}table{border-collapse:collapse;width:100%;font-size:.92em}th,td{padding:.45em .7em;border-bottom:1px solid ${C.line};text-align:left}th{${th}}tbody tr:nth-child(even) td{background:${T.tableStyle === 'zebra' || T.tableStyle === 'solid' ? C.surface : 'transparent'}}`
    + `blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid ${C.accent};color:${C.muted};font-style:italic}`
    + `pre{background:${C.surface};padding:.8em 1em;border-radius:${T.radius}px;overflow-x:auto;font-size:.85em}code{font-family:${FONTS.Courier}}`
    + `.callout{margin:1em 0;padding:.8em 1em;border-radius:${T.radius}px;background:${mix(C.accent, '#ffffff', 0.9)};border-left:4px solid ${C.accent}}.callout.info{background:${mix(C.primary, '#ffffff', 0.9)};border-color:${C.primary}}.callout.warn{background:#fdf6e7;border-color:#b7791f}.callout.danger{background:#fdeeee;border-color:#c53030}.callout.ok{background:#edf7f0;border-color:#2f855a}.callout p{margin:.3em 0 0}`
    + `.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:.6rem;margin:1em 0}.stats div{background:${C.surface};border-top:3px solid ${C.primary};padding:.7em .9em;border-radius:${T.radius}px}.stats b{display:block;font-size:1.6em;color:${C.primary}}.stats span{color:${C.muted};font-size:.85em}`
    + `.chart{margin:1.2em 0}.chart figcaption{font-weight:600;color:${C.heading};margin-bottom:.4em}.chart svg{width:100%;height:auto;font:12px ${FONTS.Helvetica};fill:${C.text}}.chart .ax{fill:${C.muted}}`
    + `.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:1.5rem}.muted{color:${C.muted}}img{max-width:100%}hr{border:0;border-top:1px solid ${C.line};margin:1.5em 0}`
    + `footer{color:${C.muted};font-size:.8em;margin-top:2.5em;border-top:1px solid ${C.line};padding-top:.8em}`
    + `@media print{body{background:#fff}main{border:0;margin:0;max-width:none}.pb{break-after:page}}`;
}

/**
 * A standalone HTML document.
 * @param {string|object} content markdown, a document or { markdown|blocks, title, subtitle, author, org, date }
 * @param {{ template?: object, lang?: string }} [opts]
 * @returns {{ html: string }}
 */
export function documentHtml(content, opts = {}) {
  const T = resolveTokens(opts.template || {});
  const c = normalizeInput(content);
  const lang = escHtml(opts.lang || c.lang || 'en');
  const meta = [c.author, c.org, c.date].filter(Boolean).map(escHtml).join(' &middot; ');
  const cover = c.title ? `<header class="cover"><h1>${inlineHtml(c.title)}</h1>${c.subtitle ? `<p>${inlineHtml(c.subtitle)}</p>` : ''}${meta ? `<p>${meta}</p>` : ''}</header>` : '';
  const html = `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escHtml(plainText(c.title || 'Document'))}</title>\n<style>${designCss(T)}</style>\n</head>\n<body>\n<main>\n${cover}\n${blocksHtml(c.blocks, T)}\n</main>\n</body>\n</html>\n`;
  return { html };
}
