// The sandboxed JS runner (src/assist/sandbox.js): a real child process, no host objects inside.
import { describe, it, expect } from 'vitest';
import { runSandboxed } from '../../src/assist/sandbox.js';

describe('js sandbox', () => {
  it('runs math and statistics and returns the value and the printed output', async () => {
    const r = await runSandboxed('const xs = [2, 4, 4, 4, 5, 5, 7, 9];\nprint(stats.stdev(xs, false));\nreturn stats.mean(xs)');
    expect(r).toMatchObject({ ok: true, result: '5', output: '2' });
    expect((await runSandboxed('[1,2,3].map(x => x * x)')).result).toBe('[1,4,9]');
  });
  it('has no require, process, fetch or file system', async () => {
    expect((await runSandboxed('[typeof require, typeof process, typeof fetch, typeof globalThis.Buffer].join()')).result).toBe('undefined,undefined,undefined,undefined');
    const esc = await runSandboxed('this.constructor.constructor("return process")()');
    expect(esc.ok).toBe(false);
    expect((await runSandboxed('eval("1+1")')).ok).toBe(false);
  });
  it('stops endless loops and memory hogs', async () => {
    const loop = await runSandboxed('for(;;){}', { timeoutMs: 300 });
    expect(loop).toMatchObject({ ok: false, error: 'timeout' });
    const hog = await runSandboxed('const a = []; for(;;) a.push(new Array(1e6).fill(1))', { timeoutMs: 5000, heapMb: 32 });
    expect(hog.ok).toBe(false);
  }, 20000);
  it('reports errors with the output so far', async () => {
    const r = await runSandboxed('print("a"); throw new Error("boom")');
    expect(r).toMatchObject({ ok: false, error: 'boom', output: 'a' });
    expect((await runSandboxed('   ')).ok).toBe(false);
  });
});
