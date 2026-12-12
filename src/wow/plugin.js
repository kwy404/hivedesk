// The wow features of the engine, one plug-in (loaded by src/index.js after voice, vision, notes and video):
//   podcast from your files, sketch to app, the PC time machine, your own voice in another language, the camera
//   that explains, the talking face's lip sync track, video lesson to course and full airplane mode.
// Each reuses what the app already has: the local chat model (scheduler), Piper and whisper (src/voice), the vision
// model (src/vision), screen capture (src/control/screen.js), the notes pipeline (src/notes), the video maker's
// ffmpeg, the developer crew and canvas (job.create), files.make and the offline knowledge packs.
//
// Commands (person at this computer only):
//   wow.podcast.make { sources: [{ sourceId } | { noteId } | { name, text }], minutes?, lang?, title? } -> { id } | { refused }
//   wow.podcast.list|get { id }|remove { id }|cancel { id }   wow.podcast.ask { id, question, at? } -> { text, cites, grounded, answer }
//   wow.course.make { noteId? | url?, lang? } -> { id, noteId }   wow.course.list|get { id, format?: md }|remove|cancel
//   wow.sketch.read { image } -> { spec, said }   wow.sketch.build { spec, lang?, labels?, crew? } -> { folder, files, entry, jobId }
//   wow.camera.explain { image, question?, lang? } -> { title, summary, labels: [{ x, y, text }], steps }
//   wow.tm.status|enable { yes, settings? }|disable|configure|pause { minutes }|resume|snap|ingest { png }|search { q }
//     |timeline|moment { id }|remove { id | from, to }|erase
//   wow.voice.status|start { lang, name }|install { yes }|uninstall|remove|say { text, from, to }|mic.setup|mic.remove
//   wow.avatar.track { text, lang } -> { audioId, fps, mouth: number[] }
//   wow.airplane.status|set { on }|check { only? }|prepare { yes, lang? }
// Routes: POST /api/wow/source?name=  POST /api/wow/voice/consent?nonce=  POST /api/wow/voice/say?from=&to=
//   GET /api/wow/podcast/audio?id=&format=wav|mp3[&download=1]  GET /api/wow/podcast/answer?id=&n=
//   GET /api/wow/tm/shot?id=  GET /api/wow/voice/audio?id=  GET /api/wow/avatar/audio?id=
// Live: wow.podcast.progress|done|error, wow.course.progress|done|error, wow.tm.state|shot|indexed,
//   wow.voice.download, wow.airplane.state|progress
import fs from 'node:fs';
import path from 'node:path';
import { checkContent, refusalKey } from '../policy/content.js';
import { LANGS } from '../../ui/listen/text.js';
import { WowError, str, itemStore, readBody, sendJson, sendFile, STATUS } from './common.js';
import { fileText, noteText } from './sources.js';
import { createPodcasts } from './podcast.js';
import { createCourses, courseMarkdown } from './course.js';
import { createSketch } from './sketch.js';
import { createCamera } from './camera.js';
import { createTimeMachine } from './timemachine.js';
import { createClone } from './clone.js';
import { createMyVoice } from './myvoice.js';
import { createAirplane, createChecks, createNetGuard } from './airplane.js';
import { readWav, envelope, writeWav, resample } from './audio.js';
import { ffmpegInstalled } from '../video/ffmpeg.js';
import { runFfmpeg } from '../music/plugin.js';

const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'needs_install', 'too_large', 'expired', 'too_short', 'too_long', 'no_profile', 'unreadable', 'not_media', 'model_unusable', 'unsupported', 'cancelled', 'damaged', 'unavailable'];
let guard = null;

/**
 * @param {{ bus?: any, scheduler?: any, server: { command: Function, route?: Function }, config: { home: string, workspace?: string },
 *   voice?: any, vision?: any, run?: (type: string, data?: object) => Promise<any>, capture?: Function, log?: Function }} o
 */
