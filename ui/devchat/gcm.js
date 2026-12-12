// AES-256-GCM in plain JavaScript for the shared live page (src/devchat/lan.js serves it before live.js). Phones
// and friends open the page over plain HTTP on the local network, where the browser hides crypto.subtle (it needs
// HTTPS), so the frames and files of the page are sealed and opened with this code instead. Same format as
// node:crypto 'aes-256-gcm' with a 12 byte IV and a 16 byte tag at the end. Only encryption of blocks is needed
// (counter mode). Checked against node:crypto in test/devchat/e2e-share.test.js.
(function (root) {
  'use strict';
  var SBOX = new Uint8Array(256);
  var M0 = new Uint32Array(256);
  var M1 = new Uint32Array(256);
  var M2 = new Uint32Array(256);
  var M3 = new Uint32Array(256);
  (function tables() {
    var d = [];
    var i;
    for (i = 0; i < 256; i++) d[i] = i < 128 ? i << 1 : (i << 1) ^ 0x11b;
    var x = 0;
    var xi = 0;
    for (i = 0; i < 256; i++) {
      var sx = xi ^ (xi << 1) ^ (xi << 2) ^ (xi << 3) ^ (xi << 4);
      sx = (sx >>> 8) ^ (sx & 0xff) ^ 0x63;
      SBOX[x] = sx;
      var x2 = d[x];
      var x4 = d[x2];
      var x8 = d[x4];
      var t = (d[sx] * 0x101) ^ (sx * 0x1010100);
      M0[x] = (t << 24) | (t >>> 8);
      M1[x] = (t << 16) | (t >>> 16);
      M2[x] = (t << 8) | (t >>> 24);
      M3[x] = t;
      if (!x) { x = xi = 1; } else { x = x2 ^ d[d[d[x8 ^ x2]]]; xi ^= d[d[xi]]; }
    }
  })();
  var RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  function sub(t) { return (SBOX[t >>> 24] << 24) | (SBOX[(t >>> 16) & 0xff] << 16) | (SBOX[(t >>> 8) & 0xff] << 8) | SBOX[t & 0xff]; }

  function expand(key) {
    if (!key || key.length !== 32) throw new Error('the key must be 32 bytes');
    var ks = new Uint32Array(60);
    for (var r = 0; r < 60; r++) {
      if (r < 8) { ks[r] = (key[4 * r] << 24) | (key[4 * r + 1] << 16) | (key[4 * r + 2] << 8) | key[4 * r + 3]; continue; }
      var t = ks[r - 1];
      if (r % 8 === 0) { t = (t << 8) | (t >>> 24); t = sub(t) ^ (RCON[r / 8] << 24); } else if (r % 8 === 4) t = sub(t);
      ks[r] = ks[r - 8] ^ t;
    }
    return ks;
  }

  // one block: in and out are arrays of 4 words
  function encBlock(ks, a, out) {
    var s0 = a[0] ^ ks[0];
    var s1 = a[1] ^ ks[1];
    var s2 = a[2] ^ ks[2];
    var s3 = a[3] ^ ks[3];
    var k = 4;
    for (var round = 1; round < 14; round++) {
      var t0 = M0[s0 >>> 24] ^ M1[(s1 >>> 16) & 0xff] ^ M2[(s2 >>> 8) & 0xff] ^ M3[s3 & 0xff] ^ ks[k++];
      var t1 = M0[s1 >>> 24] ^ M1[(s2 >>> 16) & 0xff] ^ M2[(s3 >>> 8) & 0xff] ^ M3[s0 & 0xff] ^ ks[k++];
      var t2 = M0[s2 >>> 24] ^ M1[(s3 >>> 16) & 0xff] ^ M2[(s0 >>> 8) & 0xff] ^ M3[s1 & 0xff] ^ ks[k++];
      var t3 = M0[s3 >>> 24] ^ M1[(s0 >>> 16) & 0xff] ^ M2[(s1 >>> 8) & 0xff] ^ M3[s2 & 0xff] ^ ks[k++];
      s0 = t0; s1 = t1; s2 = t2; s3 = t3;
    }
    out[0] = ((SBOX[s0 >>> 24] << 24) | (SBOX[(s1 >>> 16) & 0xff] << 16) | (SBOX[(s2 >>> 8) & 0xff] << 8) | SBOX[s3 & 0xff]) ^ ks[k++];
    out[1] = ((SBOX[s1 >>> 24] << 24) | (SBOX[(s2 >>> 16) & 0xff] << 16) | (SBOX[(s3 >>> 8) & 0xff] << 8) | SBOX[s0 & 0xff]) ^ ks[k++];
    out[2] = ((SBOX[s2 >>> 24] << 24) | (SBOX[(s3 >>> 16) & 0xff] << 16) | (SBOX[(s0 >>> 8) & 0xff] << 8) | SBOX[s1 & 0xff]) ^ ks[k++];
    out[3] = ((SBOX[s3 >>> 24] << 24) | (SBOX[(s0 >>> 16) & 0xff] << 16) | (SBOX[(s1 >>> 8) & 0xff] << 8) | SBOX[s2 & 0xff]) ^ ks[k++];
  }

  // y = y * h in GF(2^128) (the GCM bit order), words most significant first
  function gmul(y, h) {
    var z0 = 0, z1 = 0, z2 = 0, z3 = 0;
    var v0 = h[0], v1 = h[1], v2 = h[2], v3 = h[3];
    for (var i = 0; i < 128; i++) {
      if ((y[i >>> 5] >>> (31 - (i & 31))) & 1) { z0 ^= v0; z1 ^= v1; z2 ^= v2; z3 ^= v3; }
      var lsb = v3 & 1;
      v3 = (v3 >>> 1) | (v2 << 31);
      v2 = (v2 >>> 1) | (v1 << 31);
      v1 = (v1 >>> 1) | (v0 << 31);
      v0 = v0 >>> 1;
      if (lsb) v0 ^= 0xe1000000;
    }
    y[0] = z0; y[1] = z1; y[2] = z2; y[3] = z3;
  }

  function word(b, i) { return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0; }
  // a byte at position i of a block that may be shorter than 16
  function wordPad(b, i, end) { var w = 0; for (var j = 0; j < 4; j++) w = (w << 8) | (i + j < end ? b[i + j] : 0); return w >>> 0; }

  function ghashFeed(y, h, data) {
    for (var i = 0; i < data.length; i += 16) {
      var end = Math.min(data.length, i + 16);
      if (end - i === 16) { y[0] ^= word(data, i); y[1] ^= word(data, i + 4); y[2] ^= word(data, i + 8); y[3] ^= word(data, i + 12); } else {
        y[0] ^= wordPad(data, i, end); y[1] ^= wordPad(data, i + 4, end); y[2] ^= wordPad(data, i + 8, end); y[3] ^= wordPad(data, i + 12, end);
      }
      gmul(y, h);
    }
  }

  function create(key) {
    var ks = expand(key);
    var h = [0, 0, 0, 0];
    encBlock(ks, [0, 0, 0, 0], h);

    function ctr(iv, input) {
      var out = new Uint8Array(input.length);
      var c = [word(iv, 0), word(iv, 4), word(iv, 8), 2];
      var k = [0, 0, 0, 0];
      for (var i = 0; i < input.length; i += 16) {
        encBlock(ks, c, k);
        c[3] = (c[3] + 1) >>> 0;
        var n = Math.min(16, input.length - i);
        for (var j = 0; j < n; j++) out[i + j] = input[i + j] ^ ((k[j >>> 2] >>> (24 - 8 * (j & 3))) & 0xff);
      }
      return out;
    }
    function tag(iv, aad, ct) {
      var y = [0, 0, 0, 0];
      ghashFeed(y, h, aad);
      ghashFeed(y, h, ct);
      var al = aad.length * 8;
      var cl = ct.length * 8;
      y[0] ^= Math.floor(al / 0x100000000); y[1] ^= al >>> 0; y[2] ^= Math.floor(cl / 0x100000000); y[3] ^= cl >>> 0;
      gmul(y, h);
      var e = [0, 0, 0, 0];
      encBlock(ks, [word(iv, 0), word(iv, 4), word(iv, 8), 1], e);
      var t = new Uint8Array(16);
      for (var i = 0; i < 16; i++) t[i] = ((y[i >>> 2] ^ e[i >>> 2]) >>> (24 - 8 * (i & 3))) & 0xff;
      return t;
    }
    var none = new Uint8Array(0);
    return {
      /** ciphertext followed by the 16 byte tag */
      seal: function (iv, plain, aad) {
        if (iv.length !== 12) throw new Error('the IV must be 12 bytes');
        var ct = ctr(iv, plain);
        var out = new Uint8Array(ct.length + 16);
        out.set(ct, 0);
        out.set(tag(iv, aad || none, ct), ct.length);
        return out;
      },
      /** the plain bytes, or null when the tag does not match (wrong key or changed data) */
      open: function (iv, sealed, aad) {
        if (iv.length !== 12 || sealed.length < 16) return null;
        var ct = sealed.subarray(0, sealed.length - 16);
        var want = tag(iv, aad || none, ct);
        var diff = 0;
        for (var i = 0; i < 16; i++) diff |= want[i] ^ sealed[ct.length + i];
        return diff ? null : ctr(iv, ct);
      }
    };
  }

  root.HdGcm = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
