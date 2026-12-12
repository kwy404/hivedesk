// Smoke stage "filesall": every other file the chat makes from an answer, through the same engine command and
// the same content builder the chat uses (ui/chat/export.js contentFor of the PACKAGED app -> files.make ->
// GET /api/files/file), each one parsed back here:
//   XLSX  a zip with a worksheet whose SUM cell is a real formula (<f>) with its cached value, the numbers as numbers
//   PPTX  a zip with one slide per "## Slide" heading, the slide titles in the slide XML
//   CSV   the table's header and rows, the comma inside a cell quoted
//   ZIP   several files in one archive (a CSV, a JSON and a Markdown), each entry read and parsed
//   JSON  JSON.parse gives back the same object
//   HTML  a whole page with the heading and the table, no script
// The PDF and DOCX of an answer are the built-in "files" stage. Nothing is downloaded, no model is needed.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { zipEntries, zipRead } from '../lib/validate.mjs';
import { tools } from '../lib/stage.mjs';

const ANSWER = [
  '# Orcamento da viagem',
  '',
  'Aqui esta a tabela com os gastos:',
  '',
  '| Item | Valor |',
  '|---|---|',
  '| Passagem | 820 |',
  '| Hotel, 3 noites | 450 |',
  '| Comida | 300 |',
  '| Total | =SUM(B2:B4) |',
  ''
].join('\n');

const SLIDES = [
  '## Slide 1: Fotossintese',
  '- Luz, agua e gas carbonico',
  '- Produz glicose e oxigenio',
  '',
  '## Slide 2: Onde acontece',
  '- Nos cloroplastos',
  '- Principalmente nas folhas',
  ''
].join('\n');

const text = (b) => Buffer.from(b).toString('utf8');

