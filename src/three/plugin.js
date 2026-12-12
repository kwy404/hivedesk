// The 3D maker in the engine ("Modelos 3D"): a model from words or from one picture, kept as GLB, also given as OBJ
// and STL. Everything runs on this computer with no extra download.
//   - Words: a known object (src/three/shapes.js, thirty kinds in 10 languages) is built from simple solids.
//   - A picture (the person's own, or one the picture engine makes from the words when it is installed): the object
//     is cut from its background and puffed up into a rounded solid with the picture's colors (src/three/relief.js).
//     That is an honest approximation, not a full reconstruction: the back is a mirror of the front.
// No neural image-to-3D model ships: the open ones need a graphics card and Python, or a runtime this app does not
// carry (see the status `neural` field).
//
// Commands (local user only):
//   three.status {}                                   -> { objects, picture: { ready }, neural }
//   three.make   { prompt?, imageId?, image? (PNG data URL), from?: 'auto'|'shape'|'picture' }
//                -> { model } at once for words and for a given picture; { jobId, pending: true } while the picture
//                   engine draws one first (live three.progress, three.done { jobId, model }, three.error { jobId, code, message })
//                   or { refused, rule, message, key }
//   three.list   {}    three.get { id }    three.remove { id }
// Route: GET /api/three/file?id=<m3_...>&format=glb|obj|stl[&download=1]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkContent, refusalKey } from '../policy/content.js';
import { decodePng } from '../image/png.js';
import { shapeFromText, OBJECTS, findObject } from './shapes.js';
import { reliefFromPixels } from './relief.js';
import { toGlb, toObj, toStl, meshFromGlb } from './mesh.js';

export class ThreeError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

