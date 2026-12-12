// A small GGUF header reader: the metadata keys that size a model (layers, experts, KV heads), read from the
// first megabytes of a local file or of a ranged download, so the memory and speed estimate is exact before
// anything big is downloaded. Arrays (the tokenizer vocabulary) are skipped, never kept.
import fs from 'node:fs';

const T = { U8: 0, I8: 1, U16: 2, I16: 3, U32: 4, I32: 5, F32: 6, BOOL: 7, STR: 8, ARR: 9, U64: 10, I64: 11, F64: 12 };
const FIXED = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

class Short extends Error {}

/**
 * Parses as much of a GGUF header as the buffer holds.
 * @param {Buffer} buf
 * @returns {{ version: number, tensors: number, meta: Record<string, any>, complete: boolean }}
 */
export function parseGgufHeader(buf) {
  if (buf.length < 24 || buf.toString('latin1', 0, 4) !== 'GGUF') throw Object.assign(new Error('not a GGUF file'), { code: 'not_gguf' });
  let o = 4;
  const need = (n) => { if (o + n > buf.length) throw new Short(); };
  const u32 = () => { need(4); const v = buf.readUInt32LE(o); o += 4; return v; };
  const u64 = () => { need(8); const v = Number(buf.readBigUInt64LE(o)); o += 8; return v; };
  const str = () => { const n = u64(); need(n); const s = buf.toString('utf8', o, o + n); o += n; return s; };
  const scalar = (t) => {
    switch (t) {
      case T.U8: need(1); return buf.readUInt8(o++);
      case T.I8: need(1); return buf.readInt8(o++);
      case T.U16: need(2); o += 2; return buf.readUInt16LE(o - 2);
      case T.I16: need(2); o += 2; return buf.readInt16LE(o - 2);
      case T.U32: return u32();
      case T.I32: need(4); o += 4; return buf.readInt32LE(o - 4);
      case T.F32: need(4); o += 4; return buf.readFloatLE(o - 4);
      case T.BOOL: need(1); return buf.readUInt8(o++) !== 0;
      case T.STR: return str();
      case T.U64: return u64();
      case T.I64: need(8); o += 8; return Number(buf.readBigInt64LE(o - 8));
      case T.F64: need(8); o += 8; return buf.readDoubleLE(o - 8);
      default: throw Object.assign(new Error(`unknown GGUF type ${t}`), { code: 'bad_gguf' });
    }
  };
  const version = u32();
  const tensors = u64();
  const count = u64();
  const meta = {};
  try {
    for (let i = 0; i < count; i++) {
      const key = str();
      const t = u32();
      if (t === T.ARR) {
        const et = u32();
        const n = u64();
        if (FIXED[et]) {
          need(n * FIXED[et]);
          // Small numeric arrays (per layer head counts) are kept; long ones skipped.
          if (n <= 512) { const arr = []; for (let k = 0; k < n; k++) arr.push(scalar(et)); meta[key] = arr; } else { o += n * FIXED[et]; meta[key] = { length: n }; }
        } else if (et === T.STR) {
          for (let k = 0; k < n; k++) { const l = u64(); need(l); o += l; }
          meta[key] = { length: n };
        } else {
          throw Object.assign(new Error('nested GGUF arrays are not supported'), { code: 'bad_gguf' });
        }
      } else {
        meta[key] = scalar(t);
      }
    }
  } catch (err) {
    if (err instanceof Short) return { version, tensors, meta, complete: false };
    throw err;
  }
  return { version, tensors, meta, complete: true };
}

/** Reads the header of a local GGUF file (at most maxBytes). */
export function readGgufFile(file, maxBytes = 16 * 1024 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = Math.min(fs.fstatSync(fd).size, maxBytes);
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, 0);
    return parseGgufHeader(buf);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The shape that sizes memory and speed, from GGUF metadata.
 * @returns {{ arch: string, layers: number|null, experts: number, expertsUsed: number, kvHeads: number|null, headDim: number|null, embd: number|null, ctxTrain: number|null, moe: boolean, kvBytesPerToken: number|null }}
 */
export function shapeFromMeta(meta = {}) {
  const arch = String(meta['general.architecture'] || '');
  const g = (k) => meta[`${arch}.${k}`];
  const first = (v) => (Array.isArray(v) ? Math.max(...v.filter((x) => typeof x === 'number'), 0) || null : typeof v === 'number' ? v : null);
  const layers = first(g('block_count'));
  const embd = first(g('embedding_length'));
  const heads = first(g('attention.head_count'));
  const kvHeads = first(g('attention.head_count_kv')) ?? heads;
  const headDim = first(g('attention.key_length')) ?? (embd && heads ? embd / heads : null);
  const experts = first(g('expert_count')) || 0;
  const expertsUsed = first(g('expert_used_count')) || 0;
  const kvBytesPerToken = layers && kvHeads && headDim ? 2 * layers * kvHeads * headDim * 2 : null;
  return { arch, layers, experts, expertsUsed, kvHeads, headDim, embd, ctxTrain: first(g('context_length')), moe: experts > 1, kvBytesPerToken };
}

/**
 * Reads a remote GGUF header with HTTP Range requests (first 2 MB, then 8 MB when the keys did not fit).
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch, headers?: Record<string, string>, signal?: AbortSignal }} [opts]
 */
export async function fetchGgufHeader(url, opts = {}) {
  const f = opts.fetchImpl || fetch;
  let last = null;
  for (const size of [2 * 1024 * 1024, 8 * 1024 * 1024]) {
    const res = await f(url, { headers: { ...(opts.headers || {}), range: `bytes=0-${size - 1}` }, redirect: 'follow', signal: opts.signal });
    if (!res.ok && res.status !== 206) throw Object.assign(new Error(`HTTP ${res.status} reading the model header`), { code: res.status === 401 || res.status === 403 ? 'forbidden' : 'http', status: res.status });
    const buf = Buffer.from(await res.arrayBuffer());
    last = parseGgufHeader(buf.subarray(0, size));
    const arch = last.meta['general.architecture'];
    if (last.complete || (arch && last.meta[`${arch}.block_count`] != null && last.meta[`${arch}.attention.head_count`] != null)) break;
  }
  return last;
}
