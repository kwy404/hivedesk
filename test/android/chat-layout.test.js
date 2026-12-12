// The chat's message and header layout rules that phones depend on (owner report 1.5.0: squeezed bubbles and a
// squeezed download status). Static checks of the stylesheets; the real layout is measured on the emulator at
// phone sizes by test/android/e2e/phones.mjs.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of every rule whose selector list is exactly `sel` (outside or inside media blocks). */
function rules(css, sel) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) if (m[1].trim() === sel) out.push(m[2]);
  return out.join(';');
}
const prop = (decls, name) => {
  const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(decls);
  return m ? m[1].trim() : null;
};

describe('chat bubbles on phones', () => {
  const chat = read('ui/chat/chat.css');
  const app = read('android/web/app.css');

  it('caps the user message on its body, not on the bubble (no cyclic percentage that squeezes the text)', () => {
    const body = rules(chat, '.cx-u > .cx-body');
    expect(prop(body, 'max-width')).toBe('85%');
    expect(prop(body, 'align-items')).toBe('flex-end');
    expect(prop(body, 'min-width')).toBe('0');
    expect(prop(rules(chat, '.cx-bubble'), 'max-width')).toBe('100%');
    expect(prop(rules(chat, '.cx-bubble'), 'white-space')).toBe('pre-wrap');
    expect(prop(rules(chat, '.cx-u'), 'flex-direction')).toBe('column');
  });

  it('never sets a percentage width on the bubble itself, also in the phone stylesheet', () => {
    const found = [];
    for (const css of [chat, app]) {
      for (const m of css.matchAll(/([^{}]*\.cx-bubble[^{}]*)\{([^{}]*)\}/g)) {
        for (const w of [prop(m[2], 'max-width'), prop(m[2], 'width')]) if (w && /%$/.test(w) && w !== '100%') found.push(`${m[1].trim()}: ${w}`);
      }
    }
    expect(found).toEqual([]);
    expect(app).toMatch(/\.cx-mobile \.cx-u > \.cx-body \{ max-width: 92%; \}/);
  });

  it('gives a download status its own row under the header on phones', () => {
    const wide = rules(app, '.cx-mobile .cx-status[data-wide="1"]');
    expect(prop(wide, 'flex')).toBe('1 0 100%');
    expect(prop(wide, 'max-width')).toMatch(/^none/);
    // only while a download shows: a long title must never push the header buttons onto a second row
    expect(prop(rules(app, '.cx-mobile .cx-head[data-wide="1"]'), 'flex-wrap')).toBe('wrap');
    expect(prop(rules(app, '.cx-mobile .cx-head[data-wide="1"]'), 'height')).toBe('auto');
    expect(prop(rules(app, '.cx-mobile .cx-head[data-wide="1"] .cx-title'), 'flex')).toBe('1 1 0');
    expect(prop(rules(app, '.cx-mobile .cx-head'), 'flex-wrap')).toBe(null);
    const src = fs.readFileSync(path.join(ROOT, 'ui/chat/app.js'), 'utf8');
    expect(src).toMatch(/statusEl\.dataset\.wide = head\.dataset\.wide = s\.action \|\| s\.progress != null \? '1' : '0'/);
  });

  it('sheets and desktop panels outside the chat get the chat colors, and their parts never shrink to nothing', () => {
    const sel = '.ad-scrim, .vm, .ed, .mxs, .mxs-scrim, .fv-overlay, .ntoasts';
    const vars = rules(app, sel);
    for (const v of ['--cx-text', '--cx-bg', '--cx-panel-2', '--cx-line-2', '--cx-accent']) expect(prop(vars, v), v).toBeTruthy();
    expect(prop(rules(app, '.ad-sheet-b > *'), 'flex-shrink')).toBe('0');
    expect(prop(rules(app, '.ad-sheet'), 'box-sizing')).toBe('border-box');
    const ev = read('android/web/everyday.css');
    expect(prop(rules(ev, '.mxs .grow, .fv-overlay .grow'), 'flex')).toBe('1');
  });

  it('every stylesheet the Android page imports is copied by assemble', async () => {
    const { MAP } = await import('../../android/scripts/assemble.mjs');
    /** The repository file a page URL is served from, after assemble (null when assemble does not copy it). */
    const source = (url) => {
      const hit = MAP.find(([, to]) => url === `/${to}` || url.startsWith(`/${to}/`));
      return hit ? path.join(ROOT, hit[0], url.slice(hit[1].length + 2)) : null;
    };
    const served = (url) => { const f = source(url); return !!f && fs.existsSync(f); };
    const imports = [...read('android/web/app.css').matchAll(/@import url\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const u of imports) expect(served(u), u).toBe(true);
    const html = fs.readFileSync(path.join(ROOT, 'android/web/index.html'), 'utf8');
    for (const m of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) expect(served(m[1]), m[1]).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'ui/chat/power.css'))).toBe(true);
  });
});
