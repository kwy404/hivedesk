// Smoke stage "music": the music studio in the packaged app. It makes a 12 second piece from words with the
// composer the app ships (procedural: no model download), reads the WAV back and checks it is real audio of the
// asked length (RIFF/WAVE header, 44.1 kHz stereo 16 bit, loud enough, not silent in any long stretch, not clipped).
// Then it edits the project the piece opened in (every track cut at 6 s, the right halves removed, a fade in and a
// 2 s fade out), exports WAV and checks the result is 6 s long, quiet at both ends and loud in the middle. Last, the
// MP3 export through ffmpeg (the same on-demand download as the video maker), read back by the engine's importer to
// prove it decodes to about 6 s. The WAV and MP3 are kept in the artifacts. The parsers here are independent of the
// app's own code on purpose.
import fs from 'node:fs';
import path from 'node:path';

/** A PCM WAV file to facts and float samples, or an error string. */
export function readWav(buf) {
  if (buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return { error: 'no RIFF/WAVE header' };
  let p = 12;
  let fmt = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(p + 8), channels: buf.readUInt16LE(p + 10), rate: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) };
    if (id === 'data') {
      if (!fmt) return { error: 'data before fmt' };
      if (fmt.format !== 1 || fmt.bits !== 16) return { error: `not 16 bit PCM (format ${fmt.format}, ${fmt.bits} bit)` };
      const frames = Math.floor(Math.min(size, buf.length - p - 8) / (2 * fmt.channels));
      const ch = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) for (let c = 0; c < fmt.channels; c++) ch[c][i] = buf.readInt16LE(p + 8 + (i * fmt.channels + c) * 2) / 32768;
      return { ...fmt, frames, seconds: frames / fmt.rate, ch };
    }
    p += 8 + size + (size & 1);
  }
  return { error: 'no data chunk' };
}

