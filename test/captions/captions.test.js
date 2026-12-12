// Live captions: the text helpers (overlap of pieces, SRT and WebVTT, translations), the energy chunker and the
// speaker turns on synthetic sound, one session with a fake speech to text and a fake model, and the engine
// commands (save line by line, translate, stop, download as SRT, list, delete).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dedupeOverlap, formatTranscript, cleanTranslation, translateMessages, stamp, clockOf } from '../../ui/listen/text.js';
import { createChunker, segmentRecording, speakerTurns, pitch, RATE } from '../../ui/listen/chunker.js';
import { createCaptionSession } from '../../ui/captions/session.js';
import { registerCaptions, createCaptionStore } from '../../src/captions/plugin.js';

/** A voiced sound (a buzz with harmonics at f0 Hz) or silence, 16 kHz. */
function sound(parts) {
  const total = parts.reduce((n, p) => n + Math.round(p.sec * RATE), 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    const n = Math.round(p.sec * RATE);
    for (let i = 0; i < n; i++) {
      const x = (i / RATE) * 2 * Math.PI * (p.f0 || 0);
      out[o + i] = p.f0 ? (p.amp || 0.3) * (0.6 * Math.sin(x) + 0.3 * Math.sin(2 * x) + 0.1 * Math.sin(3 * x)) : (Math.random() - 0.5) * 0.002;
    }
    o += n;
  }
  return out;
}

function fakeServer() {
  const cmds = new Map();
  return { command: (name, fn) => cmds.set(name, fn), call: (name, d) => cmds.get(name)(d), cmds };
}

describe('text helpers', () => {
  it('removes the words two pieces share at the cut', () => {
    expect(dedupeOverlap('the cell makes energy', 'makes energy from sugar')).toBe('from sugar');
    expect(dedupeOverlap('Bom dia a todos.', 'todos, hoje vamos falar')).toBe('hoje vamos falar');
    expect(dedupeOverlap('', 'hello there')).toBe('hello there');
    expect(dedupeOverlap('one two', 'three four')).toBe('three four');
  });

  it('writes SRT, WebVTT, text and Markdown', () => {
    const lines = [{ t0: 0, t1: 2.5, text: 'Olá turma', translation: 'Hello class' }, { t0: 62.25, t1: 65, text: 'Vamos começar', speaker: 'Pessoa 2' }];
    expect(stamp(62.25)).toBe('00:01:02,250');
    expect(clockOf(3725)).toBe('1:02:05');
    const srt = formatTranscript(lines, 'srt');
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,500\nOlá turma\nHello class\n');
    expect(srt).toContain('2\n00:01:02,250 --> 00:01:05,000\nVamos começar');
    expect(formatTranscript(lines, 'vtt')).toMatch(/^WEBVTT\n\n00:00:00\.000 --> 00:00:02\.500/);
    expect(formatTranscript(lines, 'srt', { which: 'translation' })).toContain('Hello class');
    expect(formatTranscript(lines, 'txt', { title: 'Aula' })).toContain('[1:02] Pessoa 2: Vamos começar');
    expect(formatTranscript(lines, 'md')).toContain('**0:00** Olá turma  \nHello class');
  });

  it('asks the model for the translation only and cleans what it answers', () => {
    const m = translateMessages('Bom dia', 'en', { context: 'Olá', from: 'pt-BR' });
    expect(m[0].content).toContain('into English');
    expect(m[0].content).toContain('from Brazilian Portuguese');
    expect(m[1].content).toBe('Bom dia');
    expect(cleanTranslation('Translation: "Good morning"')).toBe('Good morning');
    expect(cleanTranslation('<think>hmm</think>Good morning\n\nNote: formal')).toBe('Good morning');
  });
});

