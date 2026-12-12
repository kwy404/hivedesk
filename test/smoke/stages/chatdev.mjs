// Smoke stage "chatdev": everyday chat and a Dev mode task at the same time in the PACKAGED app, with one model
// (STABILIZATION item h). A crew job runs while chat messages are sent; then:
//   1. every chat message gets a full answer with no error while the job runs (at least one is asked while the
//      crew is busy, otherwise the stage proves nothing and fails);
//   2. the crew job also ends done;
//   3. fair turns: from the scheduler's own events (worker.status queued, turn.started), while a chat turn waits
//      for the model no other worker gets a second turn (round robin: the chat waits at most one turn per other
//      worker, never behind a crew that keeps the model);
//   4. in the app page (when the browser runs), a chat message typed in the real box is answered while the job
//      runs, and switching to Dev mode and back keeps the chat as it was (same answer on screen).
import { tools, collect, openPage, sleep } from '../lib/stage.mjs';
import { startJob } from '../lib/crew.mjs';

const REQUEST = 'Crie um arquivo index.html simples com o título "Olá, mundo" e um parágrafo curto, e um arquivo style.css com uma cor de fundo clara.';
const QUESTIONS = [
  'Em uma frase: qual é a capital do Brasil?',
  'Diga uma dica curta para estudar melhor.',
  'Quanto é 7 vezes 8? Responda só o número.'
];
const CHAT = 'assistant';

