// Brains over HTTP: Ollama (native API, schema as `format`), LM Studio and any OpenAI compatible endpoint.
import { withSchema, estimateTokens, messagesChars } from './types.js';
import { simplifySchema } from './schema.js';
import { cacheFields } from '../fastcode/cache.js';

export const OLLAMA_URL = 'http://127.0.0.1:11434';
export const LMSTUDIO_URL = 'http://127.0.0.1:1234/v1';

/**
 * Reads a streamed body line by line. Bytes of one character split across two chunks (accents, emoji) are
 * joined by the streaming decoder; the end flushes it, so a last character is never lost.
 */
export async function readLines(res, onLine) {
  const decoder = new TextDecoder();
  let buf = '';
  const drain = () => {
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  };
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    drain();
  }
  buf += decoder.decode();
  drain();
  if (buf.trim()) onLine(buf.trim());
}

/** A failed request to a model server as an error with a code the chat can explain. */
function httpFail(backend, status, text) {
  const code = status === 503 ? 'loading' : status === 401 || status === 403 ? 'auth' : status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : 'model_error';
  return Object.assign(new Error(`${backend}: ${text}`), { code, status });
}

/** fetch that turns a refused connection into code model_offline (the model server is not running). */
async function post(f, url, init, backend) {
  try {
    return await f(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    const c = err?.cause?.code || err?.code || '';
    if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|UND_ERR_SOCKET|ETIMEDOUT/.test(String(c)) || err instanceof TypeError) {
      throw Object.assign(new Error(`${backend} is not answering: ${String(err?.message || err)}`), { code: 'model_offline' });
    }
    throw err;
  }
}

async function failText(res) {
  let t = '';
  try { t = await res.text(); } catch { /* none */ }
  return `HTTP ${res.status}${t ? ': ' + t.slice(0, 300) : ''}`;
}

/**
 * Ollama native chat. Ollama 0.5+ accepts a JSON schema in `format` and constrains the output with it.
 * @param {{ url?: string, model: string, id?: string, fetchImpl?: typeof fetch, ctx?: number }} opts
 */
