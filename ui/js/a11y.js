// Accessibility on the desktop, in Chat and Dev modes: the dyslexia friendly font, high contrast, text size,
// line and letter spacing, reduce motion, a screen reader friendly mode and the ADHD focus mode.
// The choices (ui/js/a11y-core.js) are kept per user: in this browser profile (localStorage) and in the engine
// (a11y.get / a11y.set, <home>/a11y.json), so they follow the person when the app opens on another port.
// Reached from Settings (a section), the Appearance dialog of Chat mode and Ctrl K. Imported once by main.js.
//
// Always on, whatever the settings: skip links, landmark names and a visible keyboard focus.
// Screen reader mode adds: streamed answers are not read token by token; the finished answer is read once
// through a polite live region; buttons that show only an icon get their tooltip as a name; F6 and Shift F6
// move between the big regions (conversations, the conversation, the box to type, the top bar).
import { h, clear } from './dom.js';
import { t, onLocale } from './i18n.js';
import {
  DEFAULTS, FONTS, CONTRASTS, TEXT_SIZES, LINES, LETTERS, MOTIONS, FOCUS_MINUTES,
  normalizePrefs, mergePrefs, isDefault, prefsToDom, highContrastTheme, focusTick, clock
} from './a11y-core.js';

const KEY = 'hivedesk.a11y';
const PREV_THEME = 'hivedesk.a11y.prevTheme';
const doc = () => globalThis.document;
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };

let prefs = normalizePrefs((() => { try { return JSON.parse(get(KEY) || 'null'); } catch { return null; } })());
const listeners = new Set();
/** Hooks the tests (and the boot) can replace: the engine command, the theme engine, the animation tiers. */
export const hooks = {
  command: async (type, data) => (await import('./net.js')).command(type, data, { timeout: 8000 }),
  themes: () => import('../themes/index.js'),
  perf: () => import('./perf.js'),
};

export const current = () => prefs;
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Writes the choices on <html>: data attributes and custom properties (ui/css/a11y.css reads them). */
export function applyDom(p = prefs, root = doc()?.documentElement) {
  if (!root) return;
  const { attrs, vars } = prefsToDom(p);
  for (const [k, v] of Object.entries(attrs)) { if (v == null) root.removeAttribute(k); else root.setAttribute(k, v); }
  for (const [k, v] of Object.entries(vars)) { if (v == null) root.style.removeProperty(k); else root.style.setProperty(k, v); }
}

/* ---------- high contrast through the theme engine ---------- */

async function applyContrast(p, before) {
  if (p.contrast === before?.contrast && before) return;
  let th;
  try { th = await hooks.themes(); } catch { return; }
  if (!th?.applyTheme) return;
  if (p.contrast === 'high') {
    if (!get(PREV_THEME)) put(PREV_THEME, get('hivedesk.theme') || 'null');
    let list = th.themes?.() || [];
    if (!list.length && th.loadThemes) list = await th.loadThemes().catch(() => []);
    const scheme = doc()?.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    const want = list.find((x) => x.id === highContrastTheme(scheme)) || list.find((x) => x.contrast === 'high');
    if (want) th.applyTheme(want);
  } else if (before && before.contrast === 'high') {
    let prev = null;
    try { prev = JSON.parse(get(PREV_THEME) || 'null'); } catch { prev = null; }
    put(PREV_THEME, null);
    if (prev?.mode === 'system' && th.followSystem) th.followSystem(prev.light, prev.dark);
    else if (prev?.theme) th.applyTheme(prev.theme);
    else {
      const list = th.themes?.() || [];
      const base = list.find((x) => x.id === 'mel') || list.find((x) => x.contrast !== 'high');
      if (base) th.applyTheme(base);
    }
  }
}

async function applyMotion(p, before) {
  if (before && p.motion === before.motion) return;
  let perf;
  try { perf = await hooks.perf(); } catch { return; }
  if (!perf?.setOverride) return;
  if (p.motion === 'reduce') perf.setOverride('minimal');
  else if (before?.motion === 'reduce' && perf.info?.().override === 'minimal') perf.setOverride('auto');
}

/** Applies a set of choices to the page and everything that follows them. */
export async function apply(next, before = null) {
  applyDom(next);
  reader.sync(next);
  focus.sync(next, before);
  await Promise.all([applyContrast(next, before), applyMotion(next, before)]);
}

/**
 * Changes some choices, applies and saves them.
 * @param {object} patch  e.g. { font: 'legible' } or { focus: { on: true } }
 */
