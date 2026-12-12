// Phone and computer continuity without a cloud: the merge (last writer wins per message id, tombstones for
// deletes), the computer's shared copy with cursors, two devices syncing through it, the chat store's stamps,
// the file box, and the whole path through the phone hub with a real paired phone client.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { mergeConv, mergeTombs, stamp, cleanConv, createChatSync, batches, convTime, LIMITS } from '../../ui/chat/sync.js';
import { sendFile, receiveFile, syncSettings, createContinuity } from '../../ui/chat/continuity.js';
import * as realStore from '../../ui/chat/store.js';
import { createChatStore } from '../../src/sync/chats.js';
import { createFileBox, safeName, FILE_LIMITS } from '../../src/sync/files.js';
import registerSync, { createSettings } from '../../src/sync/index.js';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const msg = (id, content, ts, u = ts, role = 'user') => ({ id, role, content, ts, u });

/** A device's chat store in memory, with the same stamping as ui/chat/store.js. */
function memStore(clock) {
  const convs = new Map();
  const tombs = {};
  const listeners = new Set();
  return {
    convs,
    async list() { return [...convs.values()].map((c) => structuredClone(c)); },
    async get(id) { return convs.has(id) ? structuredClone(convs.get(id)) : null; },
    async tombs() { return { ...tombs }; },
    async put(c) {
      const s = stamp(convs.get(c.id) || null, structuredClone(c), clock());
      convs.set(c.id, s.conv);
      Object.assign(tombs, mergeTombs(tombs, s.tombs));
    },
    async remove(id) { convs.delete(id); tombs[`c:${id}`] = clock(); },
    async putSynced(c) { convs.set(c.id, structuredClone(c)); for (const fn of listeners) fn({ ids: [c.id], synced: true }); },
    async removeSynced(id) { convs.delete(id); },
    async addTombs(t) { Object.assign(tombs, mergeTombs(tombs, t)); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
}

function device(server, clock) {
  const store = memStore(clock);
  let st = {};
  const s = createChatSync({
    store,
    transport: { push: async (d) => server.push(structuredClone(d)), pull: async (d) => structuredClone(server.pull(d.since)) },
    state: { get: async () => st, set: async (x) => { st = x; } },
    now: clock
  });
  return { store, sync: () => s.sync(), state: () => st };
}

describe('merge', () => {
  const base = { id: 'c1', title: 'Hi', created: 1, mu: 1, messages: [msg('m1', 'oi', 10), msg('m2', 'ola', 20, 20, 'assistant')] };

  it('takes the newer copy of each message and keeps messages from both sides', () => {
    const a = { ...base, messages: [msg('m1', 'oi', 10), msg('m2', 'old answer', 20, 20, 'assistant')] };
    const b = { ...base, messages: [msg('m1', 'oi', 10), msg('m2', 'new answer', 20, 30, 'assistant'), msg('m3', 'more', 40)] };
    const m = mergeConv(a, b);
    expect(m.messages.map((x) => x.content)).toEqual(['oi', 'new answer', 'more']);
    expect(mergeConv(b, a)).toEqual(m);
    expect(mergeConv(m, m)).toEqual(m);
  });

  it('a message deleted after its last write stays deleted; written again after the delete, it comes back', () => {
    expect(mergeConv(base, null, { 'm:c1:m2': 25 }).messages.map((x) => x.id)).toEqual(['m1']);
    expect(mergeConv(base, null, { 'm:c1:m2': 15 }).messages.map((x) => x.id)).toEqual(['m1', 'm2']);
  });

  it('a conversation deleted after its last write anywhere is gone; a later message keeps it', () => {
    expect(mergeConv(base, null, { 'c:c1': 25 })).toBeNull();
    const later = { ...base, messages: [...base.messages, msg('m9', 'still here', 30)] };
    expect(mergeConv(later, base, { 'c:c1': 25 })).not.toBeNull();
  });

  it('the newer title and pin win', () => {
    const a = { ...base, title: 'Old', mu: 5 };
    const b = { ...base, title: 'Renamed', pinned: true, mu: 9 };
    expect(mergeConv(a, b)).toMatchObject({ title: 'Renamed', pinned: true });
  });

  it('stamps what changed when a device saves, and tombstones removed messages', () => {
    const prev = { ...base, messages: [msg('m1', 'oi', 10, 10), msg('m2', 'ola', 20, 20)] };
    const next = { ...base, messages: [{ id: 'm1', role: 'user', content: 'oi', ts: 10 }, { id: 'm3', role: 'user', content: 'new', ts: 50 }] };
    const s = stamp(prev, next, 100);
    expect(s.conv.messages.map((m) => m.u)).toEqual([10, 100]);
    expect(s.tombs).toEqual({ 'm:c1:m2': 100 });
    expect(s.conv.mu).toBe(1);
    expect(stamp(prev, { ...prev, title: 'X' }, 100).conv.mu).toBe(100);
  });

  it('leaves big inline pictures and file blobs out of what travels', () => {
    const big = 'data:image/png;base64,' + 'A'.repeat(LIMITS.image + 10);
    const c = cleanConv({ id: 'c', messages: [{ id: 'm', role: 'assistant', content: '', ts: 1, images: [{ url: big }, { url: '/api/image/file?id=1' }], files: [{ name: 'a.pdf', blob: {} }], streaming: true }] });
    expect(c.messages[0].images).toEqual([{ url: '/api/image/file?id=1' }]);
    expect(c.messages[0].files).toEqual([{ name: 'a.pdf' }]);
    expect(c.messages[0].streaming).toBeUndefined();
  });

  it('cuts large pushes into batches', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, text: 'x'.repeat(100) }));
    const b = batches(items, 350);
    expect(b.flat()).toHaveLength(10);
    expect(b.length).toBeGreaterThan(2);
  });
});

