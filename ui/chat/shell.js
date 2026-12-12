// The desktop side of Chat mode: the always visible Chat | Dev switch in the top bar, the first run choice
// ("what do you want to do?"), the chat layer over the desk, and the features the chat reaches on this
// computer (files, images, screen, live mode, the model setup). Each mode keeps its own state: the desk
// windows stay as they were while the chat is open, and the chat keeps its conversations.
import { h } from '../js/dom.js';
import { t, onLocale } from '../js/i18n.js';
import { ui, rev } from '../js/store.js';
import { brainInfo } from '../js/brainstate.js';
import { highlight } from '../js/highlight.js';
import * as act from '../js/actions.js';
import * as wm from '../js/wm.js';
import { mountChat } from './app.js';
import { createEngineBackend } from './backend.js';
import { ic } from './icons.js';
import { orbEl } from '../js/orb.js';
import { installContinuity } from './continuity-desktop.js';

const V = window.V;
const root = document.documentElement;
const PROFILES = ['everyday', 'study', 'dev', 'all'];
const MODE_KEY = 'hivedesk.mode';
const PROFILE_KEY = 'hivedesk.profile';

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export const profile = () => (PROFILES.includes(get(PROFILE_KEY)) ? get(PROFILE_KEY) : 'all');
export const mode = () => root.dataset.appMode || 'chat';

/** The mode a profile starts in. */
export const defaultMode = (p) => (p === 'dev' ? 'dev' : 'chat');

let chat = null;
let feats = null;
let layer = null;
let switchEl = null;
const listeners = new Set();
export const onMode = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function setMode(next, { save = true } = {}) {
  const m = next === 'dev' ? 'dev' : 'chat';
  root.dataset.appMode = m;
  document.querySelector('.app')?.setAttribute('data-mode', m);
  if (save) set(MODE_KEY, m);
  for (const b of switchEl?.querySelectorAll('button') || []) b.setAttribute('aria-selected', String(b.dataset.mode === m));
  if (m === 'chat') { layer?.removeAttribute('hidden'); requestAnimationFrame(() => chat?.focus()); }
  else layer?.setAttribute('hidden', '');
  for (const fn of listeners) { try { fn(m); } catch { /* a listener must not break the switch */ } }
}

/** The switch in the top bar: two segments, one click, Ctrl+Shift+M toggles. */
function modeSwitch() {
  const seg = (m) => h('button', { type: 'button', role: 'tab', dataset: { mode: m }, 'aria-selected': String(mode() === m), on: { click: () => setMode(m) } }, ic(m === 'chat' ? 'spark' : 'code'), h('span', { tx: `mode.${m}` }));
  switchEl = h('div', { class: 'mode-switch', role: 'tablist', ta: 'mode.label', title: `${t('mode.label')} (Ctrl Shift M)` }, seg('chat'), seg('dev'));
  return switchEl;
}

/** The chat's status line from the brain status of the engine. */
function chatStatus() {
  const bi = brainInfo();
  const s = { ready: bi.key === 'ready', label: bi.key === 'ready' ? bi.label : bi.label, detail: bi.detail, progress: bi.progress };
  if (bi.key === 'needs_download') s.action = { label: t('cx.model.download'), run: () => act.startDownload() };
  else if (bi.key === 'error' || bi.key === 'none' || bi.key === 'runtime-failed') s.action = { label: t('cx.model.setup'), run: openModels };
  return s;
}

function openModels() {
  if (window.hivedeskModels?.open) { window.hivedeskModels.open(); return; }
  setMode('dev');
  wm.open('settings');
}

/** Lazy feature loaders: a feature whose module is missing just does not show in the tools menu. */
async function load(path) {
  try { return await import(path); } catch (err) { console.warn('[hivedesk] chat feature not available', path, err?.message); return null; }
}

function features() {
  return {
    model: openModels,
    dictate: dictate,
  };
}

/** Voice to text for the composer: the local speech engine (whisper) when installed, else the browser's. */
async function dictate({ lang }) {
  const v = await load('/chat/dictate.js');
  if (!v) throw new Error(t('cx.micFailed'));
  return v.dictate({ lang });
}

/** Code tools in the chat belong to the profiles that program: Programming and Everything. */
export const showsDevTools = (p = profile()) => p === 'dev' || p === 'all';

/**
 * Changes the profile later (Settings): saves it, moves to the profile's mode and repaints the chat home.
 * @param {string} p everyday | study | dev | all
 */
export function setProfile(p) {
  if (!PROFILES.includes(p)) return profile();
  set(PROFILE_KEY, p);
  setMode(defaultMode(p));
  chat?.refresh?.();
  for (const fn of profileListeners) { try { fn(p); } catch { /* a listener must not break the change */ } }
  return p;
}
const profileListeners = new Set();
export const onProfile = (fn) => { profileListeners.add(fn); return () => profileListeners.delete(fn); };

