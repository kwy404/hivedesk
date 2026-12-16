// Smoke stage "voicecontrol": voice only PC control (1l) in the PACKAGED app, from WAV files. The app's own
// Portuguese voice (Piper) speaks each order into a WAV (kept in the stage folder as the fixtures of the run), the
// WAV goes through the engine's speech to text (POST /api/voice/stt, whisper.cpp), and the heard words drive the
// packaged voice control (src/live/voicecontrol.js with the short order map of src/live/commands.js):
//   1. "Abrir o bloco de notas." opens the system's text editor program (the input layer is recorded, nothing is
//      started on the runner), with no question asked; "Digita bom dia." types "bom dia";
//   2. "Apaga isso." asks a spoken yes or no first (kind delete): the WAV "Não." blocks it (no key pressed), the
//      WAV "Sim, pode continuar." (a lone "Sim." is too short for the tiny speech model) lets the Delete key through;
//   3. the same risky order through the running engine (live.say, mode do, real OS input armed): the engine asks
//      (live.confirm + live.listen), the heard "não" goes back as live.say, and the run ends refused;
//   4. every spoken answer of the assistant is a real WAV from the TTS (voice out).
// Skipped only where there is no speech to text build (macOS without whisper), like "talk" and "notes".
import fs from 'node:fs';
import path from 'node:path';
import { tools, appFile, waitUntil, collect } from '../lib/stage.mjs';
import { ensureSpeech, speak, transcribe, readWav, rms, fold } from '../lib/speech.mjs';

