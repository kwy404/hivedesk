// Runs the music maker off the engine's main thread (a five minute piece takes seconds of CPU), and gives back the
// mix and each part as 16 bit WAV files.
import { parentPort, workerData } from 'node:worker_threads';
import { makeMusic } from './compose.js';
import { encodeWav } from './wav.js';

export function generateWavs(text, opts) {
  const t0 = Date.now();
  const m = makeMusic(text, opts);
  const stems = {};
  for (const [part, ch] of Object.entries(m.stems)) stems[part] = encodeWav(ch, m.rate);
  return { spec: m.spec, sections: m.piece.sections, rate: m.rate, mix: encodeWav(m.mix, m.rate), stems, ms: Date.now() - t0 };
}

if (parentPort && workerData?.music) {
  try {
    const r = generateWavs(workerData.text, workerData.opts);
    parentPort.postMessage({ ok: true, r }, [r.mix.buffer, ...Object.values(r.stems).map((b) => b.buffer)]);
  } catch (err) {
    parentPort.postMessage({ ok: false, message: String(err?.message || err) });
  }
}
