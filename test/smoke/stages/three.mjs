// Smoke stage "three": 3D models in the packaged app, all on the computer with no download. It makes a model from
// words ("crie um modelo 3D de uma cadeira vermelha") and checks the GLB byte by byte (glTF magic, version 2, total
// length, JSON and BIN chunks, accessors with the counts the engine reported, every index inside the vertex count,
// the position bounds, red vertex colors), that the OBJ parses to the same vertex and triangle counts and the STL
// has 50 bytes per triangle. Then a picture (a blue disc on white) becomes a rounded solid with real depth, and an
// unknown object becomes a plain sculpture that says it did not match. The parsers here are independent of the app.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { crc32 } from '../lib/validate.mjs';

/** GLB facts: header, JSON, binary chunk, and the mesh arrays of the first primitive. Throws on a bad file. */
export function checkGlb(buf) {
  if (buf.length < 28) throw new Error(`GLB too short (${buf.length} bytes)`);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('no glTF magic');
  const version = buf.readUInt32LE(4);
  if (version !== 2) throw new Error(`glTF version ${version}`);
  if (buf.readUInt32LE(8) !== buf.length) throw new Error(`GLB says ${buf.readUInt32LE(8)} bytes, the file has ${buf.length}`);
  const jlen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error('first chunk is not JSON');
  if (jlen % 4 || buf.length % 4) throw new Error('chunks are not 4 byte aligned');
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jlen));
  const blen = buf.readUInt32LE(20 + jlen);
  if (buf.readUInt32LE(24 + jlen) !== 0x004e4942) throw new Error('second chunk is not BIN');
  const bin = buf.subarray(28 + jlen, 28 + jlen + blen);
  if (json.asset?.version !== '2.0') throw new Error('asset.version is not 2.0');
  const prim = json.meshes?.[0]?.primitives?.[0];
  if (!prim || prim.attributes?.POSITION == null || prim.indices == null) throw new Error('no mesh primitive with positions and indices');
  const read = (i) => {
    const acc = json.accessors[i];
    const view = json.bufferViews[acc.bufferView];
    const comps = acc.type === 'VEC3' ? 3 : 1;
    const size = { 5126: 4, 5125: 4, 5123: 2 }[acc.componentType];
    const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
    if (start + acc.count * comps * size > bin.length) throw new Error(`accessor ${i} runs past the binary chunk`);
    const out = [];
    for (let k = 0; k < acc.count * comps; k++) {
      const o = start + k * size;
      out.push(acc.componentType === 5126 ? bin.readFloatLE(o) : acc.componentType === 5125 ? bin.readUInt32LE(o) : bin.readUInt16LE(o));
    }
    return { acc, data: out };
  };
  const pos = read(prim.attributes.POSITION);
  const idx = read(prim.indices);
  const col = prim.attributes.COLOR_0 != null ? read(prim.attributes.COLOR_0).data : null;
  const vertices = pos.acc.count;
  if (idx.data.length % 3) throw new Error('index count is not a multiple of 3');
  let maxIndex = 0;
  for (const v of idx.data) if (v > maxIndex) maxIndex = v;
  if (maxIndex >= vertices) throw new Error(`index ${maxIndex} is past the ${vertices} vertices`);
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.data.length; i += 3) for (let k = 0; k < 3; k++) { const v = pos.data[i + k]; if (!Number.isFinite(v)) throw new Error('a position is not a number'); min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v); }
  const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-4);
  if (pos.acc.min && (!near(pos.acc.min, min) || !near(pos.acc.max, max))) throw new Error('the POSITION min and max do not match the data');
  return { version, bytes: buf.length, vertices, triangles: idx.data.length / 3, min, max, colors: col };
}

/** OBJ counts (v and f lines, polygons fanned), every face index inside the vertex list. */
export function checkObj(text) {
  let v = 0; let f = 0;
  for (const line of text.split('\n')) {
    const s = line.trim().split(/\s+/);
    if (s[0] === 'v') { if (s.slice(1, 4).some((x) => !Number.isFinite(Number(x)))) throw new Error(`bad vertex: ${line}`); v++; }
    if (s[0] === 'f') {
      const ids = s.slice(1).map((x) => parseInt(x, 10));
      if (ids.length < 3 || ids.some((i) => !(i >= 1 && i <= v))) throw new Error(`bad face: ${line}`);
      f += ids.length - 2;
    }
  }
  return { vertices: v, triangles: f };
}