export async function setPrefs(patch, { save = true } = {}) {
  const before = prefs;
  prefs = mergePrefs(prefs, patch);
  put(KEY, JSON.stringify(prefs));
  for (const fn of listeners) { try { fn(prefs); } catch (err) { console.error(err); } }
  await apply(prefs, before);
  if (save) hooks.command('a11y.set', { prefs }).catch(() => { /* kept in this browser; the engine copy updates next time */ });
  return prefs;
}

export const reset = () => setPrefs({ ...DEFAULTS, focus: { ...DEFAULTS.focus } });

/** Reads the engine copy (the person's choices on this computer) and applies it over the local one. */
export async function syncFromEngine() {
  try {
    const r = await hooks.command('a11y.get', {});
    if (r?.prefs && r.saved) {
      const before = prefs;
      prefs = normalizePrefs(r.prefs);
      put(KEY, JSON.stringify(prefs));
      for (const fn of listeners) { try { fn(prefs); } catch { /* next */ } }
      await apply(prefs, before);
    } else if (!isDefault(prefs)) hooks.command('a11y.set', { prefs }).catch(() => {});
  } catch { /* an engine without the command: this browser's copy is used */ }
}

/* ---------- always on: skip links and landmarks ---------- */

const REGIONS = [
  ['input', '.cx-input, .ask input, .ask textarea'],
  ['thread', '.cx-scroll, .desk'],
  ['side', '.cx-side .cx-list, .cx-side'],
  ['top', '.topbar'],
];

function target(name) {
  const sel = REGIONS.find((r) => r[0] === name)?.[1];
  if (!sel) return null;
  // the first one that is not inside a hidden part (Chat mode hides the desk, Dev mode the chat layer)
  for (const s of sel.split(',')) {
    const el = doc().querySelector(s.trim());
    if (el && !el.closest('[hidden]')) return el;
  }
  return doc().querySelector(sel);
}

function goTo(name) {
  const el = target(name);
  if (!el) return false;
  if (!el.matches('input, textarea, select, button, a[href], [tabindex]')) el.setAttribute('tabindex', '-1');
  el.focus();
  return doc().activeElement === el;
}

/** The skip links at the very start of the page (shown when the keyboard reaches them). */
export function installSkipLinks() {
  const d = doc();
  if (!d?.body || d.querySelector('.a11y-skip')) return;
  const link = (name, key) => h('a', { href: `#${name}`, tx: key, on: { click: (e) => { e.preventDefault(); goTo(name); } } });
  const nav = h('nav', { class: 'a11y-skip', ta: 'a11y.skip.label' }, link('input', 'a11y.skip.input'), link('thread', 'a11y.skip.thread'), link('side', 'a11y.skip.side'));
  d.body.prepend(nav);
}

/** Names and roles of the big regions, so screen readers can jump between them. */
export function labelLandmarks(root = doc()) {
  const set = (sel, attrs) => {
    for (const el of root.querySelectorAll(sel)) for (const [k, v] of Object.entries(attrs)) {
      if (k === 'aria-label') { el.dataset.ta = v; el.setAttribute(k, t(v)); } // data-ta: a live language switch renames it
      else if (!el.hasAttribute(k)) el.setAttribute(k, v);
    }
  };
  set('.topbar', { role: 'banner', 'aria-label': 'a11y.region.top' });
  set('.hdock', { role: 'navigation', 'aria-label': 'a11y.region.dock' });
  set('.cx-side', { role: 'navigation', 'aria-label': 'a11y.region.side' });
  set('.cx-main', { role: 'main', 'aria-label': 'a11y.region.chat' });
  set('.cx-composer', { role: 'form', 'aria-label': 'a11y.region.input' });
  set('.desk', { role: 'main', 'aria-label': 'a11y.region.desk' });
}

/** Buttons and links that show only an icon get their tooltip or title as a name. Returns how many it named. */
export function nameIconButtons(root = doc()) {
  let n = 0;
  for (const el of root.querySelectorAll('button, a[href], [role=button]')) {
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el.textContent || '').trim()) continue;
    const tip = el.dataset.tip ? t(`${el.dataset.tip}.title`) : '';
    const name = el.getAttribute('title') || (tip && tip !== `${el.dataset.tip}.title` ? tip : '');
    if (name) { el.setAttribute('aria-label', name); n++; }
  }
  return n;
}

/* ---------- screen reader mode ---------- */

