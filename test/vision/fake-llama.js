// A fake llama-server for the vision tests: a node http server on the --port of the arguments, answering
// /health (503 while "loading", then 200) and /v1/chat/completions with SSE chunks. spawnImpl returns a fake
// child process that closes the server when killed.
import http from 'node:http';
import { EventEmitter } from 'node:events';

/**
 * @param {{ reply?: (body: object) => string, loadingChecks?: number, chunkDelayMs?: number }} [o]
 */
export function fakeLlama(o = {}) {
  const state = { spawns: [], requests: [], kills: 0, healthChecks: 0, servers: new Set() };
  const reply = o.reply || ((body) => (body.response_format ? '{"x": 120, "y": 640, "say": "Click Save"}' : 'The error means the file is missing.'));
  function spawnImpl(binary, args, opts) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const port = Number(args[args.indexOf('--port') + 1]);
    state.spawns.push({ binary, args, opts, port });
    let checks = 0;
    const srv = http.createServer((req, res) => {
      if (req.url === '/health') {
        state.healthChecks++;
        if (checks++ < (o.loadingChecks ?? 1)) { res.writeHead(503); res.end('{"error":{"message":"Loading model"}}'); return; }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"status":"ok"}');
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', async () => {
          const body = JSON.parse(raw);
          state.requests.push(body);
          const text = reply(body);
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          // split into small chunks, some lines broken across writes
          const pieces = text.match(/.{1,6}/gs) || [];
          for (const p of pieces) {
            const line = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p } }] })}\n\n`;
            const cut = Math.floor(line.length / 2);
            res.write(line.slice(0, cut));
            await new Promise((r) => setTimeout(r, o.chunkDelayMs ?? 2));
            if (res.destroyed) return;
            res.write(line.slice(cut));
          }
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    state.servers.add(srv);
    srv.listen(port, '127.0.0.1');
    child.kill = () => {
      state.kills++;
      srv.closeAllConnections?.();
      srv.close(() => { state.servers.delete(srv); child.emit('exit', 0); });
      return true;
    };
    return child;
  }
  const close = () => { for (const s of state.servers) { s.closeAllConnections?.(); s.close(); } };
  return { spawnImpl, state, close };
}

/** A tiny valid PNG (1x1). */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
/** Bytes that start like a JPEG. */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
