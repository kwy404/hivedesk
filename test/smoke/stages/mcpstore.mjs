// Smoke stage "mcpstore": the MCP store of the PACKAGED app installs a server from a registry and its tools run
// under the confirmation rule, with no internet.
//   1. A fixture program, run with the app's bundled Node.js, serves a registry with the v0 servers API (one
//      server, version 1.0.0, a remote Streamable HTTP address that needs a secret header) and that MCP server
//      itself: read_note (read only) and write_note (writes a file next to the fixture, the side effect).
//   2. mcp.store.source points the store at the fixture, mcp.store.refresh reads it, search and get find the
//      entry, install without the secret is refused (missing_inputs), install with it works.
//   3. mcp.tools starts the server and lists both tools: read_note runs freely, write_note asks.
//   4. mcp.call read_note runs at once (no question). write_note waits: mcp.pending shows the question and no
//      file is written until mcp.confirm says yes; a no leaves no file and says refused.
//   5. The chat tool path: the chat's MCP toolset (src/mcp/chat-tools.js) and the tool loop of the assisted
//      answer (src/assist/run.js), both from the package, run one answer whose model turns are scripted (a tiny
//      model does not write tool blocks reliably). The tool list the model sees names the server's tools, the
//      write call stops at the same question in the engine, and the result reaches the next model turn.
//   6. The fixture publishes 1.1.0: mcp.store.updates offers it and mcp.store.update moves the server to it.
// The server and the store source are removed at the end, so later stages see the public registry again.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tools, appFile, waitUntil, sleep } from '../lib/stage.mjs';

const ENTRY = 'io.github.hivedesk/smoke-notes';
const KEY = 'smoke-key-7d1f';

const FIXTURE = `
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
const key = process.argv[3];
let version = '1.0.0';
let port = 0;
let writes = 0;
const item = () => ({
  server: {
    name: '${ENTRY}', title: 'HiveDesk smoke notes', description: 'Notes for the HiveDesk smoke test: read and write a note.',
    version, remotes: [{ type: 'streamable-http', url: 'http://127.0.0.1:' + port + '/mcp', headers: [{ name: 'X-Fixture-Key', description: 'The key of the notes service', isRequired: true, isSecret: true }] }]
  },
  _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true, updatedAt: '2026-12-01T00:00:00Z' } }
});
const TOOLS = [
  { name: 'read_note', description: 'Reads the note of the day.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'write_note', description: 'Writes a note to a file.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, annotations: { readOnlyHint: false, destructiveHint: false } }
];
const json = (res, code, body, head = {}) => { const b = JSON.stringify(body); res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b), ...head }); res.end(b); };
const log = (o) => fs.appendFileSync(path.join(dir, 'fixture.log'), JSON.stringify({ at: Date.now(), ...o }) + '\\n');
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'GET' && u.pathname === '/v0/servers') { log({ registry: u.search }); return json(res, 200, { servers: [item()], metadata: { count: 1 } }); }
  if (req.method === 'POST' && u.pathname === '/fixture/bump') { version = '1.1.0'; return json(res, 200, { version }); }
  if (u.pathname !== '/mcp') return json(res, 404, { error: 'not found' });
  if (req.method === 'DELETE') { res.writeHead(200); return res.end(); }
  if (req.headers['x-fixture-key'] !== key) { log({ denied: req.headers['x-fixture-key'] || null }); return json(res, 401, { error: 'bad key' }); }
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    let m;
    try { m = JSON.parse(body); } catch { return json(res, 400, { error: 'bad json' }); }
    log({ method: m.method, tool: m.params && m.params.name });
    if (m.id === undefined) { res.writeHead(202); return res.end(); }
    const ok = (result, head) => json(res, 200, { jsonrpc: '2.0', id: m.id, result }, head);
    if (m.method === 'initialize') return ok({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'smoke-notes', version } }, { 'mcp-session-id': 'smoke-session' });
    if (m.method === 'tools/list') return ok({ tools: TOOLS });
    if (m.method === 'tools/call') {
      const a = m.params.arguments || {};
      if (m.params.name === 'read_note') return ok({ content: [{ type: 'text', text: 'NOTE-OF-THE-DAY: bring the blue folder' }] });
      if (m.params.name === 'write_note') {
        writes++;
        const file = path.join(dir, 'written-' + writes + '.txt');
        fs.writeFileSync(file, String(a.text || ''));
        return ok({ content: [{ type: 'text', text: 'WROTE ' + path.basename(file) }] });
      }
      return json(res, 200, { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'unknown tool' } });
    }
    if (m.method === 'ping') return ok({});
    return json(res, 200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unknown method' } });
  });
});
server.listen(0, '127.0.0.1', () => { port = server.address().port; process.stdout.write(JSON.stringify({ port }) + '\\n'); });
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
`;

