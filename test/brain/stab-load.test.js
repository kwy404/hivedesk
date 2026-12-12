// The local model path on a clean machine (stabilization 1.5.0-beta.2): free memory measured the way each OS
// means it, a load check that lets a small model run on a normal laptop, the GPU build failing over to the
// same model on the CPU (never to another model nobody downloaded), a damaged file downloaded again, the fix
// buttons, a stalled download that resumes, and the smoke hooks a CI run uses.
import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { availableMemory } from '../../src/brain/hardware.js';
import { createLocalBrain, ramNeeded, loadErrorCode } from '../../src/brain/local.js';
import { BrainManager, smokeFlags } from '../../src/brain/manager.js';
import { downloadModel } from '../../src/brain/models.js';
import { resolvePick } from '../../src/brain/catalog/index.js';
import { EventBus } from '../../src/bus.js';
import { registerModelCommands } from '../../src/brain/catalog/commands.js';
import { Scheduler } from '../../src/crew/scheduler.js';

const dirs = [];
const servers = [];
afterEach(() => {
  for (const s of servers.splice(0)) { s.closeAllConnections?.(); s.close(); }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-stab-'));
  dirs.push(d);
  return d;
}

const HW_CPU = { os: 'linux', cpus: 4, ramBytes: 8e9, freeRamBytes: 3e9, gpu: null, diskFreeBytes: 100e9 };
const HW_GPU = { os: 'win32', cpus: 8, ramBytes: 16e9, freeRamBytes: 6e9, gpu: { name: 'GeForce', vramBytes: 8e9, backend: 'cuda' }, diskFreeBytes: 100e9 };
const fakeBrain = (name) => ({ id: 'local', label: name, kind: 'local', info: () => ({ model: name, gpu: 'cpu', gpuLayers: 0, totalLayers: 25, contextSize: 4096 }), chat: async () => ({ text: 'ok' }) });

describe('free memory', () => {
  it('reads MemAvailable on Linux and the reclaimable pages of vm_stat on macOS, not the tiny os.freemem()', () => {
    const meminfo = 'MemTotal:       16000000 kB\nMemFree:          300000 kB\nMemAvailable:    9000000 kB\n';
    expect(availableMemory({ platform: 'linux', readFile: () => meminfo, freemem: () => 3e8 })).toBe(9000000 * 1024);
    const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               20000.\nPages active:                            300000.\nPages inactive:                          250000.\nPages speculative:                        10000.\nPages purgeable:                          20000.\n';
    // A 16 GB Mac: about 50 MB "free" by os.freemem(), 4.9 GB that a model can use.
    expect(availableMemory({ platform: 'darwin', vmStat: () => vm, freemem: () => 5e7 })).toBe((20000 + 250000 + 10000 + 20000) * 16384);
    expect(availableMemory({ platform: 'win32', freemem: () => 7e9 })).toBe(7e9);
    expect(availableMemory({ platform: 'darwin', vmStat: () => null, freemem: () => 5e7 })).toBe(5e7);
  });

  it('lets the 0.5B model load with 1 GB available and a 7B on a GPU with 1 GB of RAM free', () => {
    expect(ramNeeded(0.49e9, false)).toBeLessThan(1e9);
    expect(ramNeeded(4.7e9, true)).toBeLessThan(1e9);
    // Apple unified memory and the CPU hold the weights: the file counts.
    expect(ramNeeded(4.7e9, true, { unified: true })).toBeGreaterThan(4.7e9);
    expect(ramNeeded(4.7e9, false, { ctx: 8192 })).toBeGreaterThan(ramNeeded(4.7e9, false, { ctx: 4096 }));
  });
});

describe('local runtime start', () => {
  it('a GPU build that does not start is a no_gpu error, and the runtime is never asked to build from source', async () => {
    const asked = [];
    const mod = { getLlama: async (o) => { asked.push(o); throw new Error('libcuda.so.1: cannot open shared object file'); } };
    const file = path.join(tmp(), 'm.gguf');
    fs.writeFileSync(file, 'x');
    await expect(createLocalBrain({ mod, modelPath: file, gpu: true, freeMem: () => 8e9 })).rejects.toMatchObject({ code: 'no_gpu' });
    await expect(createLocalBrain({ mod, modelPath: file, gpu: false, freeMem: () => 8e9 })).rejects.toMatchObject({ code: 'runtime_broken' });
    expect(asked.every((o) => o.build === 'never')).toBe(true);
  });

  it('names a damaged file, a model the runtime does not know and memory that ran out', () => {
    expect(loadErrorCode(new Error('gguf_init_from_file: invalid magic characters'), false)).toBe('bad_file');
    expect(loadErrorCode(new Error('llama_model_load: error loading model: unknown model architecture: qwen9'), false)).toBe('unsupported');
    expect(loadErrorCode(new Error('ggml_backend_cuda_buffer_type_alloc_buffer: cudaMalloc failed: out of memory'), true)).toBe('vram');
    expect(loadErrorCode(new Error('something else'), true)).toBe('no_gpu');
    expect(loadErrorCode(new Error('something else'), false)).toBe('load_failed');
  });
});

function manager({ hardware = HW_GPU, cached = () => true, createLocal, env = {}, flags = {} } = {}) {
  const bus = new EventBus();
  const home = tmp();
  const m = new BrainManager({
    bus, scheduler: new Scheduler(bus), home, hardware, flags, env,
    fetchImpl: async () => { throw new TypeError('no network in tests'); },
    isCachedImpl: (h, p) => cached(p),
    loadRuntimeImpl: async () => ({ mod: {}, version: 't', entry: 'x' }),
    createLocalImpl: createLocal
  });
  return { m, bus, home };
}

describe('GPU to CPU fallback', () => {
  it('loads the same model on the CPU when the GPU build fails, without asking for another download', async () => {
    const loads = [];
    const { m, bus } = manager({
      createLocal: async (o) => {
        loads.push({ name: o.name, gpu: o.gpu, file: o.modelPath });
        if (o.gpu) throw Object.assign(new Error('no GPU backend (CUDA, Vulkan or Metal) could be loaded'), { code: 'no_gpu' });
        return fakeBrain(o.name);
      }
    });
    await m.start();
    expect(loads.length).toBe(2);
    expect(loads[0].gpu).toBe(true);
    expect(loads[1]).toMatchObject({ gpu: false, name: loads[0].name, file: loads[0].file });
    expect(bus.events.some((e) => e.type === 'models.consent.required')).toBe(false);
    const fb = bus.events.find((e) => e.type === 'brain.fallback').data;
    expect(fb.to).toMatchObject({ gpu: false, model: loads[0].name });
    expect(bus.state.brain.state).toBe('ready');
  });

  it('not enough memory on the CPU ends in no_memory with the buttons smaller model, retry, models', async () => {
    const { m, bus } = manager({
      hardware: HW_CPU,
      createLocal: async () => { throw Object.assign(new Error('Not enough free RAM to load the model'), { code: 'no_memory', hint: 'Close some apps' }); }
    });
    await m.start();
    expect(bus.state.brain.state).toBe('error');
    expect(bus.state.brain.code).toBe('no_memory');
    const status = bus.events.filter((e) => e.type === 'brain.status').pop().data;
    const ids = status.actions.map((a) => a.id);
    expect(ids).toContain('retry');
    expect(ids).toContain('models');
    if (ids.includes('smaller')) expect(status.actions.find((a) => a.id === 'smaller')).toMatchObject({ model: expect.any(String), bytes: expect.any(Number) });
  });

  it('a damaged file is deleted and downloaded once more; the second failure shows download again', async () => {
    const { m, bus } = manager({
      hardware: HW_CPU,
      cached: () => true,
      createLocal: async () => { throw Object.assign(new Error('invalid magic characters'), { code: 'bad_file' }); }
    });
    await m.start();
    expect(bus.state.brain.state).toBe('error');
    expect(bus.state.brain.code).toBe('bad_file');
    const status = bus.events.filter((e) => e.type === 'brain.status').pop().data;
    expect(status.actions[0]).toMatchObject({ id: 'redownload', model: expect.any(String) });
  });

  it('models.fix cpu starts again on the CPU', async () => {
    const loads = [];
    let gpuBroken = true;
    const { m, bus } = manager({
      createLocal: async (o) => {
        loads.push(o.gpu);
        if (gpuBroken) throw Object.assign(new Error('nope'), { code: 'load_failed' });
        return fakeBrain(o.name);
      }
    });
    await m.start();
    expect(bus.state.brain.state).toBe('error');
    gpuBroken = false;
    m.fix({ action: 'cpu' });
    await m.running;
    expect(loads.at(-1)).toBe(false);
    expect(bus.state.brain.state).toBe('ready');
    expect(() => m.fix({ action: 'explode' })).toThrow(/unknown action/);
    // The same through the command the chat buttons send.
    const cmds = new Map();
    class CommandError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
    registerModelCommands((type, fn) => cmds.set(type, fn), () => m, CommandError, bus);
    await expect(cmds.get('models.fix')({ action: 'retry' })).resolves.toMatchObject({ ok: true, action: 'retry' });
    await expect(cmds.get('models.fix')({ action: 'explode' })).rejects.toMatchObject({ code: 'bad_request' });
    await m.running;
  });
});

describe('smoke hooks', () => {
  it('reads the model from the environment, never over a command line flag', () => {
    expect(smokeFlags({ HIVEDESK_MODEL_PATH: '/m/q.gguf', HIVEDESK_GPU: '0', HIVEDESK_CTX: '2048' }, {}).flags).toEqual({ model: '/m/q.gguf', brain: 'local', gpu: false, ctx: 2048 });
    expect(smokeFlags({ HIVEDESK_MODEL_ID: 'qwen2.5-0.5b:Q4_K_M' }, {}).flags).toEqual({ modelId: 'qwen2.5-0.5b:Q4_K_M', brain: 'local' });
    expect(smokeFlags({ HIVEDESK_MODEL_URL: 'https://x/y.gguf', HIVEDESK_MODEL_SHA256: 'ab' }, {}).flags).toMatchObject({ modelUrl: 'https://x/y.gguf', modelSha256: 'ab' });
    expect(smokeFlags({ HIVEDESK_MODEL_PATH: '/m/q.gguf' }, { model: '/other.gguf' }).flags).toEqual({});
    expect(smokeFlags({ HIVEDESK_MODEL_PATH: '/m/q.gguf' }, { brain: 'ollama' }).flags).toEqual({});
  });

  it('HIVEDESK_MODEL_PATH loads that file with no dialog and reports ready', async () => {
    const dir = tmp();
    const file = path.join(dir, 'tiny.gguf');
    fs.writeFileSync(file, 'GGUF');
    const { m, bus } = manager({ hardware: HW_CPU, env: { HIVEDESK_MODEL_PATH: file, HIVEDESK_GPU: '0' }, createLocal: async (o) => { expect(o.modelPath).toBe(file); expect(o.gpu).toBe(false); return fakeBrain(o.name); } });
    await m.start();
    expect(bus.state.brain).toMatchObject({ state: 'ready', model: 'tiny.gguf' });
    expect(bus.events.some((e) => e.type === 'models.consent.required')).toBe(false);
  });

  it('HIVEDESK_MODEL_ID counts as the yes for that catalog file', () => {
    const { m } = manager({ env: { HIVEDESK_MODEL_ID: 'qwen2.5-0.5b:Q4_K_M' }, createLocal: async (o) => fakeBrain(o.name) });
    expect(m.cliConsent.has(resolvePick('qwen2.5-0.5b:Q4_K_M').id)).toBe(true);
  });

  it('HIVEDESK_MODEL_URL without a checksum is refused with a clear message', async () => {
    const { m, bus } = manager({ hardware: HW_CPU, env: { HIVEDESK_MODEL_URL: 'https://example.invalid/x.gguf' }, createLocal: async (o) => fakeBrain(o.name) });
    await m.start();
    expect(bus.state.brain).toMatchObject({ state: 'error', code: 'no_checksum' });
  });
});

describe('a stalled download', () => {
  it('ends after the stall time and resumes by itself from where it stopped, then verifies the SHA-256', async () => {
    const body = crypto.randomBytes(200 * 1024);
    const sha = crypto.createHash('sha256').update(body).digest('hex');
    const seen = [];
    const s = http.createServer((req, res) => {
      const m = /bytes=(\d+)-/.exec(req.headers.range || '');
      const start = m ? Number(m[1]) : 0;
      seen.push(start);
      if (seen.length === 1) {
        // Half the file, then nothing: the connection stays open.
        res.writeHead(200, { 'content-length': body.length });
        res.write(body.subarray(0, 100 * 1024));
        return;
      }
      res.writeHead(206, { 'content-length': body.length - start, 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` });
      res.end(body.subarray(start));
    });
    servers.push(s);
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${s.address().port}/m.gguf`;
    const retries = [];
    const out = await downloadModel({ id: 't', name: 'T', files: [{ file: 't.gguf', bytes: body.length, sha256: sha, url }], bytes: body.length },
      { home: tmp(), stallMs: 300, netRetries: 3, netRetryDelayMs: 10, onRetry: (r) => retries.push(r) });
    expect(fs.readFileSync(out).equals(body)).toBe(true);
    expect(seen).toEqual([0, 100 * 1024]);
    expect(retries[0]).toMatchObject({ attempt: 1, code: 'no_network' });
  });

  it('a host that cannot be reached fails at once instead of retrying', async () => {
    const t0 = Date.now();
    await expect(downloadModel({ id: 't', name: 'T', files: [{ file: 't.gguf', bytes: 10, sha256: 'a'.repeat(64), url: 'http://127.0.0.1:9/x' }], bytes: 10 },
      { home: tmp(), netRetries: 3, netRetryDelayMs: 2000 })).rejects.toMatchObject({ code: 'no_network' });
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe('a model given by path', () => {
  it('loads before the hardware was measured (the Windows smoke run failed on a null in the model pool)', async () => {
    const dir = tmp();
    const file = path.join(dir, 'qwen2.5-0.5b-instruct-q4_k_m.gguf');
    fs.writeFileSync(file, 'GGUF');
    const { m, bus } = manager({
      hardware: null,
      flags: { model: file, brain: 'local' },
      createLocal: async (o) => {
        if (o.gpu) throw Object.assign(new Error('no GPU backend (CUDA, Vulkan or Metal) could be loaded'), { code: 'no_gpu' });
        return fakeBrain(o.name);
      }
    });
    await m.start();
    expect(bus.state.brain.detail || '').not.toMatch(/ramBytes/);
    expect(bus.state.brain.state).toBe('ready');
    expect(m.hardware).toBeTruthy();
    // The automatic router answers with it although its file is outside the models folder (the smoke run on
    // all three systems got "no installed model can run this turn" here).
    const r = await m.brain.chat([{ role: 'user', content: 'oi' }], { turn: { workerId: 'chat' } });
    expect(r.text).toBe('ok');
  });
});
