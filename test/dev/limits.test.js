// Context and reply limits: a whole file must fit in a reply, and a cut reply must not be lost.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { contextFor } from '../../src/brain/manager.js';
import { createLocalBrain, defaultMaxTokens } from '../../src/brain/local.js';
import { withSchema } from '../../src/brain/types.js';
import { replyTokensFor, assembleTaskPrompt } from '../../src/crew/prompts/index.js';
import { salvageWrite, plainModelError, workerSchema } from '../../src/crew/worker.js';
import { BUILTIN } from '../../src/crew/workers.js';
import { tmpDir } from '../helpers.js';

const GB = 1e9;

describe('context size', () => {
  it('grows with the memory, and stays at 4096 on a 6 GB card', () => {
    expect(contextFor({ ramBytes: 8 * GB }, null, false)).toBe(4096);
    expect(contextFor({ ramBytes: 16 * GB }, null, false)).toBe(8192);
    expect(contextFor({ ramBytes: 32 * GB }, null, false)).toBe(16384);
    expect(contextFor({ ramBytes: 16 * GB, gpu: { vramBytes: 6 * GB } }, null, true)).toBe(4096);
    expect(contextFor({ ramBytes: 16 * GB, gpu: { vramBytes: 8 * GB } }, null, true)).toBe(8192);
    expect(contextFor({ ramBytes: 64 * GB, gpu: { vramBytes: 16 * GB } }, null, true)).toBe(12288);
    expect(contextFor({ ramBytes: 64 * GB, gpu: { vramBytes: 24 * GB } }, null, true)).toBe(16384);
  });

  it('gives a worker a reply budget that fits a whole file on a larger context', () => {
    expect(replyTokensFor('local', 4096)).toBe(1500);
    expect(replyTokensFor('local', 8192)).toBe(3686);
    expect(replyTokensFor('local', 16384)).toBe(7372);
    expect(replyTokensFor('cloud', 4096)).toBe(4096);
    expect(defaultMaxTokens(4096)).toBe(2048);
    expect(defaultMaxTokens(16384)).toBe(8192);
    expect(defaultMaxTokens(2048)).toBe(1024);
  });
});

describe('the local brain', () => {
  function fakeRuntime(text, tokens) {
    const ctxOpts = {};
    let maxTokens;
    const mod = {
      getLlama: async () => ({ gpu: false, dispose: async () => {}, createGrammarForJsonSchema: async () => ({ parse: (t) => JSON.parse(t) }), loadModel: async () => ({ gpuLayers: 0, fileInfo: { architectureMetadata: { block_count: 2 } }, dispose: async () => {}, createContext: async (o) => { Object.assign(ctxOpts, o); return { contextSize: o.contextSize, getSequence: () => ({ tokenMeter: { getState: () => ({ usedInputTokens: 10, usedOutputTokens: tokens }) } }), dispose: async () => {} }; } }) }),
      LlamaChat: class { generateResponse(history, o) { maxTokens = o.maxTokens; return Promise.resolve({ response: text, metadata: { stopReason: 'maxTokens' } }); } dispose() {} }
    };
    return { mod, maxTokens: () => maxTokens };
  }

  it('reproduces the old default (1024 tokens) and uses half the context now', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'm.gguf');
    fs.writeFileSync(file, 'x');
    const rt = fakeRuntime('{"a":1}', 5);
    const b = await createLocalBrain({ mod: rt.mod, modelPath: file, gpu: false, contextSize: 8192, freeMem: () => 64e9 });
    await b.chat([{ role: 'user', content: 'hi' }]);
    expect(rt.maxTokens()).toBe(4096);
  });

  it('marks a reply cut at the limit and keeps its text, so the worker can continue the file', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'm.gguf');
    fs.writeFileSync(file, 'x');
    const cut = '{"thought": "page", "tool": "write_file", "args": {"path": "index.html", "content": "<!doctype html>\\n<h1>Hi';
    const rt = fakeRuntime(cut, 0);
    const b = await createLocalBrain({ mod: rt.mod, modelPath: file, gpu: false, freeMem: () => 64e9 });
    const schema = workerSchema(BUILTIN.find((w) => w.id === 'dev'), { kind: 'build' });
    const err = await b.chat([{ role: 'user', content: 'hi' }], { schema, maxTokens: 10 }).catch((e) => e);
    expect(err.code).toBe('invalid_json');
    expect(err.truncated).toBe(true);
    expect(err.text).toBe(cut);
    expect(salvageWrite(err.text)).toEqual({ tool: 'write_file', path: 'index.html', content: '<!doctype html>\n<h1>Hi', complete: false });
  });

  it('a brain without a grammar does not retry a cut answer and says it was cut', async () => {
    let calls = 0;
    const raw = async () => { calls++; return { text: '{"tool": "write_file", "args": {"path": "a.html", "content": "<p>', promptTokens: 1, completionTokens: 50, ms: 1 }; };
    const err = await withSchema(raw)([{ role: 'user', content: 'x' }], { schema: { type: 'object' }, maxTokens: 50 }).catch((e) => e);
    expect(calls).toBe(1);
    expect(err.truncated).toBe(true);
  });
});

describe('plain words and continuation', () => {
  it('reads the file a cut answer was writing, escapes included', () => {
    expect(salvageWrite('{"tool":"write_file","args":{"path":"a.css","content":"a {\\n  color: \\"red\\";\\n}\\u0021"}}')).toMatchObject({ path: 'a.css', content: 'a {\n  color: "red";\n}!', complete: true });
    expect(salvageWrite('{"tool":"edit_file","args":{"path":"a.css"')).toBeNull();
    expect(salvageWrite('not json')).toBeNull();
  });

  it('says a model failure without schema words', () => {
    expect(plainModelError({ message: 'the model answer did not match the schema: $.tool must be "done"', code: 'invalid_json' })).toBe('its answers were not in the format the crew can read');
    expect(plainModelError({ message: 'x', truncated: true })).toMatch(/cut off/);
    expect(plainModelError(new Error('aborted'))).toMatch(/too long/);
  });

  it('gives the dev the stack, the terminal and the design defaults only with the developer terminal', () => {
    const worker = BUILTIN.find((w) => w.id === 'dev');
    const base = { worker, task: { title: 'Build it', detail: '', kind: 'build' }, job: { request: 'a site' } };
    const dev = assembleTaskPrompt({ ...base, dev: true });
    expect(dev.system).toContain('<stack>');
    expect(dev.system).toContain('cdn.tailwindcss.com');
    expect(dev.system).toContain('@tailwindcss/vite');
    expect(dev.system).toContain('npm run build');
    expect(dev.system).not.toContain('no network');
    expect(dev.system).toContain('append_file');
    const legacy = assembleTaskPrompt(base);
    expect(legacy.system).not.toContain('<stack>');
    expect(assembleTaskPrompt({ ...base, dev: true, domain: 'backend' }).system).not.toContain('<stack>');
  });
});
