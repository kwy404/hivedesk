// MCP tools in the chat: the person's enabled MCP servers and the built in tools, offered to the chat model in
// the toolset shape of src/assist/tools.js ({ list(plan), run(call, ctx) }). Tools that write or send ask the
// person first through the confirm function (the same rule as everywhere else).
//
//   const mcpTools = createMcpToolset({ mcp, confirm });
//   await mcpTools.prepare();                       // before a turn: reads the tool lists (servers start on demand)
//   const toolset = combineToolsets(baseToolset, mcpTools);

const MAX_TOOLS = 40;
const MAX_TEXT = 12_000;

/** A short { name: type } map from a JSON schema, as the chat tool protocol shows parameters. */
export function paramsOf(schema) {
  const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const req = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const out = {};
  for (const [k, v] of Object.entries(props).slice(0, 20)) {
    const type = Array.isArray(v?.type) ? v.type.join('|') : v?.type || (v?.enum ? 'enum' : 'any');
    out[k] = `${type}${req.has(k) ? '' : '?'}`;
  }
  return out;
}

/**
 * @param {{ mcp: { listEnabledTools: Function, callTool: Function }, confirm?: (req: object) => Promise<boolean>, maxTools?: number }} o
 */
export function createMcpToolset(o) {
  let tools = [];
  let byName = new Map();
  return {
    /** Reads the current tools; a failing server is skipped by the manager. */
    async prepare({ refresh = false } = {}) {
      try { tools = (await o.mcp.listEnabledTools({ refresh })).slice(0, o.maxTools ?? MAX_TOOLS); } catch { tools = []; }
      byName = new Map(tools.map((t) => [t.id, t]));
      return tools.length;
    },
    list() {
      return tools.map((t) => ({
        name: t.id,
        description: `${t.serverName}: ${t.title || t.name}. ${String(t.description || '').slice(0, 300)}${t.mode === 'ask' ? ' (asks the person before it runs)' : ''}`,
        params: paramsOf(t.inputSchema)
      }));
    },
    has(name) { return byName.has(name); },
    async run(call, ctx = {}) {
      const t = byName.get(call?.tool);
      if (!t) return { error: true, text: `There is no tool called ${call?.tool} here.` };
      try {
        const r = await o.mcp.callTool(t.id, call.args || {}, { confirm: o.confirm, signal: ctx.signal });
        if (r.refused) return { error: true, text: 'The person did not allow this action, so it did not run. Tell them and continue without it.' };
        if (r.blocked) return { error: true, text: r.text };
        return { error: !!r.isError, text: String(r.text || (r.structuredContent ? JSON.stringify(r.structuredContent) : 'Done.')).slice(0, MAX_TEXT) };
      } catch (err) {
        return { error: true, text: `The tool failed: ${String(err?.message || err).slice(0, 500)}` };
      }
    }
  };
}

/**
 * The MCP toolset for code that cannot call prepare() before each turn (list() is synchronous in src/assist):
 * the tool list is read at once, again when a server changes (refresh()), and in the background when it is older
 * than maxAgeMs. A tool asked for before the list caught up is looked up once more before it fails.
 * @param {{ mcp: { listEnabledTools: Function, callTool: Function }, confirm?: (req: object) => Promise<boolean>, maxTools?: number, maxAgeMs?: number, now?: () => number }} o
 */
export function createLiveMcpToolset(o) {
  const inner = createMcpToolset(o);
  const now = o.now || Date.now;
  let at = 0;
  let busy = null;
  const refresh = () => {
    if (busy) return busy;
    busy = inner.prepare().catch(() => 0).finally(() => { at = now(); busy = null; });
    return busy;
  };
  const ready = refresh();
  return {
    ready,
    refresh,
    /** A server changed: the next list() reads the tools again. */
    stale() { at = -Infinity; },
    list(plan) {
      if (!busy && now() - at > (o.maxAgeMs ?? 60_000)) refresh();
      return inner.list(plan);
    },
    has: (name) => inner.has(name),
    async run(call, ctx = {}) {
      if (!inner.has(call?.tool)) await refresh();
      return inner.run(call, ctx);
    }
  };
}

/** One toolset from several: the first that knows a tool name runs it. */
export function combineToolsets(...sets) {
  const list = sets.filter(Boolean);
  return {
    list(plan) { return list.flatMap((s) => s.list(plan)); },
    async run(call, ctx = {}) {
      for (const s of list) {
        if (s.list(ctx.plan).some((x) => x.name === call?.tool)) return s.run(call, ctx);
      }
      return { error: true, text: `There is no tool called ${call?.tool} here. Answer without it.` };
    }
  };
}
