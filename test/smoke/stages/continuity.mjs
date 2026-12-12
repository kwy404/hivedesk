// Smoke stage "continuity": phone and computer continuity against the PACKAGED engine, with no cloud.
// It starts a second engine from the same package (the computer, its own home folder), and plays the phone
// with the package's own phone protocol client (ui/phone/core/client.js) over the engine's phone pipe, the
// path the desktop window uses for the WebRTC data channel (phone.pipe.open / phone.pipe.in / live
// phone.pipe.out). Then:
//   pair       invite, handshake, the six words, Accept with "send requests and chat" (phone.crew)
//   chat       a chat started on the phone is on the computer; the computer's reply reaches the phone's store
//              (ui/chat/continuity.js, the same driver the Android app runs), and the phone was told to sync
//   files      a picture from the phone arrives on the computer (bytes over GET /api/sync/file); a file from
//              the computer arrives on the phone, SHA-256 checked
// Fails with the step that broke; never skips (nothing here needs special hardware).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { startEngine, freePort, engineClient } from '../lib/engine.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A WebSocket command client for one engine: commands, live frames. The phone pipe belongs to this socket. */
function wsClient(baseUrl, token) {
  const u = new URL(baseUrl);
  const ws = new globalThis.WebSocket(`ws://${u.host}/ws?t=${encodeURIComponent(token)}`);
  const pending = new Map();
  const live = new Set();
  let seq = 0;
  const opened = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the WebSocket of the second engine did not open')), 20000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('the WebSocket of the second engine failed')); });
  });
  ws.addEventListener('message', (e) => {
    let f;
    try { f = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8')); } catch { return; }
    if (f.kind === 'reply') {
      const p = pending.get(f.id);
      if (!p) return;
      pending.delete(f.id);
      if (f.ok) p.resolve(f.result); else p.reject(Object.assign(new Error(`${p.type}: ${f.error?.code}: ${f.error?.message}`), { code: f.error?.code }));
    } else if (f.kind === 'live') for (const fn of live) { try { fn(f.type, f.data || {}); } catch { /* listener */ } }
  });
  return {
    opened,
    command(type, data = {}) {
      const id = `s${++seq}`;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, type });
        ws.send(JSON.stringify({ kind: 'command', id, type, data }));
      });
    },
    onLive(fn) { live.add(fn); return () => live.delete(fn); },
    close() { try { ws.close(); } catch { /* closed */ } }
  };
}

/** A phone chat store in memory with the same stamping as ui/chat/store.js. */
function memStore(stamp, mergeTombs) {
  const convs = new Map();
  let tombs = {};
  return {
    convs,
    list: async () => [...convs.values()].map((c) => structuredClone(c)),
    get: async (id) => (convs.has(id) ? structuredClone(convs.get(id)) : null),
    tombs: async () => ({ ...tombs }),
    async put(c) { const s = stamp(convs.get(c.id) || null, structuredClone(c)); convs.set(c.id, s.conv); tombs = mergeTombs(tombs, s.tombs); },
    putSynced: async (c) => { convs.set(c.id, structuredClone(c)); },
    removeSynced: async (id) => { convs.delete(id); },
    addTombs: async (t) => { tombs = mergeTombs(tombs, t); },
    onChange: () => () => {}
  };
}