export default function wowPlugin(o) {
  const home = o.config?.home;
  if (!home) return null;
  const live = (type, data) => { try { o.bus?.live(type, data); } catch { /* no viewers */ } };
  const run = o.run || (async () => { throw new WowError('unavailable', 'not wired'); });
  const scheduler = o.scheduler;
  const hasModel = () => !!scheduler && scheduler.hasBrain !== false;
  const ask = scheduler && typeof scheduler.turn === 'function'
    ? async ({ messages, schema, maxTokens, temperature, signal }) => {
      if (!hasModel()) throw new WowError('needs_install', 'no model is ready yet', { what: 'model' });
      return scheduler.turn({ workerId: 'chat', noRetry: true, messages, signal, options: { maxTokens, temperature, schema } });
    }
    : null;
  const check = (text) => { const c = checkContent(String(text || ''), { kind: 'text' }); return c.blocked ? { blocked: true, rule: c.rule, key: refusalKey(c.rule), message: c.message } : { blocked: false }; };
  const refusal = (r) => (r?.refused ? { refused: true, rule: r.rule, key: refusalKey(r.rule) } : r);
  const voice = o.voice || null;

  const sources = itemStore(home, 'sources', 'src');
  const podStore = itemStore(home, 'podcasts', 'pc');
  const courseStore = itemStore(home, 'courses', 'co');
  const installedVoices = async () => {
    const st = await voice?.status?.().catch(() => null);
    return (st?.tts?.voices || []).filter((v) => v.installed).map((v) => ({ id: v.id, locale: v.locale }));
  };
  const podcasts = createPodcasts({ store: podStore, ask, speak: (d) => voice.speak(d), voices: installedVoices, ffmpeg: () => ffmpegInstalled(home), runFfmpeg: (bin, args) => runFfmpeg(bin, args), check, live });
  const courses = createCourses({ store: courseStore, home, run, ask, live });
  const sketch = createSketch({ vision: o.vision || null, workspace: o.config.workspace || null, run, check });
  const camera = createCamera({ vision: o.vision || null, check });
  const tm = createTimeMachine({ home, vision: o.vision || null, live, ...(o.capture ? { capture: o.capture } : {}) });
  const clone = createClone({ home, live });
  const myvoice = createMyVoice({ home, voice, clone, ask, check });
  guard ||= createNetGuard();
  const checksFor = (l) => createChecks({ run, ask, hasModel, voice, bus: o.bus, lang: l });
  const airplane = createAirplane({ home, guard, live, checks: checksFor('en') });
  const avatarDir = path.join(home, 'wow', 'avatar');

  const cmd = (name, fn) => o.server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw new WowError('forbidden', 'this is for the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err instanceof WowError && PASS.includes(err.code)) throw err;
      const code = PASS.includes(err.code) ? err.code : err.code === 'needs_download' ? 'needs_install' : err.code === 'no_capture' ? 'unavailable' : 'internal';
      throw new WowError(code, String(err.message || err), err.what ? { what: err.what } : {});
    }
  });
  const route = (method, p, fn) => o.server.route?.(method, p, async (req, res, url) => {
    try { await fn(req, res, url); } catch (err) {
      sendJson(res, STATUS[err.code] || 500, { error: { code: err.code || 'internal', message: String(err.message || err), ...(err.what ? { what: err.what } : {}) } });
    }
  });
  const lang = (l) => (LANGS[l] ? l : 'en');

  /* ---------- podcast ---------- */
  route('POST', '/api/wow/source', async (req, res, url) => {
    const name = str(url.searchParams.get('name') || 'file', 200);
    const text = await fileText(name, await readBody(req, 60 * 1024 * 1024));
    const s = sources.create({ name, chars: text.length });
    fs.writeFileSync(sources.file(s.id, 'text.txt'), text);
    sendJson(res, 200, { sourceId: s.id, name, chars: text.length });
  });
  const readSources = (list) => {
    const out = [];
    for (const s of (Array.isArray(list) ? list : []).slice(0, 20)) {
      if (s?.sourceId) {
        const it = sources.get(s.sourceId);
        if (!it) throw new WowError('not_found', 'a file is gone: add it again');
        out.push({ name: it.name, text: fs.readFileSync(sources.file(it.id, 'text.txt'), 'utf8') });
      } else if (s?.noteId) {
        const n = noteText(home, s.noteId);
        if (!n) throw new WowError('not_found', 'a note is gone');
        out.push(n);
      } else if (typeof s?.text === 'string' && s.text.trim()) out.push({ name: str(s.name, 200) || 'text', text: str(s.text, 400000) });
    }
    if (!out.length) throw new WowError('bad_request', 'add at least one file or note');
    return out;
  };
  const podSummary = (p) => ({ id: p.id, title: p.title, lang: p.lang, minutes: p.minutes, state: p.state, seconds: p.seconds || 0, created: p.created, mp3: !!p.mp3, sources: p.sources, error: p.error || null, progress: p.progress || null });
  cmd('wow.podcast.make', (d) => refusal(podcasts.make({ sources: readSources(d.sources), minutes: d.minutes, lang: lang(d.lang), title: d.title })));
  cmd('wow.podcast.list', () => ({ podcasts: podStore.list().map(podSummary), ffmpeg: !!ffmpegInstalled(home) }));
  cmd('wow.podcast.get', (d) => { const p = podStore.get(d.id); if (!p) throw new WowError('not_found', 'no such podcast'); return { podcast: p }; });
  cmd('wow.podcast.remove', (d) => { podcasts.cancel(d.id); return { removed: podStore.remove(d.id) }; });
  cmd('wow.podcast.cancel', (d) => ({ cancelled: podcasts.cancel(d.id) }));
  cmd('wow.podcast.ask', async (d) => refusal(await podcasts.ask({ id: d.id, question: d.question, at: Number(d.at) || 0 })));
  route('GET', '/api/wow/podcast/audio', (req, res, url) => {
    const p = podStore.get(url.searchParams.get('id'));
    if (!p) throw new WowError('not_found', 'no such podcast');
    const mp3 = url.searchParams.get('format') === 'mp3';
    const base = (p.title || 'podcast').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').slice(0, 60);
    sendFile(res, podStore.file(p.id, mp3 ? 'podcast.mp3' : 'podcast.wav'), mp3 ? 'audio/mpeg' : 'audio/wav', url.searchParams.get('download') === '1' ? `${base}.${mp3 ? 'mp3' : 'wav'}` : '');
  });
  route('GET', '/api/wow/podcast/answer', (req, res, url) => {
    const p = podStore.get(url.searchParams.get('id'));
    const n = Number(url.searchParams.get('n'));
    if (!p || !Number.isInteger(n) || n < 1) throw new WowError('not_found', 'no such answer');
    sendFile(res, podStore.file(p.id, `answer-${n}.wav`), 'audio/wav');
  });

  /* ---------- course ---------- */
  const courseSummary = (c) => ({ id: c.id, title: c.title, state: c.state, created: c.created, modules: c.modules?.length || 0, quiz: c.quiz?.length || 0, flashcards: c.flashcards?.length || 0, error: c.error || null, progress: c.progress || null, by: c.by || null });
  cmd('wow.course.make', (d) => courses.make({ noteId: d.noteId, url: d.url, lang: d.lang }));
  cmd('wow.course.list', () => ({ courses: courseStore.list().map(courseSummary) }));
  cmd('wow.course.get', (d) => {
    const c = courseStore.get(d.id);
    if (!c) throw new WowError('not_found', 'no such course');
    if (d.format === 'md') return { name: `${(c.title || 'course').replace(/[^\w-]+/g, '-').slice(0, 60)}.md`, text: courseMarkdown(c, d.labels || {}) };
    return { course: c };
  });
  cmd('wow.course.remove', (d) => { courses.cancel(d.id); return { removed: courseStore.remove(d.id) }; });
  cmd('wow.course.cancel', (d) => ({ cancelled: courses.cancel(d.id) }));

  /* ---------- sketch and camera ---------- */
  cmd('wow.sketch.read', (d) => sketch.read({ image: d.image }));
  cmd('wow.sketch.build', async (d) => refusal(await sketch.build({ spec: d.spec, lang: lang(d.lang), labels: d.labels && typeof d.labels === 'object' ? d.labels : {}, crew: d.crew !== false })));
  cmd('wow.camera.explain', async (d) => refusal(await camera.explain({ image: d.image, question: d.question, lang: lang(d.lang) })));

  /* ---------- time machine ---------- */
  cmd('wow.tm.status', () => tm.status());
  cmd('wow.tm.enable', (d) => tm.enable(d));
  cmd('wow.tm.disable', () => tm.disable());
  cmd('wow.tm.configure', (d) => tm.configure(d));
  cmd('wow.tm.pause', (d) => tm.pause(d.minutes));
  cmd('wow.tm.resume', () => tm.resume());
  cmd('wow.tm.snap', async () => { const r = await tm.snap(); if (r.indexed) await r.indexed; return { id: r.id || null, skipped: r.skipped || null }; });
  cmd('wow.tm.ingest', async (d) => { const r = await tm.ingest({ png: d.png, app: d.app, title: d.title }); await r.indexed; return { id: r.id }; });
  cmd('wow.tm.search', (d) => tm.search(d));
  cmd('wow.tm.timeline', (d) => tm.timeline(d));
  cmd('wow.tm.moment', (d) => tm.moment(String(d.id || '')));
  cmd('wow.tm.remove', (d) => tm.remove(d));
  cmd('wow.tm.erase', (d) => { if (d.yes !== true) throw new WowError('bad_request', 'erasing needs yes: true'); return tm.eraseAll(); });
  route('GET', '/api/wow/tm/shot', async (req, res, url) => {
    const png = await tm.picture(url.searchParams.get('id'));
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(png);
  });

  /* ---------- your own voice ---------- */
  cmd('wow.voice.status', () => myvoice.status());
  cmd('wow.voice.start', (d) => myvoice.start({ lang: lang(d.lang), name: d.name }));
  cmd('wow.voice.install', (d) => { const p = clone.install({ yes: d.yes === true }); p.catch(() => {}); return { installing: true, ...clone.status() }; });
  cmd('wow.voice.uninstall', () => clone.remove());
  cmd('wow.voice.remove', async () => { await myvoice.micRemove().catch(() => {}); return myvoice.remove(); });
  cmd('wow.voice.say', async (d) => refusal(await myvoice.say({ text: d.text, from: lang(d.from), to: lang(d.to) })));
  cmd('wow.voice.mic.setup', () => myvoice.micSetup());
  cmd('wow.voice.mic.remove', () => myvoice.micRemove());
  route('POST', '/api/wow/voice/consent', async (req, res, url) => {
    sendJson(res, 200, await myvoice.consent({ nonce: url.searchParams.get('nonce'), wav: await readBody(req, 8 * 1024 * 1024) }));
  });
  route('POST', '/api/wow/voice/say', async (req, res, url) => {
    sendJson(res, 200, refusal(await myvoice.say({ wav: await readBody(req, 8 * 1024 * 1024), from: lang(url.searchParams.get('from')), to: lang(url.searchParams.get('to')) })));
  });
  route('GET', '/api/wow/voice/audio', (req, res, url) => {
    const f = myvoice.audioFile(url.searchParams.get('id'));
    if (!f) throw new WowError('not_found', 'no such audio');
    sendFile(res, f, 'audio/wav');
  });

  /* ---------- talking face ---------- */
  cmd('wow.avatar.track', async (d) => {
    if (!voice) throw new WowError('needs_install', 'the local voice is not part of this app', { what: 'voice' });
    const text = str(d.text, 500).trim();
    if (!text) throw new WowError('bad_request', 'nothing to say');
    const w = readWav(await voice.speak({ text, lang: lang(d.lang) }));
    const fps = 30;
    const env = envelope(w.samples, w.rate, fps);
    const peak = Math.max(1e-6, ...env);
    const mouth = env.map((v) => Math.round(Math.min(1, v / (peak * 0.7)) * 100) / 100);
    fs.mkdirSync(avatarDir, { recursive: true });
    for (const f of fs.readdirSync(avatarDir).sort().slice(0, -10)) fs.rmSync(path.join(avatarDir, f), { force: true });
    const audioId = `av_${Date.now().toString(36)}`;
    fs.writeFileSync(path.join(avatarDir, `${audioId}.wav`), writeWav(resample(w.samples, w.rate, 22050), 22050));
    return { audioId, fps, seconds: Math.round(w.seconds * 100) / 100, mouth };
  });
  route('GET', '/api/wow/avatar/audio', (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    if (!/^av_[a-z0-9]{4,20}$/.test(id)) throw new WowError('not_found', 'no such audio');
    sendFile(res, path.join(avatarDir, `${id}.wav`), 'audio/wav');
  });

  /* ---------- airplane mode ---------- */
  cmd('wow.airplane.status', () => airplane.status());
  cmd('wow.airplane.set', (d) => airplane.set(d.on === true));
  cmd('wow.airplane.check', (d) => airplane.check({ only: Array.isArray(d.only) ? d.only : undefined, checks: checksFor(lang(d.lang)) }));
  cmd('wow.airplane.prepare', async (d) => {
    if (d.yes !== true) throw new WowError('bad_request', 'downloads need yes: true');
    if (airplane.status().on) throw new WowError('conflict', 'turn airplane mode off to download');
    const l = lang(d.lang);
    const started = [];
    const failed = [];
    const step = async (what, fn) => { try { const r = await fn(); if (r !== false) started.push(what); } catch (err) { failed.push({ what, message: str(err.message, 200) }); } };
    if (!hasModel()) await step('model', async () => { const a = await run('models.analyze', {}); const id = a?.recommended?.id || a?.recommended || a?.pick?.id; if (!id) return false; await run('models.install', { id, yes: true }); return true; });
    if (voice) {
      const st = await voice.status();
      const ids = [];
      if (!st.stt.ready) {
        if (!st.stt.runtime && !st.stt.system) { const rt = (st.stt.runtimes || []).find((r) => !r.gpu); if (rt && !rt.installed) ids.push(rt.id); }
        const m = (st.stt.models || []).find((x) => x.recommended) || (st.stt.models || []).find((x) => x.id === 'base');
        if (m && !m.installed) ids.push(m.id);
      }
      if (st.tts.runtime && !st.tts.runtime.installed) ids.push(st.tts.runtime.id);
      const v = st.tts.recommended?.[l]?.voice;
      if (v && !(st.tts.voices || []).find((x) => x.id === v)?.installed) ids.push(v);
      for (const id of ids) await step(`voice:${id}`, () => run('voice.consent', { id, yes: true }));
    }
    await step('image', async () => { const s = await run('image.status', {}); const m = (s.models || []).find((x) => x.selected) || (s.models || []).find((x) => x.recommended); if (s.runtime?.installed && m?.installed) return false; await run('image.install', { id: m?.id, yes: true }); return true; });
    await step('wiki', async () => {
      const st = await run('knowledge.state', {});
      if ((st.packs || []).length) return false;
      const cat = await run('knowledge.catalog', { lang: l, category: 'wikipedia', count: 20 });
      const all = (cat.items || []).flatMap((it) => (it.flavours || []).map((f) => ({ ...f, title: it.title, lang: it.lang }))).filter((f) => f.fits && f.meta4);
      const pick = all.sort((a, b) => a.size - b.size)[0];
      if (!pick) return false;
      await run('knowledge.download', { url: pick.meta4, title: pick.title, category: 'wikipedia', lang: pick.lang, flavour: pick.flavour });
      return true;
    });
    return { started, failed };
  });

  return {
    podcasts, courses, sketch, camera, tm, clone, myvoice, airplane,
    close() { tm.close(); }
  };
}
