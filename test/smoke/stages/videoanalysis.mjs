// Smoke stage "videoanalysis": the video editor's analysis and editing by prompt in the packaged app. It makes
// sure ffmpeg is there (as the videostudio stage does), has the engine's ffmpeg make a 9 s test video of three
// plain color shots (red, green, blue, 3 s each, so exactly 2 hard cuts at 3 s and 6 s and 3 shots) over a tone
// with two silent gaps (1.2 to 2.4 s and 6.6 to 7.8 s), puts it on a 16:9 timeline and checks:
//   studio.analyze      3 shots with the cuts at 3 s and 6 s (within 0.2 s), the two silences (within 0.3 s),
//                       shot and best moment markers on the project;
//   studio.edit.prompt  "corta os silencios e deixa so os melhores 6 segundos" applies removeSilences and
//                       keepBest and the project gets shorter (at most 6.1 s);
//   studio.export       the edited project with the Instagram Reels preset: an MP4 (checkMp4) of 1080x1920 shorter
//                       than the 9 s source, read from the file (mp4Info) and by ffmpeg;
//   studio.broll        a picture over the video, or { brollSkipped: reason } only when studio.status says the
//                       picture engine cannot run (then the command must answer needsInstall image).
import fs from 'node:fs';
import path from 'node:path';
import { checkMp4 } from '../lib/validate.mjs';
import { mp4Info } from './videostudio.mjs';

