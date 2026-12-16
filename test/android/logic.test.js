import { describe, it, expect, vi } from 'vitest';
import { EFFORTS, effortPlan, talkPrompt, localMessages, suggestMode, errorKey, chatBackend, dataUrlToFile, updateDue } from '../../android/web/logic.js';
import { MODELS, pickModel, fitMessages, modelUrl, byId } from '../../android/web/models.js';
import { takeSentences, speakable, createSpeaker, createConversation } from '../../android/web/voice.js';
import en from '../../i18n/parts/android.en.json' with { type: 'json' };

const GB = 2 ** 30;

describe('android logic', () => {
  it('has the five efforts of the desktop', () => {
    expect(EFFORTS).toEqual(['auto', 'fast', 'balanced', 'think', 'max']);
  });

  it('auto reads the question', () => {
    expect(effortPlan('auto', 'oi').effort).toBe('fast');
    expect(effortPlan('auto', 'resolva 2x + 3 = 7 passo a passo').effort).toBe('think');
    expect(effortPlan('auto', 'me conte uma historia curta sobre um gato que mora na praia').effort).toBe('balanced');
    expect(effortPlan('bogus', 'x'.repeat(700)).effort).toBe('think');
    expect(effortPlan('max').reason).toBe(true);
    expect(effortPlan('fast').maxTokens).toBeLessThan(effortPlan('max').maxTokens);
  });

  it('talk prompt asks for short spoken replies in the chosen style', () => {
    const p = talkPrompt({ style: 'funny', langName: 'Brazilian Portuguese' });
    expect(p).toMatch(/short/);
    expect(p).toMatch(/No lists/);
    expect(p).toMatch(/witty/);
    expect(p).toMatch(/Brazilian Portuguese/);
    expect(talkPrompt({ style: 'nope' })).toMatch(/warm/);
  });

  it('local messages put the system first and add the reasoning hint', () => {
    const m = localMessages({ system: 'S', plan: { reason: true }, history: [{ role: 'user', content: 'a' }, { role: 'tool', content: 'x' }] });
    expect(m[0].role).toBe('system');
    expect(m[0].content).toMatch(/step by step/);
    expect(m).toHaveLength(2);
  });

  it('suggests the computer on phones with little memory', () => {
    expect(suggestMode({ totalRam: 2 * GB })).toBe('computer');
    expect(suggestMode({ totalRam: 6 * GB })).toBe('local');
  });

  it('maps every error code to a string that exists', () => {
    for (const c of ['no_vision', 'no_image', 'not_paired', 'offline', 'not_granted', 'old_desktop', 'needs_install', 'no_memory', 'download_failed', 'checksum', 'no_space', 'policy']) {
      const k = errorKey(c);
      expect(k in en, k).toBe(true);
    }
    expect(errorKey('zzz')).toBeNull();
  });

  it('chatBackend builds the phone prompt in local mode and passes options in computer mode', async () => {
    const calls = [];
    const backend = { mode: 'local', status: async () => ({ ready: true }), chat: async (r) => { calls.push(r); return { text: 'ok' }; } };
    const cb = chatBackend({ backend, systemPrompt: (o) => `SYS ${o.task}`, effort: () => 'max' });
    await cb.chat({ messages: [{ role: 'user', content: 'oi' }], task: 'explain' });
    expect(calls[0].messages[0]).toEqual({ role: 'system', content: expect.stringMatching(/^SYS explain/) });
    expect(calls[0].options.maxTokens).toBe(2048);
    backend.mode = 'computer';
    await cb.chat({ messages: [{ role: 'user', content: 'oi', images: ['data:image/png;base64,AA=='] }], task: 'solve', lang: 'pt-BR' });
    expect(calls[1].options).toMatchObject({ task: 'solve', lang: 'pt-BR', effort: 'max' });
    expect(calls[1].messages[0].images).toHaveLength(1);
  });

  it('chatBackend uses the talk style and turns policy errors into a refusal', async () => {
    const backend = { mode: 'local', status: async () => ({}), chat: vi.fn(async () => { throw Object.assign(new Error('no'), { code: 'policy', rule: 'minors' }); }) };
    const cb = chatBackend({ backend, systemPrompt: () => 'S', effort: () => 'auto', talk: () => ({ style: 'serious', langName: 'English' }) });
    const r = await cb.chat({ messages: [{ role: 'user', content: 'x' }] });
    expect(r).toMatchObject({ blocked: true, rule: 'minors' });
    expect(backend.chat.mock.calls[0][0].options.maxTokens).toBe(200);
    expect(backend.chat.mock.calls[0][0].messages[0].content).toMatch(/calm/);
  });

  it('chatBackend describes errors in plain words', async () => {
    const backend = { mode: 'local', status: async () => ({}), chat: async () => { throw Object.assign(new Error('raw'), { code: 'offline', partial: 'meio' }); } };
    const cb = chatBackend({ backend, systemPrompt: () => 'S', effort: () => 'auto', describe: (e) => (e.code === 'offline' ? 'Sem conexao' : null) });
    await expect(cb.chat({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ message: 'Sem conexao', cause: 'offline', partial: 'meio' });
  });

  it('dataUrlToFile and updateDue', async () => {
    const f = dataUrlToFile('data:image/png;base64,aGk=', 'a.png');
    expect(f.type).toBe('image/png');
    expect(await f.text()).toBe('hi');
    expect(dataUrlToFile('nope')).toBeNull();
    expect(updateDue(0)).toBe(true);
    expect(updateDue(Date.now() - 1000)).toBe(false);
    expect(updateDue(Date.now() - 1000, Date.now(), true)).toBe(true);
    expect(updateDue(Date.now() - 21 * 3600e3)).toBe(true);
  });
});

describe('android models', () => {
  it('every model is pinned with size and sha256', () => {
    for (const m of MODELS) {
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.size).toBeGreaterThan(1e8);
      expect(modelUrl(m)).toMatch(new RegExp(`^https://huggingface.co/.+/resolve/[0-9a-f]{40}/${m.file.replace(/\./g, '\\.')}$`));
      expect(byId(m.id)).toBe(m);
    }
  });

  it('picks the model by RAM and disk', () => {
    expect(pickModel({ totalRam: 2 * GB }).id).toBe('qwen2.5-0.5b');
    expect(pickModel({ totalRam: 3 * GB }).id).toBe('qwen2.5-0.5b');
    expect(pickModel({ totalRam: 2.7 * GB }).id).toBe('qwen2.5-0.5b');
    expect(pickModel({ totalRam: 3.6 * GB }).id).toBe('llama3.2-1b');
    expect(pickModel({ totalRam: 5.6 * GB }).id).toBe('qwen2.5-1.5b');
    expect(pickModel({ totalRam: 8 * GB }).id).toBe('qwen2.5-1.5b');
    expect(pickModel({ totalRam: 11.5 * GB }).id).toBe('llama3.2-3b');
    expect(pickModel({ totalRam: 8 * GB, freeDisk: 1.2 * GB }).id).toBe('llama3.2-1b');
    expect(pickModel({}).id).toBe('qwen2.5-0.5b');
  });

  it('fits a long conversation in the context, keeping the system and the newest turn', () => {
    const msgs = [{ role: 'system', content: 'S' }];
    for (let i = 0; i < 50; i++) msgs.push({ role: i % 2 ? 'assistant' : 'user', content: `m${i} ${'x'.repeat(400)}` });
    const out = fitMessages(msgs, 1000);
    expect(out[0].role).toBe('system');
    expect(out[1].role).toBe('user');
    expect(out.at(-1).content).toMatch(/^m49/);
    expect(out.length).toBeLessThan(15);
    const huge = fitMessages([{ role: 'user', content: 'y'.repeat(100000) }], 500);
    expect(huge[0].content.length).toBeLessThan(5000);
  });
});

