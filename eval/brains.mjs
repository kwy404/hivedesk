// The brain an eval runs against, from a command line spec:
//   fake                          the scripted fake brain (checks the runner, scores nothing real)
//   gguf:<path>[,draft=<path>][,seq=<n>][,ctx=<n>]
//                                 a local GGUF through node-llama-cpp (HIVEDESK_LLAMA_RUNTIME or --runtime
//                                 points at a node_modules folder that has it; the app's own cache works too)
//   openai:<base url>#<model>     an OpenAI compatible server (Ollama, LM Studio, llama.cpp server)
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createFakeBrain } from '../src/brain/fake.js';
import { createLocalBrain } from '../src/brain/local.js';
import { findRuntime } from '../src/brain/runtime.js';

/** Parses "gguf:/m.gguf,draft=/d.gguf,seq=2" into { kind, target, opts }. */
export function parseSpec(spec) {
  const s = String(spec || 'fake');
  const i = s.indexOf(':');
  const kind = i < 0 ? s : s.slice(0, i);
  const rest = i < 0 ? '' : s.slice(i + 1);
  if (kind === 'openai') {
    const [url, model] = rest.split('#');
    return { kind, target: url, opts: { model: model || '' } };
  }
  const [target, ...pairs] = rest.split(',');
  const opts = {};
  for (const p of pairs) {
    const [k, v] = p.split('=');
    if (k) opts[k.trim()] = v === undefined ? true : v.trim();
  }
  return { kind, target, opts };
}

/**
 * @param {string} spec
 * @param {{ runtime?: string, respond?: Function, tokenDelayMs?: number }} [o]
 */
export async function openBrain(spec, o = {}) {
  const { kind, target, opts } = parseSpec(spec);
  if (kind === 'fake') {
    return createFakeBrain({ respond: o.respond || (() => 'ok'), tokenDelayMs: o.tokenDelayMs ?? 0, model: 'fake' });
  }
  if (kind === 'gguf') {
    const dir = o.runtime || process.env.HIVEDESK_LLAMA_RUNTIME;
    let entry;
    if (dir) entry = path.join(dir, 'node-llama-cpp', 'dist', 'index.js');
    else entry = (await findRuntime(process.env.HIVEDESK_HOME ? path.resolve(process.env.HIVEDESK_HOME) : path.join(os.homedir(), '.hivedesk')))?.entry;
    if (!entry) throw new Error('node-llama-cpp not found: set HIVEDESK_LLAMA_RUNTIME to a node_modules folder that has it');
    const mod = await import(pathToFileURL(entry).href);
    return createLocalBrain({
      mod, modelPath: target, gpu: opts.gpu === 'true', contextSize: Number(opts.ctx) || 4096,
      sequences: Number(opts.seq) || 1, draftModelPath: opts.draft || undefined,
      flashAttention: opts.flash !== 'false', freeMem: () => 64e9
    });
  }
  if (kind === 'openai') return openaiBrain(target, opts.model);
  throw new Error(`unknown brain ${spec}`);
}

/** A minimal streaming OpenAI compatible brain (the app's own is src/brain/cloud.js; this one has no keys). */
function openaiBrain(base, model) {
  return {
    id: 'openai', kind: 'remote', info: () => ({ model }),
    async chat(messages, options = {}) {
      const started = Date.now();
      const r = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: options.signal,
        body: JSON.stringify({ model, messages, stream: true, max_tokens: options.maxTokens || 1024, temperature: options.temperature ?? 0.2 })
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      let text = '';
      let buf = '';
      let first = 0;
      let n = 0;
      const dec = new TextDecoder();
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let k;
        while ((k = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, k).trim();
          buf = buf.slice(k + 1);
          if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
          try {
            const d = JSON.parse(line.slice(5)).choices?.[0]?.delta || {};
            const piece = d.content || '';
            const thought = d.reasoning_content || d.reasoning || '';
            if (thought) { first ||= Date.now(); options.onThought?.(thought); }
            if (piece) { first ||= Date.now(); n++; text += piece; options.onToken?.(piece); }
          } catch { /* a keep alive line */ }
        }
      }
      const end = Date.now();
      return { text, completionTokens: n, ms: end - started, ttftMs: first ? first - started : null, tps: first && n > 1 ? Math.round(((n - 1) / ((end - first) / 1000)) * 10) / 10 : null, model };
    },
    async close() {}
  };
}
