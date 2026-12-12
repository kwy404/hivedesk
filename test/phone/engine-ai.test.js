import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEngineAi } from '../../src/phone/engine-ai.js';
import { createPhoneAi } from '../../src/phone/ai.js';

function fakeBus() {
  const fns = new Set();
  return { onLive(fn) { fns.add(fn); return () => fns.delete(fn); }, live(type, data) { for (const fn of fns) fn(type, data); }, get count() { return fns.size; } };
}

function fakeChat(bus, reply = 'Hello there.') {
  const calls = [];
  return {
    calls,
    stopped: [],
    status: () => ({ ready: true, model: 'Qwen big' }),
    async send(d) {
      calls.push(d);
      for (const piece of reply.split(' ')) bus.live('assist.token', { reqId: d.reqId, text: `${piece} ` });
      bus.live('assist.token', { reqId: 'other', text: 'NOPE' });
      return { reqId: d.reqId, text: reply };
    },
    stop(id) { this.stopped.push(id); return true; }
  };
}

describe('engine ai for the phone', () => {
  it('streams a text answer from the everyday chat and passes task, lang and effort', async () => {
    const bus = fakeBus();
    const chat = fakeChat(bus);
    const ai = createEngineAi({ chat, bus });
    let streamed = '';
    const r = await ai.chat({ messages: [{ role: 'system', content: 'x' }, { role: 'user', content: 'hi' }], onToken: (t) => { streamed += t; }, options: { task: 'explain', lang: 'pt-BR', effort: 'think', maxTokens: 300 } });
    expect(r.text).toBe('Hello there.');
    expect(streamed.trim()).toBe('Hello there.');
    expect(chat.calls[0]).toMatchObject({ task: 'explain', lang: 'pt-BR', effort: 'think', maxTokens: 300 });
    expect(chat.calls[0].messages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(bus.count).toBe(0);
  });

  it('drops unknown tasks and efforts and turns a blocked answer into a policy error', async () => {
    const bus = fakeBus();
    const chat = { calls: [], async send(d) { this.calls.push(d); return { blocked: true, text: 'no' }; }, stop() {} };
    const ai = createEngineAi({ chat, bus });
    await expect(ai.chat({ messages: [{ role: 'user', content: 'x' }], options: { task: 'rm -rf', effort: 'ultra' } })).rejects.toMatchObject({ code: 'policy' });
    expect(chat.calls[0].task).toBeUndefined();
    expect(chat.calls[0].effort).toBeUndefined();
  });

  it('stops the chat when the phone aborts', async () => {
    const bus = fakeBus();
    const ctrl = new AbortController();
    const chat = { stopped: [], send: (d) => new Promise((resolve) => { setTimeout(() => { ctrl.abort(); resolve({ text: 'part', stopped: true }); }, 5); }), stop(id) { this.stopped.push(id); } };
    const ai = createEngineAi({ chat, bus });
    await ai.chat({ messages: [{ role: 'user', content: 'x' }], signal: ctrl.signal });
    expect(chat.stopped.length).toBe(1);
  });

  it('sends a question with a photo to the vision model', async () => {
    const bus = fakeBus();
    const runs = [];
    const run = async (type, d) => {
      runs.push([type, d]);
      if (type === 'vision.ask') { bus.live('vision.token', { askId: d.askId, text: 'A cat.' }); return { askId: d.askId, text: 'A cat.' }; }
      return {};
    };
    const ai = createEngineAi({ chat: fakeChat(bus), bus, run });
    let streamed = '';
    const r = await ai.chat({ messages: [{ role: 'user', content: 'what is this?', images: ['data:image/png;base64,AAAA'] }], onToken: (t) => { streamed += t; }, options: { lang: 'en' } });
    expect(r.text).toBe('A cat.');
    expect(streamed).toBe('A cat.');
    expect(runs[0][1]).toMatchObject({ images: ['data:image/png;base64,AAAA'], question: 'what is this?', mode: 'free' });
  });

  it('says no_vision when the vision plug-in is missing', async () => {
    const bus = fakeBus();
    const run = async () => { throw Object.assign(new Error('unknown command vision.ask'), { code: 'bad_request' }); };
    const ai = createEngineAi({ chat: fakeChat(bus), bus, run });
    await expect(ai.chat({ messages: [{ role: 'user', content: '?', images: ['data:image/png;base64,AA'] }] })).rejects.toMatchObject({ code: 'no_vision' });
    const s = await ai.status();
    expect(s).toMatchObject({ ready: true, model: 'Qwen big', canSee: false, canImage: false });
  });

  it('makes a picture and returns the PNG from the gallery', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-eai-'));
    fs.mkdirSync(path.join(home, 'images'), { recursive: true });
    const id = 'img_abc123';
    fs.writeFileSync(path.join(home, 'images', `${id}.png`), Buffer.from([137, 80, 78, 71]));
    const bus = fakeBus();
    const run = async (type) => {
      if (type === 'image.generate') { setTimeout(() => bus.live('image.done', { jobId: 'j1', images: [{ id }] }), 5); return { jobId: 'j1' }; }
      return { ok: true };
    };
    const ai = createEngineAi({ chat: fakeChat(bus), bus, run, home });
    const r = await ai.image({ prompt: 'a red boat' });
    expect(r.mime).toBe('image/png');
    expect([...r.png]).toEqual([137, 80, 78, 71]);
    expect((await ai.status()).canImage).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('changes a picture sent by the phone with the words mode of the picture engine', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-eai-'));
    fs.mkdirSync(path.join(home, 'images'), { recursive: true });
    const id = 'img_edit12';
    fs.writeFileSync(path.join(home, 'images', `${id}.png`), Buffer.from([137, 80, 78, 71, 1]));
    const bus = fakeBus();
    const seen = [];
    const run = async (type, data) => {
      seen.push([type, data]);
      if (type === 'image.edit') { setTimeout(() => bus.live('image.done', { jobId: 'j9', images: [{ id }] }), 5); return { jobId: 'j9', plan: { route: 'close' } }; }
      return { ok: true };
    };
    const ai = createEngineAi({ chat: fakeChat(bus), bus, run, home });
    const photo = 'data:image/jpeg;base64,AAAA';
    const r = await ai.image({ prompt: 'deixa de noite', image: photo });
    expect(seen[0]).toEqual(['image.edit', { mode: 'words', image: photo, prompt: 'deixa de noite' }]);
    expect([...r.png]).toEqual([137, 80, 78, 71, 1]);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('the phone protocol passes the picture, checks it and keeps the hard blocks for photos', async () => {
    const got = [];
    const pa = createPhoneAi({ ai: { status: () => ({ ready: true }), chat: async () => ({ text: '' }), image: async (x) => { got.push(x); return { mime: 'image/png', data: 'QUJD' }; } } });
    const rec = { id: 's1', session: { send: () => true } };
    await pa.run('ai.image', { prompt: 'poe neve', image: 'data:image/jpeg;base64,AAAA' }, rec);
    await new Promise((r) => setTimeout(r, 10));
    expect(got[0]).toMatchObject({ prompt: 'poe neve', image: 'data:image/jpeg;base64,AAAA' });
    expect(() => pa.run('ai.image', { prompt: 'x', image: 'http://example.com/a.png' }, rec)).toThrow(/data URL/);
    expect(() => pa.run('ai.image', { prompt: 'deixa ela pelada', image: 'data:image/jpeg;base64,AAAA' }, rec)).toThrow();
  });

  it('reports a picture failure and a missing install', async () => {
    const bus = fakeBus();
    let mode = 'error';
    const run = async (type) => {
      if (type !== 'image.generate') return {};
      if (mode === 'install') return { needsInstall: true };
      setTimeout(() => bus.live('image.error', { jobId: 'j2', code: 'no_memory', message: 'out of memory' }), 5);
      return { jobId: 'j2' };
    };
    const ai = createEngineAi({ chat: fakeChat(bus), bus, run, home: os.tmpdir() });
    await expect(ai.image({ prompt: 'x' })).rejects.toMatchObject({ code: 'no_memory' });
    mode = 'install';
    await expect(ai.image({ prompt: 'x' })).rejects.toMatchObject({ code: 'needs_install' });
  });

  it('the phone ai passes the phone options through to the engine ai', async () => {
    const seen = [];
    const phoneAi = createPhoneAi({ ai: { chat: async (o) => { seen.push(o.options); return { text: 'ok' }; } } });
    const sent = [];
    const rec = { id: 's1', session: { state: 'open', send: (t, b) => sent.push([t, b]) } };
    phoneAi.run('ai.chat', { messages: [{ role: 'user', content: 'hi' }], options: { task: 'explain', lang: 'pt-BR', effort: 'max', maxTokens: 99999 } }, rec);
    phoneAi.run('ai.chat', { messages: [{ role: 'user', content: 'hi' }], options: { task: 'Bad Task!', lang: 'x'.repeat(40), effort: 1 } }, rec);
    await new Promise((r) => setTimeout(r, 80));
    expect(seen[0]).toMatchObject({ task: 'explain', lang: 'pt-BR', effort: 'max', maxTokens: 4096 });
    expect(seen[1].task).toBeUndefined();
    expect(seen[1].lang).toBeUndefined();
    expect(seen[1].effort).toBeUndefined();
  });
});
