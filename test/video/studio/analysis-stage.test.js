// The videoanalysis smoke stage, run in process against the studio engine with a REAL ffmpeg. It runs only when
// HIVEDESK_TEST_FFMPEG points to an ffmpeg program (CI runs the same stage against the packaged app).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createStudioEngine } from '../../../src/video/studio/engine.js';
import { registerStudio } from '../../../src/video/studio/plugin.js';
import stage from '../../smoke/stages/videoanalysis.mjs';
import { makePng } from '../../smoke/lib/validate.mjs';

const FF = process.env.HIVEDESK_TEST_FFMPEG;

// the same client as stage.test.js (not imported: importing a test file would run its tests too)
/** An engine client like test/smoke/lib/engine.mjs, calling the registered commands and routes directly. */
function localClient(engineOpts) {
  const listeners = new Set();
  const bus = { live: (type, data) => { for (const fn of listeners) fn(type, data, 'live'); }, emit() {} };
  const commands = new Map(), routes = new Map();
  const engine = createStudioEngine({ ...engineOpts, bus });
  registerStudio({ server: { command: (n, fn) => commands.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) }, engine });
  const client = {
    async command(type, data = {}) {
      const fn = commands.get(type);
      if (!fn) throw Object.assign(new Error(`${type}: unknown command`), { code: 'unknown' });
      return JSON.parse(JSON.stringify(await fn(structuredClone(data)) ?? {}));
    },
    getBytes(p) {
      const u = new URL(p, 'http://x');
      const fn = routes.get(`GET ${u.pathname}`);
      return new Promise((resolve, reject) => {
        const chunks = [];
        let status = 200, type = '';
        const res = new Writable({ write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); } });
        res.writeHead = (s, h) => { status = s; type = h?.['content-type'] || ''; };
        res.on('finish', () => (status >= 400 ? reject(new Error(`GET ${p}: ${status}`)) : resolve({ bytes: Buffer.concat(chunks), type })));
        fn({ headers: {} }, res, u);
      });
    },
    waitFor({ test, poll, pollMs = 1000, ms, label }) {
      return new Promise((resolve, reject) => {
        let done = false;
        const end = (f, v) => { if (done) return; done = true; listeners.delete(on); clearTimeout(t); clearInterval(pt); f(v); };
        const on = (type, d) => { try { const v = test(type, d); if (v) end(resolve, v); } catch (e) { end(reject, e); } };
        listeners.add(on);
        const t = setTimeout(() => end(reject, new Error(`${label}: timeout`)), ms);
        const pt = poll ? setInterval(async () => { try { const v = await poll(); if (v) end(resolve, v); } catch (e) { end(reject, e); } }, pollMs) : null;
      });
    }
  };
  return { client, engine, bus };
}

