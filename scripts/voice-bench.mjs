#!/usr/bin/env node
// The voice benchmark on this computer, without the app: the same sentences, word error rate, speed and pitch
// variation as the smoke stage "voicequality" (test/smoke/lib/voicebench.mjs), through the voice engine of a home
// folder where the voices and the whisper model are already installed.
// Usage: node scripts/voice-bench.mjs --home <hivedesk home> [--voices id,id] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p) => import(new URL(`file://${path.join(ROOT, p)}`).href);
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };

const home = arg('home');
if (!home) { console.error('usage: node scripts/voice-bench.mjs --home <hivedesk home> [--voices id,id] [--json out.json]'); process.exit(2); }
const { createVoiceEngine } = await imp('src/voice/index.js');
const { runBench, scoresTable } = await imp('test/smoke/lib/voicebench.mjs');
const engine = createVoiceEngine({ home, bus: { emit() {}, live() {} } });
try {
  const st = await engine.status();
  const want = arg('voices')?.split(',').filter(Boolean);
  const voices = st.tts.voices
    .filter((v) => (want ? want.includes(v.id) : v.ready && ['pt-BR', 'en'].includes(v.locale)))
    .map((v) => ({ id: v.id, lang: v.locale, engine: v.engine }));
  if (!voices.length) throw new Error('no installed pt-BR or English voice in that home');
  if (!st.stt.ready) throw new Error('speech to text is not installed in that home');
  const results = await runBench({
    voices,
    speak: async (text, lang, voice) => { const wav = await engine.speak({ text, lang, voice }); return { wav, voiceId: wav.voiceId }; },
    transcribe: async (wav, lang) => (await engine.transcribe(wav, lang)).text,
    log: (m) => console.log(m)
  });
  console.log(scoresTable(results));
  if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify({ at: new Date().toISOString(), stt: st.stt.model, cpus: st.hardware.cpus, results }, null, 1));
} finally {
  engine.close();
}
