// Smoke stage "devchat": Dev mode opens chat first, in the packaged app in Chrome (ui/devchat). It checks:
//   1. Dev mode opens on the chat start: the question "What do you want to create?", the box to type and the
//      Open folder button; the old desk (windows, dock) waits behind it;
//   2. a request starts a build: job.create is sent with the words typed, the screen splits into the chat (with the
//      request) and the result pane, whose Preview tab holds the live canvas (canvas.step frames of the job);
//      the job runs to its end (never stopped early), and the preview in the canvas shows a styled page: the
//      page's computed styles differ from the browser defaults and a stylesheet with rules is applied. With the
//      tiny CI model a task the model cannot finish gets the starter page with the request's words (and the chat
//      says so), so a styled page comes either way;
//   3. the Advanced menu holds the old tools (team timeline, terminal, git, diffs, checkpoints, automatic commit
//      and push, pull requests, the City, lend), closed until clicked; one of them opens the desk and "Back to
//      chat" returns;
//   4. the pane adapts: at 1280 px chat and result side by side, at 768 px stacked with a Chat | Result switch;
//      an API folder gets Addresses, Logs and Files instead of Preview, Code and Files.
// The page is put back in Chat mode at the end for the stages after this one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tools, openPage, collect, waitUntil } from '../lib/stage.mjs';

// The whole build with the tiny CI model (planner, a few workers, QA, starter page fallback) stays well under this.
const JOB_MINUTES = 15;

