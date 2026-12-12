// The MCP plug-in of the engine: the person's MCP servers (settings), the MCP store (the public registry and the
// recommended list), the built in tools, and tool calls with the confirmation rule. Same shape as src/voice/index.js.
//
// Commands (local user only; no peer reaches them):
//   mcp.list            {}                                   { servers, builtin: { folder, webSearch, tools } }
//   mcp.add             { name?, transport?, command?, args?, env?, cwd?, url?, headers?, permission? }   { server }
//   mcp.remove          { id }
//   mcp.enable          { id, on }                           { server }
//   mcp.permission      { id, permission: auto|ask|readonly } { server }
//   mcp.toolPermission  { id, tool, value: allow|ask|null }  { server }
//   mcp.values          { id, values?, env?, headers? }      { server }   new keys or tokens
//   mcp.tools           { id, refresh? }                     { tools }    starts the server and lists its tools
//   mcp.logs            { id }                               { lines }
//   mcp.builtin.set     { folder?, webSearch? }              { builtin }
//   mcp.tools.all       { refresh? }                         { tools }    every tool the assistant may use now
//   mcp.call            { toolId, args, timeoutMs? }         { ok, refused?, timedOut?, text, ... }   asks first when needed
//   mcp.confirm         { confirmId, yes }                   the answer to a question
//   mcp.pending         {}                                   { questions } open questions (for a late window)
//   mcp.store.status    {}                                   { count, registry, recommended, fetchedAt, offline, error }
//   mcp.store.list      { query?, category?, offset?, limit?, recommended? }   { total, items, installed }
//   mcp.store.categories {}                                  { categories: [{ id, count }] }
//   mcp.store.get       { id }                               { entry, options, installed }
//   mcp.store.refresh   { force? }                           status
//   mcp.store.source    { url }                              status   another registry with the v0 API ('' = the public one)
//   mcp.store.install   { id, option?, values?, permission? } { server }
//   mcp.store.update    { id }                               { server }   id: the installed server
//   mcp.store.updates   {}                                   { updates: [{ id, version, newer }] }
// Live frames: mcp.server (a server changed), mcp.confirm (a question), mcp.confirm.closed, mcp.store.progress.
import fs from 'node:fs';
import path from 'node:path';
import { createMcpManager, McpError } from './manager.js';
import { createCatalog } from './store.js';
import { installOptions } from './install.js';
import { createBuiltin } from './builtin.js';
import { createConfirmHub } from './confirm.js';
import { createMcpToolset, createLiveMcpToolset } from './chat-tools.js';

/**
 * The engine side without the server (unit tested with fakes).
 * @param {{ home: string, bus?: { live: Function }, spawn?: Function, fetch?: typeof fetch, platform?: string,
 *           registryUrl?: string, builtin?: object | false, confirmTimeoutMs?: number, maxPages?: number }} o
 */
