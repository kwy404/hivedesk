// Smoke stage "pdfdesign": a PDF template designed from a description, saved and reused, in the PACKAGED app
// (src/files/describe.js and the files.template.* commands of src/files/plugin.js), no model needed:
//   1. "um relatorio elegante azul marinho com detalhes dourados, fonte serifada, capa cheia, cabecalho com o
//      titulo e rodape com numero de pagina" gives a template with navy as the main color, gold as the accent,
//      serif fonts, a full cover, a header with the title and a footer with the page number, and a preview PDF
//   2. the template is saved ("save my own template") and listed with the person's templates
//   3. files.make with the saved template id makes a PDF that is checked to use it: the cover page is filled with
//      the navy of the template and carries the gold bar and the title in white, only Times fonts, headings in
//      navy, the header has the title and the footer says "Pagina 1 de 1"; the same text with a bundled
//      template has none of the navy
//   4. a second description in English ("minimal green, sans serif, no cover, centered page numbers, two
//      columns") gives another template: no cover, Helvetica, green headings, the page number centered
//   5. the saved template is removed, and asking for it again says it is gone
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { checkPdf, pdfText } from '../lib/validate.mjs';
import { tools } from '../lib/stage.mjs';

const PT = 'Um relatório elegante azul marinho com detalhes dourados, fonte serifada, capa cheia, cabeçalho com o título e rodapé com número de página';
const EN = 'minimal green, sans serif, no cover, centered page numbers, two columns';
const CONTENT = '# Relatório anual da Cooperativa\n\n## Resultados\n\nA cooperativa cresceu neste ano.\n\n| Trimestre | Vendas |\n|---|---|\n| 1 | 120 |\n| 2 | 150 |\n\n## Próximos passos\n\nAbrir uma nova loja.';

const rg = (hex) => hex.replace('#', '').match(/../g).map((h) => { const v = parseInt(h, 16) / 255; return String(Math.round(v * 1000) / 1000).replace(/^0(?=\.)/, '0'); }).join(' ');

