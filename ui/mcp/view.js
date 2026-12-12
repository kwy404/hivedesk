// The MCP servers window, the parts without the page: the add form checked before it goes to the engine, the
// fields an install option asks for, the tone of a server state, and the labels of tool decisions. No DOM here,
// so it is unit tested (test/mcp/ui-view.test.js).

export const PERMISSIONS = ['auto', 'ask', 'readonly'];
export const TOOL_OVERRIDES = ['default', 'allow', 'ask'];
export const KINDS = ['npx', 'uvx', 'docker', 'remote'];

/** A tone for a server state chip. */
export function stateTone(s) {
  if (!s) return 'quiet';
  if (s.enabled === false) return 'quiet';
  if (s.state === 'error' || s.error) return 'bad';
  if (s.state === 'ready') return 'ok';
  if (s.state === 'starting') return 'info';
  return 'quiet';
}

/** The i18n key of a server state as a person reads it. */
export function stateKey(s) {
  if (!s) return 'mcp.state.idle';
  if (s.enabled === false) return 'mcp.state.off';
  if (s.state === 'error' || s.error) return 'mcp.state.error';
  if (s.state === 'ready') return 'mcp.state.ready';
  if (s.state === 'starting') return 'mcp.state.starting';
  return 'mcp.state.idle';
}

/** The i18n key of what a tool does under the current rules: runs freely, asks first, or is blocked. */
export function toolModeKey(t) {
  if (t?.mode === 'free') return 'mcp.tool.free';
  if (t?.mode === 'blocked') return 'mcp.tool.blocked';
  return 'mcp.tool.ask';
}

/** "KEY=value" lines to an object; lines without a name are skipped. sep ':' for headers. */
export function parsePairs(text, sep = '=') {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const i = line.indexOf(sep);
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    if (!k || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k)) continue;
    out[k] = line.slice(i + 1).trim();
  }
  return out;
}

/**
 * The add form to the mcp.add data; returns { ok, data } or { ok: false, error } with an i18n key.
 * @param {{ name?: string, type: 'command'|'url', command?: string, env?: string, url?: string, headers?: string, permission?: string }} f
 */
export function addData(f = {}) {
  const name = String(f.name || '').trim().slice(0, 80);
  const permission = PERMISSIONS.includes(f.permission) ? f.permission : 'auto';
  if (f.type === 'url') {
    const url = String(f.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return { ok: false, error: 'mcp.add.err.url' };
    const transport = /\/sse\/?(\?|$)/i.test(url) ? 'sse' : 'http';
    return { ok: true, data: { name: name || undefined, transport, url, headers: pairsText(parsePairs(f.headers, ':'), ':'), permission } };
  }
  const command = String(f.command || '').trim();
  if (!command) return { ok: false, error: 'mcp.add.err.command' };
  return { ok: true, data: { name: name || undefined, transport: 'stdio', command, env: pairsText(parsePairs(f.env)), permission } };
}

/** An object back to lines (the engine parses lines the same way). */
export function pairsText(obj, sep = '=') {
  return Object.entries(obj || {}).map(([k, v]) => `${k}${sep === ':' ? ': ' : '='}${v}`).join('\n');
}

/**
 * The values of an install form: only filled fields, defaults where the person left one empty, and the keys of
 * required fields still empty.
 * @param {Array<{ key: string, required?: boolean, default?: string }>} inputs
 * @param {Record<string, string>} raw
 */
export function installValues(inputs = [], raw = {}) {
  const values = {};
  const missing = [];
  for (const x of inputs) {
    const v = String(raw[x.key] ?? '').trim();
    if (v) values[x.key] = v;
    else if (x.default !== undefined && x.default !== null && String(x.default) !== '') values[x.key] = String(x.default);
    else if (x.required) missing.push(x.key);
  }
  return { values, missing };
}

/** The best option to show first: the first available one (the engine sorts them). */
export function firstOption(options = []) {
  return options.find((o) => o.available) || null;
}

/** Store entries with the installed server id, from mcp.store.list and mcp.list. */
export function withInstalled(items = [], servers = []) {
  const by = new Map(servers.filter((s) => s.catalogId).map((s) => [s.catalogId, s]));
  return items.map((e) => ({ ...e, installed: e.installed || by.get(e.id)?.id || null }));
}

/** A server's newer catalog version from mcp.store.updates, or null. */
export function updateFor(serverId, updates = []) {
  return updates.find((u) => u.id === serverId)?.newer || null;
}

/** A short name of a catalog id: "io.github.owner/name-mcp" -> "name-mcp". */
export function shortName(id) {
  const s = String(id || '');
  return s.includes('/') ? s.slice(s.lastIndexOf('/') + 1) : s;
}
