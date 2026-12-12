// Smoke stage "wow-podcast": podcast from your files in the packaged app, with the tiny real chat model. It installs
// (after the same yes the app asks for) speech to text and two Portuguese Piper voices, and ffmpeg of the video
// tools, uploads a text about photosynthesis as a file, asks for a one minute podcast and checks the result:
// a WAV of about the asked length (45 to 80 s), lines of both hosts with their times inside the audio, two voices
// that really sound different (median pitch of each host's lines), citations of the file, and an MP3 whose frames
// add up to the same length. Then it interrupts with a spoken question (the local voice says it, speech to text
// hears it) and checks the answer's text and WAV. Skipped only where the speech builds do not exist.
import fs from 'node:fs';
import path from 'node:path';
import { tools } from '../lib/stage.mjs';
import { ensureSpeech, speak, transcribe } from '../lib/speech.mjs';
import { checkWav, checkMp3, checkTwoVoices } from '../lib/validate.mjs';
import { postRaw, ensureFfmpeg, waitItem } from '../lib/wow.mjs';

const TEXT = `Fotossíntese
A fotossíntese é o processo em que as plantas usam a luz do sol, a água e o gás carbônico para produzir glicose e oxigênio.
Ela acontece nos cloroplastos, que têm um pigmento verde chamado clorofila. A clorofila absorve principalmente a luz azul e vermelha.
A primeira fase depende da luz: a água é quebrada e o oxigênio é liberado para o ar. A segunda fase é o ciclo de Calvin, em que o gás carbônico vira açúcar.
Sem a fotossíntese não haveria oxigênio suficiente na atmosfera, e quase todas as cadeias alimentares começam nas plantas.
Fatores como a intensidade da luz, a temperatura e a quantidade de gás carbônico mudam a velocidade da fotossíntese.`;

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-podcast');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };

  // 1. speech, a second Portuguese voice (two hosts) and ffmpeg for the MP3
  const sp = await ensureSpeech(ctx, { lang: 'pt-BR' });
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };
  let st = await cmd('voice.status', {});
  const pt = (st.tts.voices || []).filter((v) => v.locale === 'pt-BR');
  if (pt.filter((v) => v.installed).length < 2) {
    const second = pt.find((v) => !v.installed);
    if (second) {
      await cmd('voice.consent', { id: second.id, yes: true });
      await client.waitFor({ label: `download ${second.id}`, ms: 15 * 60 * 1000, pollMs: 5000, test: (type, d) => (type === 'voice.download' && d.id === second.id && d.error ? (() => { throw new Error(`download ${second.id}: ${d.error}`); })() : null), poll: async () => ((await cmd('voice.status', {})).tts.voices.find((v) => v.id === second.id)?.installed ? true : null) });
    }
  }
  st = await cmd('voice.status', {});
  detail.voices = st.tts.voices.filter((v) => v.locale === 'pt-BR' && v.installed).map((v) => v.id);
  const ff = await ensureFfmpeg(ctx, log);
  detail.ffmpeg = ff;

  // 2. the file, as the panel uploads it
  const up = await postRaw(ctx, `/api/wow/source?name=${encodeURIComponent('fotossintese.txt')}`, Buffer.from(TEXT, 'utf8'), 'text/plain');
  if (up.status !== 200 || !up.json?.sourceId) fail(`the file upload failed (HTTP ${up.status})`, { body: up.text });

  // 3. one minute, in Portuguese
  const t0 = Date.now();
  const made = await cmd('wow.podcast.make', { sources: [{ sourceId: up.json.sourceId }], minutes: 1, lang: 'pt-BR' });
  if (!made.id) fail('wow.podcast.make gave no id', made);
  const p = await waitItem(ctx, async () => (await cmd('wow.podcast.get', { id: made.id })).podcast, { label: 'podcast', ms: 40 * 60 * 1000, log });
  detail.ms = Date.now() - t0;
  if (p.state !== 'done') fail(`the podcast failed: ${p.error?.code} ${p.error?.message}`, { ...detail, error: p.error });
  fs.writeFileSync(path.join(dir, 'item.json'), JSON.stringify(p, null, 2));

  // 4. the WAV: the asked length, both hosts, two voices
  const wavBytes = (await client.getBytes(`/api/wow/podcast/audio?id=${made.id}`)).bytes;
  fs.writeFileSync(path.join(dir, 'podcast.wav'), wavBytes);
  const wav = checkWav(wavBytes, { minSeconds: 45, maxSeconds: 80 });
  detail.wav = { seconds: wav.seconds, rate: wav.rate, rms: wav.rms };
  if (!wav.ok) fail(`podcast WAV: ${wav.error}`, detail);
  const a = p.lines.filter((l) => l.host === 'A');
  const b = p.lines.filter((l) => l.host === 'B');
  detail.lines = { A: a.length, B: b.length, grounded: p.grounded };
  if (!a.length || !b.length) fail('the podcast does not have lines of both hosts', detail);
  if (p.lines.some((l) => !(l.t1 > l.t0) || l.t1 > wav.seconds + 0.5)) fail('a line has times outside the audio', detail);
  const two = checkTwoVoices(wav.samples, wav.rate, a, b);
  detail.voicesPitch = { A: two.a, B: two.b, ratio: two.ratio, sameVoiceHigher: !!p.hosts?.B?.pitch };
  if (!two.ok) fail(`two voices: ${two.error}`, detail);
  if (!p.lines.some((l) => l.cites?.length)) fail('no line cites the file', detail);

  // 5. the MP3 (ffmpeg present)
  if (ff.installed) {
    if (!p.mp3) fail('ffmpeg is installed but no MP3 was made', detail);
    const mp3 = checkMp3((await client.getBytes(`/api/wow/podcast/audio?id=${made.id}&format=mp3`)).bytes, { minSeconds: wav.seconds - 1.5, maxSeconds: wav.seconds + 1.5 });
    detail.mp3 = { seconds: mp3.seconds, kbps: mp3.kbps, frames: mp3.frames };
    if (!mp3.ok) fail(`podcast MP3: ${mp3.error}`, detail);
  } else detail.mp3 = { skipped: ff.reason };

  // 6. interrupt and ask by voice: the question is spoken, heard by speech to text, answered from the file
  const q = 'Onde acontece a fotossíntese?';
  const heard = (await transcribe(ctx, await speak(ctx, q, sp.voiceId, 'pt-BR'), 'pt-BR')).text || '';
  detail.question = { said: q, heard };
  if (!heard.trim()) fail('speech to text heard nothing of the spoken question', detail);
  const ans = await cmd('wow.podcast.ask', { id: made.id, question: heard, at: 10 }, 600000);
  detail.answer = { text: String(ans.text || '').slice(0, 200), grounded: ans.grounded, cites: ans.cites };
  if (!String(ans.text || '').trim()) fail('the hosts gave an empty answer', detail);
  const aw = checkWav((await client.getBytes(`/api/wow/podcast/answer?id=${made.id}&n=${ans.answer}`)).bytes, { minSeconds: 0.5 });
  if (!aw.ok) fail(`answer WAV: ${aw.error}`, detail);
  detail.answer.seconds = aw.seconds;
  log(`wow-podcast: ${wav.seconds} s, ${a.length}+${b.length} lines, pitch ${two.a}/${two.b} Hz, MP3 ${detail.mp3.seconds ?? 'skipped'}`);
  return { ok: true, detail };
}
