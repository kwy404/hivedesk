import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyEdit, parseBlocks, applyBlocks, similarity, savedByDiff } from '../../src/fastcode/apply.js';
import { speedConfig, draftFor, codeServerArgs, archOf } from '../../src/fastcode/flags.js';
import { slotFor, cacheFields } from '../../src/fastcode/cache.js';
import { classifyCodeTask, profileOf, pickCoder } from '../../src/fastcode/route.js';
import { readDraft, createDraftStream, decodePartial } from '../../src/fastcode/stream.js';
import { parallelLimit, runLimited, independentWaves } from '../../src/fastcode/parallel.js';
import { scaffoldFiles, writeScaffold, SCAFFOLD_IDS } from '../../src/fastcode/scaffolds.js';
import { trimCompletion, fimModel, createFim } from '../../src/fastcode/fim.js';
import { createFastCode } from '../../src/fastcode/plugin.js';
import { route, PROFILES } from '../../src/brain/catalog/router.js';

const FILE = [
  'function total(items) {',
  '  let sum = 0;',
  '  for (const it of items) {',
  '    sum += it.price;',
  '  }',
  '  return sum;',
  '}',
  ''
].join('\n');

describe('fast apply', () => {
  it('applies an exact unique edit', () => {
    const r = applyEdit(FILE, '    sum += it.price;', '    sum += it.price * it.qty;');
    expect(r.ok).toBe(true);
    expect(r.how).toBe('exact');
    expect(r.text).toContain('it.price * it.qty');
    expect(r.line).toBe(4);
  });

  it('refuses an exact text that appears twice', () => {
    const r = applyEdit('a\nb\na\n', 'a', 'c');
    expect(r.ok).toBe(false);
    expect(r.code).toBe('ambiguous');
  });

  it('ignores spaces at line ends', () => {
    const r = applyEdit(FILE, 'let sum = 0;   \n  for (const it of items) {  ', '  let sum = 1;\n  for (const it of items) {');
    expect(r.ok).toBe(true);
    expect(['trailing', 'indent']).toContain(r.how);
    expect(r.text).toContain('let sum = 1;');
  });

  it('matches with another indentation and re-indents the replacement', () => {
    const search = 'for (const it of items) {\n  sum += it.price;\n}';
    const replace = 'for (const it of items) {\n  if (!it) continue;\n  sum += it.price;\n}';
    const r = applyEdit(FILE, search, replace);
    expect(r.ok).toBe(true);
    expect(r.how).toBe('indent');
    expect(r.text).toContain('\n    if (!it) continue;\n');
    expect(r.text).toContain('\n  for (const it of items) {\n');
  });

  it('finds a block with a small copying slip (fuzzy)', () => {
    const search = '  for (const item of items) {\n    sum += it.price;\n  }';
    const r = applyEdit(FILE, search, '  for (const it of items) sum += it.price;');
    expect(r.ok).toBe(true);
    expect(r.how).toBe('fuzzy');
    expect(r.score).toBeGreaterThan(0.85);
    expect(r.text).toBe('function total(items) {\n  let sum = 0;\n  for (const it of items) sum += it.price;\n  return sum;\n}\n');
  });

  it('says not found when nothing is close and leaves fuzzy off when asked', () => {
    expect(applyEdit(FILE, 'class Banana extends Fruit {}', 'x').ok).toBe(false);
    expect(applyEdit(FILE, '  for (const item of items) {', 'x', { fuzzy: false }).code).toBe('not_found');
  });

  it('refuses a fuzzy match that is as close to two places', () => {
    const src = 'alpha();\nbeta(1);\ngamma();\nalpha();\nbeta(2);\ngamma();\n';
    const r = applyEdit(src, 'alpha();\nbeta(3);\ngamma();', 'x');
    expect(r.ok).toBe(false);
    expect(r.code).toBe('ambiguous');
  });

  it('appends with an empty search and creates a new file', () => {
    expect(applyEdit('', '', 'hello\n')).toMatchObject({ ok: true, text: 'hello\n', how: 'append' });
    expect(applyEdit('a\n', '', 'b\n').text).toBe('a\nb\n');
  });

  it('parses SEARCH/REPLACE blocks with paths and applies them in order', () => {
    const answer = [
      'Here is the change.',
      'src/total.js',
      '```js',
      '<<<<<<< SEARCH',
      '  let sum = 0;',
      '=======',
      '  let sum = 10;',
      '>>>>>>> REPLACE',
      '```',
      '<<<<<<< SEARCH',
      '  return sum;',
      '=======',
      '  return Math.round(sum);',
      '>>>>>>> REPLACE',
      'notes.md',
      '<<<<<<< SEARCH',
      '=======',
      '# Notes',
      '>>>>>>> REPLACE'
    ].join('\n');
    const { blocks, open } = parseBlocks(answer);
    expect(open).toBe(null);
    expect(blocks.map((b) => b.path)).toEqual(['src/total.js', 'src/total.js', 'notes.md']);
    const out = applyBlocks({ 'src/total.js': FILE }, blocks, { read: () => null });
    expect(out.results.every((r) => r.ok)).toBe(true);
    expect(out.files['src/total.js']).toContain('let sum = 10;');
    expect(out.files['src/total.js']).toContain('Math.round(sum)');
    expect(out.files['notes.md']).toBe('# Notes');
  });

  it('reports an unfinished block while it streams', () => {
    const { blocks, open } = parseBlocks('a.js\n<<<<<<< SEARCH\nold\n=======\nne');
    expect(blocks).toEqual([]);
    expect(open).toMatchObject({ path: 'a.js', search: 'old', replace: 'ne', phase: 'replace' });
  });

  it('measures similarity and the tokens a diff saves', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('abcd', 'abce')).toBe(0.75);
    const s = savedByDiff(35000, 350, 10);
    expect(s.tokens).toBe(9900);
    expect(s.ms).toBe(990000);
  });
});

