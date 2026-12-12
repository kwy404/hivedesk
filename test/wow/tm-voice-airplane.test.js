import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createTimeMachine, search, excluded } from '../../src/wow/timemachine.js';
import { seal, open, loadKey } from '../../src/wow/vault.js';
import { activeWindow, ocrPng, PRIVATE_TITLES } from '../../src/wow/osinfo.js';
import { createMyVoice, digitsSaid, phraseHeard, PHRASES } from '../../src/wow/myvoice.js';
import { pieces, runtimeFor, createClone } from '../../src/wow/clone.js';
import { createNetGuard, hostOf, createAirplane, createChecks } from '../../src/wow/airplane.js';
import { writeWav, readWav } from '../../src/wow/audio.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wow-'));
const PNG = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`picture ${n}`)]);
const noKeyring = { has: () => false, platform: 'linux' };

describe('time machine', () => {
  it('encrypts pictures and the index, reads the text, searches and jumps back', async () => {
    const home = tmp();
    let t = 1_700_000_000_000;
    let n = 0;
    const tm = createTimeMachine({ home, now: () => t, keyOptions: noKeyring, setTimer: () => null, clearTimer: () => {}, capture: async () => ({ png: PNG(++n), width: 800, height: 600 }), window: async () => ({ app: 'firefox', title: 'Notes' }), ocrKind: () => 'tesseract', ocr: async (png) => (png.toString().includes('1') ? 'Invoice number 4471 from Padaria Crumb' : 'Biology class: photosynthesis') });
    await expect(tm.enable({})).rejects.toMatchObject({ code: 'bad_request' });
    const st = await tm.enable({ yes: true, settings: { intervalSec: 30 } });
    expect(st).toMatchObject({ enabled: true, recording: true, key: 'file' });
    const a = await tm.snap(); await a.indexed;
    t += 60000;
    const b = await tm.snap(); await b.indexed;
    // nothing readable on disk: no PNG header, no text
    for (const f of fs.readdirSync(path.join(home, 'wow', 'tm', 'shots'))) expect(fs.readFileSync(path.join(home, 'wow', 'tm', 'shots', f)).subarray(1, 4).toString()).not.toBe('PNG');
    expect(fs.readFileSync(path.join(home, 'wow', 'tm', 'index.enc')).toString('latin1')).not.toContain('Invoice');
    const hits = (await tm.search({ q: 'padaria invoice' })).hits;
    expect(hits.length).toBe(1);
    expect(hits[0].snippet).toContain('Padaria');
    const m = await tm.moment(hits[0].id);
    expect(m.next).toBe(b.id);
    expect((await tm.picture(hits[0].id)).toString()).toContain('picture 1');
    expect((await tm.timeline()).total).toBe(2);
  });
  it('skips paused, excluded and private windows; keeps the limits; erases everything', async () => {
    const home = tmp();
    let t = 1_700_000_000_000;
    let win = { app: 'keepassxc', title: 'Passwords' };
    let n = 0;
    const tm = createTimeMachine({ home, now: () => t, keyOptions: noKeyring, setTimer: () => null, clearTimer: () => {}, capture: async () => ({ png: PNG(++n), width: 1, height: 1 }), window: async () => win, ocrKind: () => null });
    await tm.enable({ yes: true, settings: { excludeApps: ['KeePassXC'], retentionDays: 1 } });
    const snapTick = () => tm.snap();
    expect(await snapTick()).toEqual({ skipped: 'app' });
    win = { app: 'chrome', title: 'New Incognito Tab - Google Chrome' };
    expect(await snapTick()).toEqual({ skipped: 'private' });
    win = { app: 'code', title: 'main.js' };
    expect((await snapTick()).id).toBeTruthy();
    t += 2 * 86400000;
    await snapTick();
    expect((await tm.timeline()).total).toBe(1);
    expect(excluded({ app: 'x', title: 'InPrivate' }, { excludePrivate: false, excludeApps: [] })).toBeNull();
    expect(PRIVATE_TITLES.test('Navegação anônima')).toBe(true);
    const e = await tm.eraseAll();
    expect(e.removed).toBe(1);
    expect(fs.existsSync(path.join(home, 'wow', 'tm', 'index.enc'))).toBe(false);
    expect(fs.existsSync(path.join(home, 'wow', 'tm', 'key'))).toBe(false);
    expect(tm.state().enabled).toBe(false);
  });
  it('seals with AES-GCM and refuses a changed file; keeps the key with Windows protection', async () => {
    const k = Buffer.alloc(32, 7);
    const box = seal(k, Buffer.from('secret'));
    expect(open(k, box).toString()).toBe('secret');
    box[box.length - 1] ^= 1;
    expect(() => open(k, box)).toThrow();
    const dir = tmp();
    const run = async (cmd, args, o) => ({ stdout: Buffer.from(Buffer.from(`wrapped:${o.env.HD_IN}`).toString('base64').length > 40 && args.join(' ').includes('Unprotect') ? o.env.HD_IN.replace(/^/, '') : Buffer.from(`wrapped:${o.env.HD_IN}`).toString('base64')) });
    const first = await loadKey({ dir, platform: 'win32', run });
    expect(first.where).toBe('dpapi');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'key.json'), 'utf8')).where).toBe('dpapi');
    expect(fs.existsSync(path.join(dir, 'key'))).toBe(false);
  });
  it('asks the system for the window and the OCR', async () => {
    const calls = [];
    const run = async (cmd, args) => { calls.push(cmd); return { stdout: Buffer.from(cmd === 'osascript' ? 'Safari\tPrivate Browsing' : 'line one\n\nline two\n') }; };
    expect(await activeWindow({ platform: 'darwin', run })).toEqual({ app: 'Safari', title: 'Private Browsing' });
    expect(await ocrPng(PNG(1), { platform: 'linux', run, has: () => true })).toBe('line one\nline two');
    expect(calls).toEqual(['osascript', 'tesseract']);
    await expect(ocrPng(PNG(1), { platform: 'linux', run, has: () => false })).rejects.toMatchObject({ code: 'no_ocr' });
    expect(search([{ id: 'a', text: 'Relatório de vendas', title: '', app: '' }], 'relatorio vend').length).toBe(1);
  });
});

