// The voice that speaks in the person's own voice: Pocket TTS (Kyutai, weights CC BY 4.0, English speech) run by
// the sherpa-onnx text to speech program (Apache 2.0) on the CPU. It makes speech in the voice of a short reference
// recording, so a few seconds of the person reading the consent phrase are enough. Both packages download on demand
// after the person's yes, pinned to exact sizes and SHA-256 (the GitHub release digests), like every model of the app.
// Measured on one CPU core: about 9 s for 4.4 s of speech and 430 MB of memory (notes-wow.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { downloadModel } from '../brain/models.js';
import { untar } from '../voice/store.js';

const GH = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
export const CLONE_LANGS = ['en'];

export const RUNTIMES = [
  { id: 'sherpa-linux-x64', platform: 'linux', arch: 'x64', file: 'sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2', bytes: 45551496, sha256: '941e4d2617bd6cc7a57c0b5db13d1066cecaf1972c500e885bbfd754d441f4d0' },
  { id: 'sherpa-linux-arm64', platform: 'linux', arch: 'arm64', file: 'sherpa-onnx-v2.0.4-linux-aarch64-shared-cpu.tar.bz2', bytes: 43867763, sha256: 'e17a7c8a8871863f7d6ea5521d33b1ac9700dbf5ee131772834fbe17a1eced4e' },
  { id: 'sherpa-win-x64', platform: 'win32', arch: 'x64', file: 'sherpa-onnx-v2.0.4-win-x64-shared-MD-Release.tar.bz2', bytes: 28718737, sha256: '5a1ad01f99cc4ccb4dfd2078d55bd96a3b22b369e9c55d293202f5851919a84a' },
  { id: 'sherpa-mac', platform: 'darwin', arch: '*', file: 'sherpa-onnx-v2.0.4-osx-universal2-shared.tar.bz2', bytes: 68564774, sha256: 'b1bc569a86bedb086561a3545eade4516387938b76c5ad28bbff092e61812e2a' }
].map((r) => ({ ...r, kind: 'runtime', name: 'sherpa-onnx text to speech', license: 'Apache 2.0', source: 'github.com/k2-fsa/sherpa-onnx', url: `${GH}/v2.0.4/${r.file}` }));

export const MODEL = {
  id: 'pocket-tts-int8', kind: 'model', name: 'Pocket TTS (English)', file: 'sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2', bytes: 98337865,
  sha256: 'f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293', license: 'CC BY 4.0 (Kyutai)', source: 'github.com/k2-fsa/sherpa-onnx (tts-models)',
  url: `${GH}/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2`, folder: 'sherpa-onnx-pocket-tts-int8-2026-01-26'
};
const MODEL_FILES = { 'lm-flow': 'lm_flow.int8.onnx', 'lm-main': 'lm_main.int8.onnx', encoder: 'encoder.onnx', decoder: 'decoder.int8.onnx', 'text-conditioner': 'text_conditioner.onnx', 'vocab-json': 'vocab.json', 'token-scores-json': 'token_scores.json' };

export const runtimeFor = (platform = process.platform, arch = process.arch) => RUNTIMES.find((r) => r.platform === platform && (r.arch === arch || r.arch === '*')) || null;

function find(dir, name, depth = 4) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of list) if (e.isFile() && e.name === name) return path.join(dir, e.name);
  if (depth <= 0) return null;
  for (const e of list) if (e.isDirectory()) { const hit = find(path.join(dir, e.name), name, depth - 1); if (hit) return hit; }
  return null;
}

