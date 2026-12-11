import { describe as group, it, expect } from 'vitest';
import { analyzeEssay, estimateLines, essayMessages, finishGrade, gradeEssay, gradeMarkdown, snap, rubricMessages, ESSAY_SCHEMA } from '../../src/study/essay.js';

const P1 = 'Segundo a Constituição Federal de 1988, a educação é direito de todos. No entanto, a evasão escolar ainda atinge milhões de jovens brasileiros, o que revela um problema estrutural. Nesse sentido, convém analisar as causas econômicas e sociais desse cenário.';
const P2 = 'Em primeiro lugar, a desigualdade de renda obriga muitos estudantes a trabalhar cedo. De acordo com o IBGE, grande parte dos jovens que abandonam a escola o faz para ajudar a família. Dessa forma, a escola perde espaço para a sobrevivência imediata.';
const P3 = 'Além disso, a falta de infraestrutura e de professores valorizados torna o ensino pouco atrativo. Para o sociólogo Durkheim, a escola é o espaço de socialização. Contudo, quando ela falha, o jovem não se reconhece nesse ambiente, o que agrava a evasão.';
const P4 = 'Portanto, o Ministério da Educação deve criar um programa de bolsas de permanência, por meio de parcerias com as prefeituras, a fim de que os jovens não precisem abandonar os estudos, ou seja, para garantir renda mínima às famílias mais pobres.';
const ESSAY = [P1, P2, P3, P4].join('\n\n');

group('local checks', () => {
  it('counts lines, paragraphs, connectives, repertoire and the 5 elements of the proposal', () => {
    const c = analyzeEssay(ESSAY, { theme: 'Os desafios da evasão escolar no Brasil' });
    expect(c.paragraphs).toBe(4);
    expect(c.lines).toBeGreaterThanOrEqual(12);
    expect(c.connectives).toEqual(expect.arrayContaining(['no entanto', 'alem disso', 'portanto', 'dessa forma']));
    expect(c.proposal).toEqual({ agent: true, action: true, means: true, purpose: true, detail: true });
    expect(c.elements).toBe(5);
    expect(c.repertoire.length).toBeGreaterThan(1);
    expect(c.zero).toEqual([]);
    expect(c.themeOverlap).toBeGreaterThan(0);
  });
  it('flags short, copied, informal and incomplete essays', () => {
    expect(analyzeEssay('Eu acho que a gente tem que mudar isso.').zero).toContain('short');
    expect(estimateLines('x'.repeat(140))).toBe(2);
    const copy = analyzeEssay(ESSAY, { motivating: ESSAY });
    expect(copy.zero).toContain('copied');
    const weak = analyzeEssay([P1, P2, 'Eu acho que tá difícil pra todo mundo.\n'.repeat(3)].join('\n\n'));
    expect(weak.notes).toEqual(expect.arrayContaining(['informal', 'proposal_incomplete']));
  });
});

group('model grading', () => {
  it('snaps scores to the grid, recomputes the total and applies zero rules', () => {
    expect(snap(130)).toBe(120);
    expect(snap(199)).toBe(200);
    const checks = analyzeEssay(ESSAY);
    const g = finishGrade({ competencias: [1, 2, 3, 4, 5].map((n) => ({ n, score: n === 5 ? 190 : 150, justification: 'ok', excerpts: ['trecho'] })), weakest: { original: 'a', improved: 'b' } }, checks);
    expect(g.competencias.map((c) => c.score)).toEqual([160, 160, 160, 160, 200]);
    expect(g.total).toBe(840);
    expect(g.weakest.improved).toBe('b');
    const zero = finishGrade({ competencias: [{ n: 1, score: 200 }] }, { ...checks, zero: ['off_topic'] });
    expect(zero.total).toBe(0);
    expect(gradeMarkdown(g)).toContain('## Nota: 840 / 1000');
  });
  it('asks the model with the schema and hints, and skips it for a short text', async () => {
    const calls = [];
    const ask = async (req) => { calls.push(req); return { text: JSON.stringify({ competencias: [1, 2, 3, 4, 5].map((n) => ({ n, score: 120, justification: 'j' })) }) }; };
    const g = await gradeEssay(ask, ESSAY, { theme: 'Evasão escolar' });
    expect(g.total).toBe(600);
    expect(calls[0].schema).toBe(ESSAY_SCHEMA);
    expect(calls[0].messages[1].content).toContain('proposal elements found: agent, action, means, purpose, detail');
    const short = await gradeEssay(ask, 'Texto curto.');
    expect(short.total).toBe(0);
    expect(calls.length).toBe(1);
    expect(essayMessages(ESSAY)[0].content).toContain('C5');
    expect(rubricMessages('x', { kind: 'concurso discursiva', banca: 'Cebraspe' })[0].content).toContain('Cebraspe');
  });
});
