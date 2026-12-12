// Understanding short or sloppy requests in every mode.
import { describe, it, expect } from 'vitest';
import { modeOf, cleanBrief, looksSloppy, understandRequest, requestOf, MODES } from '../../src/understand/index.js';

const briefJson = JSON.stringify({ request: 'Write a school biology paper about the cell for tomorrow', goal: 'a paper', audience: 'teacher', format: 'text', length: '2 pages', style: 'school', constraints: ['due tomorrow'], assumptions: ['high school'] });

describe('modeOf', () => {
  it('maps tasks and files to brief modes', () => {
    expect(modeOf({ task: 'code' })).toBe('dev');
    expect(modeOf({ file: 'docx' })).toBe('files');
    expect(modeOf({ task: 'quiz' })).toBe('study');
    expect(modeOf({})).toBe('chat');
    expect(modeOf({ mode: 'control', task: 'code' })).toBe('control');
    expect(MODES).toEqual(['chat', 'study', 'files', 'image', 'video', 'dev', 'control']);
  });
});

describe('cleanBrief', () => {
  it('keeps known fields, trims and marks as edited', () => {
    const b = cleanBrief({ request: '  a   cell paper ', goal: 'g', evil: 'x', constraints: ['a', 3, ''], question: 'q?' });
    expect(b.request).toBe('a cell paper');
    expect(b.evil).toBeUndefined();
    expect(b.constraints).toEqual(['a']);
    expect(b.question).toBeNull();
    expect(b.edited).toBe(true);
  });
  it('rejects empty or wrong shapes', () => {
    expect(cleanBrief(null)).toBeNull();
    expect(cleanBrief([1])).toBeNull();
    expect(cleanBrief({ style: 'x' })).toBeNull();
  });
});

describe('looksSloppy', () => {
  it('catches chat shorthand and very short requests', () => {
    expect(looksSloppy('faz um trab de bio sobre celula pra amanha', 'chat')).toBe(true);
  });
  it('lets clear questions and content tasks through', () => {
    expect(looksSloppy('O que e fotossintese?', 'chat')).toBe(false);
    expect(looksSloppy('faz um trab de bio sobre celula pra amanha', 'study', 'translate')).toBe(false);
    expect(looksSloppy('Explain in detail how the immune system responds to a viral infection, step by step, for a nursing student.', 'chat')).toBe(false);
  });
});

describe('understandRequest', () => {
  it('writes a brief for a sloppy request with one model turn', async () => {
    const calls = [];
    const turn = async (m) => { calls.push(m); return { text: briefJson }; };
    const u = await understandRequest({ turn, text: 'faz um trab de bio sobre celula pra amanha', mode: 'study', strict: true });
    expect(calls).toHaveLength(1);
    expect(u.used).toBe(true);
    expect(u.brief.request).toMatch(/biology paper/);
    expect(u.fixes.length).toBeGreaterThan(0);
    expect(requestOf(u, 'x')).toMatch(/biology paper/);
  });

  it('in strict mode a clear request makes no model call', async () => {
    let n = 0;
    const u = await understandRequest({ turn: async () => { n++; return { text: briefJson }; }, text: 'O que e fotossintese?', strict: true });
    expect(n).toBe(0);
    expect(u.brief).toBeNull();
  });

  it('an edited brief is used as it is', async () => {
    let n = 0;
    const u = await understandRequest({ turn: async () => { n++; return { text: '' }; }, text: 'x', brief: { request: 'my own request' } });
    expect(n).toBe(0);
    expect(u.brief.request).toBe('my own request');
  });

  it('turned off, only the word fixes run', async () => {
    let n = 0;
    const u = await understandRequest({ turn: async () => { n++; return { text: briefJson }; }, text: 'faz um trab de bio pra amanha', enabled: false });
    expect(n).toBe(0);
    expect(u.brief).toBeNull();
    expect(u.normalized).not.toMatch(/\btrab\b/);
  });

  it('a failing model falls back without a brief', async () => {
    const u = await understandRequest({ turn: async () => { throw new Error('busy'); }, text: 'faz um trab de bio sobre celula pra amanha', mode: 'video' });
    expect(u.brief).toBeNull();
    expect(requestOf(u, 'raw')).toBe(u.normalized);
  });

  it('works for every mode', async () => {
    for (const mode of MODES) {
      const u = await understandRequest({ turn: async () => ({ text: briefJson }), text: 'faz um video bom pra mim', mode });
      expect(u.brief?.request, mode).toMatch(/biology/);
    }
  });
});