export const SHOTS = { colors: ['#c83232', '#32a050', '#3040c8'], shot: 3, gaps: [{ s: 1.2, e: 2.4 }, { s: 6.6, e: 7.8 }] };
export const PROMPT = 'corta os silencios e deixa so os melhores 6 segundos';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'videoanalysis');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { ms: {} };
  const cmd = (type, data, ms = 300000) => client.command(type, data, { timeoutMs: ms });
  const deadline = Date.now() + 25 * 60 * 1000;
  const left = () => Math.max(1000, deadline - Date.now());
  const timed = async (name, fn) => { const t0 = Date.now(); try { return await fn(); } finally { detail.ms[name] = Date.now() - t0; } };

  // 1. ffmpeg
  let st = await cmd('studio.status', {});
  if (!st.ffmpeg?.installed) {
    if (!st.ffmpeg?.available) fail(`no ffmpeg build for ${process.platform}-${process.arch}`, st.ffmpeg);
    const inst = await cmd('studio.install', { yes: true });
    if (!inst.installed) {
      await client.waitFor({
        label: 'ffmpeg download', ms: left(), pollMs: 5000,
        test: (type, d) => {
          if (type !== 'video.download' || d.id !== 'ffmpeg') return null;
          if (d.error) throw new Error(`the ffmpeg download failed: ${d.code || ''} ${d.error}`);
          return d.done ? 'frame' : null;
        },
        poll: async () => ((await cmd('studio.status', {})).ffmpeg?.installed ? 'poll' : null)
      });
    }
    st = await cmd('studio.status', {});
    if (!st.ffmpeg?.installed) fail('ffmpeg is still not installed after the download', st.ffmpeg);
  }
  detail.caps = { scdet: st.caps?.scdet, ebur128: st.caps?.ebur128, h264: st.caps?.h264 };

  // 2. the test video: 3 shots, 2 cuts, 2 silent gaps
  const media = await timed('generate', () => cmd('studio.media.add', { generate: { kind: 'shots', ...SHOTS, frequency: 440 } }));
  if (media?.needsInstall) fail(`studio.media.add says ${media.what} is not installed`, media);
  if (media?.kind !== 'video' || !media.hasAudio || Math.abs(media.duration - 9) > 0.2) fail('the test video is not a 9 s video with sound', media);
  let { project } = await cmd('studio.project.new', { preset: 'youtube', name: 'Smoke analysis' });
  const vt = project.tracks.find((t) => t.kind === 'video').id;
  project.clips.push({ id: 'clp_shots001', kind: 'video', track: vt, media: media.id, start: 0, in: 0, out: 9 });

  // 3. analysis
  const an = await timed('analyze', () => cmd('studio.analyze', { project, clipId: 'clp_shots001' }));
  if (!an?.timeline) fail('studio.analyze gave no analysis', an);
  const tl = an.timeline;
  detail.analyze = { shots: tl.shots, silences: tl.silences, bpm: an.analysis.bpm, beats: tl.beats.length, highlights: tl.highlights, speakers: tl.speakers.voices, integrated: an.analysis.integrated, notes: an.analysis.notes, markers: an.project.markers };
  if (tl.shots.length !== 3) fail(`studio.analyze found ${tl.shots.length} shots, 3 expected`, detail.analyze);
  if (Math.abs(tl.shots[1].s - 3) > 0.2 || Math.abs(tl.shots[2].s - 6) > 0.2) fail('the cuts are not at 3 s and 6 s', detail.analyze);
  if (tl.silences.length !== 2) fail(`studio.analyze found ${tl.silences.length} silences, 2 expected`, detail.analyze);
  SHOTS.gaps.forEach((g, i) => { if (Math.abs(tl.silences[i].s - g.s) > 0.3 || Math.abs(tl.silences[i].e - g.e) > 0.3) fail(`silence ${i + 1} is not at ${g.s} to ${g.e} s`, detail.analyze); });
  if (!an.project.markers.some((m) => m.label.startsWith('shot')) || !an.project.markers.some((m) => m.label.startsWith('best'))) fail('the project has no shot or best moment markers', detail.analyze);
  log(`videoanalysis: ${tl.shots.length} shots, ${tl.silences.length} silences, ${an.analysis.integrated} LUFS in ${detail.ms.analyze} ms`);

  // 4. edit by prompt
  const ed = await timed('edit', () => cmd('studio.edit.prompt', { project: an.project, clipId: 'clp_shots001', prompt: PROMPT, lang: 'pt-BR' }));
  if (!ed?.project) fail('studio.edit.prompt gave no project', ed);
  const ops = (ed.applied || []).map((x) => x.op);
  detail.edit = { plan: ed.plan, applied: ops, skipped: ed.skipped, seconds: ed.seconds, source: ed.source };
  if (!ops.includes('removeSilences') || !ops.includes('keepBest')) fail('the prompt did not remove the silences and keep the best part', detail.edit);
  if (!(ed.seconds > 2 && ed.seconds <= 6.1)) fail(`the edited project lasts ${ed.seconds} s, at most 6 s expected`, detail.edit);

  // 5. export 9:16
  const t0 = Date.now();
  const e = await cmd('studio.export', { project: ed.project, preset: 'instagram_reels', format: 'mp4', reframe: 'crop' });
  if (!e?.jobId) fail('studio.export gave no job', e);
  const res = await client.waitFor({
    label: 'export reels', ms: left(), pollMs: 5000,
    test: (type, d) => { if (d.jobId !== e.jobId) return null; if (type === 'studio.error') throw new Error(`the export failed: ${d.code} ${d.message}`); return type === 'studio.done' ? d.result : null; },
    poll: async () => { const s = await cmd('studio.status', {}); if (s.queue?.running?.jobId === e.jobId || s.queue?.waiting) return null; return ((await cmd('studio.exports', {})).items || []).find((x) => Date.parse(x.createdAt) >= t0 - 1000 && x.preset === 'instagram_reels') || null; }
  });
  detail.ms.export = Date.now() - t0;
  const buf = Buffer.from((await client.getBytes(`/api/studio/export?id=${encodeURIComponent(res.id)}`)).bytes);
  fs.writeFileSync(path.join(dir, 'reels.mp4'), buf);
  const v = checkMp4(buf), info = mp4Info(buf), probe = await cmd('studio.export.probe', { id: res.id });
  detail.export = { mp4: v.ok, info, probe: { duration: probe.duration, width: probe.width, height: probe.height } };
  if (!v.ok) fail(`the MP4 is broken: ${v.error}`, detail.export);
  if (info.width !== 1080 || info.height !== 1920 || probe.width !== 1080 || probe.height !== 1920) fail('the export is not 1080x1920', detail.export);
  for (const x of [info.duration, probe.duration]) if (!(x < 8.5 && Math.abs(x - ed.seconds) < 0.4)) fail(`the export lasts ${x} s, ${ed.seconds} s expected`, detail.export);
  log(`videoanalysis export: ${info.width}x${info.height} ${info.duration}s in ${detail.ms.export} ms`);

  // 6. b-roll
  // A Mac runner is a virtual machine whose graphics chip cannot make pictures: the app says so in plain words
  // (code virtual_gpu), which is the right answer there, so b-roll is recorded as skipped.
  let br;
  try { br = await timed('broll', () => cmd('studio.broll', { project: ed.project, prompt: 'a calm green forest seen from above', seconds: 2 }, 900000)); } catch (err) {
    if (!/virtual_gpu|virtual machine/.test(`${err.code || ''} ${err.engineMessage || ''} ${err.message}`)) throw err;
    br = { virtualGpu: true };
  }
  if (br?.virtualGpu) {
    detail.brollSkipped = 'virtual Mac GPU: the app says the graphics chip cannot make pictures';
  } else if (br?.needsInstall) {
    if (st.tools?.image) fail('studio.broll says the picture engine is missing but studio.status says it is ready', br);
    if (br.what !== 'image') fail('studio.broll asked for something other than the picture engine', br);
    detail.brollSkipped = 'the picture engine is not installed';
  } else {
    const pic = br?.project?.clips?.find((c) => c.id === br.clipId);
    if (!pic || pic.kind !== 'image') fail('studio.broll put no picture on the timeline', br);
    const top = br.project.tracks[0];
    if (pic.track !== top.id || top.kind !== 'video') fail('the b-roll picture is not on a video track above the video', { track: pic.track, tracks: br.project.tracks });
    detail.broll = { at: br.at, seconds: br.seconds, media: br.media?.id };
  }
  return { ok: true, detail };
}