describe('your own voice', () => {
  const sine = (hz, s, rate = 16000) => Float32Array.from({ length: s * rate }, (_, i) => 0.4 * Math.sin((2 * Math.PI * hz * i) / rate));
  const wav = (s = 5, hz = 140) => Buffer.from(writeWav(sine(hz, s), 16000));

  it('hears the code in digits or words and the phrase', () => {
    expect(digitsSaid('Meu código é 4, 7, 1, 9.')).toBe('4719');
    expect(digitsSaid('my code is four seven one nine')).toBe('4719');
    const phrase = PHRASES.en.replace('{name}', 'Ana').replace('{code}', '4 7 1 9');
    expect(phraseHeard('I, Ana, agree that HiveDesk makes a voice from my own voice on this computer only. My code is 4719.', phrase, '4719', 'en').ok).toBe(true);
    expect(phraseHeard('I agree. My code is 1234.', phrase, '4719', 'en').ok).toBe(false);
  });
  it('makes a profile only from a live reading with the fresh code, then speaks a translation', async () => {
    const home = tmp();
    let heard = '';
    const voice = {
      transcribe: async () => ({ text: heard }),
      status: async () => ({ tts: { voices: [{ id: 'piper-en', locale: 'en', installed: true }, { id: 'piper-fr', locale: 'fr', installed: true }] } }),
      speak: async (d) => Buffer.from(writeWav(sine(d.voice === 'piper-en' ? 120 : 200, 2, 22050), 22050))
    };
    const clone = { status: () => ({ ready: false }) };
    const ask = async () => ({ text: 'Good morning, how are you?' });
    const mv = createMyVoice({ home, voice, clone, ask, check: () => ({ blocked: false }), platform: 'linux', has: () => false });
    await expect(mv.say({ text: 'oi' })).rejects.toMatchObject({ code: 'no_profile' });
    const s = mv.start({ lang: 'en', name: 'Ana' });
    expect(s.phrase).toContain(s.code);
    heard = 'I agree, my code is 0000';
    expect((await mv.consent({ nonce: s.nonce, wav: wav() })).accepted).toBe(false);
    // the nonce is used once
    await expect(mv.consent({ nonce: s.nonce, wav: wav() })).rejects.toMatchObject({ code: 'expired' });
    const s2 = mv.start({ lang: 'en', name: 'Ana' });
    heard = s2.phrase;
    await expect(mv.consent({ nonce: s2.nonce, wav: wav(2) })).rejects.toMatchObject({ code: 'too_short' });
    const s3 = mv.start({ lang: 'en', name: 'Ana' });
    heard = s3.phrase;
    const ok = await mv.consent({ nonce: s3.nonce, wav: wav(5, 140) });
    expect(ok.accepted).toBe(true);
    expect(Math.abs(ok.profile.pitch - 140)).toBeLessThan(8);
    const r = await mv.say({ text: 'Bom dia, tudo bem?', from: 'pt-BR', to: 'en' });
    expect(r).toMatchObject({ text: 'Good morning, how are you?', engine: 'closest', voice: 'piper-en' });
    const out = readWav(fs.readFileSync(mv.audioFile(r.id)));
    expect(out.seconds).toBeGreaterThan(1);
    expect((await mv.status()).mic.kind).toBe('none');
    expect((await mv.micSetup()).manual).toBe(true);
  });
  it('uses the own voice program for English when installed', async () => {
    const home = tmp();
    const voice = { transcribe: async () => ({ text: '' }), status: async () => ({ tts: { voices: [] } }), speak: async () => Buffer.alloc(0) };
    const spoken = [];
    const clone = { status: () => ({ ready: true }), speak: async (text) => { spoken.push(text); return [Buffer.from(writeWav(sine(130, 1, 24000), 24000))]; } };
    const mv = createMyVoice({ home, voice, clone, ask: async () => ({ text: 'Hello friend.' }), platform: 'linux', has: () => false });
    fs.mkdirSync(path.join(home, 'wow', 'myvoice'), { recursive: true });
    fs.writeFileSync(path.join(home, 'wow', 'myvoice', 'profile.json'), JSON.stringify({ created: 1, pitch: 130 }));
    const r = await mv.say({ text: 'Olá amigo.', from: 'pt-BR', to: 'en' });
    expect(r.engine).toBe('own');
    expect(spoken).toEqual(['Hello friend.']);
  });
  it('the own voice program: pinned builds, text pieces, the yes first', async () => {
    expect(runtimeFor('linux', 'x64').sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(runtimeFor('darwin', 'arm64').id).toBe('sherpa-mac');
    expect(runtimeFor('freebsd', 'x64')).toBeNull();
    expect(pieces('One. Two. Three.', 6)).toEqual(['One.', 'Two.', 'Three.']);
    const c = createClone({ home: tmp(), platform: 'linux', arch: 'x64' });
    expect(c.status()).toMatchObject({ ready: false, supported: true });
    await expect(c.install({})).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('airplane mode', () => {
  let guard;
  afterEach(() => guard?.off());
  it('reads the host of every call shape', () => {
    expect(hostOf(['https://example.org/x'])).toBe('example.org');
    expect(hostOf([{ host: 'api.github.com', port: 443 }])).toBe('api.github.com');
    expect(hostOf([443, 'example.org'])).toBe('example.org');
    expect(hostOf(['/tmp/sock'])).toBeNull();
    expect(hostOf([new URL('http://[::1]:8080/')])).toBe('::1');
  });
  it('refuses other computers and lets this computer through', async () => {
    guard = createNetGuard();
    const server = http.createServer((req, res) => res.end('ok')).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    guard.on();
    expect(() => http.get('http://example.org/')).toThrow(/airplane/);
    await expect(fetch('https://example.org/')).rejects.toThrow(/airplane/);
    const r = await fetch(`http://127.0.0.1:${server.address().port}/`);
    expect(await r.text()).toBe('ok');
    expect(guard.blocked().map((b) => b.host)).toEqual(['example.org', 'example.org']);
    guard.off();
    server.close();
  });
  it('runs every check with the network blocked and keeps the report', async () => {
    guard = createNetGuard();
    const home = tmp();
    const tts = Buffer.from(writeWav(Float32Array.from({ length: 22050 }, (_, i) => 0.3 * Math.sin(i / 5)), 22050));
    const run = async (type) => {
      if (type === 'image.status') return { runtime: { installed: false, bytes: 10 }, models: [{ id: 'm', selected: true, installed: false, bytes: 20 }] };
      if (type === 'knowledge.state') return { packs: [{ id: 'p' }] };
      if (type === 'knowledge.search') return { hits: [{ pack: 'p', url: 'A/Water', title: 'Water', packTitle: 'Wikipedia' }] };
      if (type === 'knowledge.read') return { title: 'Water', text: 'Water is a chemical substance with the formula H2O.' };
      if (type === 'files.make') return { bytes: 1234 };
      return {};
    };
    const voice = { status: async () => ({ stt: { ready: true }, tts: { ready: ['en'] } }), speak: async () => tts, transcribe: async () => ({ text: 'good morning' }) };
    const checks = createChecks({ run, ask: async () => { try { await fetch('https://example.org'); } catch { /* blocked */ } return { text: 'I work offline.' }; }, hasModel: () => true, voice, lang: 'en' });
    const a = createAirplane({ home, guard, checks });
    const rep = await a.check();
    expect(Object.fromEntries(rep.results.map((r) => [r.id, r.state]))).toEqual({ chat: 'ok', voice: 'ok', image: 'missing', wiki: 'ok', files: 'ok' });
    expect(rep.results.find((r) => r.id === 'image').missing.bytes).toBe(30);
    expect(rep.blocked).toBe(1);
    expect(rep.hosts).toEqual(['example.org']);
    expect(guard.active()).toBe(false);
    a.set(true);
    expect(guard.active()).toBe(true);
    expect(createAirplane({ home, guard: createNetGuard(), checks }).status()).toMatchObject({ on: true, last: { blocked: 1 } });
    a.set(false);
  });
});
