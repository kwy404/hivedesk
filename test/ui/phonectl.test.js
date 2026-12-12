// @vitest-environment happy-dom
// The phone and computer panel (ui/phonectl): its strings exist in the 10 languages with the same placeholders,
// each tab builds with a stub engine without an error or a raw key, the grant switches send phone.grants, an
// Android phone found over adb opens the mirror view, and the bar on top shows while a phone controls the computer
// and its Disconnect sends phone.input.stop.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', `phonectl.${code}.json`), 'utf8'));

const PHONE = { deviceId: 'ph_1', name: 'Pixel', online: true, grants: { 'phone.input': true, 'phone.alerts': true } };
const DATA = {
  'phone.status': { phones: [PHONE, { deviceId: 'ph_2', name: 'Moto', online: false, grants: {} }] },
  'phone.input.status': { active: [{ deviceId: 'ph_1', name: 'Pixel', paused: false }] },
  'phone.alerts': { alerts: [{ deviceId: 'ph_1', phone: 'Pixel', key: 'k1', app: 'Messages', title: 'Ana', text: 'Chego as 8', canReply: true, at: 1765000000000 }] },
  'phone.adb.status': { adb: true, scrcpy: false, devices: [{ serial: 'R58M', state: 'device', model: 'Galaxy A52' }, { serial: 'X1', state: 'unauthorized' }], steps: ['phonectl.adb.step.developer', 'phonectl.adb.step.usb', 'phonectl.adb.step.allow', 'phonectl.adb.step.wireless'] },
  'phone.adb.screen': { width: 1080, height: 2400, png: 'iVBORw0KGgo=' }
};
const calls = [];
const handlers = new Map();

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => { calls.push([type, data]); return structuredClone(DATA[type] ?? {}); },
    on: (kind, fn) => { if (!handlers.has(kind)) handlers.set(kind, new Set()); handlers.get(kind).add(fn); return () => handlers.get(kind).delete(fn); },
    isOpen: () => true,
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const RAW = /(?:phonectl|remote2|cx)\.[a-zA-Z]+(?:\.[a-zA-Z0-9]+)*/;
const tick = () => new Promise((r) => setTimeout(r, 0));
const emit = (kind, frame) => { for (const fn of handlers.get(kind) || []) fn(frame); };
function shown() {
  const parts = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) parts.push(el.getAttribute(a));
  return parts.join('\n');
}

