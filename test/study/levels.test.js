import { describe as group, it, expect } from 'vitest';
import { LEVELS, LEVEL_IDS, CEFR_LEVELS, BNCC, levelPrompt, inferLevel, inferCefr, editalMessages, editalSubjects, PROFESSOR_LINES } from '../../src/study/levels.js';

group('study levels', () => {
  it('covers every study level from fundamental to doutorado, exams and languages', () => {
    for (const id of ['fundamental1', 'fundamental2', 'medio', 'enem', 'vestibular', 'concurso', 'oab', 'profissional', 'tecnico', 'graduacao', 'mestrado', 'doutorado', 'idiomas', 'autodidata']) {
      expect(LEVEL_IDS).toContain(id);
      expect(LEVELS[id].lines.length).toBeGreaterThan(0);
    }
    expect(CEFR_LEVELS).toEqual(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
    expect(BNCC.medio).toContain('Matemática');
  });
  it('builds the prompt with level, CEFR, banca and the Socratic mode', () => {
    const p = levelPrompt({ level: 'idiomas', cefr: 'B2', target: 'Spanish' });
    expect(p).toMatch(/Spanish/);
    expect(p).toMatch(/B2/);
    const c = levelPrompt({ level: 'concurso', banca: 'Cebraspe', professor: true });
    expect(c).toMatch(/Banca: Cebraspe/);
    expect(c).toContain(PROFESSOR_LINES[0]);
    expect(levelPrompt({})).toBe('');
  });
  it('infers the level and the CEFR level from a message', () => {
    expect(inferLevel('Estou fazendo minha dissertação de mestrado')).toBe('mestrado');
    expect(inferLevel('vou prestar o exame de ordem')).toBe('oab');
    expect(inferLevel('questões estilo Cebraspe para o concurso')).toBe('concurso');
    expect(inferLevel('Simulado do ENEM')).toBe('enem');
    expect(inferLevel('sou do 8o ano')).toBe('fundamental2');
    expect(inferLevel('hello')).toBe(null);
    expect(inferCefr('quero praticar no nivel b1')).toBe('B1');
    expect(inferCefr('nada')).toBe(null);
  });
  it('turns an edital breakdown into weighted planner subjects', () => {
    const msgs = editalMessages('Conteudo programatico...');
    expect(msgs[0].role).toBe('system');
    const subs = editalSubjects({ subjects: [{ name: 'Portugues', questions: 10, topics: ['crase'] }, { name: 'Direito Constitucional', questions: 20, weight: 2, topics: ['art. 5'], laws: ['CF/88'] }, { topics: [] }] });
    expect(subs.map((s) => s.name)).toEqual(['Direito Constitucional', 'Portugues']);
    expect(subs[0].weight).toBe(40);
    expect(subs[0].laws).toEqual(['CF/88']);
  });
});