const reader = (() => {
  let region = null;
  let mo = null;
  let wasBusy = false;
  let on = false;
  const textOf = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

  /** Says a sentence through the polite live region (cleared first so the same text is read again). */
  function say(text) {
    if (!region) return;
    region.textContent = '';
    setTimeout(() => { region.textContent = String(text || '').slice(0, 4000); }, 60);
  }

  function watchChat() {
    const cx = doc().querySelector('.cx');
    const thread = cx?.querySelector('.cx-thread');
    if (!cx || !thread) return;
    const busy = cx.classList.contains('cx-busy');
    if (on) {
      // tokens are not read one by one; the whole answer is read once below
      thread.setAttribute('aria-live', 'off');
      thread.setAttribute('aria-busy', String(busy));
    } else {
      thread.setAttribute('aria-live', 'polite');
      thread.removeAttribute('aria-busy');
    }
    if (on && wasBusy && !busy) {
      const last = [...thread.querySelectorAll('.cx-msg.cx-a')].pop();
      const body = textOf(last?.querySelector('.cx-body')) || textOf(last);
      if (body) say(`${t('a11y.readerAnswer')} ${body}`);
    }
    wasBusy = busy;
  }

  function sync(p) {
    const d = doc();
    if (!d?.body) return;
    on = !!p.reader;
    if (!region) {
      region = h('div', { class: 'a11y-sr a11y-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
      d.body.append(region);
    }
    if (!mo && typeof MutationObserver === 'function') {
      let queued = false;
      mo = new MutationObserver(() => {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          watchChat();
          if (on) { labelLandmarks(); nameIconButtons(); }
        });
      });
      mo.observe(d.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    }
    watchChat();
    labelLandmarks();
    if (on) nameIconButtons();
  }

  return { sync, say, check: watchChat };
})();

export const announce = (text) => reader.say(text);
export const checkChat = () => reader.check();

/** F6 and Shift F6: the next or previous big region. */
export function cycleRegion(back = false) {
  const order = ['side', 'thread', 'input', 'top'];
  const ae = doc().activeElement;
  let i = order.findIndex((n) => { const el = target(n); return el && (el === ae || el.contains(ae)); });
  for (let k = 0; k < order.length; k++) {
    i = (i + (back ? -1 : 1) + order.length) % order.length;
    if (goTo(order[i])) return order[i];
  }
  return null;
}

/* ---------- focus mode (ADHD) ---------- */

const focus = (() => {
  let bar = null;
  let timer = null;
  let start = 0;
  let said = {};
  let msg = '';
  let paused = false;
  let pausedLeft = 0;

  function paint() {
    if (!bar) return;
    const p = prefs.focus;
    const time = bar.querySelector('.a11y-fb-time');
    const m = bar.querySelector('.a11y-fb-msg');
    if (!p.minutes) time.textContent = t('a11y.focus.noTimer');
    else {
      const left = paused ? pausedLeft : focusTick({ start, minutes: p.minutes, now: Date.now(), said }).left;
      time.textContent = t(paused ? 'a11y.focus.paused' : 'a11y.focus.left', { time: clock(left) });
    }
    m.textContent = msg;
    m.hidden = !msg;
    const pb = bar.querySelector('.a11y-fb-pause');
    pb.hidden = !p.minutes;
    pb.textContent = t(paused ? 'a11y.focus.resume' : 'a11y.focus.pause');
  }

  function tick() {
    const p = prefs.focus;
    if (!p.on || paused) return paint();
    const r = focusTick({ start, minutes: p.minutes, now: Date.now(), said });
    if (r.remind && p.reminders) {
      said[r.remind] = true;
      msg = t(r.remind === 'done' ? 'a11y.focus.doneMsg' : 'a11y.focus.halfMsg');
      reader.say(msg);
    } else if (r.remind) said[r.remind] = true;
    paint();
  }

  function build() {
    const d = doc();
    bar = h('div', { class: 'a11y-focusbar', role: 'region', ta: 'a11y.focus.title', hidden: true },
      h('span', { class: 'a11y-fb-name', tx: 'a11y.focus.title' }),
      h('span', { class: 'a11y-fb-time', 'aria-live': 'off' }),
      h('span', { class: 'a11y-fb-msg', role: 'status' }),
      h('button', { type: 'button', class: 'a11y-fb-pause', on: { click: () => togglePause() } }),
      h('button', { type: 'button', class: 'a11y-fb-again', tx: 'a11y.focus.again', on: { click: () => restart() } }),
      h('button', { type: 'button', class: 'a11y-fb-exit', tx: 'a11y.focus.exit', on: { click: () => setPrefs({ focus: { on: false } }) } }));
    d.body.append(bar);
  }

  function togglePause() {
    if (!prefs.focus.minutes) return;
    if (paused) { start = Date.now() - (prefs.focus.minutes * 60000 - pausedLeft); paused = false; }
    else { pausedLeft = focusTick({ start, minutes: prefs.focus.minutes, now: Date.now(), said }).left; paused = true; }
    paint();
  }

  function restart() { start = Date.now(); said = {}; msg = ''; paused = false; paint(); }

  function sync(p, before) {
    const d = doc();
    if (!d?.body) return;
    if (!bar) build();
    const was = !!before?.focus?.on;
    if (p.focus.on) {
      bar.hidden = false;
      if (!was || before?.focus?.minutes !== p.focus.minutes) restart();
      clearInterval(timer);
      timer = setInterval(tick, 1000);
      timer.unref?.();
      if (!was) {
        // one thing at a time: the current chat and the box to type
        const chat = globalThis.hivedeskChat;
        if (chat?.mode?.() === 'dev') chat.setMode('chat');
        setTimeout(() => goTo('input'), 50);
        reader.say(t('a11y.focus.started'));
      }
    } else {
      bar.hidden = true;
      clearInterval(timer);
      timer = null;
      msg = '';
      if (was) reader.say(t('a11y.focus.ended'));
    }
    paint();
  }

  return { sync, restart, togglePause, state: () => ({ start, said: { ...said }, msg, paused }) };
})();

export const focusMode = focus;

/* ---------- settings ---------- */

function select(id, label, desc, options, value, onPick) {
  const sel = h('select', { class: 'input', id, on: { change: (e) => onPick(e.target.value) } },
    options.map(([v, text]) => h('option', { value: String(v), text, selected: String(v) === String(value) })));
  return h('div', { class: 'set-row' }, h('div', { class: 'grow' }, h('label', { for: id }, h('b', { text: label })), desc ? h('span', { text: desc }) : null), sel);
}

function check(id, label, desc, value, onPick) {
  return h('div', { class: 'a11y-check' },
    h('input', { type: 'checkbox', id, checked: !!value, on: { change: (e) => onPick(e.target.checked) } }),
    h('label', { for: id }, h('b', { text: label }), h('br'), h('span', { text: desc })));
}

/** The Accessibility section (Settings window, the Chat mode dialog). */
export function section(ctx) {
  const sec = h('section', { class: 'set-sec set-a11y', 'aria-labelledby': 'set-a11y-h' });
  const render = () => {
    const ae = doc().activeElement;
    const keep = sec.contains(ae) ? ae.id : '';
    const p = prefs;
    clear(sec).append(
      h('h3', { id: 'set-a11y-h', tx: 'a11y.title' }),
      h('p', { class: 'small muted', tx: 'a11y.intro' }),
      h('div', { class: 'a11y-grid' },
        select('a11y-font', t('a11y.font'), t('a11y.fontDesc'), FONTS.map((f) => [f, t(`a11y.font.${f}`)]), p.font, (v) => setPrefs({ font: v })),
        select('a11y-contrast', t('a11y.contrast'), t('a11y.contrastDesc'), CONTRASTS.map((c) => [c, t(`a11y.contrast.${c}`)]), p.contrast, (v) => setPrefs({ contrast: v })),
        select('a11y-text', t('a11y.text'), t('a11y.textDesc'), TEXT_SIZES.map((s) => [s, `${s}%`]), p.text, (v) => setPrefs({ text: Number(v) })),
        select('a11y-line', t('a11y.line'), '', LINES.map((l) => [l, t(`a11y.line.${l}`)]), p.line, (v) => setPrefs({ line: v })),
        select('a11y-letter', t('a11y.letter'), '', LETTERS.map((l) => [l, t(`a11y.letter.${l}`)]), p.letter, (v) => setPrefs({ letter: v })),
        h('p', { class: 'a11y-sample', tx: 'a11y.sample' }),
        select('a11y-motion', t('a11y.motion'), t('a11y.motionDesc'), MOTIONS.map((m) => [m, t(`a11y.motion.${m}`)]), p.motion, (v) => setPrefs({ motion: v })),
        check('a11y-reader', t('a11y.reader'), t('a11y.readerDesc'), p.reader, (v) => setPrefs({ reader: v })),
        h('h4', { tx: 'a11y.focus.title' }),
        check('a11y-focus', t('a11y.focus.on'), t('a11y.focus.desc'), p.focus.on, (v) => setPrefs({ focus: { on: v } })),
        select('a11y-focus-min', t('a11y.focus.timer'), '', FOCUS_MINUTES.map((m) => [m, m ? t('a11y.focus.minutes', { n: m }) : t('a11y.focus.noTimer')]), p.focus.minutes, (v) => setPrefs({ focus: { minutes: Number(v) } })),
        check('a11y-focus-rem', t('a11y.focus.reminders'), t('a11y.focus.remindersDesc'), p.focus.reminders, (v) => setPrefs({ focus: { reminders: v } })),
        h('p', { class: 'small muted', tx: 'a11y.keys' }),
        h('div', { class: 'a11y-foot' },
          isDefault(p) ? null : h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'a11y.reset', on: { click: () => reset() } }))));
    if (keep) doc().getElementById(keep)?.focus();
  };
  render();
  const off1 = onChange(render);
  const off2 = onLocale(render);
  ctx?.onDispose?.(() => { off1(); off2(); });
  return sec;
}

