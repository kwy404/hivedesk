// @vitest-environment happy-dom
// Accessibility settings (ui/js/a11y.js, ui/js/a11y-core.js, src/a11y/plugin.js): the choices become classes and
// variables on <html>, high contrast switches to the AAA theme and back, reduce motion pins the animation tier,
// focus mode shows only the chat with a timer and gentle reminders, screen reader mode reads a finished answer
// once, and the main controls of the chat are reachable by keyboard with a name. When the owner's a11ymedic
// package is present (A11YMEDIC=<path to its dist/index.js>, or installed), it audits the chat and the settings.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizePrefs, mergePrefs, prefsToDom, focusTick, clock, textSize, DEFAULTS, isDefault } from '../../ui/js/a11y-core.js';
import { createA11yStore } from '../../src/a11y/plugin.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8'));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

let A;
const commands = [];
const themeCalls = [];
const perfCalls = [];
let override = 'auto';
const THEMES = [{ id: 'mel', scheme: 'dark' }, { id: 'alto-contraste', scheme: 'dark', contrast: 'high' }, { id: 'alto-contraste-claro', scheme: 'light', contrast: 'high' }];

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m) return new Response(fs.readFileSync(path.join(ROOT, 'i18n', `${m[1]}.json`), 'utf8'), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  A = await import('../../ui/js/a11y.js');
  A.hooks.command = async (type, data) => { commands.push([type, data]); return type === 'a11y.get' ? { prefs: DEFAULTS, saved: false } : { prefs: data?.prefs }; };
  A.hooks.themes = async () => ({
    themes: () => THEMES,
    applyTheme: (th) => { themeCalls.push(th.id); localStorage.setItem('hivedesk.theme', JSON.stringify({ mode: 'theme', theme: th })); return true; },
    followSystem: (l, d) => themeCalls.push(`system:${l}/${d}`),
  });
  A.hooks.perf = async () => ({ setOverride: (v) => { perfCalls.push(v); override = v; }, info: () => ({ override }) });
});

beforeEach(async () => {
  await A.reset();
  commands.length = 0;
  themeCalls.length = 0;
  perfCalls.length = 0;
});

describe('choices (a11y-core)', () => {
  it('normalizes anything into a valid set', () => {
    expect(normalizePrefs(null)).toEqual(normalizePrefs(DEFAULTS));
    const p = normalizePrefs({ font: 'comic', contrast: 'high', text: 160, line: 'loose', letter: 'x', motion: 'reduce', reader: 'yes', focus: { on: true, minutes: 7 }, evil: 1 });
    expect(p).toEqual({ font: 'default', contrast: 'high', text: 150, line: 'loose', letter: 'default', motion: 'reduce', reader: false, focus: { on: true, minutes: 25, reminders: true } });
    expect(textSize(199)).toBe(200);
    expect(mergePrefs({ focus: { on: true, minutes: 10 } }, { focus: { reminders: false } }).focus).toEqual({ on: true, minutes: 10, reminders: false });
    expect(isDefault({})).toBe(true);
    expect(isDefault({ text: 125 })).toBe(false);
  });

  it('turns choices into attributes and variables', () => {
    const { attrs, vars } = prefsToDom({ font: 'dyslexic', text: 125, line: 'relaxed', reader: true, focus: { on: true } });
    expect(attrs['data-a11y-font']).toBe('dyslexic');
    expect(attrs['data-a11y-text']).toBe('125');
    expect(attrs['data-a11y-spacing']).toBe('on');
    expect(attrs['data-a11y-reader']).toBe('on');
    expect(attrs['data-a11y-focus']).toBe('on');
    expect(attrs['data-a11y-contrast']).toBeNull();
    expect(vars['--a11y-zoom']).toBe('1.25');
    expect(vars['--a11y-line']).toBe('1.6');
    // the dyslexia font widens letters even when the letter spacing stays standard
    expect(vars['--a11y-letter']).toBe('0.05em');
  });

  it('the focus timer says halfway once and done once', () => {
    const start = 0;
    expect(focusTick({ start, minutes: 0, now: 5 })).toEqual({ left: null, phase: 'none', remind: null });
    expect(focusTick({ start, minutes: 10, now: 60000 }).remind).toBeNull();
    expect(focusTick({ start, minutes: 10, now: 5 * 60000 }).remind).toBe('half');
    expect(focusTick({ start, minutes: 10, now: 6 * 60000, said: { half: true } }).remind).toBeNull();
    expect(focusTick({ start, minutes: 10, now: 11 * 60000, said: { half: true } }).remind).toBe('done');
    expect(focusTick({ start, minutes: 10, now: 12 * 60000, said: { half: true, done: true } }).remind).toBeNull();
    expect(clock(61000)).toBe('01:01');
  });
});

