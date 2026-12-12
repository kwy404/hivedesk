// The videostudio smoke stage, run in process against the studio engine with a REAL ffmpeg. It runs only when
// HIVEDESK_TEST_FFMPEG points to an ffmpeg program (CI runs the same stage against the packaged app); set
// HIVEDESK_TEST_FONT to a .ttf to draw the titles too.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createStudioEngine } from '../../../src/video/studio/engine.js';
import { registerStudio } from '../../../src/video/studio/plugin.js';
import stage from '../../smoke/stages/videostudio.mjs';

const FF = process.env.HIVEDESK_TEST_FFMPEG;

/** An engine client like test/smoke/lib/engine.mjs, calling the registered commands and routes directly. */
export function localClient(engineOpts) {
  const listeners = new Set();
  const bus = { live: (type, data) => { for (const fn of listeners) fn(type, data, 'live'); }, emit() {} };
  const commands = new Map(), routes = new Map();
  const engine = createStudioEngine({ ...engineOpts, bus });
  registerStudio({ server: { command: (n, fn) => commands.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) }, engine });
  const client = {
    async command(type, data = {}) {
      const fn = commands.get(type);
      if (!fn) throw Object.assign(new Error(`${type}: unknown command`), { code: 'unknown' });
      return JSON.parse(JSON.stringify(await fn(structuredClone(data)) ?? {}));
    },
    getBytes(p) {
      const u = new URL(p, 'http://x');
      const fn = routes.get(`GET ${u.pathname}`);
      return new Promise((resolve, reject) => {
        const chunks = [];
        let status = 200, type = '';
        const res = new Writable({ write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); } });
        res.writeHead = (s, h) => { status = s; type = h?.['content-type'] || ''; };
        res.on('finish', () => (status >= 400 ? reject(new Error(`GET ${p}: ${status}`)) : resolve({ bytes: Buffer.concat(chunks), type })));
        fn({ headers: {} }, res, u);
      });
    },
    waitFor({ test, poll, pollMs = 1000, ms, label }) {
      return new Promise((resolve, reject) => {
        let done = false;
        const end = (f, v) => { if (done) return; done = true; listeners.delete(on); clearTimeout(t); clearInterval(pt); f(v); };
        const on = (type, d) => { try { const v = test(type, d); if (v) end(resolve, v); } catch (e) { end(reject, e); } };
        listeners.add(on);
        const t = setTimeout(() => end(reject, new Error(`${label}: timeout`)), ms);
        const pt = poll ? setInterval(async () => { try { const v = await poll(); if (v) end(resolve, v); } catch (e) { end(reject, e); } }, pollMs) : null;
      });
    }
  };
  return { client, engine, bus };
}

describe.skipIf(!FF)('videostudio smoke stage with a real ffmpeg', () => {
  it('passes', async () => {
    const home = fs.mkdtempSync(path.join(process.env.HIVEDESK_TEST_TMP || os.tmpdir(), 'hd-studio-'));
    const out = fs.mkdtempSync(path.join(process.env.HIVEDESK_TEST_TMP || os.tmpdir(), 'hd-studio-out-'));
    const { client, engine } = localClient({ home, ffmpeg: FF, fontFile: process.env.HIVEDESK_TEST_FONT || null, cpus: 1 });
    const logs = [];
    try {
      const r = await stage({ client, page: null, out, log: (m) => logs.push(m), fail: (msg, d) => Object.assign(new Error(`${msg} ${JSON.stringify(d || {}).slice(0, 1500)}`), { detail: d }) });
      console.log(logs.join('\n'));
      console.log(JSON.stringify(r.detail, null, 1).slice(0, 4000));
      expect(r.ok).toBe(true);
    } finally {
      engine.close();
      if (!process.env.HIVEDESK_TEST_KEEP) { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
    }
  }, 1800000);
});
