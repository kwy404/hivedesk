// Group chat between HiveDesk computers, with no server: friends pair once with the invite words of the
// p2p code (src/p2p/), and every group message then travels inside those encrypted sessions, sealed again
// with the group key and signed by its author (records.js). Members forward what they receive to the other
// members they are connected to, so a message reaches everyone who is linked through anyone. Each member
// keeps the whole history on their own computer (store.js); when two members meet again they swap what the
// other lacks (newest copy wins, never a duplicate). Pictures and files go in sealed parts of 256 KB.
//
// Session messages (stream 1, no capability: the receiver checks group membership itself):
//   group.join    { ticket, lan? }                  joiner to inviter, right after the pairing; ticket = hash of the words
//   group.welcome { g, name, key, createdAt }       inviter to joiner: the group and its key
//   group.have    { g, have: { id: u } }            on every (re)connect, both ways
//   group.items   { g, items: [{ id, u, n, c }] }   sealed records: new posts, forwards and what the other lacks
//   group.file.get  { g, fileId, i }                asks for one part of a file
//   group.file.part { g, fileId, i, n, part: { n, c } | null }

import fs from 'node:fs';
import crypto from 'node:crypto';
import { registerMessage, STREAM } from '../p2p/messages.js';
import { readWords } from '../p2p/invites.js';
import { b64u, fromB64u } from '../p2p/encoding.js';
import { checkContent } from '../policy/content.js';
import { GroupStore } from './store.js';
import {
  newId, isGroupId, isFileId, isRecordId, cleanName, cleanFileName, signRecord, sealRecord, openRecord, sealPart, openPart,
  ticketOf, sha256Hex, LIMITS
} from './records.js';

const KB = 1024;
export const PART_BYTES = 256 * KB;
export const UPLOAD_BYTES = 10 * 1024 * 1024; // what one window command may carry (the WebSocket limit is 16 MB)
export const INVITE_MINUTES = 30;
const BATCH_CHARS = 900_000;
const PART_TIMEOUT_MS = 20_000;
const RECONNECT_MS = 20_000;
const JOIN_WAIT_MS = 3 * 60_000;
const HIVE_RE = /^\s*@hive\b[\s,:]*/i;

const fail = (code, message) => Object.assign(new Error(message), { code });
const plain = (b) => (b && typeof b === 'object' && !Array.isArray(b) ? b : {});
const gid = (b) => (isGroupId(b?.g) ? b.g : '');

registerMessage('group.join', { stream: STREAM.CONTROL, max: 1 * KB, rate: [10, 60_000], normalize: (b) => ({ ticket: /^[0-9a-f]{64}$/.test(b?.ticket || '') ? b.ticket : '', ...(typeof b?.lan === 'string' && /^[\w.:[\]-]{3,80}$/.test(b.lan) ? { lan: b.lan } : {}) }) });
registerMessage('group.welcome', { stream: STREAM.CONTROL, max: 2 * KB, normalize: (b) => ({ g: gid(b), name: cleanName(b?.name, 'Group'), key: typeof b?.key === 'string' ? b.key.slice(0, 60) : '', createdAt: Number.isFinite(b?.createdAt) ? b.createdAt : 0 }) });
registerMessage('group.have', { stream: STREAM.CONTROL, max: 256 * KB, rate: [60, 60_000], normalize: (b) => {
  const have = {};
  for (const [id, u] of Object.entries(plain(b?.have)).slice(0, LIMITS.records + 100)) if (isRecordId(id) && Number.isFinite(u)) have[id] = u;
  return { g: gid(b), have };
} });
registerMessage('group.items', { stream: STREAM.CONTROL, max: 1000 * KB, rate: [600, 60_000], normalize: (b) => ({
  g: gid(b),
  items: (Array.isArray(b?.items) ? b.items : []).slice(0, 2000).filter((x) => x && isRecordId(x.id) && typeof x.c === 'string' && typeof x.n === 'string' && x.c.length < 900_000).map((x) => ({ id: x.id, u: Number(x.u) || 0, n: x.n, c: x.c }))
}) });
registerMessage('group.file.get', { stream: STREAM.CONTROL, max: 1 * KB, rate: [2000, 60_000], normalize: (b) => ({ g: gid(b), fileId: isFileId(b?.fileId) ? b.fileId : '', i: Number.isInteger(b?.i) && b.i >= 0 && b.i < 1000 ? b.i : -1 }) });
registerMessage('group.file.part', { stream: STREAM.CONTROL, max: 400 * KB, rate: [2000, 60_000], normalize: (b) => ({
  g: gid(b), fileId: isFileId(b?.fileId) ? b.fileId : '', i: Number.isInteger(b?.i) ? b.i : -1, n: Number.isInteger(b?.n) ? b.n : 0,
  part: b?.part && typeof b.part.c === 'string' && typeof b.part.n === 'string' && b.part.c.length < 360_000 ? { n: b.part.n, c: b.part.c } : null
}) });

