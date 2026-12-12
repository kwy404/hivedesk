import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it, expect } from 'vitest';
import { upgradable, upgradeUrl, downgradeUrl, cleanUserAgent, parseCosmetic, createCosmetic, hideCss, writeProfilePrefs, protectionScript, FINGERPRINT } from '../../src/browser/privacy.js';
import { findBrave, findBrowser, browserArgs } from '../../src/browser/launch.js';
import { createAdblock } from '../../src/browser/adblock.js';

describe('HTTPS upgrade', () => {
  it('upgrades named hosts and leaves local ones alone', () => {
    expect(upgradable('example.com')).toBe(true);
    expect(upgradable('shop.localhost')).toBe(true);
    for (const h of ['localhost', '127.0.0.1', '[::1]', 'printer.local', 'intranet', '10.0.0.2', 'nas.lan']) expect(upgradable(h)).toBe(false);
    expect(upgradeUrl('http://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(upgradeUrl('http://shop.localhost:8080/x')).toBe('https://shop.localhost:8080/x');
    expect(upgradeUrl('https://example.com/')).toBe(null);
    expect(upgradeUrl('http://127.0.0.1:3000/')).toBe(null);
    expect(upgradeUrl('http://example.com/', new Set(['example.com']))).toBe(null);
    expect(downgradeUrl('https://shop.localhost:8080/x')).toBe('http://shop.localhost:8080/x');
  });
  it('removes the headless marker from the user agent', () => {
    expect(cleanUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0 Safari/537.36')).toBe('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36');
  });
});

describe('cosmetic filtering', () => {
  const list = ['##.ad-banner', 'example.com##.promo', '~news.com##.side-ad', 'example.com#@#.ad-banner', '##div:has-text(Ad)', 'example.com#?#.x:-abp-has(.y)', 'example.com##+js(noop)', '! comment', '||ads.com^'].join('\n');
  it('parses generic, site and exception rules and skips procedural ones', () => {
    const p = parseCosmetic(list);
    expect(p.generic).toEqual(['.ad-banner']);
    expect(p.specific).toEqual([{ domains: ['example.com'], notDomains: [], selector: '.promo' }, { domains: [], notDomains: ['news.com'], selector: '.side-ad' }]);
    expect(p.exceptions).toEqual([{ domains: ['example.com'], selector: '.ad-banner' }]);
  });
  it('builds the generic sheet and the rules of one site', () => {
    const c = createCosmetic([list]);
    expect(c.genericCss()).toBe('.ad-banner { display: none !important; }');
    const site = c.siteCss('www.example.com');
    expect(site).toContain('.promo');
    expect(site).toContain('.side-ad');
    expect(site).toContain('.ad-banner { display: revert !important; }');
    expect(c.siteCss('news.com')).toBe('');
    expect(hideCss(Array.from({ length: 120 }, (_, i) => `.a${i}`)).split('\n').filter((l) => l.includes('{')).length).toBe(3);
  });
  it('comes with the blocker and goes when it is off', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-privacy-'));
    try {
      const ab = createAdblock({ home });
      expect(ab.cosmetic.count).toBeGreaterThan(3);
      expect(ab.cosmetic.genericCss()).toContain('.ad-banner');
      expect(ab.status().hiding).toBe(ab.cosmetic.count);
      ab.setEnabled(false);
      expect(ab.cosmetic.count).toBe(0);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});

describe('fingerprint script', () => {
  it('answers the fixed values in a page-like context', () => {
    class Navigator { get hardwareConcurrency() { return 32; } get deviceMemory() { return 64; } }
    class Screen { get width() { return 3840; } }
    class WebGLRenderingContext { getParameter(p) { return `real ${p}`; } }
    const navigator = new Navigator();
    const screen = new Screen();
    const ctx = vm.createContext({ Navigator, Screen, WebGLRenderingContext, navigator, screen, document: { documentElement: null }, MutationObserver: class { observe() {} disconnect() {} } });
    vm.runInContext(protectionScript({ css: '' }), ctx);
    expect(navigator.hardwareConcurrency).toBe(FINGERPRINT.hardwareConcurrency);
    expect(navigator.deviceMemory).toBe(FINGERPRINT.deviceMemory);
    expect(screen.width).toBe(1920);
    const gl = new WebGLRenderingContext();
    expect(gl.getParameter(0x9246)).toBe(FINGERPRINT.webglRenderer);
    expect(gl.getParameter(7)).toBe('real 7');
  });
});

describe('profile and launch', () => {
  it('writes the third-party cookie block and keeps other settings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-prefs-'));
    try {
      fs.mkdirSync(path.join(dir, 'Default'));
      fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify({ homepage: 'x', profile: { name: 'agent' } }));
      writeProfilePrefs(dir);
      const p = JSON.parse(fs.readFileSync(path.join(dir, 'Default', 'Preferences'), 'utf8'));
      expect(p.homepage).toBe('x');
      expect(p.profile).toMatchObject({ name: 'agent', block_third_party_cookies: true, cookie_controls_mode: 1 });
      expect(p.enable_do_not_track).toBe(true);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('prefers Brave when it is installed', () => {
    const files = new Set(['/usr/bin/google-chrome', '/usr/bin/brave-browser']);
    const exists = (p) => files.has(p);
    expect(findBrave({ platform: 'linux', exists })).toBe('/usr/bin/brave-browser');
    expect(findBrowser({ home: '/nowhere', platform: 'linux', env: {}, exists })).toMatchObject({ exe: '/usr/bin/brave-browser', brave: true });
    files.delete('/usr/bin/brave-browser');
    expect(findBrowser({ home: '/nowhere', platform: 'linux', env: {}, exists }).exe).toBe('/usr/bin/google-chrome');
    expect(findBrave({ platform: 'win32', env: { PROGRAMFILES: 'C:\\Program Files' }, exists: (p) => p === 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' })).toBeTruthy();
  });
  it('adds the privacy flags before the first page', () => {
    const a = browserArgs({ profileDir: '/p', extraArgs: ['--test-third-party-cookie-phaseout'] });
    expect(a.at(-1)).toBe('about:blank');
    expect(a).toContain('--test-third-party-cookie-phaseout');
  });
});
