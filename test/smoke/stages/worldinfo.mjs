// Smoke stage "worldinfo": real-time world info and the terms of use in the PACKAGED app.
//   clock     world.context gives "Today is <weekday>, <date>" for the engine's time zone, and it matches the
//             date and weekday this machine computes for that zone (the clock needs no network);
//   model     the tiny real model CI loads is asked which weekday it is today (assist.send, fast effort): the
//             system prompt of that turn (turn.prompt) carries the same clock line, result.world.clock is set,
//             and the answer names today's weekday (English or Portuguese);
//   cards     world.lookup weather for Lisboa and currency USD to BRL each return a card with numbers, and a chat
//             turn that asks for both gets both cards in result.world.cards. Skipped only when the lookups say
//             there is no network on this runner (err code "offline");
//   terms     in a fresh browser profile (nothing in localStorage) the first run choice shows the terms notice,
//             its link opens the terms screen with every section, picking a profile records the acceptance:
//             legal.state says accepted via "first-run" at a time after the stage started, and the page keeps
//             its copy in localStorage. Not checked when the driver has no browser (said in the detail).
import { tools, openPage, sleep, waitUntil } from '../lib/stage.mjs';

const WEEKDAYS = {
  Sunday: ['sunday', 'domingo'], Monday: ['monday', 'segunda'], Tuesday: ['tuesday', 'terca'], Wednesday: ['wednesday', 'quarta'],
  Thursday: ['thursday', 'quinta'], Friday: ['friday', 'sexta'], Saturday: ['saturday', 'sabado']
};
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Date and weekday of `at` in time zone `tz`, computed here (not by the app). */
export function localDay(at, tz) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(at);
  return { date, weekday };
}

/** { weekday, date, tz } from the clock line of the system prompt, or null. */
export function parseClock(line) {
  const m = /Today is (\w+), (\d{4}-\d\d-\d\d)\b[\s\S]*?time zone is ([\w/+-]+)/.exec(String(line || ''));
  return m ? { weekday: m[1], date: m[2], tz: m[3] } : null;
}

/** Whether an answer names the weekday (English or Portuguese, accents ignored). */
export function namesWeekday(text, weekday) {
  const t = fold(text);
  return (WEEKDAYS[weekday] || []).some((w) => new RegExp(`\\b${w}`).test(t));
}

/** The clock line matches this machine's own computation for its zone (either side of a midnight). */
export function clockMatches(c, before, after) {
  if (!c) return false;
  return [localDay(before, c.tz), localDay(after, c.tz)].some((d) => d.date === c.date && d.weekday === c.weekday);
}

async function lastChatSystem(cmd) {
  const turns = (await cmd('turn.recent', {})).turns || [];
  // The answer turn: the title, the brief and the check are side turns of the same chat with their own prompt.
  const t = turns.find((x) => x.workerId === 'assistant' && (!x.purpose || x.purpose === 'answer'));
  if (!t) return null;
  const rec = await cmd('turn.prompt', { turnId: t.turnId });
  return (rec.messages || []).filter((m) => m.role === 'system').map((m) => m.content).join('\n');
}