export function createOllamaBrain(opts) {
  const url = (opts.url || OLLAMA_URL).replace(/\/$/, '');
  const f = opts.fetchImpl || fetch;
  const raw = async (messages, options = {}) => {
    const started = Date.now();
    const body = {
      model: opts.model,
      messages,
      stream: true,
      options: { temperature: options.temperature ?? 0.2, num_predict: options.maxTokens ?? 1024, num_ctx: opts.ctx || 8192 }
    };
    if (options.schema) body.format = simplifySchema(options.schema);
    const res = await f(`${url}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: options.signal });
    if (!res.ok) throw new Error(`Ollama: ${await failText(res)}`);
    let text = '';
    let promptTokens = 0;
    let completionTokens = 0;
    await readLines(res, (line) => {
      let j;
      try { j = JSON.parse(line); } catch { return; }
      if (j.error) throw new Error(`Ollama: ${j.error}`);
      const piece = j.message?.content || '';
      if (piece) { text += piece; options.onToken?.(piece); }
      if (j.done) { promptTokens = j.prompt_eval_count || 0; completionTokens = j.eval_count || 0; }
    });
    return { text, promptTokens: promptTokens || estimateTokens('x'.repeat(messagesChars(messages))), completionTokens: completionTokens || estimateTokens(text), ms: Date.now() - started, model: opts.model };
  };
  return {
    id: opts.id || 'ollama',
    label: `Ollama: ${opts.model}`,
    kind: 'local',
    info: () => ({ backend: 'ollama', model: opts.model, url }),
    chat: withSchema(raw)
  };
}

/**
 * OpenAI compatible chat completions (LM Studio, llama.cpp server, hosted endpoints).
 * @param {{ url: string, model: string, key?: string, id?: string, backend?: string, fetchImpl?: typeof fetch }} opts
 */
export function createOpenAIBrain(opts) {
  const url = opts.url.replace(/\/$/, '');
  const f = opts.fetchImpl || fetch;
  let schemaSupported = true;
  const raw = async (messages, options = {}) => {
    const started = Date.now();
    const body = {
      model: opts.model,
      messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 1024,
      stream: true,
      stream_options: { include_usage: true }
    };
    // llama-server: keep the prompt in the KV cache and the same slot per chat or project (src/fastcode/cache.js)
    if (opts.backend === 'llama-server') Object.assign(body, cacheFields({ cacheKey: options.cacheKey, slots: opts.slots }));
    if (options.schema && schemaSupported) {
      body.response_format = { type: 'json_schema', json_schema: { name: 'answer', schema: simplifySchema(options.schema), strict: false } };
    }
    const headers = { 'content-type': 'application/json' };
    if (opts.key) headers.authorization = `Bearer ${opts.key}`;
    const backend = opts.backend || 'endpoint';
    let res = await post(f, `${url}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: options.signal }, backend);
    if (!res.ok && body.response_format && res.status === 400) {
      // The endpoint does not know json_schema: fall back to validation and retry.
      schemaSupported = false;
      delete body.response_format;
      res = await post(f, `${url}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: options.signal }, backend);
    }
    if (!res.ok) throw httpFail(backend, res.status, await failText(res));
    let text = '';
    let thought = '';
    let usage = null;
    let finish = null;
    let done = false;
    const type = res.headers.get('content-type') || '';
    if (type.includes('application/json')) {
      const j = await res.json();
      if (j.error) throw Object.assign(new Error(`${backend}: ${j.error.message || JSON.stringify(j.error).slice(0, 300)}`), { code: 'model_error' });
      text = j.choices?.[0]?.message?.content || '';
      finish = j.choices?.[0]?.finish_reason || null;
      usage = j.usage;
      done = true;
      if (text) options.onToken?.(text);
    } else {
      await readLines(res, (line) => {
        // llama-server and others send `error: {...}` or `data: {"error": ...}` when the model fails mid answer;
        // it used to be skipped, so the answer ended empty with no message.
        const isError = line.startsWith('error:');
        if (!line.startsWith('data:') && !isError) return;
        const data = line.slice(isError ? 6 : 5).trim();
        if (data === '[DONE]') { done = true; return; }
        let j;
        try { j = JSON.parse(data); } catch { return; }
        if (isError || j.error) {
          const e = isError ? j : j.error;
          throw Object.assign(new Error(`${backend}: ${e?.message || (typeof e === 'string' ? e : JSON.stringify(e).slice(0, 300))}`), { code: 'model_error', partial: text });
        }
        const c = j.choices?.[0];
        // Thinking models on llama-server stream their reasoning apart (reasoning_content).
        const think = c?.delta?.reasoning_content || c?.delta?.reasoning || '';
        if (think) { thought += think; options.onThought?.(think); }
        const piece = c?.delta?.content || '';
        if (piece) { text += piece; options.onToken?.(piece); }
        if (c?.finish_reason) finish = c.finish_reason;
        if (j.usage) usage = j.usage;
      }).catch((err) => {
        if (err?.code === 'model_error' || options.signal?.aborted) throw err;
        // The socket dropped while reading ("terminated"): the same as a stream that closed early.
        if (!done && !finish) throw Object.assign(new Error(`${backend}: the answer stopped in the middle (${String(err?.message || err)})`), { code: 'stream_closed', partial: text });
      });
      // The server closed the stream before it said it was done (it crashed or was killed): never pass a cut
      // answer off as a whole one.
      if (!done && !finish) {
        throw Object.assign(new Error(`${backend}: the answer stopped in the middle (the model server closed the connection)`), { code: 'stream_closed', partial: text });
      }
    }
    return {
      text,
      ...(thought ? { thought } : {}),
      ...(finish === 'length' ? { truncated: true } : {}),
      promptTokens: usage?.prompt_tokens || estimateTokens('x'.repeat(messagesChars(messages))),
      completionTokens: usage?.completion_tokens || estimateTokens(text),
      ms: Date.now() - started,
      model: opts.model
    };
  };
  return {
    id: opts.id || opts.backend || 'openai',
    label: `${opts.backend === 'lmstudio' ? 'LM Studio' : 'Endpoint'}: ${opts.model}`,
    kind: 'local',
    info: () => ({ backend: opts.backend || 'openai', model: opts.model, url }),
    chat: withSchema(raw)
  };
}

async function getJson(f, url, ms = 1500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await f(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Lists Ollama models, or null when Ollama is not running. */
export async function probeOllama(url = OLLAMA_URL, f = fetch) {
  const j = await getJson(f, `${url.replace(/\/$/, '')}/api/tags`);
  if (!j || !Array.isArray(j.models)) return null;
  return j.models.map((m) => m.name || m.model).filter(Boolean);
}

/** Lists LM Studio models, or null when LM Studio is not running. */
export async function probeLmStudio(url = LMSTUDIO_URL, f = fetch) {
  const j = await getJson(f, `${url.replace(/\/$/, '')}/models`);
  if (!j || !Array.isArray(j.data)) return null;
  return j.data.map((m) => m.id).filter((id) => id && !/embed/i.test(id));
}

/** Prefers a qwen2.5-coder model, then any coder model, then the first one. */
export function pickServerModel(models) {
  if (!models || !models.length) return null;
  return models.find((m) => /qwen2\.5-coder/i.test(m)) || models.find((m) => /coder|code/i.test(m)) || models[0];
}
