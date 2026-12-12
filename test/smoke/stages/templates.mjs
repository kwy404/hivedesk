// Smoke stage "templates": every bundled document template becomes a valid PDF in the PACKAGED app.
//   1. The template engine of the package (src/files/template.js templatePdf), run with the bundled Node.js, renders
//      every template of src/files/templates with its own sample. Each PDF must pass checkPdf (header, %%EOF, pages)
//      with as many pages as the engine says, no layout notes (nothing cut or overflowing), and the first word of
//      its title in the text.
//   2. The editors' gallery through the engine commands the Documentos window uses: docs.templates lists the
//      templates, and each document, presentation and spreadsheet template goes docs.new -> docs.export pdf ->
//      GET /api/files/file; each file must pass checkPdf with its title in the text.
// Nothing is downloaded. The PDFs are kept in <out>/templates for a look by hand.
import fs from 'node:fs';
import path from 'node:path';
import { checkPdf, pdfText } from '../lib/validate.mjs';
import { tools, appFile, runChild } from '../lib/stage.mjs';

// Titles drawn as images or split by the layout (the unit test test/files/templates.test.js skips the same ones).
const NO_TITLE_TEXT = new Set(['abnt-tcc', 'abnt-artigo', 'ieee-conference', 'ams-article']);

const CHILD = `
import fs from 'node:fs';
import path from 'node:path';
const [tplUrl, listUrl, dir] = process.argv.slice(2);
const { templatePdf } = await import(tplUrl);
const { TEMPLATES } = await import(listUrl);
const out = [];
for (const t of TEMPLATES) {
  const title = typeof t.sample === 'string' ? (/^# (.+)$/m.exec(t.sample) || [])[1] : t.sample?.title || (/^# (.+)$/m.exec(t.sample?.markdown || '') || [])[1];
  const t0 = Date.now();
  try {
    const r = templatePdf(t, t.sample);
    const file = path.join(dir, t.id + '.pdf');
    fs.writeFileSync(file, r.bytes);
    out.push({ id: t.id, category: t.category, title: title || null, pages: r.pages, notes: r.notes, file, ms: Date.now() - t0 });
  } catch (err) {
    out.push({ id: t.id, category: t.category, error: String(err && err.stack || err).slice(0, 600) });
  }
}
process.stdout.write(JSON.stringify(out) + '\\n');
`;

const firstWord = (s) => String(s || '').trim().split(/\s+/)[0].replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'templates');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { engine: {}, gallery: {} };

  /* ---------- 1. the template engine of the package ---------- */
  const r = await runChild(ctx, { name: 'templates', code: CHILD, args: [appFile(ctx, 'src/files/template.js'), appFile(ctx, 'src/files/templates/index.js'), dir], timeoutMs: 600000 });
  if (!Array.isArray(r.json)) fail(`the template engine did not run (exit ${r.code}${r.timedOut ? ', timed out' : ''})`, { stderr: r.stderr.slice(-1500) });
  const bad = [];
  for (const t of r.json) {
    if (t.error) { bad.push(`${t.id}: ${t.error.split('\n')[0]}`); continue; }
    const bytes = fs.readFileSync(t.file);
    const v = checkPdf(bytes);
    const text = pdfText(bytes).replace(/\s+/g, ' ').toLowerCase();
    const word = firstWord(t.title);
    const problems = [];
    if (!v.ok) problems.push(v.error);
    else if (v.pages !== t.pages) problems.push(`${v.pages} page objects, the engine says ${t.pages}`);
    if (t.notes?.length) problems.push(`layout notes: ${t.notes.join('; ').slice(0, 200)}`);
    if (word && !NO_TITLE_TEXT.has(t.id) && !text.replace(/[^\p{L}\p{N} ]/gu, '').includes(word)) problems.push(`the title word "${word}" is not in the text`);
    detail.engine[t.id] = { pages: t.pages, bytes: bytes.length, ms: t.ms, ...(problems.length ? { problems } : {}) };
    if (problems.length) bad.push(`${t.id}: ${problems.join(', ')}`);
  }
  detail.engineCount = r.json.length;
  if (r.json.length < 10) bad.push(`only ${r.json.length} templates in the package`);
  ctx.log(`${r.json.length} rendered by the template engine, ${bad.length} with problems`);

  /* ---------- 2. the editors' gallery through the engine ---------- */
  const g = await cmd('docs.templates', {});
  const list = (g.templates || []).filter((t) => t && t.id);
  if (!list.length) bad.push('docs.templates lists no template');
  const kinds = {};
  for (const t of list) {
    kinds[t.kind] = (kinds[t.kind] || 0) + 1;
    try {
      const title = `Smoke ${t.id}`;
      const made = await cmd('docs.new', { kind: t.kind, template: t.id, title });
      const ex = await cmd('docs.export', { model: made.model, format: 'pdf', name: `${t.id}.pdf` }, 180000);
      const bytes = (await ctx.client.getBytes(ex.url)).bytes;
      fs.writeFileSync(path.join(dir, `gallery-${t.id}.pdf`), bytes);
      // a spreadsheet prints its cells, not the document title
      const v = checkPdf(bytes, t.kind === 'sheet' ? [] : [title]);
      detail.gallery[t.id] = { kind: t.kind, ok: v.ok, pages: v.pages, bytes: bytes.length, ...(v.ok ? {} : { error: v.error }) };
      if (!v.ok) bad.push(`gallery ${t.id}: ${v.error}`);
    } catch (err) {
      detail.gallery[t.id] = { kind: t.kind, ok: false, error: err.message };
      bad.push(`gallery ${t.id}: ${err.message}`);
    }
  }
  detail.galleryKinds = kinds;
  ctx.log(`${list.length} gallery templates exported to PDF (${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')})`);
  if (bad.length) fail(`${bad.length} templates did not make a valid PDF: ${bad.slice(0, 6).join(' | ')}`, { ...detail, problems: bad });
  return { ok: true, detail };
}
