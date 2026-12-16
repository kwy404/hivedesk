// Smoke stage "talk": Just Talk, the spoken conversation (src/talk, ui/talk) in the PACKAGED app, by voice end to
// end. A question is spoken by the app's own Portuguese voice (Piper) into a WAV, and that WAV goes into the
// engine's speech path (POST /api/voice/stt, whisper.cpp), as the talk window sends what the microphone heard.
// The packaged talk controller (ui/talk/controller.js) then runs the turn: talk.reply streams the answer as
// sentences, and each sentence is spoken through POST /api/voice/tts. It checks:
//   1. the transcript of the spoken question has its words;
//   2. the reply is an answer (kind answer) with text, it streamed (the first sentence came before the turn ended)
//      and every sentence was spoken as a real, not silent WAV;
//   3. the spoken reply says what the reply says: the first spoken sentence, heard back by speech to text, shares
//      words with its text;
//   4. the conversation is remembered (talk.history has the turn) and forgotten on talk.forget;
//   5. barge in: a second question is cut as soon as the reply starts (controller.cancel), the engine stops it
//      (kind cancelled), and nothing more is spoken after the cut.
// Skipped only where there is no speech to text build (macOS without whisper), like the "notes" stage.
import fs from 'node:fs';
import path from 'node:path';
import { tools, appFile, sleep } from '../lib/stage.mjs';
import { ensureSpeech, speak, transcribe, readWav, rms, fold, overlap } from '../lib/speech.mjs';

const QUESTION = 'Oi! Qual é a cor do céu num dia de sol?';
const HEARD = ['cor', 'ceu', 'dia', 'sol'];

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'talk');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx);
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };
  detail.stt = sp.stt;
  await ctx.client.connect();

  /* 1. the spoken question, heard */
  const asked = await speak(ctx, QUESTION, sp.voiceId);
  fs.writeFileSync(path.join(dir, 'question.wav'), asked);
  const heard = await transcribe(ctx, asked, 'pt-BR');
  const said = String(heard.text || '').trim();
  const words = HEARD.filter((w) => fold(said).includes(w));
  detail.transcript = { text: said, words: `${words.length}/${HEARD.length}`, ms: heard.ms ?? null };
  if (words.length < 3) fail(`the transcript of the spoken question has ${words.length} of its words: "${said}"`, detail.transcript);

  /* 2. the turn through the packaged controller, every sentence spoken */
  const { createTalkController } = await import(appFile(ctx, 'ui/talk/controller.js'));
  const convId = `smoke${Date.now().toString(36)}`;
  const spoken = [];
  let speaking = Promise.resolve();
  let stopped = 0;
  const marks = [];
  const speaker = {
    busy: false,
    say(text) {
      marks.push({ t: Date.now(), kind: 'sentence', text });
      // one after another, like the window's audio queue
      speaking = speaking.then(async () => {
        const wav = await speak(ctx, text, sp.voiceId);
        spoken.push({ text, wav, t: Date.now() });
      }).catch((err) => spoken.push({ text, error: err.message }));
      return speaking;
    },
    stop() { stopped++; }
  };
  const errors = [];
  const controller = createTalkController({
    command: (type, data) => cmd(type, data, 300000),
    on: (type, fn) => ctx.client.on((t, d) => { if (t === type) fn(d); }),
    speaker, lang: () => 'pt-BR', style: () => 'amigavel', convId,
    onError: (code, err) => errors.push(`${code}: ${err?.message || ''}`)
  });
  try {
    const t0 = Date.now();
    const r = await controller.turn(said);
    const tEnd = Date.now();
    await speaking;
    detail.reply = { kind: r?.kind, text: String(r?.text || '').slice(0, 300), sentences: r?.sentences ?? null, ms: tEnd - t0, firstSentenceMs: marks[0] ? marks[0].t - t0 : null, errors };
    if (r?.kind !== 'answer') fail(`the talk turn ended as ${r?.kind}${r?.kind === 'noModel' ? ' (no model)' : ''}`, detail.reply);
    if (!String(r.text || '').trim()) fail('the spoken reply is empty', detail.reply);
    if (!marks.length) fail('no sentence of the reply was spoken', detail.reply);
    if (marks[0].t > tEnd) fail('the first sentence was spoken only after the whole reply was written (no streaming)', detail.reply);
    const wavs = spoken.filter((s) => s.wav);
    if (spoken.some((s) => s.error)) fail(`a sentence could not be spoken: ${spoken.find((s) => s.error).error}`, detail.reply);
    detail.spoken = wavs.map((s, i) => {
      const w = readWav(s.wav);
      fs.writeFileSync(path.join(dir, `reply-${i + 1}.wav`), s.wav);
      return { text: s.text.slice(0, 120), seconds: Math.round(w.seconds * 10) / 10, rms: Math.round(rms(w.samples) * 1000) / 1000 };
    });
    if (detail.spoken.some((s) => s.seconds < 0.3 || s.rms < 0.005)) fail('a spoken sentence is too short or silent', detail.spoken);

    /* 3. the voice says the text */
    const back = await transcribe(ctx, wavs[0].wav, 'pt-BR');
    const ov = overlap(wavs[0].text, back.text);
    detail.heardBack = { said: wavs[0].text.slice(0, 120), heard: String(back.text || '').slice(0, 120), words: `${ov.hit}/${ov.of}` };
    if (ov.of >= 2 && ov.ratio < 0.3) fail('the spoken reply does not say the reply text (heard back by speech to text)', detail.heardBack);

    /* 4. memory */
    const hist = await cmd('talk.history', { convId });
    // the turn kept is what was heard (speech to text may hear "ceu" as "seu"), so check it against the transcript
    detail.history = { turns: (hist.turns || []).length, style: hist.style, first: String(hist.turns?.[0]?.content || '').slice(0, 120), heard: said.slice(0, 120) };
    if ((hist.turns || []).length < 2 || fold(hist.turns[0].content).trim() !== fold(said).trim() || hist.turns[1].role !== 'assistant') fail('talk.history does not keep the turn', detail.history);

    /* 5. barge in */
    let cutAt = 0;
    const offTok = ctx.client.on((t) => { if (t === 'talk.token' && !cutAt) { cutAt = Date.now(); controller.cancel(); } });
    const before = marks.length;
    const t2 = Date.now();
    const r2 = await controller.turn('Me conta uma história bem longa sobre um barco no mar, com muitos detalhes.');
    offTok();
    await sleep(1500);
    const after = marks.slice(before).filter((m) => m.t > cutAt + 300);
    detail.bargeIn = { kind: r2?.kind, cutAfterMs: cutAt ? cutAt - t2 : null, spokenAfterCut: after.length, stops: stopped };
    if (!cutAt) fail('the second reply never started streaming, so it could not be interrupted', detail.bargeIn);
    if (r2?.kind !== 'cancelled') fail(`after barge in the engine ended the reply as ${r2?.kind}, not cancelled`, detail.bargeIn);
    if (after.length) fail('sentences were still spoken after the barge in', detail.bargeIn);
    await cmd('talk.forget', { convId });
    if (((await cmd('talk.history', { convId })).turns || []).length) fail('talk.forget did not erase the conversation');
    ctx.log(`heard "${said}", reply in ${(detail.reply.ms / 1000).toFixed(1)} s (first sentence at ${(detail.reply.firstSentenceMs / 1000).toFixed(1)} s), ${wavs.length} sentences spoken, heard back ${detail.heardBack.words}, barge in cancelled`);
    return { ok: true, detail };
  } finally {
    controller.dispose();
  }
}
