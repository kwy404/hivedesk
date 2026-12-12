// Smoke stage "absurd-exam": the thesis defense simulator in the packaged app, with the tiny real chat model and
// the local voices. A thesis summary is saved as a real DOCX by files.make and uploaded the way the panel does it
// (POST /api/absurd/source); three examiners take turns. The stage checks: the first question is spoken (a valid
// WAV when a voice for the language is installed), a good typed answer moves on to the next examiner, a weak answer
// ("I don't know") gets exactly one follow up from the same examiner, an answer spoken by the local voice is heard by
// speech to text, and the final grade has all three examiners with the thesis rubric (0..10), an overall grade and
// the weak point. The voice parts are skipped only where the speech builds do not exist for this OS.
import fs from 'node:fs';
import path from 'node:path';
import { tools } from '../lib/stage.mjs';
import { ensureSpeech, speak } from '../lib/speech.mjs';
import { checkWav } from '../lib/validate.mjs';
import { postRaw } from '../lib/wow.mjs';

const THESIS = `# Rain gardens in city schools
This thesis studies rain gardens built in the yards of five public schools. A rain garden is a shallow bed with plants and sand that holds rain water so it soaks into the ground instead of flooding the street.
Method: we measured the water that left each yard during twelve storms, before and after the gardens were built, with simple flow meters at the drains.
Results: the gardens held on average 38 percent of the rain water. Small gardens near the roofs worked best. Students who helped build them learned more about the water cycle in tests.
Limits: only five schools, one rainy season, and the meters failed in two storms.`;

export default async function stage(ctx) {
  const { client, log, out, home } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-exam');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx, { lang: 'en' }).catch((err) => ({ skip: `speech setup failed: ${err.message}` }));
  detail.voice = sp.skip ? { skipped: sp.skip } : { voice: sp.voiceId };

  // the work as a real DOCX, uploaded like the panel does
  const made = await cmd('files.make', { format: 'docx', name: 'thesis.docx', title: 'Rain gardens in city schools', content: THESIS }, 180000);
  const docx = (await client.getBytes(made.url)).bytes;
  fs.writeFileSync(path.join(dir, 'thesis.docx'), docx);
  const up = await postRaw(ctx, '/api/absurd/source?name=thesis.docx', docx);
  if (up.status !== 200 || !up.json?.sourceId) fail(`the DOCX upload failed (HTTP ${up.status})`, { ...detail, body: up.text });
  if (up.json.chars < 200) fail('almost no text was read from the DOCX', { ...detail, up: up.json });
  detail.source = up.json;

  const s = await cmd('exam.start', { sourceId: up.json.sourceId, mode: 'thesis', lang: 'en', questions: 3 }, 600000);
  if (s.refused) fail('the thesis was refused', { ...detail, s });
  const id = s.id;
  const first = s.turn;
  if (!first?.question || first.question.length < 8) fail('the first question is empty', { ...detail, first });
  detail.first = { examiner: first.examiner, audio: !!first.audio };
  if (!sp.skip) {
    if (!first.audio) fail('a voice is installed but the question was not spoken', detail);
    const wav = fs.readFileSync(path.join(home, 'absurd', 'exams', id, `q-${first.n}.wav`));
    const wv = checkWav(wav, { minSeconds: 0.5, maxSeconds: 60 });
    if (!wv.ok) fail(`the spoken question is not a valid WAV: ${wv.error}`, detail);
    detail.first.seconds = wv.seconds;
  }

  // 1. a weak answer to the first question: exactly one follow up, from the same examiner
  const weak = await cmd('exam.answer', { id, text: "I don't know." }, 600000);
  if (!weak.judged?.weak) fail('"I don\'t know" was not marked weak', { ...detail, judged: weak.judged });
  if (!weak.turn?.followUp || weak.turn.examiner !== first.examiner) fail('the weak answer did not get a follow up from the same examiner', { ...detail, turn: weak.turn });
  detail.followUp = weak.turn.question;

  // 2. a full typed answer to the follow up: no second follow up, the next examiner asks
  const good = await cmd('exam.answer', { id, text: 'We measured the water leaving each school yard at the drains during twelve storms, before and after building the gardens, so each school was compared with itself. The gardens held about 38 percent of the rain on average.' }, 600000);
  if (!good.turn) fail('after the follow up there was no next question', { ...detail, good });
  if (good.turn.followUp) fail('a follow up got another follow up', { ...detail, judged: good.judged });
  if (good.turn.examiner === first.examiner) fail('the same examiner asked again instead of the next one', detail);

  // 3. a spoken answer, heard by speech to text
  if (!sp.skip) {
    const said = await speak(ctx, 'The meters failed in two storms, so we left those storms out and used the other ten.', sp.voiceId, 'en');
    const heard = await cmd('exam.answer', { id, wav: Buffer.from(said).toString('base64') }, 600000);
    detail.heard = heard.judged?.heard;
    if (!/storm|meter|ten/i.test(heard.judged?.heard || '')) fail('the spoken answer was not heard', detail);
  } else await cmd('exam.answer', { id, text: 'The meters failed in two storms, so we left those storms out and used the other ten.' }, 600000);

  const g = (await cmd('exam.finish', { id }, 600000)).grade;
  fs.writeFileSync(path.join(dir, 'grade.json'), JSON.stringify(g, null, 2));
  detail.overall = g.overall;
  if (g.examiners?.length !== 3) fail(`${g.examiners?.length} examiners graded, not 3`, detail);
  if (g.rubric.join(',') !== 'content,method,clarity,defense') fail('the thesis rubric is not used', { ...detail, rubric: g.rubric });
  for (const e of g.examiners) for (const k of g.rubric) if (!(e.rubric[k] >= 0 && e.rubric[k] <= 10)) fail('a rubric score is outside 0..10', { ...detail, e });
  if (!(g.overall >= 0 && g.overall <= 10)) fail('the overall grade is outside 0..10', detail);
  if (!g.weakPoints.some((w) => w.n === weak.judged.n)) fail('the weak answer is not in the weak points', { ...detail, weakPoints: g.weakPoints });
  log(`absurd-exam: 3 examiners, follow up asked, grade ${g.overall}/10, voice ${sp.skip ? 'skipped' : 'on'}`);
  return { ok: true, detail };
}
