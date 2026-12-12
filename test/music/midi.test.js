// MIDI files in and out, guitar tabs, the offline public domain pack and how song names are understood.
import { describe, it, expect } from 'vitest';
import { writeMidi, readMidi, tabFromNotes } from '../../src/music/midi.js';
import { pdPack, loadPiece, findPiece, classifySongPrompt, styleOf, parseMutopia, isMutopiaMidi } from '../../src/music/library.js';
import { parseRemake, keyIn, arrange, tracksFromMidi, changeMode } from '../../src/music/remake.js';

describe('MIDI', () => {
  it('writes and reads back notes, drums and tempo', () => {
    const notes = [{ t: 0, dur: 0.5, midi: 60, vel: 0.8 }, { t: 0.5, dur: 0.5, midi: 64, vel: 0.6 }];
    const bytes = writeMidi({ bpm: 90, tracks: [{ name: 'lead', notes, program: 80 }, { name: 'drums', hits: [{ t: 0, kind: 'kick', vel: 1 }, { t: 0.333, kind: 'snare', vel: 0.9 }] }] });
    const m = readMidi(bytes);
    expect(m.bpm).toBe(90);
    expect(m.tracks[0].notes.map((n) => n.midi)).toEqual([60, 64]);
    expect(m.tracks[0].notes[1].t).toBeCloseTo(0.5, 2);
    expect(m.tracks[0].program).toBe(80);
    expect(m.tracks[1].drums).toBe(true);
    expect(m.tracks[1].hits.map((h) => h.kind)).toEqual(['kick', 'snare']);
  });
  it('refuses what is not MIDI', () => { expect(() => readMidi(new Uint8Array(20))).toThrow(); });
  it('makes a guitar tab in standard tuning', () => {
    const r = tabFromNotes([{ t: 0, midi: 40 }, { t: 0.25, midi: 45 }, { t: 0.5, midi: 64 }], { bpm: 120 });
    expect(r.text.split('\n')).toHaveLength(6);
    expect(r.positions.map((p) => p.fret)).toEqual([0, 0, 0]);
  });
});

describe('public domain pack and song names', () => {
  it('every piece of the pack reads as MIDI with notes', () => {
    expect(pdPack().length).toBeGreaterThanOrEqual(10);
    for (const it of pdPack()) {
      const p = loadPiece(it.id);
      expect(p.midi.tracks.reduce((s, t) => s + t.notes.length, 0)).toBeGreaterThan(50);
      expect(it.license).toMatch(/Public Domain/);
    }
  });
  it('the real opening of Fur Elise', () => {
    const p = loadPiece('fur_elise');
    expect(p.midi.tracks[0].notes.slice(0, 9).map((n) => n.midi)).toEqual([76, 75, 76, 75, 76, 71, 74, 72, 69]);
  });
  it('finds pieces by name in several languages', () => {
    expect(findPiece('Fur Elise versao trap')?.id).toBe('fur_elise');
    expect(findPiece('toca para elisa no piano')?.id).toBe('fur_elise');
    expect(findPiece('トルコ行進曲をロックで')?.id).toBe('alla_turca');
    expect(findPiece('a calm song')).toBeNull();
  });
  it('a modern song is a style reference only', () => {
    expect(classifySongPrompt('Beatles In My Life').kind).toBe('named');
    expect(classifySongPrompt('algo no clima de Bohemian Rhapsody')).toMatchObject({ kind: 'named', name: 'Bohemian Rhapsody' });
    expect(classifySongPrompt('riff estilo Metallica').kind).toBe('named');
    expect(classifySongPrompt('uma musica calma para estudar').kind).toBe('none');
    expect(classifySongPrompt('Fur Elise versao trap').kind).toBe('pd');
  });
  it('style by rules, and by the chat model when it answers', async () => {
    expect((await styleOf('riff estilo Metallica')).style).toBe('rock');
    const turn = async () => ({ text: '{"bpm": 72, "minor": false, "mood": "romantic", "style": "piano", "era": "1960s"}' });
    expect(await styleOf('In My Life', { turn })).toMatchObject({ bpm: 72, mood: 'romantic', source: 'model' });
  });
  it('reads Mutopia search results and only takes their MIDI links', () => {
    const html = '<table class="table-bordered result-table"><tr><td>Ode to Joy</td><td>by L. V. Beethoven</td><td><a href="x">Public Domain</a></td><td><a href="https://www.mutopiaproject.org/ftp/BeethovenLv/ode/ode.mid">.mid file</a></td></table>';
    expect(parseMutopia(html)).toEqual([{ title: 'Ode to Joy', composer: 'L. V. Beethoven', license: 'Public Domain', url: 'https://www.mutopiaproject.org/ftp/BeethovenLv/ode/ode.mid' }]);
    expect(isMutopiaMidi('https://evil.example/ode.mid')).toBe(false);
  });
});

describe('remake words', () => {
  it('understands the owner examples', () => {
    expect(parseRemake('troca a bateria por trap')).toEqual([{ op: 'drums', style: 'trap' }]);
    expect(parseRemake('deixa mais lento e triste')).toEqual([{ op: 'tempo', factor: 0.85 }, { op: 'mood', mood: 'sad' }]);
    expect(parseRemake('muda o tom pra Dm')).toEqual([{ op: 'key', root: 2, minor: true }]);
    expect(parseRemake('faz versao acustica')).toEqual([{ op: 'acoustic' }]);
    expect(parseRemake('tira a voz')).toEqual([{ op: 'mute', role: 'vocals' }]);
    expect(parseRemake('make it 90 bpm')).toEqual([{ op: 'bpm', value: 90 }]);
  });
  it('keys in other languages', () => {
    expect(keyIn('cambia el tono a Re menor')).toEqual({ root: 2, minor: true });
    expect(keyIn('キーをEmに')).toEqual({ root: 4, minor: true });
    expect(keyIn('a calm song')).toBeNull();
  });
  it('major to minor moves the third, sixth and seventh', () => {
    expect(changeMode([{ m: 64 }, { m: 67 }, { m: 69 }, { m: 71 }], 0, true).map((n) => n.m)).toEqual([63, 67, 68, 70]);
  });
  it('arranges chords, bass and drums around a melody', () => {
    const mel = [60, 64, 67, 64, 65, 69, 72, 69].map((m, i) => ({ b: i, d: 1, m, v: 0.8 }));
    const a = arrange(mel, { style: 'rock' });
    expect(a.chords.map((c) => c.name)).toEqual(['C', 'F']);
    expect(a.tracks.map((t) => t.role)).toEqual(['melody', 'chords', 'bass', 'drums']);
  });
  it('MIDI tracks become note tracks with instruments', () => {
    const t = tracksFromMidi(loadPiece('ode_to_joy').midi);
    expect(t.length).toBeGreaterThan(0);
    expect(t.every((x) => x.notes.length && (x.instrument || x.kit))).toBe(true);
  });
});
