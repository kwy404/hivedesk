// The natural voices beside Piper: the pinned catalog (sherpa-onnx builds, Supertonic 3 and Kokoro packs, the voices
// of each pack), the pack download and unpack, the program's arguments, the Windows text path, and the engine
// routing a sentence to the natural voice or back to Piper.
import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { SHERPA_RUNTIMES, TTS_MODELS, NATURAL_VOICES, TTS_VOICES, sherpaRuntimeFor, ttsVoiceById, anyById, allVoicesFor, ttsModel } from '../../src/voice/catalog.js';
import { VoiceStore, packOf } from '../../src/voice/store.js';
import { sherpaArgs, textArg, sherpaEnv, withPause, pcm16, sherpaCanSay } from '../../src/voice/sherpa.js';
import { pcmToWav } from '../../src/voice/wav.js';
import { createVoiceEngine } from '../../src/voice/index.js';
import { CODES } from '../../i18n/index.js';

const roots = [];
const servers = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});
function home() {
  const h = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hd natural ')), 'Joana Ação', '.hivedesk');
  roots.push(path.dirname(path.dirname(h)));
  fs.mkdirSync(h, { recursive: true });
  return h;
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

describe('the natural voice catalog', () => {
  it('pins every sherpa-onnx build to one release with a GitHub digest', () => {
    const plats = new Set();
    for (const r of SHERPA_RUNTIMES) {
      expect(r.url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\/v1\.13\.8\/sherpa-onnx-v1\.13\.8-.+\.tar\.bz2$/);
      expect(r.url.endsWith(r.file)).toBe(true);
      expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(r.bytes).toBeGreaterThan(10e6);
      expect(r.binary).toBe('sherpa-onnx-offline-tts');
      plats.add(`${r.platform}-${r.arch}`);
    }
    expect([...plats].sort()).toEqual(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64']);
    expect(sherpaRuntimeFor('win32', 'x64').file).toMatch(/MT-Release/);
    expect(sherpaRuntimeFor('freebsd', 'x64')).toBe(null);
  });

  it('every natural voice belongs to a pinned pack, has a speaker, a language code and a unique id', () => {
    const ids = new Set(TTS_VOICES.map((v) => v.id));
    for (const v of NATURAL_VOICES) {
      const m = ttsModel(v.model);
      expect(m, v.id).toBeTruthy();
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\/tts-models\//);
      expect(v.files).toEqual([{ file: m.file, bytes: m.bytes, sha256: m.sha256, url: m.url }]);
      expect(v.bytes).toBe(m.bytes);
      expect(CODES).toContain(v.locale);
      expect(Number.isInteger(v.sid) && v.sid >= 0).toBe(true);
      expect(v.lang).toBeTruthy();
      expect(v.redistribute).toBe(true);
      expect(ids.has(v.id), v.id).toBe(false);
      ids.add(v.id);
      expect(ttsVoiceById(v.id)).toBe(v);
      expect(anyById(v.id)).toBe(v);
    }
    // the Brazilian female voice Piper lacks, and Japanese and Korean, which Piper has none of
    expect(NATURAL_VOICES.some((v) => v.locale === 'pt-BR' && v.family === 'kokoro' && v.sid === 42)).toBe(true);
    expect(allVoicesFor('ja').length).toBeGreaterThan(0);
    expect(allVoicesFor('pt-BR')[0].id).toBe('piper-pt_BR-faber-medium');
    for (const m of TTS_MODELS) expect(anyById(m.id)).toBe(m);
  });
});

describe('the sherpa-onnx program', () => {
  const kokoroPt = NATURAL_VOICES.find((v) => v.id === 'kokoro-pt-BR-dora');
  const kokoroEn = NATURAL_VOICES.find((v) => v.id === 'kokoro-en-heart');
  const superPt = NATURAL_VOICES.find((v) => v.id === 'supertonic-pt-BR-clara');

  it('passes only paths relative to the pack folder, the speaker, the language and the speed', () => {
    const a = sherpaArgs(superPt, { text: 'Oi', out: 'o.wav', threads: 2, lengthScale: 0.8 });
    expect(a).toContain('--sid=0');
    expect(a).toContain('--lang=pt');
    expect(a).toContain('--speed=1.25');
    expect(a).toContain('--output-filename=o.wav');
    expect(a[a.length - 1]).toBe('Oi');
    for (const x of a.filter((s) => s.includes('.onnx'))) expect(x).not.toMatch(/[/\\]/);
    const k = sherpaArgs(kokoroPt, { text: 'Oi', out: 'o.wav', lengthScale: 1.25 });
    expect(k).toContain('--sid=42');
    expect(k).toContain('--kokoro-lang=pt-br');
    expect(k).toContain('--kokoro-data-dir=espeak-ng-data');
    expect(k).toContain('--kokoro-length-scale=1.25');
    const e = sherpaArgs(kokoroEn, { text: 'Hi', out: 'o.wav' });
    expect(e).toContain('--kokoro-lexicon=lexicon-us-en.txt');
    expect(e.some((x) => x.startsWith('--kokoro-lang'))).toBe(false);
  });

  it('gets the text to the program as UTF-8 on Windows code pages, or says it cannot', () => {
    expect(textArg('ação', { platform: 'linux' })).toBe('ação');
    expect(textArg('plain', { platform: 'win32', acp: 932 })).toBe('plain');
    expect(textArg('ação', { platform: 'win32', acp: 65001 })).toBe('ação');
    const w = textArg('ação é', { platform: 'win32', acp: 1252 });
    // each character is the code page 1252 character of one UTF-8 byte: the C runtime gives the bytes back
    expect(w).toBe(new TextDecoder('windows-1252').decode(Buffer.from('ação é', 'utf8')));
    expect(w.length).toBe(Buffer.byteLength('ação é'));
    expect(textArg('да', { platform: 'win32', acp: 1251 })).toBe(new TextDecoder('windows-1251').decode(Buffer.from('да', 'utf8')));
    expect(textArg('ação', { platform: 'win32', acp: 932 })).toBe(null);
    expect(textArg('ação', { platform: 'win32', acp: null })).toBe(null);
    expect(sherpaCanSay('ação', { platform: 'linux' })).toBe(true);
  });

  it('finds its libraries next to bin', () => {
    const env = sherpaEnv('/x/sherpa/bin/sherpa-onnx-offline-tts', 'linux', { LD_LIBRARY_PATH: '/old' });
    expect(env.LD_LIBRARY_PATH).toBe(`${path.join('/x/sherpa', 'lib')}${path.delimiter}/old`);
    expect(sherpaEnv('/x/s/bin/p', 'darwin', {}).DYLD_LIBRARY_PATH).toBe(path.join('/x/s', 'lib'));
    expect(sherpaEnv('/x/s/bin/p', 'win32', { PATH: 'P' }).PATH.split(path.delimiter)).toEqual([path.dirname('/x/s/bin/p'), path.join('/x/s', 'lib'), 'P']);
  });

  it('adds the breath after a sentence at the voice rate', () => {
    const wav = pcmToWav(Buffer.alloc(44100 * 2), 44100);
    const out = withPause(wav, 100);
    expect(pcm16(out)).toMatchObject({ rate: 44100 });
    expect(pcm16(out).pcm.length).toBe(44100 * 2 + 4410 * 2);
    expect(withPause(wav, 0).length).toBe(wav.length);
    expect(() => pcm16(Buffer.from('nope'))).toThrow();
  });
});

function serve(body) {
  const s = http.createServer((req, res) => { res.writeHead(200, { 'content-length': body.length }); res.end(body); });
  servers.push(s);
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
}

describe('a natural voice pack on disk', () => {
  it('downloads the verified archive, unpacks it, drops the archive and removes the whole pack', async () => {
    const h = home();
    const store = new VoiceStore(h);
    const body = crypto.randomBytes(50_000);
    const url = await serve(body);
    const pack = { id: 'test-pack', kind: 'tts-model', name: 'Test pack', folder: 'pack-1', marker: 'model.onnx', bytes: body.length, files: [{ file: 'pack.tar.bz2', bytes: body.length, sha256: sha(body), url: `${url}/pack.tar.bz2` }] };
    expect(packOf(pack)).toBe(pack);
    await expect(store.install(pack)).rejects.toMatchObject({ code: 'needs_consent' });
    store.grant(pack);
    let unpacked = null;
    const untar = async (archive, dir) => { unpacked = archive; fs.mkdirSync(path.join(dir, 'pack-1'), { recursive: true }); fs.writeFileSync(path.join(dir, 'pack-1', 'model.onnx'), 'm'); };
    await store.install(pack, { untar });
    expect(path.basename(unpacked)).toBe('pack.tar.bz2');
    expect(fs.existsSync(unpacked)).toBe(false);
    expect(store.installed(pack)).toBe(true);
    expect(store.packDir(pack)).toBe(path.join(h, 'voice', 'engines', 'test-pack', 'pack-1'));
    store.remove(pack);
    expect(store.installed(pack)).toBe(false);
    expect(store.hasConsent(pack)).toBe(false);
  });

  it('an archive without the expected file is a clear error (an antivirus took it)', async () => {
    const store = new VoiceStore(home());
    const body = crypto.randomBytes(10_000);
    const url = await serve(body);
    const pack = { id: 'p2', kind: 'tts-model', name: 'P2', folder: 'f', marker: 'm', bytes: body.length, files: [{ file: 'p.tar.bz2', bytes: body.length, sha256: sha(body), url: `${url}/p` }] };
    store.grant(pack);
    await expect(store.install(pack, { untar: async () => {} })).rejects.toMatchObject({ code: 'quarantined' });
  });

  it('every voice of a pack is installed once the pack is', () => {
    const store = new VoiceStore(home());
    const dora = ttsVoiceById('kokoro-pt-BR-dora');
    const alex = ttsVoiceById('kokoro-pt-BR-alex');
    expect(store.installed(dora)).toBe(false);
    fs.mkdirSync(store.packDir(dora), { recursive: true });
    fs.writeFileSync(path.join(store.packDir(dora), 'model.int8.onnx'), 'x');
    expect(store.installed(alex)).toBe(true);
    expect(store.installed(ttsVoiceById('supertonic-pt-BR-clara'))).toBe(false);
  });
});

/** A fake sherpa-onnx: writes a short WAV where --output-filename says, in its working folder. */
function fakeSherpa(calls) {
  return (bin, args, opts) => {
    calls.push({ bin, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      const out = args.find((a) => a.startsWith('--output-filename=')).split('=')[1];
      fs.writeFileSync(path.join(opts.cwd, out), pcmToWav(Buffer.alloc(24000), 24000));
      child.emit('close', 0);
    });
    return child;
  };
}

describe.skipIf(!sherpaRuntimeFor())('the engine speaks with a natural voice', () => {
  function setup({ canSay = true } = {}) {
    const h = home();
    const rt = sherpaRuntimeFor();
    const bin = path.join(h, 'voice', 'runtime', rt.id, 'sherpa', 'bin', process.platform === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts');
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, '');
    const calls = [];
    const engine = createVoiceEngine({ home: h, bus: { emit() {}, live() {} }, hardware: async () => ({ cpus: 8, ramBytes: 16e9 }), spawnImpl: fakeSherpa(calls), canSay: () => canSay, acp: null });
    const dora = ttsVoiceById('kokoro-pt-BR-dora');
    fs.mkdirSync(engine.store.packDir(dora), { recursive: true });
    fs.writeFileSync(path.join(engine.store.packDir(dora), 'model.int8.onnx'), 'x');
    return { engine, calls, dora, bin };
  }

  it('routes the chosen natural voice to sherpa-onnx with the normalized text and says which voice spoke', async () => {
    const { engine, calls, dora, bin } = setup();
    engine.select({ tts: { locale: 'pt-BR', voice: dora.id } });
    const wav = await engine.speak({ text: 'Custa R$ 5,00.', lang: 'pt-BR', prosody: { pauseMs: 200 } });
    expect(wav.voiceId).toBe(dora.id);
    expect(pcm16(wav).pcm.length).toBe(24000 + 24000 * 0.2 * 2);
    expect(calls[0].bin).toBe(bin);
    expect(calls[0].opts.cwd).toBe(engine.store.packDir(dora));
    expect(calls[0].args).toContain('--sid=42');
    expect(calls[0].args[calls[0].args.length - 1]).toBe('Custa cinco reais.');
    // the temporary output is gone
    expect(fs.readdirSync(engine.store.packDir(dora)).filter((f) => f.endsWith('.wav'))).toEqual([]);
    const st = await engine.status();
    const v = st.tts.voices.find((x) => x.id === dora.id);
    expect(v).toMatchObject({ engine: 'sherpa', ready: true, available: true, needs: [], selected: true });
    expect(st.tts.voices.find((x) => x.id === 'supertonic-pt-BR-clara').needs).toEqual(['supertonic-pt-BR-clara']);
    expect(st.tts.engine).toMatchObject({ installed: true });
    expect(st.tts.ready).toContain('pt-BR');
  });

  it('asks for one voice per request, and falls back when the natural voice cannot speak here', async () => {
    const { engine, dora } = setup({ canSay: false });
    const st = await engine.status();
    expect(st.tts.voices.find((x) => x.id === dora.id)).toMatchObject({ available: false, ready: false });
    // no Piper on disk either: a clear "download a voice" instead of a broken sentence
    await expect(engine.speak({ text: 'Oi', lang: 'pt-BR', voice: dora.id })).rejects.toMatchObject({ code: 'needs_download' });
  });

  it('a program that fails gives its last error line', async () => {
    const { engine, dora } = setup();
    const failing = createVoiceEngine({
      home: path.dirname(engine.store.dir), bus: { emit() {}, live() {} }, canSay: () => true, acp: null,
      spawnImpl: () => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setImmediate(() => { c.stderr.emit('data', 'Elapsed seconds: 1\nError: bad model\n'); c.emit('close', 1); }); return c; }
    });
    await expect(failing.speak({ text: 'Oi', lang: 'pt-BR', voice: dora.id })).rejects.toMatchObject({ code: 'tts_failed', message: expect.stringContaining('bad model') });
  });
});

describe('the voice benchmark measures', async () => {
  const { pitchTrack, pitchVariation, scoresTable, SENTENCES, MAX_WER } = await import('../smoke/lib/voicebench.mjs');
  const tone = (f0At, secs = 1, rate = 16000) => {
    const out = new Float32Array(secs * rate);
    let ph = 0;
    for (let i = 0; i < out.length; i++) { ph += (2 * Math.PI * f0At(i / rate)) / rate; out[i] = 0.5 * Math.sin(ph); }
    return out;
  };

  it('a flat, robotic pitch scores near zero, a lively one scores more', () => {
    const flat = pitchVariation(pitchTrack(tone(() => 180)));
    const lively = pitchVariation(pitchTrack(tone((t) => 150 + 80 * t)));
    expect(flat).toBeLessThan(0.3);
    expect(lively).toBeGreaterThan(1.5);
    expect(pitchVariation([])).toBe(0);
  });

  it('a fixed test set in both languages, with numbers, dates, money and questions, and a limit per language', () => {
    expect(SENTENCES['pt-BR'].length).toBeGreaterThanOrEqual(10);
    expect(SENTENCES.en.length).toBeGreaterThanOrEqual(8);
    expect(SENTENCES['pt-BR'].join(' ')).toMatch(/R\$.*%|\d+\/\d+\/\d+|\?/);
    expect(MAX_WER['pt-BR']).toBeLessThan(0.5);
    const t = scoresTable([{ voice: 'v', lang: 'en', wer: 0.05, rtf: 0.3, firstMs: 900, medianMs: 700, pitchVar: 2.1 }]);
    expect(t.split('\n')[2]).toBe('| v | en | 5.0 % | 0.3 | 900 ms | 700 ms | 2.1 |');
  });
});

describe('the voice per device tier', async () => {
  const { recommendTts } = await import('../../src/voice/catalog.js');
  it('a capable computer gets the clearest natural voice that keeps up, a weak one Piper, the default stays Piper', () => {
    const strong = recommendTts('pt-BR', { cpus: 8, freeRamBytes: 8e9 });
    expect(strong.voice).toBe('piper-pt_BR-faber-medium');
    expect(strong.natural).toBe('supertonic-pt-BR-clara');
    expect(recommendTts('en', { cpus: 8, freeRamBytes: 8e9 }).natural).toBe('supertonic-en-fiona');
    const weak = recommendTts('pt-BR', { cpus: 2, freeRamBytes: 4e9 });
    expect(weak).toMatchObject({ voice: 'piper-pt_BR-edresson-low', weak: true, natural: null });
    expect(recommendTts('pt-BR', { cpus: 4, freeRamBytes: 1e9 }).natural).toBe(null);
    // a language with natural voices but none measured yet: nothing recommended over Piper
    expect(recommendTts('de', { cpus: 8, freeRamBytes: 8e9 }).natural).toBe(null);
    expect(recommendTts('ja', { cpus: 8 })).toMatchObject({ voice: null, engine: 'system' });
  });
});