describe('speculative decoding and KV reuse flags', () => {
  const installed = [
    { id: 'qwen2.5-coder-0.5b', path: '/m/qwen2.5-coder-0.5b.gguf', params: 0.5 },
    { id: 'qwen2.5-0.5b', path: '/m/qwen2.5-0.5b.gguf', params: 0.5 },
    { id: 'llama-3.2-1b', path: '/m/llama-1b.gguf', params: 1 }
  ];

  it('knows the tokenizer family of a model', () => {
    expect(archOf({ id: 'qwen2.5-coder-7b', arch: { type: 'qwen2' } })).toBe('qwen2');
    expect(archOf('qwen3-coder-30b-a3b')).toBe('qwen3moe');
    expect(archOf('llama-3.1-8b')).toBe('llama');
    expect(archOf('mistral-7b')).toBe(null);
  });

  it('picks a same family coder draft only when installed and small enough', () => {
    expect(draftFor({ id: 'qwen2.5-coder-7b', params: 7, arch: { type: 'qwen2' } }, installed)).toEqual({ id: 'qwen2.5-coder-0.5b', path: '/m/qwen2.5-coder-0.5b.gguf' });
    expect(draftFor({ id: 'qwen2.5-7b', params: 7, family: 'qwen2.5', arch: { type: 'qwen2' } }, installed.slice(1))).toEqual({ id: 'qwen2.5-0.5b', path: '/m/qwen2.5-0.5b.gguf' });
    // a 1.5B model gains nothing from a 0.5B draft
    expect(draftFor({ id: 'qwen2.5-1.5b', params: 1.5, arch: { type: 'qwen2' } }, installed)).toBe(null);
    expect(draftFor({ id: 'qwen3-8b', params: 8, arch: { type: 'qwen3' } }, installed)).toBe(null);
    // a llama arch with another tokenizer never gets the Llama 3 draft
    const llama = [{ id: 'llama-3.2-1b', path: '/m/llama-3.2-1b.gguf', params: 1, vocab: 128256 }];
    expect(draftFor({ id: 'deepseek-coder-6.7b', params: 6.7, arch: { type: 'llama', vocab: 32256 } }, llama)).toBe(null);
    expect(draftFor({ id: 'llama-3.1-8b', params: 8, arch: { type: 'llama', vocab: 128256 } }, llama)).toEqual({ id: 'llama-3.2-1b', path: '/m/llama-3.2-1b.gguf' });
  });

  it('uses the draft model when there is one, n-gram lookup for edits otherwise', () => {
    const withDraft = speedConfig({ task: 'edit', model: { id: 'qwen2.5-coder-7b', params: 7, arch: { type: 'qwen2' } }, installed });
    expect(withDraft).toMatchObject({ draft: '/m/qwen2.5-coder-0.5b.gguf', ngram: false, promptLookup: false, cachePrompt: true, cacheReuse: 256 });
    const noDraft = speedConfig({ task: 'edit', model: { id: 'mistral-7b', params: 7 }, installed });
    expect(noDraft).toMatchObject({ draft: null, ngram: true, promptLookup: true });
    const chat = speedConfig({ task: 'chat', model: { id: 'mistral-7b', params: 7 }, installed });
    expect(chat.ngram).toBe(false);
    const short = speedConfig({ task: 'edit', model: { id: 'qwen2.5-coder-7b', params: 7, arch: { type: 'qwen2' } }, installed, freeRam: 5e8, draftBytes: 6e8 });
    expect(short.draft).toBe(null);
    expect(short.why).toContain('draft_no_ram');
    expect(short.ngram).toBe(true);
  });

  it('builds llama-server flags for each plan', () => {
    const base = { model: '/m/big.gguf', port: 9000, ctx: 8192 };
    const a = codeServerArgs(base, speedConfig({ task: 'edit', model: { id: 'qwen2.5-coder-7b', params: 7, arch: { type: 'qwen2' } }, installed }));
    expect(a.join(' ')).toContain('-md /m/qwen2.5-coder-0.5b.gguf --draft-max 16 --draft-min 1');
    expect(a).not.toContain('--spec-type');
    expect(a.join(' ')).toContain('--cache-reuse 256');
    expect(a.join(' ')).toContain('-np 2');
    const b = codeServerArgs(base, speedConfig({ task: 'edit', model: { id: 'mistral-7b', params: 7 }, installed }));
    expect(b.join(' ')).toContain('--spec-type ngram-simple');
    expect(b).not.toContain('-md');
  });

  it('keeps a project on the same slot and asks llama-server to cache the prompt', () => {
    expect(slotFor('project-a', 4)).toBe(slotFor('project-a', 4));
    expect(slotFor('x', 1)).toBe(0);
    const spread = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k) => slotFor(k, 4)));
    expect(spread.size).toBeGreaterThan(1);
    expect(cacheFields({})).toEqual({ cache_prompt: true });
    expect(cacheFields({ cacheKey: 'p', slots: 2 })).toEqual({ cache_prompt: true, id_slot: slotFor('p', 2) });
  });
});

