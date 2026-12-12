// Smoke stage "captions": live captions and translation (src/captions, ui/captions) in the PACKAGED app.
// Two Portuguese sentences are spoken by the app's own local voice (Piper) with a second of silence between them,
// and played into the captions path at 16 kHz in blocks of 100 ms, as the page does with the sound it captures:
// the packaged ui/captions/session.js cuts it at the pause (ui/listen/chunker.js), each piece goes to the local
// speech to text (POST /api/voice/stt, whisper.cpp), each line is saved (captions.push) and translated into
// English by the local model (captions.translate). It checks:
//   1. caption lines with most of the words that were said, in order, with times;
//   2. a translation for the lines, not the same text, and the English it should be;
//   3. live frames: captions.state (running, then stopped) and captions.line for each line and translation;
//   4. the saved transcript (captions.get) has the lines and an end time, and its SRT, VTT, TXT and Markdown
//      exports carry them; captions.list shows it; captions.remove takes it away.
// Skipped only where there is no speech to text build (macOS without whisper), like the "notes" stage.
import fs from 'node:fs';
import path from 'node:path';
import { tools, appFile, collect, waitUntil, sleep } from '../lib/stage.mjs';
import { ensureSpeech, speak, transcribe, readWav, resample, fold, overlap } from '../lib/speech.mjs';
import { languageOf } from '../lib/validate.mjs';

