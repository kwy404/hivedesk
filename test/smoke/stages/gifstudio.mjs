// Smoke stage "gifstudio": the GIF studio in the packaged app, with the engine's ffmpeg (downloaded when missing,
// as the video stages do) and the app's own GIF code (src/gif/codec.js and frames.js, the files the window runs).
//   1. A generated short video clip becomes a GIF (gif.fromVideo): nine plain color shots of 1 s (the studio's
//      test video at 25 fps); 8 s from 0.1 s at 5 fps and 320 px wide -> exactly 40 frames, 320x180, every frame
//      200 ms, five frames per color in the shot order (the samples sit 0.1 s away from every cut).
//   2. Under a target size: a detailed clip (a zooming noise picture rendered by the video editor) becomes a GIF of
//      30 frames (2 s at 15 fps); then the window's size loop (firstTry / nextTry, every Nth frame, scale, colors,
//      encodeGif) fits it under Slack's 2 MB and 480 px, and under the Slack emoji's 128 KB and 128 px. Each result
//      is uploaded as the window does (/api/gif/upload) and must be within the limit with the frame count the
//      loop chose (everyNth) and the full play time kept.
//   3. Frame edits: the first GIF's frame 0 moved to the end, the five frames of the second color deleted, the last
//      frame given 500 ms; encoded, uploaded, read back: 35 frames, the right colors in the right order, 500 ms.
//   4. Exports of the edited GIF (gif.convert): an animated WebP (RIFF, VP8X animation flag, ANIM, ANMF frames),
//      an APNG (acTL before IDAT, one fcTL per frame, CRCs) and an MP4 (boxes, 320x180, about 7 s).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { appFile } from '../lib/stage.mjs';
import { ensureFfmpeg, postRaw } from '../lib/wow.mjs';
import { checkMp4, crc32 } from '../lib/validate.mjs';
import { checkGifHead, checkWebp, checkApng, studioExport } from '../lib/studios.mjs';
import { mp4Info } from './videostudio.mjs';

export const SHOT_COLORS = ['#d03030', '#30a050', '#3040d0', '#e0c020', '#20c0c0', '#c030c0', '#f08020', '#808080', '#f0f0f0'];
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A PNG of random 4x4 blocks (a picture that does not compress, so a GIF of it is big). */
export function noisePng(w, h, seed = 7) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 24; };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const blocks = [];
  for (let by = 0; by < Math.ceil(h / 4); by++) { blocks.push([]); for (let bx = 0; bx < Math.ceil(w / 4); bx++) blocks[by].push([rnd(), rnd(), rnd()]); }
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const c = blocks[y >> 2][x >> 2]; raw.set(c, y * (w * 3 + 1) + 1 + x * 3); }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Mean RGB of a decoded RGBA frame (every 7th pixel). */
export function meanRgb(rgba) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < rgba.length; i += 4 * 7) { r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n++; }
  return [r / n, g / n, b / n].map(Math.round);
}

