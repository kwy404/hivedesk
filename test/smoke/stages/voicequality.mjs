// Smoke stage "voicequality": the voice benchmark in the PACKAGED app on each runner. After the same yes the app
// asks for, it installs the speech to text (whisper.cpp base), the standard voices (Piper) and the natural voices
// (sherpa-onnx with Supertonic 3 and Kokoro), then speaks a fixed set of pt-BR and English sentences (numbers,
// dates, money, abbreviations, English words, feelings, questions; test/smoke/lib/voicebench.mjs) with each voice
// through POST /api/voice/tts, hears every sentence back through POST /api/voice/stt, and checks:
//   1. every sentence is spoken by the voice that was asked for (the x-voice header: no silent fallback to Piper);
//   2. the pooled word error rate of each voice stays under its language's limit (MAX_WER), so a voice that
//      mumbles, skips words or reads numbers wrong fails the stage;
//   3. the first audio of each voice comes in under 60 s (a cold start on a CI runner; the measured value goes to
//      the report) and each voice makes speech (real time factor measured).
// Writes voicequality/results.json, scores.md (the table for docs/dev/voices.md) and a blind A/B kit: the same
// sentence from each voice under neutral names, with the key in a separate file.
// Skipped only where there is no speech to text build (macOS without whisper), like the "talk" stage. A runner
// without a sherpa-onnx build measures the Piper voices only and says so.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tools } from '../lib/stage.mjs';
import { ensureSpeech, transcribe } from '../lib/speech.mjs';
import { runBench, scoresTable } from '../lib/voicebench.mjs';

// The voices measured: the default Piper voice and one voice of each natural model per language.
const WANT = {
  'pt-BR': ['piper-pt_BR-faber-medium', 'supertonic-pt-BR-clara', 'kokoro-pt-BR-dora'],
  en: ['piper-en_US-lessac-medium', 'supertonic-en-fiona', 'kokoro-en-heart']
};

async function install(ctx, cmd, ids) {
  for (const id of ids) {
    const t0 = Date.now();
    const r = await cmd('voice.consent', { id, yes: true });
    if (!r.installed) {
      await ctx.client.waitFor({
        label: `download ${id}`, ms: 25 * 60 * 1000, pollMs: 5000,
        test: (type, d) => {
          if (type !== 'voice.download' || d.id !== id) return null;
          if (d.error) throw Object.assign(new Error(`download ${id} failed: ${d.error}${d.hint ? ` (${d.hint})` : ''}`), { code: d.code });
          return d.done ? true : null;
        },
        poll: async () => {
          const s = await cmd('voice.status', {});
          const all = [...(s.tts?.voices || []), ...(s.tts?.runtime ? [s.tts.runtime] : []), ...(s.tts?.engine ? [s.tts.engine] : [])];
          return all.find((p) => p.id === id)?.installed || null;
        }
      });
    }
    ctx.log(`${id} ready in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'voicequality');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx);
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };
  detail.stt = sp.stt;

  let st = await cmd('voice.status', {});
  const byId = new Map((st.tts.voices || []).map((v) => [v.id, v]));
  const voices = [];
  const notMeasured = [];
  for (const [lang, ids] of Object.entries(WANT)) {
    for (const id of ids) {
      const v = byId.get(id);
      if (!v) { notMeasured.push({ id, why: 'not in the catalog' }); continue; }
      if (!v.available) { notMeasured.push({ id, why: v.engine === 'sherpa' && !st.tts.engine ? `no sherpa-onnx build for ${detail.os}` : 'this computer cannot pass the letters to it' }); continue; }
      voices.push({ id, lang, engine: v.engine });
    }
  }
  detail.notMeasured = notMeasured;
  if (!voices.some((v) => v.engine === 'sherpa') && st.tts.engine) fail('the natural voices are in the catalog but none can speak here', { notMeasured });
  const need = [...new Set(voices.flatMap((v) => byId.get(v.id).needs || []))];
  await install(ctx, cmd, need);
  st = await cmd('voice.status', {});
  const notReady = voices.filter((v) => !st.tts.voices.find((x) => x.id === v.id)?.ready);
  if (notReady.length) fail(`voices still not ready after their downloads: ${notReady.map((v) => v.id).join(', ')}`);

  const wrongVoice = [];
  const results = await runBench({
    voices,
    log: ctx.log,
    speak: async (text, lang, voice) => {
      const r = await ctx.client.request('POST', '/api/voice/tts', { text, lang, voice }, { timeoutMs: 300000 });
      if (r.status !== 200 || r.body.toString('latin1', 0, 4) !== 'RIFF') fail(`${voice} did not speak (HTTP ${r.status})`, { text, body: r.body.toString('utf8').slice(0, 300) });
      const used = r.headers['x-voice'] || null;
      if (used !== voice) wrongVoice.push({ voice, used, text });
      return { wav: r.body, voiceId: used };
    },
    transcribe: async (wav, lang) => (await transcribe(ctx, wav, lang)).text,
    onWav: (v, i, wav) => { if (i === 0) fs.writeFileSync(path.join(dir, `${v.id}.wav`), wav); }
  });
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ at: new Date().toISOString(), os: detail.os, stt: sp.stt, results, notMeasured }, null, 1));
  const table = scoresTable(results);
  fs.writeFileSync(path.join(dir, 'scores.md'), `${table}\n`);
  // blind A/B: the first sentence of each voice under a neutral name; the key is in its own file
  const ab = path.join(dir, 'blind-ab');
  fs.mkdirSync(ab, { recursive: true });
  const key = {};
  for (const lang of Object.keys(WANT)) {
    const list = results.filter((r) => r.lang === lang).map((r) => ({ r, k: crypto.randomBytes(4).toString('hex') })).sort((a, b) => a.k.localeCompare(b.k));
    list.forEach(({ r }, i) => {
      const name = `${lang}-${String.fromCharCode(65 + i)}.wav`;
      const src = path.join(dir, `${r.voice}.wav`);
      if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(ab, name)); key[name] = r.voice; }
    });
  }
  fs.writeFileSync(path.join(dir, 'blind-ab-key.json'), JSON.stringify(key, null, 1));
  detail.scores = results.map((r) => ({ voice: r.voice, lang: r.lang, wer: r.wer, rtf: r.rtf, firstMs: r.firstMs, pitchVar: r.pitchVar }));
  ctx.log(`\n${table}`);

  if (wrongVoice.length) fail(`${wrongVoice.length} sentences were spoken by another voice than the one asked for`, wrongVoice.slice(0, 5));
  const over = results.filter((r) => r.wer > r.maxWer);
  if (over.length) fail(`word error rate over the limit: ${over.map((r) => `${r.voice} ${(r.wer * 100).toFixed(1)} % (limit ${r.maxWer * 100} %)`).join(', ')}`, { scores: detail.scores, worst: over.map((r) => r.sentences.filter((s) => s.wer > 0).slice(0, 4)) });
  const slow = results.filter((r) => !(r.firstMs < 60000) || !(r.seconds > 0));
  if (slow.length) fail(`no speech in time: ${slow.map((r) => `${r.voice} first audio ${r.firstMs} ms`).join(', ')}`, detail.scores);
  return { ok: true, detail };
}