describe("the computer's shared copy", () => {
  it('assigns a sequence to each push, pulls by cursor and survives a restart', () => {
    const dir = tmp('hd-sync-');
    const s = createChatStore({ dir, saveMs: 0, now: () => 1000 });
    expect(s.push({ convs: [{ id: 'a', created: 1, messages: [msg('m1', 'oi', 5)] }] })).toEqual({ seq: 1, changed: 1 });
    expect(s.push({ convs: [{ id: 'a', created: 1, messages: [msg('m1', 'oi', 5)] }] }).changed).toBe(0);
    s.push({ convs: [{ id: 'b', created: 2, messages: [msg('m1', 'x', 6)] }] });
    expect(s.pull(0).convs.map((c) => c.id)).toEqual(['a', 'b']);
    expect(s.pull(1).convs.map((c) => c.id)).toEqual(['b']);
    expect(s.pull(2)).toMatchObject({ convs: [], seq: 2 });
    s.push({ tombs: { 'c:a': 900 } });
    expect(s.pull(2)).toMatchObject({ convs: [], tombs: { 'c:a': 900 }, seq: 3 });
    const again = createChatStore({ dir, saveMs: 0 });
    expect(again.seq).toBe(3);
    expect(again.get('a')).toBeNull();
    expect(again.get('b').messages[0].content).toBe('x');
  });

  it('refuses tombstones from the far future and junk ids', () => {
    const s = createChatStore({ dir: tmp('hd-sync-'), saveMs: 0, now: () => 1000 });
    expect(s.push({ tombs: { 'c:a': 1000 + 2 * 864e5, '../x': 5, 'c:b': 500 } }).changed).toBe(1);
    expect(Object.keys(s.tombs())).toEqual(['c:b']);
  });

  it('pages a big pull without splitting one push', () => {
    const s = createChatStore({ dir: tmp('hd-sync-'), saveMs: 0 });
    const long = 'y'.repeat(190_000);
    const two = (i) => [msg('m', long, i), msg('n', long, i + 0.5)];
    s.push({ convs: [1, 2, 3].map((i) => ({ id: `p${i}`, created: i, messages: two(i) })) });
    s.push({ convs: [4, 5].map((i) => ({ id: `p${i}`, created: i, messages: two(i) })) });
    const r1 = s.pull(0);
    expect(r1.convs).toHaveLength(3);
    expect(r1).toMatchObject({ seq: 1, more: true });
    const r2 = s.pull(r1.seq);
    expect(r2.convs.map((c) => c.id)).toEqual(['p4', 'p5']);
    expect(r2.more).toBe(false);
  });
});

