// Small WAV helpers for the voice endpoints: check what the window sends (16 bit PCM, mono, 16 kHz,
// a size limit) and wrap raw PCM from Piper into a WAV the window can play.

export const STT_RATE = 16000;
/** The longest turn the endpoint takes: 30 seconds of 48 kHz, 16 bit stereo, plus the header (turned into 16 kHz mono here). */
export const MAX_STT_BYTES = 48000 * 2 * 2 * 30 + 44;

export class WavError extends Error {
  constructor(message) { super(message); this.code = 'bad_request'; }
}

/**
 * Reads the format of a WAV buffer and checks it is what whisper.cpp gets from us.
 * @param {Buffer} buf
 * @returns {{ rate: number, channels: number, bits: number, dataOffset: number, dataBytes: number, seconds: number }}
 */
export function readWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) throw new WavError('the audio is not a WAV file');
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new WavError('the audio is not a WAV file');
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.length) throw new WavError('the WAV header is broken');
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!fmt) throw new WavError('the WAV header is broken');
      if (fmt.format !== 1 || fmt.bits !== 16) throw new WavError('the audio must be 16 bit PCM');
      if (fmt.channels !== 1) throw new WavError('the audio must be mono');
      if (fmt.rate !== STT_RATE) throw new WavError('the audio must be 16 kHz');
      const dataBytes = Math.min(size, buf.length - body);
      return { rate: fmt.rate, channels: 1, bits: 16, dataOffset: body, dataBytes, seconds: dataBytes / (fmt.rate * 2) };
    }
    off = body + size + (size % 2);
  }
  throw new WavError('the WAV file has no audio data');
}

/**
 * Any 16 bit PCM WAV (mono or stereo, any rate from 8 to 48 kHz) as the 16 kHz mono WAV whisper.cpp takes:
 * channels are averaged and the rate changed by linear interpolation. A 16 kHz mono file comes back as is.
 * @param {Buffer} buf
 * @returns {Buffer}
 */
export function toSttWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new WavError('the audio is not a WAV file');
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.length) throw new WavError('the WAV header is broken');
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!fmt) throw new WavError('the WAV header is broken');
      if (fmt.format !== 1 || fmt.bits !== 16) throw new WavError('the audio must be 16 bit PCM');
      if (fmt.channels < 1 || fmt.channels > 2) throw new WavError('the audio must be mono or stereo');
      if (fmt.rate < 8000 || fmt.rate > 48000) throw new WavError('the audio rate must be between 8 and 48 kHz');
      if (fmt.channels === 1 && fmt.rate === STT_RATE) return buf;
      const frames = Math.floor(Math.min(size, buf.length - body) / (2 * fmt.channels));
      const mono = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let v = 0;
        for (let c = 0; c < fmt.channels; c++) v += buf.readInt16LE(body + (i * fmt.channels + c) * 2);
        mono[i] = v / fmt.channels;
      }
      const outFrames = Math.max(0, Math.floor((frames * STT_RATE) / fmt.rate));
      const pcm = Buffer.alloc(outFrames * 2);
      const step = fmt.rate / STT_RATE;
      for (let j = 0; j < outFrames; j++) {
        const x = j * step;
        const i = Math.floor(x);
        const a = mono[i] ?? 0;
        const b = mono[Math.min(i + 1, frames - 1)] ?? a;
        pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a + (b - a) * (x - i)))), j * 2);
      }
      return pcmToWav(pcm, STT_RATE);
    }
    off = body + size + (size % 2);
  }
  throw new WavError('the WAV file has no audio data');
}

/** A WAV file around raw 16 bit mono PCM. */
export function pcmToWav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
