// The ad and tracker blocker: the filter syntax EasyList and EasyPrivacy use, the matcher, the built-in list,
// and the downloaded lists (only after a yes, cached with their SHA-256, a changed copy ignored).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseRule, parseList, createMatcher, createAdblock, baseDomain, isThirdParty, typeOfCdp, looksLikeList, FILTER_LISTS } from '../../src/browser/adblock.js';
import { BUILTIN_FILTERS } from '../../src/browser/adblock-builtin.js';

const matcherOf = (text) => createMatcher([{ id: 't', rules: parseList(text).rules }]);
const PAGE = 'https://news.example.com/article';

describe('filter rules', () => {
  it('skips comments, headers and element hiding, and rules with options it does not follow', () => {
    expect(parseRule('! comment')).toBeNull();
    expect(parseRule('[Adblock Plus 2.0]')).toBeNull();
    expect(parseRule('example.com##.ad')).toEqual({ cosmetic: true });
    expect(parseRule('##.banner')).toEqual({ cosmetic: true });
    expect(parseRule('||ads.example^$redirect=noopjs')).toBeNull();
    expect(parseRule('||ads.example^$csp=script-src none')).toBeNull();
    expect(parseRule('$script')).toBeTruthy();
    expect(parseRule('*')).toBeNull();
  });

  it('host anchors block the host and its subdomains, not look-alikes', () => {
    const m = matcherOf('||doubleclick.net^');
    expect(m.match({ url: 'https://doubleclick.net/x', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://stats.g.doubleclick.net/collect?v=1', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://notdoubleclick.net/x', pageUrl: PAGE }).blocked).toBe(false);
    expect(m.match({ url: 'https://doubleclick.network/x', pageUrl: PAGE }).blocked).toBe(false);
  });

  it('plain patterns, wildcards, separators and anchors', () => {
    const m = matcherOf(['/adsbygoogle.js', '/banner/*/ad_', '|https://cdn.example.org/ad.js|', '&ad_type=', 'swf^'].join('\n'));
    expect(m.match({ url: 'https://site.com/pagead/js/adsbygoogle.js?client=1', pageUrl: PAGE, type: 'script' }).blocked).toBe(true);
    expect(m.match({ url: 'https://x.com/banner/top/ad_1.png', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://cdn.example.org/ad.js', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://cdn.example.org/ad.js?x', pageUrl: PAGE }).blocked).toBe(false);
    expect(m.match({ url: 'https://x.com/p?id=1&ad_type=video', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://x.com/file.swf?x=1', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://x.com/file.swfx', pageUrl: PAGE }).blocked).toBe(false);
    expect(m.match({ url: 'https://x.com/reading.js', pageUrl: PAGE }).blocked).toBe(false);
  });

  it('regular expression rules', () => {
    const m = matcherOf('/^https?:\\/\\/[a-z]+\\.tracker\\.io\\/t\\d+/');
    expect(m.match({ url: 'https://eu.tracker.io/t42', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://eu.tracker.io/home', pageUrl: PAGE }).blocked).toBe(false);
  });

  it('exceptions win unless the block is $important', () => {
    const m = matcherOf(['||ads.example.com^', '@@||ads.example.com/allowed/', '||track.example.net^$important', '@@||track.example.net^'].join('\n'));
    expect(m.match({ url: 'https://ads.example.com/x.js', pageUrl: PAGE }).blocked).toBe(true);
    const ok = m.match({ url: 'https://ads.example.com/allowed/x.js', pageUrl: PAGE });
    expect(ok.blocked).toBe(false);
    expect(ok.exception).toContain('@@');
    expect(m.match({ url: 'https://track.example.net/p', pageUrl: PAGE }).blocked).toBe(true);
  });

  it('third party, resource types and $domain', () => {
    const m = matcherOf(['||widgets.example.org^$third-party', '/promo/*$image', '/sponsor.$~script', '||cdn.ads.net^$domain=news.example.com|~sports.news.example.com'].join('\n'));
    expect(m.match({ url: 'https://widgets.example.org/w.js', pageUrl: PAGE, type: 'script' }).blocked).toBe(true);
    expect(m.match({ url: 'https://widgets.example.org/w.js', pageUrl: 'https://www.example.org/', type: 'script' }).blocked).toBe(false);
    expect(m.match({ url: 'https://x.com/promo/a.png', pageUrl: PAGE, type: 'image' }).blocked).toBe(true);
    expect(m.match({ url: 'https://x.com/promo/a.js', pageUrl: PAGE, type: 'script' }).blocked).toBe(false);
    expect(m.match({ url: 'https://x.com/sponsor.png', pageUrl: PAGE, type: 'image' }).blocked).toBe(true);
    expect(m.match({ url: 'https://x.com/sponsor.js', pageUrl: PAGE, type: 'script' }).blocked).toBe(false);
    expect(m.match({ url: 'https://cdn.ads.net/a', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://cdn.ads.net/a', pageUrl: 'https://sports.news.example.com/' }).blocked).toBe(false);
    expect(m.match({ url: 'https://cdn.ads.net/a', pageUrl: 'https://other.org/' }).blocked).toBe(false);
  });

  it('never blocks the page that was opened, only what it loads', () => {
    const m = matcherOf('||doubleclick.net^');
    expect(m.match({ url: 'https://doubleclick.net/', pageUrl: 'https://doubleclick.net/', type: 'document' }).blocked).toBe(false);
    expect(m.match({ url: 'https://doubleclick.net/', pageUrl: PAGE, type: 'subdocument' }).blocked).toBe(true);
    expect(m.match({ url: 'data:text/plain,ads', pageUrl: PAGE }).blocked).toBe(false);
  });

  it('first and third party by registrable domain', () => {
    expect(baseDomain('a.b.example.com')).toBe('example.com');
    expect(baseDomain('loja.exemplo.com.br')).toBe('exemplo.com.br');
    expect(baseDomain('127.0.0.1')).toBe('127.0.0.1');
    expect(isThirdParty('https://cdn.example.com/x', 'https://www.example.com/')).toBe(false);
    expect(isThirdParty('https://www.google-analytics.com/x', 'http://127.0.0.1:8080/')).toBe(true);
    expect(typeOfCdp('XHR')).toBe('xmlhttprequest');
    expect(typeOfCdp('Document', true)).toBe('subdocument');
    expect(typeOfCdp('Document')).toBe('document');
  });

  it('the built-in list blocks well known ads and trackers and leaves normal sites alone', () => {
    const p = parseList(BUILTIN_FILTERS);
    expect(p.rules.length).toBeGreaterThan(80);
    const m = createMatcher([{ id: 'builtin', rules: p.rules }]);
    for (const u of ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'https://www.google-analytics.com/collect?v=1', 'https://www.googletagmanager.com/gtm.js?id=X', 'https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://static.hotjar.com/c/hotjar-1.js', 'http://127.0.0.1:5000/pagead/js/adsbygoogle.js']) {
      expect(m.match({ url: u, pageUrl: PAGE, type: 'script' }).blocked, u).toBe(true);
    }
    for (const u of ['https://news.example.com/app.js', 'https://cdn.jsdelivr.net/npm/vue/dist/vue.js', 'https://fonts.gstatic.com/s/inter.woff2', 'https://upload.wikimedia.org/a.png']) {
      expect(m.match({ url: u, pageUrl: PAGE, type: 'script' }).blocked, u).toBe(false);
    }
  });

  it('matches thousands of rules quickly', () => {
    const lines = [];
    for (let i = 0; i < 20000; i++) lines.push(i % 2 ? `||ads${i}.example^` : `/banner${i}/ad.`);
    const m = matcherOf(lines.join('\n'));
    const t = Date.now();
    for (let i = 0; i < 2000; i++) m.match({ url: `https://site${i}.com/static/js/app.${i}.js?v=${i}`, pageUrl: PAGE, type: 'script' });
    expect(Date.now() - t).toBeLessThan(1500);
    expect(m.match({ url: 'https://x.ads9.example/a', pageUrl: PAGE }).blocked).toBe(true);
    expect(m.match({ url: 'https://x.com/banner42/ad.png', pageUrl: PAGE }).blocked).toBe(true);
  });
});

describe('the lists of one home', () => {
  let home;
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-adblock-')); });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const LIST = (name) => `[Adblock Plus 2.0]\n! Title: ${name}\n${Array.from({ length: 120 }, (_, i) => `||${name.toLowerCase()}-${i}.test^`).join('\n')}\nexample.com##.ad\n`;
  const fakeFetch = (calls) => async (url) => {
    calls.push(url);
    const name = url.includes('privacy') ? 'EasyPrivacy' : 'EasyList';
    return new Response(LIST(name), { status: 200, headers: { 'content-length': String(LIST(name).length) } });
  };

  it('works offline with the built-in list and counts what it blocks', () => {
    const a = createAdblock({ home });
    const st = a.status();
    expect(st.enabled).toBe(true);
    expect(st.builtin).toBeGreaterThan(80);
    expect(st.lists.map((l) => l.id)).toEqual(FILTER_LISTS.map((l) => l.id));
    expect(st.lists.every((l) => !l.installed && l.license)).toBe(true);
    expect(a.check({ url: 'https://www.google-analytics.com/collect', pageUrl: PAGE, type: 'image' }).blocked).toBe(true);
    expect(a.check({ url: 'https://news.example.com/x.png', pageUrl: PAGE, type: 'image' }).blocked).toBe(false);
    expect(a.blocked).toBe(1);
    a.setEnabled(false);
    expect(a.check({ url: 'https://www.google-analytics.com/collect', pageUrl: PAGE, type: 'image' }).blocked).toBe(false);
    expect(createAdblock({ home }).enabled).toBe(false);
  });

  it('downloads EasyList and EasyPrivacy only after a yes, caches them and uses them after a restart', async () => {
    const calls = [];
    const a = createAdblock({ home, fetchImpl: fakeFetch(calls) });
    await expect(a.update({})).rejects.toMatchObject({ code: 'needs_consent' });
    expect(calls).toEqual([]);
    const progress = [];
    const r = await a.update({ consent: true, onProgress: (p) => progress.push(p) });
    expect(r.updated).toEqual(['easylist', 'easyprivacy']);
    expect(calls).toEqual(FILTER_LISTS.map((l) => l.url));
    expect(progress.length).toBeGreaterThan(0);
    expect(a.check({ url: 'https://easyprivacy-7.test/p', pageUrl: PAGE }).blocked).toBe(true);
    const meta = JSON.parse(fs.readFileSync(path.join(home, 'browser', 'filters', 'meta.json'), 'utf8'));
    expect(meta.lists.easylist.sha256).toMatch(/^[0-9a-f]{64}$/);
    const again = createAdblock({ home, fetchImpl: async () => { throw new Error('offline'); } });
    expect(again.status().lists.every((l) => l.installed && l.rules === 120)).toBe(true);
    expect(again.check({ url: 'https://easylist-3.test/a.js', pageUrl: PAGE }).blocked).toBe(true);
  });

  it('ignores a cached copy that changed on disk, and refuses a download that is not a list', async () => {
    const a = createAdblock({ home, fetchImpl: fakeFetch([]) });
    await a.update({ consent: true });
    fs.appendFileSync(path.join(home, 'browser', 'filters', 'easylist.txt'), '||evil-allow.test^\n');
    const b = createAdblock({ home });
    const el = b.status().lists.find((l) => l.id === 'easylist');
    expect(el.installed).toBe(false);
    expect(el.error).toBe('changed_on_disk');
    expect(b.check({ url: 'https://easylist-3.test/a.js', pageUrl: PAGE }).blocked).toBe(false);
    expect(b.check({ url: 'https://easyprivacy-3.test/a.js', pageUrl: PAGE }).blocked).toBe(true);

    const c = createAdblock({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'hd-adblock-')), fetchImpl: async () => new Response('<html>captive portal</html>', { status: 200 }) });
    const r = await c.update({ consent: true });
    expect(r.updated).toEqual([]);
    expect(r.failed.map((f) => f.code)).toEqual(['bad_list', 'bad_list']);
    expect(looksLikeList('[Adblock Plus 2.0]\n')).toBe(true);
    expect(c.status().lists.every((l) => !l.installed)).toBe(true);
  });
});
