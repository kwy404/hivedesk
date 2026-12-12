// Smoke stage "university": academic formats beyond ABNT in the PACKAGED app (src/study/university.js,
// grades.js and the study commands), all offline with the bundled CSL styles:
//   1. study.templates lists the thesis and paper styles (APA 7, Vancouver, IEEE, Chicago, Harvard and more), the
//      university rules with their source, the journal formats and the grading systems of several countries
//   2. one paper rendered with each style: the PDF parses, the page size is the style's (Letter or A4) and the
//      citations in the text take the style's form ((Silva, 2020), [1], (1), notes)
//   3. "minha universidade": a template saved with its own margins, font, size, citation style, cover fields,
//      default institution and grading system is listed, reused for a paper and a project, and the PDFs are
//      checked to really use it (A4, Helvetica 11 pt, text starting 3.5 cm from the left edge, IEEE [1], the
//      saved institution printed, the missing cover field reported); then it is removed
//   4. an article formatted for a journal (IEEE Access): its citation style, the abstract and keyword checks
//   5. grades converted between Brazil 0 to 10, United States A to F, Germany 1,0 to 5,0 (inverted), France /20
//      and ECTS
// No model, no browser, nothing downloaded.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { checkPdf, pdfText } from '../lib/validate.mjs';
import { tools } from '../lib/stage.mjs';

const PAPER = {
  title: 'Sleep and learning in university students', authors: ['Ana Lima'], year: '2026', city: 'Recife',
  sections: [
    { title: 'Introduction', markdown: 'Sleep matters for memory [@silva2020]. Study habits matter too [@costa2019].' },
    { title: 'Conclusion', markdown: 'Students should sleep more.' }
  ],
  references: [
    { key: 'silva2020', type: 'book', title: 'Sleeping well', authors: [{ family: 'Silva', given: 'Joao' }], year: '2020', publisher: 'Example Press', place: 'Sao Paulo' },
    { key: 'costa2019', type: 'article', title: 'Study habits of undergraduates', authors: [{ family: 'Costa', given: 'Maria' }], year: '2019', journal: 'Journal of Education', volume: '24', issue: '2', pages: '10-25' }
  ]
};

// the in-text form of each style for [@silva2020] (author-date or numeric) and its page size
const STYLES = {
  apa7: { cite: /Sleep matters for memory \(Silva, 2020\)/, page: 'Letter' },
  vancouver: { cite: /Sleep matters for memory \(1\)/, page: 'A4' },
  ieee: { cite: /Sleep matters for memory \[1\]/, page: 'Letter' },
  chicago: { cite: /Sleep matters for memory \(1\)[\s\S]*Notes/, page: 'Letter' },
  harvard: { cite: /Sleep matters for memory \(Silva, 2020\)/, page: 'A4' }
};
const PAGE = { A4: '595.28 841.89', Letter: '612 792' };

/** The page content streams of a PDF, inflated (latin1 text). */
function streams(buf) {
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
    out.push(body.toString('latin1'));
    re.lastIndex = end;
  }
  return out.filter((s) => /\bBT\b/.test(s));
}

