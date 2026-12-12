import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGgufHeader, shapeFromMeta, readGgufFile, fetchGgufHeader } from '../../src/brain/tune/gguf.js';
import { quantOf, quantKeep, paramsFromName, planModel, rankVariants, verdictOf, modelFacts } from '../../src/brain/tune/plan.js';
import { candidates, autoTune, tuneStore, hardwareKey, fileKey, localOptions } from '../../src/brain/tune/tuner.js';
import { diskKind, devNumbers, diskBandwidth } from '../../src/brain/tune/disk.js';

/** Builds a small GGUF header: version 3, n tensors, and the given metadata. */
export function ggufBuf(meta, { tensors = 0 } = {}) {
  const parts = [];
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); parts.push(b); };
  const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); parts.push(b); };
  const str = (s) => { const b = Buffer.from(s, 'utf8'); u64(b.length); parts.push(b); };
  parts.push(Buffer.from('GGUF', 'latin1'));
  u32(3); u64(tensors); u64(Object.keys(meta).length);
  for (const [k, v] of Object.entries(meta)) {
    str(k);
    if (typeof v === 'string') { u32(8); str(v); } else if (Array.isArray(v) && typeof v[0] === 'string') {
      u32(9); u32(8); u64(v.length); for (const s of v) str(s);
    } else if (Array.isArray(v)) { u32(9); u32(4); u64(v.length); for (const n of v) u32(n); } else if (typeof v === 'boolean') {
      u32(7); parts.push(Buffer.from([v ? 1 : 0]));
    } else { u32(4); u32(v); }
  }
  return Buffer.concat(parts);
}

const QWEN_MOE = {
  'general.architecture': 'qwen3moe', 'qwen3moe.block_count': 48, 'qwen3moe.embedding_length': 2048,
  'qwen3moe.attention.head_count': 32, 'qwen3moe.attention.head_count_kv': 4, 'qwen3moe.attention.key_length': 128,
  'qwen3moe.expert_count': 128, 'qwen3moe.expert_used_count': 8, 'qwen3moe.context_length': 40960,
  'tokenizer.ggml.tokens': ['a', 'b', 'c'], 'general.flag': true
};

const LOW = { os: 'win32', ramBytes: 32e9, cpu: { cores: 4, threads: 8, avx2: true }, gpu: { name: 'NVIDIA GeForce GTX 1650', vramBytes: 4e9, backend: 'cuda' } };
const CPU_ONLY = { os: 'linux', ramBytes: 8e9, cpu: { cores: 4, threads: 4, avx2: true }, gpu: null };
const HIGH = { os: 'linux', ramBytes: 64e9, cpu: { cores: 12, threads: 24, avx2: true, ramMts: 6000 }, gpu: { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24e9, backend: 'cuda' } };

