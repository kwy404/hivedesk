// "Computer" mode: this phone paired with the person's own HiveDesk on their PC, over the same phone
// protocol as the remote page (docs/1.0/protocol/phone.md): the QR link of HiveDesk > Phone holds a one
// time invite, the two sides meet on the public relays (sealed messages only), open a WebRTC data
// channel and run the handshake; after the Accept on the computer the session is end to end encrypted.
// The chat uses the ai.* commands (src/phone/ai.js), which need the "send requests and chat" grant.
// The phone keeps its key and the pairing in IndexedDB ("hivedesk-android"); the private key cannot be
// read back, only used to sign.

import { readInviteHash, deriveInvite, homeTopic, homeSeal } from '../phone/core/invite.js';
import { PhoneClient } from '../phone/core/client.js';
import { cleanName, identityOf } from '../phone/core/handshake.js';
import { dial, rendezvousOf } from '../phone/core/connect.js';
import { newIdentityKey, deviceIdOf } from '../phone/core/crypto.js';
import { Emitter } from '../lend/core/emitter.js';
import { OPS, allows } from '../phone/core/grants.js';

const DB = 'hivedesk-android';
const STORE = 'kv';

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('IndexedDB is not available'));
  });
}

async function kv(mode, fn) {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}

const get = (k) => kv('readonly', (s) => s.get(k));
const put = (k, v) => kv('readwrite', (s) => s.put(v, k));
const del = (k) => kv('readwrite', (s) => s.delete(k));

async function identity() {
  let rec = await get('identity');
  if (!rec?.privateKey) {
    const k = await newIdentityKey();
    rec = { alg: k.alg, privateKey: k.privateKey, publicRaw: k.publicRaw, deviceId: await deviceIdOf(k.alg, k.publicRaw), createdAt: new Date().toISOString() };
    await put('identity', rec);
  }
  return { ...rec, signer: identityOf(rec.alg, rec.privateKey, rec.publicRaw) };
}

/**
 * Reads an invite from what the person scanned or pasted: the full link
 * (https://kwy404.github.io/hivedesk/remote/#p=...) or just the "#p=..." part. Null when there is none.
 */
export function parseInvite(text) {
  const s = String(text || '').trim();
  const i = s.indexOf('#');
  if (i < 0) return null;
  return readInviteHash(s.slice(i));
}

const err = (code, message) => Object.assign(new Error(message), { code });

/**
 * The connection to the computer. events: 'state' ({ state: 'off'|'connecting'|'on', host }), 'paired', 'removed'
 */
export class ComputerLink extends Emitter {
  constructor() {
    super();
    this.client = null;
    this.pairing = null;
    this.state = 'off';
    this.retry = 0;
    this.timer = null;
    this.streams = new Map(); // streamId -> handlers
  }

  async load() {
    this.pairing = (await get('pairing').catch(() => null)) || null;
    return this.pairing;
  }

  get paired() { return !!this.pairing; }
  get hostName() { return cleanName(this.client?.welcome?.host?.name || this.pairing?.host?.name, 'hivedesk'); }
  get grants() { return this.client?.grants || []; }

  _set(state) {
    this.state = state;
    this.emit('state', { state, host: this.hostName });
  }

  _adopt(client) {
    this.client = client;
    client.on('welcome', () => { this.retry = 0; this._set('on'); });
    client.on('remote', (m) => this._message(m));
    // what the computer allows this phone changed (Phone and computer there): mouse, notifications, ...
    client.on('grants', (g) => this.emit('grants', g));
    // a routine notice or a price alert from the computer (src/routines/actions.js toPhone)
    client.on('notice', (n) => this.emit('notice', n));
    client.on('close', (why) => {
      if (this.client !== client) return;
      this.client = null;
      for (const s of this.streams.values()) s.fail(err('offline', 'the connection to the computer closed'));
      this.streams.clear();
      if (/revoked/.test(why)) return this._removed();
      this._set('off');
      this._schedule();
    });
  }

  async _removed() {
    await del('pairing').catch(() => {});
    this.pairing = null;
    this._set('off');
    this.emit('removed');
  }

  _schedule() {
    clearTimeout(this.timer);
    if (!this.pairing || this.stopped) return;
    this.timer = setTimeout(() => this.connect().catch(() => {}), Math.min(60_000, 3000 * 2 ** this.retry++));
  }