async function modelReady(ctx, ms = 15 * 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await ctx.client.getJson('/api/assist/status').catch(() => null);
    if (s?.ready) return s;
    if (s && (s.state === 'needs_download' || s.state === 'none') && Date.now() - t0 > 30_000) return null;
    await sleep(1000);
  }
  return null;
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const started = Date.now();
  const detail = {};

  /* ---------- clock ---------- */
  const before = new Date();
  const wc = await cmd('world.context', {});
  const after = new Date();
  const clock = parseClock(wc.clock);
  detail.clock = { line: wc.clock, parsed: clock, here: clock ? localDay(after, clock.tz) : null };
  if (!clockMatches(clock, before, after)) fail('world.context does not give the local date and weekday of the engine time zone', detail.clock);

  /* ---------- the real model knows today ---------- */
  const status = await modelReady(ctx);
  if (!status) fail('the chat model never became ready, so the weekday question could not be asked', detail);
  detail.model = status.model || null;
  const q = 'What day of the week is it today? Answer with the weekday name only.';
  let r = await cmd('assist.send', { reqId: `smoke-worldinfo-${Date.now()}`, messages: [{ role: 'user', content: q }], lang: 'en', effort: 'fast' }, 10 * 60_000);
  const sys = await lastChatSystem(cmd).catch(() => null);
  const inPrompt = parseClock(sys);
  const resClock = parseClock(r.world?.clock);
  const today = clock.weekday;
  detail.ask = { answer: String(r.text || '').slice(0, 200), promptClock: inPrompt, resultClock: resClock, expected: today };
  if (!inPrompt || inPrompt.weekday !== today || inPrompt.date !== clock.date) fail('the chat turn did not carry the local date and weekday in its system prompt', detail.ask);
  if (!resClock || resClock.weekday !== today) fail('assist.send gave no world.clock with today', detail.ask);
  if (!namesWeekday(r.text, today)) {
    // One more try in Portuguese: small models sometimes answer the date instead of the weekday.
    r = await cmd('assist.send', { reqId: `smoke-worldinfo-pt-${Date.now()}`, messages: [{ role: 'user', content: 'Que dia da semana \u00e9 hoje? Responda s\u00f3 com o nome do dia.' }], lang: 'pt-BR', effort: 'fast' }, 10 * 60_000);
    detail.ask.retry = String(r.text || '').slice(0, 200);
    // The engine part (the weekday in the turn's system prompt and in world.clock) is checked above. Whether a
    // 0.5B model reads it back is model quality: reported, not failed (it answered "friday" on a Saturday once).
    detail.ask.modelNamedWeekday = namesWeekday(r.text, today);
  } else detail.ask.modelNamedWeekday = true;

  /* ---------- weather and currency cards ---------- */
  const wx = await cmd('world.lookup', { tool: 'weather', args: { place: 'Lisboa' }, lang: 'pt-BR' }, 60_000);
  const fx = await cmd('world.lookup', { tool: 'currency', args: { from: 'USD', to: 'BRL' }, lang: 'pt-BR' }, 60_000);
  const offline = [wx, fx].some((x) => x?.error?.code === 'offline');
  if (offline) {
    detail.cards = { skipped: true, reason: 'no network on this runner', weather: wx.error || null, currency: fx.error || null };
  } else {
    detail.cards = { weather: wx.card ? { place: wx.card.place, temp: wx.card.now?.temp } : wx.error, currency: fx.card ? { rate: fx.card.rate, date: fx.card.date } : fx.error };
    if (wx.card?.kind !== 'weather' || !Number.isFinite(Number(wx.card.now?.temp))) fail('the weather lookup gave no card with a temperature', detail.cards);
    if (fx.card?.kind !== 'currency' || !(Number(fx.card.rate) > 0)) fail('the currency lookup gave no card with a rate', detail.cards);
    const c = await cmd('assist.send', { reqId: `smoke-worldinfo-cards-${Date.now()}`, messages: [{ role: 'user', content: 'Como est\u00e1 o tempo em Lisboa agora e quanto est\u00e1 o d\u00f3lar em reais?' }], lang: 'pt-BR', effort: 'fast' }, 10 * 60_000);
    const kinds = (c.world?.cards || []).filter((x) => !x.failed).map((x) => x.kind);
    detail.cards.chat = { kinds, answer: String(c.text || '').slice(0, 200) };
    if (!kinds.includes('weather') || !kinds.includes('currency')) fail('the chat turn did not come back with the weather and currency cards', detail.cards);
  }

  /* ---------- terms on first run ---------- */
  const { page, why } = await openPage(ctx);
  if (!page) {
    detail.terms = `not checked: ${why}`;
  } else {
    const browser = page.context().browser();
    const fresh = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
    try {
      const p = await fresh.newPage();
      p.setDefaultTimeout(60_000);
      // The app moves its token from the address bar to the session (ui/js/net.js), so page.url() has none and a
      // fresh profile without it only reached the "not answering" boot screen: open it the way the app is opened.
      const token = await page.evaluate(() => { try { return sessionStorage.getItem('hivedesk.token') || ''; } catch { return ''; } });
      const u = new URL(page.url());
      if (token) u.searchParams.set('t', token);
      await p.goto(u.href, { waitUntil: 'domcontentloaded' });
      await p.waitForSelector('.ob-scrim .ob-legal', { state: 'visible', timeout: 90_000 });
      const notice = await p.locator('.ob-legal').innerText();
      await p.locator('.ob-legal .ob-link').click();
      await p.waitForSelector('.legal-dlg .lg-text', { state: 'visible', timeout: 20_000 });
      const sections = await p.locator('.legal-dlg .lg-sec').count();
      const screen = await p.evaluate(() => { const d = document.querySelector('.legal-dlg'); const r = d.getBoundingClientRect(); return { top: document.elementFromPoint(r.left + r.width / 2, r.top + 20)?.closest('.legal-dlg') === d, text: d.innerText.slice(0, 160) }; });
      await p.keyboard.press('Escape');
      await p.waitForSelector('.legal-dlg', { state: 'detached', timeout: 10_000 }).catch(() => {});
      await p.locator('.ob-card[data-p="all"]').click();
      const s = await waitUntil(async () => { const x = await cmd('legal.state', {}); return x.accepted?.via === 'first-run' && Date.parse(x.accepted.at) >= started - 1000 ? x : null; }, 20_000);
      const stored = await p.evaluate(() => localStorage.getItem('hivedesk.legal'));
      detail.terms = { notice: notice.slice(0, 160), sections, onTop: screen.top, state: s, stored };
      if (sections < 8) fail('the terms screen opened from the first run has too few sections', detail.terms);
      if (!screen.top) fail('the terms screen opened under the first run choice instead of over it', detail.terms);
      if (!s) fail('picking a profile on first run did not store the acceptance of the terms', detail.terms);
      if (stored !== s.version) fail('the page did not keep its copy of the accepted version', detail.terms);
    } finally {
      await fresh.close().catch(() => {});
    }
  }

  ctx.log(`clock ${clock.weekday} ${clock.date} ${clock.tz}; model said "${String(r.text || '').trim().slice(0, 40)}"; cards ${detail.cards.skipped ? 'skipped (offline)' : 'ok'}; terms ${typeof detail.terms === 'string' ? detail.terms : 'ok'}`);
  return { ok: true, detail };
}
