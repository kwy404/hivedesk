// A picture from the computer to the paired phone travels in parts when the phone asks for them: each part
// passes the phone's message table (ui/phone/core/messages.js), and the joined parts are the picture, byte
// for byte. One frame used to carry the whole picture, so pictures over about 1.1 MB never arrived.
import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { createPhoneAi, imageFrames, IMAGE_PART_CHARS } from '../../src/phone/ai.js';
import { readMessage } from '../../ui/phone/core/messages.js';

const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 5)); }
  throw new Error('timeout');
};

/** What the phone reads: every frame through the message table, then joined like android/web/remote.js. */
function phoneSide(frames) {
  const parts = [];
  let done = null;
  for (const [t, body] of frames) {
    const wire = { t, ts: Date.now(), body };
    const m = readMessage(JSON.parse(JSON.stringify(wire)), 1, JSON.stringify(wire).length, 'phone');
    if (m.t === 'ai.image.part') parts[m.body.i] = m.body.data;
    else if (m.t === 'ai.image') done = m.body.parts ? { ...m.body, data: parts.length === m.body.parts && Array.from({ length: m.body.parts }, (_, i) => typeof parts[i] === 'string').every(Boolean) ? parts.join('') : null } : m.body;
  }
  return done;
}

function fakeRec() {
  const sent = [];
  return { sent, rec: { id: 's1', session: { state: 'open', send: (t, b) => sent.push([t, b]) } } };
}

describe('pictures from the computer to the phone', () => {
  it('a 3 MB picture arrives whole in parts that each fit the phone session', async () => {
    const png = crypto.randomBytes(3 * 1024 * 1024);
    const ai = createPhoneAi({ ai: { chat: async () => ({ text: '' }), image: async () => ({ png, mime: 'image/png' }) }, check: () => ({ blocked: false }) });
    const { sent, rec } = fakeRec();
    ai.run('ai.image', { prompt: 'a red boat', parts: true }, rec);
    await until(() => sent.some(([t]) => t === 'ai.image'));
    expect(sent.filter(([t]) => t === 'ai.image.part').length).toBeGreaterThan(4);
    for (const [, b] of sent) expect(JSON.stringify(b).length).toBeLessThan(300 * 1024);
    const got = phoneSide(sent);
    expect(got.mime).toBe('image/png');
    expect(Buffer.from(got.data, 'base64').equals(png)).toBe(true);
  });

  it('a small picture is still one frame, and an older phone (no parts) gets the one frame as before', () => {
    expect(imageFrames('as_1', 'image/png', 'QUJD', true)).toEqual([['ai.image', { streamId: 'as_1', mime: 'image/png', data: 'QUJD' }]]);
    const big = 'A'.repeat(IMAGE_PART_CHARS * 2 + 5);
    expect(imageFrames('as_1', 'image/png', big, false)).toHaveLength(1);
    const frames = imageFrames('as_1', 'image/png', big, true);
    expect(frames.map(([t]) => t)).toEqual(['ai.image.part', 'ai.image.part', 'ai.image.part', 'ai.image']);
    expect(phoneSide(frames).data).toBe(big);
  });

  it('a missing part is noticed, never shown as a broken picture', () => {
    const frames = imageFrames('as_1', 'image/png', 'B'.repeat(IMAGE_PART_CHARS + 10), true);
    expect(phoneSide(frames.filter(([t, b]) => !(t === 'ai.image.part' && b.i === 0))).data).toBeNull();
  });
});
