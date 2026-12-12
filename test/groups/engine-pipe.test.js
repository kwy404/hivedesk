// The groups.* commands of two real engines, joined the way the Groups panel does it over the internet: the
// windows carry the data channel (a relay here stands in for WebRTC through the public relays) and the engines
// run the handshake. Then a message and a picture each way, and the file route.
import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import { EventBus } from '../../src/bus.js';
import { createServer } from '../../src/server.js';
import { connect } from '../../src/ws.js';
import { attachP2P } from '../../src/p2p/engine.js';
import registerGroups from '../../src/groups/index.js';
import { cleanHomes, tempHome, until } from '../p2p/helpers.js';

const open = [];
afterEach(async () => {
  for (const x of open.splice(0)) await x();
  cleanHomes();
});

async function engine(name) {
  const bus = new EventBus({});
  const server = createServer({ bus, hive: {}, scheduler: { prompts: new Map() }, approvals: {}, playbooks: {}, toolbox: {}, version: 'test' });
  const home = tempHome(name);
  const p2p = attachP2P({ bus, server: { command: server.command, route: server.route }, config: { home, name }, nodeOptions: { iterations: 1000, handshakeMs: 4000 } });
  const groups = registerGroups({ bus, server: { command: server.command, route: server.route }, config: { home }, p2p, name: () => name });
  await server.listen(0);
  open.push(async () => { groups.close(); await p2p.close(); await server.close(); bus.close(); });
  return { bus, server, p2p, name };
}

async function windowOf(e) {
  const ws = await connect(`ws://127.0.0.1:${e.server.port}/ws?t=${e.server.token}`, { headers: { host: `127.0.0.1:${e.server.port}` } });
  let next = 1;
  const waiting = new Map();
  const listeners = new Set();
  ws.on('message', (text) => {
    const m = JSON.parse(text);
    if (m.kind === 'reply') {
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.ok) w.resolve(m.result); else w.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
    } else if (m.kind === 'live') for (const fn of listeners) fn(m);
  });
  const command = (type, data = {}) => new Promise((resolve, reject) => {
    const id = `w${next++}`;
    waiting.set(id, { resolve, reject });
    ws.sendJson({ kind: 'command', id, type, data });
  });
  open.push(async () => ws.close());
  return { command, onLive: (fn) => listeners.add(fn) };
}

/** The data channel between two windows, like the relay of test/p2p/pipe.test.js. */
function relay(a, b) {
  const ends = { a: null, b: null };
  const early = { a: [], b: [] };
  const deliver = (to, data) => (to === 'a' ? a : b).command('p2p.pipe.in', { pipeId: ends[to], data }).catch(() => {});
  const wire = (w, side, other) => w.onLive((m) => {
    if (m.type !== 'p2p.pipe.out') return;
    if (!ends[side]) early[side].push(m.data);
    else if (m.data.pipeId === ends[side]) deliver(other, m.data.data);
  });
  wire(a, 'a', 'b');
  wire(b, 'b', 'a');
  const set = (side, id) => {
    ends[side] = id;
    for (const f of early[side].splice(0)) if (f.pipeId === id) deliver(side === 'a' ? 'b' : 'a', f.data);
  };
  return { setA: (id) => set('a', id), setB: (id) => set('b', id) };
}

const get = (e, path) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: e.server.port, path, headers: { authorization: `Bearer ${e.server.token}` } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }));
  }).on('error', reject);
});

describe('groups through the engines and their windows', () => {
  it('invite, join through the windows, text and a picture both ways', async () => {
    const ana = await engine('Ana');
    const bia = await engine('Bia');
    const aw = await windowOf(ana);
    const bw = await windowOf(bia);
    const { group } = await aw.command('groups.create', { name: 'Turma' });
    const inv = await aw.command('groups.invite', { g: group.id });
    expect(inv.words).toHaveLength(6);
    expect(inv.rendezvous.topic).toBeTruthy();
    const j = await bw.command('groups.join', { words: inv.words.join(' ') });
    expect(j.rendezvous).toEqual(inv.rendezvous);
    const r = relay(aw, bw);
    r.setA((await aw.command('p2p.pipe.open', {})).pipeId);
    r.setB((await bw.command('p2p.pipe.open', { joinId: j.p2pJoinId })).pipeId);
    await until(async () => (await bw.command('groups.join.status', { joinId: j.joinId })).phase === 'joined', 6000);

    await aw.command('groups.send', { g: group.id, text: 'bem-vinda' });
    await until(async () => (await bw.command('groups.messages', { g: group.id })).messages.some((m) => m.text === 'bem-vinda' && m.name === 'Ana'));
    const pic = crypto.randomBytes(300_000);
    const sent = await bw.command('groups.file', { g: group.id, name: 'mapa.png', mime: 'image/png', data: pic.toString('base64') });
    await until(async () => (await aw.command('groups.messages', { g: group.id })).messages.find((m) => m.id === sent.message.id)?.file?.have, 6000);
    const got = await get(ana, `/api/groups/file?g=${group.id}&id=${sent.message.file.fileId}`);
    expect(got.status).toBe(200);
    expect(got.type).toBe('image/png');
    expect(got.body.equals(pic)).toBe(true);
    expect((await get(ana, `/api/groups/file?g=${group.id}&id=gf_0000000000000000`)).status).toBe(404);
    const list = (await aw.command('groups.list')).groups[0];
    expect(list.members.map((m) => m.name).sort()).toEqual(['Ana', 'Bia']);
  });

  it('wrong words fail plainly and leave no group behind', async () => {
    const ana = await engine('Ana');
    const bia = await engine('Bia');
    const aw = await windowOf(ana);
    const bw = await windowOf(bia);
    const { group } = await aw.command('groups.create', { name: 'Turma' });
    await aw.command('groups.invite', { g: group.id });
    await expect(bw.command('groups.join', { words: 'only three words' })).rejects.toMatchObject({ code: 'bad_words' });
    expect((await bw.command('groups.list')).groups).toEqual([]);
  });
});