/** Peak, RMS in dBFS, the longest silent stretch (100 ms windows under -50 dBFS) and clipped samples of a range. */
export function loudness(w, from = 0, to = w.seconds) {
  const a = Math.floor(from * w.rate);
  const b = Math.min(w.frames, Math.floor(to * w.rate));
  const win = Math.round(w.rate / 10);
  let peak = 0; let sum = 0; let clipped = 0; let run = 0; let longest = 0;
  for (let s = a; s < b; s += win) {
    let ws = 0;
    const e = Math.min(b, s + win);
    for (let i = s; i < e; i++) for (const c of w.ch) { const v = c[i]; const x = Math.abs(v); if (x > peak) peak = x; if (x >= 0.9999) clipped++; ws += v * v; }
    sum += ws;
    const rms = Math.sqrt(ws / ((e - s) * w.ch.length));
    run = rms < 0.00316 ? run + (e - s) / w.rate : 0;
    longest = Math.max(longest, run);
  }
  const rms = Math.sqrt(sum / Math.max(1, (b - a) * w.ch.length));
  return { peak: Math.round(peak * 1000) / 1000, rmsDb: Math.round((rms > 0 ? 20 * Math.log10(rms) : -200) * 10) / 10, longestSilence: Math.round(longest * 10) / 10, clipped };
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const dir = path.join(out, 'music');
  fs.mkdirSync(dir, { recursive: true });
  const cmd = (type, data, ms = 180000) => client.command(type, data, { timeoutMs: ms });
  const detail = { os: `${process.platform}-${process.arch}` };
  const SECONDS = 12;

  // 1. the composer the app ships
  const st = await cmd('music.status', {});
  if (st.composer?.kind !== 'procedural' || !st.composer.ready) fail('music.status has no ready composer', st);
  detail.composer = st.composer.kind;
  detail.neural = st.neural?.available ? 'available' : st.neural?.reason;

  // 2. a piece from words, read back as WAV
  let t0 = Date.now();
  const g = await cmd('music.generate', { prompt: `uma musica calma de ${SECONDS} segundos para estudar, lofi com bateria` });
  detail.generateMs = Date.now() - t0;
  if (g.refused || !g.audioId || !g.projectId) fail('music.generate gave no piece', g);
  if (g.seconds !== SECONDS) fail(`asked for ${SECONDS} s, the engine says ${g.seconds} s`, g.spec);
  detail.spec = g.spec;
  const mixBytes = (await client.getBytes(`/api/music/audio?id=${encodeURIComponent(g.audioId)}`)).bytes;
  fs.writeFileSync(path.join(dir, 'generated.wav'), mixBytes);
  const w = readWav(mixBytes);
  if (w.error) fail(`the generated file is not a WAV: ${w.error}`);
  if (w.rate !== 44100 || w.channels !== 2) fail(`the generated WAV is ${w.rate} Hz, ${w.channels} channels`, w);
  if (Math.abs(w.seconds - SECONDS) > 0.01) fail(`the generated WAV lasts ${w.seconds.toFixed(3)} s, not ${SECONDS} s`);
  const L = loudness(w);
  detail.generated = { bytes: mixBytes.length, seconds: w.seconds, ...L };
  if (L.rmsDb < -35) fail(`the generated music is too quiet (${L.rmsDb} dBFS)`, L);
  if (L.peak < 0.2) fail(`the generated music has a peak of only ${L.peak}`, L);
  if (L.longestSilence > 2.5) fail(`the generated music is silent for ${L.longestSilence} s in a row`, L);
  if (L.clipped > w.frames * 0.001) fail(`the generated music clips ${L.clipped} samples`, L);
  if ((g.stems || []).length < 3) fail('the piece did not open as one track per part', g.stems);

  // 3. a studio edit: cut every track at 6 s, drop the right halves, fade in 0.5 s and out 2 s
  let { project } = await cmd('music.project.get', { id: g.projectId });
  if (project.tracks.length !== g.stems.length) fail('the project does not have one track per part', { tracks: project.tracks.length });
  const cut = await cmd('music.edit', { id: project.id, ops: project.tracks.map((tr) => ({ op: 'cut', clip: tr.clips[0].id, at: 6 })) });
  const ops = [];
  for (const r of cut.results) ops.push({ op: 'removeClip', clip: r.right }, { op: 'fade', clip: r.left, in: 0.5, out: 2 });
  project = (await cmd('music.edit', { id: project.id, ops })).project;
  for (const tr of project.tracks) {
    if (tr.clips.length !== 1 || tr.clips[0].length !== 6 || tr.clips[0].fadeOut !== 2) fail('the edit did not leave one 6 s clip with a 2 s fade out on every track', tr);
  }

  // 4. WAV export of the edit
  t0 = Date.now();
  const ex = await cmd('music.export', { id: project.id, format: 'wav' });
  detail.exportWavMs = Date.now() - t0;
  if (!ex.fileId || ex.mime !== 'audio/wav') fail('music.export gave no WAV', ex);
  const wavBytes = (await client.getBytes(ex.url)).bytes;
  fs.writeFileSync(path.join(dir, 'edited.wav'), wavBytes);
  const e = readWav(wavBytes);
  if (e.error) fail(`the exported file is not a WAV: ${e.error}`);
  if (Math.abs(e.seconds - 6) > 0.01) fail(`the exported WAV lasts ${e.seconds.toFixed(3)} s, not 6 s`);
  const head = loudness(e, 0, 0.01);
  const mid = loudness(e, 1, 4);
  const tail = loudness(e, 5.95, 6);
  detail.edited = { seconds: e.seconds, head, mid, tail };
  if (mid.rmsDb < -40) fail(`the middle of the edit is too quiet (${mid.rmsDb} dBFS)`, detail.edited);
  if (tail.peak > 0.05) fail(`the fade out did not reach silence (peak ${tail.peak} in the last 50 ms)`, detail.edited);
  if (head.peak > 0.05) fail(`the fade in did not start from silence (peak ${head.peak} in the first 10 ms)`, detail.edited);

  // 5. MP3 export through ffmpeg (downloaded once after the same yes the app asks for)
  let ms = await cmd('music.status', {});
  if (!ms.ffmpeg?.installed) {
    if (!ms.ffmpeg?.available) { detail.mp3 = { skipped: `no ffmpeg build for ${process.platform}-${process.arch}` }; log(`music: ${detail.mp3.skipped}`); return { ok: true, detail }; }
    await client.connect();
    t0 = Date.now();
    const inst = await cmd('music.install', { yes: true });
    if (!inst.installed) {
      await client.waitFor({
        label: 'ffmpeg download', ms: 20 * 60 * 1000, pollMs: 5000,
        test: (type, d) => {
          if (type !== 'video.download' || d.id !== 'ffmpeg') return null;
          if (d.error) throw new Error(`the ffmpeg download failed: ${d.code || ''} ${d.error}`);
          return d.done ? 'frame' : null;
        },
        poll: async () => ((await cmd('music.status', {})).ffmpeg?.installed ? 'poll' : null),
      });
    }
    ms = await cmd('music.status', {});
    if (!ms.ffmpeg?.installed) fail('ffmpeg is still not installed after the download', ms.ffmpeg);
    detail.ffmpegDownloadMs = Date.now() - t0;
  }
  t0 = Date.now();
  const mp = await cmd('music.export', { id: project.id, format: 'mp3' });
  detail.exportMp3Ms = Date.now() - t0;
  if (mp.needsInstall || mp.mime !== 'audio/mpeg') fail('music.export gave no MP3', mp);
  const mp3 = (await client.getBytes(mp.url)).bytes;
  fs.writeFileSync(path.join(dir, 'edited.mp3'), mp3);
  const id3 = mp3.toString('latin1', 0, 3) === 'ID3';
  const sync = mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0;
  if (!id3 && !sync) fail('the MP3 has neither an ID3 tag nor an MPEG frame header', { head: mp3.subarray(0, 8).toString('hex') });
  if (mp3.length < 40000) fail(`the MP3 is only ${mp3.length} bytes for 6 s at 192 kbps`);
  const back = await cmd('music.import', { name: 'edited.mp3', base64: mp3.toString('base64') });
  if (!back.audioId || Math.abs(back.seconds - 6) > 0.2) fail(`the MP3 decodes to ${back.seconds} s, not about 6 s`, back);
  detail.mp3 = { bytes: mp3.length, decodedSeconds: back.seconds };
  log(`music: ${SECONDS} s piece in ${detail.generateMs} ms (${L.rmsDb} dBFS), edit to 6 s, WAV ${wavBytes.length} B, MP3 ${mp3.length} B`);
  return { ok: true, detail };
}