/** Rows of a CSV text (RFC 4180 quotes). */
function parseCsv(s) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const entryMap = (buf) => {
  const list = zipEntries(buf);
  return { names: list.map((e) => e.name), read: (name) => { const e = list.find((x) => x.name === name); return e ? zipRead(buf, e) : null; } };
};

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'files');
  fs.mkdirSync(dir, { recursive: true });
  const { contentFor, formatsFor } = await import(pathToFileURL(path.join(ctx.app, 'ui', 'chat', 'export.js')).href);
  const detail = {};
  const bad = [];

  /** files.make as the chat sends it, then the bytes from the download route. */
  async function make(format, name, content) {
    const r = await cmd('files.make', { format, name, content }, 120000);
    if (!r?.url) throw new Error(`files.make ${format} gave no url`);
    const { bytes, type } = await ctx.client.getBytes(r.url);
    fs.writeFileSync(path.join(dir, r.name || name), bytes);
    if (r.bytes !== bytes.length) throw new Error(`${format}: the engine says ${r.bytes} bytes, the download has ${bytes.length}`);
    return { r, bytes, type };
  }
  async function check(format, fn) {
    try {
      detail[format] = { ok: true, ...(await fn()) };
    } catch (err) {
      detail[format] = { ok: false, error: String(err.message || err) };
      bad.push(`${format}: ${err.message}`);
    }
    ctx.log(`${format}: ${detail[format].ok ? 'ok' : detail[format].error}`);
  }

  // the chat offers XLSX and CSV under an answer with a table, PPTX under slides
  const offered = formatsFor(ANSWER);
  if (!offered.includes('xlsx') || !offered.includes('csv')) bad.push(`the chat does not offer XLSX and CSV for a table answer (${offered.join(', ')})`);
  if (!formatsFor(SLIDES, 'slides').includes('pptx')) bad.push('the chat does not offer PPTX for slides');

  await check('xlsx', async () => {
    const { bytes } = await make('xlsx', 'orcamento.xlsx', contentFor('xlsx', ANSWER, 'Orcamento'));
    const z = entryMap(bytes);
    for (const need of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']) if (!z.names.includes(need)) throw new Error(`no ${need} in the workbook`);
    const sheet = text(z.read('xl/worksheets/sheet1.xml'));
    const f = /<c r="([A-Z]+\d+)"[^>]*><f>([^<]+)<\/f>(?:<v>([^<]*)<\/v>)?/.exec(sheet);
    if (!f) throw new Error('no formula cell in the sheet');
    if (!/^SUM\(B2:B4\)$/i.test(f[2])) throw new Error(`the formula is ${f[2]}, not SUM(B2:B4)`);
    if (Number(f[3]) !== 1570) throw new Error(`the cached value of the formula is ${f[3]}, not 1570`);
    const numbers = (sheet.match(/<c r="B[234]"[^>]*><v>(\d+)<\/v>/g) || []).length;
    if (numbers !== 3) throw new Error(`${numbers} of the 3 amounts are stored as numbers`);
    return { bytes: bytes.length, entries: z.names.length, formula: `${f[1]}: ${f[2]} = ${f[3]}` };
  });

  await check('pptx', async () => {
    const { bytes } = await make('pptx', 'fotossintese.pptx', contentFor('pptx', SLIDES, 'Fotossintese'));
    const z = entryMap(bytes);
    const slides = z.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
    if (!z.names.includes('ppt/presentation.xml')) throw new Error('no ppt/presentation.xml');
    if (slides.length < 2) throw new Error(`${slides.length} slides, 2 expected`);
    const all = slides.map((n) => text(z.read(n))).join('\n');
    for (const needle of ['Fotossintese', 'Onde acontece', 'cloroplastos']) if (!all.includes(needle)) throw new Error(`"${needle}" is not in the slides`);
    return { bytes: bytes.length, slides: slides.length };
  });

  await check('csv', async () => {
    const { bytes } = await make('csv', 'orcamento.csv', contentFor('csv', ANSWER));
    const rows = parseCsv(text(bytes).replace(/^﻿/, '')).filter((r) => r.some((c) => c.trim()));
    if (rows.length !== 5) throw new Error(`${rows.length} rows, 5 expected (header and 4)`);
    if (rows[0][0] !== 'Item' || rows[0][1] !== 'Valor') throw new Error(`header is ${rows[0].join('|')}`);
    if (rows[2][0] !== 'Hotel, 3 noites') throw new Error(`the quoted cell came back as "${rows[2][0]}"`);
    if (rows[1][1] !== '820') throw new Error(`Passagem is ${rows[1][1]}`);
    return { bytes: bytes.length, rows: rows.length };
  });

  const DATA = { viagem: 'Lisboa', dias: 3, gastos: [{ item: 'Passagem', valor: 820 }, { item: 'Hotel', valor: 450 }], pago: true, nota: 'acentuação ok' };
  await check('json', async () => {
    const { bytes } = await make('json', 'viagem.json', DATA);
    const back = JSON.parse(text(bytes));
    if (JSON.stringify(back) !== JSON.stringify(DATA)) throw new Error('the JSON read back is not the same object');
    return { bytes: bytes.length };
  });

  await check('html', async () => {
    const { bytes, type } = await make('html', 'orcamento.html', ANSWER);
    const h = text(bytes);
    if (!/^<!doctype html>/i.test(h.trim())) throw new Error('not a whole HTML page');
    if (!/<h1[^>]*>[^<]*Orcamento da viagem/.test(h)) throw new Error('the heading is not an <h1>');
    if ((h.match(/<tr/g) || []).length < 5) throw new Error('the table rows are not in the page');
    if (/<script/i.test(h)) throw new Error('the page has a script');
    if (/text\/html/.test(type)) throw new Error('the engine serves the HTML as a page on its own address (it must be a download)');
    return { bytes: bytes.length, contentType: type };
  });

  await check('zip', async () => {
    const files = [
      { name: 'orcamento.csv', format: 'csv', content: contentFor('csv', ANSWER) },
      { name: 'viagem.json', format: 'json', content: DATA },
      { name: 'leia-me.md', format: 'md', content: '# Viagem\n\nTres arquivos em um.' }
    ];
    const { bytes } = await make('zip', 'viagem.zip', { files });
    const z = entryMap(bytes);
    for (const f of files) if (!z.names.includes(f.name)) throw new Error(`${f.name} is not in the archive (${z.names.join(', ')})`);
    const rows = parseCsv(text(z.read('orcamento.csv'))).filter((r) => r.some((c) => c.trim()));
    if (rows.length !== 5) throw new Error(`the CSV inside has ${rows.length} rows`);
    if (JSON.parse(text(z.read('viagem.json'))).viagem !== 'Lisboa') throw new Error('the JSON inside does not parse back');
    if (!text(z.read('leia-me.md')).startsWith('# Viagem')) throw new Error('the Markdown inside is not the text sent');
    return { bytes: bytes.length, entries: z.names };
  });

  if (bad.length) fail(`${bad.length} files did not come back right: ${bad.join(' | ')}`, { ...detail, problems: bad });
  return { ok: true, detail };
}
