// The person's MCP servers: added by hand in settings (a command to start, or a web address) or installed from
// the store. Keeps the list in <home>/mcp/servers.json and the keys, tokens and other filled in values apart in
// <home>/mcp/secrets.json (owner read and write only), never in a project folder. Starts servers on demand,
// discovers their tools, and calls a tool with the confirmation rule: tools that only read run freely, tools
// that write, send, delete, pay, install or change settings ask the person first.
//
// The chat integration point is listEnabledTools() plus callTool() (see briefs/contracts.md, "MCP tools").
import fs from 'node:fs';
import path from 'node:path';
import { McpClient } from './client.js';
import { classifyTool } from './permissions.js';
import { classifyAction } from '../control/gate.js';
import { buildConfig, installOptions } from './install.js';
import { withDeadline, isTimeout } from '../libs/deadline.js';
import { errorLog } from '../libs/errors.js';

export const PERMISSIONS = ['auto', 'ask', 'readonly'];
const SEP = '__';
const LIST_TIMEOUT_MS = 90_000;
const secs = (ms) => (ms < 10_000 ? String(Math.round(ms / 100) / 10) : String(Math.ceil(ms / 1000)));
/** Default time limits of one tool call: the built in tools are local and quick, servers get longer. */
export const TOOL_TIMEOUT_MS = { builtin: 60_000, server: 120_000 };

export class McpError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; Object.assign(this, extra); }
}

/** Splits a command line typed by a person into words (double and single quotes group words). */
export function splitArgs(s) {
  if (Array.isArray(s)) return s.map(String);
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(s || '')))) out.push(m[1] != null ? m[1].replace(/\\(.)/g, '$1') : m[2] != null ? m[2] : m[3]);
  return out;
}

/** "KEY=value" lines (or an object) as an object. */
export function parsePairs(v, sep = '=') {
  if (v && typeof v === 'object' && !Array.isArray(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [String(k).trim(), String(x)]).filter(([k]) => k));
  const out = {};
  for (const line of String(v || '').split(/\r?\n/)) {
    const i = line.indexOf(sep);
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    if (k) out[k] = line.slice(i + 1).trim();
  }
  return out;
}

