#!/usr/bin/env node
// Speed of the chat: time to the first token, tokens per second and how much of the prompt the KV cache
// saves on the next turn of the same conversation, with another job's turn in between (the crew, a title).
//   node eval/speed.mjs --brain fake
//   node eval/speed.mjs --brain gguf:/models/qwen3-0.6b.gguf,seq=1    (one shared KV slot: before)
//   node eval/speed.mjs --brain gguf:/models/qwen3-0.6b.gguf,seq=2    (a slot per chat: after)
// Prints one JSON line per turn and a summary; --out writes the summary to a file.
import fs from 'node:fs';
import { openBrain } from './brains.mjs';
import { systemPrompt } from '../src/chat/prompts.js';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const spec = arg('brain', 'fake');
const maxTokens = Number(arg('tokens', 96));
const reasoning = arg('reasoning', 'off') === 'on';

const brain = await openBrain(spec, { respond: () => 'A fotossintese e o processo em que as plantas usam a luz do sol, a agua e o gas carbonico para produzir glicose e liberar oxigenio. '.repeat(3), tokenDelayMs: 4 });
const system = systemPrompt({ task: 'chat', lang: 'pt-BR', brief: false });
const convo = [{ role: 'system', content: system }];
const questions = ['O que e fotossintese? Responda em duas frases.', 'E por que as folhas sao verdes?', 'Resuma tudo em uma frase.'];
const turns = [];

async function timed(messages, cacheKey) {
  const t0 = Date.now();
  let first = 0;
  const r = await brain.chat(messages, {
    maxTokens, temperature: 0.2, cacheKey, reasoning, budget: 256,
    onToken: () => { first ||= Date.now(); }, onThought: () => { first ||= Date.now(); }
  });
  const end = Date.now();
  const n = r.completionTokens || Math.round((r.text || '').length / 4);
  return {
    text: r.text, ttftMs: r.ttftMs ?? (first ? first - t0 : null), tps: r.tps ?? (first && n > 1 ? Math.round(((n - 1) / ((end - first) / 1000)) * 10) / 10 : null),
    promptTokens: r.promptTokens ?? null, completionTokens: n, cachedTokens: r.cachedTokens ?? null, ms: end - t0
  };
}

for (const [i, q] of questions.entries()) {
  convo.push({ role: 'user', content: q });
  const r = await timed(convo, 'chat:speed');
  convo.push({ role: 'assistant', content: r.text });
  const row = { turn: i + 1, ...r, text: undefined };
  turns.push(row);
  console.log(JSON.stringify(row));
  // Another job's turn between two chat turns (the crew or a conversation title) on the same model.
  const other = await timed([{ role: 'system', content: 'You write short titles.' }, { role: 'user', content: `Title for: ${q}` }], undefined);
  console.log(JSON.stringify({ other: true, promptTokens: other.promptTokens, ms: other.ms }));
}
const avg = (k, from = 0) => { const v = turns.slice(from).map((t) => t[k]).filter((x) => Number.isFinite(x)); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
const summary = {
  brain: spec, info: brain.info?.() || {}, maxTokens, reasoning,
  firstTurn: { ttftMs: turns[0].ttftMs, promptTokens: turns[0].promptTokens, tps: turns[0].tps },
  laterTurns: { ttftMs: avg('ttftMs', 1), promptTokens: avg('promptTokens', 1), tps: avg('tps', 1) },
  date: new Date().toISOString()
};
console.log(JSON.stringify(summary, null, 1));
if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify({ summary, turns }, null, 1) + '\n');
await brain.close?.();
