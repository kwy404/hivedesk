import { describe, it, expect, vi } from 'vitest';
import { createTalkController, isGoodbye } from '../../ui/talk/controller.js';

function rig(reply) {
  const handlers = new Map();
  const spoken = [];
  const captions = [];
  const calls = [];
  const speaker = { say: vi.fn(async (t) => { spoken.push(t); }), stop: vi.fn(), busy: false };
  const command = vi.fn(async (name, data) => {
    calls.push([name, data]);
    if (name === 'talk.reply') return reply(data, emit);
    return {};
  });
  const on = (type, fn) => { handlers.set(type, fn); return () => handlers.delete(type); };
  const emit = (type, data) => handlers.get(type)?.(data);
  const c = createTalkController({ command, on, speaker, lang: () => 'pt-BR', style: () => 'amigavel', onCaption: (x) => captions.push(x), say: (k) => (k === 'talk.noModel' ? 'Sem modelo.' : '') });
  return { c, spoken, captions, calls, speaker, emit, handlers };
}

describe('isGoodbye', () => {
  it('knows short goodbyes in Portuguese and English', () => {
    expect(isGoodbye('Tchau!', 'pt-BR')).toBe(true);
    expect(isGoodbye('era isso, obrigado', 'pt-BR')).toBe(true);
    expect(isGoodbye('bye', 'pt-BR')).toBe(true);
    expect(isGoodbye('tchau tchau para o meu chefe que saiu hoje cedo', 'pt-BR')).toBe(false);
    expect(isGoodbye('como vai voce', 'pt-BR')).toBe(false);
  });
});

describe('talk controller', () => {
  it('speaks each streamed sentence of the current reply at once', async () => {
    const r = rig(async (d, emit) => {
      emit('talk.sentence', { replyId: d.replyId, i: 0, text: 'Oi!', say: 'Oi!', prosody: { rate: 1 } });
      emit('talk.sentence', { replyId: 'other', i: 0, text: 'not mine', say: 'not mine' });
      emit('talk.sentence', { replyId: d.replyId, i: 1, text: 'Tudo bem?', say: 'Tudo bem?' });
      return { kind: 'answer', text: 'Oi! Tudo bem?' };
    });
    const res = await r.c.turn('oi');
    expect(res.kind).toBe('answer');
    expect(r.spoken).toEqual(['Oi!', 'Tudo bem?']);
    expect(r.captions.at(-1)).toMatchObject({ who: 'assistant', text: 'Oi! Tudo bem?', final: true });
    expect(r.calls[0][1]).toMatchObject({ text: 'oi', lang: 'pt-BR', style: 'amigavel', convId: 'default' });
  });

  it('ends on a goodbye without calling the engine', async () => {
    const r = rig(async () => ({ kind: 'answer', text: 'x' }));
    const onEnd = vi.fn();
    const command = vi.fn();
    const c = createTalkController({ command, on: () => () => {}, speaker: r.speaker, lang: () => 'pt-BR', style: () => 'serio', onEnd });
    expect(await c.turn('tchau')).toEqual({ kind: 'end' });
    expect(onEnd).toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
  });

  it('hands an order for the computer to computer control', async () => {
    const r = rig(async () => ({ kind: 'control', goal: 'abre o Chrome' }));
    await r.c.turn('abre o Chrome e pesquisa passagem para Recife');
    expect(r.calls.map((x) => x[0])).toEqual(['talk.reply', 'live.say']);
    expect(r.calls[1][1]).toMatchObject({ mode: 'do', lang: 'pt-BR' });
  });

  it('routes the next sentence to the waiting yes or no of computer control', async () => {
    const r = rig(async () => ({ kind: 'answer', text: '' }));
    r.emit('live.say', { id: 'q1', text: 'Posso enviar o e-mail?' });
    await new Promise((res) => setTimeout(res, 0));
    expect(r.spoken).toContain('Posso enviar o e-mail?');
    expect(r.calls.some(([n, d]) => n === 'live.spoken' && d.id === 'q1')).toBe(true);
    r.emit('live.listen', {});
    expect(r.c.confirming).toBe(true);
    await r.c.turn('sim');
    expect(r.calls.at(-1)).toEqual(['live.say', { text: 'sim', lang: 'pt-BR' }]);
    expect(r.c.confirming).toBe(false);
  });

  it('barge in stops the voice and cancels the engine turn', async () => {
    let release;
    const r = rig((d) => new Promise((res) => { release = () => res({ kind: 'cancelled' }); }));
    const p = r.c.turn('me conta uma historia');
    await new Promise((res) => setTimeout(res, 0));
    expect(r.c.replying).toBe(true);
    r.c.cancel();
    expect(r.speaker.stop).toHaveBeenCalled();
    expect(r.calls.some(([n]) => n === 'talk.cancel')).toBe(true);
    release();
    await p;
    expect(r.c.replying).toBe(false);
  });

  it('says a plain line when there is no model, and reports engine errors', async () => {
    const r = rig(async () => ({ kind: 'noModel' }));
    const errs = [];
    const c = createTalkController({ command: async () => ({ kind: 'noModel' }), on: () => () => {}, speaker: r.speaker, lang: () => 'pt-BR', style: () => 'serio', onError: (code) => errs.push(code), say: () => 'Sem modelo.' });
    await c.turn('oi');
    expect(errs).toEqual(['noModel']);
    expect(r.spoken).toContain('Sem modelo.');
    const c2 = createTalkController({ command: async () => { const e = new Error('slow'); e.code = 'timeout'; throw e; }, on: () => () => {}, speaker: r.speaker, lang: () => 'en', style: () => 'serio', onError: (code) => errs.push(code) });
    expect(await c2.turn('hello there')).toBe(null);
    expect(errs).toEqual(['noModel', 'timeout']);
  });

  it('dispose unsubscribes every live frame', () => {
    const r = rig(async () => ({ kind: 'answer', text: '' }));
    expect(r.handlers.size).toBe(4);
    r.c.dispose();
    expect(r.handlers.size).toBe(0);
  });
});
