// The effort plan (ui/chat/effort.js through src/chat/effort.js): pure decisions, table tested.
import { describe, it, expect } from 'vitest';
import { planTurn, classify, nextEffort, normalizeEffort, EFFORTS, describePlan } from '../../src/chat/effort.js';

describe('difficulty classifier', () => {
  it.each([
    ['oi', 'easy'],
    ['obrigado!', 'easy'],
    ['qual a capital da franca?', 'easy'],
    ['quanto e 15% de 80?', 'medium'],
    ['explique a fotossintese para uma crianca', 'easy'],
    ['explique passo a passo como resolver a equacao 2x^2 + 3x - 5 = 0', 'hard'],
    ['meu codigo python da Traceback quando chamo def soma(a, b): return a + b, como faco debug?', 'hard'],
    ['prove que a raiz de 2 e irracional', 'hard'],
    ['escreva um email curto pedindo folga amanha', 'easy'],
    ['faz um trabalho completo de biologia sobre celula com 1500 palavras', 'medium'],
  ])('%s -> %s', (text, level) => {
    expect(classify(text).level).toBe(level);
  });

  it('keeps a short follow up in a hard thread hard', () => {
    const history = [{ role: 'user', content: 'demonstre o teorema de pitagoras passo a passo' }, { role: 'assistant', content: '...' }];
    expect(classify('e por que?', { history }).signals).toContain('hard_thread');
  });

  it('counts attachments and study tasks', () => {
    expect(classify('resolve', { task: 'solve' }).score).toBeGreaterThan(classify('resolve').score);
    expect(classify('resuma isso', { attachments: 1 }).signals).toContain('attachments');
  });
});

describe('effort plan', () => {
  it('fixed efforts map to the table: model, reasoning and budget, tools, self-check, rounds', () => {
    const f = planTurn({ effort: 'fast', text: 'explique passo a passo a prova' });
    expect(f).toMatchObject({ effort: 'fast', model: 'small', reasoning: false, budget: 0, tools: false, selfCheck: false, verify: 0 });
    const b = planTurn({ effort: 'balanced', text: 'oi' });
    expect(b).toMatchObject({ effort: 'balanced', model: 'large', reasoning: false, tools: true, selfCheck: false, verify: 0 });
    const t = planTurn({ effort: 'think', text: 'oi', ctx: 32768 });
    expect(t).toMatchObject({ effort: 'think', model: 'large', reasoning: true, budget: 2048, tools: true, selfCheck: true, verify: 1 });
    const m = planTurn({ effort: 'max', text: 'oi', ctx: 32768 });
    expect(m).toMatchObject({ effort: 'max', reasoning: true, budget: 8192, selfCheck: true, verify: 2 });
  });

  it('auto decides by difficulty and never picks max', () => {
    expect(planTurn({ effort: 'auto', text: 'oi' })).toMatchObject({ requested: 'auto', effort: 'fast', difficulty: 'easy' });
    expect(planTurn({ effort: 'auto', text: 'explique como funciona a fotossintese e escreva uma lista de exemplos com detalhes' }).effort).toBe('balanced');
    expect(planTurn({ effort: 'auto', text: 'explique passo a passo a derivada de x^3 * sen(x)' }).effort).toBe('think');
    for (const text of ['oi', 'prove o teorema de fermat para n=3 passo a passo com toda a logica e justifique cada passo da demonstracao matematica']) {
      expect(planTurn({ effort: 'auto', text }).effort).not.toBe('max');
    }
  });

  it('turns tools on for an easy sum in auto and for current facts', () => {
    expect(planTurn({ effort: 'auto', text: 'quanto e 1234 * 5678?' }).tools).toBe(true);
    expect(planTurn({ effort: 'auto', text: 'qual o preco do dolar hoje' }).tools).toBe(true);
    expect(planTurn({ effort: 'fast', text: 'qual o preco do dolar hoje' }).tools).toBe(false);
  });

  it('adapts to the machine: no large model, a model that cannot think', () => {
    expect(planTurn({ effort: 'think', models: { large: false } })).toMatchObject({ model: 'small', reasoning: true });
    const p = planTurn({ effort: 'max', models: { thinking: false } });
    expect(p).toMatchObject({ reasoning: false, budget: 0 });
    expect(p.reasons).toContain('model_cannot_think');
  });

  it('fits the context window: answer plus thinking within half of it', () => {
    const p = planTurn({ effort: 'max', text: 'x', ctx: 4096 });
    expect(p.budget + p.maxTokens).toBeLessThanOrEqual(2048 + 256);
    expect(p.budget).toBeLessThanOrEqual(1024);
    expect(planTurn({ effort: 'balanced', maxTokens: 300 }).maxTokens).toBe(300);
  });

  it('routes code to the code profile and thinking to the think profile', () => {
    expect(planTurn({ effort: 'balanced', text: 'escreva uma funcao em python que ordena uma lista' }).profile).toBe('code');
    expect(planTurn({ effort: 'think', text: 'qual o sentido da vida?' }).profile).toBe('think');
    expect(planTurn({ effort: 'fast', text: 'oi' }).profile).toBe('chat');
  });

  it('cycles and normalizes', () => {
    expect(EFFORTS).toEqual(['auto', 'fast', 'balanced', 'think', 'max']);
    expect(nextEffort('max')).toBe('auto');
    expect(nextEffort('auto')).toBe('fast');
    expect(nextEffort('auto', -1)).toBe('max');
    expect(normalizeEffort('nope')).toBe('auto');
    expect(describePlan(planTurn({ effort: 'think', ctx: 32768 }))).toBe('think, large, thinking 2048, tools, check x1');
  });
});
