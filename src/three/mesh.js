// Triangle meshes for the 3D maker: a builder of simple solids (boxes, cylinders, spheres, cones, tori and shapes
// turned on a lathe) with a color per part, and the file formats people open elsewhere: GLB (binary glTF 2.0 with
// vertex colors), OBJ (with vertex colors after each position, read by Blender and MeshLab) and binary STL (for 3D
// printing). Pure functions, no node: imports: the viewer in the window reads the same data.

/** A mesh under construction: flat arrays, three numbers per vertex. */
export function createMesh() {
  return { positions: [], normals: [], colors: [], indices: [], parts: 0 };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** Rotation of a point by angles (radians) around x, then y, then z. */
export function rotate(p, [rx = 0, ry = 0, rz = 0] = []) {
  let [x, y, z] = p;
  if (rx) { const c = Math.cos(rx); const s = Math.sin(rx); [y, z] = [y * c - z * s, y * s + z * c]; }
  if (ry) { const c = Math.cos(ry); const s = Math.sin(ry); [x, z] = [x * c + z * s, -x * s + z * c]; }
  if (rz) { const c = Math.cos(rz); const s = Math.sin(rz); [x, y] = [x * c - y * s, x * s + y * c]; }
  return [x, y, z];
}

/**
 * Adds a part given as its own vertices (local), normals and triangles, placed at `at` and turned by `rot`.
 * @param {ReturnType<typeof createMesh>} m
 */
export function addPart(m, { verts, normals, tris }, { at = [0, 0, 0], rot = null, color = [0.8, 0.8, 0.8] } = {}) {
  const base = m.positions.length / 3;
  for (let i = 0; i < verts.length; i++) {
    const p = rot ? rotate(verts[i], rot) : verts[i];
    const n = rot ? rotate(normals[i], rot) : normals[i];
    m.positions.push(p[0] + at[0], p[1] + at[1], p[2] + at[2]);
    m.normals.push(n[0], n[1], n[2]);
    m.colors.push(color[0], color[1], color[2]);
  }
  for (const t of tris) m.indices.push(base + t[0], base + t[1], base + t[2]);
  m.parts++;
  return m;
}

/** A box of size [w, h, d] centered on its local origin; each face has its own vertices (sharp edges). */
export function box([w, h, d]) {
  const x = w / 2; const y = h / 2; const z = d / 2;
  const faces = [
    [[1, 0, 0], [[x, -y, -z], [x, y, -z], [x, y, z], [x, -y, z]]],
    [[-1, 0, 0], [[-x, -y, z], [-x, y, z], [-x, y, -z], [-x, -y, -z]]],
    [[0, 1, 0], [[-x, y, -z], [-x, y, z], [x, y, z], [x, y, -z]]],
    [[0, -1, 0], [[-x, -y, z], [-x, -y, -z], [x, -y, -z], [x, -y, z]]],
    [[0, 0, 1], [[x, -y, z], [x, y, z], [-x, y, z], [-x, -y, z]]],
    [[0, 0, -1], [[-x, -y, -z], [-x, y, -z], [x, y, -z], [x, -y, -z]]],
  ];
  const verts = []; const normals = []; const tris = [];
  for (const [n, q] of faces) {
    const b = verts.length;
    for (const p of q) { verts.push(p); normals.push(n); }
    tris.push([b, b + 1, b + 2], [b, b + 2, b + 3]);
  }
  return { verts, normals, tris };
}

/**
 * A solid turned around the y axis from a profile of [radius, y] points (bottom to top). Caps close a profile that
 * does not start or end on the axis. Smooth normals around, from the profile slope.
 */
export function lathe(profile, segments = 24, { capBottom = true, capTop = true } = {}) {
  const verts = []; const normals = []; const tris = [];
  const rows = profile.length;
  for (let i = 0; i < rows; i++) {
    const [r, y] = profile[i];
    const prev = profile[Math.max(0, i - 1)];
    const next = profile[Math.min(rows - 1, i + 1)];
    const dr = next[0] - prev[0]; const dy = next[1] - prev[1];
    const nr = dy; const ny = -dr; // outward normal of the profile in (r, y)
    const l = Math.hypot(nr, ny) || 1;
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const c = Math.cos(a); const sn = Math.sin(a);
      verts.push([r * c, y, r * sn]);
      normals.push([(nr / l) * c, ny / l, (nr / l) * sn]);
    }
  }
  const W = segments + 1;
  for (let i = 0; i < rows - 1; i++) {
    for (let s = 0; s < segments; s++) {
      const a = i * W + s; const b = a + 1; const c = a + W; const d = c + 1;
      tris.push([a, c, b], [b, c, d]);
    }
  }
  const cap = (row, down) => {
    const [r, y] = profile[row];
    if (r <= 1e-6) return;
    const center = verts.length;
    verts.push([0, y, 0]); normals.push([0, down ? -1 : 1, 0]);
    const ring = verts.length;
    for (let s = 0; s <= segments; s++) { const a = (s / segments) * Math.PI * 2; verts.push([r * Math.cos(a), y, r * Math.sin(a)]); normals.push([0, down ? -1 : 1, 0]); }
    for (let s = 0; s < segments; s++) tris.push(down ? [center, ring + s, ring + s + 1] : [center, ring + s + 1, ring + s]);
  };
  if (capBottom) cap(0, true);
  if (capTop) cap(rows - 1, false);
  return { verts, normals, tris };
}

