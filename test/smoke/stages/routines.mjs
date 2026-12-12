// Smoke stage "routines": what runs by itself in the background, in a second PACKAGED engine whose market
// sources are a local fake (test/smoke/lib/fakemarket.mjs, HIVEDESK_MARKETS_FAKE), so prices are known.
//   families   one trigger of each family fires for real: time (once, a few seconds ahead), polled (a web page
//              that contains a word, a feed with a new item), events (a named event, PC usb, phone charging,
//              the AI world's travel event, a real PDF written into a watched folder) and manual (Run now)
//   chain      routine B runs after routine A finishes ("when A ends, run B"), with A's output
//   memory     a "crosses above 10" condition remembers the last value: 5, 12, 15, 8, 11 fire only at 12 and 11
//   minute     a routine every minute on the mocked PETR4 price sends a notification with the price, twice,
//              about a minute apart
//   catch-up   the engine is stopped, its clock moved as if the computer was off for hours, and started again:
//              the missed hourly routine runs once at start, marked caught up with the number of missed runs
//   words      plain words make routines: "me avisa se o dolar passar de 6 reais" (pt) and
//              "remind me to stretch every 30 minutes" (en) are saved with the right trigger and condition
// Engine behavior only: nothing here depends on a model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tools, sleep, waitUntil } from '../lib/stage.mjs';
import { sideEngine } from '../lib/side.mjs';
import { startFakeMarket } from '../lib/fakemarket.mjs';

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const log = ctx.log || (() => {});
  const detail = {};
  const bad = [];
  const fake = await startFakeMarket();
  const watched = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-watch-'));
  let side = null;
  try {
    side = await sideEngine(ctx, { name: 'routines', env: { HIVEDESK_MARKETS_FAKE: fake.base } });
    const cmd = (type, data = {}, ms = 60000) => side.client.command(type, data, { timeoutMs: ms });
    const notices = [];
    let off = side.client.on((type, d) => { if (type === 'routines.notify') notices.push({ ...d, seen: Date.now() }); });
    const noticeOf = (id, after = 0, ms = 90000) => waitUntil(() => notices.find((n) => n.routineId === id && n.seen > after), ms, 500);
    const create = async (routine) => (await cmd('routines.create', { routine })).routine;
    const lastRun = async (id) => (await cmd('routines.history', { id, n: 1 })).runs[0] || null;
    const ranSince = (id, n0) => waitUntil(async () => { const h = (await cmd('routines.history', { id, n: 60 })).runs; return h.length > n0 ? h[0] : null; }, 30000, 500);
    const notify = (text) => [{ type: 'notify', title: 'smoke', text }];
    const t0 = Date.now();

    /* ---------- every minute on a mocked price (started first: it needs two minutes) ---------- */
    const minute = await create({ name: 'PETR4 a cada minuto', area: 'investor', trigger: { type: 'value', source: { kind: 'quote', symbol: 'PETR4' }, everyMs: 60000 }, conditions: { kind: 'cmp', op: '>', value: 30 }, actions: notify('{{label}}: {{value}} {{unit}} ({{source}})') });

    /* ---------- families ---------- */
    const fam = {};
    const once = await create({ name: 'once', trigger: { type: 'once', at: Date.now() + 3000 }, actions: notify('ONCE-OK') });
    const page = await create({ name: 'page', trigger: { type: 'page', url: fake.pageUrl, mode: 'contains', text: 'Nota final' }, conditions: { kind: 'contains', text: 'Nota final' }, actions: notify('{{excerpt}}') });
    const feed = await create({ name: 'feed', trigger: { type: 'feed', url: fake.feedUrl }, actions: notify('{{text}}') });
    const events = {
      event: await create({ name: 'event', trigger: { type: 'event', name: 'smoke.ping' }, actions: notify('PING') }),
      pc: await create({ name: 'pc usb', trigger: { type: 'pc', event: 'usb' }, actions: notify('USB {{label}}') }),
      phone: await create({ name: 'phone charging', trigger: { type: 'phone', event: 'charging' }, actions: notify('CHARGING') }),
      world: await create({ name: 'travel', trigger: { type: 'world', event: 'travel' }, actions: notify('TRAVEL {{text}}') })
    };
    const file = await create({ name: 'pdf', trigger: { type: 'file', path: watched, pattern: '*.pdf', on: 'add' }, actions: notify('FILE {{label}}') });
    const manual = await create({ name: 'manual', trigger: { type: 'manual' }, actions: notify('MANUAL') });

    const n1 = await noticeOf(once.id, 0, 70000);
    fam.time = n1 ? { ok: n1.text === 'ONCE-OK', after: n1.seen - t0 } : { ok: false, error: 'the one time routine did not fire within 70 s' };
    const n2 = await noticeOf(page.id, 0, 70000);
    fam.page = n2 ? { ok: /7,5/.test(n2.text), text: n2.text.slice(0, 120) } : { ok: false, error: 'the page routine did not notify' };
    // a feed's first read only learns what is there; a new item then fires
    const seen = await waitUntil(async () => ((await cmd('routines.get', { id: feed.id })).routine.state.memory?.seen?.length ? true : null), 70000, 1000);
    fake.feed = [{ title: 'Segunda noticia SMOKE', url: 'https://news.example/2' }, ...fake.feed];
    const fr = (await cmd('routines.run', { id: feed.id })).run;
    fam.feed = { ok: !!seen && !!fr?.ok && /Segunda noticia SMOKE/.test(fr?.trigger?.text || ''), firstReadRemembered: !!seen, text: fr?.trigger?.text || null };
    for (const [k, r] of Object.entries(events)) {
      const name = { event: 'smoke.ping', pc: 'pc.usb', phone: 'phone.charging', world: 'world.travel' }[k];
      const res = await cmd('routines.event', { name, data: { label: 'pendrive', text: 'Lisboa' } });
      const n = await noticeOf(r.id, 0, 15000);
      fam[k] = { ok: res.runs === 1 && !!n, runs: res.runs, text: n?.text || null };
    }
    fs.writeFileSync(path.join(watched, 'relatorio-smoke.pdf'), '%PDF-1.4\n% smoke\n');
    const nf = await noticeOf(file.id, 0, 30000);
    fam.file = { ok: !!nf && /relatorio-smoke\.pdf/.test(nf.text), text: nf?.text || null };
    const mr = (await cmd('routines.run', { id: manual.id })).run;
    fam.manual = { ok: !!mr?.ok && mr.steps?.[0]?.type === 'notify' };
    detail.families = fam;
    for (const [k, v] of Object.entries(fam)) if (!v.ok) bad.push(`family ${k}: ${v.error || JSON.stringify(v).slice(0, 160)}`);

    /* ---------- chain ---------- */
    const a = await create({ name: 'A', trigger: { type: 'manual' }, actions: notify('saida de A') });
    const b = await create({ name: 'B', trigger: { type: 'chain', after: a.id, on: 'success' }, actions: notify('B depois de: {{output}}') });
    await cmd('routines.run', { id: a.id });
    const br = await ranSince(b.id, 0);
    detail.chain = { ran: !!br, ok: !!br?.ok, text: br?.steps?.[0]?.text || null };
    if (!br?.ok || !/saida de A/.test(br.steps?.[0]?.text || '')) bad.push(`chain: B did not run after A with its output (${JSON.stringify(detail.chain)})`);

    /* ---------- a condition with memory ---------- */
    const level = await create({ name: 'level', trigger: { type: 'event', name: 'smoke.level' }, conditions: { kind: 'crosses', dir: 'above', value: 10 }, actions: notify('acima de 10: {{value}}') });
    const fired = [];
    for (const v of [5, 12, 15, 8, 11]) {
      await cmd('routines.event', { name: 'smoke.level', data: { value: v } });
      const r = await lastRun(level.id);
      fired.push(r && !r.skipped ? v : null);
    }
    const mem = (await cmd('routines.get', { id: level.id })).routine.state.memory;
    detail.memory = { fired: fired.filter((x) => x != null), last: mem?.last };
    if (JSON.stringify(detail.memory.fired) !== JSON.stringify([12, 11]) || mem?.last !== 11) bad.push(`memory: expected to fire at 12 and 11 only, fired at ${JSON.stringify(detail.memory.fired)} (last ${mem?.last})`);

    /* ---------- plain words, pt and en ---------- */
    const pt = await cmd('routines.fromText', { text: 'me avisa se o dolar passar de 6 reais', lang: 'pt-BR' });
    const en = await cmd('routines.fromText', { text: 'remind me to stretch every 30 minutes', lang: 'en' });
    const parsed = await cmd('routines.parse', { text: 'todo dia as 10h me manda o preco do BTC', lang: 'pt-BR', model: false });
    detail.words = {
      pt: pt.routine ? { trigger: pt.routine.trigger, conditions: pt.routine.conditions, via: pt.via } : pt,
      en: en.routine ? { trigger: en.routine.trigger, action: en.routine.actions?.[0], via: en.via } : en,
      parsed: parsed.routine?.trigger || null
    };
    if (pt.routine?.trigger?.type !== 'value' || pt.routine.trigger.source?.symbol !== 'USDBRL' || pt.routine.conditions?.kind !== 'crosses' || pt.routine.conditions?.value !== 6) bad.push(`words pt: ${JSON.stringify(detail.words.pt).slice(0, 200)}`);
    if (en.routine?.trigger?.type !== 'interval' || en.routine.trigger.everyMs !== 1800e3 || en.routine.actions?.[0]?.type !== 'notify') bad.push(`words en: ${JSON.stringify(detail.words.en).slice(0, 200)}`);
    if (parsed.routine?.trigger?.at !== '10:00' || parsed.routine?.trigger?.source?.symbol !== 'BTC') bad.push(`parse: ${JSON.stringify(detail.words.parsed)}`);
    const listed = (await cmd('routines.list')).routines.map((r) => r.id);
    if (!listed.includes(pt.routine?.id) || !listed.includes(en.routine?.id)) bad.push('words: the routines made from plain words were not saved');

    /* ---------- the minute routine: two notices about a minute apart ---------- */
    const m1 = await noticeOf(minute.id, 0, 60000);
    fake.data.brapi.PETR4.price = 39.25;
    const m2 = m1 ? await noticeOf(minute.id, m1.seen, 150000) : null;
    detail.minute = { first: m1?.text || null, second: m2?.text || null, gapS: m1 && m2 ? Math.round((m2.seen - m1.seen) / 1000) : null };
    if (!m1 || !/38[.,]5/.test(m1.text) || !/brapi/.test(m1.text)) bad.push(`minute: no notice with the mocked price 38.5 from brapi (${m1?.text || 'none'})`);
    if (!m2 || !/(38[.,]5|39[.,]25)/.test(m2.text)) bad.push(`minute: no second notice (${m2?.text || 'none'})`);
    else if (detail.minute.gapS < 35 || detail.minute.gapS > 110) bad.push(`minute: the notices came ${detail.minute.gapS} s apart, not about a minute`);

    /* ---------- missed runs while the computer was off ---------- */
    const hourly = await create({ name: 'hourly', trigger: { type: 'interval', everyMs: 3600e3 }, actions: notify('perdidas: {{missed}}') });
    await sleep(800);
    off();
    await side.stop();
    const stFile = path.join(side.home, 'routines', 'state.json');
    const st = JSON.parse(fs.readFileSync(stFile, 'utf8'));
    const now = Date.now();
    st[hourly.id] = { ...(st[hourly.id] || {}), nextRun: now - 2.5 * 3600e3, lastRun: now - 3.5 * 3600e3 };
    fs.writeFileSync(stFile, JSON.stringify(st));
    fs.writeFileSync(path.join(side.home, 'routines', 'alive.json'), JSON.stringify({ at: now - 3 * 3600e3 }));
    await side.restart();
    off = side.client.on((type, d) => { if (type === 'routines.notify') notices.push({ ...d, seen: Date.now() }); });
    const caught = await waitUntil(async () => { const r = await side.client.command('routines.history', { id: hourly.id, n: 5 }).catch(() => null); return r?.runs?.find((x) => x.caughtUp) || null; }, 60000, 1000);
    detail.catchUp = caught ? { caughtUp: caught.caughtUp, missed: caught.missed, ok: caught.ok, text: caught.steps?.[0]?.text || null } : null;
    if (!caught || !caught.ok || !(caught.missed >= 2)) bad.push(`catch-up: no caught up run with the missed count after the restart (${JSON.stringify(detail.catchUp)})`);
    off();

    detail.hits = Object.fromEntries(fake.hits);
    if (bad.length) fail(`${bad.length} routine checks failed: ${bad.join(' | ')}`, detail);
    log(`families ${Object.keys(fam).join(', ')}; chain, memory, minute (${detail.minute.gapS} s apart), catch-up (${caught.missed} missed), pt and en words ok`);
    return { ok: true, detail };
  } finally {
    await side?.cleanup().catch(() => {});
    await fake.close().catch(() => {});
    try { fs.rmSync(watched, { recursive: true, force: true }); } catch { /* temp */ }
  }
}
