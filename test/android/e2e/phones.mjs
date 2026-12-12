// Real phone and tablet screens on the emulator (CI job "e2e", run by drive.mjs after journeys.mjs).
// The journeys measure widths through DevTools device metrics; this stage changes the emulator's own display
// (adb shell wm size and wm density), so the WebView lays out exactly as on a phone of that size and
// density, with its system bars, insets and the system font size, and takes a screenshot of each screen.
//   sizes    360x800, 393x873, 412x915 (phones), 320x640 (small phone), 800x1280 (tablet), and 393x873 with
//            the system font at 130% (the app follows it through the WebView text zoom)
//   screens  chat with a long conversation, the model download state, Settings, the header menu, light
//            Chirp and a direct message, Routines and Markets (the phone's connect pages offline), and the
//            desktop Chirp, Favo, Routines and Markets modules as they open on a paired phone (offline here)
//   checks   no element wider than the screen or sticking out of it (outside boxes that scroll sideways);
//            in the chat: every message under the one before (never side by side), a long message wraps
//            inside its bubble (narrower than the screen, taller than one line), a short one stays on one
//            line, the user's bubbles sit on the right, the answer's paragraphs wrap inside the screen
// Screenshots: <out>/phones/<size>-<screen>.png (uploaded with the android-e2e artifact).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pageHelpers, OPEN } from './journeys.mjs';

/** Display sizes in device pixels and densities: CSS px = device px * 160 / dpi. */
export const PROFILES = [
  { name: '360x800', w: 1080, h: 2400, dpi: 480 },
  { name: '393x873', w: 1080, h: 2400, dpi: 440 },
  { name: '412x915', w: 1082, h: 2402, dpi: 420 },
  { name: '320x640', w: 640, h: 1280, dpi: 320 },
  { name: 'tablet-800x1280', w: 1600, h: 2560, dpi: 320 },
  { name: '393x873-font130', w: 1080, h: 2400, dpi: 440, font: 1.3 }
];

export const CONV_ID = 'e2e-long-conversation';
export const CONV_TITLE = 'Layout check: a long conversation';
const LONG_USER = 'I am planning a trip to the coast next month with my family and I would like a simple plan for three days: '
  + 'where to stay that is not too expensive, what to do when it rains, which beaches are calm for small children, and how much '
  + 'money we should take for food and transport. We do not have a car, so everything should work by bus or on foot.';
const LONG_ANSWER = [
  'Here is a simple three day plan that works without a car and keeps the costs low. Every place below is reachable by bus or on foot, and each day has a plan for rain, so nobody spends the afternoon waiting in the hotel room.',
  '',
  '**Day 1: arrive and settle in.** Pick a guest house near the bus station, so the first and the last day need no taxi. Walk to the closest calm beach in the afternoon.',
  '',
  '- Calm beaches for children: look for bays with a reef or a breakwater, where the waves stay small.',
  '- Rain plan: the local market and the aquarium are both covered and close to the center.',
  '- Food: a set lunch in a small restaurant usually costs less than a snack on the beach.',
  '',
  '1. Take the morning bus to the next town.',
  '2. Spend the day at the river beach.',
  '3. Come back before the last bus at seven.',
  '',
  'A link with long parts that must wrap: https://example.com/travel/guides/coast/three-days-without-a-car/family-friendly/budget/index.html?lang=en&kids=2',
  '',
  '```',
  'budget = 3 days x (food 60 + transport 15 + tickets 20) = 285',
  '```',
  '',
  '| Item | Per day | Three days |',
  '| --- | --- | --- |',
  '| Food | 60 | 180 |',
  '| Transport | 15 | 45 |',
  '| Tickets | 20 | 60 |'
].join('\n');

