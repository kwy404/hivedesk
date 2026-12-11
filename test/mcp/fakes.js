// Fakes for the MCP store and settings tests: a spawn that starts an in-memory MCP server speaking JSON lines,
// and a fetch that serves registry pages.
import { EventEmitter } from 'node:events';

export const DEFAULT_TOOLS = [
  { name: 'list_notes', description: 'Lists the notes.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'create_note', description: 'Creates a note.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'send_email', description: 'Sends an email to someone.', inputSchema: { type: 'object', properties: { to: { type: 'string' } } } },
  { name: 'delete_note', description: 'Deletes a note.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } }
];

/**
 * A spawn that answers like an MCP stdio server. Every start is recorded in `spawns`.
 * @param {{ tools?: object[], onCall?: (name: string, args: object, env: object) => any, fail?: boolean }} [o]
 */
export function fakeSpawn(o = {}) {
  const spawns = [];
  const calls = [];
  const fn = (cmd, args, opts) => {
    spawns.push({ cmd, args, env: opts?.env || {} });
    if (o.fail) throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    const child = new EventEmitter();
    child.pid = 4242;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stderr.setEncoding = () => {};
    const reply = (msg) => setImmediate(() => child.stdout.emit('data', `${JSON.stringify(msg)}\n`));
    child.stdin = new EventEmitter();
    child.stdin.write = (line) => {
      for (const part of String(line).split('\n').filter(Boolean)) {
        const m = JSON.parse(part);
        if (m.id === undefined) continue;
        if (m.method === 'initialize') reply({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } } });
        else if (m.method === 'tools/list') reply({ jsonrpc: '2.0', id: m.id, result: { tools: o.tools || DEFAULT_TOOLS } });
        else if (m.method === 'tools/call') {
          calls.push({ name: m.params.name, args: m.params.arguments, env: opts?.env || {} });
          const out = o.onCall ? o.onCall(m.params.name, m.params.arguments, opts?.env || {}) : `done ${m.params.name}`;
          reply({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: String(out) }] } });
        } else reply({ jsonrpc: '2.0', id: m.id, result: {} });
      }
      return true;
    };
    child.stdin.end = () => {};
    child.kill = () => child.emit('exit', 0, null);
    return child;
  };
  fn.spawns = spawns;
  fn.calls = calls;
  return fn;
}

/** A registry item as the v0 API returns it. */
export function regItem(name, extra = {}, meta = {}) {
  return {
    server: { name, description: extra.description || `The ${name} server.`, version: extra.version || '1.0.0', ...extra },
    _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true, updatedAt: '2026-11-01T00:00:00Z', ...meta } }
  };
}

/**
 * A fetch serving registry pages from a list, `pageSize` items per page with a cursor.
 * @param {object[]} items
 * @param {{ offline?: boolean }} [o]
 */
export function fakeRegistry(items, o = {}) {
  const urls = [];
  const fn = async (url) => {
    urls.push(String(url));
    if (o.offline) throw Object.assign(new TypeError('fetch failed'), { code: 'ENOTFOUND' });
    const u = new URL(url);
    const limit = Number(u.searchParams.get('limit') || 30);
    const cursor = u.searchParams.get('cursor');
    const start = cursor ? items.findIndex((x) => `${x.server.name}:${x.server.version}` === cursor) + 1 : 0;
    const page = items.slice(start, start + limit);
    const last = page[page.length - 1];
    const more = start + limit < items.length;
    return {
      ok: true, status: 200,
      json: async () => ({ servers: page, metadata: { count: page.length, ...(more && last ? { nextCursor: `${last.server.name}:${last.server.version}` } : {}) } })
    };
  };
  fn.urls = urls;
  return fn;
}
