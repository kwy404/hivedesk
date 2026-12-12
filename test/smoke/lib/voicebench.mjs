// The voice benchmark (smoke stage "voicequality" and the local runner scripts/voice-bench.mjs): a fixed set of
// sentences in pt-BR and English is spoken by each voice, heard back by the local whisper, and scored.
//   intelligibility  word error rate (src/voice/wer.js: both sides normalized for speech, so digits and words match)
//   speed            real time factor (seconds to make / seconds of speech; below 1 is faster than real time) and
//                    time to first audio (the first sentence, a cold start, which is what a reply waits for)
//   expressiveness   pitch variation in semitones (standard deviation of the voice's pitch around its median): a flat,
//                    robotic reading scores low. It is NOT a naturalness score (no open MOS predictor runs here, see
//                    docs/dev/voices.md); it only catches a monotone voice.
// Synthesis runs first for every voice, then all transcription, so whisper and a voice never share the CPU.
import { readWav, resample, encodeWav } from './speech.mjs';
import { wordErrorRate, pooledWer } from '../../../src/voice/wer.js';

/** The fixed test set: numbers, dates, money, abbreviations, English words, feelings, questions and lists. */
export const SENTENCES = {
  'pt-BR': [
    'Oi! Tudo bem com você? Hoje o dia está lindo.',
    'A consulta com a Dra. Ana ficou para 25/12/2025, às 14h30.',
    'O celular custa R$ 1.899,90 e está com 15% de desconto.',
    'Manda o link do YouTube pelo WhatsApp, por favor.',
    'Sinto muito pela sua perda; estou aqui se você precisar conversar.',
    'Parabéns! Você passou no ENEM com 780 pontos!',
    'O Brasil tem mais de 203 milhões de habitantes, segundo o IBGE.',
    'Primeiro, abra o aplicativo; depois, toque em Configurações e escolha a voz.',
    'A temperatura vai cair para 12 °C na quarta-feira.',
    'Você prefere café ou chá enquanto estuda para a prova de amanhã?'
  ],
  en: [
    'Hi! How are you doing today?',
    'Your appointment with Dr. Smith is on 12/25/2025 at 3:30 pm.',
    'The laptop costs $1,299.99 and is 20% off this week.',
    "I'm so sorry for your loss; I'm here if you want to talk.",
    'Congratulations, you finished the marathon in 4 hours and 12 minutes!',
    'The city has about 8.3 million people, according to the 2020 census.',
    'First, open the app; then tap Settings and choose a voice.',
    "Would you like coffee or tea while you study for tomorrow's exam?"
  ]
};

/** The highest pooled word error rate a voice may have before the stage fails (whisper base hears clean speech). */
export const MAX_WER = { 'pt-BR': 0.15, en: 0.1 };

/** The pitch track of 16 kHz samples (Hz per voiced 40 ms frame), by autocorrelation. */
export function pitchTrack(samples, rate = 16000) {
  const n = Math.floor(rate * 0.04);
  const minLag = Math.floor(rate / 400);
  const maxLag = Math.floor(rate / 60);
  const out = [];
  for (let s = 0; s + n + maxLag < samples.length; s += n) {
    let e = 0;
    for (let i = 0; i < n; i++) e += samples[s + i] * samples[s + i];
    if (Math.sqrt(e / n) < 0.02) continue;
    let best = 0;
    let lag = 0;
    const r = [];
    for (let L = minLag; L <= maxLag; L++) {
      let c = 0;
      for (let i = 0; i < n; i++) c += samples[s + i] * samples[s + i + L];
      r.push(c / e);
      if (c / e > best) { best = c / e; lag = L; }
    }
    if (best < 0.5 || !lag) continue;
    // the period, not a multiple of it: the first local peak nearly as strong as the best
    for (let k = 1; k < r.length - 1; k++) if (r[k] >= 0.9 * best && r[k] >= r[k - 1] && r[k] >= r[k + 1]) { lag = k + minLag; break; }
    out.push(rate / lag);
  }
  return out;
}