/** The first run choice. Resolves with the profile. */
export function chooseProfile({ force = false } = {}) {
  if (!force && PROFILES.includes(get(PROFILE_KEY))) return Promise.resolve(profile());
  return new Promise((resolve) => {
    const pick = (p) => {
      set(MODE_KEY, defaultMode(p));
      scrim.classList.add('out');
      setTimeout(() => scrim.remove(), 220);
      setProfile(p);
      if (p !== 'study') import('/chirp/social/adult.js').then((m) => m.askAdultOnboarding({ profile: p })).catch(() => {});
      // Choosing is the acceptance of the terms of use and privacy named in the notice below the cards.
      import('/legal/index.js').then((m) => m.accept('first-run')).catch(() => {});
      resolve(p);
    };
    const card = (p, icon) => h('button', { type: 'button', class: 'ob-card', dataset: { p }, on: { click: () => pick(p) } },
      h('span', { class: 'ob-ic' }, ic(icon)), h('span', { class: 'ob-t', tx: `ob.${p}.title` }), h('span', { class: 'ob-d', tx: `ob.${p}.text` }));
    const scrim = h('div', { class: 'ob-scrim', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ob-h' },
      h('div', { class: 'ob' },
        h('div', { class: 'ob-mark' }, orbEl({ size: 56 })),
        h('h1', { id: 'ob-h', tx: 'ob.title' }),
        h('p', { class: 'ob-sub', tx: 'ob.sub' }),
        h('div', { class: 'ob-grid' }, card('everyday', 'spark'), card('study', 'book'), card('dev', 'code'), card('all', 'tools')),
        h('p', { class: 'ob-foot', tx: 'ob.foot' }),
        h('p', { class: 'ob-legal' }, h('span', { tx: 'legal.ob.notice' }), ' ',
          h('button', { type: 'button', class: 'ob-link', tx: 'legal.ob.read', on: { click: () => import('/legal/index.js').then((m) => m.openLegal()) } }))));
    import('/legal/index.js').then((m) => m.ensureStyles()).catch(() => {});
    document.body.append(scrim);
    requestAnimationFrame(() => scrim.classList.add('on'));
    scrim.querySelector('.ob-card')?.focus();
    scrim.addEventListener('keydown', (e) => {
      const cards = [...scrim.querySelectorAll('.ob-card')];
      const i = cards.indexOf(document.activeElement);
      if (['ArrowRight', 'ArrowDown'].includes(e.key)) { e.preventDefault(); cards[(i + 1) % cards.length].focus(); }
      if (['ArrowLeft', 'ArrowUp'].includes(e.key)) { e.preventDefault(); cards[(i + cards.length - 1) % cards.length].focus(); }
    });
  });
}

/**
 * Installs Chat mode in the desktop. Called by main.js once the shell exists.
 * @param {{ app: HTMLElement, bar: HTMLElement }} o
 */
export function install(o) {
  const firstRun = !PROFILES.includes(get(PROFILE_KEY));
  const saved = get(MODE_KEY);
  root.dataset.appMode = saved === 'dev' || saved === 'chat' ? saved : defaultMode(profile());
  o.app.setAttribute('data-mode', root.dataset.appMode);
  const brand = o.bar.querySelector('.brand')?.parentElement;
  if (brand) brand.after(modeSwitch()); else o.bar.prepend(modeSwitch());

  layer = h('main', { class: 'chat-layer', 'aria-label': t('mode.chat') });
  o.app.querySelector('.desk')?.after(layer);
  const statusFns = new Set();
  chat = mountChat({
    root: layer,
    backend: createEngineBackend(),
    mode: 'desktop',
    // read at each paint: the code tools follow the profile picked in the first run or in Settings
    get devFeatures() { return showsDevTools(); },
    profile,
    features: (feats = features()),
    highlight: (code, lang) => highlight(code, `x.${lang || 'txt'}`),
    status: chatStatus,
    onStatus: (fn) => { statusFns.add(fn); return () => statusFns.delete(fn); },
  });
  if (V) V.effect(() => { void rev.brain; void ui.connection; void ui.hello; for (const fn of statusFns) fn(); });
  onLocale(() => { switchEl?.setAttribute('aria-label', t('mode.label')); layer.setAttribute('aria-label', t('mode.chat')); });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'M' || e.key === 'm')) { e.preventDefault(); setMode(mode() === 'chat' ? 'dev' : 'chat'); }
  });
  setMode(root.dataset.appMode, { save: false });
  if (firstRun) chooseProfile();
  window.hivedeskChat = { chat, setMode, mode, onMode, profile, setProfile, onProfile, chooseProfile: () => chooseProfile({ force: true }), addFeatures };
  // Chats, settings and files shared with the paired phone (no cloud): starts once a phone is paired.
  try { installContinuity({ chat, addFeatures }); } catch (err) { console.warn('[hivedesk] continuity', err?.message); }
  return chat;
}

/** Lets other modules add chat features (files, images, screen, live, control) after they load. */
export function addFeatures(map) {
  if (!feats) return;
  const prev = feats.route;
  Object.assign(feats, map);
  // several modules may take a message first (pictures, a pasted git link): each gets its turn
  if (map.route && prev && prev !== map.route) { const next = map.route; feats.route = async (a) => (await next(a)) || prev(a); }
}