  /**
   * Pairs with the computer that showed the invite. onStep gets 'relays' | 'link' | 'keys' | 'waiting'.
   * Resolves once the computer accepted; rejects with err.code (expired, used, no_desktop, relays, refused, ...).
   */
  async pair(inviteText, name, onStep) {
    const invite = parseInvite(inviteText);
    if (!invite) throw err('bad_invite', 'that is not a HiveDesk phone link');
    this.stopped = false;
    clearTimeout(this.timer);
    this.client?.close('new pairing');
    this._set('connecting');
    try {
      const me = await identity();
      const d = await deriveInvite(invite.secret);
      const rv = await rendezvousOf(d.topic, d.seal);
      onStep?.('relays');
      const link = await dial(rv, { onStatus: (s) => onStep?.(s === 'connecting' ? 'link' : 'relays') });
      onStep?.('keys');
      const client = new PhoneClient({ identity: me.signer, deviceId: me.deviceId, name: cleanName(name) });
      this._adopt(client);
      const r = await client.pair(link, { topicId: d.topicId, psk: d.psk, pin: invite.pin });
      invite.secret.fill(0);
      onStep?.('waiting', { sas: r.sas, host: r.host });
      const decision = await r.decision;
      if (!decision.accepted) throw err(decision.reason === 'sas_mismatch' ? 'mismatch' : 'refused', 'the computer did not accept this phone');
      this.pairing = { deviceId: me.deviceId, name: cleanName(name), host: { key: r.host.key, pin: invite.pin, name: r.host.name, peerId: r.host.peerId }, reconnect: r.reconnect, pairedAt: new Date().toISOString() };
      await put('pairing', this.pairing);
      this._set('on');
      this.emit('paired', { host: r.host.name, grants: decision.grants });
      return { host: r.host.name, grants: decision.grants };
    } catch (e) {
      this._set('off');
      throw e;
    }
  }

  /** Reconnects a paired phone (the computer must have HiveDesk open). */
  async connect() {
    if (!this.pairing) throw err('not_paired', 'pair this phone with your computer first');
    if (this.client?.connected || this.connecting) return this.connecting;
    this.stopped = false;
    this._set('connecting');
    this.connecting = (async () => {
      try {
        const me = await identity();
        const p = this.pairing;
        const rv = await rendezvousOf(await homeTopic(p.host.key), await homeSeal(p.reconnect));
        const link = await dial(rv, { joinTimeout: 30_000 });
        const client = new PhoneClient({ identity: me.signer, deviceId: me.deviceId, name: p.name });
        this._adopt(client);
        await client.reconnect(link, { host: { key: p.host.key, pin: p.host.pin }, reconnect: p.reconnect });
      } catch (e) {
        if (e?.code === 'unknown_phone') { await this._removed(); throw e; }
        this._set('off');
        this._schedule();
        throw e;
      } finally {
        this.connecting = null;
      }
    })();
    return this.connecting;
  }