describe('cutting sound into pieces', () => {
  it('the live chunker cuts at the pause and drops silence', () => {
    const s = sound([{ sec: 0.5 }, { sec: 1.6, f0: 140 }, { sec: 0.9 }, { sec: 2.0, f0: 140 }, { sec: 1.0 }]);
    const c = createChunker();
    const pieces = [];
    for (let i = 0; i < s.length; i += 320) pieces.push(...c.push(s.subarray(i, i + 320)));
    pieces.push(...c.flush());
    expect(pieces.length).toBe(2);
    expect(pieces[0].t0).toBeLessThan(0.6);
    expect(pieces[0].t1).toBeGreaterThan(2.0);
    expect(pieces[1].t1).toBeGreaterThan(4.9);
  });

  it('a long talk without pauses is cut at the maximum length', () => {
    const s = sound([{ sec: 16, f0: 150 }]);
    const c = createChunker({ maxMs: 7000 });
    const pieces = [...c.push(s), ...c.flush()];
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    for (const p of pieces) expect(p.t1 - p.t0).toBeLessThanOrEqual(7.05);
  });

  it('finds the pitch of a voice', () => {
    expect(Math.abs(pitch(sound([{ sec: 0.2, f0: 120 }])) - 120)).toBeLessThan(6);
    expect(Math.abs(pitch(sound([{ sec: 0.2, f0: 230 }])) - 230)).toBeLessThan(12);
    expect(pitch(sound([{ sec: 0.2 }]))).toBe(0);
  });

  it('splits a recording at pauses and guesses speaker turns from pitch and loudness', () => {
    const s = sound([{ sec: 0.4 }, { sec: 2, f0: 115 }, { sec: 1.5 }, { sec: 2, f0: 225, amp: 0.15 }, { sec: 1.5 }, { sec: 2, f0: 118 }, { sec: 0.6 }, { sec: 1.2, f0: 116 }, { sec: 0.5 }]);
    const segs = segmentRecording(s);
    expect(segs.length).toBe(4);
    expect(speakerTurns(segs)).toEqual([1, 2, 1, 1]);
    // pieces are never longer than the limit
    const long = segmentRecording(sound([{ sec: 60, f0: 140 }]), { maxSec: 25 });
    for (const g of long) expect(g.t1 - g.t0).toBeLessThanOrEqual(25.2);
    expect(long.length).toBeGreaterThanOrEqual(3);
  });
});

describe('a captions session', () => {
  it('reads each piece, saves the line, translates it and saves the translation', async () => {
    const calls = [];
    const said = ['Bom dia a todos', 'todos hoje vamos falar de células'];
    let k = 0;
    const session = createCaptionSession({
      lang: 'pt-BR', to: 'en',
      transcribe: async (wav) => { expect(wav[0]).toBe(0x52); return { text: said[k++] || '' }; },
      command: async (type, data) => {
        calls.push([type, data]);
        if (type === 'captions.start') return { id: 'cap_test01' };
        if (type === 'captions.translate') return { text: data.text === 'Bom dia a todos' ? 'Good morning everyone' : 'today we will talk about cells' };
        return {};
      }
    });
    await session.start();
    const s = sound([{ sec: 0.3 }, { sec: 1.5, f0: 140 }, { sec: 0.8 }, { sec: 1.8, f0: 140 }, { sec: 0.9 }]);
    for (let i = 0; i < s.length; i += 320) session.push(s.subarray(i, i + 320));
    const r = await session.stop();
    expect(session.lines.map((l) => l.text)).toEqual(['Bom dia a todos', 'hoje vamos falar de células']);
    expect(session.lines.map((l) => l.translation)).toEqual(['Good morning everyone', 'today we will talk about cells']);
    const types = calls.map((c) => c[0]);
    expect(types[0]).toBe('captions.start');
    expect(types.filter((x) => x === 'captions.push').length).toBe(4);
    expect(calls.find((c) => c[0] === 'captions.push' && c[1].line.update).length).toBe(2);
    expect(types.at(-1)).toBe('captions.stop');
    expect(r).toBeTruthy();
  });

  it('skips old translations when the model falls behind', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let n = 0;
    const session = createCaptionSession({
      to: 'en', maxBacklog: 1,
      transcribe: async () => ({ text: `line ${++n}` }),
      command: async (type) => { if (type === 'captions.start') return { id: 'cap_test02' }; if (type === 'captions.translate') { await gate; return { text: 'x' }; } return {}; }
    });
    await session.start();
    const parts = [];
    for (let i = 0; i < 5; i++) parts.push({ sec: 1.4, f0: 150 }, { sec: 0.8 });
    const s = sound(parts);
    for (let i = 0; i < s.length; i += 320) { session.push(s.subarray(i, i + 320)); if (i % 16000 === 0) await new Promise((r) => setTimeout(r, 1)); }
    await new Promise((r) => setTimeout(r, 20));
    release();
    await session.stop();
    expect(session.lines.length).toBe(5);
    expect(session.behind).toBeGreaterThan(0);
  });
});

