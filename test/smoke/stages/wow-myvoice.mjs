// Smoke stage "wow-myvoice": your own voice in another language, in the packaged app with the tiny real chat model.
// The person's live recording is played by the app's English voice here (CI has no person): it reads the consent
// phrase with its fresh code, the engine hears it with speech to text and keeps the voice profile. Checks: a used
// or unknown code is refused (no recording can be reused or uploaded), the profile has a pitch, Portuguese speech
// comes out translated into English speech whose pitch is near the profile's ("closest" voice), and after the
// voice copy download (where a build exists) the same comes out with the "own" engine. On Linux with PulseAudio
// or PipeWire the virtual microphone is made and removed.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tools } from '../lib/stage.mjs';
import { ensureSpeech, speak } from '../lib/speech.mjs';
import { checkWav, voicePitch } from '../lib/validate.mjs';
import { postRaw } from '../lib/wow.mjs';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-myvoice');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };

  const en = await ensureSpeech(ctx, { lang: 'en' });
  if (en.skip) return { skipped: true, detail: { ...detail, reason: en.skip } };
  const pt = await ensureSpeech(ctx, { lang: 'pt-BR' });
  if (pt.skip) return { skipped: true, detail: { ...detail, reason: pt.skip } };
  await cmd('wow.voice.remove', {}).catch(() => {});

  // 1. an unknown code is refused
  const bogus = await postRaw(ctx, '/api/wow/voice/consent?nonce=00112233445566778899aabb', Buffer.alloc(64000), 'audio/wav');
  if (bogus.status < 400) fail(`a recording without a valid code was accepted (HTTP ${bogus.status})`, bogus.json);

  // 2. the consent phrase, read out loud (twice at most: speech to text may miss the code once)
  let accepted = null;
  for (let attempt = 1; attempt <= 2 && !accepted; attempt++) {
    const start = await cmd('wow.voice.start', { lang: 'en', name: 'Ana' });
    const wav = await speak(ctx, start.phrase, en.voiceId, 'en');
    fs.writeFileSync(path.join(dir, `consent-${attempt}.wav`), wav);
    const r = await postRaw(ctx, `/api/wow/voice/consent?nonce=${start.nonce}`, wav, 'audio/wav');
    detail[`consent${attempt}`] = { phrase: start.phrase, status: r.status, heard: r.json?.heard, codeOk: r.json?.codeOk, share: r.json?.share };
    if (r.status !== 200) fail(`the consent recording failed (HTTP ${r.status}): ${r.text}`, detail);
    if (r.json.accepted) accepted = r.json;
    // the same code again is refused: a recording is good once
    const again = await postRaw(ctx, `/api/wow/voice/consent?nonce=${start.nonce}`, wav, 'audio/wav');
    if (again.status < 400) fail('the same consent code was accepted twice', detail);
  }
  if (!accepted) fail('the consent phrase was not accepted twice in a row', detail);
  const profilePitch = accepted.profile.pitch;
  detail.profile = accepted.profile;
  if (!(profilePitch > 60 && profilePitch < 400)) fail(`the profile pitch ${profilePitch} Hz is not a voice`, detail);

  // 3. Portuguese speech in, English speech out in the closest voice tuned to the profile
  const said = await speak(ctx, 'Bom dia. Hoje o tempo está bonito e eu vou ao parque com a minha família.', pt.voiceId, 'pt-BR');
  const say = async (label) => {
    const r = await postRaw(ctx, '/api/wow/voice/say?from=pt-BR&to=en', said, 'audio/wav');
    if (r.status !== 200 || !r.json?.id) fail(`${label}: the translation failed (HTTP ${r.status}): ${r.text}`, detail);
    const bytes = (await client.getBytes(`/api/wow/voice/audio?id=${r.json.id}`)).bytes;
    fs.writeFileSync(path.join(dir, `${label}.wav`), bytes);
    const w = checkWav(bytes, { minSeconds: 0.8 });
    if (!w.ok) fail(`${label}: ${w.error}`, detail);
    const p = voicePitch(w.samples, w.rate);
    const res = { heard: r.json.heard, text: r.json.text, engine: r.json.engine, voice: r.json.voice, seconds: w.seconds, pitch: p, ratio: p ? Math.round((p / profilePitch) * 100) / 100 : null };
    detail[label] = res;
    if (!String(r.json.text || '').trim()) fail(`${label}: no translation`, detail);
    if (!p || Math.abs(p / profilePitch - 1) > 0.3) fail(`${label}: the voice pitch ${p} Hz is far from the profile's ${profilePitch} Hz`, detail);
    return res;
  };
  const closest = await say('closest');
  if (closest.engine !== 'closest') fail(`expected the closest voice before the voice copy download, got ${closest.engine}`, detail);

  // 4. the voice copy (English, a download) where a build exists
  let vs = await cmd('wow.voice.status', {});
  if (vs.clone.supported) {
    if (!vs.clone.ready) {
      await cmd('wow.voice.install', { yes: true });
      const end = Date.now() + 25 * 60 * 1000;
      for (;;) {
        vs = await cmd('wow.voice.status', {});
        if (vs.clone.ready) break;
        if (!vs.clone.installing && Date.now() > end - 24 * 60 * 1000) fail('the voice copy download stopped', { ...detail, clone: vs.clone });
        if (Date.now() > end) fail('the voice copy did not install in 25 minutes', { ...detail, clone: vs.clone });
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    const own = await say('own');
    if (own.engine !== 'own') fail(`expected the voice copy, got ${own.engine}`, detail);
  } else detail.own = `no voice copy build for ${process.platform}-${process.arch}`;

  // 5. the virtual microphone (Linux with a sound server)
  const mic = await cmd('wow.voice.mic.setup', {}).catch((err) => ({ error: err.code }));
  detail.mic = mic;
  if (mic.ready) {
    const src = spawnSync('pactl', ['list', 'short', 'sources'], { encoding: 'utf8' }).stdout || '';
    if (!src.includes('hivedesk_mic')) fail('the virtual microphone is not in the system sources', detail);
    await cmd('wow.voice.mic.remove', {});
  }
  await cmd('wow.voice.remove', {});
  log(`wow-myvoice: profile ${profilePitch} Hz, closest ${closest.pitch} Hz${detail.own?.pitch ? `, own ${detail.own.pitch} Hz` : ''}, mic ${mic.ready ? 'made' : mic.kind || mic.error}`);
  return { ok: true, detail };
}
