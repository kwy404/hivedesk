import { describe as group, it, expect } from 'vitest';
import { quizMessages, quizSchema, normalizeQuiz, gradeQuiz, estimateTheta, itemParams, p3pl, triScore, difficultyMix, assembleSimulado, examMinutes, quizMarkdown, BANCA_IDS } from '../../src/study/quiz.js';

const raw = {
  questions: [
    { stem: 'Quanto é 2+2?', options: ['A) 3', 'B) 4', 'C) 5', 'D) 6', 'E) 7'], answer: 'B', explanation: 'Soma.', difficulty: 1, subject: 'Matemática' },
    { stem: 'Derivada de x^2?', options: ['x', '2x', 'x^2', '2', '0'], answer: '(B)', explanation: 'Regra da potência.', difficulty: 3, subject: 'Matemática' },
    { stem: 'Sem opções', answer: 'A', difficulty: 2 },
    { stem: 'Letra fora', options: ['a', 'b', 'c', 'd', 'e'], answer: 'H', difficulty: 2 },
    { stem: 'Função da mitocôndria?', options: ['Respiração celular', 'Fotossíntese', 'Digestão', 'Excreção', 'Divisão'], answer: 'A', explanation: '', difficulty: 5, subject: 'Biologia' }
  ]
};

group('generation', () => {
  it('asks in the banca style with the difficulty mix and a schema', () => {
    const m = quizMessages({ topic: 'Direito Administrativo', n: 10, banca: 'cebraspe', lang: 'Portuguese' });
    expect(m[0].content).toContain('CERTO or ERRADO');
    expect(m[1].content).toContain('Difficulty counts (1 to 5): 1, 2, 4, 2, 1');
    expect(quizSchema('cebraspe').properties.questions.items.required).not.toContain('options');
    expect(quizSchema('oab').properties.questions.items.properties.options.minItems).toBe(4);
    expect(difficultyMix(45).reduce((a, b) => a + b)).toBe(45);
    expect(BANCA_IDS).toEqual(expect.arrayContaining(['enem', 'cebraspe', 'fgv', 'fcc', 'vunesp', 'oab']));
  });
  it('keeps valid questions only and strips option letters', () => {
    const { questions, dropped } = normalizeQuiz(raw, { banca: 'enem' });
    expect(dropped).toBe(2);
    expect(questions.length).toBe(3);
    expect(questions[0].options[0]).toBe('3');
    expect(questions[1].answer).toBe('B');
    expect(questions[2]).toMatchObject({ a: 1.2, b: 2, c: 0.2 });
    const judge = normalizeQuiz({ questions: [{ stem: 'O ato é vinculado.', answer: 'Errado', difficulty: 3 }, { stem: 'x', answer: '?' }] }, { banca: 'cebraspe' });
    expect(judge.questions[0].answer).toBe('E');
    expect(judge.dropped).toBe(1);
  });
});

group('grading', () => {
  it('Cebraspe: a wrong judgment cancels a right one', () => {
    const qs = normalizeQuiz({ questions: ['C', 'E', 'C', 'E'].map((a, i) => ({ stem: `item ${i}`, answer: a, difficulty: 3 })) }, { banca: 'cebraspe' }).questions;
    const g = gradeQuiz(qs, ['C', 'C', 'C', ''], { banca: 'cebraspe' });
    expect(g).toMatchObject({ right: 2, wrong: 1, blank: 1, net: 1, percent: 25 });
  });
  it('OAB: 40 of 80 to pass', () => {
    const qs = normalizeQuiz({ questions: Array.from({ length: 80 }, (_, i) => ({ stem: `q${i}`, options: ['a', 'b', 'c', 'd'], answer: 'A', difficulty: 3 })) }, { banca: 'oab' }).questions;
    expect(gradeQuiz(qs, qs.map((_, i) => (i < 40 ? 'A' : 'B'))).passed).toBe(true);
    expect(gradeQuiz(qs, qs.map((_, i) => (i < 39 ? 'A' : 'B'))).passed).toBe(false);
  });
  it('ENEM TRI: coherent answers score higher than the same count of incoherent ones', () => {
    const qs = normalizeQuiz({ questions: [1, 1, 2, 3, 4, 5, 5].map((d, i) => ({ stem: `q${i}`, options: ['a', 'b', 'c', 'd', 'e'], answer: 'A', difficulty: d, subject: 'Matemática' })) }, { banca: 'enem' }).questions;
    const coherent = gradeQuiz(qs, ['A', 'A', 'A', 'B', 'B', 'B', 'B']);
    const lucky = gradeQuiz(qs, ['B', 'B', 'B', 'B', 'A', 'A', 'A']);
    expect(coherent.right).toBe(lucky.right);
    expect(coherent.tri.score).toBeGreaterThan(lucky.tri.score);
    expect(coherent.bySubject['Matemática']).toEqual({ total: 7, right: 3 });
  });
  it('3PL basics', () => {
    const it3 = itemParams(3, 5);
    expect(p3pl(0, it3)).toBeCloseTo(0.6, 5);
    expect(p3pl(-10, it3)).toBeCloseTo(0.2, 3);
    expect(estimateTheta([], []).theta).toBeCloseTo(0, 5);
    expect(triScore(1)).toBe(600);
    const all = estimateTheta([itemParams(5), itemParams(5), itemParams(5)], [true, true, true]);
    expect(all.theta).toBeGreaterThan(0.5);
  });
});

group('simulado', () => {
  it('assembles a bell shaped simulado from a bank and renders an answer key', () => {
    const bank = [];
    for (let d = 1; d <= 5; d++) for (let i = 0; i < 10; i++) bank.push({ id: `${d}-${i}`, stem: 's', options: ['a', 'b'], answer: 'A', difficulty: d, subject: i % 2 ? 'Física' : 'Química' });
    const s = assembleSimulado(bank, { n: 20, seed: 7 });
    expect(s.length).toBe(20);
    expect(s.filter((q) => q.difficulty === 3).length).toBe(6);
    expect(assembleSimulado(bank, { n: 5, subjects: ['Física'] }).every((q) => q.subject === 'Física')).toBe(true);
    expect(examMinutes('enem', 45)).toBe(135);
    const md = quizMarkdown(normalizeQuiz(raw).questions, { lang: 'pt-BR' });
    expect(md).toContain('A) 3');
    expect(md).toContain('## Gabarito');
  });
});
