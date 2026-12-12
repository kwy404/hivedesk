// A stand-in for Chrome's DevTools endpoint, enough for src/browser/session.js: one or more page targets with
// flat sessions, navigation that really fetches the HTML from the fake site (test/browser/fake-site.js), the
// page's scripts, pictures, style sheets and frames requested through Fetch.requestPaused (so the blocker
// decides, and only what it lets through reaches the site), screencast frames, mouse clicks on links and
// buttons, typed text and Enter in forms (GET and POST really sent), history, and the page functions of
// src/browser/page.js answered from a small model of the page (recognized by their names).

const TINY_JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex').toString('base64');

const attrsOf = (s) => {
  const out = {};
  for (const m of String(s || '').matchAll(/([a-zA-Z-]+)(?:="([^"]*)"|='([^']*)'|=([^\s>]+))?/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
};
const textOf = (html) => String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** A small model of a page: its interactive elements in order, forms, subresources, title and text. */
export function parsePage(html, url) {
  const abs = (u) => { try { return new URL(u, url).href; } catch { return u; } };
  const title = textOf(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '');
  const labels = {};
  for (const m of html.matchAll(/<label\s+for="([^"]+)"[^>]*>([\s\S]*?)<\/label>/gi)) labels[m[1]] = textOf(m[2]);
  const els = [];
  const forms = [];
  const resources = [];
  let form = null;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z]+)([^>]*)>/g)) {
    const [, close, tag0, rest] = m;
    const tag = tag0.toLowerCase();
    const a = attrsOf(rest);
    const after = html.slice(m.index + m[0].length);
    const inner = (end) => textOf(after.slice(0, Math.max(0, after.toLowerCase().indexOf(end))));
    if (tag === 'form') {
      if (close) { form = null; continue; }
      form = { id: forms.length + 1, method: (a.method || 'get').toLowerCase(), action: abs(a.action || url), search: a.role === 'search', fields: [] };
      forms.push(form);
      continue;
    }
    if (close) continue;
    if (tag === 'script' && a.src) resources.push({ url: abs(a.src), type: 'Script' });
    if (tag === 'img' && a.src) resources.push({ url: abs(a.src), type: 'Image' });
    if (tag === 'link' && a.href && /stylesheet/i.test(a.rel || '')) resources.push({ url: abs(a.href), type: 'Stylesheet' });
    if (tag === 'iframe' && a.src) resources.push({ url: abs(a.src), type: 'Document', frame: true });
    const el = (x) => { const e = { tag, form, ...x }; els.push(e); if (form) form.fields.push(e); return e; };
    if (tag === 'a' && a.href) el({ href: abs(a.href), label: a['aria-label'] || inner('</a>') });
    if (tag === 'button') el({ type: a.type || 'submit', label: a['aria-label'] || inner('</button>') });
    if (tag === 'textarea') el({ name: a.name, label: a['aria-label'] || labels[a.id] || a.placeholder || a.name, value: '' });
    if (tag === 'input') {
      const type = (a.type || 'text').toLowerCase();
      if (type === 'hidden') { if (form) form.fields.push({ tag, type, name: a.name, value: a.value || '', hidden: true }); continue; }
      el({ type, name: a.name, label: a['aria-label'] || labels[a.id] || a.placeholder || a.name, value: a.value || '' });
    }
  }
  els.forEach((e, i) => { e.box = { x: 20, y: 10 + i * 40, w: 220, h: 30 }; });
  return { url, title, els, forms, resources, text: textOf(html.replace(/<head>[\s\S]*?<\/head>/i, '')) };
}

/**
 * The fake endpoint. Hand `find`, `launch` and `connect` to createBrowserSession.
 * @param {{ fetchImpl?: typeof fetch, viewport?: { w: number, h: number }, frame?: string }} [o] frame: the base64 picture every screencast frame carries
 */