describe('the code router', () => {
  it('classifies simple edits, features and hard reasoning', () => {
    expect(classifyCodeTask('rename the variable total to sum')).toBe('edit');
    expect(classifyCodeTask('troca a cor do botao para azul')).toBe('edit');
    expect(classifyCodeTask('fix the typo in the title')).toBe('edit');
    expect(classifyCodeTask('create a login page with a form, validation and a dashboard after login')).toBe('code');
    expect(classifyCodeTask('why does the app deadlock when two users save at once?')).toBe('think');
    expect(classifyCodeTask('refactor the whole architecture into modules')).toBe('think');
    expect(classifyCodeTask('change the title', { files: 9 })).toBe('think');
    expect(profileOf('edit')).toBe('edit');
    expect(profileOf('think')).toBe('think');
  });

  it('has a fast coding profile and the router prefers the small coder for it', () => {
    expect(PROFILES.edit).toEqual({ task: 'coding', speed: 'fast', label: 'quick edits' });
    const hw = { ramBytes: 32e9, cpu: { cores: 8 }, gpu: { backend: 'cuda', vramBytes: 12e9, name: 'GPU' } };
    const installed = ['qwen2.5-coder-1.5b:Q4_K_M', 'qwen2.5-coder-14b:Q4_K_M'];
    const edit = route({ profile: 'edit', ctx: 4096, hw, installed });
    const think = route({ profile: 'think', ctx: 4096, hw, installed });
    expect(edit.choice).toBeTruthy();
    expect(think.choice).toBeTruthy();
    const size = (id) => Number(/(\d+(?:\.\d+)?)b/.exec(id)[1]);
    expect(size(edit.choice.id)).toBeLessThanOrEqual(size(think.choice.id));
  });

  it('picks the fast coder for edits and the strongest for hard work', () => {
    const list = [
      { id: 'qwen2.5-coder-1.5b:Q4_K_M', params: 1.5, quality: { coding: 45 } },
      { id: 'qwen2.5-coder-14b:Q4_K_M', params: 14, quality: { coding: 75 } }
    ];
    expect(pickCoder(list, 'edit').id).toBe('qwen2.5-coder-1.5b:Q4_K_M');
    expect(pickCoder(list, 'think').id).toBe('qwen2.5-coder-14b:Q4_K_M');
    expect(pickCoder([], 'edit')).toBe(null);
  });
});