/**
 * @param {{ home: string, node: () => any, name?: () => string, ask?: (o: { text: string, signal?: AbortSignal }) => Promise<{ text: string }>,
 *   live?: (type: string, data: object) => void, now?: () => number, dial?: (peerId: string, address: string) => Promise<any>,
 *   lan?: () => string | null, p2pJoin?: (o: { words: string[], address?: string }) => Promise<{ joinId: string, rendezvous?: object, status: () => Promise<any> }>,
 *   reconnectMs?: number, saveMs?: number }} o
 */
export function createGroups(o) {
  const now = o.now || (() => Date.now());
  const store = new GroupStore({ home: o.home, saveMs: o.saveMs });
  const live = (type, data) => { try { o.live?.(type, data); } catch { /* no window */ } };
  const tickets = new Map(); // ticket -> { g, expiresAt, inviteId }
  const joins = new Map(); // joinId -> { id, ticket, phase, hostPeerId?, address?, g?, reason? }
  const waiting = new Map(); // `${peerId}|${g}|${fileId}|${i}` -> resolve
  const downloads = new Map(); // `${g}|${fileId}` -> promise
  const sentHave = new Set(); // `${sessionId}|${g}`
  const asking = new Map(); // record id -> AbortController
  const welcomers = new Map(); // groupId -> Set(peerId) that let this computer in during this run
  /** A peer may sync a group with us when it is a member, or it just let us in (our copy is still empty of it). */
  const allowed = (g, peerId) => g.isMember(peerId) || !!welcomers.get(g.id)?.has(peerId);
  const offs = [];
  let node = null;
  let timer = null;
  let closed = false;

  const myName = () => cleanName(o.name?.() || node?.identity?.name, 'me');
  const me = () => node.identity.peerId;
  const changed = (g, what, extra = {}) => live('groups.changed', { g: g.id, what, ...extra });

  function send(peerId, type, body) {
    try { node.send(peerId, type, body); return true; } catch { return false; }
  }
  const online = (peerId) => !!node.sessionOf(peerId)?.accepted;

  /** The members of g with an open session to this computer, minus some. */
  function reachable(g, except = null) {
    const out = [];
    const ids = new Set([...g.members().values()].filter((m) => !m.left).map((m) => m.peerId));
    for (const p of welcomers.get(g.id) || []) ids.add(p);
    for (const p of ids) if (p !== me() && p !== except && online(p)) out.push(p);
    return out;
  }

  /** Sends sealed records in frames under the session's size. */
  function sendItems(peerId, g, records) {
    let batch = [];
    let size = 0;
    const flush = () => { if (batch.length) send(peerId, 'group.items', { g: g.id, items: batch }); batch = []; size = 0; };
    for (const r of records) {
      const item = sealRecord(g.key, r);
      if (size + item.c.length > BATCH_CHARS) flush();
      batch.push(item);
      size += item.c.length + 100;
    }
    flush();
  }

  function sendHave(peerId, g) {
    const rec = node.sessionOf(peerId);
    if (rec) sentHave.add(`${rec.session.id}|${g.id}`);
    send(peerId, 'group.have', { g: g.id, have: g.have() });
  }

  /** Adds records to a group, saves, tells the window, forwards to the others and fetches missing files. */
  function take(g, records, fromPeer = null) {
    const fresh = g.merge(records);
    if (!fresh.length) return fresh;
    store.save(g);
    for (const p of reachable(g, fromPeer)) sendItems(p, g, fresh);
    changed(g, 'messages', { n: fresh.length });
    for (const r of fresh) if (r.kind === 'file' && r.file && !r.deleted && !g.hasFile(r.file.fileId) && fromPeer) fetchFile(g, r.file, fromPeer).catch(() => {});
    return fresh;
  }

  function post(g, fields) {
    if (g.left) throw fail('left', 'you left this group');
    // Never before the last record seen here, so a post shows after what its author was answering.
    let last = 0;
    for (const r of g.records.values()) if (r.ts > last) last = r.ts;
    const t = Math.max(now(), last + 1);
    const r = signRecord(node.identity, { id: newId('gm'), g: g.id, name: myName(), ts: t, u: t, ...fields });
    take(g, [r]);
    return r;
  }

  // ---- files ----

  async function fetchFile(g, file, fromPeer) {
    const key = `${g.id}|${file.fileId}`;
    if (downloads.has(key)) return downloads.get(key);
    const run = (async () => {
      const parts = [];
      let n = Math.max(1, Math.ceil(file.size / PART_BYTES));
      for (let i = 0; i < n; i++) {
        const got = await new Promise((resolve) => {
          const k = `${fromPeer}|${g.id}|${file.fileId}|${i}`;
          const t = setTimeout(() => { waiting.delete(k); resolve(null); }, PART_TIMEOUT_MS);
          t.unref?.();
          waiting.set(k, (b) => { clearTimeout(t); waiting.delete(k); resolve(b); });
          if (!send(fromPeer, 'group.file.get', { g: g.id, fileId: file.fileId, i })) { clearTimeout(t); waiting.delete(k); resolve(null); }
        });
        if (!got?.part) throw fail('unavailable', 'the file did not arrive');
        n = got.n;
        parts.push(openPart(g.key, g.id, file.fileId, i, got.part));
      }
      store.putFile(g, file, Buffer.concat(parts));
      changed(g, 'file', { fileId: file.fileId });
      return true;
    })().finally(() => downloads.delete(key));
    downloads.set(key, run);
    return run;
  }

  /** Files of g this computer lacks, asked from a member who just came online. */
  function fetchMissing(g, peerId) {
    for (const r of g.records.values()) if (r.kind === 'file' && r.file && !r.deleted && !g.hasFile(r.file.fileId)) fetchFile(g, r.file, peerId).catch(() => {});
  }

  // ---- session messages ----

  const handlers = {
    'group.join': (msg, ctx) => {
      const tk = tickets.get(msg.body.ticket);
      if (!tk || tk.expiresAt < now()) return void ctx.reply('error', { code: 'no_invite', message: 'that group invite is not valid any more' });
      tickets.delete(msg.body.ticket);
      const g = store.get(tk.g);
      if (!g || g.left) return void ctx.reply('error', { code: 'no_invite', message: 'that group is gone' });
      const peer = node.peers.get(ctx.peerId);
      if (!peer) return;
      const name = cleanName(node.profileOf(ctx.peerId)?.name || peer.identity.name);
      if (msg.body.lan) g.addrs[ctx.peerId] = msg.body.lan;
      // Welcome first, so the joiner has the key before the first sealed records arrive.
      send(ctx.peerId, 'group.welcome', { g: g.id, name: g.name, key: b64u(g.key), createdAt: g.createdAt });
      post(g, { kind: 'join', member: { peerId: ctx.peerId, pk: peer.identity.publicKey, name, ...(msg.body.lan ? { lan: msg.body.lan } : {}) } });
      sendHave(ctx.peerId, g);
    },
    'group.welcome': (msg, ctx) => {
      const j = [...joins.values()].find((x) => x.hostPeerId === ctx.peerId && x.phase === 'welcome');
      if (!j || !msg.body.g) return;
      let key;
      try { key = fromB64u(msg.body.key, 32); } catch { return; }
      let g = store.get(msg.body.g);
      if (g) { g.left = false; g.key = key; } else g = store.add({ id: msg.body.g, name: msg.body.name, key, createdAt: msg.body.createdAt || now() });
      if (j.address) g.addrs[ctx.peerId] = j.address;
      if (!welcomers.has(g.id)) welcomers.set(g.id, new Set());
      welcomers.get(g.id).add(ctx.peerId);
      store.save(g, true);
      j.phase = 'joined';
      j.g = g.id;
      live('groups.join.update', { joinId: j.id, phase: 'joined', g: g.id });
      changed(g, 'joined');
    },
    'group.have': (msg, ctx) => {
      const g = store.get(msg.body.g);
      if (!g || g.left || !allowed(g, ctx.peerId)) return;
      const theirs = msg.body.have;
      const out = [...g.records.values()].filter((r) => !(r.id in theirs) || theirs[r.id] < r.u);
      if (out.length) sendItems(ctx.peerId, g, out);
      if (!sentHave.has(`${ctx.sessionId}|${g.id}`)) sendHave(ctx.peerId, g);
      fetchMissing(g, ctx.peerId);
    },
    'group.items': (msg, ctx) => {
      const g = store.get(msg.body.g);
      if (!g || g.left || !allowed(g, ctx.peerId)) return;
      const list = msg.body.items.map((it) => openRecord(g.key, g.id, it)).filter(Boolean);
      take(g, list, ctx.peerId);
    },
    'group.file.get': (msg, ctx) => {
      const { fileId, i } = msg.body;
      const g = store.get(msg.body.g);
      const reply = (n, part) => send(ctx.peerId, 'group.file.part', { g: msg.body.g, fileId, i, n, part });
      if (!g || !allowed(g, ctx.peerId) || !fileId || i < 0 || !g.hasFile(fileId)) return void reply(0, null);
      const rec = [...g.records.values()].find((r) => r.file?.fileId === fileId);
      if (!rec) return void reply(0, null);
      const n = Math.max(1, Math.ceil(rec.file.size / PART_BYTES));
      if (i >= n) return void reply(n, null);
      reply(n, sealPart(g.key, g.id, fileId, i, store.readFile(g, fileId, i * PART_BYTES, PART_BYTES)));
    },
    'group.file.part': (msg, ctx) => {
      const b = msg.body;
      waiting.get(`${ctx.peerId}|${b.g}|${b.fileId}|${b.i}`)?.(b);
    }
  };

  // ---- reconnecting on the local network ----

  async function reconnect() {
    if (!o.dial || closed) return 0;
    let tried = 0;
    for (const g of store.list()) {
      if (g.left) continue;
      for (const m of g.members().values()) {
        const address = g.addrs[m.peerId] || m.lan;
        if (m.peerId === me() || m.left || !address || online(m.peerId)) continue;
        tried += 1;
        await o.dial(m.peerId, address).catch(() => {});
      }
    }
    return tried;
  }

  function start() {
    if (node) return api;
    node = o.node();
    for (const [type, fn] of Object.entries(handlers)) offs.push(node.handle(type, fn));
    const onOnline = (e) => {
      for (const g of store.list()) if (!g.left && g.isMember(e.peerId)) sendHave(e.peerId, g);
      live('groups.changed', { what: 'online' });
    };
    const onOffline = (e) => {
      for (const k of [...sentHave]) if (k.startsWith(`${e.sessionId}|`)) sentHave.delete(k);
      live('groups.changed', { what: 'online' });
    };
    node.on('peer.online', onOnline);
    node.on('peer.offline', onOffline);
    offs.push(() => node.off('peer.online', onOnline), () => node.off('peer.offline', onOffline));
    // Members already connected (the engine started the node before this part loaded).
    for (const rec of node.sessions?.values?.() || []) if (rec.online) onOnline({ peerId: rec.peerId });
    if (o.dial) {
      timer = setInterval(() => reconnect().catch(() => {}), o.reconnectMs || RECONNECT_MS);
      timer.unref?.();
      setTimeout(() => reconnect().catch(() => {}), 500).unref?.();
    }
    return api;
  }

  // ---- what the window (or a test) calls ----

  function view(g) {
    const members = [...g.members().values()].map((m) => ({ peerId: m.peerId, name: m.name, me: m.peerId === me(), left: m.left, online: m.peerId === me() || online(m.peerId) }));
    const hist = g.history();
    const last = [...hist].reverse().find((r) => !r.deleted && (r.kind === 'text' || r.kind === 'file' || r.kind === 'ai'));
    return { id: g.id, name: g.name, createdAt: g.createdAt, left: g.left, members, count: hist.length, last: last ? { name: last.name, kind: last.kind, text: (last.text || last.file?.name || '').slice(0, 120), ts: last.ts } : null };
  }

  function message(g, r) {
    const out = { id: r.id, kind: r.kind, from: r.from, name: r.name, mine: r.from === me(), ts: r.ts, u: r.u };
    if (r.deleted) out.deleted = true;
    if (r.text && !r.deleted) out.text = r.text;
    if (r.re) out.re = r.re;
    if (r.file && !r.deleted) out.file = { ...r.file, have: g.hasFile(r.file.fileId) };
    if (r.member) out.member = { peerId: r.member.peerId, name: r.member.name };
    if (asking.has(r.id)) out.asking = true;
    return out;
  }

  async function askHive(g, r) {
    const question = r.text.replace(HIVE_RE, '').trim();
    if (!question || !o.ask) return;
    const verdict = checkContent(question, { kind: 'text' });
    if (verdict.blocked) { post(g, { kind: 'ai', re: r.id, text: verdict.message }); return; }
    const ctrl = new AbortController();
    asking.set(r.id, ctrl);
    changed(g, 'asking', { id: r.id });
    try {
      const a = await o.ask({ text: question, signal: ctrl.signal });
      const text = String(a?.text || '').trim().slice(0, LIMITS.text);
      if (text && !g.left) post(g, { kind: 'ai', re: r.id, text });
    } catch (err) {
      live('groups.ai.failed', { g: g.id, id: r.id, code: String(err?.code || 'failed').slice(0, 40) });
    } finally {
      asking.delete(r.id);
      changed(g, 'asked', { id: r.id });
    }
  }

  const api = {
    store,
    start,
    reconnect,
    get started() { return !!node; },
    list: () => ({ me: start() && me(), groups: store.list().map(view).sort((a, b) => (b.last?.ts || b.createdAt) - (a.last?.ts || a.createdAt)) }),

    create({ name } = {}) {
      start();
      const g = store.add({ id: newId('gr'), name: cleanName(name, 'Group'), key: crypto.randomBytes(32), createdAt: now() });
      post(g, { kind: 'create', group: { name: g.name } });
      store.save(g, true);
      return { group: view(g) };
    },

    async invite({ g: id, minutes } = {}) {
      start();
      const g = store.need(id);
      if (g.left) throw fail('left', 'you left this group');
      const mins = Math.min(24 * 60, Math.max(5, Number(minutes) || INVITE_MINUTES));
      const inv = await node.createInvite({ caps: [], minutes: mins, answer: [] });
      const ticket = ticketOf(inv.words);
      for (const [k, t] of tickets) if (t.expiresAt < now()) tickets.delete(k);
      tickets.set(ticket, { g: g.id, expiresAt: Date.parse(inv.expiresAt), inviteId: inv.inviteId });
      return { g: g.id, inviteId: inv.inviteId, words: inv.words, expiresAt: inv.expiresAt, rendezvous: inv.rendezvous, lan: o.lan?.() || null };
    },

    cancelInvite({ inviteId } = {}) {
      start();
      for (const [k, t] of tickets) if (t.inviteId === inviteId) tickets.delete(k);
      return { cancelled: node.cancelInvite(String(inviteId || '')) };
    },

    /**
     * Joins with the six words. conn: a connection to the inviter (tests, LAN), else p2pJoin pairs through
     * the engine (the window opens the data channel with the rendezvous it gets back).
     */
    async join({ words, address, conn } = {}) {
      start();
      const w = readWords(words);
      const j = { id: newId('gj'), ticket: ticketOf(w), phase: 'pairing', address: typeof address === 'string' && address ? address.slice(0, 120) : undefined, at: now() };
      joins.set(j.id, j);
      const paired = (hostPeerId) => {
        j.hostPeerId = hostPeerId;
        j.phase = 'welcome';
        live('groups.join.update', { joinId: j.id, phase: 'welcome' });
        const lan = o.lan?.();
        send(hostPeerId, 'group.join', { ticket: j.ticket, ...(lan ? { lan } : {}) });
      };
      const failed = (reason) => {
        if (j.phase === 'joined') return;
        j.phase = 'failed';
        j.reason = reason;
        live('groups.join.update', { joinId: j.id, phase: 'failed', reason });
      };
      if (conn) {
        try {
          const h = await node.join(w, conn, { name: myName() });
          h.decision.then((d) => (d.accepted ? paired(h.host.peerId) : failed('refused')));
        } catch (err) {
          failed(err.code === 'timeout' ? 'timeout' : 'words');
        }
        return { joinId: j.id, phase: j.phase };
      }
      if (!o.p2pJoin) throw fail('unavailable', 'pairing is not available in this build');
      const r = await o.p2pJoin({ words: w, address: j.address });
      // Follow the pairing until the inviter let us in (auto, the words are the decision), then show the ticket.
      const until = now() + JOIN_WAIT_MS;
      const poll = setInterval(async () => {
        if (closed || j.phase !== 'pairing') return clearInterval(poll);
        if (now() > until) { clearInterval(poll); return failed('timeout'); }
        const s = await r.status().catch(() => null);
        if (s?.phase === 'accepted' && s.host?.peerId) { clearInterval(poll); paired(s.host.peerId); }
        else if (s?.phase === 'failed' || s?.phase === 'refused') { clearInterval(poll); failed(s.reason || s.phase); }
      }, 150);
      poll.unref?.();
      return { joinId: j.id, phase: j.phase, rendezvous: r.rendezvous || null, p2pJoinId: r.joinId };
    },

    joinStatus({ joinId } = {}) {
      const j = joins.get(String(joinId || ''));
      if (!j) throw fail('not_found', 'no such join');
      return { joinId: j.id, phase: j.phase, ...(j.g ? { g: j.g, group: view(store.get(j.g)) } : {}), ...(j.reason ? { reason: j.reason } : {}) };
    },

    messages({ g: id, limit } = {}) {
      start();
      const g = store.need(id);
      const n = Math.min(LIMITS.records, Math.max(1, Number(limit) || 500));
      return { group: view(g), messages: g.history().slice(-n).map((r) => message(g, r)) };
    },

    send({ g: id, text } = {}) {
      start();
      const g = store.need(id);
      const body = typeof text === 'string' ? text.trim() : '';
      if (!body) throw fail('bad_request', 'write a message first');
      if (body.length > LIMITS.text) throw fail('too_long', `a message has at most ${LIMITS.text} characters`);
      const r = post(g, { kind: 'text', text: body });
      const ai = HIVE_RE.test(body) && !!o.ask;
      if (ai) askHive(g, r).catch(() => {});
      return { message: message(g, r), ai };
    },

    sendFile({ g: id, name, mime, data, bytes } = {}) {
      start();
      const g = store.need(id);
      if (g.left) throw fail('left', 'you left this group');
      const buf = bytes ? Buffer.from(bytes) : typeof data === 'string' ? Buffer.from(data, 'base64') : null;
      if (!buf || !buf.length) throw fail('bad_request', 'the file is empty');
      if (buf.length > UPLOAD_BYTES) throw fail('too_big', `a file has at most ${UPLOAD_BYTES / 1024 / 1024} MB here`);
      const file = { fileId: newId('gf'), name: cleanFileName(name), mime: typeof mime === 'string' && /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/.test(mime) ? mime : 'application/octet-stream', size: buf.length, sha256: sha256Hex(buf) };
      store.putFile(g, file, buf);
      const r = post(g, { kind: 'file', file });
      return { message: message(g, r) };
    },

    remove({ g: id, id: rid } = {}) {
      start();
      const g = store.need(id);
      const r = g.records.get(String(rid || ''));
      if (!r) throw fail('not_found', 'no such message');
      if (r.from !== me() || !['text', 'file', 'ai'].includes(r.kind)) throw fail('forbidden', 'you can remove only your own messages');
      const t = Math.max(now(), r.u + 1);
      const copy = signRecord(node.identity, { id: r.id, g: g.id, kind: r.kind, name: r.name, ts: r.ts, u: t, deleted: true, ...(r.re ? { re: r.re } : {}) });
      take(g, [copy]);
      return { removed: true };
    },

    leave({ g: id } = {}) {
      start();
      const g = store.need(id);
      if (g.left) return { left: true };
      post(g, { kind: 'leave', member: { peerId: me(), pk: node.identity.publicKey, name: myName() } });
      g.left = true;
      store.save(g, true);
      changed(g, 'left');
      return { left: true };
    },

    /** Forgets a group on this computer: its history and files. */
    forget({ g: id } = {}) {
      const g = store.need(id);
      if (!g.left) api.leave({ g: g.id });
      store.groups.delete(g.id);
      store.dirty.delete(g.id);
      try { fs.rmSync(g.dir, { recursive: true, force: true }); } catch { /* removed or busy */ }
      live('groups.changed', { what: 'forgotten', g: g.id });
      return { forgotten: true };
    },

    fileOf({ g: id, fileId } = {}) {
      const g = store.need(id);
      const r = [...g.records.values()].find((x) => x.file?.fileId === fileId && !x.deleted);
      if (!r || !g.hasFile(fileId)) throw fail('not_found', 'no such file here (yet)');
      return { file: r.file, path: g.filePath(fileId) };
    },

    stopAsking({ id } = {}) {
      const c = asking.get(String(id || ''));
      if (c) c.abort();
      return { stopped: !!c };
    },

    close() {
      closed = true;
      clearInterval(timer);
      for (const c of asking.values()) c.abort();
      for (const off of offs.splice(0)) off();
      for (const fn of waiting.values()) fn(null);
      store.close();
    }
  };
  return api;
}
