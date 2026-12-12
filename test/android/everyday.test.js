// @vitest-environment happy-dom
// Chirp, routines and markets on the phone (android/web/phone-net.js, chirp-local.js, phone-events.js,
// everyday.js), with fakes for the link to the computer and for Android: the desktop modules' commands map to
// phone ops, reads are kept for offline use and come back marked stale, commands meant for the computer say so,
// light Chirp works with no computer and no model, and phone events reach the computer or run notice-only
// routines on the phone. The APK folder is assembled first, so the modules import what the phone has.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { assemble, androidStreams } from '../../android/scripts/assemble.mjs';
import { Emitter } from '../../ui/lend/core/emitter.js';

let www;
let PN;
let LC;
let PE;
let EV;

beforeAll(async () => {
  const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  www = fs.mkdtempSync(path.join(cache, 'hd-everyday-'));
  assemble({ www, vendor: false, log: () => {} });
  // root imports ('/i18n/index.js') become relative ones in this test copy, as in test/android/screens.test.js
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(www).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(f, 'utf8');
    const out = src.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\/(?!\/)([^'"]+)\2/g, (_, pre, q, rest) => {
      let rel = path.relative(path.dirname(f), path.join(www, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}${q}${rel}${q}`;
    });
    if (out !== src) fs.writeFileSync(f, out);
  }
  const load = (p) => import(pathToFileURL(path.join(www, p)).href);
  [PN, LC, PE, EV] = await Promise.all([load('android/phone-net.js'), load('android/chirp-local.js'), load('android/phone-events.js'), load('android/everyday.js')]);
}, 60000);
afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

/** A fake link to the computer: state, grants, and the answers of everyday ops. */
function fakeLink({ state = 'on', paired = true, grants = ['chirp.read', 'chirp.write', 'phone.routines', 'phone.markets'], answer } = {}) {
  const link = new Emitter();
  Object.assign(link, {
    state, paired, grants, calls: [], hostName: 'Studio PC',
    allowsOp: (op) => grants.some((g) => g === ({ 'chirp.state': 'chirp.read', 'routines.list': 'phone.routines', 'routines.event': 'phone.routines', 'markets.watch.list': 'phone.markets' }[op])),
    everyday: async (op, a) => {
      link.calls.push([op, a]);
      if (link.state !== 'on') throw Object.assign(new Error('off'), { code: 'offline' });
      return answer ? answer(op, a) : { op };
    }
  });
  return link;
}
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const roundTrip = (pn, type, data = {}) => new Promise((resolve) => {
  pn.transport.onFrame = (f) => { if (f.kind === 'reply' && f.id === 'c1') resolve(f); };
  pn.transport.send({ kind: 'command', id: 'c1', type, data });
});

describe('the desktop modules talk to the computer through the phone link', () => {
  it('a command becomes the phone op of the same name and its answer the reply', async () => {
    const link = fakeLink({ answer: (op, a) => ({ posts: [{ id: 'p1', text: 'oi' }], asked: a }) });
    const pn = PN.createPhoneNet({ link, cache: PN.createCache(memStore()) });
    const r = await roundTrip(pn, 'chirp.feed', { tab: 'feed' });
    expect(r).toEqual({ kind: 'reply', id: 'c1', ok: true, result: { posts: [{ id: 'p1', text: 'oi' }], asked: { tab: 'feed' } } });
    expect(link.calls).toEqual([['chirp.feed', { tab: 'feed' }]]);
  });

  it('commands that belong to the computer answer phone_unsupported without reaching it', async () => {
    const link = fakeLink();
    const pn = PN.createPhoneNet({ link, cache: PN.createCache(memStore()), message: (c) => `msg:${c}` });
    for (const type of ['chirp.world.open', 'chirp.love.adult.enable', 'code.run', 'live.on', 'routines.export']) {
      const r = await roundTrip(pn, type);
      expect(r.ok, type).toBe(false);
      expect(r.error).toEqual({ code: 'phone_unsupported', message: 'msg:phone_unsupported' });
    }
    expect(link.calls).toEqual([]);
  });

  it('keeps reads and gives them back marked stale when the computer is off; writes fail plainly', async () => {
    let t = 1000;
    const store = memStore();
    const link = fakeLink({ answer: (op) => (op === 'markets.watch.list' ? { items: [{ symbol: 'PETR4.SA', quote: { price: 38.2 } }] } : { ok: true }) });
    const pn = PN.createPhoneNet({ link, cache: PN.createCache(store, () => t), message: (c) => c });
    await roundTrip(pn, 'markets.watch.list', {});
    link.state = 'off';
    t = 5000;
    const r = await roundTrip(pn, 'markets.watch.list', {});
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ stale: true, offline: true, cachedAt: 1000 });
    expect(r.result.items[0]).toMatchObject({ symbol: 'PETR4.SA', stale: true, quote: { price: 38.2, stale: true } });
    const w = await roundTrip(pn, 'markets.watch.add', { symbol: 'AAPL' });
    expect(w).toMatchObject({ ok: false, error: { code: 'offline' } });
    const never = await roundTrip(pn, 'routines.list', {});
    expect(never).toMatchObject({ ok: false, error: { code: 'offline' } });
    // not paired at all: only what was kept
    link.paired = false;
    expect((await roundTrip(pn, 'markets.watch.list', {})).ok).toBe(true);
    expect((await roundTrip(pn, 'chirp.state', {})).error.code).toBe('not_paired');
  });

  it('the cache keys ignore key order, drop the oldest entries and skip huge answers', () => {
    expect(PN.cacheKey('a', { x: 1, y: { b: 2, a: 1 } })).toBe(PN.cacheKey('a', { y: { a: 1, b: 2 }, x: 1 }));
    const c = PN.createCache(memStore());
    for (let i = 0; i < PN.CACHE_KEYS + 5; i++) c.set(`k${i}`, { i });
    expect(c.get('k0')).toBe(null);
    expect(c.get(`k${PN.CACHE_KEYS + 4}`).result).toEqual({ i: PN.CACHE_KEYS + 4 });
    expect(c.set('big', { s: 'x'.repeat(PN.CACHE_MAX_CHARS) })).toBe(false);
  });

  it('live frames of the computer reach the modules as net live frames and the notice hook', () => {
    const link = fakeLink();
    const seen = [];
    const pn = PN.createPhoneNet({ link, cache: PN.createCache(memStore()), onLive: (type, d) => seen.push([type, d.threadId]) });
    const frames = [];
    pn.transport.onFrame = (f) => frames.push(f);
    link.emit('live', { type: 'chirp.dm', data: { threadId: 't1' } });
    link.emit('live', { nope: true });
    expect(frames).toEqual([{ kind: 'live', type: 'chirp.dm', data: { threadId: 't1' } }]);
    expect(seen).toEqual([['chirp.dm', 't1']]);
  });
});

describe('notifications and the state of each area', () => {
  it('a character message and a group mention become phone notifications, one per conversation', () => {
    const dm = EV.noticeFor('chirp.notify', { kind: 'dm', name: 'Ana', text: 'Oi!', threadId: 'ana' });
    expect(dm.text).toBe('Oi!');
    expect(dm.tag).toBe('dm:ana');
    expect(EV.noticeFor('chirp.notify', { kind: 'group', name: 'Leo', group: 'Amigos', text: 'x' })).toBe(null);
    expect(EV.noticeFor('chirp.notify', { kind: 'group', mention: true, name: 'Leo', group: 'Amigos', text: 'x', groupId: 'g' }).tag).toBe('group:g');
    expect(EV.noticeFor('chirp.notify', { kind: 'like' })).toBe(null);
    expect(EV.notifId('dm:ana')).toBe(EV.notifId('dm:ana'));
    expect(EV.notifId('dm:ana')).not.toBe(EV.notifId('dm:leo'));
  });

  it('on, allow, cached and off', () => {
    const chirp = EV.AREAS.find((a) => a.id === 'chirp');
    expect(EV.areaState(fakeLink(), chirp, null)).toBe('on');
    expect(EV.areaState(fakeLink({ grants: [] }), chirp, null)).toBe('allow');
    const c = PN.createCache(memStore());
    expect(EV.areaState(fakeLink({ state: 'off' }), chirp, c)).toBe('off');
    c.set('chirp.state|{}', { cast: [] });
    expect(EV.areaState(fakeLink({ state: 'off' }), chirp, c)).toBe('cached');
    expect(EV.areaState(fakeLink({ state: 'off' }), EV.AREAS.find((a) => a.id === 'look'), c)).toBe('on');
  });
});

describe('light Chirp on the phone alone', () => {
  it('fills a small feed from templates, takes posts, answers them later, likes and messages', () => {
    let t = 1_000_000;
    let r = 0;
    const lc = LC.createLocalChirp({ storage: memStore(), now: () => t, rand: () => { r = (r + 0.37) % 1; return r; } });
    expect(lc.catchUp()).toBe(4);
    expect(lc.catchUp()).toBe(0);
    const feed = lc.feed();
    expect(feed.length).toBe(4);
    for (const p of feed) {
      expect(p.line).toMatch(/^android\.ev\.lc\.post\.\d+$/);
      expect(Number(p.line.split('.').pop())).toBeLessThan(LC.POST_LINES);
      expect(LC.CAST.some((c) => c.id === p.authorId)).toBe(true);
    }
    const mine = lc.post('  Hoje foi longo  ');
    expect(mine.text).toBe('Hoje foi longo');
    expect(lc.feed()[0].replies).toEqual([]);
    t += 10 * 60_000;
    const later = lc.feed()[0];
    expect(later.replies.length).toBeGreaterThan(0);
    expect(later.replies[0].line).toMatch(/^android\.ev\.lc\.reply\.\d+$/);
    expect(lc.like(mine.id)).toEqual({ liked: true, likes: later.likes + 1 });
    expect(lc.like(mine.id).liked).toBe(false);
    expect(lc.post('   ')).toBe(null);
    t += 3 * LC.EVERY_MS;
    expect(lc.catchUp()).toBe(3);
    const th = lc.dm('lc-ana', 'Oi Ana');
    expect(th).toEqual([{ from: 'me', text: 'Oi Ana', at: t }]);
    t += 61_000;
    expect(lc.thread('lc-ana')[1].line).toMatch(/^android\.ev\.lc\.dm\.\d+$/);
    expect(lc.dm('nobody', 'x')).toBe(null);
  });

  it('every template line exists in all ten languages', () => {
    const parts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'i18n', 'parts');
    const en = JSON.parse(fs.readFileSync(path.join(parts, 'android-w13.en.json'), 'utf8'));
    const keys = [
      ...Array.from({ length: LC.POST_LINES }, (_, i) => `android.ev.lc.post.${i}`),
      ...Array.from({ length: LC.REPLY_LINES }, (_, i) => `android.ev.lc.reply.${i}`),
      ...Array.from({ length: LC.DM_LINES }, (_, i) => `android.ev.lc.dm.${i}`),
      ...LC.CAST.map((c) => `android.ev.light.role.${c.role}`)
    ];
    for (const code of ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru']) {
      const m = JSON.parse(fs.readFileSync(path.join(parts, `android-w13.${code}.json`), 'utf8'));
      expect(Object.keys(m).sort(), code).toEqual(Object.keys(en).sort());
      for (const k of keys) expect(m[k], `${code} ${k}`).toBeTruthy();
    }
    // the APK carries the app's own parts (android-*.json) even before the coordinator merges them
    expect(androidStreams(parts)).toEqual(expect.arrayContaining(['android', 'android-w13']));
    const pt = JSON.parse(fs.readFileSync(path.join(www, 'i18n', 'pt-BR.json'), 'utf8'));
    expect(pt['android.ev.light.post']).toBe('Postar');
  });
});

describe('phone events start routines', () => {
  const routines = [
    { id: 'r1', name: 'Carregando', enabled: true, trigger: { type: 'phone', event: 'charging' }, actions: [{ type: 'notify', title: 'Carregando', text: 'Bateria em {{level}}%' }] },
    { id: 'r2', name: 'Wi-Fi', enabled: true, trigger: { type: 'phone', event: 'wifi' }, actions: [{ type: 'notify', text: 'Wi-Fi' }, { type: 'chat', text: 'x' }] },
    { id: 'r3', name: 'Casa', enabled: true, trigger: { type: 'location', on: 'enter', place: { name: 'Casa', lat: -23.55, lon: -46.63, radiusM: 300 } }, actions: [{ type: 'notify', text: 'Chegou em {{place}}' }] },
    { id: 'r4', name: 'Off', enabled: false, trigger: { type: 'phone', event: 'charging' }, actions: [{ type: 'notify', text: 'never' }] }
  ];
  function setup({ online = true } = {}) {
    const sent = [];
    const local = [];
    let power = { level: 0.5, charging: false };
    const N = {
      power: async () => power, network: () => ({ online: true, wifi: false }), onNetwork: () => () => {},
      alertsAccess: async () => ({ granted: true }), watchAlerts: async () => true, watchPosition: () => true
    };
    const ev = PE.createPhoneEvents({ N, routines: () => routines, online: () => online, send: async (name, data) => { sent.push([name, data]); }, notifyLocal: (n) => local.push(n), store: memStore() });
    return { ev, sent, local, setPower: (p) => { power = p; } };
  }

  it('sends charging, battery low and Wi-Fi changes to the computer, not the first reading', async () => {
    const s = setup();
    await s.ev.checkPower();
    expect(s.sent).toEqual([]);
    s.setPower({ level: 0.5, charging: true });
    await s.ev.checkPower();
    s.setPower({ level: 0.1, charging: false });
    await s.ev.checkPower();
    await s.ev.onNet({ wifi: false });
    await s.ev.onNet({ wifi: true });
    expect(s.sent).toEqual([['phone.charging', { level: 50 }], ['phone.unplugged', { level: 10 }], ['phone.battery_low', { pct: 10 }], ['phone.wifi', {}]]);
    expect(s.local).toEqual([]);
  });

  it('with the computer off, notice-only routines run on the phone with their placeholders filled', async () => {
    const s = setup({ online: false });
    await s.ev.fire('phone.charging', { level: 80 });
    await s.ev.fire('phone.wifi', {});
    expect(s.local).toEqual([{ title: 'Carregando', text: 'Bateria em 80%', routineId: 'r1' }]);
    // entering the place of a routine (location), once per crossing
    await s.ev.onPosition({ lat: -23.56, lon: -46.65, acc: 20 });
    await s.ev.onPosition({ lat: -23.5501, lon: -46.6301, acc: 20 });
    await s.ev.onPosition({ lat: -23.5502, lon: -46.6302, acc: 20 });
    expect(s.local.slice(1)).toEqual([{ title: 'Casa', text: 'Chegou em Casa', routineId: 'r3' }]);
    expect(s.ev.log[0]).toMatchObject({ name: 'location', data: { routineId: 'r3', on: 'enter' } });
  });

  it('watches notifications and places only when a routine needs them', async () => {
    const s = setup();
    expect(await s.ev.sync()).toEqual({ alerts: false, geo: true });
    routines.push({ id: 'r5', name: 'Zap', enabled: true, trigger: { type: 'phone', event: 'notification', match: 'whatsapp' }, actions: [{ type: 'notify', text: '{{title}}' }] });
    expect(await s.ev.sync()).toEqual({ alerts: true, geo: true });
    expect(PE.runsHere(routines[1])).toBe(false);
    expect(PE.meters({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeGreaterThan(111000);
    expect(PE.phoneRoutines(routines).phone.map((r) => r.id)).toEqual(['r1', 'r2', 'r5']);
  });
});
