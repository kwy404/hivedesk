// Smoke stage "videostudio": the video editor's engine in the packaged app. It makes sure ffmpeg is there
// (the same on-demand download as the video maker), puts two generated pictures and two generated tones
// (ffmpeg lavfi, one with a silent gap) in the media bin, builds a project (two pictures with a cross fade
// and a zoom, a title, a sound track), saves and opens it again, exports it with the Instagram Reels preset
// (a 16:9 project reframed to 9:16) and the YouTube preset, and checks each MP4: its boxes (checkMp4), its
// length and frame size read from the file itself (mvhd and tkhd boxes) and by the engine's ffmpeg probe.
// Then it removes the silence from the tone with the gap and checks the clip, the project and a rendered
// draft all got shorter. Also a cover picture (JPEG) and the post texts per network.
import fs from 'node:fs';
import path from 'node:path';
import { makePng, checkMp4 } from '../lib/validate.mjs';

/** Length (s) and the first video track's size from an MP4's moov box. */
export function mp4Info(buf) {
  const out = { duration: null, width: null, height: null, tracks: 0 };
  const walk = (start, end, depth) => {
    let p = start;
    while (p + 8 <= end) {
      let size = buf.readUInt32BE(p);
      const type = buf.toString('latin1', p + 4, p + 8);
      let head = 8;
      if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; } else if (size === 0) size = end - p;
      if (size < head || p + size > end) return;
      const body = p + head;
      if (type === 'moov' || type === 'trak') { if (type === 'trak') out.tracks++; walk(body, p + size, depth + 1); }
      if (type === 'mvhd') {
        const v = buf[body];
        const scale = v === 1 ? buf.readUInt32BE(body + 20) : buf.readUInt32BE(body + 12);
        const dur = v === 1 ? Number(buf.readBigUInt64BE(body + 24)) : buf.readUInt32BE(body + 16);
        if (scale) out.duration = Math.round((dur / scale) * 1000) / 1000;
      }
      if (type === 'tkhd' && out.width === null) {
        const v = buf[body];
        const off = body + (v === 1 ? 88 : 76);
        const w = buf.readUInt32BE(off) / 65536, h = buf.readUInt32BE(off + 4) / 65536;
        if (w && h) { out.width = w; out.height = h; }
      }
      p += size;
    }
  };
  walk(0, buf.length, 0);
  return out;
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'videostudio');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const deadline = Date.now() + 25 * 60 * 1000;
  const left = () => Math.max(1000, deadline - Date.now());

  // 1. ffmpeg (installed by the video stage before, or downloaded here)
  let st = await cmd('studio.status', {});
  detail.ffmpeg = { installed: !!st.ffmpeg?.installed };
  if (!st.ffmpeg?.installed) {
    if (!st.ffmpeg?.available) fail(`no ffmpeg build for ${process.platform}-${process.arch}`, detail);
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
    detail.ffmpeg.downloaded = true;
  }
  detail.caps = st.caps;
  const names = (st.presets || []).map((p) => p.id);
  for (const id of ['instagram_reels', 'instagram_feed_45', 'instagram_feed_11', 'instagram_stories', 'tiktok', 'youtube', 'youtube_shorts', 'x', 'linkedin', 'facebook_feed', 'whatsapp_status', 'pinterest', 'kwai']) {
    if (!names.includes(id)) fail(`the preset ${id} is missing`, { names });
  }
  const reelsPreset = st.presets.find((p) => p.id === 'instagram_reels');
  if (reelsPreset.aspect !== '9:16' || !reelsPreset.safe) fail('the Reels preset is not 9:16 with a safe zone', reelsPreset);

  // 2. media: two pictures, a tone, a tone with a silent gap from 1.5 s to 3.5 s
  const add = async (data, what) => {
    const m = await cmd('studio.media.add', data, 180000);
    if (m?.needsInstall) fail(`studio.media.add (${what}) says ${m.what} is not installed`, m);
    if (!m?.id) fail(`studio.media.add (${what}) gave no media`, m);
    return m;
  };
  const img1 = await add({ name: 'red-blue.png', bytes: makePng(640, 360).toString('base64') }, 'picture 1');
  const img2 = await add({ name: 'green-yellow.png', bytes: makePng(480, 360, [40, 180, 60], [230, 210, 40]).toString('base64') }, 'picture 2');
  const tone = await add({ generate: { kind: 'tone', seconds: 5, frequency: 440 } }, 'tone');
  const gapTone = await add({ generate: { kind: 'tone', seconds: 5, frequency: 660, gaps: [{ s: 1.5, e: 3.5 }] } }, 'tone with a gap');
  detail.media = { img1: [img1.kind, img1.width, img1.height], img2: [img2.kind, img2.width, img2.height], tone: [tone.kind, tone.duration], gapTone: [gapTone.kind, gapTone.duration] };
  if (img1.kind !== 'image' || img1.width !== 640 || img1.height !== 360) fail('picture 1 was not read as a 640x360 picture', img1);
  if (tone.kind !== 'audio' || Math.abs(tone.duration - 5) > 0.1) fail('the tone is not a 5 s sound', tone);
  const list = await cmd('studio.media.list', {});
  if ([img1, img2, tone, gapTone].some((m) => !list.items.some((x) => x.id === m.id))) fail('the media bin does not list every file', { count: list.items.length });

  // 3. the project: 16:9, two pictures with a cross fade and a zoom, a title, the tone under it all
  let { project } = await cmd('studio.project.new', { preset: 'youtube', name: 'Smoke studio' });
  const T = Object.fromEntries(project.tracks.map((t) => [t.kind, t.id]));
  if (!T.video || !T.text || !T.audio) fail('a new project lacks the video, text or audio track', project.tracks);
  project.clips.push(
    { kind: 'image', track: T.video, media: img1.id, start: 0, in: 0, out: 2.5, keyframes: { scale: [{ t: 0, v: 1 }, { t: 2.5, v: 1.2, ease: 'ease' }] }, color: { saturation: 1.2, temperature: 20 } },
    { kind: 'image', track: T.video, media: img2.id, start: 2.5, in: 0, out: 2.5, transition: { type: 'fade', duration: 0.5 } },
    { kind: 'text', track: T.text, start: 0.2, in: 0, out: 2, text: { value: 'Teste do editor', anim: 'pop', y: 0.3, box: true } },
    { kind: 'audio', track: T.audio, media: tone.id, start: 0, in: 0, out: 5, volume: 0.5, fadeOut: 0.5 });
  const saved = await cmd('studio.project.save', { project });
  project = (await cmd('studio.project.open', { id: saved.id })).project;
  if (project.clips.length !== 4) fail(`the saved project came back with ${project.clips.length} clips, not 4`);
  detail.project = { id: saved.id, clips: project.clips.length };

  // 4. exports: Reels (reframed to 9:16) and YouTube (16:9)
  const exportOne = async (preset, expect) => {
    const t0 = Date.now();
    const e = await cmd('studio.export', { id: saved.id, preset, format: 'mp4', reframe: 'blur' }, 120000);
    if (e?.needsInstall) fail(`studio.export says ${e.what} is not installed`, e);
    if (!e?.jobId) fail(`studio.export ${preset} gave no job`, e);
    const res = await client.waitFor({
      label: `export ${preset}`, ms: left(), pollMs: 5000,
      test: (type, d) => {
        if (d.jobId !== e.jobId) return null;
        if (type === 'studio.error') throw new Error(`the ${preset} export failed: ${d.code} ${d.message}`);
        return type === 'studio.done' ? d.result : null;
      },
      poll: async () => {
        const s = await cmd('studio.status', {});
        if (s.queue?.running?.jobId === e.jobId || s.queue?.waiting) return null;
        const items = (await cmd('studio.exports', {})).items || [];
        return items.find((x) => x.createdAt && Date.parse(x.createdAt) >= t0 - 1000 && x.preset === preset) || null;
      }
    });
    const { bytes } = await client.getBytes(`/api/studio/export?id=${encodeURIComponent(res.id)}`);
    const buf = Buffer.from(bytes);
    fs.writeFileSync(path.join(dir, `${preset}.mp4`), buf);
    const v = checkMp4(buf);
    const info = mp4Info(buf);
    const probe = await cmd('studio.export.probe', { id: res.id });
    const d = { ms: Date.now() - t0, estimate: e.estimate, warnings: (e.warnings || []).map((w) => w.code), mp4: v, info, probe: { duration: probe.duration, width: probe.width, height: probe.height, hasAudio: probe.hasAudio } };
    detail[preset] = d;
    if (!v.ok) fail(`${preset}: the MP4 is broken: ${v.error}`, d);
    if (info.width !== expect.width || info.height !== expect.height) fail(`${preset}: the MP4 is ${info.width}x${info.height}, not ${expect.width}x${expect.height}`, d);
    if (probe.width !== expect.width || probe.height !== expect.height) fail(`${preset}: ffmpeg reads ${probe.width}x${probe.height}`, d);
    for (const x of [info.duration, probe.duration]) if (!(Math.abs(x - 5) < 0.25)) fail(`${preset}: the video lasts ${x} s, not 5`, d);
    if (!probe.hasAudio) fail(`${preset}: the video has no sound track`, d);
    log(`videostudio ${preset}: ${info.width}x${info.height} ${info.duration}s ${buf.length} bytes in ${(d.ms / 1000).toFixed(1)} s (estimate ${e.estimate?.seconds} s)`);
    return res;
  };
  const reels = await exportOne('instagram_reels', { width: 1080, height: 1920 });
  if (!detail.instagram_reels.warnings.includes('reframe')) fail('the Reels export of a 16:9 project did not warn that it is reframed', detail.instagram_reels);
  await exportOne('youtube', { width: 1920, height: 1080 });

  // 5. silence removal on the tone with a 2 s gap
  let sp = (await cmd('studio.project.new', { preset: 'youtube', name: 'Smoke silence' })).project;
  const aud = sp.tracks.find((t) => t.kind === 'audio').id;
  sp.clips.push({ id: 'clp_gaptone1', kind: 'audio', track: aud, media: gapTone.id, start: 0, in: 0, out: 5 });
  sp.clips.push({ kind: 'color', track: sp.tracks.find((t) => t.kind === 'video').id, start: 0, in: 0, out: 5, fill: '#224466' });
  const sil = await cmd('studio.silences', { project: sp, clipId: 'clp_gaptone1', min: 0.5, pad: 0.1 }, 180000);
  if (!sil?.project) fail('studio.silences gave no project', sil);
  const parts = sil.project.clips.filter((c) => c.media === gapTone.id);
  const kept = parts.reduce((n, c) => n + (c.out - c.in), 0);
  detail.silence = { removed: sil.removed, cuts: sil.cuts, parts: parts.map((c) => [c.start, c.in, c.out]), kept, silences: sil.silences };
  if (!(sil.removed > 1.5 && sil.removed < 2.1)) fail(`removing the silence took out ${sil.removed} s, about 1.8 s expected`, detail.silence);
  if (parts.length !== 2 || !(kept < 3.5)) fail('the tone was not cut in two shorter parts', detail.silence);
  // render the cut sound as a draft: the file is shorter than 5 s (the color matte still lasts 5 s, so drop it)
  sil.project.clips = sil.project.clips.filter((c) => c.kind !== 'color');
  const draft = await cmd('studio.export', { project: sil.project, preset: 'draft', format: 'mp4' });
  const dres = await client.waitFor({
    label: 'draft export', ms: left(), pollMs: 5000,
    test: (type, d) => { if (d.jobId !== draft.jobId) return null; if (type === 'studio.error') throw new Error(`the draft failed: ${d.message}`); return type === 'studio.done' ? d.result : null; },
    poll: async () => { const s = await cmd('studio.status', {}); return s.queue?.running?.jobId === draft.jobId || s.queue?.waiting ? null : ((await cmd('studio.exports', {})).items || []).find((x) => x.preset === 'draft') || null; }
  });
  const dp = await cmd('studio.export.probe', { id: dres.id });
  detail.silence.renderedSeconds = dp.duration;
  if (!(dp.duration < 3.6 && dp.duration > 2.6)) fail(`the video without the silence lasts ${dp.duration} s, about 3.2 s expected`, detail.silence);

  // 6. a cover picture with a title and the post texts per network
  const cover = await cmd('studio.cover', { id: saved.id, t: 1, title: 'Capa de teste', preset: 'youtube' }, 180000);
  if (!cover?.id) fail('studio.cover gave no picture', cover);
  const { bytes: jpg } = await client.getBytes(`/api/studio/export?id=${encodeURIComponent(cover.id)}`);
  const jb = Buffer.from(jpg);
  fs.writeFileSync(path.join(dir, 'cover.jpg'), jb);
  if (jb[0] !== 0xff || jb[1] !== 0xd8 || jb.length < 2000) fail('the cover is not a JPEG picture', { bytes: jb.length });
  detail.cover = { width: cover.width, height: cover.height, bytes: jb.length };
  const posts = await cmd('studio.social', { id: saved.id, networks: ['instagram', 'tiktok', 'youtube', 'x'], lang: 'pt-BR' }, 300000);
  if (!posts?.posts?.instagram || !posts.posts.x) fail('studio.social gave no posts', posts);
  if (posts.posts.x.caption.length + posts.posts.x.hashtags.join(' ').length > 280) fail('the X post is longer than 280 characters', posts.posts.x);
  detail.social = { source: posts.source, x: posts.posts.x };

  await cmd('studio.project.remove', { id: saved.id });
  void reels;
  return { ok: true, detail };
}