let EN;
const errors = [];
beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m) return new Response(fs.readFileSync(path.join(ROOT, 'i18n', `${m[1]}.json`), 'utf8'), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  EN = (await import('../../ui/phonectl/strings.js')).EN;
  document.documentElement.dataset.appMode = 'chat';
  window.addEventListener('error', (e) => errors.push(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
});

beforeEach(() => {
  // closes the panel left open by the test before (an open panel is only brought forward again)
  for (const b of document.querySelectorAll('.mxs-h .ibtn')) b.click();
  document.body.replaceChildren();
  errors.length = 0;
  calls.length = 0;
});

describe('phone and computer strings', () => {
  it('the English part is the English of the panel, and every language has every key with the same placeholders', () => {
    expect(part('en')).toEqual(EN);
    const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
    for (const code of CODES) {
      const p = part(code);
      expect(Object.keys(p).sort(), code).toEqual(Object.keys(EN).sort());
      for (const [k, v] of Object.entries(p)) {
        expect(typeof v === 'string' && v.trim().length > 0, `${code} ${k}`).toBe(true);
        expect(ph(v), `${code} ${k}`).toBe(ph(EN[k]));
      }
      if (code !== 'en') expect(p['phonectl.allow.input'], code).not.toBe(EN['phonectl.allow.input']);
    }
  });
  it('the source has no literal dashes of the forbidden kinds', () => {
    for (const f of ['index.js', 'indicator.js', 'strings.js', 'phonectl.css']) expect(fs.readFileSync(path.join(ROOT, 'ui', 'phonectl', f), 'utf8')).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('phone and computer panel with a stub engine', () => {
  it('every tab builds without an error or a raw key', async () => {
    const m = await import('../../ui/phonectl/index.js');
    m.open('phone');
    await tick(); await tick();
    expect(shown()).toContain('Pixel');
    expect(shown()).toContain(EN['phonectl.allow.input']);
    expect(shown()).toContain(EN['phonectl.active'].replace('{name}', 'Pixel'));
    const tabs = document.querySelectorAll('.wp-tab');
    expect(tabs.length).toBe(3);
    for (let i = 0; i < tabs.length; i++) {
      document.querySelectorAll('.wp-tab')[i].click();
      await tick(); await tick();
      expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    }
    expect(errors).toEqual([]);
  });

  it('a grant switch sends phone.grants for that phone', async () => {
    const m = await import('../../ui/phonectl/index.js');
    m.open('phone');
    await tick(); await tick();
    const boxes = [...document.querySelectorAll('.pc-check input')];
    const moto = boxes[2]; // the second phone, mouse and keyboard
    moto.checked = true;
    moto.dispatchEvent(new Event('change'));
    await tick();
    expect(calls).toContainEqual(['phone.grants', { deviceId: 'ph_2', grants: { 'phone.input': true } }]);
  });

  it('notifications show with Answer, and the answer goes to the phone', async () => {
    const m = await import('../../ui/phonectl/index.js');
    m.open('alerts');
    await tick(); await tick();
    expect(shown()).toContain('Chego as 8');
    const box = document.querySelector('.pc-alert input');
    box.value = 'Ok!';
    document.querySelector('.pc-alert .btn-primary').click();
    await tick();
    expect(calls).toContainEqual(['phone.alerts.reply', { deviceId: 'ph_1', key: 'k1', text: 'Ok!' }]);
  });

  it('the Android tab lists the phones found and opens the screen of one', async () => {
    const m = await import('../../ui/phonectl/index.js');
    m.open('android');
    await tick(); await tick();
    expect(shown()).toContain('Galaxy A52');
    expect(shown()).toContain(EN['phonectl.adb.unauthorized']);
    expect(shown()).toContain(EN['phonectl.adb.scrcpyHint']);
    document.querySelector('.pc-devices .btn-primary').click();
    await tick(); await tick();
    expect(calls.map((c) => c[0])).toContain('phone.adb.screen');
    expect(document.querySelector('.pc-screen').getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    document.querySelector('.pc-keys button').click();
    await tick();
    expect(calls).toContainEqual(['phone.adb.key', { serial: 'R58M', key: 'back' }]);
    document.querySelector('.pc-screen').remove(); // ends the refresh loop
  });

  it('the bar on top shows while a phone controls the computer, and Disconnect stops it', async () => {
    const m = await import('../../ui/phonectl/index.js');
    m.install();
    emit('live', { type: 'phone.input', data: { active: [{ deviceId: 'ph_1', name: 'Pixel', paused: false }] } });
    const bar = document.querySelector('.pc-bar');
    expect(bar).not.toBeNull();
    expect(bar.textContent).toContain(EN['phonectl.active'].replace('{name}', 'Pixel'));
    bar.querySelector('.btn-bad').click();
    await tick();
    expect(calls).toContainEqual(['phone.input.stop', { deviceId: 'ph_1' }]);
    emit('live', { type: 'phone.input', data: { active: [{ deviceId: 'ph_1', name: 'Pixel', paused: true }] } });
    expect(document.querySelector('.pc-bar').textContent).toContain(EN['phonectl.resume']);
    emit('live', { type: 'phone.input', data: { active: [] } });
    expect(document.querySelector('.pc-bar')).toBeNull();
    expect(Array.isArray(globalThis.hivedeskPalette)).toBe(true);
  });
});
