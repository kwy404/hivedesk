// Chirp, routines and markets for the Android app over the phone session: the new grants are off by default,
// every op maps to the engine command of the same name, routines.event only takes phone events, the phone can
// only pause or resume routines, and live frames reach a phone only after live.on and only while allowed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import registerPhone from '../../src/phone/index.js';
import { createEveryday, cleanPhoneEvent, liveGrant, LIVE_PER_SECOND } from '../../src/phone/everyday.js';
import { PhoneClient } from '../../ui/phone/core/client.js';
import { readInviteHash, deriveInvite } from '../../ui/phone/core/invite.js';
import { GRANTS, GRANT_NAMES, OPS, EVERYDAY_OPS, defaultGrants, allows } from '../../ui/phone/core/grants.js';
import { messageSpec } from '../../ui/phone/core/messages.js';
import { EN } from '../../ui/phone/strings.js';
import { linkPair, phoneIdentity, until } from './helpers.js';

const NEW = ['chirp.read', 'chirp.write', 'phone.routines', 'phone.markets'];

describe('everyday grants and ops', () => {
  it('adds four grants, all off by default, with desktop strings', () => {
    expect(GRANT_NAMES).toEqual(expect.arrayContaining(NEW));
    const d = defaultGrants();
    for (const g of NEW) {
      expect(d[g]).toBe(false);
      expect(GRANTS.find((x) => x.name === g).on).toBe(false);
      expect(EN[`phone.grant.${g}`]).toBeTruthy();
    }
  });

  it('maps reads and writes to separate grants and keeps the op names of the engine commands', () => {
    expect(OPS['chirp.feed'].grant).toBe('chirp.read');
    expect(OPS['chirp.dm.list'].grant).toBe('chirp.read');
    expect(OPS['favo.statement'].grant).toBe('chirp.read');
    expect(OPS['broker.portfolio'].grant).toBe('chirp.read');
    expect(OPS['chirp.post'].grant).toBe('chirp.write');
    expect(OPS['chirp.dm.send'].grant).toBe('chirp.write');
    expect(OPS['favo.pix'].grant).toBe('chirp.write');
    expect(OPS['broker.order'].grant).toBe('chirp.write');
    expect(OPS['routines.list'].grant).toBe('phone.routines');
    expect(OPS['routines.event'].grant).toBe('phone.routines');
    expect(OPS['markets.watch.alert'].grant).toBe('phone.markets');
    // the adult mode switches and world branches stay on the computer
    for (const op of ['chirp.love.adult.enable', 'chirp.love.adult.unlock', 'chirp.history.branch', 'chirp.world.open', 'routines.export', 'routines.import']) expect(OPS[op]).toBeUndefined();
    for (const [op, spec] of Object.entries(EVERYDAY_OPS)) {
      expect(op.length).toBeLessThanOrEqual(40);
      expect(spec.everyday).toBe(true);
    }
    expect(allows({ 'phone.markets': true }, OPS['live.on'])).toBe(true);
    expect(allows({}, OPS['live.on'])).toBe(false);
    expect(allows({ 'chirp.read': true }, OPS['chirp.post'])).toBe(false);
    expect(messageSpec('live')?.down).toBe(true);
    expect(messageSpec('live')?.up).toBe(false);
  });

  it('cleans phone events and the live grant of a frame', () => {
    expect(cleanPhoneEvent({ name: 'phone.charging', data: { level: 40, evil: { x: 1 }, 'bad key': 1 } })).toEqual({ name: 'phone.charging', data: { level: 40 } });
    expect(cleanPhoneEvent({ name: 'wifi', data: { ssid: 'Casa' } })).toEqual({ name: 'phone.wifi', data: { ssid: 'Casa' } });
    expect(cleanPhoneEvent({ name: 'phone.location', data: { routineId: 'r9', on: 'leave', lat: 1 } })).toEqual({ name: 'location', data: { routineId: 'r9', on: 'leave', via: 'phone' } });
    expect(() => cleanPhoneEvent({ name: 'location', data: {} })).toThrow();
    expect(() => cleanPhoneEvent({ name: 'pc.login' })).toThrow();
    expect(() => cleanPhoneEvent({ name: 'phone.reboot' })).toThrow();
    expect(liveGrant('chirp.dm')).toBe('chirp.read');
    expect(liveGrant('routines.ran')).toBe('phone.routines');
    expect(liveGrant('markets.watch')).toBe('phone.markets');
    expect(liveGrant('phone.alert')).toBe(null);
  });

  it('runs ops as the engine command, narrows routines.settings, and says when a part is missing', async () => {
    const calls = [];
    const ev = createEveryday({ hub: {}, run: async (type, data) => { calls.push([type, data]); if (type === 'markets.quote') throw new Error('unknown command: markets.quote'); return { ok: type }; } });
    expect(await ev.run('chirp.feed', { tab: 'feed' })).toEqual({ ok: 'chirp.feed' });
    await ev.run('routines.settings', { paused: true, quiet: { on: false } });
    await expect(ev.run('routines.settings', { quiet: { on: false } })).rejects.toMatchObject({ code: 'bad_request' });
    await ev.run('routines.event', { name: 'phone.wifi', data: { place: 'Casa' } });
    await expect(ev.run('markets.quote', { symbol: 'AAPL' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(ev.run('chirp.world.open', {})).rejects.toMatchObject({ code: 'bad_request' });
    expect(calls).toEqual([['chirp.feed', { tab: 'feed' }], ['routines.settings', { paused: true }], ['routines.event', { name: 'phone.wifi', data: { place: 'Casa' } }], ['markets.quote', { symbol: 'AAPL' }]]);
  });

  it('caps live frames per second, chatty ones first', () => {
    let t = 1000;
    const sent = [];
    const rec = { id: 's1', session: { state: 'open', send: (type, body) => sent.push(body.type) } };
    const ev = createEveryday({ hub: { store: { get: () => ({ grants: { 'chirp.read': true } }) } }, run: async () => ({}), now: () => t });
    return ev.run('live.on', {}, { rec, deviceId: 'd', grants: { 'chirp.read': true } }).then(() => {
      for (let i = 0; i < 40; i++) ev.forward('chirp.typing', { id: 'a' });
      for (let i = 0; i < 40; i++) ev.forward('chirp.dm', { threadId: 'x' });
      expect(sent.filter((x) => x === 'chirp.typing').length).toBe(Math.floor(LIVE_PER_SECOND / 2));
      expect(sent.length).toBe(LIVE_PER_SECOND);
      t += 1500;
      ev.forward('chirp.dm', { threadId: 'x', big: 'y'.repeat(70000) });
      expect(sent.length).toBe(LIVE_PER_SECOND + 1);
    });
  });
});

describe('a paired phone reaches Chirp, routines and markets, by grant', () => {
  let phone;
  let home;
  const handlers = new Map();
  const liveFns = new Set();
  const ran = [];
  const bus = { state: {}, live: (type, data) => { for (const fn of liveFns) fn(type, data); }, onLive: (fn) => { liveFns.add(fn); return () => liveFns.delete(fn); }, on: () => () => {} };
  const server = { command: (name, fn) => handlers.set(name, fn), route: () => {} };
  const run = async (type, data) => {
    ran.push([type, data]);
    if (type === 'chirp.feed') return { posts: [{ id: 'p1', text: 'Bom dia' }] };
    if (type === 'routines.list') return { routines: [{ id: 'r1', name: 'Carregando', enabled: true }], settings: { paused: false } };
    if (type === 'markets.quote') return { symbol: data.symbol, price: 10, stale: false };
    return {};
  };

  beforeAll(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'hivedesk-everyday-'));
    phone = await registerPhone({ bus, server, home, run, hostName: () => 'Studio PC', hubOptions: { handshakesPerMinute: 1000 }, inputRecord: '1' });
  });
  afterAll(async () => { await phone?.close(); fs.rmSync(home, { recursive: true, force: true }); });

  async function pair(grants) {
    const id = await phoneIdentity('ed25519');
    const inv = await phone.hub.createInvite();
    const { secret, pin } = readInviteHash(new URL(inv.url).hash);
    const d = await deriveInvite(secret);
    const { conn, link } = linkPair();
    phone.hub.accept(conn);
    const client = new PhoneClient({ identity: id.identity, deviceId: id.deviceId, name: 'Pixel 9' });
    const r = await client.pair(link, { topicId: d.topicId, psk: d.psk, pin });
    const req = await until(() => phone.hub.pairRequests().find((x) => x.device.deviceId === id.deviceId));
    const welcome = new Promise((res) => client.on('welcome', res));
    phone.hub.answerPair(req.requestId, { accept: true, sasMatches: true, grants: Object.fromEntries(GRANT_NAMES.map((n) => [n, n === 'phone.status' || grants.includes(n)])) });
    await r.decision;
    await welcome;
    return { client, deviceId: id.deviceId };
  }

  it('without the grants nothing runs; with them each op reaches its engine command', async () => {
    const denied = await pair([]);
    for (const op of ['chirp.feed', 'chirp.post', 'routines.list', 'markets.quote', 'live.on']) {
      await expect(denied.client.cmd(op, {})).rejects.toMatchObject({ code: 'not_granted' });
    }
    expect(ran).toEqual([]);
    denied.client.close();

    const reader = await pair(['chirp.read']);
    expect(await reader.client.cmd('chirp.feed', { tab: 'feed' })).toEqual({ posts: [{ id: 'p1', text: 'Bom dia' }] });
    await expect(reader.client.cmd('chirp.post', { text: 'oi' })).rejects.toMatchObject({ code: 'not_granted', grant: 'chirp.write' });
    reader.client.close();

    const { client, deviceId } = await pair(['chirp.read', 'chirp.write', 'phone.routines', 'phone.markets']);
    await client.cmd('chirp.post', { text: 'oi', tab: 'feed' });
    expect((await client.cmd('routines.list')).routines[0].id).toBe('r1');
    await client.cmd('routines.event', { name: 'phone.charging', data: { level: 80 } });
    await expect(client.cmd('routines.event', { name: 'pc.login' })).rejects.toMatchObject({ code: 'bad_request' });
    expect((await client.cmd('markets.quote', { symbol: 'PETR4.SA' })).price).toBe(10);
    expect(ran.map((x) => x[0])).toEqual(['chirp.feed', 'chirp.post', 'routines.list', 'routines.event', 'markets.quote']);
    expect(ran[3][1]).toEqual({ name: 'phone.charging', data: { level: 80 } });

    // live frames only after live.on, and only for allowed areas
    const got = [];
    client.on('remote', (m) => { if (m.t === 'live') got.push(m.body); });
    bus.live('chirp.dm', { threadId: 't1', message: { from: 'ana', text: 'Oi' } });
    expect((await client.cmd('live.on')).topics).toEqual(['chirp.read', 'phone.routines', 'phone.markets']);
    bus.live('chirp.dm', { threadId: 't1', message: { from: 'ana', text: 'Oi' } });
    bus.live('phone.alert', { v: 1 });
    await until(() => got.length >= 1);
    expect(got[0]).toEqual({ type: 'chirp.dm', data: { threadId: 't1', message: { from: 'ana', text: 'Oi' } } });
    phone.hub.setGrants(deviceId, { 'chirp.read': false });
    bus.live('chirp.dm', { threadId: 't2' });
    bus.live('routines.ran', { id: 'r1' });
    await until(() => got.length >= 2);
    expect(got.map((x) => x.type)).toEqual(['chirp.dm', 'routines.ran']);
    client.close();
  });
});