/** Nearest neighbour scale of RGBA pixels (the window draws on a canvas; this is the same job in Node). */
function scaleRgba(px, w, h, nw, nh) {
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / nh));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 1, Math.floor(((x + 0.5) * w) / nw));
      const si = (sy * w + sx) * 4, di = (y * nw + x) * 4;
      out[di] = px[si]; out[di + 1] = px[si + 1]; out[di + 2] = px[si + 2]; out[di + 3] = px[si + 3];
    }
  }
  return out;
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, d) => { const e = ctx.fail ? ctx.fail(msg, d) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'gifstudio');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { ms: {} };
  const cmd = (type, data = {}, ms = 600000) => client.command(type, data, { timeoutMs: ms });
  const timed = async (name, fn) => { const t0 = Date.now(); try { return await fn(); } finally { detail.ms[name] = Date.now() - t0; } };
  const save = (name, buf) => fs.writeFileSync(path.join(dir, name), buf);
  const getFile = async (file) => Buffer.from((await client.getBytes(file.url)).bytes);

  const ff = await timed('ffmpeg', () => ensureFfmpeg(ctx, log));
  if (!ff.installed) return { skipped: true, detail: { ...detail, reason: ff.reason || 'ffmpeg is not installed' } };
  const st = await cmd('gif.status', {});
  detail.status = { ffmpeg: st.ffmpeg, formats: st.formats, targets: Object.keys(st.targets || {}) };
  if (!st.ffmpeg) fail('gif.status says ffmpeg is missing after the install', detail.status);
  for (const k of ['whatsapp', 'discord', 'slack', 'slackEmoji']) if (!st.targets?.[k]?.maxBytes) fail(`the size target ${k} is missing`, detail.status);

  const codec = await import(appFile(ctx, 'src/gif/codec.js'));
  const F = await import(appFile(ctx, 'src/gif/frames.js'));

  // 1. a generated clip of eight color shots -> a GIF with the right frame count
  const shots = await timed('shots', () => cmd('studio.media.add', { generate: { kind: 'shots', colors: SHOT_COLORS, shot: 1 } }));
  if (!shots?.id) fail('the test video was not made', shots);
  const clip = await timed('fromVideo', () => cmd('gif.fromVideo', { src: `/api/studio/media?id=${shots.id}`, start: 0.1, duration: 8, fps: 5, width: 320, name: 'smoke shots' }));
  if (clip?.needsInstall) fail(`gif.fromVideo says ${clip.what} is not installed`, clip);
  const gif1 = await getFile(clip.file);
  save('shots.gif', gif1);
  const head1 = checkGifHead(gif1);
  const dec1 = codec.decodeGif(gif1);
  const colorIdx = (rgba) => { const m = meanRgb(rgba); let bi = 0; SHOT_COLORS.forEach((c, i) => { if (dist(rgbOf(c), m) < dist(rgbOf(SHOT_COLORS[bi]), m)) bi = i; }); return bi; };
  const seq1 = dec1.frames.map((f) => colorIdx(f.rgba));
  detail.clip = { head: head1, frames: dec1.frames.length, delays: [...new Set(dec1.frames.map((f) => f.delay))], seq: seq1.join(''), file: { width: clip.file.width, height: clip.file.height, bytes: clip.file.bytes } };
  if (!head1.ok) fail(`the clip GIF is broken: ${head1.error}`, detail.clip);
  if (head1.width !== 320 || head1.height !== 180) fail(`the clip GIF is ${head1.width}x${head1.height}, not 320x180`, detail.clip);
  if (dec1.frames.length !== 40) fail(`the 8 s clip at 5 fps gave ${dec1.frames.length} frames, not 40`, detail.clip);
  if (detail.clip.delays.some((d) => Math.abs(d - 200) > 10)) fail('the clip GIF frames do not last 200 ms each', detail.clip);
  const want1 = SHOT_COLORS.slice(0, 8).map((_, i) => String(i).repeat(5)).join('');
  if (seq1.join('') !== want1) fail('the clip GIF frames are not the shots in order (five per color)', { got: seq1.join(''), want: want1 });

  // 2. a detailed clip -> a GIF, then fitted under target sizes as the window does
  const noise = await cmd('studio.media.add', { name: 'noise.png', bytes: noisePng(640, 360).toString('base64') }, 180000);
  let { project } = await cmd('studio.project.new', { preset: 'youtube', name: 'Smoke GIF source' });
  const vtr = project.tracks.find((t) => t.kind === 'video').id;
  project.clips.push({ kind: 'image', track: vtr, media: noise.id, start: 0, in: 0, out: 3, keyframes: { scale: [{ t: 0, v: 1 }, { t: 3, v: 1.4 }], rotation: [{ t: 0, v: 0 }, { t: 3, v: 6 }] } });
  const src = await timed('sourceRender', () => studioExport(ctx, { project, preset: 'custom', custom: { width: 640, height: 360, fps: 25 }, format: 'mp4' }, { label: 'GIF source render' }));
  const big = await timed('fromVideoBig', () => cmd('gif.fromVideo', { src: `/api/studio/export?id=${src.result.id}`, start: 0.5, duration: 2, fps: 15, width: 640, name: 'smoke noise' }));
  const gif2 = await getFile(big.file);
  save('noise.gif', gif2);
  const dec2 = codec.decodeGif(gif2);
  detail.big = { bytes: gif2.length, width: dec2.width, height: dec2.height, frames: dec2.frames.length };
  if (dec2.frames.length !== 30) fail(`the 2 s clip at 15 fps gave ${dec2.frames.length} frames, not 30`, detail.big);
  detail.targets = {};
  for (const target of ['slack', 'slackEmoji']) {
    const T = F.TARGETS[target];
    const info = { width: dec2.width, height: dec2.height, frames: dec2.frames };
    let tr = F.firstTry(target, info);
    let enc = null, tries = 0;
    const t0 = Date.now();
    for (;;) {
      tries++;
      const w = Math.max(2, Math.round((dec2.width * tr.scale) / 2) * 2), h = Math.max(2, Math.round((dec2.height * tr.scale) / 2) * 2);
      const keep = F.everyNth(dec2.frames.map((f, i) => ({ i, delay: f.delay })), tr.nth);
      const frames = keep.map((k) => ({ rgba: scaleRgba(dec2.frames[k.i].rgba, dec2.width, dec2.height, w, h), delay: k.delay }));
      enc = { bytes: Buffer.from(codec.encodeGif({ width: w, height: h, frames, colors: tr.colors, dither: tr.dither, loop: 0 })), w, h, frames: frames.length, ms: F.totalMs(frames) };
      const next = F.nextTry(target, tr, enc.bytes.length, info);
      if (!next || tries >= 8) break;
      tr = next;
    }
    const up = await postRaw(ctx, `/api/gif/upload?name=${encodeURIComponent(`smoke ${target}`)}&format=gif`, enc.bytes, 'application/octet-stream');
    if (up.status !== 200 || !up.json?.file) fail(`the ${target} GIF upload failed: HTTP ${up.status} ${up.text}`);
    const back = await getFile(up.json.file);
    const dec = codec.decodeGif(back);
    const d = { tries, try: tr, bytes: back.length, maxBytes: T.maxBytes, width: dec.width, height: dec.height, frames: dec.frames.length, expectFrames: enc.frames, playMs: F.totalMs(dec.frames), sourceMs: F.totalMs(dec2.frames), ms: Date.now() - t0 };
    detail.targets[target] = d;
    save(`${target}.gif`, back);
    if (back.length > T.maxBytes) fail(`the ${target} GIF is ${back.length} bytes, over the ${T.maxBytes} byte target`, d);
    if (Math.max(dec.width, dec.height) > T.maxSide) fail(`the ${target} GIF is ${dec.width}x${dec.height}, over ${T.maxSide} px`, d);
    if (dec.frames.length !== enc.frames) fail(`the ${target} GIF has ${dec.frames.length} frames, the size loop kept ${enc.frames}`, d);
    if (Math.abs(d.playMs - d.sourceMs) > 40) fail(`the ${target} GIF plays ${d.playMs} ms, the clip ${d.sourceMs} ms`, d);
    if (up.json.file.bytes !== back.length) fail('the uploaded GIF record has another size than its file', { record: up.json.file.bytes, file: back.length });
  }
  if (detail.big.bytes > F.TARGETS.slackEmoji.maxBytes && detail.targets.slackEmoji.tries < 2) fail('the emoji target fit without a second try although the clip is bigger', detail.targets);

  // 3. frame edits: reorder, delete, delay
  let frames = dec1.frames.map((f) => ({ rgba: f.rgba, delay: f.delay }));
  frames = F.moveFrame(frames, 0, frames.length - 1);
  frames = F.removeFrames(frames, [4, 5, 6, 7, 8]); // after the move, the second color sits at 4..8
  frames = F.setDelay(frames, [frames.length - 1], 500);
  const edited = Buffer.from(codec.encodeGif({ width: dec1.width, height: dec1.height, frames, colors: 64, loop: 0 }));
  const upE = await postRaw(ctx, `/api/gif/upload?name=${encodeURIComponent('smoke edited')}&format=gif`, edited, 'application/octet-stream');
  if (upE.status !== 200 || !upE.json?.file) fail(`the edited GIF upload failed: HTTP ${upE.status} ${upE.text}`);
  const editedBack = await getFile(upE.json.file);
  save('edited.gif', editedBack);
  const decE = codec.decodeGif(editedBack);
  const seqE = decE.frames.map((f) => colorIdx(f.rgba)).join('');
  const wantE = `0000${['2', '3', '4', '5', '6', '7'].map((c) => c.repeat(5)).join('')}0`;
  detail.edit = { frames: decE.frames.length, seq: seqE, lastDelay: decE.frames[decE.frames.length - 1]?.delay };
  if (decE.frames.length !== 35) fail(`the edited GIF has ${decE.frames.length} frames, not 35`, detail.edit);
  if (seqE !== wantE) fail('the edited GIF frames are not in the edited order', { got: seqE, want: wantE });
  if (detail.edit.lastDelay !== 500) fail(`the last frame lasts ${detail.edit.lastDelay} ms, not 500`, detail.edit);

  // 4. exports
  detail.exports = {};
  const conv = async (format) => {
    const r = await timed(`convert_${format}`, () => cmd('gif.convert', { id: upE.json.file.id, format, loop: 0 }));
    if (r?.needsInstall) fail(`gif.convert ${format} says ${r.what} is not installed`, r);
    if (!r?.file?.id) fail(`gif.convert ${format} gave no file`, r);
    const b = await getFile(r.file);
    save(`edited.${format === 'apng' ? 'png' : format}`, b);
    return { r, b };
  };
  const wp = await conv('webp');
  const wv = checkWebp(wp.b);
  detail.exports.webp = wv;
  if (!wv.ok) fail(`the WebP is broken: ${wv.error}`, wv);
  if (wv.width !== 320 || wv.height !== 180) fail(`the WebP is ${wv.width}x${wv.height}`, wv);
  const ap = await conv('apng');
  const av = checkApng(ap.b);
  detail.exports.apng = av;
  if (!av.ok) fail(`the APNG is broken: ${av.error}`, av);
  if (av.width !== 320 || av.height !== 180) fail(`the APNG is ${av.width}x${av.height}`, av);
  const mp = await conv('mp4');
  const mv = checkMp4(mp.b);
  const mi = mp4Info(mp.b);
  detail.exports.mp4 = { ...mv, ...mi };
  if (!mv.ok) fail(`the MP4 is broken: ${mv.error}`, detail.exports.mp4);
  if (mi.width !== 320 || mi.height !== 180) fail(`the MP4 is ${mi.width}x${mi.height}`, detail.exports.mp4);
  // 34 frames of 200 ms and one of 500 ms: 7.3 s (7.0 s when the muxer gives the last frame one frame time)
  if (!(mi.duration > 6.8 && mi.duration < 7.5)) fail(`the MP4 lasts ${mi.duration} s, about 7.3 s expected`, detail.exports.mp4);

  const list = await cmd('gif.list', {});
  const ids = new Set((list.items || []).map((x) => x.id));
  for (const id of [clip.file.id, upE.json.file.id, wp.r.file.id, ap.r.file.id, mp.r.file.id]) if (!ids.has(id)) fail(`gif.list lacks ${id}`);
  for (const id of [clip.file.id, big.file.id, wp.r.file.id, ap.r.file.id, mp.r.file.id]) await cmd('gif.remove', { id }).catch(() => {});
  log(`gifstudio: clip 40 frames ${detail.clip.file.bytes} B; noise ${detail.big.bytes} B -> slack ${detail.targets.slack.bytes} B, emoji ${detail.targets.slackEmoji.bytes} B (${detail.targets.slackEmoji.tries} tries); edit 35 frames; webp ${wv.frames} frames, apng ${av.frames}, mp4 ${mi.duration} s`);
  return { ok: true, detail };
}
