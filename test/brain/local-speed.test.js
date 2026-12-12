import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalBrain, createContextWithFallback, streamClock, thinkingBudget, cpuThreads } from '../../src/brain/local.js';

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-local-'));
  const f = path.join(dir, 'm.gguf');
  fs.writeFileSync(f, 'x');
  return f;
}

/** A fake node-llama-cpp: sequences remember their tokens, chats stream two chunks. */
function fakeMod({ refuse = () => false, layers = 29 } = {}) {
  const seen = { contexts: [], loads: [], chats: [], drafts: 0 };
  const makeContext = (o) => {
    if (refuse(o)) throw new Error('refused');
    seen.contexts.push(o);
    let n = 0;
    return {
      contextSize: o.contextSize,
      flashAttention: o.flashAttention === true ? true : undefined,
      getSequence: (x) => {
        const seq = { id: n++, contextTokens: [], predictor: x?.tokenPredictor || null, tokenMeter: { s: { usedInputTokens: 0, usedOutputTokens: 0 }, getState() { return { ...this.s }; } } };
        return seq;
      },
      dispose: async () => {}
    };
  };
  class LlamaChat {
    constructor({ contextSequence }) { this.seq = contextSequence; }
    async generateResponse(history, o) {
      seen.chats.push({ seq: this.seq.id, o });
      o.onTextChunk('Hel');
      o.onTextChunk('lo');
      this.seq.contextTokens.push(1, 2, 3);
      this.seq.tokenMeter.s.usedInputTokens += 10;
      this.seq.tokenMeter.s.usedOutputTokens += 2;
      return { response: 'Hello', metadata: { stopReason: 'eogToken' } };
    }
    async loadChatAndCompleteUserMessage(history) { this.seq.contextTokens.push(...history.map(() => 7)); return {}; }
    dispose() {}
  }
  class DraftSequenceTokenPredictor { constructor(seq, o) { this.seq = seq; this.o = o; seen.drafts++; } }
  const mod = {
    LlamaChat, DraftSequenceTokenPredictor,
    getLlama: async () => ({
      gpu: false,
      dispose: async () => {},
      loadModel: async (o) => {
        seen.loads.push(o);
        return { gpuLayers: layers, fileInfo: { architectureMetadata: { block_count: 28 } }, dispose: async () => {}, createContext: async (c) => makeContext(c) };
      }
    })
  };
  return { mod, seen };
}

