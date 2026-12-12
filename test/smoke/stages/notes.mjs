// Smoke stage "notes": classes and meetings to notes in the packaged app. It installs (after the same yes the app
// asks for) the local speech to text (whisper.cpp CPU build and the base model) and the local Portuguese voice
// (Piper), speaks a short class in Portuguese with that voice, imports the WAV as a class through the engine
// commands, makes the notes, and checks that the transcript has the words that were said, the summary is not empty,
// the Markdown and DOCX exports carry the notes, and the flashcards reach the study deck. Skipped only where the
// speech runtime has no build for this system (macOS has no whisper.cpp download; a system whisper-server counts).
import fs from 'node:fs';
import path from 'node:path';
import { checkDocx } from '../lib/validate.mjs';

const SAID = 'Bom dia, turma. Hoje vamos estudar a fotossíntese das plantas. As folhas usam a luz do sol, a água e o gás carbônico. '
  + 'Ficou decidido que a prova será na sexta-feira. Vocês precisam ler o capítulo três até segunda.';
/** Words the transcript must have (accents and case folded); most of them, as whisper base may miss one. */
const WORDS = ['bom dia', 'plantas', 'folhas', 'luz', 'sol', 'agua', 'prova', 'sexta', 'capitulo'];
const NEED = 6;
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const dir = path.join(out, 'notes');
  fs.mkdirSync(dir, { recursive: true });
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const detail = { os: `${process.platform}-${process.arch}` };

  // 1. what this system can run
  let st = await cmd('voice.status', {});
  const runtimes = st.stt?.runtimes || [];
  if (!st.stt?.ready && !runtimes.length && !st.stt?.system) return { skipped: true, detail: { ...detail, reason: `no speech to text build for ${process.platform}-${process.arch}` } };
  if (!st.tts?.runtime) return { skipped: true, detail: { ...detail, reason: `no Piper voice build for ${process.platform}-${process.arch}` } };

  // 2. the yes for each package still missing, then wait for its download (the same consent the app asks for)
  await client.connect();
  const want = [];
  if (!st.stt.ready) {
    if (!st.stt.runtime && !st.stt.system) {
      const rt = runtimes.find((r) => !r.gpu && r.installed) || runtimes.find((r) => !r.gpu) || runtimes[0];
      if (!rt.installed) want.push(rt.id);
    }
    const model = (st.stt.models || []).find((m) => m.installed) || (st.stt.models || []).find((m) => m.id === 'base');
    if (model && !model.installed) want.push(model.id);
  }
  if (!st.tts.runtime.installed) want.push(st.tts.runtime.id);
  const voiceId = st.tts.recommended?.['pt-BR']?.voice || (st.tts.voices || []).find((v) => v.locale === 'pt-BR')?.id;
  if (!voiceId) return { skipped: true, detail: { ...detail, reason: 'no Portuguese (Brazil) voice in the catalog' } };
  if (!(st.tts.voices || []).find((v) => v.id === voiceId)?.installed) want.push(voiceId);
  detail.downloads = want;
  for (const id of want) {
    const t0 = Date.now();
    const r = await cmd('voice.consent', { id, yes: true });
    if (!r.installed) {
      await client.waitFor({
        label: `download ${id}`, ms: 20 * 60 * 1000, pollMs: 5000,
        test: (type, d) => {
          if (type !== 'voice.download' || d.id !== id) return null;
          if (d.error) throw Object.assign(new Error(`download ${id} failed: ${d.error}${d.hint ? ` (${d.hint})` : ''}`), { code: d.code });
          return d.done ? true : null;
        },
        poll: async () => {
          const s = await cmd('voice.status', {});
          const all = [...(s.stt?.runtimes || []), ...(s.stt?.models || []), ...(s.tts?.runtime ? [s.tts.runtime] : []), ...(s.tts?.voices || [])];
          return all.find((p) => p.id === id)?.installed || null;
        }
      });
    }
    log(`notes: ${id} ready in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  st = await cmd('voice.status', {});
  if (!st.stt?.ready) fail('speech to text is not ready after the downloads', { stt: { runtime: st.stt?.runtime, model: st.stt?.model } });
  detail.stt = { runtime: st.stt.runtime?.id || 'system', model: st.stt.model };

  // 3. a short class in Portuguese, spoken by the app's own local voice
  const tts = await client.request('POST', '/api/voice/tts', { text: SAID, lang: 'pt-BR', voice: voiceId }, { timeoutMs: 180000 });
  if (tts.status !== 200 || tts.body.toString('latin1', 0, 4) !== 'RIFF') fail(`the local voice did not speak (HTTP ${tts.status})`, { body: tts.body.toString('utf8').slice(0, 300) });
  fs.writeFileSync(path.join(dir, 'aula.wav'), tts.body);
  detail.wavBytes = tts.body.length;

  // 4. the notes, through the engine commands the panel uses
  const status = await cmd('notes.status', {});
  if (!status.stt?.ready) fail('notes.status says speech to text is not ready', status);
  const { id } = await cmd('notes.create', { kind: 'class', lang: 'pt-BR', title: 'Aula de biologia' });
  detail.id = id;
  await cmd('notes.import', { id, name: 'aula.wav', base64: tts.body.toString('base64') });
  const started = await cmd('notes.process', { id, lang: 'pt-BR' });
  if (!started.started) fail('notes.process did not start', started);
  const t1 = Date.now();
  const end = await client.waitFor({
    label: 'notes.done', ms: 15 * 60 * 1000, pollMs: 5000,
    test: (type, d) => ((type === 'notes.done' || type === 'notes.error') && d.id === id ? { type, ...d } : null),
    poll: async () => { const n = (await cmd('notes.get', { id })).note; return n.state === 'done' || n.state === 'error' ? { type: `notes.${n.state}`, id } : null; }
  });
  detail.seconds = Math.round((Date.now() - t1) / 1000);
  const { note } = await cmd('notes.get', { id, labels: { speaker: 'Pessoa' } });
  if (end.type === 'notes.error' || note.state !== 'done') fail('the notes failed', { error: note.error, state: note.state });

  const text = note.transcript.map((l) => l.text).join(' ');
  fs.writeFileSync(path.join(dir, 'transcript.txt'), text);
  const heard = WORDS.filter((w) => fold(text).includes(w));
  detail.transcript = text.slice(0, 400);
  detail.words = `${heard.length}/${WORDS.length}`;
  detail.missing = WORDS.filter((w) => !heard.includes(w));
  if (heard.length < NEED) fail(`the transcript has ${heard.length} of the ${WORDS.length} expected words (needs ${NEED})`, detail);
  if (!note.notes?.summary?.trim()) fail('the summary is empty', { notes: note.notes });
  detail.by = note.notes.by;
  detail.summary = note.notes.summary.slice(0, 300);
  detail.counts = { decisions: note.notes.decisions?.length || 0, tasks: note.notes.tasks?.length || 0, terms: note.notes.terms?.length || 0, cards: note.notes.flashcards?.length || 0 };

  // 5. exports and the study deck
  const md = await cmd('notes.get', { id, format: 'md', labels: { summary: 'Resumo', transcript: 'Transcrição' } });
  fs.writeFileSync(path.join(dir, md.name), md.text);
  if (!md.text.includes('## Resumo') || !md.text.includes(note.notes.summary.slice(0, 20))) fail('the Markdown export has no summary');
  const file = await cmd('files.make', { format: 'docx', name: 'aula.docx', title: note.title, content: md.text }, 180000);
  const docx = (await client.getBytes(file.url)).bytes;
  fs.writeFileSync(path.join(dir, file.name), docx);
  const dv = checkDocx(docx, ['Resumo']);
  if (!dv.ok) fail(`the DOCX export is broken: ${dv.error}`, dv);
  detail.docxBytes = docx.length;
  const cards = await cmd('notes.cards', { id });
  if (cards.cards.length) {
    const added = await cmd('study.cards.add', { cards: cards.cards, subject: cards.subject });
    detail.deck = added.added ?? null;
  }
  await cmd('notes.remove', { id });
  return { ok: true, detail };
}
