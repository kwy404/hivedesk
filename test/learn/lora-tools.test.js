// The fine-tune flow on a machine without a trainer (state, dataset files, adapter files checked and registered),
// the learned context for answers outside the assisted runner, and the chat tools run one at a time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { loraPlan, loraState, exportDataset, ggufMeta, checkAdapterFile } from '../../src/learn/lora.js';
import { createLearn } from '../../src/learn/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-lora-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A GGUF file with only metadata (strings and one float). */
function gguf(meta) {
  const parts = [Buffer.from('GGUF'), u32(3), u64(0), u64(Object.keys(meta).length)];
  for (const [k, v] of Object.entries(meta)) {
    parts.push(gstr(k));
    if (typeof v === 'number') { parts.push(u32(6)); const b = Buffer.alloc(4); b.writeFloatLE(v); parts.push(b); } else { parts.push(u32(8), gstr(v)); }
  }
  return Buffer.concat(parts);
}
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }
function u64(v) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; }
function gstr(s) { const t = Buffer.from(s, 'utf8'); return Buffer.concat([u64(t.length), t]); }

describe('fine-tune state', () => {
  it('says what is missing in one word', () => {
    expect(loraState(loraPlan({ hardware: {}, examples: 100 }))).toBe('needs_gpu');
    expect(loraState(loraPlan({ hardware: { gpu: { backend: 'cuda', vramBytes: 24e9 } }, examples: 3, model: { paramsB: 4 } }))).toBe('needs_examples');
    expect(loraState(loraPlan({ hardware: { gpu: { backend: 'cuda', vramBytes: 24e9 } }, examples: 80, model: { paramsB: 4 } }))).toBe('ready');
  });

  it('writes the dataset as chat format JSONL with a held out part', () => {
    const ex = Array.from({ length: 12 }, (_, i) => ({ prompt: `pergunta ${i}`, answer: `resposta ${i}` }));
    const r = exportDataset(ex, path.join(tmp, 'ds'));
    expect(r.counts.train + r.counts.test).toBe(12);
    expect(r.counts.test).toBeGreaterThan(0);
    const lines = fs.readFileSync(r.train, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(r.counts.train);
    expect(lines[0].messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(fs.readFileSync(r.test, 'utf8').trim().split('\n')).toHaveLength(r.counts.test);
  });

  it('reads GGUF metadata and accepts only LoRA adapters', async () => {
    const ad = path.join(tmp, 'a.gguf');
    fs.writeFileSync(ad, gguf({ 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'qwen2', 'adapter.lora.alpha': 16 }));
    expect(ggufMeta(fs.readFileSync(ad)).meta['adapter.type']).toBe('lora');
    const c = await checkAdapterFile(ad);
    expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(c.alpha).toBe(16);
    expect(c.arch).toBe('qwen2');
    const model = path.join(tmp, 'm.gguf');
    fs.writeFileSync(model, gguf({ 'general.type': 'model', 'general.architecture': 'qwen2' }));
    await expect(checkAdapterFile(model)).rejects.toMatchObject({ code: 'not_adapter' });
    fs.writeFileSync(path.join(tmp, 'x.bin'), 'not a gguf at all, just text');
    await expect(checkAdapterFile(path.join(tmp, 'x.bin'))).rejects.toMatchObject({ code: 'bad_file' });
    await expect(checkAdapterFile(path.join(tmp, 'none.gguf'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('runs the flow through the learn area: state, dataset, add, activate, rollback', async () => {
    const learn = createLearn({ dir: path.join(tmp, 'learn'), hardware: async () => ({ gpu: null }) });
    expect(() => learn.loraDataset()).toThrow(/thumbs up/);
    for (let i = 0; i < 3; i++) learn.feedback.record({ prompt: `como resumir o capitulo ${i}`, answer: `um resumo curto ${i}`, rating: 1 });
    const st = await learn.lora();
    expect(st.state).toBe('needs_gpu');
    expect(st.trainer.bundled).toBe(false);
    expect(st.dataset.train).toBe(3);
    const ds = learn.loraDataset();
    expect(fs.existsSync(ds.train)).toBe(true);
    const ad = path.join(tmp, 'b.gguf');
    fs.writeFileSync(ad, gguf({ 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'qwen2' }));
    const { adapter } = await learn.addAdapter({ file: ad });
    expect(adapter.base).toBe('qwen2');
    expect(learn.adapters.activate(adapter.id).id).toBe(adapter.id);
    expect(learn.adapters.rollback()).toBe(null);
    expect(learn.adapters.rollback().id).toBe(adapter.id);
  });
});

describe('learned context and tools', () => {
  it('gives memories and similar feedback for answers outside the assisted runner', () => {
    const learn = createLearn({ dir: null });
    learn.profile.add({ text: 'Meu nome é Ana e eu estudo enfermagem', kind: 'fact', source: 'user' });
    const fb = learn.feedback.record({ prompt: 'explique osmose em poucas linhas', answer: 'Osmose é a passagem de água pela membrana.', rating: 1 });
    const c = learn.assistant.context('explique osmose para a prova');
    expect(c.text).toContain('enfermagem');
    expect(c.text).toContain('They liked this answer');
    expect(c.examples).toEqual([fb.id]);
    learn.setSettings({ memory: false, learnFeedback: false });
    expect(learn.assistant.context('explique osmose para a prova').text).toBe('');
  });

  it('runs the calculator and the JS runner one at a time', async () => {
    const learn = createLearn({ dir: null });
    expect((await learn.runTool({ tool: 'calculator', args: { expression: '2^10 + sqrt(16)' } })).text).toBe('2^10 + sqrt(16) = 1028');
    const js = await learn.runTool({ tool: 'run_js', args: { code: 'print(stats.mean([1,2,3,4])); return 6*7' } });
    expect(js.text).toContain('2.5');
    expect(js.text).toContain('42');
    expect((await learn.runTool({ tool: 'nope' })).error).toBe(true);
  });

  it('caps a huge print of the JS runner inside the sandbox', async () => {
    const learn = createLearn({ dir: null });
    const r = await learn.runTool({ tool: 'run_js', args: { code: "print('x'.repeat(500000)); return 1" } });
    expect(r.error).toBeFalsy();
    expect(r.text).toContain('[output cut]');
    expect(r.text.length).toBeLessThan(21000);
  }, 20000);
});

describe('memory from the chat', () => {
  it('keeps only the sentence to remember when a request follows it', async () => {
    const { detectMemory } = await import('../../src/learn/profile.js');
    expect(detectMemory('Lembre que minha cor favorita é verde-musgo. Explique a fotossíntese.').text).toBe('minha cor favorita é verde-musgo');
    expect(detectMemory('Lembre que eu moro em Salvador').text).toBe('eu moro em Salvador');
  });
});
