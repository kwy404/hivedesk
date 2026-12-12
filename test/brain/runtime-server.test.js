import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { llamaServerArgs, startLlamaServer, benchServer } from '../../src/brain/runtime-server.js';

const flag = (args, f) => { const i = args.indexOf(f); return i < 0 ? undefined : args[i + 1]; };

function fakeProc() {
  const p = new EventEmitter();
  p.stderr = new EventEmitter();
  p.killed = false;
  p.kill = () => { p.killed = true; setImmediate(() => p.emit('exit', 0)); };
  return p;
}

describe('llama-server arguments', () => {
  it('passes MoE offload, KV cache type, threads and the draft model', () => {
    const a = llamaServerArgs({ model: 'm.gguf', port: 9000, ctx: 16384, ngl: 'all', nCpuMoe: 30, kv: 'q8_0', threads: 6, draft: 'd.gguf' });
    expect(flag(a, '--host')).toBe('127.0.0.1');
    expect(flag(a, '-c')).toBe('16384');
    expect(flag(a, '-ngl')).toBe('all');
    expect(flag(a, '-ncmoe')).toBe('30');
    expect(flag(a, '-ctk')).toBe('q8_0');
    expect(flag(a, '-ctv')).toBe('q8_0');
    // A quantized V cache needs flash attention.
    expect(flag(a, '-fa')).toBe('on');
    expect(flag(a, '-t')).toBe('6');
    expect(flag(a, '-md')).toBe('d.gguf');
    expect(flag(a, '-lm')).toBe('mmap');
    expect(flag(a, '--cache-reuse')).toBe('256');
  });

  it('uses n-gram drafting without a draft model, splits over RPC and can turn mmap off', () => {
    const a = llamaServerArgs({ model: 'm.gguf', port: 1, ngl: 20, ngram: true, rpc: ['10.0.0.2:50052'], split: [0.6, 0.4], mmap: false, kv: 'bogus', flash: false });
    expect(flag(a, '-ngl')).toBe('20');
    expect(flag(a, '--spec-type')).toBe('ngram-simple');
    expect(flag(a, '--rpc')).toBe('10.0.0.2:50052');
    expect(flag(a, '-ts')).toBe('0.6,0.4');
    expect(flag(a, '-lm')).toBe('none');
    expect(a).not.toContain('-ctk');
    expect(flag(a, '-fa')).toBe('off');
    expect(a).not.toContain('-ncmoe');
  });
});

describe('llama-server process', () => {
  it('waits for /health, then streams with time to first token and tokens per second', async () => {
    const proc = fakeProc();
    let healthy = 0;
    const fetchImpl = async (url, o) => {
      if (url.endsWith('/health')) return { ok: ++healthy > 1 };
      // OpenAI style stream with two chunks.
      const body = 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: {"choices":[{"delta":{"content":" there"}}]}\n\ndata: [DONE]\n\n';
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    const s = await startLlamaServer({ bin: 'llama-server', model: '/m/Model-Q4_K_M.gguf', port: 9123, config: { kv: 'q4_0' }, spawnImpl: () => proc, fetchImpl, pollMs: 1 });
    expect(s.args).toContain('-ctk');
    expect(s.brain.info()).toMatchObject({ backend: 'llama-server', model: 'Model-Q4_K_M.gguf', port: 9123 });
    const tokens = [];
    const r = await s.brain.chat([{ role: 'user', content: 'hi' }], { onToken: (t) => tokens.push(t) });
    expect(r.text).toBe('Hi there');
    expect(tokens.join('')).toBe('Hi there');
    expect(r.ttftMs).not.toBe(undefined);
    await s.brain.close();
    expect(proc.killed).toBe(true);
  });

  it('reports out of memory when the process stops while loading', async () => {
    const proc = fakeProc();
    const spawnImpl = () => { setImmediate(() => { proc.stderr.emit('data', 'ggml: failed to allocate buffer, out of memory'); proc.emit('exit', 1); }); return proc; };
    const fetchImpl = async () => new Promise(() => {});
    await expect(startLlamaServer({ bin: 'x', model: 'm.gguf', port: 9124, spawnImpl, fetchImpl, pollMs: 1 })).rejects.toMatchObject({ code: 'no_memory' });
  });

  it('times out a load that never becomes healthy', async () => {
    const proc = fakeProc();
    await expect(startLlamaServer({ bin: 'x', model: 'm.gguf', port: 9125, spawnImpl: () => proc, fetchImpl: async () => ({ ok: false }), pollMs: 1, loadTimeoutMs: 20 })).rejects.toMatchObject({ code: 'load' });
    expect(proc.killed).toBe(true);
  });

  it('benchmarks with the exact server timings', async () => {
    let body = null;
    const fetchImpl = async (url, o) => { body = JSON.parse(o.body); return { ok: true, json: async () => ({ timings: { predicted_per_second: 12.34, prompt_ms: 210.6, prompt_per_second: 80 } }) }; };
    const r = await benchServer(9000, { fetchImpl, tokens: 32 });
    expect(r).toEqual({ tps: 12.34, ttftMs: 211, promptTps: 80 });
    expect(body).toMatchObject({ n_predict: 32, cache_prompt: false });
    await expect(benchServer(9000, { fetchImpl: async () => ({ ok: false, status: 500 }) })).rejects.toThrow(/500/);
  });
});
