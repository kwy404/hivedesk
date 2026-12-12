// Web search and page reading without keys, the chat toolset, and the assisted answer loop (tools, citations,
// self-check) with fake model turns and a fake fetch.
import { describe, it, expect } from 'vitest';
import { webSearch, readPage, isPrivateHost, parseSearx, readableText } from '../../src/assist/web.js';
import { createToolset, webAllowed } from '../../src/assist/tools.js';
import { runAssisted, normalizePlan, stripToolBlocks, citedNumbers, parseVerdict } from '../../src/assist/run.js';
import { createKb } from '../../src/learn/kb.js';

const DDG = `<div class="result"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fselic&amp;rut=x">Taxa <b>Selic</b> hoje</a>
<a class="result__snippet" href="#">A Selic esta em 10,5% ao ano.</a></div>`;

function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [re, res] of routes) if (re.test(url)) return typeof res === 'function' ? res(url, init) : res;
    return new Response('not found', { status: 404 });
  };
  f.calls = calls;
  return f;
}

describe('web', () => {
  it('searches DuckDuckGo HTML without a key', async () => {
    const f = fakeFetch([[/html\.duckduckgo\.com/, () => new Response(DDG, { headers: { 'content-type': 'text/html' } })]]);
    const r = await webSearch('selic hoje', { fetch: f });
    expect(r.engine).toBe('duckduckgo');
    expect(r.results[0]).toEqual({ title: 'Taxa Selic hoje', url: 'https://example.org/selic', snippet: 'A Selic esta em 10,5% ao ano.' });
    expect(f.calls[0].url).toContain('q=selic%20hoje');
  });

  it('uses the SearXNG instance the person set', async () => {
    const f = fakeFetch([[/searx\.me\/search/, () => Response.json({ results: [{ title: 'T', url: 'https://a.b/c', content: 'snip' }, { url: 'ftp://x' }] })]]);
    const r = await webSearch('x', { fetch: f, searxUrl: 'https://searx.me' });
    expect(r).toEqual({ engine: 'searxng', results: [{ title: 'T', url: 'https://a.b/c', snippet: 'snip' }] });
    expect(parseSearx({})).toEqual([]);
    await expect(webSearch('x', { fetch: f, searxUrl: 'nope' })).rejects.toMatchObject({ code: 'bad_setting' });
    await expect(webSearch('  ', { fetch: f })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('reads the article of a page and never fetches local addresses, even through a redirect', async () => {
    const html = `<html><head><title>Noticia</title></head><body><nav>Menu Home Sobre</nav><article><p>${'Texto da materia. '.repeat(40)}</p></article><footer>Rodape</footer></body></html>`;
    const f = fakeFetch([
      [/news\.example\/a/, () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })],
      [/news\.example\/r/, () => new Response('', { status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } })]
    ]);
    const p = await readPage('https://news.example/a', { fetch: f });
    expect(p.title).toBe('Noticia');
    expect(p.text).toContain('Texto da materia.');
    expect(p.text).not.toContain('Menu');
    expect(p.text).not.toContain('Rodape');
    await expect(readPage('https://news.example/r', { fetch: f })).rejects.toMatchObject({ code: 'denied' });
    await expect(readPage('http://localhost/x', { fetch: f })).rejects.toMatchObject({ code: 'denied' });
    await expect(readPage('file:///etc/passwd', { fetch: f })).rejects.toMatchObject({ code: 'bad_request' });
    for (const h of ['10.0.0.1', '192.168.1.2', '172.20.0.1', '[::1]', 'router.local', '2130706433']) expect(isPrivateHost(h)).toBe(true);
    for (const h of ['example.org', '8.8.8.8', '172.32.0.1']) expect(isPrivateHost(h)).toBe(false);
    expect(readableText('<p>short</p>').text).toBe('short');
  });
});

describe('toolset', () => {
  it('lists web tools only when allowed and runs each tool without throwing', async () => {
    expect(webAllowed({ web: 'auto' }, { web: true })).toBe(true);
    expect(webAllowed({ web: 'off' }, { web: true })).toBe(false);
    expect(webAllowed({ web: true }, {})).toBe(true);
    const kb = createKb({ file: null });
    kb.addText({ name: 'Contrato.pdf', text: '[page 3]\nO aluguel vence todo dia 5.' });
    let web = 'off';
    const ts = createToolset({ settings: () => ({ web }), kb, runJs: async (code) => ({ ok: true, result: code.length, output: '' }) });
    expect(ts.list().map((t) => t.name)).toEqual(['calculator', 'run_js', 'search_documents']);
    web = 'on';
    expect(ts.list().map((t) => t.name)).toContain('read_page');
    expect(await ts.run({ tool: 'calculator', args: { expression: '2^10' } })).toEqual({ text: '2^10 = 1024' });
    expect((await ts.run({ tool: 'calculator', args: { expression: 'process.exit()' } })).error).toBe(true);
    expect((await ts.run({ tool: 'run_js', args: { code: 'abc' } })).text).toBe('Result: 3');
    expect((await ts.run({ tool: 'search_documents', args: { query: 'quando vence o aluguel' } })).sources[0]).toMatchObject({ kind: 'doc', doc: 'Contrato.pdf', page: 3 });
    expect((await ts.run({ tool: 'nope', args: {} })).error).toBe(true);
  });
});

