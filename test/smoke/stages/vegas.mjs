// Smoke stage "vegas": the video editor's pro core in the packaged app (owner's test: build a 3-track project with a
// transition, a keyframed title and a color effect, render it, assert a valid MP4 with the right length and size).
// ffmpeg comes from the same on-demand download as the other video stages. The project (16:9) has three tracks:
//   video  a red picture 0 to 3 s with the HSL color effect at saturation 0 (it must come out gray), then a green
//          picture 3 to 6 s that comes in with the circle open transition (0.8 s);
//   text   a white title 0.5 to 4.5 s whose opacity (ease), position (bezier) and size (ease out) are keyframed;
//   audio  a 6 s tone with a fade out.
// It is saved and opened again (tracks, keyframes, transition and effect kept), rendered with a custom 1280x720
// 30 fps preset, and the MP4 is checked: boxes (checkMp4), 6 s and 1280x720 read from the file (mp4Info) and by the
// engine's ffmpeg probe, a sound track, no "text unavailable" warning. With Chrome, frames of the MP4 are read back:
// gray at 1 s (the effect), the title invisible at 0.55 s and visible at 2.5 s (the opacity keyframes), the green
// clip in the middle and the gray clip in the corner at 3.4 s (the transition halfway), green at 5 s.
import fs from 'node:fs';
import path from 'node:path';
import { makePng, checkMp4 } from '../lib/validate.mjs';
import { openPage } from '../lib/stage.mjs';
import { ensureFfmpeg } from '../lib/wow.mjs';
import { studioExport, pageFrames, isGray } from '../lib/studios.mjs';
import { mp4Info } from './videostudio.mjs';

