// Smoke stage "wow-course": video lesson to course in the packaged app, with the tiny real chat model. The local
// Portuguese voice reads a short lesson; the app's own ffmpeg puts it in an MP4 video; a small server of this stage
// on 127.0.0.1 serves it as a link. wow.course.make with that link downloads it, transcribes it on this computer
// and writes the course. Checks: the transcript has the words that were said, at least one module with a summary
// and an exercise, flashcards, a final quiz whose answers point at one of four options, the Markdown export. A link
// to a web page is refused as "not_media". Skipped only where the speech or ffmpeg builds do not exist.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tools } from '../lib/stage.mjs';
import { ensureSpeech, speak, fold } from '../lib/speech.mjs';
import { checkMp4 } from '../lib/validate.mjs';
import { ensureFfmpeg, waitItem } from '../lib/wow.mjs';

const SAID = 'Aula sobre o sistema solar. O Sol é uma estrela no centro do sistema solar. Oito planetas giram em volta do Sol. '
  + 'Mercúrio é o planeta mais perto do Sol. Júpiter é o maior planeta e tem muitas luas. '
  + 'A Terra é o terceiro planeta e é o único com água líquida na superfície. Marte é chamado de planeta vermelho por causa do ferro no solo.';
const WORDS = ['sol', 'estrela', 'planetas', 'jupiter', 'terra', 'marte', 'vermelho', 'agua'];

export default async function stage(ctx) {
  const { log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-course');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };

  const sp = await ensureSpeech(ctx, { lang: 'pt-BR' });
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };
  const ff = await ensureFfmpeg(ctx, log);
  if (!ff.installed) return { skipped: true, detail: { ...detail, reason: ff.reason } };

  // 1. the lesson video: the local voice over a plain picture, made by the app's ffmpeg
  const wav = path.join(dir, 'aula.wav');
  fs.writeFileSync(wav, await speak(ctx, SAID, sp.voiceId, 'pt-BR'));
  const { ffmpegInstalled } = await import(pathToFileURL(path.join(ctx.repo || process.cwd(), 'src', 'video', 'ffmpeg.js')).href);
  const bin = ffmpegInstalled(ctx.home);
  if (!bin) fail('the engine says ffmpeg is installed but its program is not in the app home', detail);
  const mp4 = path.join(dir, 'aula.mp4');
  const mux = spawnSync(bin, ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=10', '-i', wav, '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', mp4], { encoding: 'utf8', timeout: 180000 });
  const video = fs.existsSync(mp4) ? fs.readFileSync(mp4) : Buffer.alloc(0);
  const v = checkMp4(video);
  if (!v.ok) fail(`the lesson video could not be made: ${v.error}`, { stderr: String(mux.stderr || '').slice(-400) });
  detail.video = { bytes: video.length };

  // 2. the link: a tiny server of this stage, only for this stage
  const server = http.createServer((req, res) => {
    if (req.url === '/aula.mp4') { res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': video.length }); res.end(video); return; }
    if (req.url === '/pagina') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Aula</title><p>Assista ao video</p>'); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // a web page is not a video
    let refused = null;
    let page = null;
    try { page = await cmd('wow.course.make', { url: `${base}/pagina`, lang: 'pt-BR' }); } catch (err) { refused = err.code; }
    if (page?.id) {
      // the link is read in the background: the item fails with the reason
      const it = await waitItem(ctx, async () => (await cmd('wow.course.get', { id: page.id })).course, { label: 'web page link', ms: 120000, log });
      refused = it?.state === 'error' ? it.error?.code : null;
      await cmd('wow.course.remove', { id: page.id });
    }
    detail.webPage = refused;
    if (refused !== 'not_media') fail(`a link to a web page was not refused as not_media (${refused})`, detail);

    // 3. the course
    const t0 = Date.now();
    const made = await cmd('wow.course.make', { url: `${base}/aula.mp4`, lang: 'pt-BR' });
    const c = await waitItem(ctx, async () => (await cmd('wow.course.get', { id: made.id })).course, { label: 'course', ms: 40 * 60 * 1000, log });
    detail.ms = Date.now() - t0;
    if (c.state !== 'done') fail(`the course failed: ${c.error?.code} ${c.error?.message}`, { ...detail, error: c.error });
    fs.writeFileSync(path.join(dir, 'course.json'), JSON.stringify(c, null, 2));
    detail.by = c.by;

    // the transcript, from the notes pipeline (ffmpeg took the sound out of the video, whisper wrote it)
    const note = (await cmd('notes.get', { id: c.noteId || made.noteId })).note;
    const said = fold((note?.transcript || []).map((l) => l.text).join(' '));
    const hit = WORDS.filter((w) => said.includes(w));
    detail.transcript = { lines: note?.transcript?.length || 0, words: hit };
    if (hit.length < 5) fail(`the transcript has only ${hit.length} of the ${WORDS.length} words said`, { ...detail, sample: said.slice(0, 300) });

    // modules, exercises, flashcards, the quiz
    if (!c.modules?.length) fail('the course has no module', detail);
    if (c.modules.some((m) => !String(m.title || '').trim() || !String(m.summary || '').trim())) fail('a module has no title or summary', detail);
    if (!c.modules.some((m) => m.exercises?.length)) fail('no module has an exercise', detail);
    if (!c.flashcards?.length || c.flashcards.some((f) => !f.front?.trim() || !f.back?.trim())) fail('no flashcards, or an empty one', detail);
    if (!c.quiz?.length) fail('the course has no final quiz', detail);
    for (const q of c.quiz) if (!q.question?.trim() || q.options?.length < 2 || !(q.answer >= 0 && q.answer < q.options.length)) fail('a quiz question is broken', { ...detail, q });
    detail.course = { modules: c.modules.length, exercises: c.modules.reduce((n, m) => n + (m.exercises?.length || 0), 0), flashcards: c.flashcards.length, quiz: c.quiz.length };

    const md = await cmd('wow.course.get', { id: made.id, format: 'md' });
    if (!md.text?.includes(c.modules[0].title)) fail('the Markdown export does not carry the first module', detail);
    fs.writeFileSync(path.join(dir, md.name || 'course.md'), md.text);
  } finally {
    server.close();
  }
  log(`wow-course: ${detail.course.modules} modules, ${detail.course.flashcards} flashcards, ${detail.course.quiz} questions (${detail.by?.modules}/${detail.by?.review})`);
  return { ok: true, detail };
}