/** Text cut at sentence ends into pieces the program reads well (it reads up to a few hundred characters). */
export function pieces(text, max = 280) {
  const out = [];
  let cur = '';
  for (const s of String(text).split(/(?<=[.!?;:])\s+/)) {
    if (cur && cur.length + s.length > max) { out.push(cur); cur = ''; }
    cur += (cur ? ' ' : '') + s.slice(0, max * 2);
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * @param {{ home: string, platform?: string, arch?: string, spawnImpl?: typeof spawn, fetchImpl?: typeof fetch, live?: Function, download?: Function, unpack?: Function }} o
 */
export function createClone(o) {
  const dir = path.join(o.home, 'wow', 'clone');
  const rt = runtimeFor(o.platform, o.arch);
  const live = o.live || (() => {});
  let installing = null;
  const exe = () => (rt ? find(path.join(dir, 'runtime'), (o.platform || process.platform) === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts', 4) : null);
  const modelDir = () => path.join(dir, 'model', MODEL.folder);
  const modelReady = () => Object.values(MODEL_FILES).every((f) => fs.existsSync(path.join(modelDir(), f)));

  function status() {
    const bin = exe();
    return {
      ready: !!bin && modelReady(), runtime: rt ? { id: rt.id, installed: !!bin, bytes: rt.bytes, license: rt.license, source: rt.source } : null,
      model: { id: MODEL.id, installed: modelReady(), bytes: MODEL.bytes, license: MODEL.license, source: MODEL.source },
      download: (bin ? 0 : rt?.bytes || 0) + (modelReady() ? 0 : MODEL.bytes), languages: CLONE_LANGS, installing: installing ? installing.progress : null, supported: !!rt
    };
  }

  async function install({ yes } = {}) {
    if (yes !== true) throw Object.assign(new Error('the voice download needs the yes of the person'), { code: 'bad_request' });
    if (!rt) throw Object.assign(new Error('there is no build of the voice program for this computer'), { code: 'unsupported' });
    if (installing) return installing.promise;
    const job = { progress: { received: 0, total: status().download } };
    job.promise = (async () => {
      let base = 0;
      for (const [pkg, sub, ok] of [[rt, 'runtime', () => !!exe()], [MODEL, 'model', modelReady]]) {
        if (ok()) continue;
        const target = path.join(dir, sub);
        fs.mkdirSync(target, { recursive: true });
        const file = await (o.download || downloadModel)({ name: pkg.name, bytes: pkg.bytes, files: [{ file: pkg.file, bytes: pkg.bytes, sha256: pkg.sha256, url: pkg.url }] },
          { home: o.home, dir: target, fetchImpl: o.fetchImpl, onProgress: (p) => { job.progress = { received: base + (p.received || 0), total: job.progress.total }; live('wow.voice.download', job.progress); } });
        await (o.unpack || untar)(typeof file === 'string' ? file : path.join(target, pkg.file), target);
        fs.rmSync(path.join(target, pkg.file), { force: true });
        base += pkg.bytes;
        if (!ok()) throw Object.assign(new Error(`${pkg.name} is missing after unpacking (an antivirus may have moved it)`), { code: 'install_failed' });
      }
      const bin = exe();
      if (bin && (o.platform || process.platform) !== 'win32') { try { fs.chmodSync(bin, 0o755); } catch { /* read only */ } }
      live('wow.voice.download', { ...job.progress, done: true });
    })();
    installing = job;
    try { await job.promise; } catch (err) { live('wow.voice.download', { error: String(err.message || err), code: err.code || 'failed' }); throw err; } finally { installing = null; }
    return status();
  }

  /** One WAV (24 kHz mono) of `text` in the voice of `reference` (a WAV file path). */
  function speakOnce(text, reference, outFile) {
    const bin = exe();
    if (!bin || !modelReady()) return Promise.reject(Object.assign(new Error('the own voice program is not installed'), { code: 'needs_install' }));
    const libDir = path.join(path.dirname(path.dirname(bin)), 'lib');
    const args = [`--num-threads=${Math.max(1, Math.min(4, os.cpus().length))}`, ...Object.entries(MODEL_FILES).map(([k, f]) => `--pocket-${k}=${path.join(modelDir(), f)}`), `--reference-audio=${reference}`, `--output-filename=${outFile}`, text];
    const env = { ...process.env };
    const sep = path.delimiter;
    if ((o.platform || process.platform) === 'linux') env.LD_LIBRARY_PATH = `${libDir}${env.LD_LIBRARY_PATH ? sep + env.LD_LIBRARY_PATH : ''}`;
    else if ((o.platform || process.platform) === 'darwin') env.DYLD_LIBRARY_PATH = `${libDir}${env.DYLD_LIBRARY_PATH ? sep + env.DYLD_LIBRARY_PATH : ''}`;
    else env.PATH = `${path.dirname(bin)}${sep}${libDir}${sep}${env.PATH || env.Path || ''}`;
    return new Promise((resolve, reject) => {
      const child = (o.spawnImpl || spawn)(bin, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      child.stderr?.on('data', (c) => { err = (err + c).slice(-3000); });
      child.stdout?.on('data', () => {});
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 180000);
      child.on('error', (e) => { clearTimeout(timer); reject(Object.assign(new Error(`the own voice program did not start: ${e.message}`), { code: 'voice_failed' })); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && fs.existsSync(outFile)) resolve(fs.readFileSync(outFile));
        else reject(Object.assign(new Error(`the own voice program failed (${code}): ${err.trim().split('\n').slice(-2).join(' ')}`), { code: 'voice_failed' }));
      });
    });
  }

  return {
    status, install,
    /** WAV buffers, one per piece of the text, in order. */
    async speak(text, reference) {
      const out = [];
      for (const p of pieces(text)) {
        const f = path.join(os.tmpdir(), `hd-own-${crypto.randomBytes(6).toString('hex')}.wav`);
        try { out.push(await speakOnce(p, reference, f)); } finally { fs.rmSync(f, { force: true }); }
      }
      return out;
    },
    remove() { fs.rmSync(dir, { recursive: true, force: true }); return status(); }
  };
}
