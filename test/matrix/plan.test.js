import { describe, it, expect } from 'vitest';
import { cleanPlan, fallbackPlan, makePlan, parseJsonLoose, safeFileName, guessRole } from '../../src/matrix/plan.js';
import { runStep, stepSystem } from '../../src/matrix/agent.js';

describe('plan', () => {
  it('parses JSON in a fence or with text around it', () => {
    expect(parseJsonLoose('Here:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('ok {"a":"}{","b":{"c":2}} trailing')).toEqual({ a: '}{', b: { c: 2 } });
    expect(parseJsonLoose('no json')).toBeNull();
  });
  it('cleans roles, ids, needs (no cycles or unknown ids) and file names', () => {
    const p = cleanPlan({ title: 'T', steps: [
      { id: 'a', title: 'Pesquisar precos', role: 'RESEARCHER', task: 'x', needs: ['c'] },
      { id: 'b', title: 'Escrever', role: 'poet', task: 'y', needs: ['a', 'a', 'zz'], file: '../../etc/passwd.md' },
      { id: 'b', title: 'Revisar o texto', task: 'z', needs: ['b'] },
      { title: '' }
    ] });
    expect(p.steps.map((s) => [s.id, s.role, s.needs])).toEqual([['a', 'researcher', []], ['b', 'writer', ['a']], ['s3x', 'reviewer', ['b']]]);
    expect(p.steps[1].file).toBe('passwd.md');
    expect(safeFileName('no-extension')).toBe('');
    expect(cleanPlan({ steps: [] })).toBeNull();
  });
  it('guesses roles and builds a fallback plan', () => {
    expect(guessRole('cria o site da padaria')).toBe('coder');
    expect(fallbackPlan('cria e publica meu site').steps[1].role).toBe('coder');
    expect(fallbackPlan('relatorio de mercado').steps.map((s) => s.role)).toEqual(['researcher', 'writer', 'reviewer']);
  });
  it('asks the model and falls back when it answers nonsense', async () => {
    const good = await makePlan({ goal: 'g', turn: async () => ({ text: '{"title":"Plano","steps":[{"id":"s1","title":"A","role":"writer","task":"t"}]}' }) });
    expect(good).toMatchObject({ title: 'Plano', fallback: false });
    const bad = await makePlan({ goal: 'organiza meu semestre', turn: async () => ({ text: 'sorry' }) });
    expect(bad.fallback).toBe(true);
    expect(bad.steps).toHaveLength(3);
  });
});

describe('one sub-agent step', () => {
  const step = { id: 's1', title: 'Pesquisar', role: 'researcher', task: 'find prices', needs: [], file: 'precos.md' };
  it('calls a tool, then finishes with a file', async () => {
    const answers = [
      { action: 'tool', tool: 'web__search', args: { q: 'passagem recife' }, say: 'Searching' },
      { action: 'finish', result: 'Prices: R$ 500' }
    ];
    const seen = [];
    const r = await runStep({
      goal: 'g', step, turn: async (messages) => { seen.push(messages.length); return { text: JSON.stringify(answers.shift()), promptTokens: 10, completionTokens: 5 }; },
      tools: [{ id: 'web__search', description: 'search', mode: 'free' }],
      callTool: async (id, args) => ({ ok: true, text: `results for ${args.q}` })
    });
    expect(r).toMatchObject({ output: 'Prices: R$ 500', turns: 2, toolCalls: 1, tokens: 30 });
    expect(r.files).toEqual([{ name: 'precos.md', content: 'Prices: R$ 500' }]);
    expect(seen).toEqual([2, 4]);
  });
  it('tells the model about unknown tools and a refusal, and forces a finish on the last turn', async () => {
    const msgs = [];
    let n = 0;
    const r = await runStep({
      goal: 'g', step: { ...step, file: '' }, maxTurns: 2,
      turn: async (messages) => { msgs.push(messages[messages.length - 1].content); n++; return { text: n < 3 ? JSON.stringify({ action: 'tool', tool: n === 1 ? 'nope' : 'x__send', args: {} }) : '{"action":"finish","result":"done anyway"}' }; },
      tools: [{ id: 'x__send', description: 'send', mode: 'ask' }],
      callTool: async () => ({ ok: false, refused: true, text: '' })
    });
    expect(msgs[1]).toMatch(/no tool called nope/);
    expect(msgs[2]).toMatch(/finish now/);
    expect(r.output).toBe('done anyway');
  });
  it('takes plain text as the result and reads a reviewer verdict', async () => {
    expect((await runStep({ goal: 'g', step, turn: async () => ({ text: 'Just text' }) })).output).toBe('Just text');
    const rv = await runStep({ goal: 'g', step: { ...step, role: 'reviewer', file: '' }, turn: async () => ({ json: { action: 'finish', result: 'fix the intro', verdict: 'revise' }, text: '' }) });
    expect(rv).toMatchObject({ verdict: 'revise', files: [] });
  });
  it('the prompt lists the tools and the screen action only when available', () => {
    const s = stepSystem({ role: 'coder', tools: [{ id: 'a__b', description: 'does b', mode: 'ask' }], computer: true });
    expect(s).toMatch(/a__b: does b \(the person is asked first\)/);
    expect(s).toMatch(/"action":"computer"/);
    expect(stepSystem({ role: 'writer' })).not.toMatch(/computer/);
  });
});
