// Pairing for Lend your PC, built from the howlden and filefinch pieces (MIT, Alexandre Kohler):
// the six word rendezvous on public MQTT brokers (pairing.js) and one WebRTC link (rtc.js).
//
//   friend (lends):  LendOffer   shows the words, sends the WebRTC offer to the first device
//                                that knocks, applies its answer
//   host (borrows):  LendJoin    knocks with the words, answers the offer
//
// The six words are the whole pairing: they derive the relay topic and the key that seals the
// WebRTC offer and answer, they work once and expire after ten minutes. Whoever answers the
// sealed offer holds the words, so the link is ready as soon as the data channel opens; there is
// no second step. The channel itself is DTLS encrypted end to end.

import { Emitter } from './emitter.js';
import { CodeCreator, CodeJoiner } from './pairing.js';
import { RtcLink } from './rtc.js';
import { randomId } from './bytes.js';
import { FrameError, decodeFrame, encodeFrame, LIMITS } from './frames.js';

/** The lend frames (frames.js). Code together passes its own codec with the same shape. */
export const LEND_CODEC = { decode: decodeFrame, encode: encodeFrame };

/** A data channel message above this many characters travels in parts (browsers cap one message near 256 KB). */
export const CHUNK_CHARS = 60000;
const MAX_PARTS = 200;

/**
 * One open connection after pairing: sends and receives checked frames. Works over anything with
 * send(text), onmessage, onclose and close(), so tests run it over an in-memory pair. Long frames
 * are split into parts and joined again. Both sides send a hello frame first; the peer is ready
 * once the other side's hello arrived, with nothing for anyone to confirm.
 *   events: 'frame' (frame), 'ready' (the other hello arrived), 'rejected' (error), 'close' (reason)
 */
export class LendPeer extends Emitter {
  constructor(link, { limits = LIMITS, codec = LEND_CODEC } = {}) {
    super();
    this.link = link;
    this.limits = limits;
    this.codec = codec;
    this.parts = new Map(); // id -> { n, got: string[], count }
    this.nextPart = 0;
    this.remoteHello = null;
    this.closed = false;
    link.onmessage = (text) => this._receive(text);
    link.onclose = (reason) => this._closed(reason || 'closed');
  }

  get ready() {
    return !!this.remoteHello && !this.closed;
  }

  /** Joins a frame sent in parts. Returns the whole text, or null while parts are missing. */
  _part(text) {
    let p;
    try {
      p = JSON.parse(text);
    } catch {
      return null;
    }
    const n = p.n | 0;
    const i = p.i | 0;
    if (typeof p.id !== 'string' || n < 2 || n > MAX_PARTS || i < 0 || i >= n || typeof p.s !== 'string') return null;
    let entry = this.parts.get(p.id);
    if (!entry) {
      if (this.parts.size > 8) this.parts.delete(this.parts.keys().next().value);
      entry = { n, got: new Array(n), count: 0 };
      this.parts.set(p.id, entry);
    }
    if (entry.n !== n || entry.got[i] !== undefined) return null;
    entry.got[i] = p.s;
    entry.count++;
    if (entry.count < n) return null;
    this.parts.delete(p.id);
    return entry.got.join('');
  }

  _receive(text) {
    if (this.closed) return;
    if (typeof text === 'string' && text.startsWith('{"t":"~"')) {
      const whole = this._part(text);
      if (whole === null) return;
      text = whole;
    }
    let frame;
    try {
      frame = this.codec.decode(text, this.limits);
    } catch (err) {
      this.emit('rejected', err instanceof FrameError ? err : new FrameError('bad_frame', String(err?.message || err)));
      return;
    }
    // Sent by apps before 1.1 after their person clicked; nothing waits for it any more.
    if (frame.t === 'confirm') return;
    if (frame.t === 'hello') {
      const first = !this.remoteHello;
      this.remoteHello = frame;
      this.emit('frame', frame);
      if (!first || this.closed) return;
      // An app before 1.1 still waits for this frame before it serves anything.
      try {
        this.send({ t: 'confirm' });
      } catch {
        // the link may already be gone
      }
      this.emit('ready');
      return;
    }
    // Requests and answers come after the hello, which travels first on the same ordered channel.
    if (!this.remoteHello) {
      this.emit('rejected', new FrameError('no_hello', 'A frame arrived before the hello'));
      return;
    }
    if (frame.t === 'stop') {
      this.emit('frame', frame);
      this._closed(`stopped by the other side: ${frame.reason}`);
      return;
    }
    this.emit('frame', frame);
  }