export const TITLE_KEYS = {
  opacity: [{ t: 0, v: 0, ease: 'ease' }, { t: 1.2, v: 1 }],
  x: [{ t: 0, v: -0.15, ease: 'bezier', b: [0.2, 0, 0.2, 1] }, { t: 1.5, v: 0 }],
  scale: [{ t: 0, v: 0.6, ease: 'easeout' }, { t: 1.5, v: 1 }]
};

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, d) => { const e = ctx.fail ? ctx.fail(msg, d) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'vegas');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const cmd = (type, data = {}, ms = 180000) => client.command(type, data, { timeoutMs: ms });

  const ff = await ensureFfmpeg(ctx, log);
  if (!ff.installed) return { skipped: true, detail: { reason: ff.reason || 'ffmpeg is not installed' } };
  const add = async (data, what) => {
    const m = await cmd('studio.media.add', data);
    if (!m?.id) fail(`studio.media.add (${what}) gave no media`, m);
    return m;
  };
  const red = await add({ name: 'red.png', bytes: makePng(640, 360, [225, 40, 40], [205, 30, 30]).toString('base64') }, 'red picture');
  const green = await add({ name: 'green.png', bytes: makePng(640, 360, [40, 175, 70], [30, 160, 60]).toString('base64') }, 'green picture');
  const tone = await add({ generate: { kind: 'tone', seconds: 6, frequency: 330 } }, 'tone');

  let { project } = await cmd('studio.project.new', { preset: 'youtube', name: 'Smoke Vegas' });
  const T = Object.fromEntries(project.tracks.map((t) => [t.kind, t.id]));
  if (project.tracks.length !== 3 || !T.video || !T.text || !T.audio) fail('a new project does not have the video, text and audio tracks', project.tracks);
  project.clips.push(
    { kind: 'image', track: T.video, media: red.id, start: 0, in: 0, out: 3, fx: { hsl: { hue: 0, saturation: 0, lightness: 0 } } },
    { kind: 'image', track: T.video, media: green.id, start: 3, in: 0, out: 3, transition: { type: 'circleopen', duration: 0.8 } },
    { kind: 'text', track: T.text, start: 0.5, in: 0, out: 4, text: { value: 'HIVEDESK', size: 0.12, color: '#ffffff', y: 0.2, anim: 'none', box: false }, keyframes: TITLE_KEYS },
    { kind: 'audio', track: T.audio, media: tone.id, start: 0, in: 0, out: 6, volume: 0.6, fadeOut: 1 });
  const saved = await cmd('studio.project.save', { project });
  project = (await cmd('studio.project.open', { id: saved.id })).project;
  const title = project.clips.find((c) => c.kind === 'text');
  const clipB = project.clips.find((c) => c.media === green.id);
  const clipA = project.clips.find((c) => c.media === red.id);
  detail.project = { id: saved.id, tracks: project.tracks.map((t) => t.kind), clips: project.clips.length, titleKeys: Object.fromEntries(Object.entries(title?.keyframes || {}).map(([k, v]) => [k, v.length])), transition: clipB?.transition, fx: clipA?.fx?.hsl };
  if (project.clips.length !== 4) fail(`the project came back with ${project.clips.length} clips, not 4`, detail.project);
  for (const k of Object.keys(TITLE_KEYS)) if (title?.keyframes?.[k]?.length !== 2) fail(`the title lost its ${k} keyframes`, detail.project);
  if (title.keyframes.x[0].ease !== 'bezier' || title.keyframes.x[0].b?.length !== 4) fail('the bezier curve of the title was not kept', title.keyframes.x);
  if (clipB?.transition?.type !== 'circleopen') fail('the transition was not kept', detail.project);
  if (clipA?.fx?.hsl?.saturation !== 0) fail('the color effect was not kept', detail.project);

  const ex = await studioExport(ctx, { id: saved.id, preset: 'custom', custom: { width: 1280, height: 720, fps: 30 }, format: 'mp4' }, { label: 'Vegas render' });
  fs.writeFileSync(path.join(dir, 'vegas.mp4'), ex.buf);
  const v = checkMp4(ex.buf);
  const info = mp4Info(ex.buf);
  const probe = await cmd('studio.export.probe', { id: ex.result.id });
  detail.render = { ms: ex.ms, warnings: [...(ex.start.warnings || []).map((w) => w.code || w), ...(ex.result.warnings || [])], mp4: v, info, probe: { duration: probe.duration, width: probe.width, height: probe.height, hasAudio: probe.hasAudio } };
  if (!v.ok) fail(`the MP4 is broken: ${v.error}`, detail.render);
  if (info.width !== 1280 || info.height !== 720) fail(`the MP4 is ${info.width}x${info.height}, not 1280x720`, detail.render);
  if (probe.width !== 1280 || probe.height !== 720) fail(`ffmpeg reads ${probe.width}x${probe.height}`, detail.render);
  for (const x of [info.duration, probe.duration]) if (!(Math.abs(x - 6) < 0.25)) fail(`the video lasts ${x} s, not 6`, detail.render);
  if (!probe.hasAudio) fail('the video has no sound track', detail.render);
  if (detail.render.warnings.includes('text_unavailable')) fail('the render had no font for the title', detail.render);

  // the frames, as a person sees them in the player
  const { page, why } = await openPage(ctx);
  if (!page) detail.frames = { notChecked: why };
  else {
    const probes = [{ x: 0.45, y: 0.5, w: 0.1, h: 0.1 }, { x: 0.02, y: 0.86, w: 0.06, h: 0.1 }];
    const f = await pageFrames(page, `/api/studio/export?id=${encodeURIComponent(ex.result.id)}`, [0.55, 1, 2.5, 3.4, 5], { probes, bands: [{ y0: 0.12, y1: 0.28 }] });
    if (f.error) detail.frames = { notChecked: f.error };
    else {
      const at = Object.fromEntries(f.frames.map((x) => [x.t, x]));
      detail.frames = f.frames.map((x) => ({ t: x.t, at: x.at, center: x.probes[0], corner: x.probes[1], title: x.bands[0] }));
      const greenish = ([r, g, b]) => g > r + 50 && g > b + 40;
      if (!isGray(at[1].probes[0])) fail(`at 1 s the red clip with saturation 0 is ${at[1].probes[0]}, not gray`, detail.frames);
      if (!(at[2.5].bands[0] > 0.004)) fail(`at 2.5 s the title is not visible (${at[2.5].bands[0]} of the band is white)`, detail.frames);
      if (!(at[0.55].bands[0] < at[2.5].bands[0] / 8)) fail(`at 0.55 s the title should still be transparent (${at[0.55].bands[0]} vs ${at[2.5].bands[0]})`, detail.frames);
      if (!greenish(at[3.4].probes[0]) || !isGray(at[3.4].probes[1])) fail(`at 3.4 s the circle transition is not halfway (center ${at[3.4].probes[0]}, corner ${at[3.4].probes[1]})`, detail.frames);
      if (!greenish(at[5].probes[0]) || !greenish(at[5].probes[1])) fail(`at 5 s the frame is not the green clip (${at[5].probes[0]})`, detail.frames);
    }
  }
  await cmd('studio.project.remove', { id: saved.id }).catch(() => {});
  log(`vegas: ${info.width}x${info.height} ${info.duration} s ${ex.buf.length} bytes in ${(ex.ms / 1000).toFixed(1)} s; frames ${detail.frames?.notChecked ? `not checked (${detail.frames.notChecked})` : 'checked'}`);
  return { ok: true, detail };
}
