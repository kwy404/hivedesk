// Smoke stage "agentbrowser": the assistant's own browser in the packaged app, driving the Chrome or Edge that is
// installed on the runner through the DevTools protocol. A small shop is served on 127.0.0.1 by this driver
// (test/browser/fake-site.js) with its own script, an ad script, an ad frame and a tracking pixel. The stage checks:
//   1. the ad script and the ad frame never reach the server, the page's own script does, and the blocked count
//      of the page rises (browser.blocked frames and browser.adblock);
//   2. the live view sends at least one real JPEG frame of the page;
//   3. one step on the contact form goes through the confirmation rule: sending asks first, a no sends nothing,
//      a yes sends it (the server receives the POST);
//   4. when a model is loaded, one agent run (at most three steps) on the form ends with browser.done and sends
//      nothing, because every question it asks is answered no;
//   5. privacy, all on local pages: the fingerprint a page reads is the fixed reduced one (4 CPUs, 8 GB, a 1920
//      screen, a generic GPU, no "Headless" in the user agent) and the same on every load and tab; the element
//      hiding rule hides the page's ad box and nothing else; http://shop.localhost is tried over HTTPS first (the
//      plain server sees the TLS hello) and falls back to http once; a cookie that localhost set as a first party
//      is not sent to it from a frame on another site, while first-party cookies still work. Brave is used when
//      the runner has it (the report says which browser ran).
// Named agentbrowser because "browser" is the driver's own Chrome stage in real.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { startFakeSite } from '../../browser/fake-site.js';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const detail = { os: `${process.platform}-${process.arch}` };
  const dir = path.join(out, 'agentbrowser');
  fs.mkdirSync(dir, { recursive: true });

  const st = await cmd('browser.status', {});
  detail.browser = st.available;
  if (!st.available?.found) fail('the app found no Chrome, Edge or Chromium on this runner (set HIVEDESK_BROWSER)', st.available);

  const ws = await client.connect();
  if (ws !== 'open') fail(`the live frames socket did not open (${ws}); the live view cannot be checked`);
  const frames = [];
  const off = client.on((type, data) => { if (String(type).startsWith('browser.')) frames.push({ type, data, at: Date.now() }); });
  const site = await startFakeSite();
  detail.site = site.origin;
  const waitFrame = (label, test, ms = 60000) => client.waitFor({ label, ms, test: (type, data) => (test(type, data) ? data : null) });

  try {
    // 1. blocking
    const ab = await cmd('browser.adblock', { enabled: true });
    detail.adblock = { rules: ab.rules, builtin: ab.builtin, lists: (ab.lists || []).map((l) => `${l.id}:${l.installed ? 'on' : 'off'}`) };
    if (!(ab.rules > 50)) fail('the blocker has almost no rules', ab);
    const t0 = Date.now();
    await cmd('browser.view', {}, 180000);
    detail.launchMs = Date.now() - t0;
    const before = (await cmd('browser.adblock', {})).session || 0;
    const opened = await cmd('browser.open', { url: `${site.origin}/` }, 120000);
    detail.opened = opened;
    if (!/Fake Shop/.test(opened.title || '')) fail('the shop page did not open in the assistant\'s browser', opened);
    // the page's own script and the logo arrive; give late requests a moment
    const until = Date.now() + 20000;
    while (Date.now() < until && !(site.count('/js/app.js') >= 1 && site.count('/img/logo.png') >= 1)) await new Promise((r) => setTimeout(r, 250));
    await new Promise((r) => setTimeout(r, 1500));
    const after = await cmd('browser.adblock', {});
    detail.blocked = { before, after: after.session, page: after.page, frames: frames.filter((f) => f.type === 'browser.blocked').map((f) => f.data).slice(-5) };
    detail.hits = Object.fromEntries(site.hits);
    if (site.count('/js/app.js') < 1) fail('the page\'s own script never reached the server: the blocker or the browser broke the page', detail.hits);
    if (site.count('/pagead') > 0) fail('the ad script reached the server: it was not blocked', detail.hits);
    if (site.count('/ads/') > 0) fail('the ad frame reached the server: it was not blocked', detail.hits);
    if (!(after.session - before >= 2)) fail(`the blocked count did not rise by at least 2 (before ${before}, after ${after.session})`, detail.blocked);
    if (!(after.page >= 2)) fail(`the page's blocked count is ${after.page}, expected at least 2`, detail.blocked);
    if (!frames.some((f) => f.type === 'browser.blocked' && f.data.total > before)) fail('no browser.blocked live frame arrived for the panel', detail.blocked);

    // 2. a live view frame of the page
    const frame = frames.find((f) => f.type === 'browser.frame' && f.data?.data) ? frames.filter((f) => f.type === 'browser.frame').at(-1).data
      : await waitFrame('live view frame', (type, d) => type === 'browser.frame' && d?.data, 60000);
    const jpg = Buffer.from(frame.data, 'base64');
    if (jpg.length < 500 || jpg[0] !== 0xff || jpg[1] !== 0xd8) fail(`the live view frame is not a JPEG picture (${jpg.length} bytes)`);
    fs.writeFileSync(path.join(dir, 'frame.jpg'), jpg);
    detail.frame = { bytes: jpg.length, w: frame.w, h: frame.h, count: frames.filter((f) => f.type === 'browser.frame').length };

    // 5. privacy (before the form, on the same browser)
    detail.privacy = await privacy(cmd, site, fail);

    // 3. one step on a form, through the confirmation rule
    await cmd('browser.open', { url: `${site.origin}/contact` }, 120000);
    const typed = await cmd('browser.act', { action: { action: 'type', text: 'Ana' }, label: 'Your name' }, 120000);
    if (!typed.ok || typed.refused) fail('typing a name in the form did not work', typed);
    const step = async (yes) => {
      const asked = waitFrame('confirmation question', (type) => type === 'browser.confirm', 60000);
      const act = cmd('browser.act', { action: { action: 'click', say: 'Sending the message' }, label: 'Send' }, 180000);
      const q = await asked;
      await cmd('browser.confirm', { confirmId: q.confirmId, yes });
      return { question: { kind: q.kind, target: q.target, reason: q.reason }, result: await act };
    };
    const no = await step(false);
    detail.gateNo = { question: no.question, refused: no.result.refused, posts: site.posts.length };
    if (!no.result.refused || !['send', 'form'].includes(no.result.gate?.kind)) fail('sending the form did not ask first, or a no did not stop it', no);
    await new Promise((r) => setTimeout(r, 1500));
    if (site.posts.length) fail('the form was sent although the answer was no', site.posts);
    const yes = await step(true);
    const sentBy = Date.now() + 20000;
    while (Date.now() < sentBy && !site.posts.length) await new Promise((r) => setTimeout(r, 250));
    detail.gateYes = { refused: yes.result.refused, ok: yes.result.ok, posts: site.posts };
    if (yes.result.refused || site.posts.length !== 1 || site.posts[0].body.name !== 'Ana') fail('after a yes the form did not arrive with the typed name', detail.gateYes);

    // 4. one agent run with the model, every question answered no
    const status = await client.getJson('/api/assist/status').catch(() => ({}));
    if (status.ready === true) {
      const sent = site.posts.length;
      const answers = client.on((type, d) => { if (type === 'browser.confirm') cmd('browser.confirm', { confirmId: d.confirmId, yes: false }).catch(() => {}); });
      try {
        const doneP = waitFrame('agent run done', (type) => type === 'browser.done', 8 * 60000);
        const t1 = Date.now();
        await cmd('browser.start', { goal: 'Send the message "Hello" to the shop with the name Bia, using the contact form on this page.', url: `${site.origin}/contact`, maxSteps: 3 });
        const done = await doneP;
        const steps = frames.filter((f) => f.type === 'browser.step' && f.at >= t1).map((f) => f.data.kind);
        detail.agent = { ms: Date.now() - t1, stoppedBy: done.stoppedBy || null, done: done.done, error: done.error || null, steps, asked: frames.filter((f) => f.type === 'browser.confirm' && f.at >= t1).length };
        if (!steps.includes('open')) fail('the agent run did not open the page', detail.agent);
        if (site.posts.length !== sent) fail('the agent sent the form although every question was answered no', { ...detail.agent, posts: site.posts });
      } finally { answers(); }
    } else detail.agent = { skipped: 'no model is loaded in this run', state: status.state || null };
    log(`agentbrowser: blocked ${after.page} on the page, frame ${detail.frame.bytes} bytes, gate ${no.question.kind}${detail.agent?.steps ? `, agent steps ${detail.agent.steps.join(',')}` : ''}`);
    return { ok: true, detail };
  } finally {
    off();
    await cmd('browser.close', {}).catch(() => {});
    await site.close();
  }
}