export const cylinder = (r, h, seg = 24) => lathe([[r, -h / 2], [r, -h / 2], [r, h / 2], [r, h / 2]].filter((_, i) => i === 0 || i === 2 || i === 3), seg);
export const cone = (r, h, seg = 24) => lathe([[r, -h / 2], [0.0001, h / 2]], seg, { capTop: false });
export function sphere(r, seg = 20, { squash = 1 } = {}) {
  const prof = [];
  const rings = Math.max(6, Math.round(seg / 2));
  for (let i = 0; i <= rings; i++) { const a = -Math.PI / 2 + (i / rings) * Math.PI; prof.push([Math.max(1e-4, Math.cos(a) * r), Math.sin(a) * r * squash]); }
  return lathe(prof, seg, { capBottom: false, capTop: false });
}
export function torus(R, r, seg = 28, side = 12) {
  const verts = []; const normals = []; const tris = [];
  for (let i = 0; i <= seg; i++) {
    const u = (i / seg) * Math.PI * 2;
    for (let j = 0; j <= side; j++) {
      const v = (j / side) * Math.PI * 2;
      const cx = Math.cos(u); const sx = Math.sin(u);
      verts.push([(R + r * Math.cos(v)) * cx, r * Math.sin(v), (R + r * Math.cos(v)) * sx]);
      normals.push([Math.cos(v) * cx, Math.sin(v), Math.cos(v) * sx]);
    }
  }
  const W = side + 1;
  for (let i = 0; i < seg; i++) for (let j = 0; j < side; j++) { const a = i * W + j; tris.push([a, a + 1, a + W], [a + 1, a + W + 1, a + W]); }
  return { verts, normals, tris };
}

/** Recomputes flat-ish smooth normals from the triangles (used for height fields). */
export function computeNormals(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    const pa = [positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]];
    const pb = [positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]];
    const pc = [positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]];
    const f = cross(sub(pb, pa), sub(pc, pa));
    for (const k of [a, b, c]) { n[k * 3] += f[0]; n[k * 3 + 1] += f[1]; n[k * 3 + 2] += f[2]; }
  }
  for (let i = 0; i < n.length; i += 3) { const v = norm([n[i], n[i + 1], n[i + 2]]); n[i] = v[0]; n[i + 1] = v[1]; n[i + 2] = v[2]; }
  return n;
}

