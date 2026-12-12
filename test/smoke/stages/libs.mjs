// Smoke stage "libs": the owner's libraries inside the PACKAGED app, and real engine paths that use them.
//   1. every production dependency of the app's package.json is in <app>/node_modules with the pinned version,
//      and no development package (vitest, a11ymedic, jsdom, happy-dom) was packed;
//   2. libs.status: the engine loaded each one from the package;
//   3. deadlynx: a tool of a local MCP server (a tiny script written here) that never answers is stopped at its
//      1.5 s deadline (timedOut, via deadlynx), and the server is told the call was cancelled;
//   4. faultferry + stacktern: a tool that fails lands in the engine's error log (libs.errors) as a structured
//      record (class, message, stack frames in the app's src/mcp), and so does the timeout;
//   5. lockbadger: two processes of the packaged Node.js download the same tiny file at once through the app's
//      own downloadModel: one waits for the other's lock, one request reaches the server, the file is complete and
//      verified, and a third download with a wrong checksum writes a structured record to <home>/logs/errors.jsonl;
//   6. numberparrot: docs.import of a Brazilian TSV reads 1,234 next to 12,5 as 1.234 and R$ 1.234,56 as 1234.56;
//   7. graphemely and ttyhawk: the app's cutTitle never splits an emoji and colorLevel follows NO_COLOR, both
//      through the packaged library.
// Nothing big is downloaded: the file in step 5 is 384 KB served by this driver on 127.0.0.1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DEV_ONLY = ['vitest', 'a11ymedic', 'jsdom', 'happy-dom', 'playwright-core', 'monaco-editor'];

const MCP_SERVER = `
import fs from 'node:fs';
const [marker, mark] = process.argv.slice(2);
const tools = [
  { name: 'slow_lookup', description: 'Looks up a word in a slow dictionary.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'broken_lookup', description: 'Looks up a word in a broken dictionary.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }
];
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const note = (o) => fs.appendFileSync(marker, JSON.stringify(o) + '\\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.method === 'notifications/cancelled') { note({ cancelled: m.params || {} }); continue; }
    if (m.id === undefined) continue;
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'smoke-libs', version: '1.0.0' } } });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } });
    else if (m.method === 'tools/call') {
      note({ call: m.params.name });
      if (m.params.name === 'broken_lookup') send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'smoke libs structured error ' + mark } });
      // slow_lookup never answers: only the deadline can end it
    } else send({ jsonrpc: '2.0', id: m.id, result: {} });
  }
});
`;

const DOWNLOAD_CHILD = `
const [models, libs, home, url, sha, bytes] = process.argv.slice(2);
const { downloadModel } = await import(models);
const { libsStatus } = await import(libs);
let waited = false;
const out = { waited: false };
try {
  out.file = await downloadModel({ name: 'smoke-tiny', file: 'smoke-tiny.gguf', url, sha256: sha, bytes: Number(bytes) }, { home, freeBytes: null, onLockWait: () => { waited = true; } });
} catch (err) { out.error = { code: err.code || null, message: String(err.message || err) }; }
out.waited = waited;
const st = await libsStatus();
out.lock = st.libs.find((l) => l.name === 'lockbadger');
process.stdout.write(JSON.stringify(out));
`;

const LIB_CHILD = `
const [text, term, libs] = process.argv.slice(2);
const L = await import(libs);
await L.loadLib('@kwy404/graphemely');
const { cutTitle } = await import(text);
const { colorLevel } = await import(term);
const family = '\\u{1F468}\\u200D\\u{1F469}\\u200D\\u{1F467}';
const out = {
  cut: cutTitle('Viagem ' + family + ' com amigos', 9),
  expect: 'Viagem ' + family + '\\u2026',
  colorOn: await colorLevel({ isTTY: true }, { env: { TERM: 'xterm-256color' } }),
  colorOff: await colorLevel({ isTTY: true }, { env: { TERM: 'xterm-256color', NO_COLOR: '1' } })
};
const st = await L.libsStatus();
out.uses = Object.fromEntries(st.libs.map((l) => [l.name, l.uses]));
process.stdout.write(JSON.stringify(out));
`;