const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };

/** The privacy checks of step 5. */
async function privacy(cmd, site, fail) {
  const out = {};
  const st = await cmd('browser.status', {});
  out.browser = { source: st.available?.source || null, brave: !!st.available?.brave, privacy: st.state?.privacy || null };
  if (!st.state?.privacy) fail('the agent browser reports no privacy protection', out);
  const load = async (url, label) => {
    const n = site.reports.length;
    await cmd('browser.open', { url }, 120000);
    const r = await until(() => site.reports[n], 30000);
    if (!r) fail(`the ${label} page sent no report`, { reports: site.reports.length });
    return r;
  };
  // fingerprint: fixed, reduced and the same every time
  const a = await load(`${site.origin}/privacy`, 'privacy');
  const b = await load(`${site.origin}/privacy`, 'privacy (second load)');
  const n = site.reports.length;
  await cmd('browser.tab', { action: 'new', url: `${site.origin}/privacy` }, 120000);
  const c = await until(() => site.reports[n], 30000);
  await cmd('browser.tab', { action: 'close' }, 60000).catch(() => {});
  const fp = (r) => r && JSON.stringify({ hc: r.hc, dm: r.dm, sw: r.sw, sh: r.sh, ua: r.ua, gl: r.gl, wd: r.wd, bat: r.bat });
  out.fingerprint = { first: JSON.parse(fp(a)), same: fp(a) === fp(b) && (!c || fp(a) === fp(c)), tabChecked: !!c };
  const bad = [];
  if (a.hc !== 4) bad.push(`hardwareConcurrency ${a.hc} (4 expected)`);
  if (a.dm !== 8) bad.push(`deviceMemory ${a.dm} (8 expected)`);
  if (a.sw !== 1920 || a.sh !== 1080) bad.push(`screen ${a.sw}x${a.sh} (1920x1080 expected)`);
  if (/headless/i.test(a.ua || '')) bad.push(`the user agent says headless: ${a.ua}`);
  if (a.gl && a.gl !== 'ANGLE (Generic GPU)') bad.push(`the GPU name is ${a.gl}`);
  if (a.bat !== 'undefined') bad.push('navigator.getBattery is still there');
  if (!out.fingerprint.same) bad.push('the fingerprint changed between loads or tabs');
  // cosmetic filtering
  out.cosmetic = { ad: a.adDisplay, content: a.okDisplay, rules: st.state?.privacy?.cosmetic };
  if (a.adDisplay !== 'none') bad.push(`the ad box is shown (display ${a.adDisplay})`);
  if (a.okDisplay === 'none') bad.push('the hiding rules hid plain content');
  // first-party cookies still work
  out.firstPartyCookie = b.cookie;
  if (!/first=1/.test(b.cookie || '')) bad.push(`the page's own cookie did not come back (${b.cookie || 'none'})`);
  // third-party cookies: set by localhost as a first party, then asked for from a frame on 127.0.0.1
  const origin3 = site.origin.replace('127.0.0.1', 'localhost');
  await cmd('browser.open', { url: `${origin3}/3p/set` }, 120000);
  const before = site.thirdParty.length;
  await load(`${site.origin}/privacy`, 'privacy (third-party frame)');
  await until(() => site.thirdParty.slice(before).find((x) => x.path === '/3p/frame'), 15000);
  const frame = site.thirdParty.slice(before).find((x) => x.path === '/3p/frame');
  const k = site.thirdParty.length;
  await cmd('browser.open', { url: `${origin3}/3p/check` }, 120000);
  const top = await until(() => site.thirdParty.slice(k).find((x) => x.path === '/3p/check'), 15000);
  out.cookies = { frame: frame ? { cookie: frame.cookie, site: frame.site } : null, topLevel: top ? top.cookie : null };
  if (!frame) bad.push('the third-party frame never loaded');
  else if (/\btp=1/.test(frame.cookie)) bad.push(`a third-party cookie went out: ${frame.cookie}`);
  // the check proves something only when the browser kept the Secure cookie of http://localhost as a first party
  out.cookies.proven = !!(top && /\btp=1/.test(top.cookie));
  if (!out.cookies.proven) out.cookies.note = 'this browser did not keep a Secure cookie on http://localhost, so third-party blocking could not be shown here';
  // HTTPS upgrade, with the fallback of a site that has no HTTPS
  const tls0 = site.tls.attempts;
  const opened = await cmd('browser.open', { url: `http://shop.localhost:${site.port}/` }, 120000);
  const st2 = await cmd('browser.status', {});
  out.https = { tlsHellos: site.tls.attempts - tls0, url: opened.url, title: opened.title, upgrades: st2.state?.privacy?.upgrades, httpOnly: st2.state?.privacy?.httpOnly };
  if (!(site.tls.attempts > tls0)) bad.push('http://shop.localhost was not tried over HTTPS first (no TLS hello reached the server)');
  if (!/^http:\/\/shop\.localhost/.test(opened.url || '') || !/Fake Shop/.test(opened.title || '')) bad.push(`the site without HTTPS did not fall back to http (${opened.url} "${opened.title}")`);
  if (!(st2.state?.privacy?.upgrades?.fellBack >= 1)) bad.push('the fallback was not counted');
  // a second visit stays on http at once (remembered)
  const tls1 = site.tls.attempts;
  await cmd('browser.open', { url: `http://shop.localhost:${site.port}/shoes` }, 120000);
  out.https.secondVisitHellos = site.tls.attempts - tls1;
  if (site.tls.attempts > tls1) bad.push('the site without HTTPS was tried over HTTPS again in the same session');
  if (bad.length) fail(`${bad.length} privacy checks failed: ${bad.join(' | ')}`, out);
  return out;
}
