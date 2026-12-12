// A second engine of the PACKAGED app driven by a scripted model, for the Dev mode stages whose point is the
// engine's behavior (restart and resume, plan mode, hooks, the fix loop, commits), not the words of a model:
//   startScriptedModel(answer)      -> { url, calls, close() } an OpenAI compatible endpoint on 127.0.0.1; answer
//                                      ({ messages, body, n }) returns the assistant text, an object (sent as
//                                      JSON text) or a Promise of either (a slow model is a Promise that waits)
//   startSecondEngine(ctx, o)       -> { client, baseUrl, token, engine, stop(), kill() } the packaged engine with
//                                      --brain openai on that endpoint, its own HIVEDESK_HOME and project folder
//   lastUser(messages) / systemOf(messages) / actionOf(answer) helpers for the answer functions
// Everything the engine does (scheduler, code plug-in, tools, git, commands) is the real packaged code; only the
// model's answers are scripted.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { startEngine, engineClient, freePort, killTree, exited } from './engine.mjs';

export const systemOf = (messages) => String(messages.find((m) => m.role === 'system')?.content || '');
export const lastUser = (messages) => String([...messages].reverse().find((m) => m.role === 'user')?.content || '');
export const allText = (messages) => messages.map((m) => String(m.content || '')).join('\n');
/** One action of the coding agent (src/code/agent.js ACTION_SCHEMA). */
export const act = (tool, args = {}, thought = tool) => ({ thought, tool, args });

export function startScriptedModel(answer) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const send = (code, obj) => { const b = Buffer.from(JSON.stringify(obj)); res.writeHead(code, { 'content-type': 'application/json', 'content-length': b.length }); res.end(b); };
    if (req.method === 'GET' && /\/models\/?$/.test(req.url)) return send(200, { object: 'list', data: [{ id: 'scripted', object: 'model' }] });
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(req.url)) return send(404, { error: { message: 'not here' } });
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', async () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { error: { message: 'bad json' } }); }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const call = { n: calls.length + 1, at: Date.now(), system: systemOf(messages).slice(0, 200), user: lastUser(messages).slice(0, 400), schema: !!body.response_format };
      calls.push(call);
      let out;
      try { out = await answer({ messages, body, n: call.n }); } catch (err) { return send(500, { error: { message: String(err?.message || err) } }); }
      if (res.destroyed) return;
      const text = typeof out === 'string' ? out : JSON.stringify(out ?? {});
      call.answer = text.slice(0, 300);
      send(200, { id: `s${call.n}`, object: 'chat.completion', model: 'scripted', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: Math.ceil(text.length / 4) } });
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}/v1`, calls, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

/**
 * Starts the packaged engine on a scripted model.
 * @param {{ app: string, node: string, out: string }} ctx
 * @param {{ modelUrl: string, home: string, dir: string, name?: string, port?: number }} o
 */
export async function startSecondEngine(ctx, o) {
  fs.mkdirSync(o.home, { recursive: true });
  fs.mkdirSync(o.dir, { recursive: true });
  const port = o.port || await freePort();
  const engine = startEngine({
    node: ctx.node || process.execPath, app: ctx.app,
    args: ['--brain', 'openai', '--url', o.modelUrl, '--model', 'scripted', '--no-open', '--yes', '--dir', o.dir, '--port', String(port)],
    env: { ...process.env, HIVEDESK_HOME: o.home, HIVEDESK_API_KEY: '' },
    logFile: path.join(ctx.out, `engine-${o.name || 'second'}.log`), timeoutMs: 180000
  });
  const url = new URL(await engine.url);
  const token = url.searchParams.get('t') || '';
  const baseUrl = `${url.protocol}//${url.host}`;
  const client = engineClient(baseUrl, token);
  await client.connect();
  return {
    client, baseUrl, token, engine, port,
    stop: async () => { try { client.close(); } catch { /* closing */ } await engine.stop(); },
    /** Kills the engine at once, as a crash or a power cut would (no clean shutdown). */
    kill: async () => {
      try { client.close(); } catch { /* closing */ }
      killTree(engine.child, 'SIGKILL');
      await exited(engine.child, 10000);
      try { await engine.stop(); } catch { /* already gone */ }
    }
  };
}

/** Waits until a model answer function's condition is met by polling fn(). */
export async function until(fn, ms, every = 300) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}