/** A scripted model: each call takes the next answer (a string or a function of the messages). */
function scripted(answers) {
  const seen = [];
  const turn = async (messages, o) => {
    seen.push(messages);
    const a = answers.shift();
    const text = typeof a === 'function' ? a(messages) : String(a ?? '');
    for (const ch of text.match(/.{1,5}/gs) || []) o.onToken?.(ch);
    return { text };
  };
  turn.seen = seen;
  return turn;
}

describe('assisted answer', () => {
  it('maps a plan and cleans answers', () => {
    expect(normalizePlan({ tools: true, selfCheck: true })).toMatchObject({ tools: true, selfCheck: true, rounds: 1 });
    expect(normalizePlan({ rounds: 9, maxCalls: 0 })).toMatchObject({ rounds: 3, maxCalls: 4 });
    expect(stripToolBlocks('a\n```tool\n{"tool":"x"}\n```\nb')).toBe('a\n\nb');
    expect([...citedNumbers('x [1] y [2, 3]')]).toEqual([1, 2, 3]);
    expect(parseVerdict('nonsense')).toEqual({ ok: true, problems: [] });
    expect(parseVerdict('Here: {"ok": false, "problems": ["wrong sum"]}')).toEqual({ ok: false, problems: ['wrong sum'] });
  });

  it('calls a tool, hides the tool block from the stream, and cites the document with its page', async () => {
    const kb = createKb({ file: null });
    kb.addText({ name: 'Contrato.pdf', text: '[page 3]\nO aluguel vence todo dia 5 de cada mes.' });
    const toolset = createToolset({ settings: () => ({ web: 'off' }), kb });
    const turn = scripted([
      '```tool\n{"tool": "search_documents", "args": {"query": "vencimento aluguel"}}\n```',
      (msgs) => (msgs.at(-1).content.includes('[1] Contrato.pdf, page 3') ? 'O aluguel vence no dia 5 [1].' : 'sem fonte')
    ]);
    let streamed = '';
    const events = [];
    const r = await runAssisted({ turn, toolset, plan: { tools: true }, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'quando vence o aluguel?' }], onToken: (t) => { streamed += t; }, onEvent: (e) => events.push(e) });
    expect(r.text).toBe('O aluguel vence no dia 5 [1].');
    expect(streamed).toBe('O aluguel vence no dia 5 [1].');
    expect(r.sources).toEqual([expect.objectContaining({ n: 1, kind: 'doc', doc: 'Contrato.pdf', page: 3, cited: true })]);
    expect(r.toolCalls).toEqual([{ tool: 'search_documents', args: { query: 'vencimento aluguel' }, ok: true }]);
    expect(events.map((e) => `${e.type}:${e.phase}`)).toEqual(['tool:start', 'tool:done']);
    expect(turn.seen[0][0].content).toContain('search_documents');
  });

  it('runs the self-check and rewrites only when it names problems', async () => {
    const toolset = createToolset({ settings: () => ({}), kb: null });
    const turn = scripted([
      '17 * 23 = 381',
      '{"ok": false, "problems": ["17 * 23 is 391, not 381"]}',
      '17 * 23 = 391',
      '{"ok": true}'
    ]);
    let resets = 0;
    const r = await runAssisted({ turn, toolset, plan: { tools: false, selfCheck: true, rounds: 2 }, messages: [{ role: 'user', content: 'quanto e 17*23?' }], onReset: () => resets++ });
    expect(r.text).toBe('17 * 23 = 391');
    expect(r.check).toEqual({ rounds: 2, revised: true, problems: ['17 * 23 is 391, not 381'] });
    expect(resets).toBe(1);
    const ok = scripted(['Paris.', '{"ok": true}']);
    const r2 = await runAssisted({ turn: ok, plan: { selfCheck: true, rounds: 1 }, messages: [{ role: 'user', content: 'capital da Franca?' }] });
    expect(r2).toMatchObject({ text: 'Paris.', check: { rounds: 1, revised: false } });
  });

  it('stops calling tools at the limit and asks for a plain answer when the model only writes tool blocks', async () => {
    const toolset = createToolset({ settings: () => ({}), kb: null });
    const call = '```tool\n{"tool": "calculator", "args": {"expression": "1+1"}}\n```';
    const turn = scripted([call, call, call, 'Resposta: 2.']);
    const r = await runAssisted({ turn, toolset, plan: { tools: true, maxCalls: 2 }, messages: [{ role: 'user', content: '1+1?' }] });
    expect(r.toolCalls.length).toBe(2);
    expect(r.text).toBe('Resposta: 2.');
  });

  it('lets a test-time compute strategy write the answer instead of the tool loop', async () => {
    const toolset = createToolset({ settings: () => ({}), kb: null });
    const turn = scripted(['should not be used']);
    const events = [];
    let shown = '';
    let seen = null;
    const ttc = { name: 'self_consistency', run: async (msgs, o) => { seen = msgs; o.onToken?.('42'); return { text: '42' }; } };
    const r = await runAssisted({ turn, toolset, ttc, plan: { tools: true }, messages: [{ role: 'user', content: '6*7?' }], onToken: (t) => { shown += t; }, onEvent: (e) => events.push(e) });
    expect(r.text).toBe('42');
    expect(shown).toBe('42');
    expect(r.toolCalls).toEqual([]);
    expect(seen.some((m) => /tool/i.test(m.content))).toBe(false);
    expect(events[0]).toMatchObject({ type: 'ttc', strategy: 'self_consistency' });
  });
});