/** The waits of the chat (queued -> started) and what other workers started inside each wait. */
export function fairness(events) {
  const waits = [];
  let open = null;
  for (const e of events) {
    if (e.type === 'worker.status' && e.d.workerId === CHAT && e.d.status === 'queued' && !open) open = { from: e.at, others: {} };
    else if (e.type === 'turn.started') {
      if (e.d.workerId === CHAT) { if (open) { waits.push({ ms: e.at - open.from, others: open.others }); open = null; } }
      else if (open) open.others[e.d.workerId] = (open.others[e.d.workerId] || 0) + 1;
    }
  }
  const starved = waits.filter((w) => Object.values(w.others).some((n) => n > 1));
  return { waits, starved };
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  const ws = await ctx.client.connect();
  if (ws !== 'open') fail(`the live socket is ${ws}: the scheduler events cannot be read`);
  const events = collect(ctx.client, (type, d, kind) => (kind === 'event' && (type === 'turn.started' || type === 'worker.status' || type === 'queue.updated') ? { type, d, at: Date.now() } : null));
  const { page, why } = await openPage(ctx);
  let job = null;
  try {
    job = await startJob(ctx, REQUEST, { minutes: 35 });
    // the crew is on the model before the chat asks
    const t0 = Date.now();
    while (Date.now() - t0 < 10 * 60 * 1000 && !events.list.some((e) => e.type === 'turn.started' && e.d.workerId !== CHAT)) await sleep(500);
    if (!events.list.some((e) => e.type === 'turn.started' && e.d.workerId !== CHAT)) fail('the crew job never took the model');
    const jobEnded = async () => { const s = await ctx.client.getJson('/api/state'); return ['done', 'failed', 'cancelled'].includes(s.jobs?.find((j) => j.id === job.jobId)?.status); };

    /* chat answers through the engine command the chat uses */
    detail.chat = [];
    for (const q of QUESTIONS) {
      const during = !(await jobEnded());
      const t = Date.now();
      let r;
      try {
        r = await cmd('assist.send', { reqId: `smoke-chatdev-${Date.now()}`, messages: [{ role: 'user', content: q }], lang: 'pt-BR' }, 15 * 60 * 1000);
      } catch (err) {
        fail(`a chat message failed while the crew worked: ${err.code || ''} ${err.message}`, { question: q, chat: detail.chat });
      }
      const text = String(r.text || '').trim();
      detail.chat.push({ q, during, ms: Date.now() - t, answer: text.slice(0, 160), stopped: !!r.stopped });
      if (!text || r.stopped) fail('a chat message got no full answer while the crew worked', detail.chat);
    }
    if (!detail.chat.some((c) => c.during)) fail('the crew job ended before the chat asked: nothing ran at the same time', detail.chat);

    /* the real chat box, and a mode switch */
    if (page) {
      const during = !(await jobEnded());
      await page.evaluate(() => { window.hivedeskChat?.setMode?.('chat'); window.hivedeskChat?.chat?.newChat?.(); });
      await page.waitForTimeout(300);
      const before = await page.locator('article.cx-msg.cx-a').count();
      const box = page.locator('textarea.cx-input');
      await box.click();
      await box.fill('Responda em uma frase: para que serve a água para as plantas?');
      await page.keyboard.press('Enter');
      const answered = await page.waitForFunction((n) => {
        const arts = document.querySelectorAll('article.cx-msg.cx-a');
        const a = arts[arts.length - 1];
        return arts.length > n && !a.querySelector('.cx-typing') && !document.querySelector('.cx-send.busy');
      }, before, { timeout: 15 * 60 * 1000, polling: 250 }).then(() => true).catch(() => false);
      const ui = await page.evaluate(() => {
        const a = [...document.querySelectorAll('article.cx-msg.cx-a')].pop();
        return { text: a?.querySelector('.cx-body')?.innerText || '', error: a?.classList.contains('cx-err') ? (a.innerText || 'error').slice(0, 200) : null };
      });
      detail.ui = { during, answered, ...ui, text: String(ui.text || '').slice(0, 160) };
      if (!answered || ui.error || !String(ui.text || '').trim()) fail(`the chat box got no answer while the crew worked: ${ui.error || (answered ? 'empty' : 'nothing within 15 minutes')}`, detail.ui);
      // the mode switch of the top bar, clicked like a person would (the shell's setMode when it is hidden)
      const last = () => page.evaluate(() => ({ count: document.querySelectorAll('article.cx-msg.cx-a').length, text: [...document.querySelectorAll('article.cx-msg.cx-a')].pop()?.querySelector('.cx-body')?.innerText || '' }));
      const switchTo = async (m) => {
        const btn = page.locator(`button[role=tab][data-mode="${m}"]`).first();
        if (await btn.isVisible().catch(() => false)) await btn.click();
        else await page.evaluate((x) => window.hivedeskChat?.setMode?.(x), m);
        await page.waitForTimeout(1200);
      };
      const switched = { before: await last() };
      await switchTo('dev');
      switched.inDev = await page.evaluate(() => window.hivedeskChat?.mode?.() || document.documentElement.dataset.appMode || null);
      await switchTo('chat');
      switched.after = await last();
      if (switched.inDev !== 'dev') switched.error = `the mode switch did not reach Dev mode (${switched.inDev})`;
      detail.ui.modeSwitch = switched;
      if (switched.error) fail(switched.error);
      if (switched.after.count !== switched.before.count || switched.after.text !== switched.before.text) fail('switching to Dev mode and back changed the chat on screen', switched);
    } else detail.ui = `not checked: ${why}`;

    /* the crew job */
    const end = await job.done;
    detail.job = { status: end.status, seconds: end.seconds, summary: String(end.summary || end.error || '').slice(0, 200) };
    if (end.status !== 'done') fail(`the crew job ended ${end.status} while the chat was used: ${end.error || end.summary || ''}`, detail.job);

    /* fair turns */
    const f = fairness(events.list);
    detail.fair = { chatWaits: f.waits.length, longestWaitMs: Math.max(0, ...f.waits.map((w) => w.ms)), waits: f.waits.slice(0, 8) };
    if (!f.waits.length) fail('no chat turn was seen waiting for and taking the model', detail.fair);
    if (f.starved.length) fail(`the chat waited while another worker took the model twice: ${JSON.stringify(f.starved[0].others)}`, detail.fair);
    ctx.log(`crew job ${end.status} in ${end.seconds} s; ${detail.chat.length} chat answers (${detail.chat.filter((c) => c.during).length} during the job), longest chat wait ${(detail.fair.longestWaitMs / 1000).toFixed(1)} s, ${f.waits.length} waits, none starved; UI ${typeof detail.ui === 'string' ? detail.ui : 'answered and kept across a mode switch'}`);
    return { ok: true, detail };
  } finally {
    events.off();
    await job?.stop();
  }
}
