// Narration for a video: the text cut into pieces the local voice speaks (src/voice speak, Piper), the
// WAV pieces joined into one track with a short pause between them, and its length.

/** Cuts text into sentence groups of at most max characters (Piper takes 600 at a time). */
export function splitNarration(text, max = 500) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?。！？]+[.!?。！？]*\s*/g) || [clean];
  const out = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = ''; }
    if (s.length > max) { for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max).trim()); continue; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Format and PCM of a 16 bit PCM WAV (any rate, any channel count). */
export function parseWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw Object.assign(new Error('not a WAV file'), { code: 'bad_audio' });
  }
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    else if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw Object.assign(new Error('only 16 bit PCM WAV'), { code: 'bad_audio' });
      return { ...fmt, pcm: buf.subarray(body, Math.min(buf.length, body + size)) };
    }
    off = body + size + (size % 2);
  }
  throw Object.assign(new Error('the WAV file has no audio data'), { code: 'bad_audio' });
}

/** One WAV from many (same rate and channels), with pauseMs of silence between them. */
export function joinWavs(bufs, pauseMs = 350) {
  const parts = bufs.map(parseWav);
  if (!parts.length) throw Object.assign(new Error('no audio'), { code: 'bad_audio' });
  const { rate, channels } = parts[0];
  if (parts.some((p) => p.rate !== rate || p.channels !== channels)) throw Object.assign(new Error('the pieces have different formats'), { code: 'bad_audio' });
  const gap = Buffer.alloc(Math.round((rate * pauseMs) / 1000) * 2 * channels);
  const chunks = [];
  parts.forEach((p, i) => { if (i) chunks.push(gap); chunks.push(p.pcm); });
  const pcm = Buffer.concat(chunks);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2 * channels, 28); h.writeUInt16LE(2 * channels, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function wavSeconds(buf) {
  const p = parseWav(buf);
  return p.pcm.length / (p.rate * 2 * p.channels);
}

/**
 * Speaks the narration with the local voice.
 * @param {(d: { text: string, lang: string, voice?: string }) => Promise<Buffer>} speak
 * @returns {Promise<{ wav: Buffer, seconds: number }>}
 */
export async function speakNarration(speak, text, { lang = 'en', voice, signal } = {}) {
  const pieces = splitNarration(text);
  const wavs = [];
  for (const p of pieces) {
    if (signal?.aborted) throw Object.assign(new Error('stopped'), { code: 'cancelled' });
    wavs.push(await speak({ text: p, lang, ...(voice ? { voice } : {}) }));
  }
  const wav = joinWavs(wavs);
  return { wav, seconds: wavSeconds(wav) };
}
