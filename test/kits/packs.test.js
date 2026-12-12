import { describe as group, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loadPacks, BUNDLED_DIR } from '../../src/kits/store.js';
import { validatePack, packSummary, packName, CATEGORIES } from '../../src/kits/schema.js';
import { TOOLS, runTool, toolSpec } from '../../src/kits/tools/index.js';
import { BANCA_IDS } from '../../src/study/quiz.js';

// Every field the owner asked for has a bundled pack.
const FIELDS = [
  'medicina', 'biomedicina', 'enfermagem', 'odontologia', 'farmacia', 'nutricao', 'fisioterapia', 'psicologia', 'veterinaria',
  'biologia', 'quimica', 'fisica', 'matematica', 'estatistica', 'direito',
  'engenharia-civil', 'engenharia-mecanica', 'engenharia-eletrica', 'engenharia-producao', 'engenharia-computacao',
  'arquitetura', 'contabilidade', 'administracao', 'economia', 'marketing', 'filosofia', 'sociologia', 'historia', 'geografia',
  'letras', 'pedagogia', 'artes-musica', 'jornalismo', 'relacoes-internacionais', 'computacao', 'idiomas'
];
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const HEALTH = ['medicina', 'biomedicina', 'enfermagem', 'odontologia', 'farmacia', 'nutricao', 'fisioterapia', 'psicologia', 'veterinaria'];

// One sample input per field id, enough for every calculator to run.
const SAMPLE = {
  weight: 70, height: 175, age: 60, creatinine: 1, sex: 'male', eye: '4', verbal: '5', motor: '6', mgPerKg: 10, maxDose: 1000,
  concentration: 50, perDay: 3, activity: 'moderate', quantity: 'length', value: 1, from: 'm', to: 'cm', voltage: 12, current: 2,
  load: 10, span: 5, modulus: 200, inertia: 8000, force: 10, area: 10, allowable: 250, principal: 1000, rate: 1, periods: 12,
  deposit: 0, system: 'price', flows: '-1000, 300, 400, 500', fixed: 1000, price: 50, variable: 30, cost: 30, formula: 'H2O', mass: 18,
  c1: 1, v1: 10, c2: 0.5, data: '1 2 3 4 5', groupA: '1 2 3 4 5', groupB: '2 3 4 5 6', x: '1 2 3 4 5', y: '2 4 6 8 10'
};

const { packs, problems } = loadPacks(BUNDLED_DIR);
const byId = Object.fromEntries(packs.map((p) => [p.id, p]));

