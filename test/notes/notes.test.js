// Classes and meetings to notes: WAV reading at any rate, the rules notes, the model notes (JSON, parts and a
// merge, a fallback when the model answers badly), and the engine commands from a recording to notes with a fake
// speech to text: speaker turns, progress, the Markdown export, the flashcards for the study deck, cancel and delete.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wavInfo, wavTo16k, int16ToWav, RATE } from '../../src/notes/audio.js';
import { rulesNotes, sentences } from '../../src/notes/rules.js';
import { makeNotes, parseJson, cleanNotes, transcriptParts, notesMarkdown } from '../../src/notes/llm.js';
import { registerNotes, createNotesStore } from '../../src/notes/plugin.js';

/** Voiced sound (harmonics at f0) or quiet, as 16 bit samples at `rate`. */
function voice(parts, rate = RATE) {
  const total = parts.reduce((n, p) => n + Math.round(p.sec * rate), 0);
  const out = new Int16Array(total);
  let o = 0;
  for (const p of parts) {
    const n = Math.round(p.sec * rate);
    for (let i = 0; i < n; i++) {
      const x = (i / rate) * 2 * Math.PI * (p.f0 || 0);
      out[o + i] = p.f0 ? Math.round(9000 * (p.amp || 1) * (0.6 * Math.sin(x) + 0.3 * Math.sin(2 * x) + 0.1 * Math.sin(3 * x))) : Math.round((Math.random() - 0.5) * 40);
    }
    o += n;
  }
  return out;
}

/** A stereo 44.1 kHz WAV of the same sound. */
function stereoWav(samples16k) {
  const rate = 44100;
  const n = Math.floor(samples16k.length * rate / RATE);
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0, 'ascii'); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii'); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii'); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const v = samples16k[Math.floor(i * RATE / rate)]; buf.writeInt16LE(v, 44 + i * 4); buf.writeInt16LE(v, 46 + i * 4); }
  return buf;
}

function fakeServer() {
  const cmds = new Map();
  const routes = new Map();
  return { command: (name, fn) => cmds.set(name, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn), call: (name, d) => cmds.get(name)(d), routes };
}

const SAID = [
  'Bom dia, hoje a aula é sobre fotossíntese e respiração celular.',
  'Professora, a fotossíntese acontece só nas folhas?',
  'Ela acontece nos cloroplastos, que ficam principalmente nas folhas. Ficou decidido que a prova será na sexta.',
  'Vocês precisam ler o capítulo três até segunda.'
];

describe('audio', () => {
  it('reads a stereo 44.1 kHz WAV as 16 kHz mono', () => {
    const src = voice([{ sec: 1, f0: 200 }]);
    const wav = stereoWav(src);
    expect(wavInfo(wav)).toMatchObject({ channels: 2, rate: 44100, bits: 16 });
    const out = wavTo16k(wav);
    expect(Math.abs(out.length - RATE)).toBeLessThan(5);
    expect(Math.max(...out.subarray(0, 2000))).toBeGreaterThan(5000);
    const back = int16ToWav(out);
    expect(wavInfo(back)).toMatchObject({ channels: 1, rate: RATE, bits: 16 });
    expect(wavInfo(Buffer.from('not a wav at all, just text that is long enough to look like a header'))).toBeNull();
  });
});

describe('notes by rules', () => {
  it('finds the summary, the decision, the task with its day, terms and flashcards', () => {
    const n = rulesNotes(SAID.map((text) => ({ text })), { lang: 'pt-BR' });
    expect(n.summary.length).toBeGreaterThan(20);
    expect(n.decisions).toEqual(['Ficou decidido que a prova será na sexta.']);
    expect(n.tasks[0]).toMatchObject({ task: 'Vocês precisam ler o capítulo três até segunda.', when: 'até segunda' });
    expect(n.terms.map((x) => x.term)).toContain('fotossíntese');
    expect(n.flashcards.length).toBeGreaterThan(0);
    expect(n.flashcards[0].front).toContain('_____');
    expect(sentences('Um. Dois! Três?').length).toBe(3);
  });

  it('a sentence heard twice counts once', () => {
    const n = rulesNotes([...SAID, ...SAID].map((text) => ({ text })), { lang: 'pt-BR' });
    const said = n.summary.split(/(?<=[.!?])\s+/);
    expect(new Set(said).size).toBe(said.length);
    expect(n.tasks.length).toBe(1);
    expect(n.decisions.length).toBe(1);
  });
});

