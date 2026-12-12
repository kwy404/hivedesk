import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { voiceOptions, speechEngine, missing, levelOf, createSmoother, syntheticLevel, createLatency, secondsText, styleId } from '../../ui/talk/model.js';
import { voiceStrings } from '../../src/voice/index.js';

const status = {
  stt: { ready: true },
  tts: {
    ready: ['pt-BR'],
    voices: [
      { id: 'a', locale: 'pt-BR', name: 'A', license: 'MIT', installed: true },
      { id: 'b', locale: 'pt-BR', label: 'B', accent: 'pt-PT', license: 'CC-BY-4.0', recommended: true, redistribute: true },
      { id: 'c', locale: 'pt-BR', label: 'C', selected: true, installed: true },
      { id: 'd', locale: 'en', label: 'D' },
    ],
  },
};

describe('talk view model', () => {
  it('lists the voices of a language, the selected one first, then the recommended one', () => {
    const v = voiceOptions(status, 'pt-BR');
    expect(v.map((x) => x.id)).toEqual(['c', 'b', 'a']);
    expect(v[1]).toMatchObject({ accent: 'pt-PT', license: 'CC-BY-4.0', bundlable: true });
    expect(v[2].accent).toBe('pt-BR');
    expect(voiceOptions(null, 'pt-BR')).toEqual([]);
  });

  it('picks the engine that speaks and says what is missing', () => {
    expect(speechEngine(status, 'pt-BR')).toBe('piper');
    expect(speechEngine(status, 'en', { systemAvailable: true })).toBe('system');
    expect(speechEngine(status, 'en')).toBe('none');
    expect(speechEngine(status, 'pt-BR', { muted: true })).toBe('none');
    expect(missing(status, 'pt-BR')).toEqual([]);
    expect(missing({ stt: { ready: false }, tts: { ready: [] } }, 'en')).toEqual(['stt', 'voice']);
    expect(missing({ stt: { ready: false }, tts: { ready: [] } }, 'en', { browserStt: true })).toEqual(['voice']);
  });

  it('measures loudness from frequency bytes and smooths it', () => {
    expect(levelOf(new Uint8Array(0))).toBe(0);
    expect(levelOf(new Uint8Array(128))).toBe(0);
    expect(levelOf(new Uint8Array(128).fill(255))).toBe(1);
    const sm = createSmoother();
    const up = sm.next(1);
    expect(up).toBeGreaterThan(0.5);
    const down = sm.next(0);
    expect(down).toBeLessThan(up);
    expect(down).toBeGreaterThan(0.3);
    sm.reset();
    expect(sm.value).toBe(0);
    for (let ms = 0; ms < 2000; ms += 37) {
      const l = syntheticLevel(ms);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(l).toBeLessThanOrEqual(1);
    }
  });

  it('keeps the latency of each turn and the median', () => {
    let t = 0;
    const lat = createLatency({ now: () => t });
    expect(lat.spoke()).toBeNull();
    for (const ms of [800, 600, 1200]) { lat.heard(); t += ms; lat.spoke(); }
    expect(lat.last).toBe(1200);
    expect(lat.median).toBe(800);
    lat.heard(); t += 400; lat.spoke();
    expect(lat.median).toBe(700);
    expect(lat.count).toBe(4);
    lat.heard(); lat.cancel();
    expect(lat.spoke()).toBeNull();
    expect(secondsText(800, 'pt-BR')).toBe('0,8 s');
    expect(secondsText(null)).toBe('');
    expect(styleId('serio')).toBe('serio');
    expect(styleId('rude')).toBe('amigavel');
  });
});

describe('voice strings per stream', () => {
  it('reads the talk stream over English and falls back to voice', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-vs-'));
    fs.writeFileSync(path.join(dir, 'talk.en.json'), JSON.stringify({ 'talk.a': 'A', 'talk.b': 'B' }));
    fs.writeFileSync(path.join(dir, 'talk.pt-BR.json'), JSON.stringify({ 'talk.a': 'A pt' }));
    fs.writeFileSync(path.join(dir, 'voice.en.json'), JSON.stringify({ 'voice.x': 'X' }));
    expect(voiceStrings('pt-BR', dir, 'talk')).toEqual({ 'talk.a': 'A pt', 'talk.b': 'B' });
    expect(voiceStrings('xx', dir, 'talk')).toEqual({ 'talk.a': 'A', 'talk.b': 'B' });
    expect(voiceStrings('en', dir)).toEqual({ 'voice.x': 'X' });
    expect(voiceStrings('en', dir, 'other')).toEqual({ 'voice.x': 'X' });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