  /** Sends one frame. Throws a FrameError when it breaks a limit. */
  send(frame) {
    if (this.closed) throw new FrameError('closed', 'The connection is closed');
    const text = this.codec.encode(frame, this.limits);
    if (text.length <= CHUNK_CHARS) {
      this.link.send(text);
      return;
    }
    const n = Math.ceil(text.length / CHUNK_CHARS);
    if (n > MAX_PARTS) throw new FrameError('too_big', 'This frame is too large to send');
    const id = `p${++this.nextPart}`;
    for (let i = 0; i < n; i++) this.link.send(JSON.stringify({ t: '~', id, i, n, s: text.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS) }));
  }

  /** Ends lending: tells the other side, then closes. */
  stop(reason = 'stopped') {
    if (this.closed) return;
    try {
      this.send({ t: 'stop', reason });
    } catch {
      // the link may already be gone
    }
    this._closed(reason);
    setTimeout(() => this.link.close?.(), 200);
  }

  _closed(reason) {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', reason);
  }
}

function linkOptions(o) {
  return { iceServers: o.iceServers, RTCPeerConnection: o.RTCPeerConnection, gatherTimeout: o.gatherTimeout };
}

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * The friend's side. start() resolves with the six words to show.
 *   events: 'status' (relay status), 'connected' (LendPeer), 'failed' (reason), 'expired'
 */
export class LendOffer extends Emitter {
  constructor(options = {}) {
    super();
    this.options = options;
    this.nonce = randomId(12);
    this.link = new RtcLink(clean(linkOptions(options)));
    this.creator = new CodeCreator(
      this.link.offer().then((s) => ({ s, x: this.nonce })),
      clean({ brokers: options.brokers, WebSocket: options.WebSocket, iterations: options.iterations, lifetime: options.lifetime }),
    );
    this.creator.on('status', (s) => this.emit('status', s));
    this.creator.on('expired', () => this.emit('expired'));
    this.creator.on('answer', (msg) => this._answer(msg));
    this.link.onopen = () => this._open();
    this.link.onfail = (reason) => this.emit('failed', reason === 'timeout' ? this.link.diagnose(globalThis.navigator?.onLine ?? true) : reason);
  }

  async start(words) {
    this.words = await this.creator.start(words);
    return this.words;
  }

  async _answer(msg) {
    if (typeof msg.s !== 'string') return;
    try {
      await this.link.complete(msg.s);
    } catch (err) {
      this.emit('failed', `answer: ${err.message}`);
    }
  }

  _open() {
    this.creator.stop();
    const peer = new LendPeer(this.link, { limits: this.options.limits, codec: this.options.codec });
    this.emit('connected', peer);
  }

  stop() {
    this.creator.stop();
    if (!this.link.open) this.link.close();
  }
}

/**
 * The host's side. start(words) knocks until the friend's offer arrives.
 *   events: 'status', 'connected' (LendPeer), 'failed' (reason), 'timeout'
 */
export class LendJoin extends Emitter {
  constructor(options = {}) {
    super();
    this.options = options;
    this.link = new RtcLink(clean(linkOptions(options)));
    this.joiner = new CodeJoiner(clean({ brokers: options.brokers, WebSocket: options.WebSocket, iterations: options.iterations, joinTimeout: options.joinTimeout }));
    this.joiner.on('status', (s) => this.emit('status', s));
    this.joiner.on('timeout', () => this.emit('timeout'));
    this.joiner.on('offer', (msg) => this._offer(msg));
    this.link.onopen = () => this._open();
    this.link.onfail = (reason) => this.emit('failed', reason === 'timeout' ? this.link.diagnose(globalThis.navigator?.onLine ?? true) : reason);
  }

  async start(words) {
    await this.joiner.start(words);
  }

  async _offer(msg) {
    if (typeof msg.s !== 'string' || typeof msg.x !== 'string') return;
    this.nonce = msg.x;
    try {
      const s = await this.link.answer(msg.s);
      this.joiner.sendAnswer({ s });
    } catch (err) {
      this.emit('failed', `offer: ${err.message}`);
    }
  }

  _open() {
    this.joiner.stop();
    const peer = new LendPeer(this.link, { limits: this.options.limits, codec: this.options.codec });
    this.emit('connected', peer);
  }

  stop() {
    this.joiner.stop();
    if (!this.link.open) this.link.close();
  }
}