group('bundled knowledge kits', () => {
  it('every pack file loads and validates, with no problems', () => {
    expect(problems).toEqual([]);
    const files = fs.readdirSync(BUNDLED_DIR).filter((f) => f.endsWith('.json'));
    expect(packs.length).toBe(files.length);
  });

  it('has a pack for every field of the goal', () => {
    for (const id of FIELDS) expect(byId[id], id).toBeTruthy();
    expect(packs.length).toBeGreaterThanOrEqual(FIELDS.length);
  });

  it.each(FIELDS)('%s: names in 10 locales, prompts, exams, glossary, small file', (id) => {
    const p = byId[id];
    for (const l of LOCALES) expect(p.names[l], `${id} ${l}`).toBeTruthy();
    expect(p.summary['pt-BR']).toBeTruthy();
    expect(p.summary.en).toBeTruthy();
    expect(CATEGORIES).toContain(p.category);
    expect(p.system.length).toBeGreaterThan(200);
    expect(p.prompts.length).toBeGreaterThanOrEqual(5);
    expect(p.exams.length).toBeGreaterThanOrEqual(1);
    for (const e of p.exams) expect(BANCA_IDS).toContain(e.banca);
    expect(p.templates.length).toBeGreaterThanOrEqual(1);
    expect(p.glossary.length).toBeGreaterThanOrEqual(8);
    for (const t of p.tools) expect(TOOLS[t], `${id} tool ${t}`).toBeTruthy();
    const size = fs.statSync(path.join(BUNDLED_DIR, `${id}.json`)).size;
    expect(size).toBeLessThan(8 * 1024);
    // Valid twice: normalizing is stable.
    expect(validatePack(p).ok).toBe(true);
    expect(packName(p, 'ja')).toBe(p.names.ja);
    expect(packSummary(p).id).toBe(id);
  });

  it('health and law packs carry the study note, the others none', () => {
    for (const id of HEALTH) expect(byId[id].note, id).toBe('health');
    expect(byId.direito.note).toBe('law');
    for (const id of FIELDS) if (!HEALTH.includes(id) && id !== 'direito') expect(byId[id].note, id).toBe(null);
  });

  it('Medicina: residency styles, the clinical case simulator, open anatomy sources and the calculators', () => {
    const m = byId.medicina;
    const exams = m.exams.map((e) => e.name).join(' ');
    for (const n of ['ENARE', 'USP', 'Unifesp', 'SUS-SP']) expect(exams).toContain(n);
    const caso = m.flows.find((f) => f.id === 'caso-clinico');
    expect(caso.steps.join(' ')).toMatch(/Anamnese.*Exame físico.*diferenciais/);
    for (const l of m.links) {
      expect(l.url).toMatch(/^https:\/\//);
      expect(l.license).toMatch(/CC BY|Domínio público/);
    }
    for (const t of ['bmi', 'crcl', 'glasgow', 'chads', 'dose']) expect(m.tools).toContain(t);
  });

  it('Direito: OAB, petition templates, lei seca drills and the web search for current law', () => {
    const d = byId.direito;
    expect(d.exams.some((e) => e.banca === 'oab')).toBe(true);
    expect(d.templates.map((t) => t.id)).toEqual(expect.arrayContaining(['peticao-inicial', 'contestacao', 'apelacao']));
    expect(d.flows.some((f) => f.id === 'lei-seca')).toBe(true);
    expect(new RegExp(d.web.when, 'i').test('Qual a súmula vigente do STJ?')).toBe(true);
  });

  it('Engineering packs have unit conversion and cite NBR norms by name only', () => {
    for (const id of ['engenharia-civil', 'engenharia-mecanica', 'engenharia-eletrica', 'engenharia-producao', 'engenharia-computacao']) {
      expect(byId[id].category).toBe('exatas');
    }
    expect(byId['engenharia-civil'].tools).toEqual(expect.arrayContaining(['units', 'beam']));
    expect(byId['engenharia-eletrica'].tools).toContain('ohm');
    expect(byId['engenharia-civil'].system).toMatch(/NBR \d+/);
  });

  it('Idiomas covers TOEFL, IELTS, DELE and DELF', () => {
    const names = byId.idiomas.exams.map((e) => e.name).join(' ');
    for (const n of ['TOEFL', 'IELTS', 'DELE', 'DELF']) expect(names).toContain(n);
  });

  it('every tool a pack names computes on sample input', () => {
    const used = new Set(packs.flatMap((p) => p.tools));
    expect(used.size).toBeGreaterThan(10);
    for (const id of used) {
      const spec = toolSpec(id);
      const input = {};
      for (const f of spec.fields) {
        if (SAMPLE[f.id] != null) input[f.id] = SAMPLE[f.id];
        else if (!f.optional) input[f.id] = f.type === 'bool' ? false : f.options?.[0];
      }
      const r = runTool(id, input);
      expect(r.values.length, id).toBeGreaterThan(0);
      for (const v of r.values) expect(Number.isFinite(v.value), `${id}.${v.id}`).toBe(true);
    }
  });

  it('pack text has no dash or emoji characters', () => {
    const bad = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]|\\p{Emoji_Presentation}`, 'u');
    for (const f of fs.readdirSync(BUNDLED_DIR)) expect(bad.test(fs.readFileSync(path.join(BUNDLED_DIR, f), 'utf8')), f).toBe(false);
  });
});