export function createFakeChrome(o = {}) {
  const FRAME = o.frame || TINY_JPEG;
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  const vp = o.viewport || { w: 1280, h: 800 };
  const log = { commands: [], blocked: [], loaded: [], navigations: [] };
  const pages = new Map(); // targetId -> page state
  const bySession = new Map();
  let conn = null;
  let seq = 0;
  let reqSeq = 0;
  const waiting = new Map();

  const emit = (method, params, sessionId) => setImmediate(() => conn?._deliver(JSON.stringify(sessionId ? { method, params, sessionId } : { method, params })));

  function newPage(url = 'about:blank') {
    const id = `T${++seq}`;
    const p = { id, sessionId: null, url, title: '', model: parsePage('', url), history: [], at: -1, ready: 'complete', casting: false, fetch: false, focus: null, replace: false, scrollY: 0, ids: new Map() };
    pages.set(id, p);
    return p;
  }
  newPage();

  /** Asks the blocker about one request (when Fetch is on); resolves true when it may go. */
  function pause(p, url, resourceType, frameId) {
    if (!p.fetch) return Promise.resolve(true);
    const requestId = `r${++reqSeq}`;
    return new Promise((resolve) => {
      waiting.set(requestId, { resolve, url });
      emit('Fetch.requestPaused', { requestId, request: { url, method: 'GET' }, resourceType, frameId: frameId || p.id }, p.sessionId);
    });
  }

  async function load(p, url, { push = true, method = 'GET', body } = {}) {
    p.ready = 'loading';
    log.navigations.push(url);
    try {
      if (!/^https?:/.test(url)) {
        p.url = url; p.title = ''; p.model = parsePage('', url);
      } else {
        if (!(await pause(p, url, 'Document', p.id))) { p.ready = 'complete'; return; }
        const res = await fetchImpl(url, method === 'POST' ? { method, body, headers: { 'content-type': 'application/x-www-form-urlencoded' } } : {});
        const html = await res.text();
        p.url = url;
        p.model = parsePage(html, url);
        p.title = p.model.title;
        p.ids = new Map();
        p.scrollY = 0;
        emit('Page.frameNavigated', { frame: { id: p.id, url } }, p.sessionId);
        emit('Target.targetInfoChanged', { targetInfo: { targetId: p.id, type: 'page', url, title: p.title } });
        await Promise.all(p.model.resources.map(async (r) => {
          const ok = await pause(p, r.url, r.type, r.frame ? `F${++reqSeq}` : p.id);
          if (!ok) { log.blocked.push(r.url); return; }
          log.loaded.push(r.url);
          if (r.url.startsWith('http://127.0.0.1')) { try { await (await fetchImpl(r.url)).arrayBuffer(); } catch { /* the page goes on */ } }
        }));
      }
      if (push) { p.history = p.history.slice(0, p.at + 1); p.history.push(url); p.at = p.history.length - 1; }
    } finally {
      p.ready = 'complete';
      if (p.casting) emit('Page.screencastFrame', { data: FRAME, sessionId: ++reqSeq, metadata: { deviceWidth: vp.w, deviceHeight: vp.h } }, p.sessionId);
    }
  }

  function submit(p, form) {
    if (!form) return;
    const params = new URLSearchParams();
    for (const f of form.fields) if (f.name && f.tag !== 'button') params.append(f.name, f.value || '');
    if (form.method === 'post') load(p, form.action, { method: 'POST', body: params.toString() });
    else load(p, `${form.action.split('?')[0]}?${params}`);
  }

  // The page functions of src/browser/page.js, on the model.
  const pageFns = {
    hdSnapshot(p) {
      p.ids = new Map();
      const elements = p.model.els.map((e, i) => {
        const id = i + 1;
        p.ids.set(id, e);
        const box = { ...e.box, y: e.box.y - p.scrollY };
        const item = { id, tag: e.tag, label: e.label || '', box, visible: box.y + box.h > 0 && box.y < vp.h };
        if (e.type && e.tag !== 'a') item.type = e.type;
        if (e.href) item.href = e.href;
        if (e.tag !== 'button' && e.type !== 'submit' && e.type !== 'password' && e.tag !== 'a') item.value = e.value || '';
        if (e.type === 'password') { item.password = true; item.filled = !!e.value; }
        if (e.form) { item.form = e.form.id; if (e.tag === 'button' && e.type === 'submit') item.submit = true; }
        return item;
      });
      const forms = p.model.forms.map((f) => ({ id: f.id, method: f.method, action: f.action, search: f.search, password: f.fields.some((x) => x.type === 'password'), fields: f.fields.filter((x) => x.tag !== 'button' && !x.hidden).length }));
      const walls = [];
      if (p.model.els.some((e) => e.type === 'password') && /login|sign/i.test(`${p.url} ${p.title}`)) walls.push('login');
      return { url: p.url, title: p.title, viewport: { w: vp.w, h: vp.h, scrollY: p.scrollY, scrollH: 2000 }, elements, forms, tables: 0, text: p.model.text, walls };
    },
    hdBox(p, a) {
      const e = p.ids.get(Number(a.id));
      return e ? { ...e.box, y: e.box.y - p.scrollY, label: e.label || '', tag: e.tag, type: e.type || '' } : null;
    },
    hdFocus(p, a) {
      const e = p.ids.get(Number(a.id));
      if (!e) return false;
      p.focus = e;
      p.replace = !a.append;
      return true;
    },
    hdSelect() { return false; },
    hdText(p, a) { return { url: p.url, title: p.title, text: p.model.text.slice(0, a?.max || 20000), truncated: false }; },
    hdTables() { return []; }
  };

  function at(p, x, y) {
    return p.model.els.find((e) => x >= e.box.x && x <= e.box.x + e.box.w && y + p.scrollY >= e.box.y && y + p.scrollY <= e.box.y + e.box.h) || null;
  }

  async function handle(msg) {
    const { id, method, params = {}, sessionId } = msg;
    log.commands.push(method);
    const p = sessionId ? bySession.get(sessionId) : null;
    const reply = (result) => conn?._deliver(JSON.stringify({ id, result: result || {}, ...(sessionId ? { sessionId } : {}) }));
    const error = (message) => conn?._deliver(JSON.stringify({ id, error: { message } }));
    switch (method) {
      case 'Target.getTargets': return reply({ targetInfos: [...pages.values()].map((x) => ({ targetId: x.id, type: 'page', url: x.url, title: x.title })) });
      case 'Target.attachToTarget': {
        const t = pages.get(params.targetId);
        if (!t) return error('no target');
        t.sessionId = `S${t.id}`;
        bySession.set(t.sessionId, t);
        return reply({ sessionId: t.sessionId });
      }
      case 'Target.createTarget': { const t = newPage(params.url); reply({ targetId: t.id }); if (/^https?:/.test(params.url || '')) setTimeout(() => load(t, params.url), 5); return undefined; }
      case 'Target.closeTarget': pages.delete(params.targetId); return reply({ success: true });
      case 'Fetch.enable': if (p) p.fetch = true; return reply();
      case 'Fetch.disable': if (p) p.fetch = false; return reply();
      case 'Fetch.continueRequest':
      case 'Fetch.failRequest': {
        const w = waiting.get(params.requestId);
        waiting.delete(params.requestId);
        reply();
        w?.resolve(method === 'Fetch.continueRequest');
        return undefined;
      }
      case 'Page.startScreencast':
        if (p) { p.casting = true; emit('Page.screencastFrame', { data: FRAME, sessionId: ++reqSeq, metadata: { deviceWidth: vp.w, deviceHeight: vp.h } }, p.sessionId); }
        return reply();
      case 'Page.stopScreencast': if (p) p.casting = false; return reply();
      case 'Page.navigate': {
        reply({ frameId: p.id, loaderId: `L${++seq}` });
        load(p, params.url);
        return undefined;
      }
      case 'Page.getNavigationHistory': return reply({ currentIndex: p.at, entries: p.history.map((u, i) => ({ id: i, url: u })) });
      case 'Page.navigateToHistoryEntry': { p.at = params.entryId; reply(); load(p, p.history[p.at], { push: false }); return undefined; }
      case 'Runtime.evaluate': {
        const ex = String(params.expression || '');
        if (ex === 'document.readyState') return reply({ result: { value: p.ready } });
        if (ex.startsWith('JSON.stringify([location.href')) return reply({ result: { value: JSON.stringify([p.url, p.title]) } });
        const name = /^\(function (\w+)\(/.exec(ex)?.[1];
        const fn = name && pageFns[name];
        if (!fn) return reply({ exceptionDetails: { text: `fake page cannot run ${name || ex.slice(0, 40)}` } });
        const argText = ex.slice(ex.lastIndexOf('})(') + 3, -1);
        let arg = {};
        try { arg = JSON.parse(argText); } catch { /* none */ }
        return reply({ result: { value: fn(p, arg) } });
      }
      case 'Input.dispatchMouseEvent': {
        reply();
        if (params.type === 'mouseWheel') { p.scrollY = Math.max(0, p.scrollY + (params.deltaY || 0)); return undefined; }
        if (params.type !== 'mouseReleased') return undefined;
        const e = at(p, params.x, params.y);
        if (!e) return undefined;
        if (e.tag === 'a') load(p, e.href);
        else if (e.tag === 'button' && e.type === 'submit') submit(p, e.form);
        else { p.focus = e; p.replace = false; }
        return undefined;
      }
      case 'Input.insertText': {
        if (p.focus) { if (p.replace) { p.focus.value = ''; p.replace = false; } p.focus.value = (p.focus.value || '') + params.text; }
        return reply();
      }
      case 'Input.dispatchKeyEvent': {
        reply();
        if (params.type !== 'keyUp' && params.key === 'Enter' && p.focus?.form) submit(p, p.focus.form);
        if (params.type !== 'keyUp' && params.key === 'Backspace' && p.focus) p.focus.value = String(p.focus.value || '').slice(0, -1);
        return undefined;
      }
      default: return reply();
    }
  }

  return {
    log,
    pages,
    find: () => ({ exe: 'fake-chrome', source: 'installed' }),
    launch: async () => ({ wsUrl: 'ws://fake/devtools/browser/1', close() {} }),
    connect: async () => {
      const handlers = { message: [], close: [], error: [] };
      conn = {
        on(ev, fn) { (handlers[ev] ||= []).push(fn); },
        send(text) { setImmediate(() => handle(JSON.parse(text)).catch(() => {})); },
        close() { const c = conn; conn = null; setImmediate(() => { for (const fn of handlers.close) fn(); }); return c; },
        _deliver(text) { for (const fn of handlers.message) fn(text); }
      };
      return conn;
    }
  };
}