describe('engine commands', () => {
  it('saves a transcript line by line, translates, stops and gives it back as SRT', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cap-'));
    const server = fakeServer();
    const frames = [];
    const asked = [];
    registerCaptions({ server, store: createCaptionStore(home), ask: async (req) => { asked.push(req); return { text: 'Translation: "Hello class"' }; }, voice: { status: async () => ({ stt: { ready: true, model: 'base' } }) }, live: (type, data) => frames.push([type, data]) });
    expect(await server.call('captions.status', {})).toEqual({ stt: { ready: true, model: 'base' }, translate: true, languages: expect.arrayContaining(['pt-BR', 'en']) });
    const { id } = await server.call('captions.start', { lang: 'pt-BR', to: 'en', source: 'system' });
    expect(id).toMatch(/^cap_/);
    await server.call('captions.push', { id, line: { t0: 0, t1: 2, text: 'Olá turma' } });
    const tr = await server.call('captions.translate', { text: 'Olá turma', to: 'en', from: 'pt-BR' });
    expect(tr.text).toBe('Hello class');
    expect(asked[0].messages[0].content).toContain('English');
    await server.call('captions.push', { id, line: { t0: 0, t1: 2, text: 'Olá turma', translation: tr.text, update: true } });
    await server.call('captions.push', { id, line: { t0: 2, t1: 4, text: 'Abram o livro' } });
    expect(frames.filter((f) => f[0] === 'captions.line').length).toBe(3);
    // nothing is lost if the app closes now: the file already has the lines
    const onDisk = JSON.parse(fs.readFileSync(path.join(home, 'captions', `${id}.json`), 'utf8'));
    expect(onDisk.lines.length).toBe(2);
    expect(onDisk.lines[0].translation).toBe('Hello class');
    expect(await server.call('captions.stop', { id })).toEqual({ id, lines: 2 });
    const srt = await server.call('captions.get', { id, format: 'srt' });
    expect(srt.name).toMatch(/\.srt$/);
    expect(srt.text).toContain('Olá turma\nHello class');
    const list = (await server.call('captions.list', {})).sessions;
    expect(list[0]).toMatchObject({ id, lines: 2, lang: 'pt-BR', to: 'en', source: 'system', title: 'Olá turma' });
    await expect(server.call('captions.translate', { text: 'x', to: 'xx' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(server.call('captions.get', { id: 'cap_nope000' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(server.call('captions.start', { as: 'peer' })).rejects.toMatchObject({ code: 'forbidden' });
    expect((await server.call('captions.remove', { id })).removed).toBe(true);
    expect((await server.call('captions.list', {})).sessions).toEqual([]);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('without a model the translation says so plainly', async () => {
    const server = fakeServer();
    registerCaptions({ server, store: createCaptionStore(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cap-'))) });
    await expect(server.call('captions.translate', { text: 'Olá', to: 'en' })).rejects.toMatchObject({ code: 'unavailable' });
  });
});
