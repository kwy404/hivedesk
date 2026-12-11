// Long-term memory, style learning and learning from feedback.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectMemory, styleSignals, editSignals, styleLines, createProfile } from '../../src/learn/profile.js';
import { createFeedback } from '../../src/learn/feedback.js';

describe('memory requests', () => {
  it('finds explicit requests to remember or forget in several languages', () => {
    expect(detectMemory('lembre que eu sou vegetariano')).toEqual({ op: 'add', text: 'eu sou vegetariano', kind: 'fact' });
    expect(detectMemory('Não esqueça que meu aniversário é 3 de maio.')).toEqual({ op: 'add', text: 'meu aniversário é 3 de maio', kind: 'fact' });
    expect(detectMemory('remember that I prefer metric units')).toMatchObject({ op: 'add', kind: 'preference' });
    expect(detectMemory('prefiro respostas curtas e sem emoji')).toEqual({ op: 'add', text: 'prefiro respostas curtas e sem emoji', kind: 'preference' });
    expect(detectMemory('meu nome é Ana')).toMatchObject({ op: 'add', kind: 'preference' });
    expect(detectMemory('esqueça que eu moro em Lisboa')).toEqual({ op: 'forget', text: 'eu moro em Lisboa' });
    expect(detectMemory('recuerda que vivo en Madrid')).toMatchObject({ op: 'add', text: 'vivo en Madrid' });
    expect(detectMemory('qual a capital da franca?')).toBeNull();
    expect(detectMemory('lembre que\nlinha dois')).toBeNull();
  });

  it('reads style requests and the style of edits', () => {
    expect(styleSignals('pode ser mais curto? sem enrolação')).toEqual([['length', 'short']]);
    expect(styleSignals('explica mais detalhado e em tópicos')).toEqual([['length', 'long'], ['format', 'lists']]);
    expect(styleSignals('faz um resumo do texto')).toEqual([]);
    expect(editSignals('x'.repeat(500), 'x'.repeat(200))).toEqual([['length', 'short']]);
    expect(editSignals('- a\n- b\n- c\n' + 'y'.repeat(50), 'a, b and c')).toEqual([['format', 'prose']]);
    expect(styleLines({ tone: 'formal', length: 'short' })).toHaveLength(2);
  });
});

describe('profile', () => {
  it('adds, edits, forgets and lists memories, and gives the prompt lines', () => {
    let t = 1;
    const p = createProfile({ file: null, now: () => t++ });
    const a = p.add({ text: 'Mora em Lisboa', kind: 'fact' });
    p.add({ text: 'mora em lisboa' });
    expect(p.list()).toHaveLength(1);
    p.update(a.id, { text: 'Mora no Porto' });
    p.add({ text: 'Prefere respostas curtas', kind: 'preference' });
    const lines = p.forPrompt('onde eu moro?');
    expect(lines.text).toContain('- Mora no Porto');
    expect(lines.memories).toHaveLength(2);
    expect(p.forget('eu moro no porto')?.text).toBe('Mora no Porto');
    expect(p.forget('algo que nunca disse')).toBeNull();
    expect(() => p.update('nope', { text: 'x' })).toThrow(/does not exist/);
    expect(() => p.add({ text: '   ' })).toThrow();
  });

  it('learns a style after repeated signals, never over a choice made by hand, and persists', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-prof-'));
    const file = path.join(dir, 'profile.json');
    const p = createProfile({ file });
    expect(p.learn([['length', 'short']])).toEqual([]);
    p.learn([['length', 'short']]);
    expect(p.learn([['length', 'short']])).toEqual(['length']);
    expect(p.style().length).toBe('short');
    expect(p.styleSource().length).toBe('learned');
    p.setStyle({ tone: 'formal' });
    for (let i = 0; i < 6; i++) p.learn([['tone', 'friendly']]);
    expect(p.style().tone).toBe('formal');
    expect(p.styleSource().tone).toBe('you');
    expect(() => p.setStyle({ tone: 'angry' })).toThrow();
    const q = createProfile({ file });
    expect(q.style()).toMatchObject({ tone: 'formal', length: 'short' });
    expect(q.forPrompt('').text).toContain('formal');
    p.setStyle({ tone: 'auto' });
    expect(p.style().tone).toBe('friendly');
    p.clear('style');
    expect(p.style()).toEqual({ tone: 'auto', length: 'auto', format: 'auto', level: 'auto' });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('feedback', () => {
  it('turns thumbs and edits into retrieved guidance for similar requests', () => {
    let t = 1;
    const fb = createFeedback({ file: null, now: () => t++ });
    fb.record({ msgId: 'm1', prompt: 'escreva um email para meu chefe pedindo folga', answer: 'Prezado chefe, ...', rating: 1 });
    fb.record({ msgId: 'm2', prompt: 'receita de bolo de chocolate', answer: 'Uma receita longa...', rating: -1, note: 'muito longa' });
    fb.record({ msgId: 'm3', prompt: 'email para o professor pedindo prazo', answer: 'Caro professor, venho por meio deste...', edited: 'Oi professor, posso entregar sexta?' });
    expect(fb.stats()).toEqual({ total: 3, up: 1, down: 1, edits: 1 });
    const g = fb.guidance('escreve um email pro professor pedindo mais prazo');
    expect(g.ids[0]).toBe(fb.list().find((e) => e.msgId === 'm3').id);
    expect(g.text).toContain('Oi professor, posso entregar sexta?');
    expect(fb.guidance('bolo de chocolate facil').text).toContain('muito longa');
    expect(fb.guidance('teorema de pitagoras').text).toBe('');
    // Rated again replaces; rating 0 takes it back.
    fb.record({ msgId: 'm1', prompt: 'escreva um email para meu chefe pedindo folga', answer: 'Prezado chefe, ...', rating: -1 });
    expect(fb.size).toBe(3);
    expect(fb.record({ msgId: 'm1', prompt: 'p', answer: 'a', rating: 0 })).toBeNull();
    expect(fb.size).toBe(2);
    expect(fb.approved()).toEqual([{ id: expect.any(String), prompt: 'email para o professor pedindo prazo', answer: 'Oi professor, posso entregar sexta?' }]);
    expect(() => fb.record({ prompt: '', answer: 'x', rating: 1 })).toThrow();
  });

  it('persists and clears', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-fb-'));
    const file = path.join(dir, 'feedback.json');
    createFeedback({ file }).record({ prompt: 'resumo de fotossintese', answer: 'A fotossintese...', rating: 1 });
    const b = createFeedback({ file });
    expect(b.similar('fotossintese resumo')).toHaveLength(1);
    b.clear();
    expect(createFeedback({ file }).size).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
