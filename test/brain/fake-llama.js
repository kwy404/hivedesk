// A fake llama.cpp server (llama-server's OpenAI compatible API) over real HTTP for tests: /health and
// /v1/chat/completions streaming SSE. Each request takes the next behavior of `plan` (the last one repeats):
//   { pieces: ['Ol', 'á'], reasoning?: ['...'], finish?: 'stop'|'length', done?: true, delayMs?, firstDelayMs?,
//     splitBytes?: true      send every SSE line cut in the middle of its bytes (a character split across chunks)
//     stallAfter?: n         send n pieces, then nothing (the connection stays open)
//     closeAfter?: n         send n pieces, then close without [DONE]
//     errorAfter?: n         send n pieces, then an SSE error event
//     status?: 500|503       answer with this HTTP status and a JSON error }
import http from 'node:http';

export async function fakeLlama(plan) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"status":"ok"}'); }
    let raw = '';
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* keep empty */ }
    requests.push(body);
    const step = plan.length > 1 ? plan.shift() : plan[0];
    if (step.status) {
      res.writeHead(step.status, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: step.status, message: step.status === 503 ? 'Loading model' : 'Internal server error' } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = async (line) => {
      const buf = Buffer.from(`${line}\n\n`, 'utf8');
      if (!step.splitBytes) { res.write(buf); return; }
      // Cut inside a multi-byte character when there is one, so the decoder has to join the halves.
      let cut = buf.findIndex((b) => b >= 0xc0);
      cut = cut > 0 ? cut + 1 : Math.floor(buf.length / 2);
      res.write(buf.subarray(0, cut));
      await sleep(2);
      res.write(buf.subarray(cut));
    };
    if (step.firstDelayMs) await sleep(step.firstDelayMs);
    for (const r of step.reasoning || []) await send(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { reasoning_content: r } }] })}`);
    const pieces = step.pieces || [];
    for (let i = 0; i < pieces.length; i++) {
      if (step.stallAfter === i) return; // stays open, sends nothing more
      if (step.closeAfter === i) { await sleep(30); res.socket?.destroy(); return; }
      if (step.errorAfter === i) { await send(`error: ${JSON.stringify({ code: 500, message: 'llama_decode failed', type: 'server_error' })}`); return res.end(); }
      await send(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: pieces[i] } }] })}`);
      if (step.delayMs) await sleep(step.delayMs);
    }
    if (step.stallAfter === pieces.length) return;
    if (step.closeAfter === pieces.length) { await sleep(30); res.socket?.destroy(); return; }
    await send(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: step.finish || 'stop' }], usage: { prompt_tokens: 12, completion_tokens: pieces.length } })}`);
    if (step.done !== false) await send('data: [DONE]');
    res.end();
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, requests,
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); })
  };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