describe('notes by the model', () => {
  const good = { title: 'Fotossíntese', summary: 'A aula explicou a fotossíntese nos cloroplastos.', decisions: ['Prova na sexta'], tasks: [{ task: 'Ler o capítulo 3', when: 'segunda' }], terms: [{ term: 'Cloroplasto', meaning: 'Organela da fotossíntese' }], flashcards: [{ front: 'Onde ocorre a fotossíntese?', back: 'Nos cloroplastos' }] };

  it('reads the JSON even with a fence or a think block around it', () => {
    expect(parseJson('<think>x</think>```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJson('Here: {"a":2} done')).toEqual({ a: 2 });
    expect(parseJson('no json')).toBeNull();
    expect(cleanNotes({ summary: 'short' })).toBeNull();
    expect(cleanNotes({ ...good, tasks: ['Fazer X'] }).tasks).toEqual([{ task: 'Fazer X' }]);
  });

  it('one part: the model notes; a bad answer: the rules notes', async () => {
    const asks = [];
    const n = await makeNotes(SAID.map((text) => ({ text })), { lang: 'pt-BR', ask: async (r) => { asks.push(r); return { text: JSON.stringify(good) }; } });
    expect(n.by).toBe('model');
    expect(n.flashcards).toEqual(good.flashcards);
    expect(asks[0].schema.required).toContain('flashcards');
    expect(asks[0].messages[0].content).toContain('Brazilian Portuguese');
    const bad = await makeNotes(SAID.map((text) => ({ text })), { lang: 'pt-BR', ask: async () => ({ text: 'I cannot' }) });
    expect(bad.by).toBe('rules');
    const down = await makeNotes(SAID.map((text) => ({ text })), { ask: async () => { throw new Error('model down'); } });
    expect(down).toMatchObject({ by: 'rules', note: 'model_failed' });
  });

  it('a long transcript is read in parts and merged', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => ({ text: `${SAID[i % 4]} (${i})` }));
    expect(transcriptParts(lines).length).toBeGreaterThan(1);
    let calls = 0;
    const n = await makeNotes(lines, { ask: async (r) => { calls++; return { text: JSON.stringify({ ...good, summary: r.messages[0].content.startsWith('Merge') ? 'The whole class, merged.' : good.summary }) }; } });
    expect(calls).toBe(transcriptParts(lines).length + 1);
    expect(n.summary).toBe('The whole class, merged.');
  });

  it('writes Markdown with every part', () => {
    const md = notesMarkdown({ title: 'Aula', created: Date.UTC(2026, 11, 1), duration: 600, notes: { ...good, by: 'model' }, transcript: [{ t0: 65, text: 'Bom dia', speaker: 'Pessoa 1' }] }, { summary: 'Resumo', speaker: 'Pessoa' });
    expect(md).toContain('# Aula');
    expect(md).toContain('## Resumo');
    expect(md).toContain('- [ ] Ler o capítulo 3, segunda');
    expect(md).toContain('| Onde ocorre a fotossíntese? | Nos cloroplastos |');
    expect(md).toContain('**1:05** Pessoa 1: Bom dia');
  });
});