  disconnect() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.client?.close('closed by the phone');
  }

  async forget() {
    this.disconnect();
    await del('pairing').catch(() => {});
    this.pairing = null;
    this._set('off');
  }

  async _ready() {
    if (!this.client?.connected) await this.connect();
    if (!this.client?.connected) throw err('offline', 'the computer is not reachable');
    if (!this.grants.includes('phone.crew')) throw err('not_granted', 'on the computer, allow this phone to send requests and chat');
    return this.client;
  }

  _message(m) {
    const b = m?.body || {};
    // The computer says chats, settings or files changed (src/sync/index.js): the app syncs.
    if (m?.t === 'sync.changed') return void this.emit('sync.changed', b);
    // The phone as mouse and keyboard was paused or stopped on the computer (src/phone/input.js).
    if (m?.t === 'input.state') return void this.emit('input.state', b);
    // An answer typed on the computer to a phone notification, or Dismiss there (src/phone/alerts.js).
    if (m?.t === 'alert.reply' || m?.t === 'alert.dismiss') return void this.emit(m.t, b);
    // Chirp, routines and markets live frames, after live.on (src/phone/everyday.js)
    if (m?.t === 'live') return void this.emit('live', b);
    const s = typeof b.streamId === 'string' && this.streams.get(b.streamId);
    if (!s) return;
    if (m.t === 'ai.delta' && typeof b.text === 'string') s.delta(b.text);
    else if (m.t === 'ai.done') { this.streams.delete(b.streamId); s.done(b); }
    else if (m.t === 'ai.image.part' && typeof b.data === 'string') s.part(b);
    else if (m.t === 'ai.image') {
      this.streams.delete(b.streamId);
      // a large picture came in parts (src/phone/ai.js imageFrames)
      if (!b.parts) s.done(b);
      else {
        const data = s.joined(b.parts);
        if (data === null) s.fail(err('failed', 'the picture did not arrive whole'));
        else s.done({ ...b, data });
      }
    }
    else if (m.t === 'ai.error') { this.streams.delete(b.streamId); s.fail(err(b.code || 'failed', b.message || 'the computer could not answer')); }
  }

  _stream(op, args, { signal, onDelta } = {}) {
    return this._ready().then(async (client) => {
      let ret;
      try {
        ret = await client.cmd(op, args);
      } catch (e) {
        if (e?.code === 'bad_request' && /unknown command/.test(e.message)) throw err('old_desktop', 'update HiveDesk on your computer to chat from the phone');
        throw e;
      }
      const streamId = ret?.streamId;
      if (!streamId) throw err('failed', 'the computer did not start the answer');
      return new Promise((resolve, reject) => {
        let text = '';
        const parts = [];
        const onAbort = () => client.cmd('ai.stop', { streamId }).catch(() => {});
        signal?.addEventListener('abort', onAbort, { once: true });
        const end = () => signal?.removeEventListener?.('abort', onAbort);
        this.streams.set(streamId, {
          delta: (piece) => { text += piece; onDelta?.(piece, text); },
          part: (b) => { if (Number.isInteger(b.i) && b.i < 100) parts[b.i] = b.data; },
          joined: (n) => (parts.length === n && Array.from({ length: n }, (_, i) => typeof parts[i] === 'string').every(Boolean) ? parts.join('') : null),
          done: (b) => { end(); resolve({ ...b, text: typeof b.text === 'string' && b.text ? b.text : text }); },
          fail: (e) => { end(); reject(e); }
        });
      });
    });
  }

  /** One session command on the computer (sync.*, file.*), once connected and allowed. */
  async cmd(op, args) {
    const client = await this._ready();
    try {
      return await client.cmd(op, args);
    } catch (e) {
      if (e?.code === 'bad_request' && /unknown command/.test(e.message)) throw err('old_desktop', 'update HiveDesk on your computer to use this');
      throw e;
    }
  }

  /** Connected and allowed one thing on the computer (a grant of ui/phone/core/grants.js). */
  async _readyFor(grant, message) {
    if (!this.client?.connected) await this.connect();
    if (!this.client?.connected) throw err('offline', 'the computer is not reachable');
    if (!this.grants.includes(grant)) throw err('not_granted', message);
    return this.client;
  }

  /** A batch of mouse, keyboard and slide events for the computer (android/web/pad.js). */
  async input(events) {
    const client = await this._readyFor('phone.input', 'on the computer, allow this phone to be its mouse and keyboard');
    try {
      return await client.cmd('input', { events });
    } catch (e) {
      if (e?.code === 'old_desktop' || (e?.code === 'bad_request' && /unknown command/.test(e.message))) throw err('old_desktop', 'update HiveDesk on your computer to use the phone as its mouse');
      throw e;
    }
  }

  /** Whether the computer paused this phone's input (Esc or a hard mouse move there). */
  async inputState() {
    const client = await this._readyFor('phone.input', 'on the computer, allow this phone to be its mouse and keyboard');
    return client.cmd('input.state', {});
  }

  /** Shows one of this phone's notifications on the computer, or takes it away (removed). */
  async alert(n, removed = false) {
    if (!this.client?.connected || !this.grants.includes('phone.alerts')) return null;
    return this.client.cmd(removed ? 'alert.remove' : 'alert.post', removed ? { key: n.key } : n).catch(() => null);
  }

  /** Whether the computer allows an everyday op now (Chirp, routines, markets; ui/phone/core/grants.js). */
  allowsOp(op) {
    return !!OPS[op]?.everyday && allows(Object.fromEntries(this.grants.map((g) => [g, true])), OPS[op]);
  }

  /** One Chirp, routines or markets command on the computer, once connected and allowed (android/web/phone-net.js). */
  async everyday(op, args) {
    const spec = OPS[op];
    if (!spec?.everyday) throw err('phone_unsupported', 'do this on the computer');
    if (!this.client?.connected) await this.connect();
    if (!this.client?.connected) throw err('offline', 'the computer is not reachable');
    if (!this.allowsOp(op)) throw err('not_granted', `on the computer, allow ${spec.grant} for this phone`);
    try {
      return await this.client.cmd(op, args || {});
    } catch (e) {
      if (e?.code === 'bad_request' && /unknown command/.test(e.message)) throw err('old_desktop', 'update HiveDesk on your computer to use this');
      throw e;
    }
  }

  /** The backend link (ui/chat/backend-android.js `remote`). */
  backend() {
    return {
      status: async () => {
        if (!this.pairing) return { ready: false, model: null, detail: 'not_paired', canImage: false, canSee: false };
        const client = await this._ready();
        const s = await client.cmd('ai.status').catch((e) => {
          if (e?.code === 'bad_request') throw err('old_desktop', 'update HiveDesk on your computer to chat from the phone');
          throw e;
        });
        return { host: this.hostName, ...s };
      },
      chat: ({ messages, signal, onToken, options }) => this._stream('ai.chat', {
        messages: messages.map((m) => ({ role: m.role, content: m.content, ...(m.images?.length ? { images: m.images } : {}) })),
        options: { maxTokens: options?.maxTokens, temperature: options?.temperature, task: options?.task, lang: options?.lang, effort: options?.effort }
      }, { signal, onDelta: onToken }),
      image: async ({ prompt, image, signal }) => {
        const r = await this._stream('ai.image', image ? { prompt, image, parts: true } : { prompt, parts: true }, { signal });
        return { mime: r.mime || 'image/png', data: r.data, url: `data:${r.mime || 'image/png'};base64,${r.data}` };
      },
      stop: () => {
        for (const id of this.streams.keys()) this.client?.cmd('ai.stop', { streamId: id }).catch(() => {});
      }
    };
  }
}