describe('two devices through the computer', () => {
  it('start a chat on the phone, continue on the computer, delete and edit on either side', async () => {
    let t = 1000;
    const clock = () => (t += 10);
    const server = createChatStore({ dir: tmp('hd-sync-'), saveMs: 0, now: () => t });
    const phone = device(server, clock);
    const pc = device(server, clock);

    await phone.store.put({ id: 'c1', title: 'Viagem', created: t, messages: [msg('m1', 'roteiro para Lisboa', t)] });
    await phone.sync();
    expect((await pc.sync()).got).toBe(1);
    const there = await pc.store.get('c1');
    expect(there.messages[0].content).toBe('roteiro para Lisboa');

    // The computer answers and asks more; the phone sees it.
    there.messages.push(msg('m2', 'Dia 1: Alfama', t + 1, undefined, 'assistant'), msg('m3', 'e o dia 2?', t + 2));
    await pc.store.put(there);
    await pc.sync();
    await phone.sync();
    expect((await phone.store.get('c1')).messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);

    // The phone deletes one message; the computer drops it too.
    const p = await phone.store.get('c1');
    p.messages = p.messages.filter((m) => m.id !== 'm2');
    await phone.store.put(p);
    await phone.sync();
    await pc.sync();
    expect((await pc.store.get('c1')).messages.map((m) => m.id)).toEqual(['m1', 'm3']);

    // Both edit the same message: the later write wins on both.
    const a = await phone.store.get('c1');
    a.messages[1] = { ...a.messages[1], content: 'e o dia 2? (celular)' };
    await phone.store.put(a);
    const b = await pc.store.get('c1');
    b.messages[1] = { ...b.messages[1], content: 'e o dia 2? (computador)' };
    await pc.store.put(b);
    await phone.sync();
    await pc.sync();
    await phone.sync();
    expect((await phone.store.get('c1')).messages[1].content).toBe('e o dia 2? (computador)');
    expect((await pc.store.get('c1')).messages[1].content).toBe('e o dia 2? (computador)');

    // The computer deletes the conversation: gone on the phone.
    await pc.store.remove('c1');
    await pc.sync();
    expect((await phone.sync()).removed).toBe(1);
    expect(await phone.store.get('c1')).toBeNull();
  });

  it('runs one sync at a time and sends nothing when nothing changed', async () => {
    let t = 1;
    const server = createChatStore({ dir: tmp('hd-sync-'), saveMs: 0 });
    let pushes = 0;
    const store = memStore(() => (t += 1));
    const s = createChatSync({ store, transport: { push: async (d) => { pushes += 1; return server.push(d); }, pull: async (d) => server.pull(d.since) }, state: { get: async () => ({}), set: async () => {} } });
    await store.put({ id: 'x', created: 1, messages: [msg('m', 'a', 1)] });
    const [r1, r2] = await Promise.all([s.sync(), s.sync()]);
    expect(r1).toBe(r2);
    expect(pushes).toBe(1);
  });
});

describe('the chat store of the app', () => {
  it('stamps messages, leaves tombstones and tells listeners which changes came from the other device', async () => {
    const seen = [];
    const off = realStore.onChange((e) => seen.push(e));
    await realStore.put({ id: 'sx1', title: 'a', created: 1, updated: 1, messages: [{ id: 'm1', role: 'user', content: 'oi', ts: 1 }, { id: 'm2', role: 'user', content: 'b', ts: 2 }] });
    const saved = await realStore.get('sx1');
    expect(saved.messages[0].u).toBeGreaterThan(0);
    expect(saved.mu).toBeGreaterThan(0);
    await realStore.put({ ...saved, messages: saved.messages.slice(0, 1) });
    expect(Object.keys(await realStore.tombs())).toContain('m:sx1:m2');
    await realStore.putSynced({ id: 'sx2', title: 'from the phone', created: 1, messages: [] });
    await realStore.remove('sx1');
    expect((await realStore.tombs())['c:sx1']).toBeGreaterThan(0);
    expect(seen.map((e) => e.synced)).toEqual([false, false, true, false]);
    off();
  });
});

describe('settings', () => {
  it('the newer language and effort win, on the computer and on the device', async () => {
    let t = 100;
    const s = createSettings(tmp('hd-sync-'), () => t);
    expect(s.put({ locale: { v: 'pt-BR', t: 50 }, effort: { v: 'nope', t: 50 }, other: { v: 1, t: 50 } }).settings).toEqual({ locale: { v: 'pt-BR', t: 50 } });
    expect(s.put({ locale: { v: 'en', t: 40 } }).changed).toBe(false);
    let current = { locale: 'en', effort: 'auto' };
    let saved = { locale: { v: 'en', t: 10 } };
    const r = await syncSettings({
      read: () => current, apply: (k, v) => { current = { ...current, [k]: v }; },
      load: async () => saved, save: async (m) => { saved = m; },
      get: async () => ({ settings: s.get() }), put: async (m) => ({ settings: s.put(m).settings }), now: () => t
    });
    expect(r.applied).toEqual(['locale']);
    expect(current.locale).toBe('pt-BR');
    expect(s.get().effort.v).toBe('auto');
  });
});