const ORDERS = { open: 'Abrir o bloco de notas.', type: 'Digita bom dia.', del: 'Apaga isso.', no: 'Não.', yes: 'Sim, pode continuar.' };

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'voicecontrol');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx);
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };
  await ctx.client.connect();
  const [{ createVoiceControl }, { quickCommand, programFor }, { classifyAction }, { parseYesNo }] = await Promise.all([
    import(appFile(ctx, 'src/live/voicecontrol.js')), import(appFile(ctx, 'src/live/commands.js')),
    import(appFile(ctx, 'src/control/gate.js')), import(appFile(ctx, 'src/live/yesno.js'))
  ]);

  // the WAV fixtures and what speech to text hears in them
  const heard = {};
  detail.heard = {};
  for (const [k, text] of Object.entries(ORDERS)) {
    const wav = await speak(ctx, text, sp.voiceId);
    fs.writeFileSync(path.join(dir, `${k}.wav`), wav);
    const r = await transcribe(ctx, wav, 'pt-BR');
    heard[k] = String(r.text || '').trim();
    detail.heard[k] = heard[k];
  }
  const bad = [];
  const mapped = Object.fromEntries(['open', 'type', 'del'].map((k) => [k, quickCommand(heard[k], { platform: process.platform, has: () => false })]));
  detail.mapped = mapped;
  if (mapped.open?.type !== 'open' || mapped.open.app !== 'notepad') bad.push(`"${heard.open}" did not map to opening the text editor`);
  if (mapped.type?.type !== 'type' || !/bom dia/.test(fold(mapped.type.text))) bad.push(`"${heard.type}" did not map to typing "bom dia"`);
  if (mapped.del?.type !== 'key' || mapped.del.keys !== 'delete' || !mapped.del.irreversible) bad.push(`"${heard.del}" did not map to the Delete key marked risky`);
  if (parseYesNo(heard.no, 'pt-BR') !== 'no' || parseYesNo(heard.yes, 'pt-BR') !== 'yes') bad.push(`the spoken answers were heard as "${heard.no}" and "${heard.yes}"`);

  // 1 and 2: the packaged voice control with a recorded input and the real voice out
  let spoken = 0;
  const voiceOut = async (text) => {
    const wav = await speak(ctx, text, sp.voiceId);
    const w = readWav(wav);
    if (w.seconds < 0.3 || rms(w.samples) < 0.003) bad.push(`the assistant's spoken answer "${text}" is silent`);
    fs.writeFileSync(path.join(dir, `said-${++spoken}.wav`), wav);
  };
  const run = async (order, answers) => {
    const did = [];
    const frames = [];
    const queue = answers.slice();
    const vc = createVoiceControl({
      input: { open: async (t) => did.push(['open', t]), type: async (t) => did.push(['type', t]), key: async (k) => did.push(['key', k]), scroll: async (dx, dy) => did.push(['scroll', dy]), release() {} },
      capture: async () => { throw new Error('no screen look is expected for a short order'); },
      classifyAction, speak: voiceOut, listen: async () => queue.shift() || '', emit: (type, data) => frames.push({ type, data }), lang: 'pt-BR'
    });
    const r = await vc.run(order);
    return { result: { done: r.done, stoppedBy: r.stoppedBy || null, via: r.via }, did, asked: frames.filter((f) => f.type === 'live.confirm').map((f) => f.data.kind), said: vc.said };
  };
  const open = await run(heard.open, []);
  const typed = await run(heard.type, []);
  const delNo = await run(heard.del, [heard.no]);
  const delYes = await run(heard.del, [heard.yes]);
  detail.runs = { open, typed, delNo, delYes };
  const editor = programFor('notepad', { platform: process.platform, has: () => false });
  if (!open.result.done || JSON.stringify(open.did) !== JSON.stringify([['open', editor]]) || open.asked.length) bad.push(`opening the text editor: ${JSON.stringify(open)}`);
  if (!typed.result.done || typed.did[0]?.[0] !== 'type' || !/bom dia/.test(fold(typed.did[0]?.[1]))) bad.push(`typing: ${JSON.stringify(typed)}`);
  if (delNo.result.stoppedBy !== 'refused' || delNo.did.length || delNo.asked[0] !== 'delete') bad.push(`"não" did not block the delete: ${JSON.stringify(delNo)}`);
  if (!delYes.result.done || JSON.stringify(delYes.did) !== JSON.stringify([['key', 'delete']])) bad.push(`"sim" did not let the delete through: ${JSON.stringify(delYes)}`);
  if (spoken < 4) bad.push(`the assistant spoke ${spoken} times (at least 4 expected)`);

  // 3. the risky order through the running engine, with the real input armed
  const frames = collect(ctx.client, (type, data) => (/^live\.(confirm|listen|control|error|say)$/.test(type) ? { type, data } : null));
  try {
    const t0 = Date.now();
    const said = await cmd('live.say', { text: heard.del, lang: 'pt-BR', mode: 'do' }, 60000);
    detail.engine = { accepted: said.accepted, mode: said.mode };
    const listening = await waitUntil(() => frames.list.find((f) => f.type === 'live.listen'), 60000);
    const confirm = frames.list.find((f) => f.type === 'live.confirm');
    const errFrame = frames.list.find((f) => f.type === 'live.error' || (f.type === 'live.control' && f.data.phase === 'end'));
    if (!listening) {
      detail.engine.frames = frames.list.slice(0, 12);
      if (/no_input|not installed|unsupported|permission/i.test(JSON.stringify(errFrame || {}))) detail.engine.skipped = 'no OS input here';
      else bad.push(`the engine did not ask before deleting: ${JSON.stringify(errFrame || frames.list.slice(-3))}`);
    } else {
      await cmd('live.say', { text: heard.no, lang: 'pt-BR' }, 30000);
      const end = await waitUntil(() => frames.list.find((f) => f.type === 'live.control' && f.data.phase === 'end'), 60000);
      detail.engine = { ...detail.engine, kind: confirm?.data.kind, end: end?.data || null, ms: Date.now() - t0, spoken: frames.list.filter((f) => f.type === 'live.say').map((f) => f.data.text).slice(0, 4) };
      if (confirm?.data.kind !== 'delete') bad.push(`the engine asked with kind ${confirm?.data.kind} (delete expected)`);
      if (end?.data.stoppedBy !== 'refused' || end?.data.done) bad.push(`after "não" the engine run ended ${JSON.stringify(end?.data)} (refused expected)`);
    }
  } finally {
    frames.off();
    await cmd('live.stop', {}).catch(() => {});
  }
  if (bad.length) fail(`${bad.length} voice control checks failed: ${bad.join(' | ')}`, detail);
  ctx.log(`heard ${JSON.stringify(detail.heard)}; engine ${detail.engine.end?.stoppedBy || detail.engine.skipped}`);
  return { ok: true, detail };
}