describe('settings applied to the page', () => {
  it('sets the classes and variables on <html> and saves them in this browser and in the engine', async () => {
    const html = document.documentElement;
    await A.setPrefs({ font: 'legible', text: 150, letter: 'wider', line: 'loose' });
    expect(html.getAttribute('data-a11y-font')).toBe('legible');
    expect(html.getAttribute('data-a11y-text')).toBe('150');
    expect(html.style.getPropertyValue('--a11y-zoom')).toBe('1.5');
    expect(html.style.getPropertyValue('--a11y-letter')).toBe('0.12em');
    expect(html.style.getPropertyValue('--a11y-line')).toBe('1.9');
    expect(JSON.parse(localStorage.getItem('hivedesk.a11y')).font).toBe('legible');
    expect(commands.find((c) => c[0] === 'a11y.set')[1].prefs.text).toBe(150);
    await A.reset();
    expect(html.hasAttribute('data-a11y-font')).toBe(false);
    expect(html.style.getPropertyValue('--a11y-zoom')).toBe('');
  });

  it('high contrast switches to the AAA theme of the scheme and back to the theme from before', async () => {
    localStorage.setItem('hivedesk.theme', JSON.stringify({ mode: 'theme', theme: THEMES[0] }));
    document.documentElement.dataset.theme = 'dark';
    await A.setPrefs({ contrast: 'high' });
    expect(document.documentElement.getAttribute('data-a11y-contrast')).toBe('high');
    expect(themeCalls).toEqual(['alto-contraste']);
    await A.setPrefs({ contrast: 'default' });
    expect(themeCalls).toEqual(['alto-contraste', 'mel']);
    document.documentElement.dataset.theme = 'light';
    await A.setPrefs({ contrast: 'high' });
    expect(themeCalls.at(-1)).toBe('alto-contraste-claro');
    await A.setPrefs({ contrast: 'default' });
  });

  it('reduce motion pins the animation tier to minimal and gives it back', async () => {
    await A.setPrefs({ motion: 'reduce' });
    expect(document.documentElement.getAttribute('data-a11y-motion')).toBe('reduce');
    expect(perfCalls).toEqual(['minimal']);
    await A.setPrefs({ motion: 'system' });
    expect(perfCalls).toEqual(['minimal', 'auto']);
  });

  it('the high contrast themes are in the theme folder and marked as high contrast', () => {
    for (const id of ['alto-contraste', 'alto-contraste-claro']) {
      const th = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes', `${id}.hivedesk-theme.json`), 'utf8'));
      expect(th.contrast).toBe('high');
    }
  });

  it('the vendored font and its license are in the app', () => {
    const css = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'a11y.css'), 'utf8');
    for (const m of css.matchAll(/url\("\/(vendor\/fonts\/[\w.-]+)"\)/g)) expect(fs.existsSync(path.join(ROOT, 'ui', m[1])), m[1]).toBe(true);
    expect(fs.readFileSync(path.join(ROOT, 'ui', 'vendor', 'fonts', 'OFL-atkinson-hyperlegible.txt'), 'utf8')).toMatch(/SIL Open Font License/);
  });
});

describe('focus mode', () => {
  it('shows the focus bar with the timer, says it started, and leaves with one button', async () => {
    await A.setPrefs({ focus: { on: true, minutes: 15 } });
    const bar = document.querySelector('.a11y-focusbar');
    expect(bar.hidden).toBe(false);
    expect(document.documentElement.getAttribute('data-a11y-focus')).toBe('on');
    expect(bar.textContent).toContain(EN['a11y.focus.title']);
    expect(bar.querySelector('.a11y-fb-time').textContent).toMatch(/1[45]:\d\d/);
    bar.querySelector('.a11y-fb-pause').click();
    expect(bar.querySelector('.a11y-fb-time').textContent).toContain('Paused');
    bar.querySelector('.a11y-fb-pause').click();
    bar.querySelector('.a11y-fb-exit').click();
    await tick(5);
    expect(A.current().focus.on).toBe(false);
    expect(bar.hidden).toBe(true);
    expect(document.documentElement.hasAttribute('data-a11y-focus')).toBe(false);
  });

  it('the CSS hides everything but the chat and the box to type', () => {
    const css = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'a11y.css'), 'utf8');
    for (const sel of ['.cx-side', '.ntoasts', '.hdock', '.topbar .bar-right']) expect(css).toContain(`html[data-a11y-focus] ${sel}`);
  });
});