/** The text content streams of a PDF, one per page, inflated. */
function pages(buf) {
  const src = buf.toString('latin1');
  const out = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    const end = src.indexOf('endstream', start);
    if (end < 0) break;
    let body = buf.subarray(start, end);
    if (/\/FlateDecode/.test(m[1])) { try { body = zlib.inflateSync(body); } catch { continue; } } else if (/\/Filter/.test(m[1])) continue;
    const t = body.toString('latin1');
    if (/\bBT\b|\bre f\b/.test(t)) out.push(t);
    re.lastIndex = end;
  }
  return out;
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'pdfdesign');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const saved = [];
  const get = async (r, name) => {
    const { bytes } = await ctx.client.getBytes(r.url);
    fs.writeFileSync(path.join(dir, name), bytes);
    const v = checkPdf(bytes);
    if (!v.ok) fail(`${name} is not a valid PDF: ${v.error}`, v);
    return { bytes, v, src: bytes.toString('latin1'), text: pdfText(bytes).replace(/\s+/g, ' '), pages: pages(bytes) };
  };
  const fonts = (src) => [...new Set((src.match(/\/BaseFont\s*\/([\w-]+)/g) || []).map((x) => x.replace(/\/BaseFont\s*\//, '')))];

  try {
    /* ---------- 1. design from a description ---------- */
    const d = await cmd('files.template.design', { description: PT, lang: 'pt' });
    const t = d.template;
    detail.design = { understood: d.understood, colors: { primary: t.tokens.colors.primary, accent: t.tokens.colors.accent }, fonts: t.tokens.fonts, layout: t.layout };
    for (const need of ['color:navy', 'accent:gold', 'font:serif', 'cover:full', 'header:title', 'footer:right']) if (!d.understood.includes(need)) fail(`the description was not understood: ${need} is missing`, detail.design);
    if (t.tokens.fonts.heading !== 'Times' || t.tokens.fonts.body !== 'Times') fail('"fonte serifada" did not give serif fonts', detail.design);
    if (t.layout.cover !== 'full' || !/\{title\}/.test(JSON.stringify(t.layout.header || {})) || !/\{n\}/.test(JSON.stringify(t.layout.footer || {}))) fail('the cover, header or footer of the description is not in the template', detail.design);
    const preview = await get(d.preview, 'preview.pdf');
    detail.design.preview = { pages: preview.v.pages, bytes: preview.bytes.length };
    const navy = `${rg(t.tokens.colors.primary)} rg`;
    const gold = `${rg(t.tokens.colors.accent)} rg`;
    if (!preview.pages[0]?.includes(navy)) fail('the preview cover is not navy', { navy, first: preview.pages[0]?.slice(0, 300) });
    ctx.log(`designed: ${d.understood.join(', ')}; preview ${preview.v.pages} pages`);

    /* ---------- 2. save it ---------- */
    const s = await cmd('files.template.save', { template: { ...t, name: 'Relatorio da cooperativa' } });
    saved.push(s.template.id);
    const mine = await cmd('files.template.mine', {});
    if (!mine.templates.some((x) => x.id === s.template.id && x.tokens.colors.primary === t.tokens.colors.primary)) fail('the saved template is not listed with its colors', mine);

    /* ---------- 3. a PDF made with the saved template ---------- */
    const made = await cmd('files.make', { format: 'pdf', template: s.template.id, content: CONTENT, lang: 'pt' });
    const pdf = await get(made, 'com-modelo-salvo.pdf');
    const f = fonts(pdf.src);
    const cover = pdf.pages[0] || '';
    const body = pdf.pages.slice(1).join('\n');
    detail.saved = {
      id: s.template.id, pages: pdf.v.pages, fonts: f,
      coverFilled: new RegExp(`${navy.replace(/\./g, '\\.')} 0 0 [\\d.]+ [\\d.]+ re f`).test(cover),
      goldOnCover: cover.includes(gold), whiteTitle: /1 1 1 rg \/F\d+ [\d.]+ Tf[^\n]*\(Relat/.test(cover),
      navyHeadings: new RegExp(`${navy.replace(/\./g, '\\.')} /F\\d+ [\\d.]+ Tf[^\\n]*\\(Resultados\\)`).test(body),
      // the header line on the text page (the cover's 40 pt title wraps, so it is not counted)
      header: /\(Relat.{1,8}rio anual da Cooperativa\) Tj/.test(body),
      footer: /Página 1 de 1/.test(pdf.text)
    };
    if (pdf.v.pages !== 2) fail(`the saved template PDF has ${pdf.v.pages} pages, a cover and one page of text expected`, detail.saved);
    if (f.some((x) => !/^Times/.test(x))) fail(`the saved template asks for serif fonts, the PDF uses ${f.join(', ')}`, detail.saved);
    for (const k of ['coverFilled', 'goldOnCover', 'whiteTitle', 'navyHeadings', 'header', 'footer']) if (!detail.saved[k]) fail(`the PDF does not follow the saved template: ${k}`, detail.saved);
    const plain = await cmd('files.make', { format: 'pdf', template: 'report-minimal', content: CONTENT, lang: 'pt' });
    const other = await get(plain, 'modelo-minimal.pdf');
    detail.bundled = { navy: other.pages.some((p) => p.includes(navy)), fonts: fonts(other.src) };
    if (detail.bundled.navy) fail('a bundled template shows the navy of the saved one: the check would not tell them apart', detail.bundled);
    ctx.log(`saved template PDF: navy cover, gold bar, ${f.join(' and ')}, header and "Pagina 1 de 1"; the bundled minimal template differs`);

    /* ---------- 4. a second description ---------- */
    const d2 = await cmd('files.template.design', { description: EN, lang: 'en' });
    const t2 = d2.template;
    detail.second = { understood: d2.understood, layout: t2.layout, fonts: t2.tokens.fonts, primary: t2.tokens.colors.primary };
    for (const need of ['color:green', 'font:sans', 'cover:none', 'footer:center', 'columns:2']) if (!d2.understood.includes(need)) fail(`the English description was not understood: ${need} is missing`, detail.second);
    const s2 = await cmd('files.template.save', { template: t2 });
    saved.push(s2.template.id);
    const made2 = await cmd('files.make', { format: 'pdf', template: s2.template.id, content: CONTENT, lang: 'en' });
    const pdf2 = await get(made2, 'second-template.pdf');
    const green = `${rg(t2.tokens.colors.primary)} rg`;
    detail.second.pdf = { pages: pdf2.v.pages, fonts: fonts(pdf2.src), greenHeadings: pdf2.pages.some((p) => p.includes(green)), centeredFooter: /Page 1 of 1/.test(pdf2.text) };
    if (pdf2.v.pages !== 1) fail('"no cover" still made a cover page', detail.second.pdf);
    if (detail.second.pdf.fonts.some((x) => !/^Helvetica/.test(x))) fail('"sans serif" did not give Helvetica', detail.second.pdf);
    if (!detail.second.pdf.greenHeadings || !detail.second.pdf.centeredFooter) fail('the second template is not used (green headings, page number)', detail.second.pdf);
    ctx.log(`second design: ${d2.understood.join(', ')}; 1 page, Helvetica, green`);

    /* ---------- 5. remove ---------- */
    const rm = await cmd('files.template.remove', { id: s.template.id });
    saved.shift();
    if (rm.removed !== 1) fail('the saved template was not removed', rm);
    let gone = false;
    try { await cmd('files.make', { format: 'pdf', template: s.template.id, content: CONTENT }); } catch (err) { gone = err.code === 'not_found'; }
    if (!gone) fail('a removed template still makes PDFs');
  } finally {
    for (const id of saved) await cmd('files.template.remove', { id }).catch(() => {});
  }
  return { ok: true, detail };
}