/** The conversation the chat checks read: short and long messages, a markdown answer, more turns after. */
export function longConversation(now = Date.now()) {
  const turns = [
    ['user', 'Hi!'],
    ['assistant', 'Hello! How can I help you today?'],
    ['user', LONG_USER],
    ['assistant', LONG_ANSWER],
    ['user', 'Thanks, that is great.'],
    ['assistant', 'You are welcome. If you tell me the name of the town, I can look at the bus times and the beaches there and make the plan more precise, with the real prices of the guest houses near the station.'],
    ['user', 'Supercalifragilisticexpialidocious_and_a_very_long_word_without_any_space_that_must_still_break_inside_the_bubble'],
    ['assistant', 'Long words break inside the message instead of pushing the screen sideways.']
  ];
  return {
    id: CONV_ID, title: CONV_TITLE, titled: true, task: 'chat', created: now - 60000, updated: now, pinned: true,
    messages: turns.map(([role, content], i) => ({ id: `e2e-m${i}`, role, content, ts: now - 60000 + i * 1000 }))
  };
}

/* ------------------------------------------------------------------ code that runs in the page */

/** Elements wider than the screen or sticking out of it, outside boxes that clip or scroll their overflow. */
function wideScan() {
  const W = document.documentElement.clientWidth;
  const frames = new Set([document.documentElement, document.body, document.getElementById('app')]);
  const where = (el) => {
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}` : '';
    const parent = el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className.trim().split(/\s+/)[0] : '';
    return `${parent ? `${parent} > ` : ''}${el.tagName.toLowerCase()}${cls}`;
  };
  const out = { width: W, innerWidth, height: innerHeight, dpr: devicePixelRatio, pageScroll: document.documentElement.scrollWidth > W + 1 || document.body.scrollWidth > W + 1, wide: [] };
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('script, style, template, [hidden], [aria-hidden="true"], [inert]')) continue;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    // the chat's side list is a drawer that waits off screen while it is closed
    const side = el.closest('.cx-side');
    if (side && side.closest('.cx')?.dataset.side !== 'open') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(el);
    // a list or a sheet that scrolls up and down must never also scroll sideways (code and tables may)
    if (/auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.scrollWidth > el.clientWidth + 1 && !/^(PRE|TABLE|CODE)$/.test(el.tagName)) {
      out.wide.push(`${where(el)} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
    }
    if (r.width <= W + 1 && r.right <= W + 1 && r.left >= -1) continue;
    if (cs.visibility === 'hidden' || Number(cs.opacity) < 0.05 || cs.position === 'fixed' && (r.right <= 0 || r.left >= W)) continue;
    if (r.width > W + 1 && !el.closest("pre, table, .cx-code, .cx-table")) { out.wide.push(`${where(el)} is ${Math.round(r.width)} px wide, wider than the screen`); continue; }
    let held = false;
    for (let p = el.parentElement; p && !frames.has(p); p = p.parentElement) {
      if (getComputedStyle(p).overflowX === 'visible') continue;
      const pr = p.getBoundingClientRect();
      held = pr.right <= W + 1 && pr.left >= -1;
      break;
    }
    if (!held) out.wide.push(`${where(el)} sticks out of the screen at ${Math.round(r.left)}..${Math.round(r.right)} (${Math.round(r.width)} px)`);
  }
  // a box that scrolls itself squeezed to nothing inside a column (the light Chirp people row was 0 px tall)
  for (const el of document.body.querySelectorAll('*')) {
    if (!el.children.length || el.closest('[hidden], [aria-hidden="true"]')) continue;
    const cs = getComputedStyle(el);
    if (!/auto|scroll|hidden/.test(cs.overflowX + cs.overflowY) || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height < 8 && el.scrollHeight > 24) out.wide.push(`${where(el)} is squeezed to ${Math.round(r.height)} px tall (content ${el.scrollHeight} px)`);
  }
  // a filled button that lost its fill (colors read from variables that are not defined where it sits)
  for (const b of document.querySelectorAll('.cx-btn:not(.cx-btn-q)')) {
    if (!b.getClientRects().length || b.closest('[hidden]')) continue;
    const bg = getComputedStyle(b).backgroundColor;
    if (/^(transparent|rgba\(0, 0, 0, 0\))$/.test(bg)) out.wide.push(`${where(b)} "${b.textContent.trim().slice(0, 20)}" has no fill`);
  }
  // panels and bars that must end on the screen (Chirp's bottom bar sat under it at a 100dvh from an older size)
  for (const el of document.querySelectorAll('.mxs, .fv-overlay, .ad-sheet, .chp-nav, .cx-foot')) {
    if (!el.getClientRects().length || el.closest('[hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > innerHeight + 2) out.wide.push(`${where(el)} ends ${Math.round(r.bottom - innerHeight)} px below the screen`);
  }
  out.wide = [...new Set(out.wide)].slice(0, 15);
  return out;
}

/** Measures the messages of the long conversation. */
function bubbleScan() {
  const W = document.documentElement.clientWidth;
  const thread = document.querySelector('.cx-thread');
  const msg = (i) => document.querySelector(`.cx-thread > .cx-msg[data-i="${i}"]`);
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top), height: Math.round(r.height) }; };
  const lines = (el) => {
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
    const inner = el.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth);
    return Math.round((inner / lh) * 10) / 10;
  };
  const problems = [];
  const all = [...document.querySelectorAll('.cx-thread > .cx-msg')];
  if (all.length < 8) problems.push(`only ${all.length} messages on screen`);
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1].getBoundingClientRect();
    const b = all[i].getBoundingClientRect();
    if (b.top < a.bottom - 1) problems.push(`message ${i} is beside message ${i - 1}, not under it (${Math.round(b.top)} < ${Math.round(a.bottom)})`);
  }
  for (const m of all) { const r = m.getBoundingClientRect(); if (r.width > W + 1 || r.right > W + 1) problems.push(`message ${m.dataset.i} is ${Math.round(r.width)} px wide on a ${W} px screen`); }
  const tr = thread ? thread.getBoundingClientRect() : { left: 0, right: W };
  const tcs = thread ? getComputedStyle(thread) : null;
  const contentRight = tr.right - (tcs ? parseFloat(tcs.paddingRight) : 0);
  const info = { width: W, threadRight: Math.round(contentRight) };
  const userBubble = (i, name, check) => {
    const el = msg(i)?.querySelector('.cx-bubble');
    if (!el) { problems.push(`${name}: no bubble`); return; }
    const b = box(el);
    const n = lines(el);
    info[name] = { ...b, lines: n, font: getComputedStyle(el).fontSize };
    if (b.width >= W) problems.push(`${name}: the bubble is as wide as the screen (${b.width} px)`);
    if (b.right > W + 1 || b.left < -1) problems.push(`${name}: the bubble sticks out of the screen (${b.left}..${b.right})`);
    if (contentRight - b.right > 12) problems.push(`${name}: the bubble is not on the right (${Math.round(contentRight - b.right)} px from the edge)`);
    check(b, n);
  };
  userBubble(0, 'short', (b, n) => { if (n > 1.5) problems.push(`short: "Hi!" takes ${n} lines (squeezed bubble)`); });
  userBubble(4, 'sentence', (b, n) => { if (n > 1.5 && W >= 360) problems.push(`sentence: a short sentence takes ${n} lines on a ${W} px screen`); });
  userBubble(2, 'long', (b, n) => {
    if (n < 2) problems.push(`long: a long message stays on ${n} line (it does not wrap)`);
    if (b.width < W * 0.5) problems.push(`long: the bubble is only ${b.width} px wide on a ${W} px screen (squeezed)`);
  });
  userBubble(6, 'word', (b, n) => { if (n < 2) problems.push(`word: a very long word does not break (${n} lines)`); });
  const p = msg(3)?.querySelector('.cx-body p');
  if (p) {
    const b = box(p);
    info.answer = { ...b, lines: lines(p) };
    if (b.right > W + 1 || b.width > W) problems.push(`answer: the paragraph is wider than the screen (${b.width} px)`);
    if (info.answer.lines < 2) problems.push(`answer: a long paragraph stays on ${info.answer.lines} line`);
    if (b.width < W * 0.5) problems.push(`answer: the paragraph is only ${b.width} px wide (squeezed)`);
  } else problems.push('answer: no paragraph');
  for (const el of document.querySelectorAll('.cx-thread pre, .cx-thread table, .cx-thread .cx-body a')) {
    const r = el.getBoundingClientRect();
    if (r.width > W + 1) problems.push(`${el.tagName.toLowerCase()} in an answer is ${Math.round(r.width)} px wide`);
  }
  return { problems, info };
}

