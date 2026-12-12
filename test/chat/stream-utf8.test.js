// Accents and emoji survive every hop of a streamed answer on the engine side, over real sockets:
//   a model server streaming its answer as bytes cut in the middle of characters (OpenAI style SSE and Ollama
//   NDJSON, read by src/brain/http.js with TextDecoder stream:true), then the assist.token frames sent over a
//   real WebSocket (src/ws.js) with pieces cut in the middle of surrogate pairs, joined by the receiver.
import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { createOpenAIBrain, createOllamaBrain } from '../../src/brain/http.js';
import { acceptUpgrade, connect } from '../../src/ws.js';

const TEXT = 'Olá! Ação, coração, Über, naïve. \u{1F600}\u{1F44D}\u{1F3FD} família \u{1F468}‍\u{1F469}‍\u{1F467} \u{1F1E7}\u{1F1F7} 你好 こんにちは добро $x^2$ fim.';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;
afterEach(async () => { if (server) await new Promise((r) => server.close(r)); server = null; });

/** A server that writes `body` in pieces of `n` bytes, flushing each one. */
async function byteServer(body, n, type) {
  server = http.createServer(async (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': type });
    const bytes = Buffer.from(body, 'utf8');
    for (let i = 0; i < bytes.length; i += n) { res.write(bytes.subarray(i, i + n)); await wait(1); }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

/** The text in model pieces of a few characters each (what a model server sends per event). */
const modelPieces = (s) => { const cps = [...s]; const out = []; for (let i = 0; i < cps.length; i += 3) out.push(cps.slice(i, i + 3).join('')); return out; };

describe('engine side streaming keeps every character', () => {
  for (const n of [1, 2, 5]) {
    it(`OpenAI style SSE cut every ${n} bytes`, async () => {
      const sse = modelPieces(TEXT).map((p) => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
      const url = await byteServer(sse, n, 'text/event-stream');
      const brain = createOpenAIBrain({ url: `${url}/v1`, model: 'x' });
      const got = [];
      const r = await brain.chat([{ role: 'user', content: 'oi' }], { onToken: (t) => got.push(t) });
      expect(got.join('')).toBe(TEXT);
      expect(r.text).toBe(TEXT);
      expect(got.join('')).not.toMatch(/�/);
    });

    it(`Ollama NDJSON cut every ${n} bytes`, async () => {
      const nd = modelPieces(TEXT).map((p) => `${JSON.stringify({ message: { content: p }, done: false })}\n`).join('') + `${JSON.stringify({ done: true, eval_count: 3 })}\n`;
      const url = await byteServer(nd, n, 'application/x-ndjson');
      const brain = createOllamaBrain({ url, model: 'x' });
      const got = [];
      const r = await brain.chat([{ role: 'user', content: 'oi' }], { onToken: (t) => got.push(t) });
      expect(got.join('')).toBe(TEXT);
      expect(r.text).toBe(TEXT);
    });
  }

  it('assist.token frames over a real WebSocket join back into the same text, even with surrogate pairs cut in two', async () => {
    let serverConn = null;
    server = http.createServer();
    server.on('upgrade', (req, socket, head) => { serverConn = acceptUpgrade(req, socket, head); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const client = await connect(`ws://127.0.0.1:${server.address().port}/`);
    for (let i = 0; i < 50 && !serverConn; i++) await wait(5);
    const got = [];
    client.on('message', (m) => { const f = JSON.parse(m); if (f.type === 'assist.token') got.push(f.data.text); });
    // UTF-16 pieces of 1 to 4 units: emoji are cut in half, as a slice of a JS string can do.
    let k = 0;
    for (let i = 0; i < TEXT.length;) { const n = 1 + (k++ % 4); serverConn.sendJson({ kind: 'live', type: 'assist.token', data: { reqId: 'a', text: TEXT.slice(i, i + n) } }); i += n; }
    for (let i = 0; i < 200 && got.join('') !== TEXT; i++) await wait(5);
    expect(got.join('')).toBe(TEXT);
    client.close();
    serverConn.close();
  });
});