describe('streaming writes', () => {
  it('reads the file being written out of an unfinished tool call', () => {
    const partial = '{"thought":"new page","tool":"write","args":{"path":"index.html","content":"<!doctype html>\\n<h1>Ol\\u00e1';
    expect(readDraft(partial)).toEqual({ tool: 'write', path: 'index.html', field: 'content', text: '<!doctype html>\n<h1>Olá', closed: false });
    expect(decodePartial('abc\\')).toEqual({ text: 'abc', closed: false });
    expect(decodePartial('a\\u00')).toEqual({ text: 'a', closed: false });
    expect(decodePartial('done" , ')).toEqual({ text: 'done', closed: true });
    expect(readDraft('{"tool":"read","args":{"path":"a"}}')).toBe(null);
  });

  it('streams drafts at most every minMs and once at the end', () => {
    let t = 0;
    const got = [];
    const s = createDraftStream({ onDraft: (d) => got.push(d.text), minMs: 100, now: () => t });
    const json = JSON.stringify({ tool: 'write_file', args: { path: 'a.js', content: 'const a = 1;\nconst b = 2;\n' } });
    for (const ch of json) { s.push(ch); t += 5; }
    s.done();
    expect(got.length).toBeGreaterThan(1);
    expect(got.length).toBeLessThan(json.length / 5);
    expect(got[got.length - 1]).toBe('const a = 1;\nconst b = 2;\n');
  });
});

describe('parallel sub-agents', () => {
  it('runs as many at once as RAM and slots allow', () => {
    expect(parallelLimit({ freeRam: 8e9, slots: 4, max: 4 }).limit).toBe(4);
    expect(parallelLimit({ freeRam: 1.5e9, slots: 4, perAgentBytes: 4e8 }).limit).toBe(1);
    expect(parallelLimit({ freeRam: 8e9, slots: 2, max: 4 })).toEqual({ limit: 2, why: 'slots' });
    expect(parallelLimit({ freeRam: 1.9e9, slots: 4, perAgentBytes: 4e8, max: 4 })).toEqual({ limit: 2, why: 'ram' });
  });

  it('never runs two writers of the same file in one wave', () => {
    const waves = independentWaves([{ files: ['a.js'] }, { files: ['b.js'] }, { files: ['a.js', 'c.js'] }]);
    expect(waves.length).toBe(2);
    expect(waves[0].length).toBe(2);
  });

  it('keeps the order and the limit', async () => {
    let running = 0;
    let peak = 0;
    const out = await runLimited([30, 10, 20, 5], 2, async (ms, i) => {
      running++; peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, ms));
      running--;
      return i;
    });
    expect(out).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);
  });
});

