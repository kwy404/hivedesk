// The tools the chat model may call: calculator, JS runner, document search over the knowledge base, and
// (only when allowed) web search and page reading. Each tool returns plain text for the model, and sources
// (documents with pages, web pages) that the runner numbers for [1], [2] citations.
import { evaluate, formatNumber } from './calc.js';
import { runSandboxed } from './sandbox.js';
import { webSearch, readPage } from './web.js';

/**
 * @typedef {{ title: string, url?: string, doc?: string, page?: number|null, text?: string, kind: 'doc'|'web' }} Source
 * @typedef {{ text?: string, sources?: Source[], error?: boolean }} ToolResult
 */

/**
 * Whether web tools may run for this turn. settings.web: 'on' always, 'off' never, 'auto' (default) only
 * when the effort plan asks for the web (plan.web).
 */
export function webAllowed(settings = {}, plan = {}) {
  const w = settings.web === true ? 'on' : settings.web === false ? 'off' : settings.web || 'auto';
  return w === 'on' || (w === 'auto' && plan.web === true);
}

/**
 * @param {{ settings?: () => { web?: 'on'|'off'|'auto'|boolean, searxUrl?: string }, kb?: { search: Function, size: number } | null,
 *           fetch?: typeof fetch, runJs?: typeof runSandboxed }} o
 */
export function createToolset(o = {}) {
  const settings = () => o.settings?.() || {};
  const runJs = o.runJs || runSandboxed;

  const tools = [
    {
      name: 'calculator',
      description: 'Exact arithmetic: + - * / ^ % !, sqrt, log, ln, sin, cos, round(x, digits), mean, median, comb, perm, pi, e.',
      params: { expression: 'string' },
      available: () => true,
      async run({ expression }) {
        const v = evaluate(String(expression ?? ''));
        return { text: `${String(expression).trim()} = ${formatNumber(v)}` };
      }
    },
    {
      name: 'run_js',
      description: 'Runs JavaScript in a sandbox (no files, no network) for longer math, statistics, tables or checks. Use print() or return a value. stats.mean, stats.median, stats.stdev, stats.variance, stats.correlation, stats.linreg exist.',
      params: { code: 'string' },
      available: () => true,
      async run({ code }) {
        const r = await runJs(String(code ?? ''));
        if (!r.ok) return { error: true, text: `Error: ${r.error}${r.output ? `\nOutput before the error:\n${r.output}` : ''}` };
        return { text: [r.output ? `Output:\n${r.output}` : '', r.result != null ? `Result: ${r.result}` : ''].filter(Boolean).join('\n') || 'Done (no output).' };
      }
    },
    {
      name: 'search_documents',
      description: 'Searches the person\'s own documents, notes and saved chats. Results are numbered sources with the document name and page.',
      params: { query: 'string' },
      available: () => !!o.kb && o.kb.size > 0,
      async run({ query }) {
        const hits = o.kb.search(String(query ?? ''), { limit: 5 });
        if (!hits.length) return { text: 'Nothing found in the documents for that search.' };
        return { sources: hits.map((h) => ({ kind: 'doc', title: h.doc, doc: h.doc, page: h.page, text: h.text })) };
      }
    },
    {
      name: 'web_search',
      description: 'Searches the web for current facts. Results are numbered sources with title, address and snippet.',
      params: { query: 'string' },
      web: true,
      available: () => true,
      async run({ query }, ctx) {
        const s = settings();
        const r = await webSearch(String(query ?? ''), { fetch: o.fetch, searxUrl: s.searxUrl || undefined, signal: ctx?.signal });
        if (!r.results.length) return { text: 'The search found nothing.' };
        return { sources: r.results.map((x) => ({ kind: 'web', title: x.title, url: x.url, text: x.snippet })) };
      }
    },
    {
      name: 'read_page',
      description: 'Reads the text of a web page (an address from web_search or from the person).',
      params: { url: 'string' },
      web: true,
      available: () => true,
      async run({ url }, ctx) {
        const p = await readPage(String(url ?? ''), { fetch: o.fetch, signal: ctx?.signal });
        return { sources: [{ kind: 'web', title: p.title, url: p.url, text: p.text + (p.truncated ? '\n[page cut]' : '') }] };
      }
    }
  ];
  const byName = new Map(tools.map((t) => [t.name, t]));

  return {
    /**
     * The tools usable in a turn.
     * @param {{ web?: boolean }} [plan]
     */
    list(plan = {}) {
      const web = webAllowed(settings(), plan);
      return tools.filter((t) => t.available() && (!t.web || web)).map(({ name, description, params }) => ({ name, description, params }));
    },
    /**
     * Runs one call. Never throws: failures come back as { error: true, text }.
     * @param {{ tool: string, args: object }} call
     * @param {{ plan?: object, signal?: AbortSignal }} [ctx]
     * @returns {Promise<ToolResult>}
     */
    async run(call, ctx = {}) {
      const t = byName.get(call?.tool);
      if (!t || !this.list(ctx.plan).some((x) => x.name === t.name)) return { error: true, text: `There is no tool called ${call?.tool} here. Answer without it.` };
      try {
        return await t.run(call.args || {}, ctx);
      } catch (err) {
        return { error: true, text: `Error: ${String(err?.message || err).slice(0, 400)}` };
      }
    }
  };
}
