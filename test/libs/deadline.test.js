// Tool calls have a deadline: deadlynx (or the fallback when the package cannot load) aborts the work, the
// answer says it was stopped, and the caller's stop still wins.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withDeadline, isTimeout } from '../../src/libs/deadline.js';
import { _setImporter, libsStatus } from '../../src/libs/index.js';
import { createMcpManager } from '../../src/mcp/manager.js';
import { createBuiltin, runIO } from '../../src/mcp/builtin.js';

afterEach(() => _setImporter(null));

const slowTool = (seen) => ({
  id: 'hivedesk',
  listTools: () => [{ name: 'system_info', description: 'Reads the system.', annotations: { readOnlyHint: true } }],
  confirmFor: () => null,
  callTool: (name, args, ctx) => new Promise((resolve) => {
    const t = setTimeout(() => resolve({ content: [{ type: 'text', text: 'late' }] }), 5000);
    ctx.signal.addEventListener('abort', () => { clearTimeout(t); seen.aborted = ctx.signal.reason; });
  })
});

for (const mode of ['deadlynx', 'fallback']) {
  describe(`withDeadline through ${mode}`, () => {
    const setup = () => { if (mode === 'fallback') _setImporter(async () => { throw new Error('not installed'); }); else _setImporter(null); };

    it('returns the value in time and aborts slow work with a TimeoutError', async () => {
      setup();
      expect(await withDeadline(async () => 7, 1000)).toBe(7);
      let reason = null;
      const err = await withDeadline((signal) => new Promise(() => { signal.addEventListener('abort', () => { reason = signal.reason; }); }), 20, { message: 'too slow' }).catch((e) => e);
      expect(isTimeout(err)).toBe(true);
      expect(err.message).toBe('too slow');
      expect(err.via).toBe(mode);
      expect(isTimeout(reason)).toBe(true);
    });

    it('the caller stop wins with its own reason', async () => {
      setup();
      const ctrl = new AbortController();
      const p = withDeadline((signal) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason))), 5000, { signal: ctrl.signal });
      ctrl.abort(new Error('stopped by the person'));
      await expect(p).rejects.toThrow('stopped by the person');
    });

    it('a built in tool past its deadline is cancelled and the answer says so', async () => {
      setup();
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-dl-'));
      try {
        const seen = {};
        const m = createMcpManager({ home, platform: 'linux', builtin: slowTool(seen) });
        const r = await m.callTool('hivedesk__system_info', {}, { timeoutMs: 30 });
        expect(r).toMatchObject({ ok: false, timedOut: true, via: mode });
        expect(r.text).toMatch(/stopped/);
        expect(isTimeout(seen.aborted)).toBe(true);
        const st = await libsStatus();
        const dl = st.libs.find((l) => l.name === 'deadlynx');
        expect(dl.loaded).toBe(mode === 'deadlynx');
        expect(dl.uses > 0).toBe(mode === 'deadlynx');
        await m.close();
      } finally { fs.rmSync(home, { recursive: true, force: true }); }
    });
  });
}

describe('the real built in tools take the signal', () => {
  it('runIO stops the program when the signal aborts', async () => {
    if (process.platform === 'win32') return;
    const ctrl = new AbortController();
    const p = runIO(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(new Error('stop')), 50);
    const t0 = Date.now();
    await expect(p).rejects.toThrow('stop');
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('system_info with a tiny deadline is stopped instead of waiting for every program', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-dl2-'));
    try {
      let aborted = 0;
      const run = (c, a, x) => new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ stdout: '', stderr: '', code: 0 }), 3000);
        x?.signal?.addEventListener('abort', () => { clearTimeout(t); aborted++; reject(x.signal.reason); });
      });
      const builtin = createBuiltin({ settings: () => ({}), platform: 'darwin', run });
      const m = createMcpManager({ home, platform: 'linux', builtin });
      const r = await m.callTool('hivedesk__system_info', {}, { timeoutMs: 20 });
      expect(r.timedOut).toBe(true);
      await new Promise((res) => setTimeout(res, 20));
      expect(aborted).toBeGreaterThan(0);
      await m.close();
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});
