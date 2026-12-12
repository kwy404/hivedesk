// BLAKE3 (hash mode, 32 byte output) in plain JavaScript. Cloudflare Pages names every uploaded file by
// blake3(base64(file) + extension), the first 32 hex characters, the same way its own upload tool does; Node has
// no BLAKE3, and the project adds no dependencies. Checked against the official test vectors in
// test/devchat/cloudflare.test.js.
const IV = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK_START = 1;
const CHUNK_END = 2;
const PARENT = 4;
const ROOT = 8;
const CHUNK = 1024;

const rotr = (x, n) => (x >>> n) | (x << (32 - n));

function g(s, a, b, c, d, x, y) {
  s[a] = (s[a] + s[b] + x) | 0; s[d] = rotr(s[d] ^ s[a], 16);
  s[c] = (s[c] + s[d]) | 0; s[b] = rotr(s[b] ^ s[c], 12);
  s[a] = (s[a] + s[b] + y) | 0; s[d] = rotr(s[d] ^ s[a], 8);
  s[c] = (s[c] + s[d]) | 0; s[b] = rotr(s[b] ^ s[c], 7);
}

/** The 16 output words of one compression. */
function compress(cv, m, counter, len, flags) {
  const s = new Uint32Array([cv[0], cv[1], cv[2], cv[3], cv[4], cv[5], cv[6], cv[7], IV[0], IV[1], IV[2], IV[3], counter >>> 0, Math.floor(counter / 0x100000000) >>> 0, len, flags]);
  let w = Uint32Array.from(m);
  for (let r = 0; r < 7; r++) {
    g(s, 0, 4, 8, 12, w[0], w[1]); g(s, 1, 5, 9, 13, w[2], w[3]); g(s, 2, 6, 10, 14, w[4], w[5]); g(s, 3, 7, 11, 15, w[6], w[7]);
    g(s, 0, 5, 10, 15, w[8], w[9]); g(s, 1, 6, 11, 12, w[10], w[11]); g(s, 2, 7, 8, 13, w[12], w[13]); g(s, 3, 4, 9, 14, w[14], w[15]);
    if (r < 6) w = Uint32Array.from(PERM, (i) => w[i]);
  }
  for (let i = 0; i < 8; i++) { s[i] ^= s[i + 8]; s[i + 8] ^= cv[i]; }
  return s;
}

function words(bytes, off, len) {
  const m = new Uint32Array(16);
  for (let i = 0; i < len; i++) m[i >> 2] |= bytes[off + i] << (8 * (i & 3));
  return m;
}

/** The pending output of one chunk: the last block, not yet compressed (it may be the root). */
function chunkOutput(bytes, start, end, counter) {
  let cv = IV;
  let flags = CHUNK_START;
  let off = start;
  while (end - off > 64) {
    cv = compress(cv, words(bytes, off, 64), counter, 64, flags).subarray(0, 8);
    flags = 0;
    off += 64;
  }
  return { cv, m: words(bytes, off, end - off), counter, len: end - off, flags: flags | CHUNK_END };
}

const parentOutput = (left, right) => {
  const m = new Uint32Array(16);
  m.set(left, 0);
  m.set(right, 8);
  return { cv: IV, m, counter: 0, len: 64, flags: PARENT };
};
const chain = (o) => compress(o.cv, o.m, o.counter, o.len, o.flags).subarray(0, 8);

/** BLAKE3 of the bytes (Uint8Array, Buffer or string), 32 bytes as hex. */
export function blake3Hex(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  const stack = [];
  let counter = 0;
  let start = 0;
  // every full chunk that is not the last one joins the tree
  while (bytes.length - start > CHUNK) {
    let cv = chain(chunkOutput(bytes, start, start + CHUNK, counter));
    counter++;
    let total = counter;
    while ((total & 1) === 0) { cv = chain(parentOutput(stack.pop(), cv)); total >>= 1; }
    stack.push(cv);
    start += CHUNK;
  }
  let out = chunkOutput(bytes, start, bytes.length, counter);
  for (let i = stack.length - 1; i >= 0; i--) out = parentOutput(stack[i], chain(out));
  const root = compress(out.cv, out.m, 0, out.len, out.flags | ROOT);
  let hex = '';
  for (let i = 0; i < 8; i++) for (let b = 0; b < 4; b++) hex += ((root[i] >>> (8 * b)) & 0xff).toString(16).padStart(2, '0');
  return hex;
}