describe('android voice', () => {
  it('takes whole sentences off a growing text', () => {
    const a = takeSentences('Oi, tudo bem com voce? Eu estou');
    expect(a.sentences).toEqual(['Oi, tudo bem com voce?']);
    expect(a.rest).toBe(' Eu estou');
    expect(takeSentences(' Eu estou', { final: true }).sentences).toEqual(['Eu estou']);
    expect(takeSentences('今日は。いい天気').sentences).toEqual(['今日は。']);
  });

  it('strips markdown before speaking', () => {
    expect(speakable('## Titulo\n- **um** `x` [link](http://a)')).toBe('Titulo um x link');
  });

  it('speaks sentences in order while streaming', async () => {
    const said = [];
    const tts = { speak: async (s) => { said.push(s); }, stop: async () => {} };
    const sp = createSpeaker(tts);
    sp.push('Primeira frase aqui. Segu');
    sp.push('nda frase longa. fim');
    await sp.end();
    expect(said).toEqual(['Primeira frase aqui.', 'Segunda frase longa.', 'fim']);
  });

  it('the hands free loop listens, answers aloud and stops after two silent turns', async () => {
    const heard = ['qual a capital da franca', '', ''];
    const states = [];
    const said = [];
    const conv = createConversation({
      speech: { listen: async () => heard.shift() ?? '', stop: async () => {} },
      tts: { speak: async (s) => { said.push(s); }, stop: async () => {} },
      ask: async (q, onToken) => { onToken('Paris e a capital. '); return { text: 'Paris e a capital.' }; },
      onState: (s) => states.push(s)
    });
    conv.start();
    await vi.waitFor(() => expect(states.at(-1)).toBe('idle'));
    expect(said).toEqual(['Paris e a capital.']);
    expect(states).toContain('thinking');
    expect(states).toContain('speaking');
    expect(conv.on).toBe(false);
  });
});
