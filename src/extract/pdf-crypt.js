// The PDF standard security handler with an empty user password: the many "protected" PDFs that open
// without a password (copy or print restrictions only) are readable. RC4 (40 to 128 bit), AES 128
// (AESV2) and AES 256 (AESV3, revisions 5 and 6). A real user password gives the 'encrypted' code.
import crypto from 'node:crypto';
import { Dict, PdfString, nameOf } from './pdf-lexer.js';

const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');

export class CryptError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function rc4(key, data) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
  }
  const out = Buffer.alloc(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

const md5 = (...parts) => { const h = crypto.createHash('md5'); for (const p of parts) h.update(p); return h.digest(); };

function aesDecrypt(key, data) {
  if (data.length < 32 || data.length % 16) {
    if (data.length < 16) return Buffer.alloc(0);
    data = data.subarray(0, 16 + Math.floor((data.length - 16) / 16) * 16);
    if (data.length < 32) return Buffer.alloc(0);
  }
  const iv = data.subarray(0, 16);
  const algo = key.length === 32 ? 'aes-256-cbc' : 'aes-128-cbc';
  try {
    const d = crypto.createDecipheriv(algo, key, iv);
    return Buffer.concat([d.update(data.subarray(16)), d.final()]);
  } catch {
    const d = crypto.createDecipheriv(algo, key, iv);
    d.setAutoPadding(false);
    return Buffer.concat([d.update(data.subarray(16)), d.final()]);
  }
}

function hash2B(password, salt, udata) {
  let k = crypto.createHash('sha256').update(password).update(salt).update(udata).digest();
  for (let i = 0; ; ) {
    const k1 = Buffer.concat([password, k, udata]);
    const block = Buffer.concat(Array(64).fill(k1));
    const c = crypto.createCipheriv('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32));
    c.setAutoPadding(false);
    const e = Buffer.concat([c.update(block), c.final()]);
    let sum = 0;
    for (let j = 0; j < 16; j++) sum += e[j];
    k = crypto.createHash(['sha256', 'sha384', 'sha512'][sum % 3]).update(e).digest();
    i++;
    if (i >= 64 && e[e.length - 1] <= i - 32) break;
  }
  return k.subarray(0, 32);
}

const bytesOf = (v) => (v instanceof PdfString ? v.bytes : Buffer.alloc(0));

/**
 * Builds a decryptor for the /Encrypt dictionary with the empty user password.
 * @returns {{ string(bytes: Buffer, num: number, gen: number): Buffer, stream(bytes: Buffer, num: number, gen: number, dict: Dict): Buffer }}
 * @throws {CryptError} code 'encrypted' when a password is needed or the handler is not supported.
 */
export function createDecryptor(enc, fileId, resolve = (v) => v) {
  const g = (k) => resolve(enc.get(k));
  const filter = nameOf(g('Filter'));
  if (filter !== 'Standard') throw new CryptError('encrypted', 'this PDF uses a security handler that is not supported');
  const V = g('V') || 0;
  const R = g('R') || 2;
  const O = bytesOf(g('O'));
  const U = bytesOf(g('U'));
  const P = g('P') | 0;
  const encryptMetadata = g('EncryptMetadata') !== false;
  let length = (g('Length') || 40) / 8;
  let stmMethod = 'V2';
  let strMethod = 'V2';
  if (V >= 4) {
    const cf = resolve(g('CF'));
    const method = (name) => {
      if (name === 'Identity') return 'None';
      const d = cf instanceof Dict ? resolve(cf.get(name)) : null;
      const m = d instanceof Dict ? nameOf(resolve(d.get('CFM'))) : null;
      if (d instanceof Dict && typeof resolve(d.get('Length')) === 'number' && resolve(d.get('Length')) > 0) {
        const l = resolve(d.get('Length'));
        length = l > 32 ? l / 8 : l;
      }
      return m || 'None';
    };
    stmMethod = method(nameOf(g('StmF')) || 'Identity');
    strMethod = method(nameOf(g('StrF')) || 'Identity');
  }
  const id = fileId || Buffer.alloc(0);
  let key;
  if (R >= 5) {
    const pw = Buffer.alloc(0);
    const valSalt = U.subarray(32, 40);
    const keySalt = U.subarray(40, 48);
    const check = R === 5 ? crypto.createHash('sha256').update(pw).update(valSalt).digest() : hash2B(pw, valSalt, Buffer.alloc(0));
    if (!check.equals(U.subarray(0, 32))) throw new CryptError('encrypted', 'this PDF needs a password');
    const inter = R === 5 ? crypto.createHash('sha256').update(pw).update(keySalt).digest() : hash2B(pw, keySalt, Buffer.alloc(0));
    const d = crypto.createDecipheriv('aes-256-cbc', inter, Buffer.alloc(16));
    d.setAutoPadding(false);
    key = Buffer.concat([d.update(bytesOf(g('UE')).subarray(0, 32)), d.final()]);
    stmMethod = stmMethod === 'None' ? 'None' : 'AESV3';
    strMethod = strMethod === 'None' ? 'None' : 'AESV3';
  } else {
    if (R === 2) length = 5;
    length = Math.max(5, Math.min(16, Math.round(length)));
    const p = Buffer.alloc(4);
    p.writeInt32LE(P);
    let k = md5(PAD, O.subarray(0, 32), p, id, R >= 4 && !encryptMetadata ? Buffer.from([255, 255, 255, 255]) : Buffer.alloc(0));
    if (R >= 3) for (let i = 0; i < 50; i++) k = md5(k.subarray(0, length));
    key = k.subarray(0, length);
    let ok;
    if (R === 2) ok = rc4(key, PAD).equals(U.subarray(0, 32));
    else {
      let x = rc4(key, md5(PAD, id));
      for (let i = 1; i <= 19; i++) x = rc4(key.map((b) => b ^ i), x);
      ok = x.subarray(0, 16).equals(U.subarray(0, 16));
    }
    if (!ok) throw new CryptError('encrypted', 'this PDF needs a password');
  }
  const objKey = (num, gen, aes) => {
    if (R >= 5) return key;
    const extra = Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255]);
    return md5(key, extra, aes ? Buffer.from('sAlT', 'latin1') : Buffer.alloc(0)).subarray(0, Math.min(key.length + 5, 16));
  };
  const run = (method, bytes, num, gen) => {
    if (method === 'None') return bytes;
    if (method === 'AESV2' || method === 'AESV3') return aesDecrypt(objKey(num, gen, true), bytes);
    return rc4(objKey(num, gen, false), bytes);
  };
  return {
    string: (bytes, num, gen) => run(strMethod, bytes, num, gen),
    stream: (bytes, num, gen, dict) => {
      const type = nameOf(resolve(dict.get('Type')));
      if (type === 'XRef') return bytes;
      if (type === 'Metadata' && !encryptMetadata) return bytes;
      // A stream with its own Crypt filter set to Identity stays as it is.
      const f = resolve(dict.get('Filter'));
      if ((Array.isArray(f) ? nameOf(f[0]) : nameOf(f)) === 'Crypt') return bytes;
      return run(stmMethod, bytes, num, gen);
    }
  };
}

/** For tests: RC4 is symmetric, so this also encrypts. */
export { rc4 as rc4Crypt, PAD as PASSWORD_PAD, md5 };
