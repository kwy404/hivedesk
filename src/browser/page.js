// Functions that run inside the page (sent with Runtime.evaluate, so each one is self-contained: no imports,
// no outside variables). They number the things a person can use (links, buttons, fields), measure where
// they are, read the visible text and the tables, and spot walls the agent must never try to pass
// (CAPTCHA, a code sent to a phone, a login page).
//
// pageCall(fn, arg) builds the expression; the fake CDP endpoint of the tests recognizes the function name.

/* eslint-disable no-undef */

/**
 * Numbers the visible interactive elements (data-hd-id) and returns them with boxes in CSS pixels of the
 * viewport, plus the page text and the walls.
 * @param {{ maxElements?: number, maxText?: number }} o
 */
export function hdSnapshot(o) {
  const maxEl = (o && o.maxElements) || 120;
  const maxText = (o && o.maxText) || 6000;
  const vw = innerWidth;
  const vh = innerHeight;
  const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 80);
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[contenteditable=true],[onclick]';
  const out = [];
  let n = 0;
  const labelOf = (el) => {
    const id = el.getAttribute('id');
    let l = el.getAttribute('aria-label') || '';
    if (!l && id) { const f = document.querySelector('label[for="' + CSS.escape(id) + '"]'); if (f) l = f.innerText; }
    if (!l && el.closest('label')) l = el.closest('label').innerText;
    if (!l) l = el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || '';
    if (!l && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role'))) l = el.innerText || el.textContent;
    if (!l && el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type)) l = el.value;
    if (!l && el.querySelector) { const img = el.querySelector('img[alt]'); if (img) l = img.alt; }
    if (!l) l = el.getAttribute('name') || '';
    return clean(l);
  };
  for (const el of document.querySelectorAll(sel)) {
    if (out.length >= maxEl) break;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
    if (r.bottom < -vh || r.top > vh * 3) continue;
    const id = ++n;
    el.setAttribute('data-hd-id', String(id));
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const form = el.form || el.closest('form');
    const item = { id, tag, label: labelOf(el), box: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, visible: r.bottom > 0 && r.top < vh };
    if (type) item.type = type;
    const role = el.getAttribute('role');
    if (role) item.role = role;
    if (tag === 'a') item.href = el.href;
    if (tag === 'a' && el.hasAttribute('download')) item.download = true;
    if ('value' in el && tag !== 'button' && type !== 'submit' && type !== 'password') item.value = clean(el.value, 120);
    if (type === 'password') { item.password = true; item.filled = !!el.value; }
    if (type === 'checkbox' || type === 'radio') item.checked = !!el.checked;
    if (el.disabled) item.disabled = true;
    if (tag === 'select') item.options = Array.from(el.options).slice(0, 30).map((x) => clean(x.text, 40));
    if (form) {
      if (!form.hasAttribute('data-hd-form')) form.setAttribute('data-hd-form', String(id));
      item.form = Number(form.getAttribute('data-hd-form'));
      if ((tag === 'button' && (el.type || 'submit') === 'submit') || (tag === 'input' && (type === 'submit' || type === 'image'))) item.submit = true;
    }
    out.push(item);
  }
  const forms = Array.from(document.querySelectorAll('form[data-hd-form]')).map((f) => {
    const fields = Array.from(f.elements || []).filter((x) => x.tagName !== 'BUTTON' && !/^(hidden|submit|button|image|reset)$/i.test(x.type || ''));
    return {
      id: Number(f.getAttribute('data-hd-form')),
      method: (f.getAttribute('method') || 'get').toLowerCase(),
      action: f.action || '',
      search: f.getAttribute('role') === 'search' || !!f.closest('[role=search]') || (fields.length <= 2 && fields.some((x) => /^(search)$/i.test(x.type) || /^(q|query|search|s|busca|k)$/i.test(x.name || ''))),
      password: fields.some((x) => x.type === 'password'),
      fields: fields.length
    };
  });
  const body = document.body ? document.body.innerText : '';
  const low = (document.title + ' ' + body.slice(0, 4000)).toLowerCase();
  const frames = Array.from(document.querySelectorAll('iframe')).map((f) => f.src || '').join(' ');
  const walls = [];
  if (/recaptcha|hcaptcha|challenges\.cloudflare|turnstile|arkoselabs|funcaptcha|geetest/i.test(frames) || document.querySelector('.g-recaptcha,.h-captcha,.cf-turnstile,[data-sitekey]') ||
    /\b(captcha|i'?m not a robot|n[aã]o sou um rob[oô]|verify you are (a )?human|verifique que voc[eê] [eé] humano|unusual traffic|tr[aá]fego incomum)\b/.test(low)) walls.push('captcha');
  if (document.querySelector('input[autocomplete="one-time-code"]') ||
    /\b(two.?factor|2fa|verification code|c[oó]digo de verifica[cç][aã]o|enter the code|digite o c[oó]digo|authenticator app|c[oó]digo enviado|code we sent|one.?time (pass)?code)\b/.test(low)) walls.push('two_factor');
  const pw = Array.from(document.querySelectorAll('input[type=password]')).filter((x) => x.getBoundingClientRect().width > 1);
  // A login wall: a password field on a page that is mostly a login form (not a small box in a site's header).
  if (pw.length && (out.length < 30 || /log-?in|sign-?in|signin|entrar|auth|account|conta/i.test(location.pathname + ' ' + document.title))) walls.push('login');
  return {
    url: location.href,
    title: document.title,
    viewport: { w: vw, h: vh, scrollY: Math.round(scrollY), scrollH: document.documentElement.scrollHeight },
    elements: out,
    forms,
    tables: document.querySelectorAll('table').length,
    text: clean(body, maxText),
    walls
  };
}

/** Scrolls an element into view when needed and returns its box (CSS pixels of the viewport). */
export function hdBox(o) {
  const el = document.querySelector('[data-hd-id="' + o.id + '"]');
  if (!el) return null;
  let r = el.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    r = el.getBoundingClientRect();
  }
  const label = String(el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || el.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), label, tag: el.tagName.toLowerCase(), type: (el.getAttribute('type') || '').toLowerCase() };
}