export default async function stage(ctx) {
  const { client, log } = ctx;
  const { fail, cmd } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const { page, why } = await openPage(ctx);
  if (!page) return { skipped: true, detail: { reason: why } };
  await client.connect();
  const frames = collect(client, (type, data) => (type === 'canvas.step' ? { type, kind: data?.step?.kind, jobId: data?.step?.jobId } : null));
  const api = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-devchat-')));
  fs.writeFileSync(path.join(api, 'package.json'), JSON.stringify({ name: 'menu-api', dependencies: { express: '^4.0.0' } }));
  fs.writeFileSync(path.join(api, 'server.js'), "const app = require('express')();\napp.get('/api/menu', (q, s) => s.json([]));\napp.post('/api/order', (q, s) => s.json({}));\napp.listen(3000);\n");
  const before = page.viewportSize();
  const boot = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__hiveBooted === true, null, { timeout: 90000 });
    await page.waitForFunction(async () => (await import('/js/net.js')).isOpen(), null, { timeout: 30000, polling: 250 });
  };
  let jobId = null;
  try {
    // 1. the chat start
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => localStorage.setItem('hivedesk.mode', 'dev'));
    await boot();
    await page.waitForSelector('.dc-layer .dc-start .dc-ask-in', { state: 'visible', timeout: 30000 });
    const start = await page.evaluate(() => ({
      h1: document.querySelector('.dc-h1')?.textContent,
      open: !!document.querySelector('.dc-start .dc-open'),
      desk: getComputedStyle(document.querySelector('.desk')).display,
      advOpen: !!document.querySelector('.cmenu')
    }));
    detail.start = start;
    if (!start.h1 || !start.open) fail('Dev mode did not open on the chat start', start);
    if (start.desk !== 'none') fail('the old desk shows over the chat start', start);
    if (start.advOpen) fail('the Advanced menu is open by default');

    // 2. a request starts a build in a split with the canvas
    await page.fill('.dc-ask-in', 'a one page site for a bakery called Bella, with the menu and the address');
    await page.click('.dc-go');
    await page.waitForSelector('.dc-split:not([hidden]) .dc-pane .dc-tab', { timeout: 30000 });
    const st = await page.waitForFunction(() => { const s = window.hivedeskDevChat?.state(); return s?.job ? s : null; }, null, { timeout: 60000 }).then((h) => h.jsonValue());
    jobId = st.job;
    const split = await page.evaluate(() => ({
      user: document.querySelector('.dc-msg.dc-user .dc-text')?.textContent || '',
      tabs: [...document.querySelectorAll('.dc-tab')].map((b) => b.dataset.tab),
      selected: document.querySelector('.dc-tab[aria-selected=true]')?.dataset.tab,
      canvas: !!document.querySelector('.dc-view-preview.cv-body, .dc-view-preview .cv-job'),
      chatVisible: getComputedStyle(document.querySelector('.dc-chat')).display !== 'none',
      paneVisible: getComputedStyle(document.querySelector('.dc-pane')).display !== 'none'
    }));
    detail.split = { ...split, kind: st.kind, layout: st.layout, jobId };
    if (!split.user.includes('bakery')) fail('the request is not in the chat', split);
    if (st.kind !== 'web' || split.tabs.join(',') !== 'preview,code,files' || split.selected !== 'preview') fail('a site request did not get Preview, Code and Files with Preview first', detail.split);
    if (!split.canvas) fail('the Preview tab does not hold the live canvas', split);
    if (st.layout !== 'side' || !split.chatVisible || !split.paneVisible) fail('at 1280 px the chat and the result are not side by side', detail.split);
    const jobFrame = await waitUntil(() => frames.list.find((f) => f.jobId === jobId), 30000);
    detail.split.firstStep = jobFrame?.kind || null;
    if (!jobFrame) fail('no canvas.step frame came for the job started from the chat');
    const t0 = Date.now();
    const ended = await waitUntil(async () => {
      const st0 = await client.getJson('/api/state').catch(() => null);
      const j = st0?.jobs?.find((x) => x.id === jobId);
      for (const a of st0?.approvals || []) if (a?.id) await cmd('approval.resolve', { approvalId: a.id, approved: true, note: 'smoke' }).catch(() => {});
      if (j?.status === 'awaiting_brief') await cmd('brief.approve', { jobId, use: 'refined' }).catch(() => {});
      return j && ['done', 'failed', 'cancelled'].includes(j.status) ? j : null;
    }, JOB_MINUTES * 60000, 3000);
    detail.job = { status: ended?.status || 'running', seconds: Math.round((Date.now() - t0) / 1000), summary: String(ended?.summary || ended?.error || '').slice(0, 300) };
    if (!ended) fail(`the build did not end in ${JOB_MINUTES} minutes`, detail.job);
    if (ended.status !== 'done') fail(`the build ended ${ended.status}: ${detail.job.summary}`, detail.job);
    const { origin } = await cmd('canvas.info', {});
    const look = await waitUntil(async () => {
      const f = page.frames().find((x) => origin && x.url().startsWith(origin) && /\.html?($|\?)|\/$/.test(new URL(x.url()).pathname));
      if (!f) return null;
      return f.evaluate(() => {
        if (!document.body || !document.body.children.length) return null;
        const b = getComputedStyle(document.body);
        const h = document.querySelector('h1, h2');
        const rules = [...document.styleSheets].reduce((n, sh) => { try { return n + sh.cssRules.length; } catch { return n; } }, 0);
        return { url: location.pathname, rules, font: b.fontFamily, margin: b.margin, bg: b.backgroundColor, heading: h ? { text: h.textContent.trim().slice(0, 60), font: getComputedStyle(h).fontFamily, color: getComputedStyle(h).color } : null };
      }).catch(() => null);
    }, 90000, 1000);
    detail.preview = look;
    if (!look) fail('the preview in the canvas did not show the page the build wrote', detail.job);
    const defaults = look.margin === '8px' && /Times New Roman|^serif$/i.test(look.font) && /rgba\(0, 0, 0, 0\)/.test(look.bg);
    if (!look.rules || defaults) fail('the preview shows the page without its styles (browser defaults)', look);
    await waitUntil(async () => !(await page.evaluate(() => window.hivedeskDevChat.state().working)), 30000);

    // 3. the Advanced menu
    await page.click('.dc-adv');
    await page.waitForSelector('.cmenu [role=menuitem]', { timeout: 10000 });
    const items = await page.$$eval('.cmenu [role=menuitem]', (els) => els.map((e) => e.textContent.trim()));
    const words = await page.evaluate(async () => { const { t } = await import('/js/i18n.js'); return ['crew', 'terminal', 'git', 'diffs', 'checkpoints', 'autogit', 'prs', 'city', 'lend'].map((k) => t(`devchat.adv.${k}`)); });
    detail.advanced = items;
    for (const w of words) if (!items.includes(w)) fail(`the Advanced menu has no "${w}"`, items);
    await page.click(`.cmenu [role=menuitem]:has-text("${words[1]}")`);
    await page.waitForFunction(() => document.querySelector('.app').hasAttribute('data-dev-desk') && !!document.querySelector('.win[data-type="runlog"]'), null, { timeout: 15000 });
    await page.click('.dc-back');
    await page.waitForFunction(() => !document.querySelector('.app').hasAttribute('data-dev-desk'), null, { timeout: 10000 });

    // 4. the layout at 768 px, and a folder of another kind
    await page.setViewportSize({ width: 768, height: 900 });
    const narrow = await page.waitForFunction(() => { const s = window.hivedeskDevChat.state(); return s.layout === 'stack' ? s : null; }, null, { timeout: 10000 }).then((h) => h.jsonValue());
    const sw = await page.evaluate(() => ({ switch: getComputedStyle(document.querySelector('.dc-switch')).display, pane: getComputedStyle(document.querySelector('.dc-pane')).display, wide: document.documentElement.scrollWidth > window.innerWidth + 1 }));
    await page.click('.dc-switch [data-side=result]');
    const shown = await page.evaluate(() => ({ chat: getComputedStyle(document.querySelector('.dc-chat')).display, pane: getComputedStyle(document.querySelector('.dc-pane')).display }));
    detail.narrow = { layout: narrow.layout, ...sw, afterSwitch: shown };
    if (sw.switch === 'none' || sw.pane !== 'none' || shown.pane === 'none' || shown.chat !== 'none') fail('at 768 px the chat and the result are not stacked with a switch', detail.narrow);
    if (sw.wide) fail('the page scrolls sideways at 768 px');
    await page.evaluate((root) => window.hivedeskDevChat.openFolder(root), api);
    const apiState = await page.waitForFunction(() => { const s = window.hivedeskDevChat.state(); return s.kind === 'api' ? s : null; }, null, { timeout: 30000 }).then((h) => h.jsonValue());
    const apiTabs = await page.$$eval('.dc-tab', (els) => els.map((e) => e.dataset.tab));
    detail.api = { kind: apiState.kind, tabs: apiTabs };
    if (apiTabs.join(',') !== 'endpoints,logs,files') fail('an API folder did not get Addresses, Logs and Files', detail.api);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(() => window.hivedeskDevChat.state().layout === 'side', null, { timeout: 10000 });

    log(`devchat: start ok, job ${jobId} in a split (${detail.split.firstStep}), done in ${detail.job.seconds} s, styled preview (${detail.preview.rules} css rules, ${detail.preview.font}), ${items.length} advanced items, 768 px stacked, api pane ${apiTabs.join('/')}`);
    return { ok: true, detail };
  } finally {
    frames.off();
    if (jobId) await cmd('job.cancel', { jobId }).catch(() => {});
    try {
      await page.evaluate(() => localStorage.setItem('hivedesk.mode', 'chat'));
      if (before) await page.setViewportSize(before);
      await boot();
    } catch { /* the next stage opens its own page when this one broke */ }
    fs.rmSync(api, { recursive: true, force: true });
  }
}
