// Image bytes and data URLs for the vision model, and the in-memory store of uploaded recording frames
// (POST /api/vision/frames). Frames live only in this engine's memory and expire after a while.
import crypto from 'node:crypto';

export const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
export const MAX_FRAME_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGES = 24;

/** The image type from the first bytes: png, jpeg, webp or null. */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const DATA_URL = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/;

/**
 * A data URL the model accepts, from bytes or a data URL (checked: a real png, jpeg or webp, under the size cap).
 * @param {Buffer | Uint8Array | string} img
 * @returns {string}
 */
export function toDataUrl(img) {
  let buf;
  if (typeof img === 'string') {
    const m = DATA_URL.exec(img.trim());
    if (!m) throw Object.assign(new Error('an image must be a png, jpeg or webp data URL'), { code: 'bad_request' });
    buf = Buffer.from(m[2], 'base64');
  } else if (img instanceof Uint8Array) {
    buf = Buffer.isBuffer(img) ? img : Buffer.from(img.buffer, img.byteOffset, img.byteLength);
  } else {
    throw Object.assign(new Error('an image must be bytes or a data URL'), { code: 'bad_request' });
  }
  if (buf.length > MAX_IMAGE_BYTES) throw Object.assign(new Error('the image is too large'), { code: 'too_large' });
  const type = sniff(buf);
  if (!type) throw Object.assign(new Error('the image is not a png, jpeg or webp picture'), { code: 'bad_request' });
  return `data:${type};base64,${buf.toString('base64')}`;
}

/** Recording frames uploaded by the window, kept in memory only, with caps on count, bytes and age. */
export class FrameStore {
  /** @param {{ maxFrames?: number, maxBytes?: number, maxFrameBytes?: number, ttlMs?: number, now?: () => number }} [o] */
  constructor(o = {}) {
    this.o = { maxFrames: 96, maxBytes: 128 * 1024 * 1024, maxFrameBytes: MAX_FRAME_BYTES, ttlMs: 30 * 60_000, now: Date.now, ...o };
    /** @type {Map<string, { buf: Buffer, type: string, at: number }>} */
    this.frames = new Map();
    this.bytes = 0;
  }

  /**
   * @param {Buffer} buf
   * @param {number} [limit]  the size cap of this frame (an upload: maxFrameBytes; an engine capture may be larger)
   * @returns {{ id: string, bytes: number, type: string }}
   */
  put(buf, limit = this.o.maxFrameBytes) {
    if (!buf?.length) throw Object.assign(new Error('the frame is empty'), { code: 'bad_request' });
    if (buf.length > limit) throw Object.assign(new Error('the frame is too large'), { code: 'too_large' });
    const type = sniff(buf);
    if (!type) throw Object.assign(new Error('a frame must be a jpeg, png or webp picture'), { code: 'bad_type' });
    this.prune();
    while (this.frames.size && (this.frames.size >= this.o.maxFrames || this.bytes + buf.length > this.o.maxBytes)) this._drop(this.frames.keys().next().value);
    const id = `f_${crypto.randomBytes(9).toString('base64url')}`;
    this.frames.set(id, { buf, type, at: this.o.now() });
    this.bytes += buf.length;
    return { id, bytes: buf.length, type };
  }

  get(id) {
    this.prune();
    return this.frames.get(String(id || '')) || null;
  }

  dataUrl(id) {
    const f = this.get(id);
    if (!f) throw Object.assign(new Error('that frame is gone (frames are kept for 30 minutes)'), { code: 'not_found' });
    return `data:${f.type};base64,${f.buf.toString('base64')}`;
  }

  remove(id) { return this._drop(String(id || '')); }

  prune() {
    const old = this.o.now() - this.o.ttlMs;
    for (const [id, f] of this.frames) if (f.at < old) this._drop(id);
  }

  clear() { this.frames.clear(); this.bytes = 0; }

  _drop(id) {
    const f = this.frames.get(id);
    if (!f) return false;
    this.frames.delete(id);
    this.bytes -= f.buf.length;
    return true;
  }
}
