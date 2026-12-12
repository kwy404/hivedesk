// A small 3D viewer with no library: WebGL draws the model with its colors and a soft light; drag (or the arrow keys)
// to turn it, the wheel (or + and -) to come closer. It reads the GLB files the 3D maker writes (src/three/mesh.js).

/** Reads the mesh of a simple GLB (POSITION, NORMAL, COLOR_0, indices). Null when it is not one. */
export function parseGlb(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 28) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const jlen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jlen)));
  const binStart = 28 + jlen;
  const prim = json.meshes?.[0]?.primitives?.[0];
  if (!prim) return null;
  const get = (i, Type) => {
    if (i == null) return null;
    const acc = json.accessors[i];
    const view = json.bufferViews[acc.bufferView];
    const n = acc.count * (acc.type === 'VEC3' ? 3 : 1);
    const start = b.byteOffset + binStart + (view.byteOffset || 0) + (acc.byteOffset || 0);
    return new Type(b.buffer.slice(start, start + n * Type.BYTES_PER_ELEMENT));
  };
  const positions = get(prim.attributes.POSITION, Float32Array);
  const it = json.accessors[prim.indices]?.componentType === 5123 ? Uint16Array : Uint32Array;
  return { positions, normals: get(prim.attributes.NORMAL, Float32Array), colors: get(prim.attributes.COLOR_0, Float32Array), indices: get(prim.indices, it) };
}

const VS = `attribute vec3 p; attribute vec3 n; attribute vec3 c; uniform mat4 mvp; uniform mat4 rot; varying vec3 vc; varying vec3 vn;
void main() { gl_Position = mvp * vec4(p, 1.0); vn = (rot * vec4(n, 0.0)).xyz; vc = c; }`;
const FS = `precision mediump float; varying vec3 vc; varying vec3 vn;
void main() { vec3 nn = normalize(vn); float d = max(dot(nn, normalize(vec3(0.4, 0.8, 0.6))), 0.0); float b = max(dot(nn, normalize(vec3(-0.5, -0.2, -0.6))), 0.0);
  gl_FragColor = vec4(vc * (0.38 + 0.62 * d + 0.12 * b), 1.0); }`;

const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };
const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]); };
const trans = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const rotX = (a) => { const c = Math.cos(a); const s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
const rotY = (a) => { const c = Math.cos(a); const s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {{ ok: boolean, show(mesh): void, reset(): void, destroy(): void }}
 */
export function createViewer(canvas) {
  const gl = canvas.getContext?.('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return { ok: false, show() {}, reset() {}, destroy() {} };
  const big = !!gl.getExtension('OES_element_index_uint');
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const loc = { p: gl.getAttribLocation(prog, 'p'), n: gl.getAttribLocation(prog, 'n'), c: gl.getAttribLocation(prog, 'c'), mvp: gl.getUniformLocation(prog, 'mvp'), rot: gl.getUniformLocation(prog, 'rot') };
  const V = { yaw: 0.6, pitch: 0.35, dist: 3, center: [0, 0, 0], radius: 1, count: 0, type: gl.UNSIGNED_SHORT, buffers: [] };
  let frame = 0;

  function draw() {
    frame = 0;
    const w = canvas.clientWidth || 300; const hgt = canvas.clientHeight || 300;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!V.count) return;
    gl.enable(gl.DEPTH_TEST);
    const rot = mul(rotX(V.pitch), rotY(V.yaw));
    const model = mul(rot, trans(-V.center[0], -V.center[1], -V.center[2]));
    const mvp = mul(persp(0.8, canvas.width / canvas.height, V.radius * 0.05, V.radius * 40), mul(trans(0, 0, -V.dist), model));
    gl.uniformMatrix4fv(loc.mvp, false, mvp);
    gl.uniformMatrix4fv(loc.rot, false, rot);
    gl.drawElements(gl.TRIANGLES, V.count, V.type, 0);
  }
  const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

  function attrib(data, at) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0);
    V.buffers.push(b);
  }

  function show(mesh) {
    for (const b of V.buffers) gl.deleteBuffer(b);
    V.buffers = [];
    const P = mesh.positions;
    const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[i + k]); max[k] = Math.max(max[k], P[i + k]); }
    V.center = min.map((v, k) => (v + max[k]) / 2);
    V.radius = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    V.dist = V.radius * 2.8;
    attrib(P, loc.p);
    attrib(mesh.normals || new Float32Array(P.length), loc.n);
    attrib(mesh.colors || new Float32Array(P.length).fill(0.8), loc.c);
    let idx = mesh.indices;
    if (!big && !(idx instanceof Uint16Array)) idx = P.length / 3 < 65536 ? Uint16Array.from(idx) : Uint16Array.from(idx.subarray(0, 0));
    V.type = idx instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    V.buffers.push(ib);
    V.count = idx.length;
    redraw();
  }

  // turning and zooming
  let drag = null;
  const down = (e) => { drag = { x: e.clientX, y: e.clientY, yaw: V.yaw, pitch: V.pitch }; canvas.setPointerCapture?.(e.pointerId); };
  const move = (e) => { if (!drag) return; V.yaw = drag.yaw + (e.clientX - drag.x) * 0.01; V.pitch = Math.max(-1.5, Math.min(1.5, drag.pitch + (e.clientY - drag.y) * 0.01)); redraw(); };
  const up = () => { drag = null; };
  const wheel = (e) => { e.preventDefault(); V.dist = Math.max(V.radius * 1.1, Math.min(V.radius * 12, V.dist * (e.deltaY > 0 ? 1.1 : 0.9))); redraw(); };
  const key = (e) => {
    const k = { ArrowLeft: () => { V.yaw -= 0.15; }, ArrowRight: () => { V.yaw += 0.15; }, ArrowUp: () => { V.pitch = Math.max(-1.5, V.pitch - 0.15); }, ArrowDown: () => { V.pitch = Math.min(1.5, V.pitch + 0.15); },
      '+': () => { V.dist = Math.max(V.radius * 1.1, V.dist * 0.9); }, '=': () => { V.dist = Math.max(V.radius * 1.1, V.dist * 0.9); }, '-': () => { V.dist = Math.min(V.radius * 12, V.dist * 1.1); } }[e.key];
    if (k) { e.preventDefault(); k(); redraw(); }
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('keydown', key);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;
  ro?.observe(canvas);
  return {
    ok: true, show,
    reset() { V.yaw = 0.6; V.pitch = 0.35; V.dist = V.radius * 2.8; redraw(); },
    destroy() { ro?.disconnect(); canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('wheel', wheel); canvas.removeEventListener('keydown', key); for (const b of V.buffers) gl.deleteBuffer(b); },
  };
}
