// One agent browser: a real Chrome, Edge or Chromium driven over the DevTools protocol, with tabs, the live
// picture of the page (Page.startScreencast), and real mouse and keyboard events that follow the eased
// curves and the typing rhythm of ui/js/cursor.js, so pages see hover and focus like with a person.
//
// Live frames (bus.live) for the panel ui/browser:
//   browser.state  { mode, url, title, tabs: [{ id, url, title, active }], speed, source, busy }
//   browser.frame  { tab, data /* base64 jpeg */, w, h, at }
//   browser.cursor { x, y, phase: 'move'|'click'|'hide', path?: [{x,y,t}], ms? }   page CSS pixels
//   browser.target { box: {x,y,w,h} | null, label?, kind? }
//   browser.type   { box, text, speed, seed }
//   browser.download { name, bytes, state: 'started'|'done'|'failed', path? }
//   browser.blocked { total, page, host, kind }   an ad or tracker request was blocked (at most 5 a second)
// Privacy (privacy.js, on unless o.privacy is false): fixed fingerprint answers and the element hiding rules in
// every page, http:// tried as https:// first, third-party cookies blocked in the profile.
import fs from 'node:fs';
import path from 'node:path';
import { connectCdp } from './cdp.js';
import { findBrowser, launchBrowser, browserHome, BrowserError } from './launch.js';
import { chromiumOffer } from './chromium.js';
import { cursorPath, typingDelays, normalizeSpeed } from './motion.js';
import { hdSnapshot, hdBox, hdFocus, hdSelect, hdText, hdTables, pageCall } from './page.js';
import { typeOfCdp, hostOf } from './adblock.js';
import { protectionScript, cleanUserAgent, upgradeUrl, downgradeUrl, writeProfilePrefs, addStyleScript, PRIVACY_FLAGS } from './privacy.js';

const KEYS = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' }
};

/** A key name the agent or the panel sends ("Enter", "arrow down") to its DevTools description. */
export function keyOf(name) {
  const k = String(name || '').toLowerCase().replace(/[\s_-]+/g, '');
  if (KEYS[k]) return KEYS[k];
  if (k === 'return') return KEYS.enter;
  if ([...String(name || '')].length === 1) return { key: name, text: name };
  return null;
}

/**
 * What the agent typed into the address bar: a full address, a host name, or words to search.
 * @param {string} input
 * @param {string} [searchUrl] the search page, {q} is replaced
 */
