// Small isomorphic helpers shared by the file generators (no node: imports, so the Android WebView runs them too).

const enc = new TextEncoder();

/** UTF-8 bytes of a string. */
export const utf8 = (s) => enc.encode(String(s ?? ''));

/** UTF-8 text of bytes. */
export const fromUtf8 = (b) => new TextDecoder('utf-8').decode(b);

/** Bytes of a string whose chars are all 0..255 (a "binary string"). */
export function latin1(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}

/** A binary string of bytes (each byte one char). */
export function toLatin1(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
  return s;
}

/** Joins byte arrays. */
export function concat(chunks) {
  let n = 0;
  for (const c of chunks) n += c.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// Characters XML 1.0 does not allow (C0 controls except tab, LF, CR; lone surrogates; U+FFFE, U+FFFF).
const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Escapes text for XML content and attribute values, dropping characters XML cannot hold. */
export function escXml(s) {
  return String(s ?? '').replace(BAD_XML, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** Escapes text for HTML. */
export function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Base64 of bytes (btoa exists in browsers, WebViews and Node 16+). */
export function toBase64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 8190) s += String.fromCharCode.apply(null, b.subarray(i, i + 8190));
  return btoa(s);
}

/** Bytes of base64 text. */
export function fromBase64(s) {
  const bin = atob(String(s).replace(/\s+/g, ''));
  return latin1(bin);
}

/** Bytes and mime of a data: URL, or null. */
export function fromDataUrl(url) {
  const m = /^data:([\w/+.-]+)?(;base64)?,(.*)$/s.exec(String(url || ''));
  if (!m) return null;
  const data = m[2] ? fromBase64(m[3]) : utf8(decodeURIComponent(m[3]));
  return { mime: m[1] || 'application/octet-stream', data };
}

/**
 * Size and kind of a JPEG or PNG image, or null for anything else.
 * @param {Uint8Array} b
 * @returns {{ type: 'jpeg'|'png', width: number, height: number, components?: number, bits?: number, colorType?: number, interlace?: number } | null}
 */
export function imageInfo(b) {
  if (!b || b.length < 24) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { type: 'png', width: dv.getUint32(16), height: dv.getUint32(20), bits: b[24], colorType: b[25], interlace: b[28] };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'jpeg', bits: b[i + 4], height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], components: b[i + 9] };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Image bytes from a model image block ({ data } or { src: data URL }), with its info, or null. */
export function blockImage(block) {
  let data = block?.data instanceof Uint8Array ? block.data : null;
  if (!data && typeof block?.src === 'string') data = fromDataUrl(block.src)?.data || null;
  const info = data ? imageInfo(data) : null;
  return info ? { data, info } : null;
}

/** Splits a "binary string" or byte input into bytes. */
export const asBytes = (x) => (x instanceof Uint8Array ? x : utf8(x));

/** A short random id (hex). */
export function randomId(n = 12) {
  const b = new Uint8Array(Math.ceil(n / 2));
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').slice(0, n);
}

/** Today as YYYY-MM-DD in local time. */
export function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