/** Bounds, and the mesh moved so it stands on y = 0, centered on x and z, scaled to `height` (1 = one meter). */
export function bounds(positions) {
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], positions[i + k]); max[k] = Math.max(max[k], positions[i + k]); }
  return { min, max };
}
export function standOnFloor(m, height = 0) {
  const { min, max } = bounds(m.positions);
  const cx = (min[0] + max[0]) / 2; const cz = (min[2] + max[2]) / 2;
  const s = height > 0 ? height / Math.max(1e-6, max[1] - min[1]) : 1;
  for (let i = 0; i < m.positions.length; i += 3) {
    m.positions[i] = (m.positions[i] - cx) * s;
    m.positions[i + 1] = (m.positions[i + 1] - min[1]) * s;
    m.positions[i + 2] = (m.positions[i + 2] - cz) * s;
  }
  return m;
}

/** The final, compact form: typed arrays and counts. */
export function finish(m) {
  return {
    positions: Float32Array.from(m.positions), normals: Float32Array.from(m.normals), colors: Float32Array.from(m.colors),
    indices: Uint32Array.from(m.indices), vertices: m.positions.length / 3, triangles: m.indices.length / 3, parts: m.parts,
  };
}

/* ---------- files ---------- */

const pad4 = (n) => (n + 3) & ~3;

/**
 * Binary glTF 2.0: one mesh with POSITION, NORMAL, COLOR_0 and 32 bit indices, a matte material that shows the
 * vertex colors, one node, one scene.
 * @returns {Uint8Array}
 */
export function toGlb(mesh, { name = 'model' } = {}) {
  const { positions, normals, colors, indices } = mesh;
  const { min, max } = bounds(positions);
  const views = [positions, normals, colors, indices].map((a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  const offsets = [];
  let len = 0;
  for (const v of views) { offsets.push(len); len = pad4(len + v.length); }
  const bin = new Uint8Array(len);
  views.forEach((v, i) => bin.set(v, offsets[i]));
  const nv = positions.length / 3;
  const json = {
    asset: { version: '2.0', generator: 'HiveDesk 3D' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0, mode: 4 }] }],
    materials: [{ name: 'matte', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.85 }, doubleSided: true }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: views[0].length, target: 34962 },
      { buffer: 0, byteOffset: offsets[1], byteLength: views[1].length, target: 34962 },
      { buffer: 0, byteOffset: offsets[2], byteLength: views[2].length, target: 34962 },
      { buffer: 0, byteOffset: offsets[3], byteLength: views[3].length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: nv, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: nv, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: nv, type: 'VEC3' },
      { bufferView: 3, componentType: 5125, count: indices.length, type: 'SCALAR' },
    ],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jlen = pad4(jsonBytes.length);
  const total = 12 + 8 + jlen + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jlen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 20 + jsonBytes.length; i < 20 + jlen; i++) out[i] = 0x20;
  dv.setUint32(20 + jlen, bin.length, true); dv.setUint32(24 + jlen, 0x004e4942, true);
  out.set(bin, 28 + jlen);
  return out;
}

/** Reads a GLB made by toGlb (or any simple one): header facts, the JSON and the binary chunk. Null when not GLB. */
export function readGlb(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 20) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const version = dv.getUint32(4, true);
  const length = dv.getUint32(8, true);
  const jlen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a || 20 + jlen > b.length) return null;
  const json = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jlen)));
  let bin = null;
  if (28 + jlen <= b.length && dv.getUint32(24 + jlen, true) === 0x004e4942) bin = b.subarray(28 + jlen, 28 + jlen + dv.getUint32(20 + jlen, true));
  return { version, length, json, bin };
}