/** Pitch variation in semitones around the median (0 when too little voiced speech). */
export function pitchVariation(f0) {
  if (f0.length < 5) return 0;
  const sorted = [...f0].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  // octave errors of the tracker are cut: keep frames within an octave of the median
  const st = f0.map((f) => 12 * Math.log2(f / med)).filter((x) => Math.abs(x) <= 12);
  const mean = st.reduce((a, b) => a + b, 0) / st.length;
  return Math.sqrt(st.reduce((a, b) => a + (b - mean) ** 2, 0) / st.length);
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

/**
 * @param {{ voices: Array<{ id: string, lang: 'pt-BR'|'en', engine?: string, label?: string }>,
 *   speak: (text: string, lang: string, voiceId: string) => Promise<{ wav: Buffer, voiceId?: string }>,
 *   transcribe: (wav16k: Buffer, lang: string) => Promise<string>, log?: Function, sentences?: object, onWav?: Function }} o
 */
export async function runBench(o) {
  const log = o.log || (() => {});
  const sets = o.sentences || SENTENCES;
  const results = [];
  for (const v of o.voices) {
    const items = [];
    for (const [i, text] of (sets[v.lang] || []).entries()) {
      const t0 = Date.now();
      const r = await o.speak(text, v.lang, v.id);
      const ms = Date.now() - t0;
      const w = readWav(r.wav);
      o.onWav?.(v, i, r.wav);
      items.push({ text, ms, seconds: w.seconds, usedVoice: r.voiceId || v.id, samples: resample(w.samples, w.rate, 16000) });
    }
    const secs = items.reduce((n, x) => n + x.seconds, 0);
    const ms = items.reduce((n, x) => n + x.ms, 0);
    results.push({ voice: v, items, rtf: secs ? ms / 1000 / secs : null, firstMs: items[0]?.ms ?? null, medianMs: median(items.map((x) => x.ms)), seconds: secs });
    log(`${v.id}: ${items.length} sentences, ${secs.toFixed(1)} s of speech in ${(ms / 1000).toFixed(1)} s`);
  }
  for (const r of results) {
    for (const it of r.items) {
      it.heard = String(await o.transcribe(encodeWav(it.samples, 16000), r.voice.lang) || '').trim();
      Object.assign(it, wordErrorRate(it.text, it.heard, r.voice.lang));
      it.pitch = pitchVariation(pitchTrack(it.samples));
      delete it.samples;
    }
    r.wer = pooledWer(r.items);
    r.pitchVar = median(r.items.map((x) => x.pitch));
    r.maxWer = MAX_WER[r.voice.lang] ?? 0.3;
    log(`${r.voice.id}: word error rate ${(r.wer * 100).toFixed(1)} %, pitch variation ${r.pitchVar.toFixed(2)} semitones`);
  }
  return results.map((r) => ({
    voice: r.voice.id, engine: r.voice.engine || null, lang: r.voice.lang, wer: r3(r.wer), maxWer: r.maxWer, rtf: r.rtf == null ? null : r2(r.rtf),
    firstMs: r.firstMs, medianMs: r.medianMs, seconds: r2(r.seconds), pitchVar: r2(r.pitchVar),
    sentences: r.items.map((x) => ({ text: x.text, heard: x.heard, wer: r2(x.wer), ms: x.ms, seconds: r2(x.seconds), usedVoice: x.usedVoice, pitch: r2(x.pitch) }))
  }));
}

/** The scores table in Markdown (docs/dev/voices.md and the report). */
export function scoresTable(results) {
  const rows = results.map((r) => `| ${r.voice} | ${r.lang} | ${(r.wer * 100).toFixed(1)} % | ${r.rtf ?? '-'} | ${r.firstMs ?? '-'} ms | ${r.medianMs ?? '-'} ms | ${r.pitchVar} |`);
  return ['| Voice | Language | Word error rate | Real time factor | First audio | Median sentence | Pitch variation (st) |', '| --- | --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}
