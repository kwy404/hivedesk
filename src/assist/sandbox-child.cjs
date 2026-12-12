'use strict';
// The child process of the JS runner (src/assist/sandbox.js). It reads { code, timeoutMs } as JSON on stdin,
// runs the code in a fresh V8 context with nothing from this process inside it (no require, no process, no
// fetch, no host objects at all, so the usual constructor tricks reach only the sandbox's own Function), and
// writes one JSON line { ok, result, output } or { ok: false, error } on stdout. The parent also runs this
// process with the permission model (no file writes, no child processes, no workers), a small heap and a
// hard kill timer.
const vm = require('node:vm');

// Nothing below may be reachable from the sandbox, but drop the most powerful handles anyway.
for (const k of ['binding', '_linkedBinding', 'dlopen', 'getBuiltinModule']) { try { delete process[k]; } catch { /* fine */ } }

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; if (input.length > 300000) finish({ ok: false, error: 'the code is too long' }); });
process.stdin.on('end', run);

function finish(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`, () => process.exit(0));
}

const PRELUDE = `
"use strict";
const __out = [];
const __fmt = (v) => {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || v === null || v === undefined || typeof v === 'bigint') return String(v);
  if (typeof v === 'function') return '[function]';
  try { return JSON.stringify(v); } catch (e) { return String(v); }
};
// Output is capped here (20000 characters, 2000 lines) so a huge print ends as the first part plus a mark,
// never as a reply too big for the parent.
let __len = 0;
const print = (...a) => {
  if (__len > 20000 || __out.length >= 2000) return;
  let line = a.map(__fmt).join(' ');
  if (__len + line.length > 20000) line = line.slice(0, Math.max(0, 20000 - __len)) + '\\n[output cut]';
  __len += line.length + 1;
  __out.push(line);
};
const __cap = (s) => (typeof s === 'string' && s.length > 20000 ? s.slice(0, 20000) + '\\n[output cut]' : s);
const console = { log: print, info: print, warn: print, error: print, table: print };
const stats = {
  sum: (a) => a.reduce((s, v) => s + v, 0),
  mean: (a) => a.reduce((s, v) => s + v, 0) / a.length,
  median: (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
  variance: (a, sample = true) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - (sample ? 1 : 0)); },
  stdev: (a, sample = true) => Math.sqrt(stats.variance(a, sample)),
  min: (a) => Math.min(...a), max: (a) => Math.max(...a),
  mode: (a) => { const c = new Map(); let best = a[0], n = 0; for (const v of a) { const k = (c.get(v) || 0) + 1; c.set(v, k); if (k > n) { n = k; best = v; } } return best; },
  correlation: (x, y) => { const mx = stats.mean(x), my = stats.mean(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } return sxy / Math.sqrt(sxx * syy); },
  linreg: (x, y) => { const mx = stats.mean(x), my = stats.mean(y); let sxy = 0, sxx = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; } const slope = sxy / sxx; return { slope, intercept: my - slope * mx }; }
};
`;

function run() {
  let req;
  try { req = JSON.parse(input); } catch { finish({ ok: false, error: 'bad request' }); return; }
  const timeout = Math.max(50, Math.min(10000, Number(req.timeoutMs) || 3000));
  const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' });
  try {
    vm.runInContext(PRELUDE, ctx, { timeout });
    // The code runs as a function body when it has a top level return, else as a script whose last value is the result.
    const code = String(req.code || '');
    const wrapped = /(^|[\n;{}])\s*return\b/.test(code) ? `(function(){\n${code}\n})()` : code;
    const value = vm.runInContext(wrapped, ctx, { timeout, filename: 'code.js' });
    ctx.__value = value;
    // Formatting happens inside the sandbox too, so only plain strings come out.
    const out = vm.runInContext('JSON.stringify({ result: __value === undefined ? null : __cap(__fmt(__value)), output: __out.join("\\n") })', ctx, { timeout });
    const parsed = JSON.parse(String(out));
    finish({ ok: true, result: parsed.result, output: parsed.output });
  } catch (err) {
    const msg = err && typeof err.message === 'string' ? err.message : 'error';
    let output = '';
    try { output = String(vm.runInContext('__out.join("\\n")', ctx, { timeout: 200 })); } catch { /* none */ }
    finish({ ok: false, error: /timed out/i.test(msg) ? 'timeout' : String(msg).slice(0, 500), output });
  }
}