describe('the file box', () => {
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

  it('takes a file in parts, checks it, and gives it back in parts', async () => {
    const box = createFileBox({ dir: tmp('hd-files-') });
    const bytes = crypto.randomBytes(FILE_LIMITS.chunk + 1000);
    const call = async (op, a) => (op === 'begin' ? box.begin(a, 'phone') : box[op](a));
    const entry = await sendFile({ call, bytes: new Uint8Array(bytes), name: '../notas da aula.pdf', mime: 'application/pdf' });
    expect(entry).toMatchObject({ name: 'notas da aula.pdf', size: bytes.length, from: 'phone', to: 'pc', delivered: false });
    expect(fs.readFileSync(box.pathOf(entry.fileId)).equals(bytes)).toBe(true);
    const back = await receiveFile({ call: async (op, a) => box.read(a), file: entry });
    expect(Buffer.from(back).equals(bytes)).toBe(true);
    expect(box.done({ fileId: entry.fileId }).delivered).toBe(true);
    expect(box.list({ to: 'pc' })).toHaveLength(1);
    expect(box.list({ to: 'phone' })).toHaveLength(0);
  });

  it('refuses a damaged file, parts out of order and files over the limit', () => {
    const box = createFileBox({ dir: tmp('hd-files-') });
    const b = box.begin({ name: 'a.txt', size: 3, sha256: sha(Buffer.from('abc')) }, 'pc');
    expect(() => box.chunk({ fileId: b.fileId, index: 1, data: 'YQ==' })).toThrow(/part 0/);
    box.chunk({ fileId: b.fileId, index: 0, data: Buffer.from('abd').toString('base64') });
    expect(() => box.end({ fileId: b.fileId })).toThrow(expect.objectContaining({ code: 'bad_checksum' }));
    expect(() => box.begin({ name: 'big', size: FILE_LIMITS.size + 1, sha256: sha('x') }, 'pc')).toThrow(expect.objectContaining({ code: 'too_large' }));
    expect(safeName('C:\\x\\con.txt')).toBe('_con.txt');
  });
});