describe('screen reader mode and keyboard', () => {
  let chatRoot;
  beforeAll(async () => {
    const { mountChat } = await import('../../ui/chat/app.js');
    chatRoot = document.createElement('div');
    document.body.append(chatRoot);
    mountChat({
      root: chatRoot, mode: 'desktop', highlight: (c) => c,
      backend: { kind: 'fake', async status() { return { ready: true }; }, async chat(o) { for (const w of ['Photosynthesis ', 'turns light ', 'into sugar.']) { o.onToken(w); await tick(1); } return { text: 'Photosynthesis turns light into sugar.' }; } }
    });
    A.installSkipLinks();
    await tick(10);
  });

  it('labels the regions and gives a name to every main control', () => {
    A.labelLandmarks();
    expect(document.querySelector('.cx-main').getAttribute('role')).toBe('main');
    expect(document.querySelector('.cx-side').getAttribute('role')).toBe('navigation');
    // the send button is enabled once there is something to send
    const input = document.querySelector('.cx-input');
    input.value = 'Hello';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const controls = ['.cx-new', '.cx-input', '.cx-send', '.cx-tool-btn', '.cx-search'];
    for (const sel of controls) {
      const el = document.querySelector(sel);
      expect(el, sel).toBeTruthy();
      expect(el.disabled, sel).toBeFalsy();
      expect(el.tabIndex, sel).toBeGreaterThanOrEqual(0);
      const name = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent.trim();
      expect(name, sel).toBeTruthy();
    }
  });

  it('the skip links move the keyboard to the box to type and the conversation; F6 cycles regions', () => {
    const links = [...document.querySelectorAll('.a11y-skip a')];
    expect(links.map((a) => a.textContent)).toEqual([EN['a11y.skip.input'], EN['a11y.skip.thread'], EN['a11y.skip.side']]);
    links[0].click();
    expect(document.activeElement).toBe(document.querySelector('.cx-input'));
    links[1].click();
    expect(document.activeElement).toBe(document.querySelector('.cx-scroll'));
    document.querySelector('.cx-input').focus();
    const ev = new KeyboardEvent('keydown', { key: 'F6', bubbles: true, cancelable: true });
    expect(A.onKey(ev)).toBe(true);
    expect(document.activeElement.closest('.topbar, .cx-side, .cx-scroll') || document.activeElement).toBeTruthy();
    expect(document.activeElement).not.toBe(document.querySelector('.cx-input'));
  });

  it('reads the finished answer once, not token by token', async () => {
    await A.setPrefs({ reader: true });
    const thread = document.querySelector('.cx-thread');
    const cx = document.querySelector('.cx');
    const send = (async () => {
      const input = document.querySelector('.cx-input');
      input.value = 'What is photosynthesis?';
      document.querySelector('.cx-composer').dispatchEvent(new Event('submit', { cancelable: true }));
    })();
    await send;
    await tick(1);
    A.checkChat();
    if (cx.classList.contains('cx-busy')) expect(thread.getAttribute('aria-live')).toBe('off');
    for (let i = 0; i < 50 && cx.classList.contains('cx-busy'); i++) { await tick(5); A.checkChat(); }
    A.checkChat();
    await tick(80);
    const live = document.querySelector('.a11y-live');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toContain('Photosynthesis turns light into sugar.');
    expect(live.textContent.startsWith(EN['a11y.readerAnswer'])).toBe(true);
    await A.setPrefs({ reader: false });
    expect(thread.getAttribute('aria-live')).toBe('polite');
  });

  it('icon only buttons get their title as a name in screen reader mode', () => {
    const b = document.createElement('button');
    b.title = 'Close the panel';
    b.innerHTML = '<svg></svg>';
    document.body.append(b);
    expect(A.nameIconButtons()).toBeGreaterThanOrEqual(1);
    expect(b.getAttribute('aria-label')).toBe('Close the panel');
    b.remove();
  });

  it('the settings section has a label for every field and no raw key', () => {
    const sec = A.section();
    document.body.append(sec);
    for (const el of sec.querySelectorAll('select, input')) expect(sec.querySelector(`label[for="${el.id}"]`), el.id).toBeTruthy();
    expect(sec.textContent).not.toMatch(/a11y\.[a-z]/);
    expect(A.paletteEntries().length).toBeGreaterThan(5);
    sec.remove();
  });

  it('a11ymedic finds no serious problem in the chat and the settings (when the package is present)', async () => {
    let medic = null;
    const spec = process.env.A11YMEDIC ? pathToFileURL(process.env.A11YMEDIC).href : ['a11y', 'medic'].join('');
    try { medic = await import(/* @vite-ignore */ spec); } catch { medic = null; }
    if (!medic?.audit) return; // the own checks above still ran
    const sec = A.section();
    document.body.append(sec);
    // contrast needs real layout and colors (scripts/check-contrast.mjs checks them), region rules need a full page
    const ignore = ['color-contrast', 'region', 'landmark-one-main', 'page-has-heading-one', 'html-has-lang', 'document-title', 'target-size'];
    const r = await medic.audit(document.body);
    const serious = (r.findings || []).filter((f) => ['serious', 'critical'].includes(f.severity) && !ignore.includes(f.rule || f.id));
    sec.remove();
    const say = (m) => (m && typeof m === 'object' ? m.en || JSON.stringify(m) : m || '');
    expect(serious.map((f) => `${f.rule || f.id}: ${say(f.message)} ${f.selector || ''}`)).toEqual([]);
    expect(r.score).toBeGreaterThan(0);
  });
});

describe('engine copy (src/a11y/plugin.js)', () => {
  it('keeps the choices of the person on this computer', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-a11y-'));
    const s = createA11yStore(home);
    expect(s.get()).toEqual({ prefs: normalizePrefs(null), saved: false });
    s.set({ font: 'legible', focus: { on: true } });
    s.set({ text: 175 });
    const r = createA11yStore(home).get();
    expect(r.saved).toBe(true);
    expect(r.prefs.font).toBe('legible');
    expect(r.prefs.text).toBe(175);
    expect(r.prefs.focus.on).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });
});