/** The look of a PDF: page size, fonts, the most used text size and the smallest left x of the body text. */
function look(buf) {
  const src = buf.toString('latin1');
  const box = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(src);
  const fonts = [...new Set((src.match(/\/BaseFont\s*\/([\w-]+)/g) || []).map((x) => x.replace(/\/BaseFont\s*\//, '')))];
  const sizes = {};
  const xs = [];
  for (const s of streams(buf)) {
    for (const t of s.matchAll(/\/F\d+ ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)) {
      sizes[t[1]] = (sizes[t[1]] || 0) + 1;
      xs.push(Number(t[2]));
    }
  }
  const body = Object.entries(sizes).sort((a, b) => b[1] - a[1])[0]?.[0];
  return { page: box ? `${box[1]} ${box[2]}` : null, fonts, bodySize: body ? Number(body) : null, leftCm: xs.length ? Math.round((Math.min(...xs) / 72) * 2.54 * 100) / 100 : null };
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'university');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const saved = [];
  const projects = [];
  const pdfOf = async (files, name) => {
    const f = files.find((x) => /\.pdf$/.test(x.name)) || fail(`no PDF in ${name}`, files);
    const { bytes } = await ctx.client.getBytes(f.url);
    fs.writeFileSync(path.join(dir, `${name}.pdf`), bytes);
    const v = checkPdf(bytes);
    if (!v.ok) fail(`${name}: the PDF is not valid: ${v.error}`, v);
    return { bytes, text: pdfText(bytes).replace(/\s+/g, ' '), pages: v.pages };
  };

  try {
    /* ---------- 1. the lists ---------- */
    const list = await cmd('study.templates', {});
    const ids = (a) => (a || []).map((x) => x.id);
    detail.lists = { styles: ids(list.styles), universities: ids(list.universities), journals: ids(list.journals), grades: (list.grades || []).map((g) => g.id) };
    for (const id of Object.keys(STYLES)) if (!detail.lists.styles.includes(id)) fail(`the style ${id} is not offered`, detail.lists);
    if (detail.lists.universities.length < 5) fail(`only ${detail.lists.universities.length} university rule sets`, detail.lists);
    if (!list.universities.some((u) => u.source?.url)) fail('no university rule set records its source', list.universities);
    for (const g of ['br', 'us', 'de', 'fr', 'ects']) if (!detail.lists.grades.includes(g)) fail(`the grading system ${g} is missing`, detail.lists);
    if (!list.attribution?.license) fail('the CSL style credit (CC BY-SA) is not given with the styles', list.attribution);
    ctx.log(`${detail.lists.styles.length} styles, ${detail.lists.universities.length} universities, ${detail.lists.journals.length} journals, ${detail.lists.grades.length} grading systems`);

    /* ---------- 2. one paper in each style ---------- */
    detail.styles = {};
    for (const [id, want] of Object.entries(STYLES)) {
      const r = await cmd('study.paper', { paper: PAPER, template: id, formats: ['pdf', 'docx'] }, 180000);
      const pdf = await pdfOf(r.files, `style-${id}`);
      const lk = look(pdf.bytes);
      detail.styles[id] = { pages: pdf.pages, page: lk.page, fonts: lk.fonts, cite: (want.cite.exec(pdf.text) || [''])[0].slice(-14), docx: r.files.some((f) => /\.docx$/.test(f.name)) };
      if (lk.page !== PAGE[want.page]) fail(`${id}: the page is ${lk.page}, ${want.page} expected`, detail.styles[id]);
      if (!want.cite.test(pdf.text)) fail(`${id}: the citation is not in the style's form`, { ...detail.styles[id], sample: pdf.text.slice(pdf.text.indexOf('Sleep matters'), pdf.text.indexOf('Sleep matters') + 120) });
      if (!/Silva/i.test(pdf.text.slice(pdf.text.indexOf('Students should sleep')))) fail(`${id}: the reference list after the text lacks Silva`, detail.styles[id]);
      if (!detail.styles[id].docx) fail(`${id}: no DOCX`, r.files);
    }
    ctx.log(`5 styles rendered: ${Object.entries(detail.styles).map(([k, v]) => `${k} ${v.cite.trim()}`).join(', ')}`);

    /* ---------- 3. minha universidade ---------- */
    const mine = {
      name: 'Universidade Exemplo do Smoke', from: 'abnt', base: 'apa', citeStyle: 'ieee', grades: 'de', country: 'BR',
      layout: { page: 'A4', margins: { top: 2.5, right: 2, bottom: 2, left: 3.5 }, font: 'Arial', size: 11, lineSpacing: 2, align: 'left' },
      cover: ['institution', 'program', 'year'], defaults: { institution: 'Universidade Exemplo do Smoke' }
    };
    const s = await cmd('study.template.save', { template: mine });
    saved.push(s.template.id);
    if (!/^u-/.test(s.template.id)) fail('the saved template has no id of its own', s);
    const again = await cmd('study.templates', {});
    const listed = (again.mine || []).find((t) => t.id === s.template.id);
    if (!listed || listed.layout.font !== 'Helvetica' || listed.layout.margins.left !== 3.5 || listed.grades !== 'de') fail('the saved template is not listed with its settings', again.mine);
    const r = await cmd('study.paper', { paper: PAPER, template: s.template.id, formats: ['pdf'] }, 180000);
    const pdf = await pdfOf(r.files, 'minha-universidade');
    const lk = look(pdf.bytes);
    detail.mine = { id: s.template.id, look: lk, missingCover: r.missingCover, citation: /\[1\]/.test(pdf.text), institution: pdf.text.includes('Universidade Exemplo do Smoke') };
    if (lk.page !== PAGE.A4) fail(`the saved template asks for A4, the PDF page is ${lk.page}`, detail.mine);
    if (!lk.fonts.some((f) => /^Helvetica/.test(f)) || lk.fonts.some((f) => /^Times/.test(f))) fail(`the saved template asks for Arial (Helvetica), the PDF uses ${lk.fonts.join(', ')}`, detail.mine);
    if (lk.bodySize !== 11) fail(`the saved template asks for 11 pt, the body text is ${lk.bodySize} pt`, detail.mine);
    if (!(Math.abs(lk.leftCm - 3.5) < 0.05)) fail(`the saved template asks for a 3.5 cm left margin, the text starts at ${lk.leftCm} cm`, detail.mine);
    if (!detail.mine.citation) fail('the saved template asks for IEEE citations, no [1] in the text', detail.mine);
    if (!detail.mine.institution) fail('the saved default institution is not printed', detail.mine);
    if (JSON.stringify(r.missingCover) !== '["program"]') fail('the missing cover field (program) is not reported', detail.mine);
    // the same template for a whole project
    const p = await cmd('study.project.create', { title: 'Projeto com modelo proprio', kind: 'tcc', template: s.template.id, authors: ['Ana Lima'] });
    projects.push(p.project.id);
    if (p.project.template !== s.template.id || p.project.citeStyle !== 'ieee' || p.project.institution !== 'Universidade Exemplo do Smoke') fail('a project made with the saved template does not take it', p.project);
    await cmd('study.project.update', { id: p.project.id, chapter: { id: p.project.chapters[0].id, patch: { markdown: 'Texto do projeto [@silva2020].' } } });
    await cmd('study.refs.import', { id: p.project.id, text: '@book{silva2020, author = {Silva, Joao}, title = {Sleeping well}, publisher = {Example Press}, year = {2020}}' });
    const ex = await cmd('study.project.export', { id: p.project.id, formats: ['pdf'] }, 180000);
    const ppdf = await pdfOf(ex.files, 'projeto-minha-universidade');
    const plk = look(ppdf.bytes);
    detail.project = { look: plk, citation: /Texto do projeto \[1\]/.test(ppdf.text) };
    if (plk.bodySize !== 11 || Math.abs(plk.leftCm - 3.5) >= 0.05 || !plk.fonts.some((f) => /^Helvetica/.test(f))) fail('the project export does not use the saved template', detail.project);
    if (!detail.project.citation) fail('the project export does not cite in the template style (IEEE)', detail.project);
    ctx.log(`minha universidade: A4, ${lk.fonts[0]}, ${lk.bodySize} pt, left ${lk.leftCm} cm, IEEE [1], missing ${r.missingCover.join(', ')}; project export the same`);

    /* ---------- 4. a journal ---------- */
    const j = await cmd('study.journal', { journal: 'IEEE Access', paper: { ...PAPER, abstract: { text: 'word '.repeat(300).trim(), keywords: ['sleep', 'learning'] } }, formats: ['pdf', 'docx'] }, 180000);
    const jpdf = await pdfOf(j.files, 'journal-ieee-access');
    detail.journal = { id: j.journal?.id, citeStyle: j.journal?.citeStyle, checks: j.checks, abstractWords: j.abstractWords, citation: /\[1\]/.test(jpdf.text), files: j.files.map((f) => f.name) };
    if (j.journal?.citeStyle !== 'ieee' || !detail.journal.citation) fail('the IEEE Access article does not use IEEE citations', detail.journal);
    if (!j.checks.includes('abstract_too_long') || !j.checks.includes('keywords_count')) fail('the journal checks miss the long abstract (300 > 250 words) or the 2 keywords (3 to 10 asked)', detail.journal);
    if (!j.files.some((f) => /\.docx$/.test(f.name))) fail('the journal article has no DOCX', detail.journal);
    ctx.log(`journal IEEE Access: ${j.checks.join(', ')}`);

    /* ---------- 5. grading systems ---------- */
    const conv = async (value, from, to) => (await cmd('study.grade.convert', { value, from, to })).value;
    detail.grades = { br85_de: await conv(8.5, 'br', 'de'), br85_us: await conv(8.5, 'br', 'us'), br4_de: await conv(4, 'br', 'de'), fr14_ects: await conv(14, 'fr', 'ects'), de13_br: await conv(1.3, 'de', 'br'), usA_fr: await conv('A', 'us', 'fr') };
    const want = { br85_de: 2.0, br85_us: 'B', br4_de: 5.0, fr14_ects: 'C', de13_br: 9.5, usA_fr: 19 };
    for (const [k, v] of Object.entries(want)) if (detail.grades[k] !== v) fail(`grade conversion ${k} gave ${detail.grades[k]}, ${v} expected`, detail.grades);
    ctx.log(`grades: 8,5 (BR) = ${detail.grades.br85_de} (DE) = ${detail.grades.br85_us} (US); 14/20 = ECTS ${detail.grades.fr14_ects}`);
  } finally {
    for (const id of saved) await cmd('study.template.remove', { id }).catch(() => {});
    for (const id of projects) await cmd('study.project.remove', { id }).catch(() => {});
  }
  return { ok: true, detail };
}