export function toUrl(input, searchUrl = 'https://duckduckgo.com/?q={q}') {
  const s = String(input || '').trim();
  if (!s) return 'about:blank';
  if (/^(https?|file|about|data):/i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (!/\s/.test(s) && /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?(\/.*)?$/u.test(s)) return `https://${s}`;
  return searchUrl.replace('{q}', encodeURIComponent(s));
}

const sleepFor = (ms, signal) => new Promise((resolve) => {
  if (!ms) return resolve();
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

/**
 * @param {{ home: string, live?: (type: string, data: object) => void, find?: () => ({ exe: string, source: string } | null),
 *   launch?: (o: object) => Promise<{ wsUrl: string, close: () => void }>, connect?: Function, speed?: string, fps?: number,
 *   headless?: boolean, searchUrl?: string, sleep?: (ms: number) => Promise<void>, settleMs?: number, loadTimeoutMs?: number,
 *   width?: number, height?: number, downloadsDir?: string,
 *   adblock?: { enabled: boolean, check: (req: { url: string, type: string, pageUrl: string }) => { blocked: boolean } } }} o
 */
export function createBrowserSession(o) {
  const live = (type, data) => { try { o.live?.(type, data); } catch { /* a viewer must not break the browser */ } };
  const sleep = o.sleep || ((ms) => sleepFor(ms));
  const dir = browserHome(o.home);
  const downloadsDir = o.downloadsDir || path.join(dir, 'downloads');
  let speed = normalizeSpeed(o.speed);
  let fps = Math.max(1, Math.min(30, o.fps || 8));
  let cdp = null;
  let proc = null;
  let starting = null;
  let source = null;
  /** @type {Array<{ id: string, sessionId: string, url: string, title: string }>} */
  let tabs = [];
  let active = -1;
  let mode = 'idle';
  let busy = false;
  let pos = { x: 640, y: 400 };
  let viewport = { w: o.width || 1280, h: o.height || 800 };
  let frameTimer = null;
  let pendingFrame = null;
  let lastFrameAt = 0;
  const attaching = new Map();
  const downloads = new Map();
  /** @type {Array<{ text: string, url: string }>} */
  const problems = [];
  // Blocked ad and tracker requests: in this browser session and on the page shown now.
  const blocked = { total: 0, page: 0 };
  let blockedTimer = null;
  let blockedLast = null;
  // Privacy: hosts that had no HTTPS this session, upgraded addresses waiting to load, and the counts.
  const privacyOn = o.privacy !== false;
  const httpOnly = new Set();
  const upgraded = new Map();
  const upgrades = { tried: 0, fellBack: 0 };
  let userAgent = null;

  const tab = () => tabs[active] || null;
  const state = () => ({
    mode, busy, speed, source, fps,
    adblock: !!o.adblock?.enabled, blocked: { ...blocked },
    privacy: privacyOn ? { fingerprint: true, httpsUpgrade: true, thirdPartyCookies: 'blocked', cosmetic: o.adblock?.cosmetic?.count || 0, upgrades: { ...upgrades }, httpOnly: [...httpOnly] } : null,
    url: tab()?.url || '', title: tab()?.title || '',
    tabs: tabs.map((t, i) => ({ id: t.id, url: t.url, title: t.title, active: i === active }))
  });
  const emitState = () => live('browser.state', state());

  function onFrame(p, sessionId) {
    cdp?.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sessionId).catch(() => {});
    if (sessionId !== tab()?.sessionId) return;
    const m = p.metadata || {};
    if (m.deviceWidth) viewport = { w: Math.round(m.deviceWidth), h: Math.round(m.deviceHeight) };
    pendingFrame = { tab: active, data: p.data, w: viewport.w, h: viewport.h, at: Date.now() };
    const wait = Math.max(0, 1000 / fps - (Date.now() - lastFrameAt));
    if (!wait) flushFrame();
    else if (!frameTimer) { frameTimer = setTimeout(flushFrame, wait); frameTimer.unref?.(); }
  }
  function flushFrame() {
    clearTimeout(frameTimer);
    frameTimer = null;
    if (!pendingFrame) return;
    lastFrameAt = Date.now();
    live('browser.frame', pendingFrame);
    pendingFrame = null;
  }

  function emitBlocked() {
    clearTimeout(blockedTimer);
    blockedTimer = null;
    if (blockedLast) live('browser.blocked', { total: blocked.total, page: blocked.page, ...blockedLast });
    blockedLast = null;
  }

  /** Every request of a tab passes here while the blocker is there (Fetch.enable); a match fails it. */
  async function onRequest(p, sessionId) {
    const t = tabs.find((x) => x.sessionId === sessionId);
    let verdict = { blocked: false };
    const sub = !!(p.resourceType === 'Document' && t && p.frameId && p.frameId !== t.id);
    // HTTPS upgrade of a plain http:// request: answered with a redirect to https:// (a site without HTTPS
    // falls back in Page.frameNavigated or in open()).
    const up = privacyOn && p.resourceType === 'Document' && p.request?.method === 'GET' ? upgradeUrl(p.request?.url, httpOnly) : null;
    if (up) {
      upgrades.tried++;
      upgraded.set(up, p.request.url);
      await cdp?.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 307, responseHeaders: [{ name: 'Location', value: up }, { name: 'Non-Authoritative-Reason', value: 'HTTPS upgrade' }] }, sessionId).catch(() => {});
      return;
    }
    try {
      if (o.adblock?.enabled) {
        verdict = o.adblock.check({ url: p.request?.url || '', type: typeOfCdp(p.resourceType, sub), pageUrl: (p.resourceType === 'Document' && !sub ? p.request?.url : t?.url) || p.request?.url || '' });
      }
    } catch { verdict = { blocked: false }; }
    if (!verdict.blocked) {
      await cdp?.send('Fetch.continueRequest', { requestId: p.requestId }, sessionId).catch(() => {});
      return;
    }
    await cdp?.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, sessionId).catch(() => {});
    blocked.total++;
    if (t && t === tab()) blocked.page++;
    blockedLast = { host: hostOf(p.request?.url), kind: typeOfCdp(p.resourceType, sub) };
    if (!blockedTimer) { blockedTimer = setTimeout(emitBlocked, 200); blockedTimer.unref?.(); }
  }

  async function attach(targetId, info = {}) {
    if (attaching.has(targetId)) return attaching.get(targetId);
    const job = (async () => {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const t = { id: targetId, sessionId, url: info.url || '', title: info.title || '' };
      tabs.push(t);
      await Promise.all([cdp.send('Page.enable', {}, sessionId), cdp.send('Runtime.enable', {}, sessionId), cdp.send('Log.enable', {}, sessionId)]).catch(() => {});
      if (privacyOn) await protect(sessionId);
      if (o.adblock || privacyOn) await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId).catch(() => {});
      return t;
    })();
    attaching.set(targetId, job);
    return job;
  }

  /** The fixed fingerprint answers, the generic hiding rules and the plain user agent, before any page script. */
  async function protect(sessionId) {
    let css = '';
    try { if (o.adblock?.enabled !== false) css = o.adblock?.cosmetic?.genericCss?.() || ''; } catch { css = ''; }
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: protectionScript({ css }) }, sessionId).catch(() => {});
    if (!userAgent) userAgent = await cdp.send('Browser.getVersion').then((v) => cleanUserAgent(v.userAgent), () => null);
    if (userAgent) await cdp.send('Emulation.setUserAgentOverride', { userAgent }, sessionId).catch(() => {});
  }

  /** The hiding rules of the site shown now (its own rules and exceptions), after its document is there. */
  async function siteRules(sessionId) {
    const t = tabs.find((x) => x.sessionId === sessionId);
    const css = (() => { try { return o.adblock?.enabled !== false ? o.adblock?.cosmetic?.siteCss?.(hostOf(t?.url || '')) || '' : ''; } catch { return ''; } })();
    if (css) await cdp.send('Runtime.evaluate', { expression: addStyleScript(css) }, sessionId).catch(() => {});
  }

  /** An upgraded address that failed: the site has no HTTPS, so the plain address loads (and stays plain). */
  function fallBack(httpsUrl, sessionId, frameId) {
    const plain = upgraded.get(httpsUrl) || downgradeUrl(httpsUrl);
    upgraded.delete(httpsUrl);
    if (!plain) return null;
    try { httpOnly.add(new URL(plain).host.toLowerCase()); } catch { /* not an address */ }
    upgrades.fellBack++;
    if (sessionId) cdp?.send('Page.navigate', { url: plain, ...(frameId ? { frameId } : {}) }, sessionId).catch(() => {});
    return plain;
  }

  async function startCast() {
    const t = tab();
    if (!t) return;
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: viewport.w, maxHeight: viewport.h, everyNthFrame: 1 }, t.sessionId).catch(() => {});
  }

  async function ensure() {
    if (cdp && !cdp.closed) return;
    if (starting) return starting;
    starting = (async () => {
      const found = (o.find || (() => findBrowser({ home: o.home })))();
      if (!found) throw new BrowserError('no_browser', 'No Chrome, Edge or Chromium was found on this computer.', { offer: chromiumOffer() });
      source = found.source;
      const profileDir = path.join(dir, 'profile');
      if (privacyOn) { try { writeProfilePrefs(profileDir); } catch { /* the flags still apply */ } }
      const launched = await (o.launch || launchBrowser)({ exe: found.exe, profileDir, headless: o.headless !== false, width: viewport.w, height: viewport.h, extraArgs: privacyOn ? PRIVACY_FLAGS : [] });
      proc = launched;
      cdp = await connectCdp(launched.wsUrl, { connect: o.connect });
      tabs = [];
      active = -1;
      attaching.clear();
      cdp.on('Page.screencastFrame', onFrame);
      cdp.on('Fetch.requestPaused', (p, sid) => { onRequest(p, sid); });
      cdp.on('Page.frameNavigated', (p, sid) => {
        // A new page in a tab: its address is the page its requests belong to; the tab shown now starts a new count.
        if (p.frame?.unreachableUrl && upgraded.has(p.frame.unreachableUrl)) { fallBack(p.frame.unreachableUrl, sid, p.frame.parentId ? p.frame.id : undefined); return; }
        if (p.frame?.parentId) return;
        const t = tabs.find((x) => x.sessionId === sid);
        if (t && p.frame?.url) t.url = p.frame.url;
        if (sid === tab()?.sessionId) { blocked.page = 0; emitState(); }
      });
      cdp.on('Page.domContentEventFired', (p, sid) => { siteRules(sid); });
      cdp.on('Target.targetCreated', ({ targetInfo: ti }) => {
        // Pages the site opens (target=_blank, window.open) become tabs too.
        if (ti?.type === 'page' && ti.openerId && !attaching.has(ti.targetId)) attach(ti.targetId, ti).then(() => emitState()).catch(() => {});
      });
      cdp.on('Target.targetInfoChanged', ({ targetInfo: ti }) => {
        const t = tabs.find((x) => x.id === ti?.targetId);
        if (t) { t.url = ti.url; t.title = ti.title; emitState(); }
      });
      cdp.on('Target.targetDestroyed', ({ targetId }) => {
        const i = tabs.findIndex((x) => x.id === targetId);
        if (i < 0) return;
        tabs.splice(i, 1);
        attaching.delete(targetId);
        if (active >= tabs.length) active = tabs.length - 1;
        if (i === active || active < 0) startCast();
        emitState();
      });
      cdp.on('Browser.downloadWillBegin', (p) => {
        downloads.set(p.guid, { name: p.suggestedFilename, url: p.url, state: 'started' });
        live('browser.download', { name: p.suggestedFilename, bytes: 0, state: 'started' });
      });
      cdp.on('Browser.downloadProgress', (p) => {
        const d = downloads.get(p.guid);
        if (!d || p.state === 'inProgress') return;
        d.state = p.state === 'completed' ? 'done' : 'failed';
        d.bytes = p.totalBytes || p.receivedBytes || 0;
        d.path = path.join(downloadsDir, d.name);
        live('browser.download', { name: d.name, bytes: d.bytes, state: d.state, path: d.state === 'done' ? d.path : undefined });
      });
      // Errors of the pages (for testing a site the crew just built).
      const pageError = (text, sessionId) => { if (problems.length < 200) problems.push({ text: String(text || '').slice(0, 500), url: tabs.find((x) => x.sessionId === sessionId)?.url || '' }); };
      cdp.on('Runtime.exceptionThrown', (p, sid) => pageError(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text, sid));
      cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (p.type === 'error') pageError((p.args || []).map((x) => x.value ?? x.description ?? '').join(' '), sid); });
      cdp.on('Log.entryAdded', (p, sid) => { if (p.entry?.level === 'error') pageError(`${p.entry.text}${p.entry.url ? ` (${p.entry.url})` : ''}`, sid); });
      cdp.on('__close', () => { cdp = null; tabs = []; active = -1; mode = 'idle'; emitState(); });
      fs.mkdirSync(downloadsDir, { recursive: true });
      await cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir, eventsEnabled: true }).catch(() => {});
      const { targetInfos = [] } = await cdp.send('Target.getTargets').catch(() => ({}));
      const first = targetInfos.find((x) => x.type === 'page');
      if (first) await attach(first.targetId, first);
      else {
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
        await attach(targetId, { url: 'about:blank' });
      }
      active = 0;
      await startCast();
      emitState();
    })();
    try { await starting; } finally { starting = null; }
  }

  async function evaluate(fn, arg) {
    const t = tab();
    if (!t) throw new BrowserError('no_tab', 'There is no open tab.');
    const r = await cdp.send('Runtime.evaluate', { expression: pageCall(fn, arg), returnByValue: true, awaitPromise: true }, t.sessionId);
    if (r.exceptionDetails) throw new BrowserError('page_error', `The page script failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'error'}`.slice(0, 300));
    return r.result?.value;
  }

  /** Waits until the page finished loading (or the timeout), tolerating a page that is being replaced. */
  async function settle(ms = o.settleMs ?? 350) {
    await sleep(ms);
    const until = Date.now() + (o.loadTimeoutMs ?? 15_000);
    while (Date.now() < until) {
      const t = tab();
      if (!t) return;
      try {
        const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, t.sessionId, { timeoutMs: 5000 });
        if (r.result?.value === 'complete' || r.result?.value === 'interactive') break;
      } catch { /* a new document is coming */ }
      await sleep(200);
    }
    await refreshInfo();
  }

  async function refreshInfo() {
    const t = tab();
    if (!t) return;
    try {
      const r = await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify([location.href, document.title])', returnByValue: true }, t.sessionId, { timeoutMs: 5000 });
      const [url, title] = JSON.parse(r.result?.value || '[]');
      if (url) { t.url = url; t.title = title || ''; }
    } catch { /* keep the last known */ }
    emitState();
  }

  async function mouse(type, x, y, extra = {}) {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: extra.button || 'none', clickCount: extra.clickCount || 0, ...(extra.deltaY != null ? { deltaX: extra.deltaX || 0, deltaY: extra.deltaY } : {}) }, tab().sessionId);
  }

  /** Glides the real mouse to a point along the shared curve; the panel draws the same path. */
  async function moveTo(x, y, width) {
    const pts = cursorPath(pos, { x, y }, { speed, width });
    const ms = pts[pts.length - 1].t;
    live('browser.cursor', { x, y, phase: 'move', path: pts.length > 1 ? pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1) : undefined, ms });
    let at = 0;
    for (const p of pts) {
      if (p.t > at) { await sleep(p.t - at); at = p.t; }
      await mouse('mouseMoved', p.x, p.y);
    }
    pos = { x, y };
  }

  async function boxOf(id) {
    const b = await evaluate(hdBox, { id: Number(id) });
    if (!b) throw new BrowserError('not_found', `There is no element ${id} on the page now.`);
    return b;
  }

  async function clickBox(b, { double = false, button = 'left' } = {}) {
    // Somewhere in the middle of the element, not always the exact center.
    const x = Math.round(b.x + b.w / 2 + (Math.random() - 0.5) * Math.min(b.w * 0.3, 20));
    const y = Math.round(b.y + b.h / 2 + (Math.random() - 0.5) * Math.min(b.h * 0.3, 8));
    live('browser.target', { box: { x: b.x, y: b.y, w: b.w, h: b.h }, label: b.label || '', kind: 'target' });
    await moveTo(x, y, b.w);
    await mouse('mousePressed', x, y, { button, clickCount: 1 });
    await sleep(speed === 'instant' ? 0 : 70);
    await mouse('mouseReleased', x, y, { button, clickCount: 1 });
    if (double) {
      await mouse('mousePressed', x, y, { button, clickCount: 2 });
      await mouse('mouseReleased', x, y, { button, clickCount: 2 });
    }
    live('browser.cursor', { x, y, phase: 'click' });
  }

  async function key(name) {
    const k = keyOf(name);
    if (!k) throw new BrowserError('bad_key', `Unknown key ${name}.`);
    const sid = tab().sessionId;
    await cdp.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) }, sid);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk }, sid);
  }

  async function typeText(text, b) {
    const chars = Array.from(String(text ?? ''));
    const seed = Date.now() % 100000;
    const delays = typingDelays(text, { speed, seed });
    if (b) live('browser.type', { box: { x: b.x, y: b.y, w: b.w, h: b.h }, text: String(text ?? ''), speed, seed });
    const sid = tab().sessionId;
    for (let i = 0; i < chars.length; i++) {
      if (delays[i]) await sleep(delays[i]);
      if (chars[i] === '\n') await key('enter');
      else await cdp.send('Input.insertText', { text: chars[i] }, sid);
    }
  }

  const api = {
    get mode() { return mode; },
    get downloadsDir() { return downloadsDir; },
    state,
    ensure,
    /** The panel's view of the state (also sent as browser.state). */
    setMode(m) { mode = m; emitState(); },
    setBusy(b) { busy = !!b; emitState(); },
    setSpeed(s) { speed = normalizeSpeed(s); emitState(); return speed; },
    setFps(n) { fps = Math.max(1, Math.min(30, Number(n) || 8)); return fps; },
    viewport: () => ({ ...viewport }),
    /** Errors the pages reported (console errors, uncaught exceptions, failed loads) since the last clear. */
    pageErrors: () => problems.slice(),
    clearPageErrors() { problems.length = 0; },

    async open(input) {
      await ensure();
      const url = toUrl(input, o.searchUrl);
      if (!/^(https?|file|about|data):/i.test(url)) throw new BrowserError('bad_url', 'That address cannot be opened.');
      live('browser.target', { box: null });
      // HTTPS first: a site without it gets its plain address once, and keeps it for the session.
      const up = privacyOn ? upgradeUrl(url, httpOnly) : null;
      let go = url;
      if (up) { upgrades.tried++; go = up; }
      const nav = await cdp.send('Page.navigate', { url: go }, tab().sessionId);
      if (up && nav?.errorText) { go = fallBack(up, null) || url; await cdp.send('Page.navigate', { url: go }, tab().sessionId); }
      tab().url = go;
      await settle();
      return { url: tab().url, title: tab().title };
    },
    async search(query) {
      return api.open(String(o.searchUrl || 'https://duckduckgo.com/?q={q}').replace('{q}', encodeURIComponent(String(query || '').trim())));
    },
    async snapshot(opts) {
      await ensure();
      const s = await evaluate(hdSnapshot, opts || {});
      if (s?.viewport) viewport = { w: s.viewport.w, h: s.viewport.h };
      return s;
    },
    async click(id, opts = {}) {
      await ensure();
      const b = await boxOf(id);
      await clickBox(b, opts);
      await settle();
      return { label: b.label };
    },
    async type(id, text, opts = {}) {
      await ensure();
      const b = await boxOf(id);
      await clickBox(b);
      await evaluate(hdFocus, { id: Number(id), append: !!opts.append });
      await typeText(text, b);
      if (opts.submit) { await key('enter'); await settle(); }
      return { label: b.label };
    },
    async select(id, value) {
      await ensure();
      const b = await boxOf(id);
      await clickBox(b);
      const ok = await evaluate(hdSelect, { id: Number(id), value });
      if (!ok) throw new BrowserError('not_found', `"${value}" is not an option there.`);
      return { label: b.label };
    },
    async press(name) {
      await ensure();
      await key(name);
      await settle(200);
    },
    async scroll(dy = 600) {
      await ensure();
      const steps = speed === 'instant' ? 1 : 4;
      for (let i = 0; i < steps; i++) {
        await mouse('mouseWheel', pos.x, pos.y, { deltaY: Math.round(dy / steps) });
        await sleep(speed === 'instant' ? 0 : 60);
      }
      await sleep(150);
    },
    async read(max) { await ensure(); return evaluate(hdText, { max }); },
    async tables(maxRows) { await ensure(); return evaluate(hdTables, { maxRows }); },
    async back() {
      await ensure();
      const h = await cdp.send('Page.getNavigationHistory', {}, tab().sessionId);
      if (h.currentIndex > 0) {
        await cdp.send('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id }, tab().sessionId);
        await settle();
      }
      return { url: tab().url };
    },
    /** Clicks a link or button that downloads a file and waits for the file. */
    async download(id, { timeoutMs = 120_000 } = {}) {
      await ensure();
      const begun = cdp.waitFor('Browser.downloadWillBegin', () => true, 20_000);
      await api.click(id);
      const b = await begun.catch(() => null);
      if (!b) throw new BrowserError('no_download', 'Nothing started downloading.');
      const end = await cdp.waitFor('Browser.downloadProgress', (p) => p.guid === b.guid && p.state !== 'inProgress', timeoutMs);
      const d = downloads.get(b.guid) || { name: b.suggestedFilename };
      if (end.state !== 'completed') throw new BrowserError('download_failed', `The download of ${d.name} did not finish.`);
      return { name: d.name, path: path.join(downloadsDir, d.name), bytes: end.totalBytes || end.receivedBytes || 0 };
    },
    async newTab(input) {
      await ensure();
      const url = input ? toUrl(input, o.searchUrl) : 'about:blank';
      // The tab opens blank, gets its protections, then loads the page (so the first page has them too).
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const t = await attach(targetId, { url: 'about:blank' });
      await api.switchTab(tabs.indexOf(t));
      if (input) await api.open(url);
      return { index: active };
    },
    async switchTab(i) {
      await ensure();
      const n = Number(i);
      if (!tabs[n]) throw new BrowserError('not_found', `There is no tab ${i}.`);
      if (tab() && n !== active) await cdp.send('Page.stopScreencast', {}, tab().sessionId).catch(() => {});
      active = n;
      await cdp.send('Target.activateTarget', { targetId: tabs[n].id }).catch(() => {});
      await startCast();
      await refreshInfo();
      return { index: n };
    },
    async closeTab(i) {
      await ensure();
      const n = i == null ? active : Number(i);
      const t = tabs[n];
      if (!t) throw new BrowserError('not_found', `There is no tab ${i}.`);
      if (tabs.length === 1) { await api.open('about:blank'); return { index: 0 }; }
      await cdp.send('Target.closeTarget', { targetId: t.id }).catch(() => {});
      tabs.splice(n, 1);
      attaching.delete(t.id);
      active = Math.min(active, tabs.length - 1);
      await startCast();
      emitState();
      return { index: active };
    },
    /** Asks the browser for a fresh frame now (the panel just opened). */
    async refreshFrame() {
      if (!tab()) return;
      await cdp.send('Page.stopScreencast', {}, tab().sessionId).catch(() => {});
      await startCast();
    },
    /**
     * What the person does in the live panel while they have control: { kind: 'click'|'move'|'wheel'|'key'|'text', x?, y?, dy?, key?, text? }
     * in page CSS pixels. Direct, with no animation.
     */
    async userInput(e = {}) {
      await ensure();
      const x = Math.max(0, Math.min(viewport.w, Number(e.x) || 0));
      const y = Math.max(0, Math.min(viewport.h, Number(e.y) || 0));
      if (e.kind === 'move') { pos = { x, y }; return mouse('mouseMoved', x, y); }
      if (e.kind === 'click') {
        pos = { x, y };
        await mouse('mouseMoved', x, y);
        await mouse('mousePressed', x, y, { button: e.button === 'right' ? 'right' : 'left', clickCount: e.double ? 2 : 1 });
        await mouse('mouseReleased', x, y, { button: e.button === 'right' ? 'right' : 'left', clickCount: e.double ? 2 : 1 });
        return;
      }
      if (e.kind === 'wheel') return mouse('mouseWheel', pos.x, pos.y, { deltaY: Math.max(-3000, Math.min(3000, Number(e.dy) || 0)) });
      if (e.kind === 'key') return key(String(e.key || ''));
      if (e.kind === 'text') return cdp.send('Input.insertText', { text: String(e.text || '').slice(0, 2000) }, tab().sessionId);
      throw new BrowserError('bad_request', 'unknown input');
    },
    /** Blocked requests so far: { total, page }. */
    blockedCount: () => ({ ...blocked }),
    async close() {
      clearTimeout(frameTimer);
      clearTimeout(blockedTimer);
      try { cdp?.close(); } catch { /* closing anyway */ }
      try { proc?.close(); } catch { /* closing anyway */ }
      cdp = null;
      tabs = [];
      active = -1;
      mode = 'idle';
    }
  };
  return api;
}