export function createMcp(o) {
  const live = (type, data) => { try { o.bus?.live(type, data); } catch { /* a viewer must not break MCP */ } };
  const settingsFile = path.join(o.home, 'mcp', 'builtin.json');
  let builtinSettings = readJson(settingsFile) || { folder: null, webSearch: false };
  const builtin = o.builtin === false ? null : o.builtin || createBuiltin({ settings: () => builtinSettings, platform: o.platform, fetch: o.fetch, spawn: o.spawn });
  let chatTools = null;
  const manager = createMcpManager({ home: o.home, spawn: o.spawn, fetch: o.fetch, platform: o.platform, builtin, onChange: (s) => { live('mcp.server', s || {}); chatTools?.stale(); } });
  const catalog = createCatalog({ home: o.home, fetch: o.fetch, baseUrl: o.registryUrl, maxPages: o.maxPages });
  const hub = createConfirmHub({ live, frame: 'mcp.confirm', prefix: 'm', timeoutMs: o.confirmTimeoutMs });

  const builtinView = () => ({ folder: builtinSettings.folder || null, webSearch: !!builtinSettings.webSearch, tools: builtin ? builtin.listTools().map((t) => ({ name: t.name, title: t.title || t.name, description: t.description })) : [] });
  const installedIds = () => new Map(manager.list().filter((s) => s.catalogId).map((s) => [s.catalogId, s.id]));
  const need = (v, what) => { const s = String(v ?? '').trim(); if (!s) throw new McpError('bad_request', `missing ${what}`); return s; };

  /** Asks the person through the open windows. */
  const confirm = (req, x) => hub.ask(req, x);

  const api = {
    manager, catalog, builtin, confirm, hub,
    list: () => ({ servers: manager.list(), builtin: builtinView() }),
    add: (d) => ({ server: manager.add(d) }),
    remove: (d) => manager.remove(need(d.id, 'id')),
    enable: async (d) => ({ server: await manager.setEnabled(need(d.id, 'id'), d.on !== false) }),
    permission: (d) => ({ server: manager.setPermission(need(d.id, 'id'), String(d.permission || '')) }),
    toolPermission: (d) => ({ server: manager.setToolPermission(need(d.id, 'id'), need(d.tool, 'tool'), d.value ?? null) }),
    values: async (d) => {
      const s = manager.get(need(d.id, 'id'));
      const entry = s.catalogId ? catalog.get(s.catalogId) : null;
      return { server: await manager.setValues(s.id, { values: d.values, env: d.env, headers: d.headers, entry }) };
    },
    tools: async (d) => ({ tools: await manager.tools(need(d.id, 'id'), { refresh: d.refresh === true }) }),
    logs: (d) => ({ lines: manager.logs(need(d.id, 'id')) }),
    setBuiltin(d = {}) {
      const next = { ...builtinSettings };
      if (d.folder !== undefined) {
        const f = d.folder ? path.resolve(String(d.folder)) : null;
        if (f) {
          let st = null;
          try { st = fs.statSync(f); } catch { /* checked below */ }
          if (!st || !st.isDirectory()) throw new McpError('bad_request', 'That folder does not exist.');
        }
        next.folder = f;
      }
      if (d.webSearch !== undefined) next.webSearch = d.webSearch === true;
      builtinSettings = next;
      writeJson(settingsFile, builtinSettings);
      chatTools?.stale();
      live('mcp.server', { id: 'hivedesk', builtin: builtinView() });
      return { builtin: builtinView() };
    },
    allTools: async (d = {}) => ({ tools: await manager.listEnabledTools({ refresh: d.refresh === true }) }),
    /** A tool call from a window or another module; questions go to the windows. */
    call: (d = {}, x = {}) => manager.callTool(need(d.toolId, 'toolId'), d.args && typeof d.args === 'object' ? d.args : {}, { confirm: x.confirm || ((req) => confirm(req, { signal: x.signal })), signal: x.signal, ...(Number(d.timeoutMs) > 0 ? { timeoutMs: Math.min(Number(d.timeoutMs), 600_000) } : {}) }),
    answer: (d = {}) => hub.answer(d.confirmId, d.yes === true),
    pending: () => ({ questions: hub.list() }),
    /** The chat toolset (src/assist shape) over the enabled tools. */
    toolset: (x = {}) => createMcpToolset({ mcp: manager, confirm: x.confirm || ((req) => confirm(req, { signal: x.signal })) }),
    /** One shared chat toolset that keeps its tool list current by itself (for createAssistant({ toolset })). */
    chatToolset() {
      chatTools = chatTools || createLiveMcpToolset({ mcp: manager, confirm: (req) => confirm(req) });
      return chatTools;
    },

    storeStatus: () => catalog.status(),
    storeList(d = {}) {
      const r = catalog.list({ query: d.query, category: d.category, offset: d.offset, limit: d.limit, recommended: d.recommended === true });
      const ids = installedIds();
      return { ...r, items: r.items.map((e) => ({ ...slim(e), installed: ids.get(e.id) || null })) };
    },
    storeCategories: () => ({ categories: catalog.categories() }),
    storeGet(d = {}) {
      const e = catalog.get(need(d.id, 'id'));
      if (!e) throw new McpError('not_found', 'That server is not in the catalog.');
      return { entry: e, options: installOptions(e), installed: installedIds().get(e.id) || null };
    },
    storeSource: (d = {}) => catalog.setSource(d.url ?? ''),
    async storeRefresh(d = {}) {
      live('mcp.store.progress', { state: 'start' });
      const st = await catalog.refresh({ force: d.force === true });
      live('mcp.store.progress', { state: 'done', ...st });
      return st;
    },
    storeInstall(d = {}) {
      const e = catalog.get(need(d.id, 'id'));
      if (!e) throw new McpError('not_found', 'That server is not in the catalog.');
      return { server: manager.install(e, { option: d.option, values: d.values, permission: d.permission }) };
    },
    async storeUpdate(d = {}) {
      const s = manager.get(need(d.id, 'id'));
      const e = s.catalogId ? catalog.get(s.catalogId) : null;
      if (!e) throw new McpError('not_found', 'That server is no longer in the catalog.');
      return { server: await manager.update(s.id, e) };
    },
    storeUpdates() {
      const out = [];
      for (const s of manager.list()) {
        if (!s.catalogId) continue;
        const newer = catalog.newerVersion(s.catalogId, s.version);
        if (newer) out.push({ id: s.id, version: s.version, newer });
      }
      return { updates: out };
    },
    async close() { hub.clear(); await manager.close(); }
  };
  return api;
}

