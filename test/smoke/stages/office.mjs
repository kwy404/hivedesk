// Smoke stage "office": the Documentos editors' engine side in the packaged app. Through the engine commands it
// makes a document (ABNT template), a spreadsheet (with a formula) and a presentation (with speaker notes),
// saves each in the person's documents and opens it again, exports each to its Office format and to PDF,
// checks the files (zip parts and the text inside them, PDF pages and text, the computed formula value in the
// spreadsheet PDF), and opens every Office file again through docs.import to compare its structure.
import fs from 'node:fs';
import path from 'node:path';
import { checkPdf, checkDocx, zipEntries, zipRead } from '../lib/validate.mjs';

const P = (text) => ({ t: 'p', runs: [{ text }] });

/** The text of the zip parts whose names match, tags removed. */
function zipText(buf, test) {
  return zipEntries(buf).filter((e) => test.test(e.name)).map((e) => zipRead(buf, e).toString('utf8').replace(/<[^>]+>/g, ' ')).join(' ');
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'office');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });

  const t = await cmd('docs.templates', {});
  if (!t?.templates?.some((x) => x.id === 'abnt')) fail('docs.templates has no ABNT template', { count: t?.templates?.length });

  // The three models, filled with text the checks look for.
  const doc = (await cmd('docs.new', { template: 'abnt', title: 'Trabalho de Biologia' })).model;
  doc.blocks.push({ t: 'p', style: 'h1', runs: [{ text: '2 FOTOSSINTESE' }] }, P('A clorofila absorve a luz do sol.'),
    { t: 'p', list: { type: 'bullet', level: 0 }, runs: [{ text: 'Agua' }] }, { t: 'p', list: { type: 'bullet', level: 0 }, runs: [{ text: 'Gas carbonico' }] },
    { t: 'table', header: true, rows: [[{ runs: [{ text: 'Fase' }] }, { runs: [{ text: 'Local' }] }], [{ runs: [{ text: 'Clara' }] }, { runs: [{ text: 'Tilacoide' }] }]] });
  const sheet = (await cmd('docs.new', { kind: 'sheet', title: 'Notas da turma' })).model;
  Object.assign(sheet.sheets[0].cells, { A1: { v: 'Aluno' }, B1: { v: 'Nota' }, A2: { v: 'Ana' }, B2: { v: 8.5 }, A3: { v: 'Bruno' }, B3: { v: 7 }, A4: { v: 'Media' }, B4: { f: 'AVERAGE(B2:B3)' } });
  const deck = (await cmd('docs.new', { kind: 'slides', title: 'Sistema Solar' })).model;
  deck.slides[0].notes = 'Comecar pelo Sol';
  deck.slides.push({ layout: 'title-content', notes: 'Mostrar a escala', elements: [
    { type: 'text', role: 'title', x: 60, y: 36, w: 840, h: 80, paras: [{ runs: [{ text: 'Planetas rochosos' }] }] },
    { type: 'text', role: 'body', x: 60, y: 130, w: 840, h: 370, paras: [{ bullet: true, runs: [{ text: 'Mercurio e Venus' }] }, { bullet: true, runs: [{ text: 'Terra e Marte' }] }] },
    { type: 'shape', shape: 'ellipse', x: 700, y: 300, w: 120, h: 120, fill: '#2f6fdb' }] });

  const cases = [
    { kind: 'doc', model: doc, office: 'docx', needles: ['Trabalho de Biologia', 'FOTOSSINTESE', 'clorofila', 'Tilacoide'] },
    { kind: 'sheet', model: sheet, office: 'xlsx', needles: ['Aluno', 'Bruno'], pdfNeedles: ['Aluno', 'Bruno', '7.75'] },
    { kind: 'deck', model: deck, office: 'pptx', needles: ['Sistema Solar', 'Planetas rochosos', 'Terra e Marte'] }
  ];
  let ok = true;
  for (const c of cases) {
    const d = { kind: c.kind };
    detail[c.kind] = d;
    try {
      // Save in "My documents", list, open again.
      const saved = await cmd('docs.save', { model: c.model });
      const list = await cmd('docs.list', {});
      if (!list.documents?.some((x) => x.id === saved.id)) fail(`docs.list does not show the saved ${c.kind}`);
      const opened = await cmd('docs.open', { id: saved.id });
      if (opened.model?.kind !== c.model.kind) fail(`docs.open gave a ${opened.model?.kind} for a ${c.model.kind}`);
      d.saved = saved.id;

      for (const fmt of [c.office, 'pdf']) {
        const f = await cmd('docs.export', { model: opened.model, format: fmt }, 180000);
        if (!f?.url) fail(`docs.export ${fmt} gave no file link`, f);
        const u = new URL(f.url, 'http://engine');
        const { bytes } = await client.getBytes(u.pathname + u.search);
        const buf = Buffer.from(bytes);
        fs.writeFileSync(path.join(dir, f.name || `${c.kind}.${fmt}`), buf);
        let v;
        if (fmt === 'pdf') v = checkPdf(buf, c.pdfNeedles || c.needles);
        else if (fmt === 'docx') v = checkDocx(buf, c.needles);
        else {
          const names = zipEntries(buf).map((e) => e.name);
          const need = fmt === 'xlsx' ? ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'] : ['[Content_Types].xml', 'ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml'];
          const missingParts = need.filter((n) => !names.includes(n));
          const text = zipText(buf, fmt === 'xlsx' ? /^xl\/(sharedStrings|worksheets\/)/ : /^ppt\/(slides|notesSlides)\//);
          const missing = c.needles.filter((n) => !text.includes(n));
          v = { ok: !missingParts.length && !missing.length, entries: names.length, bytes: buf.length, ...(missingParts.length ? { error: `missing parts: ${missingParts.join(', ')}` } : missing.length ? { error: `text not found: ${missing.join(' | ')}` } : {}) };
          if (fmt === 'pptx' && !text.includes('Mostrar a escala')) v = { ...v, ok: false, error: 'the speaker notes are not in the PPTX' };
        }
        d[fmt] = v;
        if (!v.ok) fail(`${c.kind} ${fmt}: ${v.error}`, v);
        if (fmt === c.office) {
          // Open the Office file again, as the chat's "Edit" does, and compare.
          const back = (await cmd('docs.import', { fileId: f.id }, 180000)).model;
          if (back?.kind !== c.model.kind) fail(`${fmt} opened again as ${back?.kind}`);
          if (c.kind === 'doc') {
            const texts = back.blocks.filter((b) => b.t === 'p').map((b) => b.runs.map((r) => r.text).join(''));
            for (const n of ['FOTOSSINTESE', 'Gas carbonico']) if (!texts.some((x) => x.includes(n))) fail(`the DOCX opened again lost "${n}"`, { texts });
            if (!back.blocks.some((b) => b.t === 'table')) fail('the DOCX opened again lost its table');
            if (back.page?.margins?.l !== 3) fail('the DOCX opened again lost the ABNT margins', back.page);
          } else if (c.kind === 'sheet') {
            const cells = back.sheets[0].cells;
            if (cells.B4?.f?.replace(/^=/, '').toUpperCase() !== 'AVERAGE(B2:B3)') fail('the XLSX opened again lost its formula', cells.B4);
            if (Math.abs(Number(cells.B4?.v) - 7.75) > 1e-9) fail('the XLSX formula value is wrong', cells.B4);
          } else {
            if (back.slides.length !== 2) fail(`the PPTX opened again has ${back.slides.length} slides, not 2`);
            if (back.slides[1].notes.trim() !== 'Mostrar a escala') fail('the PPTX opened again lost its speaker notes', { notes: back.slides[1].notes });
            if (!back.slides[1].elements.some((e) => e.type === 'shape')) fail('the PPTX opened again lost its shape');
          }
          d.reimport = 'ok';
        }
      }
      await cmd('docs.remove', { id: saved.id });
      log(`office ${c.kind}: ${c.office} ${d[c.office].bytes} bytes, pdf ${d.pdf.pages} pages, opened again ok`);
    } catch (err) {
      ok = false;
      d.error = err.message;
      log(`office ${c.kind}: ${err.message}`);
    }
  }
  if (!ok) fail(`office: ${Object.values(detail).filter((x) => x.error).map((x) => `${x.kind}: ${x.error}`).join('; ')}`, detail);
  return { ok: true, detail };
}