describe('end to end through the phone hub', () => {
  let app;
  let phone;
  let sync;
  let client;
  const changed = [];

  beforeAll(async () => {
    const { startHive } = await import('../../src/index.js');
    const registerPhone = (await import('../../src/phone/index.js')).default;
    const { PhoneClient } = await import('../../ui/phone/core/client.js');
    const { readInviteHash, deriveInvite } = await import('../../ui/phone/core/invite.js');
    const { GRANT_NAMES } = await import('../../ui/phone/core/grants.js');
    const { linkPair, phoneIdentity, until } = await import('../phone/helpers.js');
    const dir = tmp('hivedesk-sync-');
    app = await startHive({ dir, demo: true, demoDelayMs: 0, demoApproveMs: 0, autoStartDemo: false, city: false });
    // A second registration on the same engine, under its own command names, is not possible: the engine
    // already loaded src/sync. Use it, and give the phone hub of this test the same instance.
    sync = app.sync || registerSync({ bus: app.bus, server: app.server, config: { home: app.home } });
    phone = await registerPhone({
      bus: app.bus, server: { command: () => {}, route: () => {} }, home: path.join(app.home, 'phone-test'), p2p: null, hostName: () => 'Studio PC', sync,
      hubOptions: { handshakesPerMinute: 1000 }, run: (type, data) => app.server.runCommand(type, data, null, { kind: 'user' })
    });
    const id = await phoneIdentity();
    const inv = await phone.hub.createInvite();
    const { secret, pin } = readInviteHash(new URL(inv.url).hash);
    const d = await deriveInvite(secret);
    const { conn, link } = linkPair();
    phone.hub.accept(conn);
    client = new PhoneClient({ identity: id.identity, deviceId: id.deviceId, name: 'Pixel 9' });
    const r = await client.pair(link, { topicId: d.topicId, psk: d.psk, pin });
    const req = await until(() => phone.hub.pairRequests().find((x) => x.device.deviceId === id.deviceId));
    const welcome = new Promise((res) => client.on('welcome', res));
    phone.hub.answerPair(req.requestId, { accept: true, sasMatches: true, grants: Object.fromEntries(GRANT_NAMES.map((n) => [n, n === 'phone.status' || n === 'phone.crew'])) });
    await r.decision;
    await welcome;
    client.on('remote', (m) => { if (m.t === 'sync.changed') changed.push(m.body); });
  });

  afterAll(async () => {
    client?.close();
    await phone?.close();
    await app?.close();
  });

  const pc = (type, data) => app.server.runCommand(type, data, null, { kind: 'user' });

  it('a chat started on the phone is on the computer, and the computer answer reaches the phone', async () => {
    const now = Date.now();
    await client.cmd('sync.push', { convs: [{ id: 'phone1', title: 'Receita', created: now, mu: now, messages: [msg('m1', 'bolo de cenoura', now)] }], tombs: {} });
    const got = await pc('sync.chats.pull', { since: 0 });
    expect(got.convs.find((c) => c.id === 'phone1').messages[0].content).toBe('bolo de cenoura');
    const conv = got.convs.find((c) => c.id === 'phone1');
    conv.messages.push(msg('m2', '3 cenouras, 3 ovos', now + 5, now + 5, 'assistant'));
    await pc('sync.chats.push', { convs: [conv], tombs: {} });
    await new Promise((r) => setTimeout(r, 50));
    expect(changed.some((c) => c.what === 'chats')).toBe(true);
    const back = await client.cmd('sync.pull', { since: 0 });
    expect(back.convs.find((c) => c.id === 'phone1').messages.map((m) => m.content)).toEqual(['bolo de cenoura', '3 cenouras, 3 ovos']);
  });

  it('files go both ways, checked on arrival', async () => {
    const photo = new Uint8Array(crypto.randomBytes(300_000));
    const entry = await sendFile({ call: (op, a) => client.cmd(`file.${op}`, a), bytes: photo, name: 'foto.jpg', mime: 'image/jpeg' });
    expect(entry.to).toBe('pc');
    const onPc = (await pc('sync.file.list', { to: 'pc' })).files.find((f) => f.fileId === entry.fileId);
    expect(onPc.size).toBe(photo.length);
    expect(fs.readFileSync(sync.files.pathOf(entry.fileId)).equals(Buffer.from(photo))).toBe(true);

    const doc = new TextEncoder().encode('resumo da aula');
    const sent = await sendFile({ call: (op, a) => pc(`sync.file.${op}`, a), bytes: doc, name: 'resumo.txt', mime: 'text/plain' });
    await new Promise((r) => setTimeout(r, 50));
    expect(changed.some((c) => c.what === 'file' && c.file.fileId === sent.fileId)).toBe(true);
    const list = (await client.cmd('file.list', {})).files;
    expect(list.map((f) => f.fileId)).toContain(sent.fileId);
    expect(list.map((f) => f.fileId)).not.toContain(entry.fileId);
    const bytes = await receiveFile({ call: (op, a) => client.cmd('file.read', a), file: list.find((f) => f.fileId === sent.fileId) });
    expect(new TextDecoder().decode(bytes)).toBe('resumo da aula');
    await client.cmd('file.done', { fileId: sent.fileId });
    expect((await pc('sync.file.list', { to: 'phone' })).files[0].delivered).toBe(true);
    // The phone cannot read what was sent to the computer.
    await expect(client.cmd('file.read', { fileId: entry.fileId })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('settings travel too', async () => {
    const r = await client.cmd('sync.settings', { settings: { locale: { v: 'pt-BR', t: Date.now() } } });
    expect(r.settings.locale.v).toBe('pt-BR');
    expect((await pc('sync.settings.get')).settings.locale.v).toBe('pt-BR');
  });

  it('the device driver syncs a phone store through the session', async () => {
    const store = memStore(() => Date.now());
    let st = {};
    const c = createContinuity({ store, call: (op, a) => client.cmd(op === 'push' ? 'sync.push' : 'sync.pull', a), state: { get: async () => st, set: async (x) => { st = x; } } });
    await store.put({ id: 'phone2', title: 'Treino', created: Date.now(), messages: [msg('m1', 'treino de pernas', Date.now())] });
    c.start();
    const r = await c.syncNow();
    c.stop();
    expect(r.sent).toBeGreaterThanOrEqual(1);
    expect(store.convs.has('phone1')).toBe(true);
    expect((await pc('sync.chats.pull', { since: 0 })).convs.some((x) => x.id === 'phone2')).toBe(true);
    expect(convTime(store.convs.get('phone1'))).toBeGreaterThan(0);
  });
});