function discPng(size = 96) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const inside = Math.hypot(x - size / 2, y - size / 2) < size * 0.32;
      raw.set(inside ? [30, 80, 200, 255] : [250, 250, 250, 255], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const chunk = (type, body) => { const len = Buffer.alloc(4); len.writeUInt32BE(body.length); const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(tb) >>> 0); return Buffer.concat([len, tb, c]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const dir = path.join(out, 'three');
  fs.mkdirSync(dir, { recursive: true });
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const detail = { os: `${process.platform}-${process.arch}` };
  const file = async (id, format) => (await client.getBytes(`/api/three/file?id=${encodeURIComponent(id)}&format=${format}`)).bytes;

  const st = await cmd('three.status', {});
  if (!st.objects?.includes('chair')) fail('three.status does not list the chair', st);
  detail.objects = st.objects.length;

  // 1. words: a red chair
  let t0 = Date.now();
  const a = await cmd('three.make', { prompt: 'crie um modelo 3D de uma cadeira vermelha' });
  detail.wordsMs = Date.now() - t0;
  const m = a.model;
  if (!m || m.method !== 'shape' || m.object !== 'chair' || !m.matched) fail('the words did not make a chair', a);
  const glb = await file(m.id, 'glb');
  fs.writeFileSync(path.join(dir, 'chair.glb'), glb);
  let g;
  try { g = checkGlb(glb); } catch (err) { fail(`the chair GLB is not valid: ${err.message}`); }
  if (g.vertices !== m.vertices || g.triangles !== m.triangles) fail(`the GLB has ${g.vertices} vertices and ${g.triangles} triangles, the engine said ${m.vertices} and ${m.triangles}`);
  if (g.triangles < 12) fail(`a chair of ${g.triangles} triangles is too simple`);
  if (Math.abs(g.min[1]) > 1e-3 || g.max[1] < 0.5 || g.max[1] > 2) fail(`the chair does not stand on the floor at a chair height (y ${g.min[1]} to ${g.max[1]})`);
  let red = 0;
  for (let i = 0; i < g.colors.length; i += 3) if (g.colors[i] > 0.6 && g.colors[i + 1] < 0.35 && g.colors[i + 2] < 0.35) red++;
  if (red / g.vertices < 0.9) fail(`only ${red} of ${g.vertices} vertices are red`);
  const obj = (await file(m.id, 'obj')).toString('utf8');
  fs.writeFileSync(path.join(dir, 'chair.obj'), obj);
  let o;
  try { o = checkObj(obj); } catch (err) { fail(`the chair OBJ does not parse: ${err.message}`); }
  if (o.vertices !== m.vertices || o.triangles !== m.triangles) fail(`the OBJ has ${o.vertices} vertices and ${o.triangles} triangles`, m);
  const stl = await file(m.id, 'stl');
  if (stl.length !== 84 + 50 * m.triangles || stl.readUInt32LE(80) !== m.triangles) fail(`the STL has ${stl.length} bytes for ${m.triangles} triangles`);
  detail.chair = { vertices: g.vertices, triangles: g.triangles, glbBytes: glb.length, objBytes: obj.length, stlBytes: stl.length, height: g.max[1] };

  // 2. a picture: a blue disc on white becomes a rounded solid with depth
  t0 = Date.now();
  const b = await cmd('three.make', { prompt: 'disco', image: `data:image/png;base64,${discPng().toString('base64')}` });
  detail.pictureMs = Date.now() - t0;
  if (!b.model || b.model.method !== 'picture' || b.model.kind !== 'inflated') fail('the picture did not become a rounded solid', b);
  const pg = checkGlb(await file(b.model.id, 'glb'));
  const depth = pg.max[2] - pg.min[2];
  const height = pg.max[1] - pg.min[1];
  if (depth < height * 0.2) fail(`the solid from the picture is flat (depth ${depth.toFixed(3)} for height ${height.toFixed(3)})`);
  let blue = 0;
  for (let i = 0; i < pg.colors.length; i += 3) if (pg.colors[i + 2] > 0.6 && pg.colors[i] < 0.3) blue++;
  if (blue / pg.vertices < 0.8) fail(`only ${blue} of ${pg.vertices} vertices carry the picture's blue`);
  detail.picture = { vertices: pg.vertices, triangles: pg.triangles, depth: Math.round(depth * 1000) / 1000, height: Math.round(height * 1000) / 1000 };

  // 3. an object the app does not know: a plain sculpture that says so
  const c = await cmd('three.make', { prompt: 'a dragon', from: 'shape' });
  if (!c.model || c.model.matched !== false) fail('an unknown object did not say it did not match', c);
  checkGlb(await file(c.model.id, 'glb'));

  log(`three: chair ${g.triangles} triangles in ${detail.wordsMs} ms, picture ${pg.triangles} triangles in ${detail.pictureMs} ms`);
  return { ok: true, detail };
}