describe('local brain speed features', () => {
  it('gives each chat its own KV slot so the prefix is reused, and slot 0 stays for the crew', async () => {
    const { mod, seen } = fakeMod();
    const b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, sequences: 3, freeMem: () => 64e9 });
    expect(b.info().sequences).toBe(3);
    const msgs = [{ role: 'user', content: 'hi' }];
    const a1 = await b.chat(msgs, { cacheKey: 'chat-a' });
    await b.chat(msgs, { cacheKey: 'chat-b' });
    const a2 = await b.chat(msgs, { cacheKey: 'chat-a' });
    await b.chat(msgs, {});
    expect(seen.chats.map((c) => c.seq)).toEqual([1, 2, 1, 0]);
    expect(a1.cachedTokens).toBe(0);
    expect(a2.cachedTokens).toBe(3);
    expect(a2.completionTokens).toBe(2);
    expect(a2).toHaveProperty('ttftMs');
  });

  it('evicts the least recently used chat slot when all are taken', async () => {
    const { mod, seen } = fakeMod();
    const b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, sequences: 3, freeMem: () => 64e9 });
    const m = [{ role: 'user', content: 'x' }];
    await b.chat(m, { cacheKey: 'a' });
    await new Promise((r) => setTimeout(r, 5));
    await b.chat(m, { cacheKey: 'b' });
    await new Promise((r) => setTimeout(r, 5));
    await b.chat(m, { cacheKey: 'c' });
    expect(seen.chats.map((c) => c.seq)).toEqual([1, 2, 1]);
  });

  it('warms a chat slot with the conversation so far', async () => {
    const { mod } = fakeMod();
    const b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, sequences: 2, freeMem: () => 64e9 });
    expect(await b.warm([{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], { cacheKey: 'k' })).toBe(true);
    expect(await b.warm([], {})).toBe(false);
    const r = await b.chat([{ role: 'user', content: 'u' }], { cacheKey: 'k' });
    expect(r.cachedTokens).toBeGreaterThan(0);
  });

  it('turns on flash attention, falls back without it, and uses the quantized KV cache only when asked', async () => {
    let { mod, seen } = fakeMod();
    let b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, freeMem: () => 64e9 });
    expect(seen.contexts[0]).toMatchObject({ flashAttention: 'auto' });
    expect(seen.contexts[0].experimentalKvCacheKeyType).toBeUndefined();
    expect(b.info().kvCacheType).toBe('f16');

    ({ mod, seen } = fakeMod());
    b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, kvCacheType: 'q8_0', freeMem: () => 64e9 });
    expect(seen.contexts[0]).toMatchObject({ experimentalKvCacheKeyType: 'Q8_0', experimentalKvCacheValueType: 'Q8_0', flashAttention: true });
    expect(b.info()).toMatchObject({ kvCacheType: 'q8_0', flashAttention: true });

    ({ mod, seen } = fakeMod({ refuse: (o) => !!o.flashAttention }));
    b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, kvCacheType: 'q4_0', freeMem: () => 64e9 });
    expect(b.info()).toMatchObject({ kvCacheType: 'f16', flashAttention: false });
  });

  it('loads a draft model for speculative decoding and never fails when it cannot', async () => {
    const { mod, seen } = fakeMod();
    const file = tmpFile();
    const b = await createLocalBrain({ mod, modelPath: file, gpu: false, sequences: 2, draftModelPath: file, freeMem: () => 64e9 });
    expect(seen.loads).toHaveLength(2);
    expect(seen.drafts).toBe(2);
    expect(b.info().draft).toBe('m.gguf');
    const bad = fakeMod();
    let calls = 0;
    const orig = bad.mod.getLlama;
    bad.mod.getLlama = async () => { const l = await orig(); const lm = l.loadModel; l.loadModel = async (o) => { if (++calls === 2) throw new Error('no draft'); return lm(o); }; return l; };
    const b2 = await createLocalBrain({ mod: bad.mod, modelPath: file, gpu: false, draftModelPath: '/nope.gguf', freeMem: () => 64e9 });
    expect(b2.info().draft).toBe(null);
  });

  it('runs on the CPU with the Metal build and 0 GPU layers when no CPU-only build exists (macOS)', async () => {
    const { mod, seen } = fakeMod();
    const asked = [];
    mod.getLlama = ((g) => async (o) => {
      asked.push(o.gpu);
      if (o.gpu === false) throw Object.assign(new Error('NoBinaryFoundError: no prebuilt binary'), { name: 'NoBinaryFoundError' });
      return { ...(await g()), gpu: 'metal' };
    })(mod.getLlama);
    const b = await createLocalBrain({ mod, modelPath: tmpFile(), gpu: false, freeMem: () => 64e9 });
    expect(asked).toEqual([false, 'auto']);
    expect(seen.loads[0].gpuLayers).toBe(0);
    expect((await b.chat([{ role: 'user', content: 'hi' }], {})).text).toBe('Hello');
  });

  it('takes an exact tuned GPU layer count without the fitted share check', async () => {
    const { mod, seen } = fakeMod({ layers: 6 });
    mod.getLlama = ((g) => async () => ({ ...(await g()), gpu: 'vulkan' }))(mod.getLlama);
    const b = await createLocalBrain({ mod, modelPath: tmpFile(), gpuLayers: 6, freeMem: () => 64e9 });
    expect(seen.loads[0].gpuLayers).toBe(6);
    expect(b.info().gpuLayers).toBe(6);
  });

  it('measures time to first token and tokens per second', () => {
    let t = 1000;
    const c = streamClock(1000, () => t);
    t = 1250; c.tick();
    t = 1300; c.tick();
    t = 2250;
    expect(c.stats(11)).toEqual({ ttftMs: 250, tps: 10 });
    expect(streamClock(0, () => 5).stats(0)).toEqual({ ttftMs: null, tps: null });
  });

  it('maps the reasoning plan to a thought budget', () => {
    expect(thinkingBudget({ reasoning: false })).toEqual({ budgets: { thoughtTokens: 0 } });
    expect(thinkingBudget({ reasoning: true, budget: 512 })).toEqual({ budgets: { thoughtTokens: 512 } });
    expect(thinkingBudget({})).toEqual({});
  });

  it('createContextWithFallback ends with a plain context', async () => {
    let n = 0;
    const model = { createContext: async (o) => { n++; if (o.flashAttention) throw new Error('x'); return { contextSize: o.contextSize }; } };
    const r = await createContextWithFallback(model, { contextSize: 2048, kvCacheType: 'q8_0' });
    expect(r).toMatchObject({ flash: false, kvCacheType: 'f16' });
    expect(n).toBe(3);
  });
});

describe('CPU threads by default', () => {
  it('leaves one logical CPU free and uses no more threads than physical cores (the speed test may still pick more)', () => {
    expect(cpuThreads({ logical: 4, cores: 2 })).toBe(3); // the CI machines: 3 measured 12 to 44 tokens/s, 4 measured 0.1 to 1.7
    expect(cpuThreads({ logical: 16, cores: 8 })).toBe(8);
    expect(cpuThreads({ logical: 8, cores: 4 })).toBe(4);
    expect(cpuThreads({ logical: 3, cores: 3 })).toBe(2);
    expect(cpuThreads({ logical: 4 })).toBe(3);
    expect(cpuThreads({ logical: 2, cores: 1 })).toBe(2);
    expect(cpuThreads({ logical: 1 })).toBe(1);
  });

  it('a model on the CPU gets them, a measured count wins, a GPU model keeps the runtime choice', async () => {
    const cpu = fakeMod({ layers: 0 });
    await createLocalBrain({ mod: cpu.mod, modelPath: tmpFile(), gpu: false, freeMem: () => 64e9, cpuCores: 2 });
    expect(cpu.seen.contexts.at(-1).threads).toBe(cpuThreads({ cores: 2 }));
    const tuned = fakeMod({ layers: 0 });
    await createLocalBrain({ mod: tuned.mod, modelPath: tmpFile(), gpu: false, freeMem: () => 64e9, threads: 4 });
    expect(tuned.seen.contexts.at(-1).threads).toBe(4);
  });
});