/** The same section as a dialog (Chat mode has no Settings window). */
export async function open() {
  const { openDialog } = await import('./dialog.js');
  const offs = [];
  const sec = section({ onDispose: (fn) => offs.push(fn) });
  return openDialog({ titleKey: 'a11y.title', body: h('div', { class: 'set set-a11y-dlg' }, sec), cls: 'a11y-dlg', onClose: () => offs.forEach((fn) => fn()) });
}

/** The Ctrl K entries (Chat mode too). */
export function paletteEntries(q = '') {
  const group = t('a11y.title');
  const p = prefs;
  const all = [
    { group, label: t('a11y.title'), icon: 'eye', chat: true, run: () => open() },
    { group, label: t(p.focus.on ? 'a11y.pal.focusOff' : 'a11y.pal.focusOn'), icon: 'clock', chat: true, run: () => setPrefs({ focus: { on: !p.focus.on } }) },
    { group, label: t(p.contrast === 'high' ? 'a11y.pal.contrastOff' : 'a11y.pal.contrastOn'), icon: 'eye', chat: true, run: () => setPrefs({ contrast: p.contrast === 'high' ? 'default' : 'high' }) },
    { group, label: t(p.font === 'default' ? 'a11y.pal.fontOn' : 'a11y.pal.fontOff'), icon: 'words', chat: true, run: () => setPrefs({ font: p.font === 'default' ? 'legible' : 'default' }) },
    { group, label: t('a11y.pal.bigger'), icon: 'search', chat: true, run: () => setPrefs({ text: TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, TEXT_SIZES.indexOf(p.text) + 1)] }) },
    { group, label: t('a11y.pal.smaller'), icon: 'search', chat: true, run: () => setPrefs({ text: TEXT_SIZES[Math.max(0, TEXT_SIZES.indexOf(p.text) - 1)] }) },
    { group, label: t(p.reader ? 'a11y.pal.readerOff' : 'a11y.pal.readerOn'), icon: 'mic', chat: true, run: () => setPrefs({ reader: !p.reader }) },
    { group, label: t(p.motion === 'reduce' ? 'a11y.pal.motionOff' : 'a11y.pal.motionOn'), icon: 'sparkle', chat: true, run: () => setPrefs({ motion: p.motion === 'reduce' ? 'system' : 'reduce' }) },
  ];
  const s = String(q).toLowerCase();
  return s ? all.filter((c) => c.label.toLowerCase().includes(s)) : all;
}

