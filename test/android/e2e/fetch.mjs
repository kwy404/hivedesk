// Downloads what the emulator test pushes to the phone, from the same pins the app uses (models.js and
// ondevice.js), checks each SHA-256, and lays the files out like the app's own folders:
//   <stage>/models/<chat model>.gguf
//   <stage>/voice/silero_vad.onnx, <stage>/voice/<whisper>/..., <stage>/voice/<piper voice>/... (each with .ok)
//   <stage>/image/<picture model>.gguf
//   <stage>/e2e/speech.wav and speech.txt (a recording from the Whisper archive and what it says)
// usage: node test/android/e2e/fetch.mjs <cache dir> <stage dir>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MODELS, modelUrl } from '../../../android/web/models.js';
import { VAD, STT, voiceFor, imageModel } from '../../../android/web/ondevice.js';

const [cache, stage] = process.argv.slice(2).map((p) => path.resolve(p));
if (!cache || !stage) { console.error('usage: fetch.mjs <cache> <stage>'); process.exit(2); }
fs.mkdirSync(cache, { recursive: true });

async function sha256(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

/** The file in the cache, downloaded when missing or wrong. */
async function get({ url, file, size, sha256: want }) {
  const out = path.join(cache, file);
  if (fs.existsSync(out) && fs.statSync(out).size === size && (await sha256(out)) === want) return out;
  console.log(`download ${url}`);
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(`${out}.part`));
      break;
    } catch (err) {
      if (attempt >= 3) throw err;
      console.log(`retry ${attempt}: ${err.message}`);
    }
  }
  const got = await sha256(`${out}.part`);
  if (got !== want) throw new Error(`${file}: sha256 ${got}, expected ${want}`);
  fs.renameSync(`${out}.part`, out);
  return out;
}

/** Unpacks a .tar.bz2 into <dir>/<name>, without its top folder, and marks it finished like the app does. */
function unpack(archive, dir, name, drop = []) {
  const tmp = fs.mkdtempSync(path.join(cache, 'x-'));
  execFileSync('tar', ['-xjf', archive, '-C', tmp]);
  const tops = fs.readdirSync(tmp);
  const from = tops.length === 1 && fs.statSync(path.join(tmp, tops[0])).isDirectory() ? path.join(tmp, tops[0]) : tmp;
  const to = path.join(dir, name);
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.renameSync(from, to);
  for (const d of drop) fs.rmSync(path.join(to, d), { recursive: true, force: true });
  fs.writeFileSync(path.join(to, '.ok'), '');
  fs.rmSync(tmp, { recursive: true, force: true });
  return to;
}

const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

fs.rmSync(stage, { recursive: true, force: true });
const chat = MODELS[0];
copy(await get({ url: modelUrl(chat), file: chat.file, size: chat.size, sha256: chat.sha256 }), path.join(stage, 'models', chat.file));

copy(await get(VAD), path.join(stage, 'voice', VAD.file));
const stt = STT[0];
const sttDir = unpack(await get(stt), path.join(stage, 'voice'), stt.file.replace(/\.tar\.bz2$/, ''), ['tiny-encoder.onnx', 'tiny-decoder.onnx']);
// The test recording: the first one of the archive and its words
const wavs = path.join(sttDir, 'test_wavs');
fs.mkdirSync(path.join(stage, 'e2e'), { recursive: true });
fs.copyFileSync(path.join(wavs, '0.wav'), path.join(stage, 'e2e', 'speech.wav'));
const trans = fs.readFileSync(path.join(wavs, 'trans.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
const line = trans.find((l) => /^0(\.wav)?\s/.test(l)) || trans[0] || '';
fs.writeFileSync(path.join(stage, 'e2e', 'speech.txt'), line.replace(/^0(\.wav)?\s+/, ''));
fs.rmSync(wavs, { recursive: true, force: true });

const tts = voiceFor('en');
unpack(await get(tts), path.join(stage, 'voice'), tts.file.replace(/\.tar\.bz2$/, ''));

const pic = imageModel('sdxs-512');
for (const f of pic.files) copy(await get(f), path.join(stage, 'image', f.file));

console.log(execFileSync('du', ['-sh', ...fs.readdirSync(stage).map((d) => path.join(stage, d))], { encoding: 'utf8' }));
console.log('speech says:', fs.readFileSync(path.join(stage, 'e2e', 'speech.txt'), 'utf8'));
