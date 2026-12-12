// Smoke stage "wow-avatar": the talking face in the packaged app. The engine speaks a sentence with the local voice
// and gives the mouth track (30 values a second, from the loudness of that very audio). Checks: the audio is a real
// WAV of the same length as the track, the mouth opens and closes (it is not flat), and, when the page is open, the
// face is drawn as an original SVG character, its mouth follows a value, and the Settings switch shows and hides
// the small face in the corner.
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';
import { ensureSpeech } from '../lib/speech.mjs';
import { checkWav } from '../lib/validate.mjs';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-avatar');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx, { lang: 'en' });
  if (sp.skip) return { skipped: true, detail: { ...detail, reason: sp.skip } };

  const r = await cmd('wow.avatar.track', { text: 'Hello! I am your assistant, and I can talk with you right here on your computer.', lang: 'en' }, 300000);
  const bytes = (await client.getBytes(`/api/wow/avatar/audio?id=${r.audioId}`)).bytes;
  fs.writeFileSync(path.join(dir, 'say.wav'), bytes);
  const w = checkWav(bytes, { minSeconds: 1.5 });
  if (!w.ok) fail(`the face's audio: ${w.error}`, detail);
  const m = r.mouth || [];
  detail.track = { fps: r.fps, frames: m.length, seconds: w.seconds, open: m.filter((v) => v > 0.5).length, closed: m.filter((v) => v < 0.15).length };
  if (Math.abs(m.length - w.seconds * r.fps) > 3) fail('the mouth track and the audio have different lengths', detail);
  if (m.some((v) => !(v >= 0 && v <= 1))) fail('a mouth value is outside 0..1', detail);
  if (detail.track.open < 5 || detail.track.closed < 3) fail('the mouth does not open and close with the speech', detail);

  const { page, why } = await openPage(ctx);
  if (page) {
    const res = await page.evaluate(async () => {
      const a = await import('/wow/avatar.js');
      const f = a.makeFace();
      const shut = Number(f.el.querySelector('.mouth').getAttribute('ry'));
      f.mouth(1);
      const open = Number(f.el.querySelector('.mouth').getAttribute('ry'));
      a.setEnabled(true);
      const shown = !!document.querySelector('.wow-dock-face svg.wow-face');
      a.setEnabled(false);
      const hidden = !document.querySelector('.wow-dock-face');
      return { shut, open, shown, hidden, tag: f.el.tagName.toLowerCase() };
    }).catch((err) => ({ error: err.message }));
    detail.page = res;
    if (res.error || res.tag !== 'svg' || !(res.open > res.shut * 3) || !res.shown || !res.hidden) fail('the face in the page does not move or toggle', detail);
  } else detail.page = why;
  log(`wow-avatar: ${m.length} mouth frames for ${w.seconds} s (open ${detail.track.open}, closed ${detail.track.closed})`);
  return { ok: true, detail };
}