const ID = /^m3_[a-z0-9]{6,40}$/;
const newId = (p) => `${p}${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const safeName = (n) => (String(n || '').normalize('NFC').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^\.+/, '').trim().slice(0, 60) || 'model');

export const NEURAL = Object.freeze({
  available: false,
  reason: 'needs_gpu_or_runtime',
  checked: [
    { id: 'stabilityai/TripoSR', license: 'MIT', why: 'needs PyTorch and a graphics card for usable speed' },
    { id: 'depth-anything/Depth-Anything-V2-Small', license: 'Apache-2.0', why: 'needs an ONNX runtime the app does not carry yet' },
  ],
});

export function createThreeStore(home) {
  const dir = path.join(home, 'three');
  const file = (id, ext) => path.join(dir, `${id}.${ext}`);
  return {
    dir,
    save(mesh, meta) {
      fs.mkdirSync(dir, { recursive: true });
      const id = newId('m3_');
      const rec = { id, created: Date.now(), vertices: mesh.vertices, triangles: mesh.triangles, ...meta };
      fs.writeFileSync(file(id, 'glb'), toGlb(mesh, { name: safeName(meta.name) }));
      fs.writeFileSync(file(id, 'json'), JSON.stringify(rec));
      return rec;
    },
    get(id) {
      if (!ID.test(String(id || ''))) return null;
      try { return JSON.parse(fs.readFileSync(file(id, 'json'), 'utf8')); } catch { return null; }
    },
    glb(id) { return ID.test(String(id || '')) && fs.existsSync(file(id, 'glb')) ? fs.readFileSync(file(id, 'glb')) : null; },
    list() {
      let names = [];
      try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }
      return names.map((f) => this.get(f.slice(0, -5))).filter(Boolean).sort((a, b) => b.created - a.created);
    },
    remove(id) {
      if (!ID.test(String(id || ''))) return false;
      for (const ext of ['glb', 'json']) fs.rmSync(file(id, ext), { force: true });
      return true;
    },
  };
}

/** A data URL or base64 PNG to RGBA pixels. */
function pixelsOf(image) {
  const b64 = String(image || '').replace(/^data:[^,]*,/, '');
  const buf = Buffer.from(b64, 'base64');
  try { return decodePng(buf); } catch { throw new ThreeError('bad_request', 'send the picture as PNG'); }
}

/**
 * @param {{ server: { command: Function, route?: Function }, store: ReturnType<typeof createThreeStore>, image?: any, live?: Function }} o
 */
export function registerThree({ server, store, image = null, live = () => {} }) {
  const jobs = new Map();
  const cmd = (name, fn) => server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw new ThreeError('forbidden', '3D models are made for the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err instanceof ThreeError) throw err;
      throw new ThreeError(['bad_request', 'not_found', 'unavailable'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  });
  const pictureReady = async () => { try { return !!image && !!(await image.status())?.ready; } catch { return false; } };

  const fromPixels = (px, meta) => {
    const t0 = Date.now();
    const mesh = reliefFromPixels(px, { height: 1 });
    return store.save(mesh, { ...meta, method: 'picture', kind: mesh.kind, ms: Date.now() - t0 });
  };

  cmd('three.status', async () => ({ objects: OBJECTS.map((o) => o.id), picture: { ready: await pictureReady() }, neural: NEURAL }));

  cmd('three.make', async (d) => {
    const prompt = String(d.prompt || '').trim().slice(0, 600);
    const c = checkContent(prompt, { kind: d.image || d.imageId ? 'image' : 'text', withPhoto: !!d.image });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    const name = prompt.slice(0, 60) || 'model';
    if (d.image) return { model: fromPixels(pixelsOf(d.image), { name, prompt, source: 'upload' }) };
    if (d.imageId) {
      const f = image?.filePath?.(String(d.imageId));
      if (!f || !fs.existsSync(f)) throw new ThreeError('not_found', 'no such picture');
      return { model: fromPixels(decodePng(fs.readFileSync(f)), { name, prompt, source: 'gallery', imageId: String(d.imageId) }) };
    }
    if (!prompt) throw new ThreeError('bad_request', 'say what to make, or give a picture');
    const from = ['shape', 'picture'].includes(d.from) ? d.from : 'auto';
    const known = !!findObject(prompt);
    const usePicture = from === 'picture' || (from === 'auto' && !known && await pictureReady());
    if (!usePicture) {
      const t0 = Date.now();
      const s = shapeFromText(prompt, { seed: Number.isInteger(d.seed) ? d.seed : undefined });
      return { model: store.save(s.mesh, { name, prompt, method: 'shape', object: s.object, matched: s.matched, color: s.color, ms: Date.now() - t0 }) };
    }
    if (!(await pictureReady())) return { needsInstall: true, what: 'image' };
    // the picture engine draws the object alone on a plain background, then the picture becomes the model
    const jobId = newId('j3_');
    const job = { id: jobId, state: 'drawing' };
    jobs.set(jobId, job);
    live('three.progress', { jobId, phase: 'drawing' });
    (async () => {
      const g = await image.generateAndWait({ prompt: `${prompt}, a single object, centered, full view, plain white background, soft studio light, product photo`, negative: 'busy background, text, several objects, cropped', aspect: '1:1', count: 1 });
      if (g.refused) throw new ThreeError('refused', g.message);
      live('three.progress', { jobId, phase: 'shaping' });
      const id = g.images[0].id;
      return fromPixels(decodePng(fs.readFileSync(image.filePath(id))), { name, prompt, source: 'generated', imageId: id });
    })().then((model) => { job.state = 'done'; job.model = model; live('three.done', { jobId, model }); })
      .catch((err) => { job.state = 'error'; live('three.error', { jobId, code: err.code || 'internal', message: String(err.message || err) }); })
      .finally(() => setTimeout(() => jobs.delete(jobId), 10 * 60000).unref?.());
    return { jobId, pending: true };
  });

  cmd('three.job', (d) => {
    const j = jobs.get(String(d.jobId || ''));
    if (!j) throw new ThreeError('not_found', 'no such job');
    return { state: j.state, model: j.model || null };
  });
  cmd('three.list', () => ({ models: store.list() }));
  cmd('three.get', (d) => {
    const m = store.get(d.id);
    if (!m) throw new ThreeError('not_found', 'no such model');
    return { model: m };
  });
  cmd('three.remove', (d) => ({ removed: store.remove(d.id) }));

  server.route?.('GET', '/api/three/file', (req, res, url) => {
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    const id = url.searchParams.get('id') || '';
    const glb = store.glb(id);
    if (!glb) { res.writeHead(404, { 'content-type': 'application/json', ...head }); return res.end(JSON.stringify({ error: { code: 'not_found' } })); }
    const format = ['obj', 'stl'].includes(url.searchParams.get('format')) ? url.searchParams.get('format') : 'glb';
    const rec = store.get(id);
    const name = `${safeName(rec?.name)}.${format}`;
    let body = glb;
    if (format !== 'glb') {
      const mesh = meshFromGlb(glb);
      body = format === 'obj' ? Buffer.from(toObj(mesh, { name: safeName(rec?.name) })) : Buffer.from(toStl(mesh));
    }
    const type = { glb: 'model/gltf-binary', obj: 'model/obj', stl: 'model/stl' }[format];
    const disp = url.searchParams.get('download') === '1' ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } : {};
    res.writeHead(200, { 'content-type': type, 'content-length': body.length, ...head, ...disp });
    res.end(body);
  });

  return { store, jobs };
}

/** The plug-in entry (src/index.js). `image` is the picture engine (optional: words still work without it). */
export default function threePlugin({ bus, server, config = {}, image = null }) {
  if (!config.home) return null;
  return registerThree({ server, store: createThreeStore(config.home), image, live: (type, data) => { try { bus?.live(type, data); } catch { /* no viewers */ } } });
}