describe('engine commands', () => {
  async function setup({ ask = null } = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-notes-'));
    const server = fakeServer();
    const frames = [];
    let k = 0;
    const heard = [];
    const voiceEngine = {
      status: async () => ({ stt: { ready: true, model: 'base' } }),
      transcribe: async (wav, lang) => { heard.push({ seconds: (wav.length - 44) / 2 / RATE, lang }); return { text: SAID[k++ % SAID.length] }; }
    };
    const api = registerNotes({ server, store: createNotesStore(home), voice: voiceEngine, ask, live: (type, data) => frames.push([type, data]), ffmpeg: () => null });
    return { home, server, frames, heard, api };
  }
  const waitDone = async (api) => { await new Promise((r) => setTimeout(r, 5)); await api.idle(); };

  it('a recorded class becomes a transcript with speaker turns and notes, and gives its flashcards to the study deck', async () => {
    const { home, server, frames, heard, api } = await setup();
    const { id } = await server.call('notes.create', { kind: 'class', lang: 'pt-BR' });
    const rec = voice([{ sec: 0.4 }, { sec: 2.2, f0: 115 }, { sec: 1.2 }, { sec: 1.8, f0: 225, amp: 0.5 }, { sec: 1.2 }, { sec: 2.5, f0: 118 }, { sec: 0.7 }, { sec: 1.5, f0: 116 }, { sec: 0.5 }]);
    const bytes = Buffer.from(rec.buffer);
    await server.call('notes.append', { id, base64: bytes.subarray(0, 64000).toString('base64') });
    const r = await server.call('notes.append', { id, base64: bytes.subarray(64000).toString('base64') });
    expect(r.seconds).toBeCloseTo(rec.length / RATE, 1);
    expect(await server.call('notes.process', { id })).toEqual({ started: true });
    await waitDone(api);
    const { note } = await server.call('notes.get', { id, labels: { speaker: 'Pessoa' } });
    expect(note.state).toBe('done');
    expect(heard.length).toBe(4);
    for (const h of heard) { expect(h.seconds).toBeLessThanOrEqual(25.5); expect(h.lang).toBe('pt-BR'); }
    expect(note.transcript.map((l) => l.speaker)).toEqual(['Pessoa 1', 'Pessoa 2', 'Pessoa 1', 'Pessoa 1']);
    expect(note.transcript[0].text).toBe(SAID[0]);
    expect(note.notes.by).toBe('rules');
    expect(note.notes.summary.length).toBeGreaterThan(20);
    expect(note.notes.decisions.length).toBe(1);
    expect(frames.some((f) => f[0] === 'notes.progress' && f[1].phase === 'transcribing')).toBe(true);
    expect(frames.at(-1)).toEqual(['notes.done', { id, lines: 4, by: 'rules' }]);
    const md = await server.call('notes.get', { id, format: 'md', labels: { summary: 'Resumo', speaker: 'Pessoa' } });
    expect(md.name).toMatch(/\.md$/);
    expect(md.text).toContain('## Resumo');
    expect(md.text).toContain('Pessoa 2:');
    const srt = await server.call('notes.get', { id, format: 'srt' });
    expect(srt.text).toContain('00:00:0');
    const cards = await server.call('notes.cards', { id });
    expect(cards.cards.length).toBeGreaterThan(0);
    expect(cards.subject.length).toBeGreaterThan(0);
    const list = (await server.call('notes.list', {})).notes;
    expect(list[0]).toMatchObject({ id, state: 'done', lines: 4, by: 'rules' });
    expect((await server.call('notes.remove', { id })).removed).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('an imported WAV is converted here; another file asks for ffmpeg; a model writes the notes', async () => {
    const ask = async () => ({ text: JSON.stringify({ title: 'Reunião de orçamento', summary: 'A equipe revisou o orçamento do projeto.', decisions: ['Aprovar o orçamento'], tasks: [{ task: 'Enviar a planilha', who: 'Ana', when: 'sexta' }], terms: [], flashcards: [] }) });
    const { server, api, heard } = await setup({ ask });
    const { id } = await server.call('notes.create', { kind: 'meeting', lang: 'pt-BR' });
    const wav = stereoWav(voice([{ sec: 0.3 }, { sec: 2, f0: 140 }, { sec: 0.5 }]));
    await server.call('notes.import', { id, name: 'reuniao.wav', base64: wav.toString('base64') });
    await server.call('notes.process', { id, lang: 'auto' });
    await waitDone(api);
    const { note } = await server.call('notes.get', { id });
    expect(note.state).toBe('done');
    expect(heard[0].lang).toBe('auto');
    expect(note.notes.by).toBe('model');
    expect(note.title).toBe('reuniao');
    expect(note.notes.tasks[0]).toEqual({ task: 'Enviar a planilha', who: 'Ana', when: 'sexta' });
    const b = await server.call('notes.create', {});
    await server.call('notes.import', { id: b.id, name: 'aula.mp3', base64: Buffer.from('ID3 not really an mp3 file').toString('base64') });
    expect(await server.call('notes.process', { id: b.id })).toMatchObject({ needsInstall: 'ffmpeg' });
  });

  it('says what is missing and refuses what it cannot do', async () => {
    const { server, api } = await setup();
    const { id } = await server.call('notes.create', {});
    await expect(server.call('notes.process', { id })).rejects.toMatchObject({ code: 'bad_request' });
    await server.call('notes.append', { id, base64: Buffer.from(new Int16Array(RATE).buffer).toString('base64') });
    await server.call('notes.process', { id });
    await waitDone(api);
    const { note } = await server.call('notes.get', { id });
    expect(note.state).toBe('error');
    expect(note.error.code).toBe('no_speech');
    await expect(server.call('notes.get', { id: 'nt_missing1' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(server.call('notes.create', { as: 'peer' })).rejects.toMatchObject({ code: 'forbidden' });
    const nostt = fakeServer();
    registerNotes({ server: nostt, store: createNotesStore(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-notes-'))), voice: { status: async () => ({ stt: { ready: false } }), transcribe: async () => ({}) } });
    const c = await nostt.call('notes.create', {});
    await nostt.call('notes.append', { id: c.id, base64: Buffer.alloc(3200).toString('base64') });
    expect(await nostt.call('notes.process', { id: c.id })).toEqual({ needsInstall: 'stt' });
  });
});