function runNode(node, args, { cwd, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const c = spawn(node, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } reject(new Error(`child timed out: ${err.slice(-500)}`)); }, timeoutMs);
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('error', (e) => { clearTimeout(t); reject(e); });
    c.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) return reject(new Error(`child exit ${code}: ${err.slice(-800)}`));
      try { resolve(JSON.parse(out)); } catch { reject(new Error(`child printed no JSON: ${out.slice(0, 300)} ${err.slice(-300)}`)); }
    });
  });
}

const same = (a, b) => {
  const n = (p) => { let r = path.resolve(p); try { r = fs.realpathSync(r); } catch { /* keep */ } return process.platform === 'linux' ? r : r.toLowerCase(); };
  return n(a) === n(b);
};
const inside = (dir, root) => { const d = path.resolve(dir).toLowerCase(); const r = path.resolve(root).toLowerCase(); return d === r || d.startsWith(r + path.sep); };

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const detail = { os: `${process.platform}-${process.arch}` };
  const app = ctx.app;
  const node = ctx.node || process.execPath;
  fs.mkdirSync(out, { recursive: true });

  // 1. the packed dependencies
  const pkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));
  const deps = Object.entries(pkg.dependencies || {});
  if (!deps.length) fail('the packaged package.json has no dependencies');
  detail.packed = {};
  for (const [name, want] of deps) {
    const f = path.join(app, 'node_modules', ...name.split('/'), 'package.json');
    if (!fs.existsSync(f)) fail(`${name} is missing from the package (${f})`);
    const v = JSON.parse(fs.readFileSync(f, 'utf8')).version;
    if (v !== want) fail(`${name} ${v} is packed, package.json pins ${want}`);
    detail.packed[name] = v;
  }
  const leaked = DEV_ONLY.filter((n) => fs.existsSync(path.join(app, 'node_modules', n)));
  if (leaked.length) fail(`development packages were packed: ${leaked.join(', ')}`);
  log(`packed: ${Object.entries(detail.packed).map(([n, v]) => `${n}@${v}`).join(', ')}`);

  // 2. the engine loaded them from the package
  const st = await cmd('libs.status', {});
  detail.status = st.libs.map((l) => ({ name: l.name, loaded: l.loaded, version: l.version }));
  for (const l of st.libs) {
    if (!l.loaded) fail(`the engine could not load ${l.name}: ${l.error}`, l);
    if (l.version !== detail.packed[l.name]) fail(`the engine loaded ${l.name} ${l.version}, the package has ${detail.packed[l.name]}`, l);
    if (l.dir && !inside(l.dir, app) && !inside(fs.realpathSync(l.dir), fs.realpathSync(app))) fail(`the engine loaded ${l.name} from outside the package (${l.dir})`, l);
  }

  // 3 and 4. a tool past its deadline, a failing tool, and the structured error log
  const mark = crypto.randomBytes(4).toString('hex');
  const server = path.join(out, 'slow-mcp.mjs');
  const marker = path.join(out, 'slow-mcp.log');
  fs.writeFileSync(server, MCP_SERVER);
  fs.writeFileSync(marker, '');
  const command = /\s/.test(node) ? 'node' : node;
  const added = await cmd('mcp.add', { name: `smoke libs ${mark}`, command, args: [server, marker, mark] });
  const id = added.server.id;
  try {
    const tools = await cmd('mcp.tools', { id, refresh: true }, 120000);
    if (!(tools.tools || []).some((t) => t.name === 'slow_lookup')) fail('the test MCP server did not list its tools', tools);
    const t0 = Date.now();
    const slow = await cmd('mcp.call', { toolId: `${id}__slow_lookup`, args: {}, timeoutMs: 1500 }, 60000);
    const ms = Date.now() - t0;
    detail.deadline = { ms, timedOut: slow.timedOut, via: slow.via, text: slow.text };
    if (!slow.timedOut) fail('the tool that never answers was not stopped at its deadline', slow);
    if (slow.via !== 'deadlynx') fail(`the deadline was enforced by ${slow.via}, not deadlynx`, slow);
    if (ms < 1400 || ms > 20000) fail(`the 1.5 s deadline ended the call after ${ms} ms`, slow);
    let cancelled = false;
    for (let i = 0; i < 20 && !cancelled; i++) {
      cancelled = fs.readFileSync(marker, 'utf8').includes('"cancelled"');
      if (!cancelled) await new Promise((r) => setTimeout(r, 100));
    }
    if (!cancelled) fail('the MCP server was not told that the timed out call was cancelled', fs.readFileSync(marker, 'utf8'));
    log(`deadline: stopped after ${ms} ms through deadlynx, the server got notifications/cancelled`);

    let broken = null;
    try { broken = await cmd('mcp.call', { toolId: `${id}__broken_lookup`, args: {} }, 60000); } catch (err) { broken = { error: err.engineMessage || err.message }; }
    // A protocol error comes back as the tool's error answer (isError, for the model) or as a failed command.
    if (!(broken.error || broken.isError) || !String(broken.error || broken.text).includes(mark)) fail('the failing tool did not fail with its message', broken);
    const errs = await cmd('libs.errors', { n: 50 });
    const rec = (errs.errors || []).find((r) => r.where === 'tool broken_lookup' && String(r.error?.message || '').includes(mark));
    const late = (errs.errors || []).find((r) => r.where === 'tool slow_lookup' && r.error?.name === 'TimeoutError');
    detail.errorLog = { file: errs.file, failing: rec ? { error: { $error: rec.error.$error, name: rec.error.name, message: rec.error.message }, frames: rec.frames.slice(0, 3) } : null, timeout: late ? { name: late.error.name, $error: late.error.$error } : null };
    if (!rec) fail('the failing tool call is not in the error log', errs);
    if (!rec.error.$error) fail('the error log record is not in the faultferry format', rec);
    if (!rec.frames.some((f) => /[\\/]src[\\/]mcp[\\/]/.test(String(f.file || '')) && f.line > 0)) fail('the error log record has no stack frame in the app (stacktern)', rec);
    if (!late) fail('the timed out tool call is not in the error log', errs.errors);
    log(`error log: ${rec.error.$error} "${rec.error.message}" at ${rec.frames[0]?.file}:${rec.frames[0]?.line}`);
  } finally {
    try { await cmd('mcp.remove', { id }); } catch { /* the engine stops with the run anyway */ }
  }

  // 5. two processes, one download, one lock
  const BYTES = 384 * 1024;
  const data = crypto.randomBytes(BYTES);
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  let requests = 0;
  const files = http.createServer((req, res) => {
    requests++;
    res.writeHead(200, { 'content-length': BYTES, 'content-type': 'application/octet-stream' });
    let i = 0;
    const tick = () => { if (i >= BYTES) return res.end(); res.write(data.subarray(i, i + 16384)); i += 16384; setTimeout(tick, 25); };
    tick();
  });
  await new Promise((r) => files.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${files.address().port}/smoke-tiny.gguf`;
  const dlHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-libs-'));
  const child = path.join(out, 'download-child.mjs');
  fs.writeFileSync(child, DOWNLOAD_CHILD);
  const mod = (rel) => pathToFileURL(path.join(app, rel)).href;
  try {
    const args = (h, s) => [child, mod('src/brain/models.js'), mod('src/libs/index.js'), h, url, s, String(BYTES)];
    const [a, b] = await Promise.all([runNode(node, args(dlHome, sha), { cwd: out }), runNode(node, args(dlHome, sha), { cwd: out })]);
    detail.lock = { a: { waited: a.waited, error: a.error || null, uses: a.lock?.uses }, b: { waited: b.waited, error: b.error || null, uses: b.lock?.uses }, requests };
    if (a.error || b.error) fail('a download failed', detail.lock);
    if (!same(a.file, b.file)) fail('the two downloads ended in different files', { a: a.file, b: b.file });
    const got = fs.readFileSync(a.file);
    if (got.length !== BYTES || crypto.createHash('sha256').update(got).digest('hex') !== sha) fail('the downloaded file is corrupt', { bytes: got.length });
    if ([a.waited, b.waited].filter(Boolean).length !== 1) fail('exactly one download should have waited for the other one\'s lock', detail.lock);
    if (!a.lock?.loaded || !b.lock?.loaded || a.lock.uses + b.lock.uses !== 2) fail('lockbadger did not hold the download lock in both processes', detail.lock);
    if (requests !== 1) fail(`the file was requested ${requests} times; the second process should have found it finished`, detail.lock);
    const left = fs.readdirSync(path.join(dlHome, 'models'));
    if (left.join(',') !== 'smoke-tiny.gguf') fail('the download left lock or part files behind', left);
    log(`lock: one of two processes waited, ${requests} request, the file verified`);

    // a wrong checksum: the failure goes to the error log file of that home
    fs.rmSync(path.join(dlHome, 'models'), { recursive: true, force: true });
    const bad = await runNode(node, args(dlHome, '0'.repeat(64)), { cwd: out });
    if (bad.error?.code !== 'checksum') fail('a download with a wrong checksum did not fail with code checksum', bad);
    const logFile = path.join(dlHome, 'logs', 'errors.jsonl');
    const lines = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    const dl = lines.find((r) => r.where === 'model download');
    detail.downloadError = dl ? { $error: dl.error.$error, message: dl.error.message, code: dl.error.props?.code, frames: dl.frames.length } : null;
    if (!dl || dl.error.props?.code !== 'checksum' || !dl.error.$error) fail('the failed download is not a structured record in errors.jsonl', lines);
  } finally {
    files.close();
    fs.rmSync(dlHome, { recursive: true, force: true });
  }

  // 6. numberparrot through docs.import
  const tsv = 'Produto\tQtd\tPreço\nCafé\t1,234\tR$ 1.234,56\nPão\t12,5\t(R$ 10,00)\n';
  const sheet = await cmd('docs.import', { name: 'vendas.tsv', text: tsv, lang: 'pt-BR' });
  const cell = (a) => sheet.model?.sheets?.[0]?.cells?.[a]?.v;
  detail.numbers = { B2: cell('B2'), B3: cell('B3'), C2: cell('C2'), C3: cell('C3') };
  if (cell('B2') !== 1.234 || cell('B3') !== 12.5 || cell('C2') !== 1234.56 || cell('C3') !== -10) fail('the Brazilian spreadsheet numbers were not read by column', detail.numbers);

  // 7. graphemely and ttyhawk from the package
  const libChild = path.join(out, 'lib-child.mjs');
  fs.writeFileSync(libChild, LIB_CHILD);
  const lc = await runNode(node, [libChild, mod('src/libs/text.js'), mod('src/libs/term.js'), mod('src/libs/index.js')], { cwd: out });
  detail.text = { cutOk: lc.cut === lc.expect, colorOn: lc.colorOn, colorOff: lc.colorOff, uses: lc.uses };
  if (lc.cut !== lc.expect) fail('cutTitle split an emoji', lc);
  if (!(lc.uses['@kwy404/graphemely'] > 0)) fail('cutTitle did not use graphemely', lc);
  // 256 colors or more: Windows 10 and later terminals report truecolor (3) for the same TERM
  if (!(lc.colorOn >= 2) || lc.colorOff !== 0 || !(lc.uses.ttyhawk > 0)) fail('colorLevel did not follow the terminal through ttyhawk', lc);

  return { ok: true, detail };
}
