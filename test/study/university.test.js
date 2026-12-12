import { describe as group, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerStudy } from '../../src/study/plugin.js';
import { createStudyStore } from '../../src/study/store.js';
import { fromPercent, toPercent, convertGrade, gradeScore, systemForLang, GRADE_IDS } from '../../src/study/grades.js';
import { tableStats, parseTable, cellNumber } from '../../src/study/dataset.js';
import { PACKS, STYLE_PACKS, normalizeTemplate, applyTemplate, missingCover, journalChecks } from '../../src/study/university.js';
import { paperDocument, paperPdf } from '../../src/study/paper.js';
import { BUNDLED } from '../../src/cite/repo.js';
import { checkPdf } from './pdfcheck.js';

function setup(answer) {
  const cmds = new Map();
  const routes = new Map();
  const server = { command: (n, fn) => cmds.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-univ-'));
  registerStudy({ server, store: createStudyStore(home), ask: answer ? async (req) => answer(req) : null, now: () => Date.parse('2026-12-12T10:00:00Z') });
  const run = (n, d = {}) => cmds.get(n)(d);
  const download = (url) => {
    const res = { status: 0, headers: {}, body: null, writeHead(s, h) { this.status = s; this.headers = h; }, end(b) { this.body = b; } };
    routes.get('GET /api/study/file')({}, res, new URL(url, 'http://x'));
    return res;
  };
  return { run, home, download };
}
let env;
afterEach(() => { if (env) fs.rmSync(env.home, { recursive: true, force: true }); env = null; });

const PAPER = {
  title: 'Sono e desempenho', authors: ['Ana Lima'], year: '2026', city: 'Recife',
  sections: [{ title: 'Introdução', markdown: 'O sono importa [@silva2020].' }],
  references: [{ key: 'silva2020', type: 'book', title: 'Dormir bem', authors: [{ family: 'Silva', given: 'Joao' }], year: '2020', publisher: 'Editora' }]
};

group('grading systems', () => {
  it('converts a percentage to each national scale', () => {
    expect(fromPercent('br', 85)).toMatchObject({ value: 8.5, passed: true });
    expect(fromPercent('us', 85)).toMatchObject({ value: 'B', gpa: 3.0, passed: true });
    expect(fromPercent('us', 50)).toMatchObject({ value: 'F', passed: false });
    expect(fromPercent('de', 100).value).toBe(1.0);
    expect(fromPercent('de', 50).value).toBe(4.0);
    expect(fromPercent('de', 49)).toMatchObject({ value: 5.0, passed: false, inverted: true });
    expect(fromPercent('fr', 70)).toMatchObject({ value: 14, passed: true });
    expect(fromPercent('ects', 91).value).toBe('A');
    expect(fromPercent('ects', 45).value).toBe('FX');
    expect(fromPercent('it', 100).label).toBe('30 e lode');
    expect(fromPercent('uk', 72).class).toBe('First');
  });
  it('goes back to a percentage and between systems (Germany is inverted)', () => {
    expect(toPercent('br', '7,5')).toBe(75);
    expect(toPercent('de', 1.0)).toBe(100);
    expect(toPercent('de', 4.0)).toBe(50);
    expect(toPercent('br', 12)).toBeNull();
    expect(convertGrade(8.5, 'br', 'de').value).toBe(2.0);
    expect(convertGrade(1.3, 'de', 'br').value).toBeGreaterThan(9);
    expect(convertGrade(16, 'fr', 'us').value).toBe('B-');
    expect(() => convertGrade(1, 'xx', 'br')).toThrow(/unknown grading system/);
    expect(gradeScore(800, 1000, 'fr').value).toBe(16);
    expect(systemForLang('pt-BR')).toBe('br');
    expect(systemForLang('de-AT')).toBe('de');
    expect(GRADE_IDS).toEqual(expect.arrayContaining(['br', 'us', 'de', 'fr', 'ects']));
  });
});

group('statistics of a table', () => {
  it('reads semicolons with decimal commas and runs the tests asked for', () => {
    const csv = 'grupo;nota;horas\nA;7,5;10\nA;8,0;12\nA;6,5;8\nB;5,0;4\nB;6,0;6\nB;5,5;5\n';
    const r = tableStats(csv, { tests: [{ test: 'ttest', column: 'nota', by: 'grupo' }, { test: 'pearson', x: 'horas', y: 'nota' }, { test: 'regression', x: 'horas', y: 'nota' }] });
    expect(r.rows).toBe(6);
    expect(r.decimalComma).toBe(true);
    expect(r.columns).toEqual([{ name: 'grupo', numeric: false }, { name: 'nota', numeric: true }, { name: 'horas', numeric: true }]);
    expect(r.describe.find((d) => d.column === 'nota').mean).toBeCloseTo(6.4167, 3);
    expect(r.tests.map((t) => t.test)).toEqual(['ttest', 'pearson', 'regression']);
    expect(r.tests[0].p).toBeLessThan(0.05);
    expect(r.markdown).toContain('| ');
    expect(() => tableStats(csv, { tests: [{ test: 'ttest', column: 'nada', by: 'grupo' }] })).toThrow(/no column/);
  });
  it('parses quotes and number styles', () => {
    expect(parseTable('a,b\n"x, y",2\n').rows[1]).toEqual(['x, y', '2']);
    expect(cellNumber('1,234.5')).toBe(1234.5);
    expect(cellNumber('1.234,5', true)).toBe(1234.5);
    expect(cellNumber('abc')).toBeNull();
  });
});

group('templates beyond ABNT', () => {
  it('every pack has a bundled citation style and a sane layout', () => {
    const bundled = new Set(BUNDLED.map((b) => b.name));
    for (const p of PACKS) {
      expect(bundled.has(p.citeStyle), `${p.id} ${p.citeStyle}`).toBe(true);
      expect(['abnt', 'apa', 'mla']).toContain(p.base);
      expect(['A4', 'Letter']).toContain(p.layout.page);
    }
    expect(STYLE_PACKS.map((p) => p.id)).toEqual(expect.arrayContaining(['apa7', 'vancouver', 'ieee', 'chicago', 'harvard']));
  });
  it('the layout reaches the PDF: page, font, size and left margin', () => {
    const tpl = normalizeTemplate({ name: 'Minha', from: 'abnt', layout: { margins: { left: 3.5 }, font: 'Arial', size: 11 } });
    expect(tpl.layout).toMatchObject({ page: 'A4', font: 'Helvetica', size: 11, margins: { left: 3.5, top: 3 } });
    const doc = paperDocument(applyTemplate({ ...PAPER }, tpl));
    expect(doc.theme).toMatchObject({ font: 'Helvetica', size: 11, margins: { left: 3.5 } });
    const pdf = Buffer.from(paperPdf(applyTemplate({ ...PAPER }, { ...tpl, base: 'apa' })).bytes).toString('latin1');
    expect(pdf).toMatch(/\/BaseFont \/Helvetica/);
    expect(pdf).toMatch(/\/MediaBox \[0 0 595\.28 841\.89\]/);
  });
  it('bounds what a person types and lists missing cover fields', () => {
    const t = normalizeTemplate({ name: 'X', layout: { margins: { top: 40 }, size: 3, lineSpacing: 9 }, cover: ['institution', 'evil'], grades: 'zz' });
    expect(t.layout.margins.top).toBe(6);
    expect(t.layout.size).toBe(9);
    expect(t.layout.lineSpacing).toBe(3);
    expect(t.cover).toEqual(['institution']);
    expect(t.grades).toBe('br');
    expect(() => normalizeTemplate({})).toThrow(/name/);
    expect(missingCover({ institution: '' }, t)).toEqual(['institution']);
  });
  it('journal checks count abstract words and keywords', () => {
    const j = PACKS.find((p) => p.id === 'ieee-access');
    expect(journalChecks({ abstract: { text: 'w '.repeat(300), keywords: ['a'] } }, j).checks).toEqual(['abstract_too_long', 'keywords_count']);
    expect(journalChecks({}, j).checks).toEqual(['no_abstract', 'keywords_count']);
  });
});

group('study commands for templates, journals, statistics and grades', () => {
  it('saves "minha universidade", reuses it for a paper and removes it', async () => {
    env = setup(null);
    const list = await env.run('study.templates');
    expect(list.styles.length).toBeGreaterThanOrEqual(8);
    expect(list.universities.length).toBeGreaterThanOrEqual(5);
    expect(list.grades.length).toBeGreaterThanOrEqual(5);
    const s = await env.run('study.template.save', { template: { name: 'Universidade Exemplo', from: 'abnt', citeStyle: 'ieee', layout: { font: 'Arial', margins: { left: 3.5 } }, cover: ['institution', 'program'], defaults: { institution: 'UEX' } } });
    expect(s.template.id).toMatch(/^u-universidade-exemplo-/);
    expect(s.template.citeStyle).toBe('ieee');
    await expect(env.run('study.template.save', { template: { name: 'Y', citeStyle: 'not-a-style-at-all' } })).rejects.toThrow(/unknown citation style/);
    const r = await env.run('study.paper', { paper: PAPER, template: s.template.id, formats: ['pdf'] });
    expect(r.missingCover).toEqual(['program']);
    const pdf = env.download(r.files[0].url).body;
    expect(checkPdf(pdf).ok).toBe(true);
    expect(Buffer.from(pdf).toString('latin1')).toMatch(/\/BaseFont \/Helvetica/);
    expect(checkPdf(pdf).text).toContain('UEX');
    const p = await env.run('study.project.create', { title: 'Tese', kind: 'tese', template: s.template.id });
    expect(p.project).toMatchObject({ template: s.template.id, style: 'abnt', citeStyle: 'ieee', institution: 'UEX' });
    expect((await env.run('study.template.remove', { id: s.template.id })).removed).toBe(1);
    await expect(env.run('study.paper', { paper: PAPER, template: s.template.id })).rejects.toThrow(/no template/);
  });
  it('formats an article for a journal and grades in other scales', async () => {
    env = setup(() => ({ text: '', json: { competencias: [1, 2, 3, 4, 5].map((n) => ({ n, score: 160 })) } }));
    const j = await env.run('study.journal', { paper: { ...PAPER, abstract: { text: 'palavra '.repeat(120), keywords: ['a', 'b', 'c'] } }, journal: 'IEEE Access', formats: ['pdf', 'docx'] });
    expect(j.journal).toMatchObject({ id: 'ieee-access', citeStyle: 'ieee' });
    expect(j.checks).toEqual([]);
    expect(j.files.map((f) => f.name)).toEqual([expect.stringMatching(/\.pdf$/), expect.stringMatching(/\.docx$/)]);
    expect(checkPdf(env.download(j.files[0].url).body).text).toContain('[1]');
    const st = await env.run('study.stats', { csv: 'x,y\n1,2\n2,4\n3,6.5\n4,8\n', tests: [{ test: 'pearson', x: 'x', y: 'y' }] });
    expect(st.tests[0].result.r).toBeGreaterThan(0.99);
    const e = await env.run('study.essay', { text: 'Uma frase de redacao com palavras bastantes para contar linhas. '.repeat(25), gradeSystem: 'de' });
    expect(e.competencias).toHaveLength(5);
    expect(e.total).toBe(800);
    expect(e.grade).toMatchObject({ system: 'de', value: 2.3, passed: true });
    expect(await env.run('study.grade.convert', { value: 'A', from: 'us', to: 'br' })).toMatchObject({ system: 'br', passed: true });
  });
});
