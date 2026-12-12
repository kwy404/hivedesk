// @vitest-environment happy-dom
// The social tabs of Chirp in the page, driven by the real core and social engine in the same process (no socket):
// DMs with a reply and read receipts, group chats with a poll, the love graph, Carreira, Fotos, and the first-run
// Adult mode step (never for the study profile).
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import createSocial from '../../../src/chirp/social/index.js';

vi.mock('../../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(10); } return false; };
const sheet = (name, extra = {}) => ({ name, age: 30, job: 'software developer', bio: 'b', archetype: 'programmer', traits: { o: 0.6, c: 0.5, e: 0.8, a: 0.5, n: 0.5 }, ...extra });

let ui; let social; let chirp; let common;
beforeAll(async () => {
  globalThis.__chirpSocialNoAuto = true;
  const listeners = new Set();
  chirp = createChirp({ bus: { live: (type, data) => { for (const fn of listeners) fn(type, data); } }, turn: async () => ({ text: 'sounds good' }) });
  chirp.setSettings({ budget: { textPerHour: 600 } });
  for (const n of ['Ana Lima', 'Bia Rocha', 'Caio Dias', 'Duda Prado']) chirp.characters.add(sheet(n));
  social = createSocial(chirp, { wait: async () => {}, random: () => 0.5 });
  chirp.use(social);
  const core = {
    'chirp.characters': () => ({ cast: chirp.characters.list().map((c) => ({ id: c.id, name: c.name, handle: c.handle, job: c.job })) }),
    'chirp.feed': (d) => chirp.feed(d),
    'chirp.thread': (d) => chirp.thread(d.id),
    'chirp.post': (d) => chirp.post({ authorId: 'me', text: d.text, tab: d.tab }),
    'chirp.react': (d) => chirp.react(d.id, 'me', 'like'),
  };
  common = await import('../../../ui/chirp/social/common.js');
  common.setLink({
    command: async (type, data) => (core[type] ? core[type](data) : social.call(type, data)),
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    tts: async () => ({ ok: false }),
  });
  (await import('../../../ui/js/notify.js')).init();
  ui = await import('../../../ui/chirp/social/index.js');
});

describe('chirp social tabs in the page', () => {
  it('registers Carreira and Fotos as tabs, Messages, Groups and Love as sections, and a profile extra', async () => {
    const got = [];
    const sections = [];
    const extras = [];
    expect(ui.registerTabs({ registerTab: (id, render) => got.push([id, typeof render]), registerSection: (id, def) => sections.push([id, def.labelKey]), addProfileExtra: (fn) => extras.push(fn) })).toBe(true);
    expect(got.map((x) => x[0])).toEqual(['carreira', 'fotos']);
    expect(sections.map((x) => x[0])).toEqual(['dms', 'grupos', 'amor']);
    const el = await extras[0]('ana_lima');
    expect(el.querySelector('button')).toBeTruthy();
    const host = document.createElement('div');
    let left = null;
    const def = {};
    ui.registerTabs({ registerTab: () => {}, registerSection: (id, d) => { def[id] = d; } });
    def.dms.render(host, { onLeave: (fn) => { left = fn; } });
    expect(host.querySelector('.cs-mount')).toBeTruthy();
    expect(typeof left).toBe('function');
    left();
  });

  it('DMs: open a chat, send, see the read receipt and the reply live, with a notification toast', async () => {
    ui.watchMessages();
    const host = document.createElement('div');
    document.body.append(host);
    const { renderDms } = await import('../../../ui/chirp/social/dms.js');
    renderDms(host, { open: 'ana_lima' });
    expect(await until(() => host.querySelector('.cs-input'))).toBe(true);
    const input = host.querySelector('.cs-input');
    input.value = 'hey Ana, coffee later?';
    host.querySelector('.cs-send').click();
    expect(await until(() => host.querySelectorAll('.cs-msg').length >= 2)).toBe(true);
    await social.flush();
    expect(await until(() => host.querySelector('.cs-msg.mine .cs-tick.read'))).toBe(true);
    expect(host.querySelector('.cs-msg:not(.mine) .cs-text').textContent.length).toBeGreaterThan(0);
    // a character starts a chat while another chat is open: a toast appears
    await social.ctx.dms.initiate('bia_rocha', 'gossip');
    expect(await until(() => document.querySelector('.ntoasts')?.textContent.includes('Bia Rocha'))).toBe(true);
    host.remove();
  });

  it('groups: the six real-life groups appear, and a poll gets votes', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const { renderGroups } = await import('../../../ui/chirp/social/groups.js');
    renderGroups(host);
    expect(await until(() => host.querySelectorAll('.cs-list .cs-row').length === 6)).toBe(true);
    host.querySelector('.cs-list .cs-row').click();
    expect(await until(() => host.querySelector('.cs-compose'))).toBe(true);
    const id = (await social.call('chirp.group.list')).groups[0].id;
    const open = await social.call('chirp.group.open', { id });
    await social.call('chirp.group.send', { id: open.id, kind: 'poll', text: 'Pizza?', poll: { options: ['Yes', 'No'] } });
    await social.flush();
    expect(await until(() => host.querySelector('.cs-poll .cs-opt'))).toBe(true);
    host.remove();
  });

  it('love graph, Carreira and Fotos render from the engine', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const { renderLove } = await import('../../../ui/chirp/social/love.js');
    renderLove(host);
    expect(await until(() => host.querySelectorAll('.cs-graph svg .nd').length === 5)).toBe(true);
    expect(await until(() => host.querySelector('.cs-adult .btn'))).toBe(true);
    host.innerHTML = '';
    await social.call('chirp.career.postJob');
    const { renderCareer } = await import('../../../ui/chirp/social/career.js');
    renderCareer(host);
    expect(await until(() => host.querySelector('.cs-job'))).toBe(true);
    host.innerHTML = '';
    await social.call('chirp.photos.story', { text: 'hello' });
    const { renderPhotos } = await import('../../../ui/chirp/social/photos.js');
    renderPhotos(host);
    expect(await until(() => host.querySelector('.cs-story'))).toBe(true);
    host.remove();
  });

  it('first run: the Adult mode question is skipped for the study profile and one tap turns it on', async () => {
    const { askAdultOnboarding } = await import('../../../ui/chirp/social/adult.js');
    expect(await askAdultOnboarding({ profile: 'study' })).toBeNull();
    expect(document.querySelector('.cs-ob')).toBeNull();
    const p = askAdultOnboarding({ profile: 'everyday' });
    expect(await until(() => document.querySelector('.cs-ob .btn-primary'))).toBe(true);
    document.querySelector('.cs-ob .btn-primary').click();
    expect(await p).toBe(true);
    expect((await social.call('chirp.love.adult.status')).enabled).toBe(true);
    expect(await askAdultOnboarding({ profile: 'everyday' })).toBeNull();
  });
});