export default async function stage(ctx) {
  const { log, fail } = ctx;
  if (typeof globalThis.WebSocket !== 'function') throw fail('this Node.js has no WebSocket (Node 22 or later is needed to drive the second engine)');
  // The package's own code first (what ships), the checkout as a fallback for files a package leaves out.
  const mod = async (rel) => {
    const inApp = path.join(ctx.app, rel);
    return import(pathToFileURL(fs.existsSync(inApp) ? inApp : path.join(ctx.repo, rel)).href);
  };
  const { PhoneClient } = await mod('ui/phone/core/client.js');
  const { readInviteHash, deriveInvite } = await mod('ui/phone/core/invite.js');
  const { newIdentityKey, deviceIdOf } = await mod('ui/phone/core/crypto.js');
  const { identityOf } = await mod('ui/phone/core/handshake.js');
  const { createContinuity, sendFile, receiveFile } = await mod('ui/chat/continuity.js');
  const { stamp, mergeTombs } = await mod('ui/chat/sync.js');

  const detail = { steps: [] };
  const step = (name, extra = {}) => { detail.steps.push({ name, ...extra }); log(`${name}${Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : ''}`); };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-pc2-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-pc2-dir-'));
  const port = await freePort();
  const engine = startEngine({
    node: ctx.node, app: ctx.app, args: ['--no-download', '--no-open', '--yes', '--dir', project, '--port', String(port)],
    env: { ...process.env, HIVEDESK_HOME: home }, logFile: path.join(ctx.out, 'engine-pc2.log'), timeoutMs: 180000
  });
  let ws = null;
  let client = null;
  try {
    const appUrl = new URL(await engine.url);
    const token = appUrl.searchParams.get('t') || '';
    const baseUrl = `${appUrl.protocol}//${appUrl.host}`;
    const rest = engineClient(baseUrl, token, { log });
    step('second engine up', { url: baseUrl });
    ws = wsClient(baseUrl, token);
    await ws.opened;

    // ---- pair: the phone opens the invite link, the person compares the words and accepts
    const inv = await ws.command('phone.invite.create');
    const { secret, pin } = readInviteHash(new URL(inv.url).hash);
    const d = await deriveInvite(secret);
    const { pipeId } = await ws.command('phone.pipe.open');
    let chain = Promise.resolve();
    const link = {
      send: (text) => { chain = chain.then(() => ws.command('phone.pipe.in', { pipeId, data: text })).catch((err) => log(`pipe in: ${err.message}`)); return true; },
      close: (reason) => { ws.command('phone.pipe.close', { pipeId, reason: String(reason || 'closed') }).catch(() => {}); },
      onmessage: null,
      onclose: null
    };
    ws.onLive((type, data) => {
      if (data.pipeId !== pipeId) return;
      if (type === 'phone.pipe.out') link.onmessage?.(data.data);
      else if (type === 'phone.pipe.closed') link.onclose?.(data.reason);
    });
    const k = await newIdentityKey();
    client = new PhoneClient({ identity: identityOf(k.alg, k.privateKey, k.publicRaw), deviceId: await deviceIdOf(k.alg, k.publicRaw), name: 'Smoke phone' });
    const told = [];
    client.on('remote', (m) => { if (m.t === 'sync.changed') told.push(m.body); });
    const pairing = await client.pair(link, { topicId: d.topicId, psk: d.psk, pin });
    let req = null;
    for (let i = 0; i < 100 && !req; i++) { req = (await ws.command('phone.status')).requests?.[0] || null; if (!req) await sleep(100); }
    if (!req) throw fail('the computer never showed the pairing request');
    if (req.sas && pairing.sas && JSON.stringify(req.sas) !== JSON.stringify(pairing.sas)) throw fail('the six words differ between the phone and the computer', { phone: pairing.sas, pc: req.sas });
    const welcome = new Promise((resolve) => client.on('welcome', resolve));
    await ws.command('phone.pair.answer', { requestId: req.requestId, accept: true, sasMatches: true, grants: { 'phone.status': true, 'phone.crew': true } });
    const decision = await pairing.decision;
    if (!decision.accepted) throw fail('the computer did not accept the phone', decision);
    await Promise.race([welcome, sleep(15000).then(() => { throw fail('no welcome after Accept'); })]);
    step('paired', { grants: client.grants });

    // ---- chat: start on the phone, continue on the computer, back to the phone
    const phoneStore = memStore(stamp, mergeTombs);
    let st = {};
    const phone = createContinuity({ store: phoneStore, call: (op, a) => client.cmd(op === 'push' ? 'sync.push' : 'sync.pull', a), batchChars: 400_000, state: { get: async () => st, set: async (x) => { st = x; } } });
    const t0 = Date.now();
    await phoneStore.put({ id: 'smoke-phone-chat', title: 'Lista de compras', created: t0, messages: [{ id: 'm1', role: 'user', content: 'arroz, feijao e cafe', ts: t0 }] });
    phone.start();
    const up = await phone.syncNow();
    if (!up || up.sent < 1) throw fail('the phone did not send its chat', up);
    const onPc = (await rest.command('sync.chats.pull', { since: 0 })).convs.find((c) => c.id === 'smoke-phone-chat');
    if (!onPc || onPc.messages[0]?.content !== 'arroz, feijao e cafe') throw fail('the chat started on the phone is not on the computer', { onPc });
    step('phone chat on the computer', { messages: onPc.messages.length });
    onPc.messages.push({ id: 'm2', role: 'assistant', content: 'Anotado. Mais alguma coisa?', ts: t0 + 1, u: Date.now() });
    onPc.mu = Date.now();
    await rest.command('sync.chats.push', { convs: [onPc], tombs: {} });
    for (let i = 0; i < 50 && !told.some((x) => x.what === 'chats'); i++) await sleep(100);
    await phone.syncNow();
    phone.stop();
    const back = phoneStore.convs.get('smoke-phone-chat');
    if (back?.messages?.map((m) => m.content).join(' | ') !== 'arroz, feijao e cafe | Anotado. Mais alguma coisa?') throw fail('the computer reply did not reach the phone', { back });
    step('computer reply on the phone', { toldToSync: told.some((x) => x.what === 'chats') });

    // ---- files: a picture from the phone to the computer, a document from the computer to the phone
    const picture = new Uint8Array(crypto.randomBytes(420_000));
    const sent = await sendFile({ call: (op, a) => client.cmd(`file.${op}`, a), bytes: picture, name: 'foto da lousa.jpg', mime: 'image/jpeg' });
    const listed = (await rest.command('sync.file.list', { to: 'pc' })).files.find((f) => f.fileId === sent.fileId);
    if (!listed) throw fail('the picture from the phone is not on the computer');
    const got = await rest.getBytes(`/api/sync/file?id=${encodeURIComponent(sent.fileId)}`);
    if (!Buffer.from(got.bytes).equals(Buffer.from(picture))) throw fail('the picture on the computer differs from what the phone sent', { size: got.bytes.length });
    step('phone picture on the computer', { bytes: got.bytes.length });

    const doc = new TextEncoder().encode('Resumo da aula de historia: a Revolucao Francesa comecou em 1789.\n'.repeat(4000));
    const offered = await sendFile({ call: (op, a) => rest.command(`sync.file.${op}`, a), bytes: doc, name: 'resumo.txt', mime: 'text/plain' });
    const forPhone = (await client.cmd('file.list', {})).files.find((f) => f.fileId === offered.fileId);
    if (!forPhone) throw fail('the file from the computer is not offered to the phone');
    const onPhone = await receiveFile({ call: (op, a) => client.cmd('file.read', a), file: forPhone });
    if (!Buffer.from(onPhone).equals(Buffer.from(doc))) throw fail('the file on the phone differs from what the computer sent');
    await client.cmd('file.done', { fileId: offered.fileId });
    const delivered = (await rest.command('sync.file.list', { to: 'phone' })).files.find((f) => f.fileId === offered.fileId)?.delivered;
    step('computer file on the phone', { bytes: onPhone.length, delivered });

    detail.ok = true;
    return { ok: true, detail };
  } finally {
    try { client?.close(); } catch { /* closed */ }
    ws?.close();
    await engine.stop().catch(() => {});
    for (const d of [home, project]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the runner cleans its temp */ } }
  }
}
