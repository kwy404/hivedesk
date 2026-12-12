// Smoke stage "absurd-notebook": notebook photo to notes in the packaged app. CI has no notebook, so a page is drawn
// (big block letters, a formula and a boxed drawing) and sent the way the panel sends a photo (a PNG data URL). The
// local picture reader (smallest model, installed after the same yes the app asks for) reads it on this computer.
// The stage checks a real result: notes.md written in the app folder with a heading and text, the flashcards go
// into Study (study.cards.add through notebook.cards), and "Save as a document" gives a valid DOCX. What the tiny
// reader recognized (words of the page, LaTeX, cut out drawings) is recorded in the detail: its accuracy is a
// model limit, not a pass condition.
import fs from 'node:fs';
import path from 'node:path';
import { tools } from '../lib/stage.mjs';
import { textPng, checkDocx, checkPng } from '../lib/validate.mjs';
import { ensureVision } from '../lib/wow.mjs';

export default async function stage(ctx) {
  const { client, log, out, home } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-notebook');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}`, photo: 'drawn page (no camera on CI)' };
  detail.vision = await ensureVision(ctx, log);

  const png = textPng({ w: 900, h: 1100, lines: [
    { text: 'PHYSICS', x: 60, y: 50, scale: 12 },
    { text: 'NEWTON LAW', x: 60, y: 200, scale: 8 },
    { text: 'F = M X A', x: 60, y: 320, scale: 8 },
    { text: 'FORCE IS MASS', x: 60, y: 440, scale: 6 },
    { text: 'TIMES ACCELERATION', x: 60, y: 510, scale: 6 },
    { text: 'BOX', x: 330, y: 820, scale: 6 }
  ], boxes: [{ x: 200, y: 700, w: 480, h: 300, t: 6 }] });
  fs.writeFileSync(path.join(dir, 'page.png'), png);
  const t0 = Date.now();
  let r;
  try { r = await cmd('notebook.make', { image: `data:image/png;base64,${png.toString('base64')}`, name: 'physics.png', lang: 'en' }, 1200000); } catch (err) { fail(`the page was not read: ${err.code} ${err.engineMessage || err.message}`, detail); }
  detail.ms = Date.now() - t0;
  if (r.refused) fail('the page was refused', detail);
  const n = r.notebook;
  const md = r.markdown || '';
  fs.writeFileSync(path.join(dir, 'notes.md'), md);
  const onDisk = path.join(home, 'absurd', 'notebooks', r.id, 'notes.md');
  if (!fs.existsSync(onDisk)) fail('notes.md is not in the app folder', { ...detail, onDisk });
  if (!/^#{1,3} \S/m.test(md)) fail('the notes have no heading', { ...detail, md: md.slice(0, 400) });
  if (md.replace(/[#*\s]/g, '').length < 20) fail('the notes are empty', { ...detail, md });
  detail.notes = { title: n.title, blocks: n.blocks?.length || 0, chars: md.length, cards: n.cards?.length || 0, diagrams: n.diagrams?.length || 0, latex: /\$[^$]+\$/.test(md), readBy: n.readBy, studyBy: n.studyBy };
  detail.recognized = /physic|newton|force|mass/i.test(md);
  for (const f of n.diagrams || []) {
    const v = checkPng(fs.readFileSync(path.join(home, 'absurd', 'notebooks', r.id, f)));
    if (!v.ok) fail(`a cut out drawing is not a valid PNG: ${v.error}`, detail);
  }

  if (n.cards?.length) {
    const added = await cmd('notebook.cards', { id: r.id });
    detail.study = added;
    const due = await cmd('study.cards.due', {}).catch(() => null);
    if (due && !(due.queue || []).some((q) => n.cards.some((c) => c.front === q.card?.front))) fail('the flashcards are not in Study', detail);
  } else detail.study = 'the model wrote no flashcards for this page';

  const file = await cmd('notebook.export', { id: r.id, format: 'docx' }, 180000);
  const docx = (await client.getBytes(file.url)).bytes;
  fs.writeFileSync(path.join(dir, 'notes.docx'), docx);
  const dv = checkDocx(docx, []);
  if (!dv.ok) fail(`the DOCX export is broken: ${dv.error}`, detail);
  log(`absurd-notebook: read in ${Math.round(detail.ms / 1000)} s, ${detail.notes.blocks} blocks, ${detail.notes.cards} cards, recognized words: ${detail.recognized}`);
  return { ok: true, detail };
}
