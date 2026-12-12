// A second PACKAGED engine for a stage that needs its own environment or its own home (fake market sources, a
// restart on the same home to test catch-up or offline answers, a seeded state). Same command line as a user's:
//   <node> <app>/src/cli.js [--model <gguf> | --no-download] --no-open --yes --dir <project> --port <port>
//   sideEngine(ctx, o)   -> { client, baseUrl, token, home, stop(), restart(o2) }
//     o: { name, home?, env?, model?: gguf path, copyRuntime?: boolean }
//     restart() stops it and starts it again on the same home (o2.env replaces the extra env).
//   waitModel(client, ms) -> the /api/assist/status of a ready model, or null
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startEngine, engineClient, freePort } from './engine.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function sideEngine(ctx, o = {}) {
  const name = o.name || 'side';
  const home = o.home || fs.mkdtempSync(path.join(os.tmpdir(), `hd-smoke-${name}-`));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), `hd-smoke-${name}-dir-`));
  // the local model runtime the main engine already installed (CI passes its cache home): copied, not downloaded again
  if (o.model && o.copyRuntime !== false && ctx.home) {
    const from = path.join(ctx.home, 'runtime');
    const to = path.join(home, 'runtime');
    if (fs.existsSync(from) && !fs.existsSync(to)) { try { fs.cpSync(from, to, { recursive: true }); } catch { /* the engine downloads it */ } }
  }
  let env = o.env || {};
  let engine = null;
  let client = null;
  let n = 0;
  const out = { home, project, client: null, baseUrl: '', token: '' };

  async function start() {
    n += 1;
    const port = await freePort();
    const args = [...(o.model ? ['--model', o.model] : ['--no-download']), '--no-open', '--yes', '--dir', project, '--port', String(port)];
    engine = startEngine({
      node: ctx.node, app: ctx.app, args,
      env: { ...process.env, HIVEDESK_HOME: home, HIVEDESK_NO_UPDATE: '1', ...(o.model ? { HIVEDESK_MODEL_PATH: o.model } : {}), ...env },
      logFile: path.join(ctx.out, `engine-${name}-${n}.log`), timeoutMs: 180000
    });
    const url = new URL(await engine.url);
    out.token = url.searchParams.get('t') || '';
    out.baseUrl = `${url.protocol}//${url.host}`;
    client = engineClient(out.baseUrl, out.token, { log: (l) => ctx.log?.(`${name}: ${l}`) });
    await client.connect();
    out.client = client;
    out.engine = engine;
    return out;
  }

  out.stop = async () => {
    try { client?.close(); } catch { /* closed */ }
    try { await engine?.stop(); } catch { /* gone */ }
    client = null;
    engine = null;
  };
  out.restart = async (o2 = {}) => {
    await out.stop();
    if (o2.env) env = o2.env;
    return start();
  };
  out.cleanup = async () => {
    await out.stop();
    for (const d of [project, ...(o.home ? [] : [home])]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the OS cleans its temp folder */ } }
  };
  await start();
  return out;
}

/** Waits until the engine's chat model is ready (null when it never is). */
export async function waitModel(client, ms = 15 * 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await client.getJson('/api/assist/status').catch(() => null);
    if (s?.ready) return s;
    if (s && (s.state === 'needs_download' || s.state === 'none') && Date.now() - t0 > 60_000) return null;
    await sleep(1500);
  }
  return null;
}