/** The mesh back from a GLB of toGlb (for the viewer and tests). */
export function meshFromGlb(bytes) {
  const g = readGlb(bytes);
  if (!g || !g.bin) return null;
  const prim = g.json.meshes?.[0]?.primitives?.[0];
  if (!prim) return null;
  const get = (i, Type) => {
    const acc = g.json.accessors[i];
    const view = g.json.bufferViews[acc.bufferView];
    const n = acc.count * (acc.type === 'VEC3' ? 3 : 1);
    const start = g.bin.byteOffset + (view.byteOffset || 0) + (acc.byteOffset || 0);
    return new Type(g.bin.buffer.slice(start, start + n * Type.BYTES_PER_ELEMENT));
  };
  const positions = get(prim.attributes.POSITION, Float32Array);
  const indices = get(prim.indices, g.json.accessors[prim.indices].componentType === 5123 ? Uint16Array : Uint32Array);
  return {
    positions, indices,
    normals: prim.attributes.NORMAL != null ? get(prim.attributes.NORMAL, Float32Array) : computeNormals(positions, indices),
    colors: prim.attributes.COLOR_0 != null ? get(prim.attributes.COLOR_0, Float32Array) : new Float32Array(positions.length).fill(0.8),
    vertices: positions.length / 3, triangles: indices.length / 3,
  };
}

const f4 = (x) => (Math.round(x * 10000) / 10000).toString();

/** Wavefront OBJ with vertex colors ("v x y z r g b") and normals. */
export function toObj(mesh, { name = 'model' } = {}) {
  const { positions, normals, colors, indices } = mesh;
  const lines = ['# HiveDesk 3D', `o ${String(name).replace(/\s+/g, '_')}`];
  for (let i = 0; i < positions.length; i += 3) lines.push(`v ${f4(positions[i])} ${f4(positions[i + 1])} ${f4(positions[i + 2])} ${f4(colors[i])} ${f4(colors[i + 1])} ${f4(colors[i + 2])}`);
  for (let i = 0; i < normals.length; i += 3) lines.push(`vn ${f4(normals[i])} ${f4(normals[i + 1])} ${f4(normals[i + 2])}`);
  for (let i = 0; i < indices.length; i += 3) { const a = indices[i] + 1; const b = indices[i + 1] + 1; const c = indices[i + 2] + 1; lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`); }
  return `${lines.join('\n')}\n`;
}

/** A small OBJ reader (v, vn, f with any of the index forms, polygons fanned to triangles). Throws on a bad line. */
export function parseObj(text) {
  const v = []; const f = [];
  let line = 0;
  for (const raw of String(text).split('\n')) {
    line++;
    const s = raw.trim();
    if (!s || s.startsWith('#')) continue;
    const [k, ...rest] = s.split(/\s+/);
    if (k === 'v') {
      const nums = rest.map(Number);
      if (nums.length < 3 || nums.slice(0, 3).some((x) => !Number.isFinite(x))) throw new Error(`bad vertex on line ${line}`);
      v.push(nums.slice(0, 3));
    } else if (k === 'f') {
      const idx = rest.map((x) => { const i = parseInt(x.split('/')[0], 10); return i < 0 ? v.length + i : i - 1; });
      if (idx.length < 3 || idx.some((i) => !(i >= 0 && i < v.length))) throw new Error(`bad face on line ${line}`);
      for (let i = 1; i < idx.length - 1; i++) f.push([idx[0], idx[i], idx[i + 1]]);
    }
  }
  return { vertices: v.length, triangles: f.length, v, f };
}

/** Binary STL (positions only, for 3D printing). */
export function toStl(mesh) {
  const { positions, indices } = mesh;
  const nt = indices.length / 3;
  const out = new Uint8Array(84 + nt * 50);
  const dv = new DataView(out.buffer);
  const head = new TextEncoder().encode('HiveDesk 3D binary STL');
  out.set(head, 0);
  dv.setUint32(80, nt, true);
  let o = 84;
  for (let t = 0; t < nt; t++) {
    const p = [0, 1, 2].map((k) => { const i = indices[t * 3 + k] * 3; return [positions[i], positions[i + 1], positions[i + 2]]; });
    const n = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
    for (const x of n) { dv.setFloat32(o, x, true); o += 4; }
    for (const q of p) for (const x of q) { dv.setFloat32(o, x, true); o += 4; }
    o += 2;
  }
  return out;
}
