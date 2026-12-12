// The 3D engine commands with a stand-in server and picture engine: words make a model at once, a given picture
// becomes a model, a prompt with an unknown object goes through the picture engine when it is ready, the file route
// gives GLB, OBJ and STL, and people on the network are refused.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerThree, createThreeStore } from '../../src/three/plugin.js';
import { encodePng } from '../../src/image/png.js';
import { readGlb, parseObj } from '../../src/three/mesh.js';

let home; let cmds; let routes; let liveFrames;
const server = { command: (n, fn) => { cmds[n] = fn; }, route: (m, p, fn) => { routes[`${m} ${p}`] = fn; } };
const call = (n, d = {}) => cmds[n](d);
function disc() {
  const w = 64; const data = Buffer.alloc(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; const ins = Math.hypot(x - 32, y - 32) < 18; data[i] = ins ? 30 : 255; data[i + 1] = ins ? 90 : 255; data[i + 2] = ins ? 200 : 255; data[i + 3] = 255; }
  return encodePng({ width: w, height: w, data });
}
function get(url) {
  return new Promise((resolve) => {
    const res = { head: null, body: null, writeHead(st, h) { this.st = st; this.head = h; }, end(b) { resolve({ st: this.st, head: this.head, body: Buffer.from(b || '') }); } };
    const u = new URL(url, 'http://x');
    routes[`GET ${u.pathname}`]({}, res, u);
  });
}

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'three-')); cmds = {}; routes = {}; liveFrames = []; });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

function setup(ready = false) {
  const png = path.join(home, 'gen.png');
  fs.writeFileSync(png, disc());
  const image = { status: async () => ({ ready }), filePath: (id) => (id === 'img_1' ? png : null), generateAndWait: async () => ({ images: [{ id: 'img_1' }] }) };
  return registerThree({ server, store: createThreeStore(home), image, live: (t, d) => liveFrames.push([t, d]) });
}

describe('3D commands', () => {
  it('words make a model at once and the route gives GLB, OBJ and STL', async () => {
    setup();
    const st = await call('three.status');
    expect(st.objects).toContain('chair');
    expect(st.neural.available).toBe(false);
    const { model } = await call('three.make', { prompt: 'crie um modelo 3D de uma cadeira' });
    expect(model).toMatchObject({ method: 'shape', object: 'chair', matched: true });
    const glb = await get(`/api/three/file?id=${model.id}`);
    expect(glb.head['content-type']).toBe('model/gltf-binary');
    expect(readGlb(glb.body).json.accessors[0].count).toBe(model.vertices);
    const obj = await get(`/api/three/file?id=${model.id}&format=obj&download=1`);
    expect(parseObj(obj.body.toString()).triangles).toBe(model.triangles);
    expect(obj.head['content-disposition']).toMatch(/\.obj/);
    const stl = await get(`/api/three/file?id=${model.id}&format=stl`);
    expect(stl.body.length).toBe(84 + 50 * model.triangles);
    expect((await get('/api/three/file?id=m3_nothere00')).st).toBe(404);
    expect((await call('three.list')).models).toHaveLength(1);
    expect(await call('three.remove', { id: model.id })).toEqual({ removed: true });
  });

  it('a picture sent by the window becomes a model with its colors', async () => {
    setup();
    const { model } = await call('three.make', { image: `data:image/png;base64,${disc().toString('base64')}` });
    expect(model).toMatchObject({ method: 'picture', kind: 'inflated', source: 'upload' });
    await expect(call('three.make', { image: 'data:image/png;base64,AAAA' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('an unknown object goes through the picture engine when it is ready, else becomes a shape', async () => {
    setup(false);
    const a = await call('three.make', { prompt: 'a dragon' });
    expect(a.model).toMatchObject({ method: 'shape', matched: false });
    expect(await call('three.make', { prompt: 'a dragon', from: 'picture' })).toEqual({ needsInstall: true, what: 'image' });
    cmds = {}; routes = {};
    setup(true);
    const b = await call('three.make', { prompt: 'a dragon' });
    expect(b.pending).toBe(true);
    for (let i = 0; i < 50 && !liveFrames.some(([t]) => t === 'three.done'); i++) await new Promise((r) => setTimeout(r, 10));
    const done = liveFrames.find(([t]) => t === 'three.done')[1];
    expect(done.model).toMatchObject({ method: 'picture', source: 'generated', imageId: 'img_1' });
    expect((await call('three.job', { jobId: b.jobId })).state).toBe('done');
  });

  it('checks the words and refuses other people', async () => {
    setup();
    expect(await call('three.make', { prompt: 'sexual content with a child' })).toMatchObject({ refused: true, rule: 'minors' });
    await expect(call('three.make', { prompt: 'chair', as: 'peer' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(call('three.make', {})).rejects.toMatchObject({ code: 'bad_request' });
  });
});