/** A catalog entry for a list row: without the long package details. */
function slim(e) {
  return {
    id: e.id, name: e.name, title: e.title, description: e.description, version: e.version, category: e.category, recommended: e.recommended,
    website: e.website, repository: e.repository, kinds: [...new Set(installOptions(e).filter((x) => x.available).map((x) => x.kind))]
  };
}

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function writeJson(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

/** Wraps a handler: only the person at this computer, and errors with a plain code. */
function localOnly(type, fn) {
  return async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw new McpError('forbidden', `${type} is for the person at this computer`);
    try {
      return await fn(d && typeof d === 'object' ? d : {});
    } catch (err) {
      if (err instanceof McpError) throw err;
      const code = typeof err?.code === 'string' && /^[a-z][a-z_]{1,40}$/.test(err.code) ? err.code : 'internal';
      throw new McpError(code, String(err?.message || err), err?.missing ? { missing: err.missing } : undefined);
    }
  };
}

/** The plug-in entry. Returns the engine object so Matrix, the chat and voice can call tools. */
export default function mcpPlugin({ bus, server, config = {}, fetch: f, spawn } = {}) {
  // HIVEDESK_MCP_REGISTRY: an organization mirror of the registry as the default source (mcp.store.source overrides it)
  const mcp = createMcp({ home: config.home, bus, fetch: f, spawn, registryUrl: config.registryUrl || process.env.HIVEDESK_MCP_REGISTRY || undefined });
  const cmd = (type, fn) => server.command(type, localOnly(type, fn), { local: true });
  cmd('mcp.list', () => mcp.list());
  cmd('mcp.add', (d) => mcp.add(d));
  cmd('mcp.remove', (d) => mcp.remove(d));
  cmd('mcp.enable', (d) => mcp.enable(d));
  cmd('mcp.permission', (d) => mcp.permission(d));
  cmd('mcp.toolPermission', (d) => mcp.toolPermission(d));
  cmd('mcp.values', (d) => mcp.values(d));
  cmd('mcp.tools', (d) => mcp.tools(d));
  cmd('mcp.logs', (d) => mcp.logs(d));
  cmd('mcp.builtin.set', (d) => mcp.setBuiltin(d));
  cmd('mcp.tools.all', (d) => mcp.allTools(d));
  cmd('mcp.call', (d) => mcp.call(d));
  cmd('mcp.confirm', (d) => mcp.answer(d));
  cmd('mcp.pending', () => mcp.pending());
  cmd('mcp.store.status', () => mcp.storeStatus());
  cmd('mcp.store.list', (d) => mcp.storeList(d));
  cmd('mcp.store.categories', () => mcp.storeCategories());
  cmd('mcp.store.get', (d) => mcp.storeGet(d));
  cmd('mcp.store.refresh', (d) => mcp.storeRefresh(d));
  cmd('mcp.store.source', (d) => mcp.storeSource(d));
  cmd('mcp.store.install', (d) => mcp.storeInstall(d));
  cmd('mcp.store.update', (d) => mcp.storeUpdate(d));
  cmd('mcp.store.updates', () => mcp.storeUpdates());
  return mcp;
}