const slug = (s) => String(s || '').toLowerCase().replace(/^io\.github\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'server';

const textOf = (content) => (Array.isArray(content) ? content : []).map((c) => (c?.type === 'text' ? String(c.text ?? '') : c?.type === 'resource' && c.resource?.text ? String(c.resource.text) : c?.type ? `[${c.type}]` : '')).filter(Boolean).join('\n');

/**
 * @param {{ home: string, spawn?: Function, fetch?: typeof fetch, platform?: string, builtin?: object | null,
 *           clientFactory?: (o: { id: string, config: object }) => object, onChange?: (status: object) => void,
 *           now?: () => number, listTimeoutMs?: number, toolTimeoutMs?: { builtin?: number, server?: number } }} o
 */
export function createMcpManager(o) {
  const dir = path.join(o.home, 'mcp');
  const file = path.join(dir, 'servers.json');
  const secretFile = path.join(dir, 'secrets.json');
  const now = o.now || Date.now;
  const clients = new Map();
  const toolCache = new Map(); // id -> tools[]
  const errors = new Map(); // id -> message
  let servers = load();
  let secrets = loadSecrets();

  function load() {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(d?.servers) ? d.servers.filter((s) => s && typeof s.id === 'string' && s.config) : [];
    } catch { return []; }
  }
  function loadSecrets() {
    try { const d = JSON.parse(fs.readFileSync(secretFile, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; }
  }
  function writeJson(f, data, mode) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode });
    fs.renameSync(tmp, f);
    if (mode) { try { fs.chmodSync(f, mode); } catch { /* not supported here */ } }
  }
  const save = () => writeJson(file, { version: 1, servers });
  const saveSecrets = () => writeJson(secretFile, secrets, 0o600);

  const find = (id) => servers.find((s) => s.id === id) || null;
  function must(id) {
    const s = find(String(id || ''));
    if (!s) throw new McpError('not_found', 'That server is not in your list.');
    return s;
  }
  function uniqueId(base) {
    let id = slug(base);
    for (let i = 2; find(id) || id === o.builtin?.id; i++) id = `${slug(base).slice(0, 36)}-${i}`;
    return id;
  }

  function changed(id) {
    try { o.onChange?.(id ? publicServer(find(id)) || { id, removed: true } : null); } catch { /* a viewer must not break this */ }
  }

  function publicServer(s) {
    if (!s) return null;
    const c = clients.get(s.id);
    const st = c?.status?.() || null;
    const tools = toolCache.get(s.id) || null;
    const sec = secrets[s.id] || {};
    return {
      id: s.id, name: s.name, title: s.title || s.name, source: s.source, catalogId: s.catalogId || null, optionKey: s.optionKey || null, version: s.version || '', kind: s.kind || (s.config.transport === 'stdio' ? 'command' : 'remote'),
      transport: s.config.transport, command: s.config.command || null, args: s.config.args || [], url: s.config.url || null,
      enabled: s.enabled !== false, permission: PERMISSIONS.includes(s.permission) ? s.permission : 'auto', toolPermissions: { ...(s.tools || {}) },
      envNames: Object.keys(sec.env || {}), headerNames: Object.keys(sec.headers || {}),
      state: st?.state || 'idle', error: errors.get(s.id) || st?.error || null, serverInfo: st?.serverInfo || null,
      tools: tools ? tools.map((t) => ({ name: t.name, title: t.title, description: t.description.slice(0, 300), ...decision(s, t) })) : null,
      addedAt: s.addedAt, updatedAt: s.updatedAt
    };
  }

  function clientConfig(s) {
    const sec = secrets[s.id] || {};
    const c = { ...s.config };
    if (c.transport === 'stdio') c.env = { ...(sec.env || {}) };
    else c.headers = { ...(sec.headers || {}) };
    return c;
  }

  function client(s) {
    let c = clients.get(s.id);
    if (c) return c;
    const make = o.clientFactory || ((x) => new McpClient({ ...x, spawn: o.spawn, fetch: o.fetch, platform: o.platform }));
    c = make({ id: s.id, config: clientConfig(s) });
    c.on?.('state', () => changed(s.id));
    c.on?.('tools_changed', () => { toolCache.delete(s.id); changed(s.id); });
    clients.set(s.id, c);
    return c;
  }

  async function stop(id) {
    const c = clients.get(id);
    clients.delete(id);
    toolCache.delete(id);
    if (c) { try { await c.close(); } catch { /* gone */ } }
  }

  /**
   * Whether a tool of a server runs freely, asks, or is not offered (a read only server and a tool that changes
   * something). A per tool "allow" never skips the question for a step that cannot be undone.
   * @returns {{ mode: 'free'|'ask'|'blocked', kind: string, reason: string }}
   */
  function decision(s, tool, args) {
    const override = s.tools?.[tool.name] || null;
    const hard = classifyAction({ name: tool.name, description: tool.description, annotations: tool.annotations, arguments: args ?? {} });
    let d = classifyTool(tool, { override: override === 'allow' && hard.irreversible ? null : override });
    if (hard.irreversible && d.mode === 'free') d = { mode: 'ask', kind: hard.kind, reason: hard.reason };
    const perm = PERMISSIONS.includes(s.permission) ? s.permission : 'auto';
    if (perm === 'readonly' && d.mode !== 'free') return { mode: 'blocked', kind: d.kind, reason: 'this server is set to read only' };
    if (perm === 'ask' && d.mode === 'free') return { mode: 'ask', kind: d.kind, reason: 'you asked to confirm every tool of this server' };
    return { mode: d.mode, kind: d.kind, reason: d.reason };
  }

  function builtinDecision(tool, args) {
    const b = o.builtin;
    const own = b.confirmFor?.(tool.name, args);
    if (own === null) return { mode: 'free', kind: 'read', reason: 'only reads' };
    if (own && typeof own === 'object') return { mode: 'ask', kind: own.kind || 'write', reason: own.reason || 'changes something' };
    const d = classifyTool(tool);
    const hard = classifyAction({ name: tool.name, description: tool.description, annotations: tool.annotations, arguments: args ?? {} });
    return hard.irreversible && d.mode === 'free' ? { mode: 'ask', kind: hard.kind, reason: hard.reason } : d;
  }

  async function discover(id, { refresh = false } = {}) {
    const s = must(id);
    if (!refresh && toolCache.has(s.id)) return toolCache.get(s.id);
    const c = client(s);
    let timer;
    try {
      const tools = await Promise.race([
        c.listTools({ refresh }),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new McpError('timeout', 'The server did not list its tools in time.')), o.listTimeoutMs ?? LIST_TIMEOUT_MS); timer.unref?.(); })
      ]);
      toolCache.set(s.id, tools);
      errors.delete(s.id);
      return tools;
    } catch (err) {
      errors.set(s.id, String(err?.message || err).slice(0, 500));
      throw err;
    } finally {
      clearTimeout(timer);
      changed(s.id);
    }
  }

  function addServer(rec, sec) {
    servers.push(rec);
    secrets[rec.id] = sec;
    save();
    saveSecrets();
    changed(rec.id);
    return publicServer(rec);
  }

  return {
    /** All servers, without secret values. */
    list() { return servers.map(publicServer); },
    get(id) { return publicServer(must(id)); },

    /**
     * Adds a server by hand.
     * @param {{ name?: string, transport?: 'stdio'|'http'|'sse', command?: string, args?: string|string[], env?: string|object,
     *           cwd?: string, url?: string, headers?: string|object, permission?: string }} d
     */
    add(d = {}) {
      const transport = d.transport === 'http' || d.transport === 'sse' ? d.transport : d.url && !d.command ? 'http' : 'stdio';
      let config;
      if (transport === 'stdio') {
        let words = splitArgs(d.command);
        const extra = d.args != null ? splitArgs(d.args) : [];
        if (!words.length) throw new McpError('bad_request', 'Type the command that starts the server.');
        config = { transport, command: words[0], args: [...words.slice(1), ...extra], ...(d.cwd ? { cwd: String(d.cwd) } : {}) };
      } else {
        const url = String(d.url || '').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new McpError('bad_request', 'Type the web address of the server, starting with https://');
        config = { transport, url };
      }
      const name = String(d.name || '').trim().slice(0, 80) || (config.command ? [config.command, ...config.args].join(' ').slice(0, 60) : new URL(config.url).host);
      const id = uniqueId(name);
      const t = now();
      return addServer(
        { id, name, title: name, source: 'manual', kind: transport === 'stdio' ? 'command' : 'remote', config, enabled: true, permission: PERMISSIONS.includes(d.permission) ? d.permission : 'auto', tools: {}, addedAt: t, updatedAt: t },
        { env: transport === 'stdio' ? parsePairs(d.env) : {}, headers: transport !== 'stdio' ? parsePairs(d.headers, ':') : {}, values: {} });
    },

    /**
     * Installs a catalog entry: builds its config with the person's values and adds it.
     * @param {object} entry catalog entry
     * @param {{ option?: string, values?: Record<string,string>, permission?: string }} [d]
     */
    install(entry, d = {}) {
      if (!entry) throw new McpError('not_found', 'That server is not in the catalog.');
      const existing = servers.find((s) => s.catalogId === entry.id);
      if (existing) throw new McpError('exists', 'This server is already installed.', { id: existing.id });
      const values = Object.fromEntries(Object.entries(d.values || {}).map(([k, v]) => [String(k), String(v ?? '')]));
      const optionKey = d.option || installOptions(entry).find((x) => x.available)?.key;
      const built = buildConfig(entry, optionKey, values);
      const t = now();
      return addServer(
        { id: uniqueId(entry.title || entry.name.split('/').pop()), name: entry.title || entry.name, title: entry.title || entry.name, source: 'store', catalogId: entry.id, optionKey, version: built.version, kind: built.kind, config: built.config, enabled: true, permission: PERMISSIONS.includes(d.permission) ? d.permission : 'auto', tools: {}, addedAt: t, updatedAt: t },
        { env: built.env, headers: built.headers, values });
    },

    /** Moves a store server to a newer catalog entry, keeping the person's values and permissions. */
    async update(id, entry) {
      const s = must(id);
      if (s.source !== 'store' || !entry) throw new McpError('bad_request', 'Only servers from the store can be updated here.');
      const values = secrets[s.id]?.values || {};
      const built = buildConfig(entry, s.optionKey, values);
      await stop(s.id);
      Object.assign(s, { config: built.config, version: built.version, kind: built.kind, updatedAt: now() });
      secrets[s.id] = { ...secrets[s.id], env: built.env, headers: built.headers };
      save();
      saveSecrets();
      changed(s.id);
      return publicServer(s);
    },

    /** Changes the values (keys, tokens) of a store server, or env and headers of a manual one. */
    async setValues(id, d = {}) {
      const s = must(id);
      const sec = secrets[s.id] || { env: {}, headers: {}, values: {} };
      if (s.source === 'store') {
        const values = { ...sec.values, ...Object.fromEntries(Object.entries(d.values || {}).map(([k, v]) => [k, String(v ?? '')])) };
        const entry = d.entry;
        if (entry) {
          const built = buildConfig(entry, s.optionKey, values);
          Object.assign(s, { config: built.config });
          secrets[s.id] = { env: built.env, headers: built.headers, values };
        } else secrets[s.id] = { ...sec, values };
      } else {
        secrets[s.id] = { ...sec, ...(d.env != null ? { env: parsePairs(d.env) } : {}), ...(d.headers != null ? { headers: parsePairs(d.headers, ':') } : {}) };
      }
      s.updatedAt = now();
      await stop(s.id);
      save();
      saveSecrets();
      changed(s.id);
      return publicServer(s);
    },

    async remove(id) {
      const s = must(id);
      await stop(s.id);
      servers = servers.filter((x) => x !== s);
      delete secrets[s.id];
      errors.delete(s.id);
      save();
      saveSecrets();
      changed(s.id);
      return { removed: true };
    },

    async setEnabled(id, on) {
      const s = must(id);
      s.enabled = on !== false;
      s.updatedAt = now();
      if (!s.enabled) await stop(s.id);
      save();
      changed(s.id);
      return publicServer(s);
    },

    setPermission(id, permission) {
      const s = must(id);
      if (!PERMISSIONS.includes(permission)) throw new McpError('bad_request', 'unknown permission');
      s.permission = permission;
      save();
      changed(s.id);
      return publicServer(s);
    },

    /** Per tool: 'allow' (run without asking unless it cannot be undone), 'ask', or null (the default rule). */
    setToolPermission(id, tool, value) {
      const s = must(id);
      s.tools = s.tools || {};
      if (value === 'allow' || value === 'ask') s.tools[String(tool)] = value;
      else delete s.tools[String(tool)];
      save();
      changed(s.id);
      return publicServer(s);
    },

    /** Starts the server if needed and lists its tools. */
    async tools(id, o2 = {}) {
      const s = must(id);
      const tools = await discover(s.id, o2);
      return tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, ...decision(s, t) }));
    },

    /** The last lines a server printed. */
    logs(id) { return clients.get(String(id))?.logs?.slice(-200) || []; },

    /**
     * Every tool the assistant may use now: the built in ones and those of enabled servers (started on demand).
     * Tools a read only server must not run are left out. A server that fails is skipped (see list() for why).
     * @returns {Promise<Array<{ id: string, server: string, serverName: string, name: string, title: string, description: string,
     *   inputSchema: object, mode: 'free'|'ask', kind: string, reason: string }>>}
     */
    async listEnabledTools({ refresh = false } = {}) {
      const out = [];
      if (o.builtin) {
        for (const t of o.builtin.listTools()) {
          const d = builtinDecision(t);
          out.push({ id: `${o.builtin.id}${SEP}${t.name}`, server: o.builtin.id, serverName: 'hivedesk', name: t.name, title: t.title || '', description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} }, ...d });
        }
      }
      const enabled = servers.filter((s) => s.enabled !== false);
      const lists = await Promise.all(enabled.map((s) => discover(s.id, { refresh }).then((tools) => [s, tools], () => [s, []])));
      for (const [s, tools] of lists) {
        for (const t of tools) {
          const d = decision(s, t);
          if (d.mode === 'blocked') continue;
          out.push({ id: `${s.id}${SEP}${t.name}`, server: s.id, serverName: s.title || s.name, name: t.name, title: t.title || '', description: t.description || '', inputSchema: t.inputSchema, ...d });
        }
      }
      return out;
    },

    /**
     * Calls a tool by its id ("<server>__<tool>") with the confirmation rule.
     * confirm(request) is asked when the tool writes, sends, deletes, pays, installs or changes settings; without it, or on
     * a no, the call does not run and the answer says so (refused: true).
     * @param {string} toolId
     * @param {object} [args]
     * @param {{ confirm?: (req: { toolId: string, server: string, serverName: string, tool: string, title: string, args: object, kind: string, reason: string }) => boolean | Promise<boolean>,
     *           signal?: AbortSignal, timeoutMs?: number }} [x]
     * Every call has a deadline (x.timeoutMs, else TOOL_TIMEOUT_MS): past it the work is aborted and the answer
     * says so (timedOut: true); x.signal stops it early and rejects with its reason.
     * @returns {Promise<{ ok: boolean, refused?: boolean, blocked?: boolean, timedOut?: boolean, isError: boolean, text: string, content: any[], structuredContent?: any }>}
     */
    async callTool(toolId, args = {}, x = {}) {
      const id = String(toolId || '');
      const i = id.indexOf(SEP);
      if (i <= 0) throw new McpError('bad_request', 'unknown tool');
      const serverId = id.slice(0, i);
      const name = id.slice(i + SEP.length);
      const a = args && typeof args === 'object' ? args : {};
      let tool;
      let d;
      let serverName;
      let run;
      const limit = (kind) => {
        const ms = Number(x.timeoutMs ?? o.toolTimeoutMs?.[kind] ?? TOOL_TIMEOUT_MS[kind]);
        return Number.isFinite(ms) && ms > 0 ? ms : TOOL_TIMEOUT_MS[kind];
      };
      let ms;
      if (o.builtin && serverId === o.builtin.id) {
        tool = o.builtin.listTools().find((t) => t.name === name);
        if (!tool) throw new McpError('not_found', `no tool called ${name}`);
        d = builtinDecision(tool, a);
        serverName = 'hivedesk';
        ms = limit('builtin');
        run = (signal) => o.builtin.callTool(name, a, { signal });
      } else {
        const s = must(serverId);
        if (s.enabled === false) throw new McpError('disabled', 'That server is turned off.');
        const tools = await discover(s.id);
        tool = tools.find((t) => t.name === name);
        if (!tool) throw new McpError('not_found', `the server has no tool called ${name}`);
        d = decision(s, tool, a);
        serverName = s.title || s.name;
        ms = limit('server');
        // The deadline's signal cancels the request on the server too; its own timer is a little later.
        run = (signal) => client(s).callTool(name, a, { signal, timeoutMs: ms + 1000 });
      }
      if (d.mode === 'blocked') return { ok: false, blocked: true, isError: true, text: `Not run: ${d.reason}.`, content: [] };
      if (d.mode === 'ask') {
        const req = { toolId: id, server: serverId, serverName, tool: name, title: tool.title || name, args: a, kind: d.kind, reason: d.reason };
        let yes = false;
        try { yes = x.confirm ? (await x.confirm(req)) === true : false; } catch { yes = false; }
        if (!yes) return { ok: false, refused: true, isError: true, text: x.confirm ? 'The person said no, so the tool did not run.' : 'This tool needs a yes from the person, so it did not run.', content: [] };
      }
      let r;
      try {
        r = await withDeadline(run, ms, { signal: x.signal, what: `tool ${name}`, message: `${name} took longer than ${secs(ms)} s` });
      } catch (err) {
        // Failures and timeouts go to the engine's error log as structured records (a stop by the person does not).
        if (!x.signal?.aborted) await errorLog({ home: o.home }).record(`tool ${name}`, err, { toolId: id, timeoutMs: ms });
        if (!isTimeout(err)) throw err;
        return { ok: false, isError: true, timedOut: true, via: err.via || null, text: `The tool ${tool.title || name} took longer than ${secs(ms)} seconds, so it was stopped.`, content: [] };
      }
      if (r?.rpcError) await errorLog({ home: o.home }).record(`tool ${name}`, r.rpcError, { toolId: id });
      return { ok: !r.isError, isError: !!r.isError, text: textOf(r.content).slice(0, 100_000), content: r.content || [], ...(r.structuredContent !== undefined ? { structuredContent: r.structuredContent } : {}) };
    },

    /** Stops every running server. */
    async close() {
      await Promise.all([...clients.keys()].map((id) => stop(id)));
    }
  };
}