describe.skipIf(!FF)('videoanalysis smoke stage with a real ffmpeg', () => {
  it('passes', async () => {
    const home = fs.mkdtempSync(path.join(process.env.HIVEDESK_TEST_TMP || os.tmpdir(), 'hd-analysis-'));
    const out = fs.mkdtempSync(path.join(process.env.HIVEDESK_TEST_TMP || os.tmpdir(), 'hd-analysis-out-'));
    const { client, engine } = localClient({ home, ffmpeg: FF, fontFile: null, cpus: 1 });
    const logs = [];
    try {
      const r = await stage({ client, page: null, out, log: (m) => logs.push(m), fail: (msg, d) => Object.assign(new Error(`${msg} ${JSON.stringify(d || {}).slice(0, 1500)}`), { detail: d }) });
      console.log(logs.join('\n'));
      console.log(JSON.stringify(r.detail, null, 1).slice(0, 4000));
      expect(r.ok).toBe(true);
    } finally {
      engine.close();
      if (!process.env.HIVEDESK_TEST_KEEP) { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
    }
  }, 1800000);

  it('edits by prompt with captions, music, a look, effects, a reference style, a face and b-roll, and the result renders', async () => {
    const home = fs.mkdtempSync(path.join(process.env.HIVEDESK_TEST_TMP || os.tmpdir(), 'hd-analysis2-'));
    const png = path.join(home, 'pic.png');
    fs.writeFileSync(png, makePng(640, 360));
    const asked = [];
    const image = { status: async () => ({ ready: true }), generateAndWait: async (q) => { asked.push(q); return { images: [{ id: 'img_test01' }] }; }, filePath: () => png, get: () => ({ prompt: 'forest' }) };
    const voice = { transcribe: async () => ({ text: 'ehh hello there friends' }) };
    const vision = { status: () => ({ ready: true }), ask: async () => ({ json: { faces: [{ x: 600, y: 100, w: 200, h: 300 }], objects: ['person'] } }) };
    const { client, engine } = localClient({ home, ffmpeg: FF, fontFile: null, cpus: 1, image, voice, vision });
    const cmd = (t, d) => client.command(t, d);
    try {
      const main = await cmd('studio.media.add', { generate: { kind: 'shots', colors: ['#20c040', '#20c040', '#c83232'], shot: 3, gaps: [{ s: 4, e: 5 }] } });
      const ref = await cmd('studio.media.add', { generate: { kind: 'shots', name: 'ritmo-rapido.mp4', colors: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#ffffff', '#202020'], shot: 1 } });
      let { project } = await cmd('studio.project.new', { preset: 'youtube', name: 'Prompt edits' });
      project.clips.push({ id: 'clp_main0001', kind: 'video', track: project.tracks.find((t) => t.kind === 'video').id, media: main.id, start: 0, in: 0, out: 9 });

      const a = await cmd('studio.analyze', { project, clipId: 'clp_main0001', transcript: true });
      expect(a.analysis.faces).toHaveLength(2);
      expect(a.timeline.fillers.map((f) => f.w)).toContain('ehh');
      // the plain green border (a little off after compression)
      const key = a.analysis.keyColor;
      const [kr, kg, kb] = [1, 3, 5].map((i) => parseInt(key.slice(i, i + 2), 16));
      expect(Math.abs(kr - 0x20) + Math.abs(kg - 0xc0) + Math.abs(kb - 0x40)).toBeLessThan(20);

      let r = await cmd('studio.edit.prompt', { project: a.project, clipId: 'clp_main0001', prompt: 'legendas animadas, coloca uma musica calma, look de cinema, estabiliza, melhora a qualidade e remove o fundo' });
      expect(r.skipped).toEqual([]);
      expect(r.applied.map((x) => x.op).sort()).toEqual(['captions', 'grade', 'music', 'removeBackground', 'stabilize', 'upscale']);
      const p1 = r.project;
      expect(p1.clips.filter((c) => c.kind === 'text' && c.caption).length).toBeGreaterThan(0);
      const bed = p1.clips.find((c) => c.kind === 'audio');
      expect(bed.duck).toBe(true);
      const mc = p1.clips.find((c) => c.id === 'clp_main0001');
      expect(mc.fx).toMatchObject({ stabilize: true, upscale: true, grade: 'cinema', key: { color: key } });

      r = await cmd('studio.edit.prompt', { project: p1, clipId: 'clp_main0001', prompt: 'edita no estilo do ritmo-rapido' });
      expect(r.applied[0].op).toBe('styleOf');
      expect(r.applied[0].mediaId).toBe(ref.id);
      expect(r.applied[0].pacing.avgShot).toBeCloseTo(1, 1);
      expect(r.project.clips.filter((c) => c.media === main.id).length).toBeGreaterThan(4);

      const v = await cmd('studio.edit.prompt', { project: p1, clipId: 'clp_main0001', prompt: 'versao vertical acompanhando o rosto' });
      expect(v.applied[0]).toMatchObject({ op: 'reframe', focusX: 0.7 });
      expect(v.project.height).toBe(1920);

      const b = await cmd('studio.broll', { project: r.project, prompt: 'a green forest', seconds: 2 });
      expect(asked[0].prompt).toBe('a green forest');
      const pic = b.project.clips.find((c) => c.id === b.clipId);
      expect(pic.kind).toBe('image');
      expect(pic.track).toBe(b.project.tracks[0].id);
      expect(pic.transition.type).toBe('fade');

      // the whole result renders with every effect
      const e = await cmd('studio.export', { project: b.project, preset: 'draft', format: 'mp4' });
      const done = await client.waitFor({ label: 'draft', ms: 300000, test: (type, d) => { if (d.jobId !== e.jobId) return null; if (type === 'studio.error') throw new Error(d.message); return type === 'studio.done' ? d.result : null; } });
      const pr = await cmd('studio.export.probe', { id: done.id });
      expect(pr.duration).toBeGreaterThan(5);
      expect(pr.hasAudio).toBe(true);

      // b-roll without a picture engine asks for it
      const { client: c2, engine: e2 } = localClient({ home, ffmpeg: FF, fontFile: null, cpus: 1 });
      try { expect(await c2.command('studio.broll', { project: p1, prompt: 'x' })).toMatchObject({ needsInstall: true, what: 'image' }); } finally { e2.close(); }
    } finally {
      engine.close();
      if (!process.env.HIVEDESK_TEST_KEEP) fs.rmSync(home, { recursive: true, force: true });
    }
  }, 1800000);
});