describe('gguf header', () => {
  it('reads the keys that size a model and skips the vocabulary', () => {
    const h = parseGgufHeader(ggufBuf(QWEN_MOE, { tensors: 579 }));
    expect(h.complete).toBe(true);
    expect(h.version).toBe(3);
    expect(h.tensors).toBe(579);
    expect(h.meta['tokenizer.ggml.tokens']).toEqual({ length: 3 });
    expect(h.meta['general.flag']).toBe(true);
    const s = shapeFromMeta(h.meta);
    expect(s).toMatchObject({ arch: 'qwen3moe', layers: 48, experts: 128, expertsUsed: 8, kvHeads: 4, headDim: 128, moe: true, ctxTrain: 40960 });
    expect(s.kvBytesPerToken).toBe(2 * 48 * 4 * 128 * 2);
  });

  it('returns what fits when the buffer is cut, and refuses other files', () => {
    const buf = ggufBuf(QWEN_MOE);
    const h = parseGgufHeader(buf.subarray(0, 120));
    expect(h.complete).toBe(false);
    expect(h.meta['general.architecture']).toBe('qwen3moe');
    expect(() => parseGgufHeader(Buffer.alloc(64))).toThrow(/not a GGUF/);
  });

  it('reads a local file and a remote header with a range request', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-gguf-'));
    const f = path.join(dir, 'm.gguf');
    fs.writeFileSync(f, ggufBuf(QWEN_MOE));
    expect(readGgufFile(f).meta['qwen3moe.block_count']).toBe(48);
    const seen = [];
    const fetchImpl = async (url, o) => { seen.push(o.headers.range); return { ok: true, status: 206, arrayBuffer: async () => ggufBuf(QWEN_MOE) }; };
    const r = await fetchGgufHeader('https://x/m.gguf', { fetchImpl });
    expect(r.meta['qwen3moe.expert_count']).toBe(128);
    expect(seen[0]).toBe('bytes=0-2097151');
    await expect(fetchGgufHeader('https://x', { fetchImpl: async () => ({ ok: false, status: 401 }) })).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('planner', () => {
  it('reads quantizations and sizes from file names', () => {
    expect(quantOf('Qwen3-30B-A3B-UD-IQ2_M.gguf')).toEqual({ quant: 'IQ2_M', dynamic: true });
    expect(quantOf('Qwen3-30B-A3B-Q4_K_M-00001-of-00002.gguf')).toEqual({ quant: 'Q4_K_M', dynamic: false });
    expect(quantOf('model-UD-Q4_K_XL.gguf').quant).toBe('Q4_K_M');
    expect(quantOf('readme.gguf').quant).toBe(null);
    expect(quantKeep('IQ2_M', true)).toBeGreaterThan(quantKeep('IQ2_M'));
    expect(paramsFromName('Qwen3-30B-A3B')).toEqual({ params: 30, active: 3 });
    expect(paramsFromName('Llama-3.3-70B-Instruct').params).toBe(70);
    expect(paramsFromName('Mixtral-8x7B').params).toBeCloseTo(44.8);
    expect(verdictOf(20)).toBe('fast');
    expect(verdictOf(1)).toBe('too_slow');
  });

  it('keeps MoE experts in RAM with attention on a small GPU', () => {
    const shape = shapeFromMeta(QWEN_MOE);
    const p = planModel({ name: 'Qwen3-30B-A3B-Q4_K_M.gguf', bytes: 18.6e9, shape }, LOW, { ctx: 8192, disk: 'ssd' });
    expect(p.moe).toBe(true);
    expect(p.where).toBe('moe_split');
    expect(p.config.nCpuMoe).toBeGreaterThan(0);
    expect(p.config.engine).toBe('llama-server');
    expect(p.warnings).toContain('moe_offload');
    expect(p.streamBytes).toBe(0);
    expect(p.tps).toBeGreaterThan(2);
  });

  it('warns about a 70B dense model on a weak PC and about HDD streaming', () => {
    const p = planModel({ name: 'Llama-3.3-70B-Q4_K_M.gguf', bytes: 42.5e9 }, CPU_ONLY, { disk: 'hdd' });
    expect(p.streamBytes).toBeGreaterThan(0);
    expect(p.warnings).toContain('hdd_stream');
    expect(p.warnings).toContain('too_slow');
    expect(p.verdict).toBe('too_slow');
  });

  it('puts a small model fully on a big GPU and uses a measured speed when it exists', () => {
    const p = planModel({ name: 'Qwen3-8B-Q4_K_M.gguf', bytes: 5e9 }, HIGH, {});
    expect(p.where).toBe('gpu');
    expect(p.verdict).toBe('fast');
    const m = planModel({ name: 'Qwen3-8B-Q4_K_M.gguf', bytes: 5e9 }, HIGH, { measuredTps: 3 });
    expect(m).toMatchObject({ tps: 3, measured: true, verdict: 'slow' });
  });

  it('quantizes the KV cache only when it buys the fit for a long context', () => {
    const p = planModel({ name: 'Qwen3-14B-Q4_K_M.gguf', bytes: 9e9 }, { ...LOW, gpu: { name: 'RTX 3060', vramBytes: 12e9, backend: 'cuda' } }, { ctx: 65536 });
    expect(['q8_0', 'q4_0']).toContain(p.config.kv);
    expect(p.warnings).toContain('kv_quantized');
    const short = planModel({ name: 'Qwen3-4B-Q4_K_M.gguf', bytes: 2.5e9 }, HIGH, { ctx: 4096 });
    expect(short.config.kv).toBe('f16');
  });

  it('ranks the quants of a repo: best quality that is usable, measured speeds first', () => {
    const variants = [
      { name: 'M-30B-A3B-IQ2_M.gguf', bytes: 10e9 },
      { name: 'M-30B-A3B-Q4_K_M.gguf', bytes: 18.6e9 },
      { name: 'M-30B-A3B-Q8_0.gguf', bytes: 32.5e9 }
    ];
    const r = rankVariants(variants, HIGH, { ctx: 8192 });
    expect(r[0].recommended).toBe(true);
    expect(r.filter((x) => x.recommended)).toHaveLength(1);
    const weak = rankVariants(variants, CPU_ONLY, { ctx: 4096, measured: { 'M-30B-A3B-IQ2_M.gguf': 9 } });
    expect(weak[0].name).toBe('M-30B-A3B-IQ2_M.gguf');
    expect(weak[0].plan.measured).toBe(true);
  });

  it('guesses parameters from the size when the name says nothing', () => {
    expect(modelFacts({ name: 'x.gguf', bytes: 6e9 }).params).toBeCloseTo(10);
  });
});

describe('auto-tuner', () => {
  it('builds a short list of configurations around the guess', () => {
    const moe = candidates({ where: 'moe_split', config: { ngl: 'all', nCpuMoe: 20, kv: 'f16', flash: true } }, { layers: 48, draft: 'd.gguf' });
    expect(moe[0].nCpuMoe).toBe(20);
    expect(moe.map((c) => c.nCpuMoe)).toContain(48);
    expect(moe.some((c) => c.kv === 'q8_0')).toBe(true);
    expect(moe.some((c) => c.draft === 'd.gguf')).toBe(true);
    expect(moe.length).toBeLessThanOrEqual(8);
    const partial = candidates({ where: 'partial', config: { ngl: 1, kv: 'q8_0' } }, { layers: 32 });
    expect(partial.map((c) => c.ngl)).toEqual(expect.arrayContaining([0, 1, 3]));
    expect(partial.some((c) => c.kv === 'f16')).toBe(true);
    expect(new Set(partial.map((c) => JSON.stringify(c))).size).toBe(partial.length);
  });

  it('keeps the fastest configuration that loaded and records failures', async () => {
    const speeds = [5, 0, 9, 9.1];
    const progress = [];
    const r = await autoTune({
      candidates: [{ a: 0 }, { a: 1 }, { a: 2 }, { a: 3 }],
      bench: async (c, i) => { if (i === 1) throw new Error('out of memory'); return { tps: speeds[i], ttftMs: 100 + i }; },
      onProgress: (p) => progress.push(p)
    });
    // 9.1 is not 3% faster than 9: the earlier one stays.
    expect(r.best).toEqual({ a: 2 });
    expect(r.tps).toBe(9);
    expect(r.tried[1].error).toMatch(/out of memory/);
    expect(progress.some((p) => p.error)).toBe(true);
  });

  it('stops at the time budget but always runs the first try', async () => {
    let t = 0;
    const r = await autoTune({ candidates: [{ a: 0 }, { a: 1 }], budgetMs: 10, now: () => t, bench: async () => { t += 100; return { tps: 4 }; } });
    expect(r.tried).toHaveLength(1);
    expect(r.best).toEqual({ a: 0 });
  });

  it('saves results per file and hardware, and forgets them when the hardware changes', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-tune-'));
    const s = tuneStore(home);
    const key = fileKey('/models/M-Q4_K_M.gguf', 123);
    expect(key).toBe('M-Q4_K_M.gguf:123');
    s.set(key, LOW, { best: { ngl: 10 }, tps: 7.5, ttftMs: 300, tried: [] });
    expect(s.get(key, LOW).best).toEqual({ ngl: 10 });
    expect(s.get(key, HIGH)).toBe(null);
    expect(s.measured(LOW)).toEqual({ 'M-Q4_K_M.gguf': 7.5 });
    expect(hardwareKey(LOW)).not.toBe(hardwareKey(HIGH));
    expect(s.remove(key)).toBe(true);
    expect(s.get(key, LOW)).toBe(null);
    expect(tuneStore(null).set('k', LOW, {})).toBe(null);
  });

  it('turns a configuration into in-process runtime options', () => {
    expect(localOptions({ ngl: 12, kv: 'q8_0', flash: false, draft: 'd.gguf' })).toEqual({ gpuLayers: 12, kvCacheType: 'q8_0', flashAttention: false, draftModelPath: 'd.gguf' });
    expect(localOptions({ ngl: 'all', kv: 'f16' })).toEqual({ gpuLayers: 'max' });
    expect(localOptions(null)).toEqual({});
  });
});

describe('disk kind', () => {
  it('decodes device numbers and reads sysfs on Linux', async () => {
    expect(devNumbers(2051)).toEqual({ major: 8, minor: 3 });
    const files = { '/sys/devices/x/sda/queue/rotational': '1\n' };
    const r = await diskKind('/data', { platform: 'linux', stat: () => ({ dev: 2051 }), realpath: () => '/sys/devices/x/sda/sda3', readFile: (f) => { if (files[f]) return files[f]; throw new Error('no'); } });
    expect(r).toEqual({ kind: 'hdd', from: 'sysfs' });
  });

  it('asks PowerShell on Windows and assumes flash on a Mac', async () => {
    expect(await diskKind('C:\\models', { platform: 'win32', runImpl: async () => 'SSD\r\n' })).toEqual({ kind: 'ssd', from: 'powershell' });
    expect((await diskKind('/x', { platform: 'darwin' })).kind).toBe('ssd');
    expect((await diskKind('/x', { platform: 'linux', stat: () => { throw new Error('x'); } })).kind).toBe('unknown');
    expect(diskBandwidth('hdd')).toBeLessThan(diskBandwidth('ssd'));
  });
});
