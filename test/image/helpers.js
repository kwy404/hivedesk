// Shared helpers for the picture and video tests: fresh homes, a zip writer, a tiny PNG, the fake programs.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encodePng } from '../../src/image/png.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// One folder per test file (each file's afterAll removes its own ROOT; a shared one raced between files run in parallel).
export const ROOT = path.join(HERE, '..', '..', 'node_modules', '.cache', 'image-test', `${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
export const FAKE_SD = path.join(HERE, 'fake-sd.mjs');
export const FAKE_FFMPEG = path.join(HERE, '..', 'video', 'fake-ffmpeg.mjs');

let n = 0;
export function freshHome(tag = 'h') {
  const d = path.join(ROOT, `${tag}${process.pid}_${++n}`);
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** A bus that keeps what it got. */
export const fakeBus = () => ({ events: [], lives: [], emit(t, d) { this.events.push([t, d]); }, live(t, d) { this.lives.push([t, d]); } });

/** A solid color PNG. */
export function tinyPng(width = 64, height = 64, rgba = [10, 120, 200, 255]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(rgba, i * 4);
  return encodePng({ width, height, data });
}

export const dataUrl = (buf, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`;

/** Runs a fake program with node, whatever "binary" the engine asks for. */
export function nodeSpawn(script, env = {}) {
  const calls = [];
  const fn = (bin, args, opts = {}) => {
    calls.push({ bin, args });
    return spawn(process.execPath, [script, ...args], { ...opts, env: { ...process.env, ...env } });
  };
  fn.calls = calls;
  return fn;
}

/** Sparse files of the catalog sizes, so a model counts as installed without using disk. */
export function fakeInstall(dir, model) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of model.files) {
    const fd = fs.openSync(path.join(dir, f.file), 'w');
    fs.ftruncateSync(fd, f.bytes);
    fs.closeSync(fd);
  }
}

/** A zip archive from { name: Buffer|string } (deflate unless store is set), with unix modes. */
export function makeZip(entries, { store = false, modes = {} } = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
    const comp = store ? data : zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(store ? 0 : 8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(store ? 0 : 8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(((modes[name] ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  const count = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A fetch that serves fixed bytes for every URL (Range aware, like the download servers). */
export function fakeFetch(files) {
  return async (url, init = {}) => {
    const body = files[url];
    if (!body) return new Response('missing', { status: 404 });
    const range = /bytes=(\d+)-/.exec(init.headers?.range || '');
    if (range) {
      const start = Number(range[1]);
      return new Response(body.subarray(start), { status: 206, headers: { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } });
    }
    return new Response(body, { status: 200 });
  };
}

/** Waits for a live frame. */
export function waitLive(bus, type, pred = () => true, ms = 15000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      const hit = bus.lives.find(([t, d]) => t === type && pred(d));
      if (hit) return resolve(hit[1]);
      if (Date.now() - t0 > ms) return reject(new Error(`no ${type} frame`));
      setTimeout(tick, 10);
    };
    tick();
  });
}