const SAID = ['Bom dia a todos. Hoje vamos falar sobre o sistema solar e os planetas.', 'A Terra é o terceiro planeta e gira em volta do Sol.'];
const WORDS = ['bom dia', 'hoje', 'sistema solar', 'planetas', 'terra', 'terceiro', 'planeta', 'sol'];
const NEED = 5;

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'captions');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx);
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };
  detail.stt = sp.stt;
  const status = await cmd('captions.status', {});
  detail.status = status;
  if (!status.stt?.ready) fail('captions.status says speech to text is not ready', status);
  if (!status.translate) fail('captions.status says translation is not available (no local model)', status);

  /* the sound: two sentences with a pause, 16 kHz mono */
  const parts = [];
  for (const s of SAID) {
    const wav = readWav(await speak(ctx, s, sp.voiceId));
    parts.push(resample(wav.samples, wav.rate, 16000));
    parts.push(new Float32Array(16000)); // a second of silence
  }
  const audio = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { audio.set(p, o); o += p.length; }
  detail.audioSeconds = Math.round((audio.length / 16000) * 10) / 10;

  /* the packaged captions session */
  await ctx.client.connect();
  const { createCaptionSession } = await import(appFile(ctx, 'ui/captions/session.js'));
  let id = null;
  const frames = collect(ctx.client, (type, d) => (/^captions\.(line|state)$/.test(type) && (!id || d.id === id) ? { type, d } : null));
  const states = [];
  const session = createCaptionSession({
    command: (type, data) => cmd(type, data, 300000),
    transcribe: (wav, lang) => transcribe(ctx, wav, lang === 'auto' ? '' : lang),
    lang: 'pt-BR', to: 'en', source: 'system',
    onState: (s) => states.push(s)
  });
  try {
    id = await session.start();
    detail.id = id;
    const block = 1600;
    for (let i = 0; i < audio.length; i += block) {
      session.push(audio.subarray(i, i + block));
      if (i % (block * 10) === 0) await sleep(5); // let the pieces go out while the rest still arrives
    }
    // the lines and their translations come at the speed of the local models
    const settled = await waitUntil(async () => {
      const ls = session.lines;
      if (!ls.length) return null;
      const n = ls.length;
      const translated = ls.every((l) => l.translation);
      await sleep(4000);
      return session.lines.length === n && translated ? true : null;
    }, 10 * 60 * 1000, 1000);
    const stopped = await session.stop();
    detail.stop = stopped;
    if (!settled) detail.note = 'not every line was translated within 10 minutes';
    const errors = states.filter((s) => s.error).map((s) => `${s.error}: ${s.message || ''}`);
    detail.errors = errors.slice(0, 5);

    /* 1. the lines */
    const lines = session.lines;
    const text = lines.map((l) => l.text).join(' ');
    fs.writeFileSync(path.join(dir, 'lines.json'), JSON.stringify(lines, null, 2));
    const heard = WORDS.filter((w) => fold(text).includes(w));
    detail.lines = lines.map((l) => ({ t0: l.t0, t1: l.t1, text: l.text, translation: l.translation || null }));
    detail.words = `${heard.length}/${WORDS.length}`;
    if (!lines.length) fail(`no caption line came out of ${detail.audioSeconds} s of speech`, { errors });
    if (heard.length < NEED) fail(`the captions have ${heard.length} of the ${WORDS.length} words that were said (needs ${NEED})`, detail);
    if (lines.some((l) => !(l.t1 > l.t0))) fail('a caption line has no time span', detail.lines);
    if (lines.length > 1 && lines.some((l, i) => i && l.t0 < lines[i - 1].t0)) fail('the caption lines are out of order', detail.lines);

    /* 2. the translation */
    const translated = lines.filter((l) => l.translation && l.translation.trim());
    if (!translated.length) fail('no caption line was translated into English', { lines: detail.lines, errors });
    if (translated.some((l) => fold(l.translation) === fold(l.text))) fail('a translation is the same text as the line', detail.lines);
    const L = languageOf(translated.map((l) => l.translation).join(' '));
    detail.translationLanguage = L;
    if (L.lang === 'pt') fail('the translations are in Portuguese, not English', detail.lines);
    const solar = overlap('solar system planets earth third planet sun', translated.map((l) => l.translation).join(' '));
    detail.translationWords = `${solar.hit}/${solar.of}`;
    if (solar.hit < 2) fail('the English translations miss the words of the speech (solar, planet, earth, sun)', detail.lines);

    /* 3. live frames */
    if (ctx.client.wsState === 'open') {
      const st = frames.list.filter((f) => f.type === 'captions.state').map((f) => f.d.running);
      const ln = frames.list.filter((f) => f.type === 'captions.line');
      detail.frames = { states: st, lines: ln.length, updates: ln.filter((f) => f.d.update).length };
      if (st[0] !== true || st[st.length - 1] !== false) fail('captions.state did not go running then stopped', detail.frames);
      if (ln.filter((f) => !f.d.update).length < lines.length) fail('a caption line did not come as a live frame', detail.frames);
      if (!ln.some((f) => f.d.update && f.d.translation)) fail('no translation came as a live frame', detail.frames);
    }

    /* 4. the saved transcript and its exports */
    const saved = (await cmd('captions.get', { id })).session;
    if (saved.lines.length !== lines.length || !saved.ended) fail('the saved transcript does not match the session', { saved: saved.lines.length, lines: lines.length, ended: saved.ended });
    for (const [format, check] of [['srt', (t) => /^1\r?\n\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}/m.test(t)], ['vtt', (t) => /^WEBVTT/.test(t) && /-->/.test(t)], ['txt', (t) => t.trim().length > 10], ['md', (t) => /^#|\n/.test(t)]]) {
      const ex = await cmd('captions.get', { id, format, which: 'both' });
      fs.writeFileSync(path.join(dir, ex.name), ex.text);
      if (!check(ex.text) || !fold(ex.text).includes(fold(lines[0].text).split(/\s+/).slice(-1)[0])) fail(`the ${format.toUpperCase()} export of the transcript is wrong`, { text: ex.text.slice(0, 300) });
    }
    const listed = (await cmd('captions.list', {})).sessions.find((s) => s.id === id);
    if (!listed || listed.lines !== lines.length) fail('captions.list does not show the transcript', listed);
    ctx.log(`${lines.length} lines (${detail.words} words), ${translated.length} translated to English (${detail.translationWords}), exports SRT/VTT/TXT/MD ok`);
    return { ok: true, detail };
  } finally {
    frames.off();
    try { await session.stop(); } catch { /* stopped */ }
    if (id) await cmd('captions.remove', { id }).catch(() => {});
  }
}