/** Focuses a field and selects what is in it, so typing replaces it (o.append keeps it). */
export function hdFocus(o) {
  const el = document.querySelector('[data-hd-id="' + o.id + '"]');
  if (!el) return false;
  el.focus();
  if (!o.append) {
    if ('select' in el && typeof el.select === 'function') el.select();
    else if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  } else if ('setSelectionRange' in el) { try { const n = el.value.length; el.setSelectionRange(n, n); } catch (e) { /* not a text field */ } }
  return true;
}

/** Picks an option of a select (by its text or value) or sets a checkbox. */
export function hdSelect(o) {
  const el = document.querySelector('[data-hd-id="' + o.id + '"]');
  if (!el) return false;
  if (el.tagName === 'SELECT') {
    const want = String(o.value).toLowerCase();
    const opt = Array.from(el.options).find((x) => x.text.trim().toLowerCase() === want || x.value.toLowerCase() === want) ||
      Array.from(el.options).find((x) => x.text.toLowerCase().includes(want));
    if (!opt) return false;
    el.value = opt.value;
  } else if (el.type === 'checkbox' || el.type === 'radio') {
    el.checked = o.value === true || /^(true|yes|sim|1|on)$/i.test(String(o.value));
  } else return false;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/** The readable text of the page (the main part when there is one). */
export function hdText(o) {
  const main = document.querySelector('main,article,[role=main]') || document.body;
  const t = String((main && main.innerText) || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return { url: location.href, title: document.title, text: t.slice(0, (o && o.max) || 20000), truncated: t.length > ((o && o.max) || 20000) };
}

/** Every table as rows: { caption, headers, rows } (at most o.maxRows rows each). */
export function hdTables(o) {
  const max = (o && o.maxRows) || 200;
  const cell = (c) => String(c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim();
  return Array.from(document.querySelectorAll('table')).slice(0, 20).map((t) => {
    const trs = Array.from(t.rows || []);
    let headers = [];
    const head = t.tHead && t.tHead.rows[0];
    if (head) headers = Array.from(head.cells).map(cell);
    else if (trs[0] && Array.from(trs[0].cells).every((c) => c.tagName === 'TH')) headers = Array.from(trs[0].cells).map(cell);
    const body = trs.filter((r) => !(head && r.parentElement === t.tHead) && !(headers.length && r === trs[0] && !head));
    return { caption: t.caption ? cell(t.caption) : '', headers, rows: body.slice(0, max).map((r) => Array.from(r.cells).map(cell)) };
  });
}

/**
 * The expression that calls a page function with one JSON argument.
 * @param {Function} fn one of the functions above
 * @param {object} [arg]
 */
export function pageCall(fn, arg = {}) {
  return `(${fn.toString()})(${JSON.stringify(arg)})`;
}