/** Keyboard: F6 / Shift F6 between regions, Ctrl Alt F focus mode, Ctrl Alt plus / minus text size. */
export function onKey(e) {
  if (e.key === 'F6' && !e.ctrlKey && !e.altKey) { e.preventDefault(); cycleRegion(e.shiftKey); return true; }
  if (e.ctrlKey && e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); setPrefs({ focus: { on: !prefs.focus.on } }); return true; }
  if (e.ctrlKey && e.altKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); setPrefs({ text: TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, TEXT_SIZES.indexOf(prefs.text) + 1)] }); return true; }
  if (e.ctrlKey && e.altKey && e.key === '-') { e.preventDefault(); setPrefs({ text: TEXT_SIZES[Math.max(0, TEXT_SIZES.indexOf(prefs.text) - 1)] }); return true; }
  return false;
}

let installed = false;
/** Boot (main.js): CSS, the saved choices, skip links, Settings, Ctrl K, keys, then the engine copy. */
export function install({ engine = true } = {}) {
  if (installed || !doc()) return;
  installed = true;
  const d = doc();
  if (!d.querySelector('link[href="/css/a11y.css"]')) d.head.append(h('link', { rel: 'stylesheet', href: '/css/a11y.css' }));
  installSkipLinks();
  apply(prefs, null).catch(() => {});
  (globalThis.hivedeskSettingsSections ||= []).push(section);
  (globalThis.hivedeskPalette ||= []).push(paletteEntries);
  d.addEventListener('keydown', onKey);
  globalThis.hivedeskA11y = { open, set: setPrefs, prefs: current, announce };
  if (engine) syncFromEngine();
}