/* ------------------------------------------------------------------ the DevTools connection (it survives a reload) */

async function connect(port, sleep) {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const target = list.find((t) => t.type === 'page' && /^(https?|capacitor):\/\/localhost/.test(t.url));
      if (target) {
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
        let seq = 0;
        const pending = new Map();
        ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
        ws.onclose = () => { for (const fn of pending.values()) fn({ error: { message: 'the page connection closed' } }); pending.clear(); };
        const send = (method, params = {}, ms = 120000) => new Promise((resolve, reject) => {
          const id = ++seq;
          const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, ms);
          pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
          try { ws.send(JSON.stringify({ id, method, params })); } catch (err) { clearTimeout(timer); pending.delete(id); reject(err); }
        });
        return { ws, send, id: target.id };
      }
    } catch { /* not yet */ }
    await sleep(1000);
  }
  throw new Error('the app page was not found over DevTools');
}

/* ------------------------------------------------------------------ the stage */

/**
 * @param {{ port: number, record: Function, step: Function, sleep: (ms: number) => Promise<void>, out: string,
 *   adbTry: (...a: string[]) => string, chatModelName: string }} ctx
 */
export async function runPhones(ctx) {
  const { record, step, sleep, out, adbTry } = ctx;
  const dir = path.join(out, 'phones');
  fs.mkdirSync(dir, { recursive: true });
  let cdp = await connect(ctx.port, sleep);
  const PRE = `window.__e2e ||= (${pageHelpers.toString()})();
    window.__e2eWide = ${wideScan.toString()};
    window.__e2eBubbles = ${bubbleScan.toString()};
    const { wait, until, $, $$, sheets, topSheet, sheetNamed, choiceTitled } = window.__e2e;
    // Favo opened on its own is an overlay of its own, not a sheet: closed here too
    const closeSheets = async () => { document.querySelectorAll('.fv-overlay').forEach((e) => e.remove()); return window.__e2e.closeSheets(); };
    const i18n = await import('/js/i18n.js'); const t = i18n.t;`;
  async function page(body, ms = 120000) {
    const r = await cdp.send('Runtime.evaluate', { expression: `(async () => { ${PRE}\n${body} })()`, awaitPromise: true, returnByValue: true }, ms);
    if (r.error) throw new Error(r.error.message);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  }
  const shot = (name) => {
    try { fs.writeFileSync(path.join(dir, `${name.replace(/[^a-z0-9-]+/gi, '-')}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 128 << 20 })); } catch { /* no screen */ }
  };
  const open = async (name) => { await page('await closeSheets(); return true;'); return page(OPEN[name] || 'return false;', 60000); };

  // the long conversation, saved like one that came from the computer (the list repaints by itself)
  const openConversation = () => page(`const store = await import('/chat/store.js');
    if (!(await store.get(${JSON.stringify(CONV_ID)}))) await store.putSynced(${JSON.stringify(longConversation())});
    await closeSheets();
    await until(() => $$('.cx-item-b').some((b) => b.textContent.trim() === ${JSON.stringify(CONV_TITLE)}), 10000);
    if ($('.cx')?.dataset.side !== 'open') $('.cx-side-btn')?.click();
    await wait(400);
    $$('.cx-item-b').find((b) => b.textContent.trim() === ${JSON.stringify(CONV_TITLE)})?.click();
    await until(() => $$('.cx-thread > .cx-msg').length >= 8, 10000);
    await wait(700);
    return $$('.cx-thread > .cx-msg').length;`);

  async function setDisplay(p) {
    adbTry('shell', 'wm', 'size', `${p.w}x${p.h}`);
    adbTry('shell', 'wm', 'density', String(p.dpi));
    const want = Math.round((p.w * 160) / p.dpi);
    let got = 0;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      got = await page('return document.documentElement.clientWidth;').catch(() => 0);
      if (Math.abs(got - want) <= 1) break;
    }
    await sleep(800);
    return { want, got };
  }

  async function setFont(scale) {
    // the font scale is not a configuration change the activity handles: Android recreates it and the
    // WebView loads the page again, so the DevTools connection is made again
    adbTry('shell', 'settings', 'put', 'system', 'font_scale', String(scale));
    await sleep(6000);
    try { cdp.ws.close(); } catch { /* closed */ }
    cdp = await connect(ctx.port, sleep);
    await page('await until(() => document.querySelector(".cx-input"), 30000); await wait(1500); return true;').catch(() => false);
    const zoom = await page('const hive = window.Capacitor?.Plugins?.HiveNative; const i = hive ? await hive.insets().catch(() => null) : null; return i?.fontScale ?? null;').catch(() => null);
    return zoom;
  }

  /** Checks and photographs the screen that is open now. */
  async function look(size, screen, { hard = true, extra = null } = {}) {
    const r = await page('await wait(500); return window.__e2eWide();');
    const problems = [];
    if (r.pageScroll) problems.push('the page scrolls sideways');
    for (const s of r.wide) problems.push(s);
    if (extra) problems.push(...extra);
    shot(`${size}-${screen}`);
    record(`phone ${size}: ${screen}`, problems.length === 0, { screen: `${r.width}x${r.height} css px at ${r.dpr}x`, problems: problems.slice(0, 12), count: problems.length, note: problems[0] }, { soft: !hard });
  }

  async function chatScreens(p) {
    await step(`phone ${p.name}: chat with a long conversation`, async () => {
      const n = await openConversation();
      const b = await page('return window.__e2eBubbles();');
      await page('$(".cx-scroll").scrollTop = 0; await wait(300); return true;');
      shot(`${p.name}-chat-long-top`);
      await page('$(".cx-scroll").scrollTop = $(".cx-scroll").scrollHeight; await wait(300); return true;');
      record(`phone ${p.name}: long messages wrap inside their bubbles`, b.problems.length === 0, { messages: n, problems: b.problems.slice(0, 12), info: b.info, note: b.problems[0] });
      await look(p.name, 'chat-long');
      if (p.name === '393x873') {
        await page('document.documentElement.dataset.theme = "light"; await wait(300); return true;');
        await look(p.name, 'chat-long-light');
        await page('document.documentElement.dataset.theme = "dark"; await wait(300); return true;');
      }
    });
    await step(`phone ${p.name}: the model download state`, async () => {
      // another model picked in Settings: the status says what to download, with its button, until the test's model is picked back
      const r = await page(`await closeSheets();
        $('.cx-head .ad-x[aria-label="' + t('android.settings.title') + '"]').click();
        const s = await until(() => sheetNamed(t('android.settings.title'))?.querySelector('.ad-models'), 15000);
        if (!s) return { error: 'no model list in Settings' };
        const other = $$('.ad-model-pick', s).find((b) => !b.disabled && b.querySelector('b')?.textContent.trim() !== ${JSON.stringify(ctx.chatModelName)});
        if (!other) return { error: 'no other model to pick' };
        other.click(); await wait(1200); await closeSheets();
        await until(() => $('.cx-status')?.dataset.ready === '0' && $('.cx-status .cx-btn'), 15000);
        await wait(500);
        const st = $('.cx-status'); const btn = st.querySelector('.cx-btn'); const label = st.querySelector('.cx-status-t');
        const W = document.documentElement.clientWidth;
        const bb = btn.getBoundingClientRect(); const lb = label.getBoundingClientRect();
        return { label: label.textContent, button: btn.textContent, wide: st.dataset.wide, W,
          buttonCut: btn.scrollWidth > btn.clientWidth + 1, labelWidth: Math.round(lb.width), labelCut: label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1,
          buttonRight: Math.round(bb.right) };`);
      if (r.error) { record(`phone ${p.name}: download`, false, r); return; }
      const extra = [];
      if (r.buttonCut) extra.push(`the download button is cut: "${r.button}"`);
      if (r.labelWidth < Math.min(160, r.W * 0.4)) extra.push(`the download words get only ${r.labelWidth} px`);
      if (r.labelCut) extra.push(`the download words are cut: "${r.label}"`);
      await look(p.name, 'download', { extra });
      await page(`$('.cx-head .ad-x[aria-label="' + t('android.settings.title') + '"]').click();
        const s = await until(() => sheetNamed(t('android.settings.title'))?.querySelector('.ad-models'), 15000);
        $$('.ad-model-pick', s).find((b) => b.querySelector('b')?.textContent.trim() === ${JSON.stringify(ctx.chatModelName)})?.click();
        await wait(1200); await closeSheets(); await until(() => $('.cx-status')?.dataset.ready === '1', 30000); return true;`).catch(() => false);
    });
  }

  async function otherScreens(p) {
    for (const [screen, opener] of [['settings', 'settings'], ['menu', 'hub'], ['chirp-light', 'light chirp'], ['chirp-message', 'light message'], ['routines-connect', 'routines'], ['markets-connect', 'markets']]) {
      await step(`phone ${p.name}: ${screen}`, async () => {
        const ok = await open(opener);
        if (!ok) { record(`phone ${p.name}: ${screen}`, false, { error: 'the screen did not open' }); return; }
        await look(p.name, screen);
        if (screen === 'settings') {
          await page('topSheet()?.querySelector(".ad-models")?.scrollIntoView({ block: "start" }); await wait(300); return true;');
          shot(`${p.name}-settings-models`);
        }
      });
    }
    // the desktop modules as a paired phone opens them (offline here: their empty and error states)
    const modules = [
      ['chirp', 'const m = await import("/chirp/index.js"); m.install?.(); m.open?.(); return !!(await until(() => $(".chp"), 15000));'],
      ['favo', 'const c = await import("/chirp/index.js"); c.install?.(); const f = await import("/chirp/favo/index.js"); f.install?.(); (globalThis.hivedeskFavo?.open || f.open)?.("home"); return !!(await until(() => $(".fv-overlay .fv-app, .chp"), 15000));'],
      ['routines', 'const m = await import("/routines/index.js"); m.install?.(); m.open?.(); return !!(await until(() => $(".mxs"), 15000));'],
      ['markets', 'const m = await import("/markets/index.js"); m.install?.(); m.open?.(); return !!(await until(() => $(".mxs"), 15000));']
    ];
    for (const [name, body] of modules) {
      await step(`phone ${p.name}: ${name} module`, async () => {
        await page('await closeSheets(); return true;');
        const ok = await page(body, 60000).catch((e) => ({ error: String(e.message || e).slice(0, 200) }));
        if (ok !== true) { record(`phone ${p.name}: ${name} module`, false, { error: ok?.error || 'did not open', note: 'the desktop module did not open on the phone' }, { soft: true }); return; }
        await page('await wait(2000); return true;');
        await look(p.name, `${name}-module`, { hard: false });
      });
    }
    await page('await closeSheets(); return true;').catch(() => {});
  }

  await page('await closeSheets(); document.documentElement.dataset.theme = "dark"; return true;').catch(() => {});
  try {
    for (const p of PROFILES) {
      if (p.font) {
        const scale = await setFont(p.font);
        record(`phone ${p.name}: the system font size reaches the app`, Math.abs(Number(scale) - p.font) < 0.05, { fontScale: scale }, { soft: true });
        await page('document.documentElement.dataset.theme = "dark"; return true;').catch(() => {});
      }
      const d = await setDisplay(p);
      record(`phone ${p.name}: the display size`, Math.abs(d.got - d.want) <= 1, { ...d, note: `the WebView is ${d.got} px wide instead of ${d.want}` }, { soft: true });
      await chatScreens(p);
      if (!p.font) await otherScreens(p);
    }
  } finally {
    adbTry('shell', 'wm', 'size', 'reset');
    adbTry('shell', 'wm', 'density', 'reset');
    adbTry('shell', 'settings', 'put', 'system', 'font_scale', '1.0');
    try { cdp.ws.close(); } catch { /* closed */ }
  }
}