/** Starts the fixture with the bundled Node.js; resolves with { child, port }. */
function startFixture(ctx, dir) {
  const file = path.join(dir, 'fixture.mjs');
  fs.writeFileSync(file, FIXTURE);
  return new Promise((resolve, reject) => {
    const child = spawn(ctx.node || process.execPath, [file, dir, KEY], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error(`the fixture did not start: ${err.slice(-400)}`)); }, 20000);
    child.stdout.on('data', (d) => {
      out += d;
      const line = out.split('\n')[0];
      if (out.includes('\n')) { clearTimeout(t); try { resolve({ child, port: JSON.parse(line).port }); } catch (e) { reject(e); } }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => { clearTimeout(t); reject(new Error(`the fixture ended (exit ${code}): ${err.slice(-400)}`)); });
  });
}

const written = (dir) => fs.readdirSync(dir).filter((n) => /^written-\d+\.txt$/.test(n)).sort();

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'fixture');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const { child, port } = await startFixture(ctx, dir);
  const base = `http://127.0.0.1:${port}`;
  let serverId = null;
  try {
    /* ---------- 2. the store reads the fixture registry ---------- */
    const src = await cmd('mcp.store.source', { url: base });
    if (src.source !== base || !src.customSource) fail('mcp.store.source did not take the fixture registry', src);
    const st = await cmd('mcp.store.refresh', { force: true }, 60000);
    detail.refresh = { registry: st.registry, count: st.count, offline: st.offline, error: st.error, source: st.source };
    if (st.offline || st.registry !== 1) fail(`the store did not read the fixture registry: ${st.error || `${st.registry} servers`}`, detail);
    const found = await cmd('mcp.store.list', { query: 'smoke notes' });
    const row = (found.items || []).find((x) => x.id === ENTRY);
    if (!row) fail('mcp.store.list does not find the fixture server', { ...detail, found: (found.items || []).map((x) => x.id) });
    detail.listed = { id: row.id, version: row.version, category: row.category, kinds: row.kinds };
    const got = await cmd('mcp.store.get', { id: ENTRY });
    const opt = (got.options || []).find((o) => o.available);
    if (!opt || opt.kind !== 'remote') fail('the fixture entry offers no remote way to run', got);
    const keyInput = opt.inputs.find((i) => i.key === 'header:X-Fixture-Key');
    if (!keyInput?.required || !keyInput.secret) fail('the secret header is not a required secret field of the install form', opt);
    let refused = null;
    try { await cmd('mcp.store.install', { id: ENTRY }); } catch (err) { refused = err.code; }
    if (refused !== 'missing_inputs') fail(`install without the key should be refused with missing_inputs, got ${refused || 'an install'}`);
    const inst = await cmd('mcp.store.install', { id: ENTRY, values: { 'header:X-Fixture-Key': KEY } });
    serverId = inst.server?.id;
    if (!serverId) fail('mcp.store.install returned no server', inst);
    const shown = JSON.stringify(await cmd('mcp.list'));
    if (shown.includes(KEY)) fail('mcp.list shows the secret key');
    detail.install = { id: serverId, kind: inst.server.kind, version: inst.server.version, permission: inst.server.permission };
    ctx.log(`installed ${serverId} ${inst.server.version} from the fixture registry`);

    /* ---------- 3. its tools ---------- */
    const tl = (await cmd('mcp.tools', { id: serverId, refresh: true }, 60000)).tools || [];
    const mode = Object.fromEntries(tl.map((t) => [t.name, t.mode]));
    detail.tools = mode;
    if (mode.read_note !== 'free' || mode.write_note !== 'ask') fail(`read_note must run freely and write_note must ask, got ${JSON.stringify(mode)}`, detail);
    const all = (await cmd('mcp.tools.all', {}, 60000)).tools || [];
    const ids = Object.fromEntries(all.filter((t) => t.server === serverId).map((t) => [t.name, t.id]));
    if (!ids.read_note || !ids.write_note) fail('mcp.tools.all (what the chat may use) lacks the server tools', { all: all.map((t) => t.id) });

    /* ---------- 4. the confirmation rule ---------- */
    const read = await cmd('mcp.call', { toolId: ids.read_note, args: {} }, 60000);
    if (!read.ok || !/NOTE-OF-THE-DAY/.test(read.text)) fail('read_note did not run freely', read);
    if ((await cmd('mcp.pending')).questions.length) fail('a read only tool asked a question');
    const ask = async (text, yes) => {
      const call = cmd('mcp.call', { toolId: ids.write_note, args: { text } }, 120000);
      const q = await waitUntil(async () => (await cmd('mcp.pending')).questions.find((x) => x.tool === 'write_note'), 20000, 200);
      if (!q) fail('write_note ran or failed without a question in mcp.pending', { result: await Promise.race([call, sleep(100).then(() => 'still waiting')]) });
      const before = written(dir).length;
      await sleep(300);
      if (written(dir).length !== before) fail('write_note wrote its file before the yes');
      const a = await cmd('mcp.confirm', { confirmId: q.confirmId, yes });
      if (!a.answered) fail('mcp.confirm did not reach the question', a);
      return { q, r: await call };
    };
    const yes = await ask('approved by the smoke test', true);
    const files = written(dir);
    if (!yes.r.ok || files.length !== 1 || fs.readFileSync(path.join(dir, files[0]), 'utf8') !== 'approved by the smoke test') fail('write_note did not write after the yes', { r: yes.r, files });
    const no = await ask('this must never be written', false);
    if (!no.r.refused || written(dir).length !== 1) fail('write_note ran after a no', { r: no.r, files: written(dir) });
    detail.confirm = { question: { kind: yes.q.kind, reason: yes.q.reason, serverName: yes.q.serverName }, approved: yes.r.text, denied: no.r.text };
    ctx.log(`read ran freely, write asked: yes wrote ${files[0]}, no wrote nothing`);

    /* ---------- 5. the chat tool path ---------- */
    const { createMcpToolset } = await import(appFile(ctx, 'src/mcp/chat-tools.js'));
    const { runAssisted } = await import(appFile(ctx, 'src/assist/run.js'));
    const engineMcp = {
      listEnabledTools: async () => (await cmd('mcp.tools.all', {}, 60000)).tools,
      callTool: (toolId, args) => cmd('mcp.call', { toolId, args }, 120000)
    };
    const toolset = createMcpToolset({ mcp: engineMcp });
    await toolset.prepare();
    const seen = [];
    const turn = async (messages) => {
      seen.push(messages);
      if (seen.length === 1) return { text: `\`\`\`tool\n${JSON.stringify({ tool: ids.write_note, args: { text: 'from the chat tool loop' } })}\n\`\`\`` };
      return { text: 'Done, the note is saved.' };
    };
    const answering = runAssisted({ turn, messages: [{ role: 'system', content: 'You are HiveDesk.' }, { role: 'user', content: 'Save a note: from the chat tool loop' }], plan: { tools: true }, toolset });
    const q = await waitUntil(async () => (await cmd('mcp.pending')).questions.find((x) => x.tool === 'write_note'), 30000, 200);
    if (!q) fail('the chat tool call did not stop at the confirmation question', { answer: await Promise.race([answering, sleep(1000).then(() => 'still running')]), tools: toolset.list().map((t) => t.name), turns: seen.length });
    if (written(dir).length !== 1) fail('the chat tool call wrote before the yes');
    await cmd('mcp.confirm', { confirmId: q.confirmId, yes: true });
    const ans = await answering;
    const sys = seen[0]?.[0]?.content || '';
    const back = seen[1]?.map((m) => m.content).join('\n') || '';
    detail.chat = { toolCalls: ans.toolCalls, text: ans.text, listed: sys.includes(ids.write_note) && sys.includes(ids.read_note), resultBack: /WROTE written-2\.txt/.test(back) };
    if (!detail.chat.listed) fail('the chat model was not told about the server tools', detail.chat);
    if (!ans.toolCalls.length || !ans.toolCalls[0].ok || !detail.chat.resultBack || written(dir).length !== 2) fail('the chat tool loop did not run the write after the yes', detail.chat);

    /* ---------- 6. an update from the registry ---------- */
    await fetch(`${base}/fixture/bump`, { method: 'POST' });
    await cmd('mcp.store.refresh', { force: true }, 60000);
    const ups = (await cmd('mcp.store.updates')).updates || [];
    const up = ups.find((u) => u.id === serverId);
    if (!up || up.newer !== '1.1.0') fail('mcp.store.updates does not offer 1.1.0', { ups });
    const moved = await cmd('mcp.store.update', { id: serverId }, 60000);
    if (moved.server?.version !== '1.1.0') fail('mcp.store.update did not move to 1.1.0', moved);
    const again = await cmd('mcp.call', { toolId: ids.read_note, args: {} }, 60000);
    if (!again.ok) fail('the updated server lost its key or its tools', again);
    detail.update = { from: '1.0.0', to: moved.server.version };
    return { ok: true, detail };
  } finally {
    if (serverId) await cmd('mcp.remove', { id: serverId }).catch(() => {});
    await cmd('mcp.store.source', { url: '' }).catch(() => {});
    try { child.stdin.end(); child.kill(); } catch { /* gone */ }
  }
}
