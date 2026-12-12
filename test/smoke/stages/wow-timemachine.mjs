// Smoke stage "wow-timemachine": the PC time machine in the packaged app. Checks that it is off by default and
// refuses to start without the yes, turns it on, feeds a picture of a screen with known words through the same
// path a screenshot takes (CI may have no screen; a real screenshot is tried too and reported), and checks: the
// picture on disk is encrypted (no PNG inside, none of its words), the words are read (the system text reader, or
// the local picture reader installed after the same yes the app asks for) and found by search, the moment opens
// as the same PNG, pause and resume work, and one click erases every picture, the index and the key.
import fs from 'node:fs';
import path from 'node:path';
import { tools } from '../lib/stage.mjs';
import { textPng, checkPng } from '../lib/validate.mjs';
import { ensureVision } from '../lib/wow.mjs';

const WORDS = ['invoice', '4821', 'paid', 'lisbon'];

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-timemachine');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };

  // 1. never on by default, and never without the yes
  let st = await cmd('wow.tm.status', {});
  if (st.enabled) fail('the time machine is on by default', st);
  let refused = null;
  try { await cmd('wow.tm.enable', {}); } catch (err) { refused = err.code; }
  if (refused !== 'bad_request') fail(`turning it on without the yes was not refused (${refused})`, detail);

  // 2. a reader for the words: the system's, else the picture reader
  st = await cmd('wow.tm.enable', { yes: true, settings: { intervalSec: 3600, visionOcr: true } });
  if (!st.enabled) fail('the time machine did not turn on', st);
  detail.key = st.key;
  if (!st.ocr || st.ocr === 'vision') {
    detail.vision = await ensureVision(ctx, log);
    st = await cmd('wow.tm.status', {});
  }
  detail.ocr = st.ocr;
  if (!st.ocr) fail('no text reader is available, even after the picture reader download', detail);

  // 3. a screen with known words, through the same path a screenshot takes
  const png = textPng({ w: 900, h: 500, lines: [{ text: 'INVOICE 4821', x: 60, y: 60, scale: 9 }, { text: 'STATUS: PAID', x: 60, y: 200, scale: 9 }, { text: 'LISBON OFFICE', x: 60, y: 340, scale: 9 }] });
  fs.writeFileSync(path.join(dir, 'screen.png'), png);
  const t0 = Date.now();
  const ing = await cmd('wow.tm.ingest', { png: png.toString('base64'), app: 'Mail', title: 'Invoice' }, 900000);
  detail.readMs = Date.now() - t0;
  const file = path.join(ctx.home, 'wow', 'tm', 'shots', `${ing.id}.enc`);
  if (!fs.existsSync(file)) fail('the picture is not on disk where the time machine keeps it', { ...detail, file });
  const raw = fs.readFileSync(file);
  if (raw.includes(Buffer.from('IHDR')) || raw.subarray(0, 8).equals(png.subarray(0, 8))) fail('the picture on disk is not encrypted', detail);
  const index = path.join(ctx.home, 'wow', 'tm', 'index.enc');
  if (fs.existsSync(index) && /invoice|lisbon/i.test(fs.readFileSync(index).toString('latin1'))) fail('the search index on disk is not encrypted', detail);

  // 4. the words, then search
  const m = await cmd('wow.tm.moment', { id: ing.id });
  detail.read = String(m.moment?.text || '').slice(0, 200);
  const found = [];
  for (const w of WORDS) if ((await cmd('wow.tm.search', { q: w })).hits.some((x) => x.id === ing.id)) found.push(w);
  detail.found = found;
  if (!found.length) fail(`none of ${WORDS.join(', ')} is found by search (read: "${detail.read}")`, detail);
  const back = await client.getBytes(`/api/wow/tm/shot?id=${ing.id}`);
  if (!back.bytes.equals(png)) fail('the moment does not open as the same picture', { ...detail, png: checkPng(back.bytes) });

  // 5. a real screenshot where the system has a screen (reported, not required: CI may have none)
  try {
    const s = await cmd('wow.tm.snap', {}, 600000);
    detail.screenshot = s.id ? 'kept' : `skipped: ${s.skipped}`;
  } catch (err) { detail.screenshot = `no screen: ${err.code}`; }

  // 6. pause, resume, erase everything
  st = await cmd('wow.tm.pause', { minutes: 5 });
  if (st.recording || !st.pausedUntil) fail('pause did not pause', st);
  st = await cmd('wow.tm.resume', {});
  if (!st.recording) fail('resume did not resume', st);
  const er = await cmd('wow.tm.erase', { yes: true });
  st = await cmd('wow.tm.status', {});
  detail.erased = er.removed;
  if (st.enabled || fs.existsSync(path.join(ctx.home, 'wow', 'tm', 'shots')) || fs.existsSync(index)) fail('erase left pictures, the index or the setting on', { ...detail, st });
  log(`wow-timemachine: words read by ${detail.ocr} in ${Math.round(detail.readMs / 1000)} s, found ${found.join(', ')}, erased ${er.removed}`);
  return { ok: true, detail };
}
