// The sandboxed JS runner of the chat tools, for math and statistics the calculator cannot do in one line.
// Every run is a fresh child process (src/assist/sandbox-child.cjs) with: a small heap, the Node permission
// model (no file system beyond its own script, no child processes, no workers), an empty environment, a V8
// context without any host object (so no require, process, fetch or network API exists inside), the V8
// timeout plus a hard kill timer, and a cap on the output size.
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CHILD = fileURLToPath(new URL('./sandbox-child.cjs', import.meta.url));
export const SANDBOX_LIMITS = Object.freeze({ timeoutMs: 3000, heapMb: 64, codeChars: 20000, outputChars: 20000 });

let permFlag; // the permission flag this Node knows ('--permission' or '--experimental-permission'), or ''

function permissionFlag() {
  if (permFlag !== undefined) return permFlag;
  const [maj, min] = process.versions.node.split('.').map(Number);
  permFlag = maj > 23 || (maj === 23 && min >= 5) ? '--permission' : maj >= 20 ? '--experimental-permission' : '';
  if (process.versions.electron) permFlag = '';
  return permFlag;
}

/**
 * Runs JavaScript in the sandbox.
 * @param {string} code
 * @param {{ timeoutMs?: number, heapMb?: number, spawn?: Function, execPath?: string }} [o]
 * @returns {Promise<{ ok: boolean, result?: string|null, output?: string, error?: string }>}
 */
export function runSandboxed(code, o = {}) {
  const src = String(code ?? '');
  if (!src.trim()) return Promise.resolve({ ok: false, error: 'no code' });
  if (src.length > SANDBOX_LIMITS.codeChars) return Promise.resolve({ ok: false, error: 'the code is too long' });
  const timeoutMs = Math.max(100, Math.min(10000, Number(o.timeoutMs) || SANDBOX_LIMITS.timeoutMs));
  const heap = Math.max(16, Math.min(256, Number(o.heapMb) || SANDBOX_LIMITS.heapMb));
  const flag = permissionFlag();
  const args = [`--max-old-space-size=${heap}`, '--max-semi-space-size=2', '--disallow-code-generation-from-strings'];
  if (flag) args.push(flag, `--allow-fs-read=${CHILD}`);
  args.push(CHILD);
  const spawn = o.spawn || nodeSpawn;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(o.execPath || process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ELECTRON_RUN_AS_NODE: '1' } });
    } catch (err) {
      resolve({ ok: false, error: `could not start the runner: ${err.message}` });
      return;
    }
    let out = '', errText = '', done = false;
    const end = (r) => { if (done) return; done = true; clearTimeout(timer); try { child.kill('SIGKILL'); } catch { /* gone */ } resolve(r); };
    const timer = setTimeout(() => end({ ok: false, error: 'timeout' }), timeoutMs + 1500);
    child.stdout.on('data', (d) => { out += d; if (out.length > SANDBOX_LIMITS.outputChars * 4) end({ ok: false, error: 'too much output' }); });
    child.stderr.on('data', (d) => { if (errText.length < 4000) errText += d; });
    child.on('error', (err) => end({ ok: false, error: `could not start the runner: ${err.message}` }));
    child.on('close', (codeNum) => {
      const line = out.trim().split('\n').pop() || '';
      try {
        const r = JSON.parse(line);
        const cap = (s) => (typeof s === 'string' && s.length > SANDBOX_LIMITS.outputChars ? `${s.slice(0, SANDBOX_LIMITS.outputChars)}\n[output cut]` : s);
        end({ ok: !!r.ok, ...(r.ok ? { result: cap(r.result) } : { error: String(r.error || 'error') }), output: cap(r.output || '') });
      } catch {
        const oom = /heap out of memory|Allocation failed/i.test(errText);
        end({ ok: false, error: oom ? 'out of memory' : `the runner stopped (code ${codeNum})` });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code: src, timeoutMs }));
  });
}
