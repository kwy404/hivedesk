// Smoke stage "tools": the tools the chat model calls instead of guessing (src/assist) in the PACKAGED app.
//   1. learn.tools lists calculator, run_js and the web tools.
//   2. Calculator: an exact result through learn.tool.run (the same toolset the model's tool calls use).
//   3. JS runner: statistics in the sandbox; an endless loop ends with "timeout" in a few seconds; a huge print
//      comes back cut at the cap with a mark; no fetch, require or process inside the sandbox.
//   4. Web search without the internet: a tiny SearXNG lookalike on 127.0.0.1 started here, set as the search
//      address (learn.settings searxUrl, web on); web_search returns its results as numbered sources and the
//      server saw the query with format=json. The page reader refuses a page on this computer.
//   5. Self-check (needs the chat model): a "Maximum" effort turn (test-time compute off so the plain self-check
//      runs) plans selfCheck, sends check frames (assist.event type check) and returns check.rounds >= 1 with
//      the checker's own model turn (purpose check) in turn.recent.
// The learn settings are put back at the end. Without a model, part 5 is reported as not checked.
import http from 'node:http';
import { tools, collect } from '../lib/stage.mjs';

function searx() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.push({ path: u.pathname, q: u.searchParams.get('q'), format: u.searchParams.get('format') });
    if (u.pathname !== '/search') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ query: u.searchParams.get('q'), results: [
      { title: 'HiveDesk smoke result one', url: 'https://example.org/one', content: 'The first mocked result about bees and desks.' },
      { title: 'HiveDesk smoke result two', url: 'https://example.org/two', content: 'The second mocked result.' },
      { title: 'not a web address', url: 'file:///etc/passwd', content: 'must be dropped' }
    ] }));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}/` })));
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  const run = (tool, args) => cmd('learn.tool.run', { tool, args }, 60000);

  /* ---------- 1. the list ---------- */
  const names = ((await cmd('learn.tools', { web: true })).tools || []).map((t) => t.name);
  detail.tools = names;
  for (const n of ['calculator', 'run_js', 'web_search', 'read_page']) if (!names.includes(n)) fail(`learn.tools has no ${n}`, names);

  /* ---------- 2. calculator ---------- */
  const calc = await run('calculator', { expression: '(17*23) + 2^8 - sqrt(144)' });
  detail.calculator = calc.text;
  if (calc.error || !/= 635$/.test(calc.text || '')) fail(`the calculator said "${calc.text}", expected 635`, calc);

  /* ---------- 3. JS runner ---------- */
  const js = await run('run_js', { code: 'const x = [2, 4, 4, 4, 5, 5, 7, 9]; print(stats.mean(x)); return stats.stdev(x, false)' });
  detail.js = js.text;
  if (js.error || !/Output:\n5\b/.test(js.text) || !/Result: 2\b/.test(js.text)) fail(`the JS runner said "${js.text}", expected mean 5 and population stdev 2`, js);
  const t0 = Date.now();
  const loop = await run('run_js', { code: 'while (true) {}' });
  const loopMs = Date.now() - t0;
  detail.loop = { text: loop.text, ms: loopMs };
  if (!loop.error || !/timeout/i.test(loop.text)) fail(`an endless loop did not end with a timeout: ${loop.text}`, detail.loop);
  if (loopMs > 15000) fail(`the endless loop took ${loopMs} ms to stop (cap 3 s plus a kill timer)`, detail.loop);
  const big = await run('run_js', { code: "print('x'.repeat(500000)); return 'done'" });
  detail.bigPrint = { chars: (big.text || '').length, cut: /\[output cut\]/.test(big.text || ''), error: !!big.error };
  if (big.error || !detail.bigPrint.cut || detail.bigPrint.chars > 21000) fail('a huge print was not cut at the output cap', detail.bigPrint);
  const jail = await run('run_js', { code: 'return [typeof fetch, typeof require, typeof process].join(",")' });
  detail.jail = jail.text;
  if (!/Result: undefined,undefined,undefined/.test(jail.text || '')) fail(`the sandbox reaches the host: ${jail.text}`, jail);

  /* ---------- 4. web search on a local SearXNG lookalike ---------- */
  const old = (await cmd('learn.state', {})).settings || {};
  const mock = await searx();
  try {
    await cmd('learn.settings', { web: 'on', searxUrl: mock.url });
    const ws = await run('web_search', { query: 'hivedesk smoke abelhas' });
    const src = ws.sources || [];
    detail.web = { sources: src.map((s) => s.title), hits: mock.hits };
    if (ws.error) fail(`web_search failed: ${ws.text}`, detail.web);
    if (src.length !== 2 || src[0].title !== 'HiveDesk smoke result one' || src[0].url !== 'https://example.org/one') fail('web_search did not return the two results of the local search server', detail.web);
    if (!mock.hits.some((h) => h.path === '/search' && h.q === 'hivedesk smoke abelhas' && h.format === 'json')) fail('the local search server did not get the query as SearXNG JSON', detail.web);
    const local = await run('read_page', { url: `${mock.url}search?q=x` });
    detail.readLocal = local.text;
    if (!local.error) fail('the page reader read a page on this computer', local);
  } finally {
    await cmd('learn.settings', { web: old.web || 'auto', searxUrl: old.searxUrl || '' }).catch(() => {});
    mock.server.close();
  }

  /* ---------- 5. self-check on the high effort ---------- */
  const status = await ctx.client.getJson('/api/assist/status').catch(() => ({}));
  if (status.ready) {
    const reqId = `smoke-tools-check-${Date.now()}`;
    const frames = collect(ctx.client, (type, d) => (d?.reqId === reqId && (type === 'assist.plan' || (type === 'assist.event' && d.type === 'check')) ? { ...d, frame: type } : null));
    const t1 = Date.now();
    let r;
    try {
      r = await cmd('assist.send', { reqId, effort: 'max', ttc: false, maxTokens: 200, messages: [{ role: 'user', content: 'Qual é a capital da Austrália? Responda em uma frase.' }], lang: 'pt-BR' }, 20 * 60 * 1000);
    } finally { frames.off(); }
    const plan = frames.list.find((f) => f.frame === 'assist.plan');
    const checks = frames.list.filter((f) => f.frame === 'assist.event');
    const turns = ((await cmd('turn.recent', {})).turns || []).filter((x) => x.purpose === 'check' && Date.parse(x.ts) >= t1 - 1000);
    detail.selfCheck = { ms: Date.now() - t1, plan: plan ? { effort: plan.effort, selfCheck: plan.selfCheck, verify: plan.verify } : null, check: r.check, frames: checks.map((f) => `${f.phase}${f.round}`), checkTurns: turns.length, answer: String(r.text || '').slice(0, 160), ws: ctx.client.wsState };
    if (!r.plan?.selfCheck) fail('the Maximum effort plan has no self-check', detail.selfCheck);
    if (!(r.check?.rounds >= 1)) fail('no self-check round ran on the Maximum effort', detail.selfCheck);
    if (!turns.length) fail('no checker model turn (purpose check) was recorded', detail.selfCheck);
    if (ctx.client.wsState === 'open' && !checks.some((f) => f.phase === 'start')) fail('no check frame reached the app', detail.selfCheck);
    ctx.log(`self-check: ${r.check.rounds} round(s), revised ${r.check.revised}, ${turns.length} checker turn(s)`);
  } else detail.selfCheck = `not checked: the chat model is not ready (${status.state || 'unknown'})`;

  ctx.log(`calculator 635, JS stdev 2, loop stopped in ${loopMs} ms, print cut, web search from the local server`);
  return { ok: true, detail };
}