describe('scaffolds and ghost text', () => {
  it('writes a scaffold without overwriting files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-scaf-'));
    try {
      fs.writeFileSync(path.join(dir, 'index.html'), 'mine');
      const r = writeScaffold('static-site', dir, { title: 'Padaria <Sol>' });
      expect(r.skipped).toEqual(['index.html']);
      expect(r.written).toEqual(['style.css', 'app.js']);
      expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).toBe('mine');
      expect(scaffoldFiles('static-site', { title: 'Padaria <Sol>' }).files['index.html']).toContain('Padaria &lt;Sol&gt;');
      expect(JSON.parse(scaffoldFiles('vite-react', { title: 'Minha Loja' }).files['package.json']).name).toBe('minha-loja');
      expect(SCAFFOLD_IDS.length).toBeGreaterThanOrEqual(6);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('trims a completion that runs into the text after the cursor', () => {
    expect(trimCompletion('sum += x;\n  }\n  return sum;', '\n  return sum;\n}')).toBe('sum += x;\n  }');
    expect(trimCompletion('a\nb\nc\nd', '', { maxLines: 2 })).toBe('a\nb');
    expect(fimModel([{ id: 'qwen2.5-7b:Q4_K_M', modelId: 'qwen2.5-7b' }, { id: 'qwen2.5-coder-1.5b:Q4_K_M', modelId: 'qwen2.5-coder-1.5b' }]).id).toBe('qwen2.5-coder-1.5b:Q4_K_M');
  });

  it('asks /infill of a started server with the prefix and suffix', async () => {
    const calls = [];
    const fim = createFim({
      home: '/x', picks: () => [{ id: 'qwen2.5-coder-0.5b:Q8_0', modelId: 'qwen2.5-coder-0.5b', path: '/m/c.gguf' }], bin: () => '/bin/llama-server',
      start: async (o) => { calls.push(['start', o.model]); return { port: 4567, stop() { calls.push(['stop']); } }; },
      fetchImpl: async (url, init) => { calls.push(['fetch', url, JSON.parse(init.body)]); return { ok: true, json: async () => ({ content: 'return a + b;\n}\n\nfunction next() {', tokens_predicted: 9 }) }; }
    });
    expect(fim.status()).toMatchObject({ available: true, model: 'qwen2.5-coder-0.5b:Q8_0' });
    const r = await fim.complete({ prefix: 'function add(a, b) {\n  ', suffix: '\n}\n\nfunction next() {\n}' });
    expect(r.text).toBe('return a + b;');
    expect(calls[0]).toEqual(['start', '/m/c.gguf']);
    expect(calls[1][1]).toBe('http://127.0.0.1:4567/infill');
    expect(calls[1][2]).toMatchObject({ input_prefix: 'function add(a, b) {\n  ', cache_prompt: true, temperature: 0 });
    fim.stop();
    expect(createFim({ home: '/x', picks: () => [], bin: () => null }).status().reason).toBe('no_coder');
  });
});

describe('the fast code engine', () => {
  it('applies blocks, routes and counts the time saved', () => {
    const listeners = [];
    const frames = [];
    const bus = { on: (fn) => { listeners.push(fn); return () => {}; }, live: (t, d) => frames.push([t, d]) };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-fc-'));
    try {
      const e = createFastCode({ home: dir, workspace: dir, bus, picks: () => [], fim: { status: () => ({ available: false, reason: 'no_coder' }), stop() {}, accepted() {} } });
      listeners[0]({ type: 'turn.ended', data: { workerId: 'code', tps: 20, completionTokens: 100, ms: 5000 } });
      listeners[0]({ type: 'turn.ended', data: { workerId: 'chat', tps: 99, completionTokens: 100, ms: 1000 } });
      expect(e.status().speed.tps).toBe(20);
      const r = e.apply({ source: FILE, text: 'x.js\n<<<<<<< SEARCH\n  return sum;\n=======\n  return sum * 2;\n>>>>>>> REPLACE' });
      expect(r.results[0]).toMatchObject({ ok: true, how: 'exact' });
      expect(r.text).toContain('sum * 2');
      expect(e.status().speed.saved.tokens).toBeGreaterThan(0);
      expect(e.route({ text: 'rename foo to bar' })).toMatchObject({ kind: 'edit', profile: 'edit' });
      const s = e.scaffold({ id: 'node-cli', title: 'Tool', folder: 'tool' });
      expect(s.written).toContain('bin/cli.js');
      expect(() => e.scaffold({ id: 'node-cli', folder: '../out' })).toThrow(/inside/);
      expect(frames.some(([t]) => t === 'fastcode.stats')).toBe(true);
      e.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
