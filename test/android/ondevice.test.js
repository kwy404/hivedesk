// The phone's offline voice, pictures and speed options, with a fake HiveNative plugin: the voice pack and
// picture model fit the phone and are pinned, the offline voice feeds the same conversation loop as the
// system one (heard turns, hold to talk, the next sentence prepared while one plays), pictures run the
// desktop's sd.cpp arguments with progress and cancel, the speed options keep the fastest setting and the
// speed report says which numbers were measured and which estimated.
import { describe, it, expect } from 'vitest';
import {
  VAD, STT, VOICES, whisperLang, voiceFor, pickStt, voicePack, voiceFiles, chooseVoice, IMAGE_MODELS, imageModel, modelBytes,
  pickImageModel, imageRoute, imageSize, imageSeconds, KV, kvFor, draftFor
} from '../../android/web/ondevice.js';
import { extraOptions, pickExtra, tuneExtras, speedReport } from '../../android/web/speed.js';
import { createLocalVoice } from '../../android/web/voice-local.js';
import { createLocalImage } from '../../android/web/image-local.js';
import { createSpeaker, createConversation } from '../../android/web/voice.js';
import { buildSdArgs } from '../../src/image/args.js';
import { createProgressParser } from '../../src/image/progress.js';
import { CATALOG } from '../../android/web/models.js';
import PHONE from '../../android/web/phone-models.js';
import en from '../../i18n/parts/android.en.json' with { type: 'json' };

const GB = 2 ** 30;
const SHA = /^[0-9a-f]{64}$/;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A fake plugin: events by name, assets per folder, and the calls it got. */
function fakeHive({ voice = [], image = [], runtime = true, imageAvailable = true } = {}) {
  const listeners = {};
  const calls = [];
  const h = {
    calls,
    assetsNow: { voice: voice.map((name) => ({ name, ok: true, size: 1 })), image: image.map((name) => ({ name, ok: true, size: 10 })) },
    emit(ev, data) { for (const fn of listeners[ev] || []) fn(data); },
    addListener(ev, fn) { (listeners[ev] ||= new Set()).add(fn); return Promise.resolve({ remove: () => listeners[ev].delete(fn) }); },
    async assets() { return h.assetsNow; },
    async paths() { return { files: '/d/files', cache: '/d/cache', voice: '/d/files/voice', image: '/d/files/image' }; },
    async voiceStatus() { return { runtime, asr: false, vad: false }; },
    async fetchAsset(o) {
      calls.push(['fetchAsset', o]);
      h.emit('download', { file: o.file, received: o.size / 2, total: o.size });
      h.assetsNow[o.dir].push({ name: o.extract ? o.file.replace(/\.tar\.bz2$/, '') : o.file, ok: true, size: o.size });
      return { file: o.file };
    },
    async deleteAsset(o) { calls.push(['deleteAsset', o]); h.assetsNow[o.dir] = h.assetsNow[o.dir].filter((x) => x.name !== o.name); },
    async cancelDownload() { calls.push(['cancelDownload']); },
    async voiceLoad(o) { calls.push(['voiceLoad', o]); },
    async listenStart(o) { calls.push(['listenStart', o]); },
    async listenStop() { calls.push(['listenStop']); return { text: h.holdText || '' }; },
    async speak(o) { calls.push(['speak', o.text]); },
    async speakPrepare(o) { calls.push(['speakPrepare', o.text]); },
    async speakStop() { calls.push(['speakStop']); },
    async conversationStart(o) { calls.push(['conversationStart', o]); },
    async conversationEnd() { calls.push(['conversationEnd']); },
    async imageStatus() { return { available: imageAvailable, busy: false }; },
    async writeTemp(o) { calls.push(['writeTemp', o.name]); return { path: `/d/cache/pictures/${o.name}` }; },
    async imageCancel() { calls.push(['imageCancel']); },
    async imageRun(o) {
      calls.push(['imageRun', o]);
      if (h.imagePlan === 'hang') {
        return new Promise((_, reject) => { h.rejectImage = reject; });
      }
      for (const line of ['loading tensors from model', '  |=====>     | 1/1 - 3.20s/it', 'decode_first_stage completed']) h.emit('image', { line });
      return { path: o.output, base64: 'iVBORw0KGgo=', ms: 4200 };
    }
  };
  return h;
}

describe('the offline voice pack', () => {
  it('pins every file with its size and SHA-256 from the release or a Hugging Face commit', () => {
    for (const it of [VAD, ...STT, ...VOICES]) {
      expect(it.sha256).toMatch(SHA);
      expect(it.size).toBeGreaterThan(100000);
      expect(it.url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\/(asr|tts)-models\//);
    }
    for (const m of IMAGE_MODELS) for (const f of m.files) {
      expect(f.sha256).toMatch(SHA);
      expect(f.url).toMatch(/^https:\/\/huggingface\.co\//);
    }
    expect(IMAGE_MODELS[0].files[0].url).toMatch(/resolve\/[0-9a-f]{40}\//);
  });

  it('picks Whisper base on big phones and tiny on small ones, and the voice of the app language', () => {
    expect(pickStt({ totalRam: 4 * GB }).id).toBe('whisper-tiny');
    expect(pickStt({ totalRam: 8 * GB }).id).toBe('whisper-base');
    expect(voiceFor('pt-BR').name).toBe('pt_BR-faber-medium');
    expect(voiceFor('en').locale).toBe('en');
    expect(voiceFor('zh-CN').locale).toBe('zh-CN');
    expect(voiceFor('ja')).toBeNull();
    expect(whisperLang('pt-BR')).toBe('pt');
    expect(whisperLang('xx')).toBe('');
  });

  it('says what is missing, its size, and the paths the engine loads once it is there', () => {
    const empty = voicePack({ info: { totalRam: 4 * GB }, locale: 'pt-BR' });
    expect(empty.ready).toBe(false);
    expect(empty.missing.map((x) => x.id)).toEqual(['silero-vad', 'whisper-tiny', 'piper-pt_BR-faber-medium']);
    expect(empty.bytes).toBe(VAD.size + STT[0].size + voiceFor('pt-BR').size);
    const have = new Set(empty.items.map((it) => empty.nameOf(it)));
    const full = voicePack({ info: { totalRam: 4 * GB }, locale: 'pt-BR', have });
    expect(full.ready).toBe(true);
    expect(full.bytes).toBe(0);
    const f = voiceFiles(full, '/v/', 'pt-BR');
    expect(f.vad).toBe('/v/silero_vad.onnx');
    expect(f.asr).toEqual({ encoder: '/v/sherpa-onnx-whisper-tiny/tiny-encoder.int8.onnx', decoder: '/v/sherpa-onnx-whisper-tiny/tiny-decoder.int8.onnx', tokens: '/v/sherpa-onnx-whisper-tiny/tiny-tokens.txt', lang: 'pt' });
    expect(f.tts).toEqual({ model: '/v/vits-piper-pt_BR-faber-medium-int8/pt_BR-faber-medium.onnx', tokens: '/v/vits-piper-pt_BR-faber-medium-int8/tokens.txt', data: '/v/vits-piper-pt_BR-faber-medium-int8/espeak-ng-data' });
    // Japanese: Whisper hears it, the system voice speaks it
    const ja = voicePack({ info: { totalRam: 4 * GB }, locale: 'ja' });
    expect(ja.tts).toBeNull();
    expect(voiceFiles(ja, '/v', 'ja').tts).toBeUndefined();
  });

  it('uses the offline voice when it is ready, else the system one, else none', () => {
    expect(chooseVoice({ localReady: true, systemAvailable: true })).toBe('local');
    expect(chooseVoice({ localReady: false, systemAvailable: true })).toBe('system');
    expect(chooseVoice({})).toBe('none');
  });
});

describe('the offline voice in the app', () => {
  const make = (hive, locale = 'en') => createLocalVoice({ hive, info: async () => ({ totalRam: 4 * GB }), locale: () => locale });

  it('downloads only what is missing with one progress over the whole pack, then loads the engines once', async () => {
    const hive = fakeHive({ voice: ['silero_vad.onnx'] });
    const v = make(hive);
    expect((await v.status()).ready).toBe(false);
    const seen = [];
    await v.download({ onProgress: (p) => seen.push(p) });
    const fetched = hive.calls.filter((c) => c[0] === 'fetchAsset').map((c) => c[1]);
    expect(fetched.map((x) => x.file)).toEqual(['sherpa-onnx-whisper-tiny.tar.bz2', 'vits-piper-en_US-lessac-medium-int8.tar.bz2']);
    expect(fetched[0]).toMatchObject({ extract: 'tar.bz2', skip: STT[0].skip, sha256: STT[0].sha256, size: STT[0].size });
    const total = STT[0].size + voiceFor('en').size;
    expect(seen.every((p) => p.total === total)).toBe(true);
    expect(seen.at(-1).received).toBe(total);
    expect((await v.status()).ready).toBe(true);
    await v.load();
    await v.load();
    expect(hive.calls.filter((c) => c[0] === 'voiceLoad')).toHaveLength(1);
  });

  it('does not load before the pack is there, and remove deletes it', async () => {
    const hive = fakeHive();
    const v = make(hive);
    await expect(v.load()).rejects.toMatchObject({ code: 'voice_missing' });
    const hive2 = fakeHive({ voice: ['silero_vad.onnx', 'sherpa-onnx-whisper-tiny', 'vits-piper-en_US-lessac-medium-int8'] });
    const v2 = make(hive2);
    await v2.remove();
    expect(hive2.calls.filter((c) => c[0] === 'deleteAsset')).toHaveLength(3);
    expect((await v2.status()).ready).toBe(false);
  });

  it('hands the conversation loop each heard turn, barge-in and the headset button as events', async () => {
    const hive = fakeHive({ voice: ['silero_vad.onnx', 'sherpa-onnx-whisper-tiny', 'vits-piper-en_US-lessac-medium-int8'] });
    const v = make(hive);
    const barges = [];
    v.on('barge', () => barges.push('barge'));
    v.on('button', () => barges.push('button'));
    const heard = v.speech.listen();
    await tick(); await tick(); await tick();
    expect(hive.calls.find((c) => c[0] === 'listenStart')[1]).toEqual({ hold: false, bargeIn: true });
    hive.emit('voice', { type: 'heard', text: '  what time is it  ' });
    expect(await heard).toBe('what time is it');
    // a turn heard while nobody waits is kept for the next listen
    hive.emit('voice', { type: 'heard', text: 'and the date' });
    expect(await v.speech.listen()).toBe('and the date');
    hive.emit('voice', { type: 'barge' });
    hive.emit('voice', { type: 'button' });
    expect(barges).toEqual(['barge', 'button']);
    const waiting = v.speech.listen();
    await tick(); await tick();
    await v.speech.stop();
    expect(await waiting).toBe('');
  });

  it('hold to talk returns everything said until release', async () => {
    const hive = fakeHive({ voice: ['silero_vad.onnx', 'sherpa-onnx-whisper-tiny', 'vits-piper-en_US-lessac-medium-int8'] });
    const v = make(hive);
    await v.hold.start();
    hive.holdText = ' send it to Ana ';
    expect(await v.hold.stop()).toBe('send it to Ana');
    expect(hive.calls.find((c) => c[0] === 'listenStart')[1]).toEqual({ hold: true, bargeIn: false });
  });

  it('the conversation starts and ends the lock screen session', async () => {
    const hive = fakeHive();
    const v = make(hive);
    await v.start({ title: 'T', text: 'x', end: 'End' });
    await v.end();
    const names = hive.calls.map((c) => c[0]);
    expect(names).toContain('conversationStart');
    expect(names.slice(-3)).toEqual(['listenStop', 'speakStop', 'conversationEnd']);
  });
});

describe('speaking sentences with the offline voice', () => {
  it('prepares the next sentence while one plays, so there is no gap', async () => {
    const log = [];
    let release;
    const tts = {
      speak: (s) => { log.push(`speak:${s}`); return new Promise((r) => { release = r; }); },
      prepare: (s) => log.push(`prepare:${s}`),
      stop: async () => {}
    };
    const sp = createSpeaker(tts);
    sp.push('One sentence here. Second sentence here. ');
    await tick();
    sp.push('Third one. ');
    const done = sp.end();
    for (let i = 0; i < 6 && release; i++) { const r = release; release = null; r(); await tick(); await tick(); }
    await done;
    expect(log[0]).toMatch(/^prepare:Second/);
    expect(log[1]).toMatch(/^speak:One/);
    expect(log.filter((x) => x.startsWith('speak:'))).toHaveLength(3);
  });

  it('runs the same conversation loop with the offline voice and stops the answer on barge-in', async () => {
    const hive = fakeHive({ voice: ['silero_vad.onnx', 'sherpa-onnx-whisper-tiny', 'vits-piper-en_US-lessac-medium-int8'] });
    const v = createLocalVoice({ hive, info: async () => ({ totalRam: 4 * GB }), locale: () => 'en' });
    let aborted = false;
    const states = [];
    const conv = createConversation({
      speech: v.speech, tts: v.tts, lang: 'en',
      ask: (heard, onPiece, signal) => new Promise((resolve) => {
        onPiece('Sure, here it goes. ');
        signal.addEventListener('abort', () => { aborted = true; resolve({ text: '', stopped: true }); });
      }),
      onState: (s) => states.push(s)
    });
    conv.start();
    for (let i = 0; i < 5; i++) await tick();
    hive.emit('voice', { type: 'heard', text: 'tell me a story' });
    for (let i = 0; i < 5; i++) await tick();
    expect(states).toContain('speaking');
    await conv.interrupt();
    expect(aborted).toBe(true);
    expect(hive.calls.some((c) => c[0] === 'speakStop')).toBe(true);
    await conv.stop();
    expect(states.at(-1)).toBe('idle');
  });
});

describe('pictures on the phone', () => {
  it('picks SDXS on mid phones, SD 1.5 with LCM on 8 GB phones, none on tiny ones, and keeps a downloaded one', () => {
    expect(pickImageModel({ totalRam: 2 * GB })).toBeNull();
    expect(pickImageModel({ totalRam: 4 * GB }).id).toBe('sdxs-512');
    expect(pickImageModel({ totalRam: 8 * GB }).id).toBe('sd15-lcm');
    expect(pickImageModel({ totalRam: 8 * GB }, { have: new Set(['sdxs-512-tinySDdistilled_Q8_0.gguf']) }).id).toBe('sdxs-512');
    expect(pickImageModel({ totalRam: 8 * GB }, { have: new Set(['sdxs-512-tinySDdistilled_Q8_0.gguf']), quality: 'best' }).id).toBe('sd15-lcm');
    expect(modelBytes(imageModel('sd15-lcm'))).toBe(1566768416 + 134621556);
    expect(imageSize(imageModel('sdxs-512'), { totalRam: 4 * GB })).toBe(384);
    expect(imageSize(imageModel('sdxs-512'), { totalRam: 8 * GB })).toBe(512);
    expect(imageSeconds(imageModel('sdxs-512'), { size: 512, tps: 12 })).toBeGreaterThan(5);
  });

  it('makes pictures on the phone when it can, on the computer when asked or when the phone cannot', () => {
    const info = { totalRam: 6 * GB };
    expect(imageRoute({ info, runtime: true, paired: false }).where).toBe('phone');
    expect(imageRoute({ info, runtime: true, paired: true, want: 'computer' }).where).toBe('computer');
    expect(imageRoute({ info, runtime: false, paired: true }).where).toBe('computer');
    expect(imageRoute({ info, runtime: true, paired: true, online: true }).where).toBe('computer');
    expect(imageRoute({ info, runtime: true, paired: true, online: false }).where).toBe('phone');
    expect(imageRoute({ info, runtime: true, paired: true, online: true, want: 'phone' }).where).toBe('phone');
    expect(imageRoute({ info, runtime: false, paired: false })).toEqual({ where: 'none', reason: 'no_runtime' });
    expect(imageRoute({ info: { totalRam: 2 * GB }, runtime: true, paired: false })).toEqual({ where: 'none', reason: 'too_small' });
    // asked for the computer but none is paired: the phone still makes it
    expect(imageRoute({ info, runtime: true, paired: false, want: 'computer' }).where).toBe('phone');
  });

  it('runs the desktop sd.cpp arguments, reports progress and returns a PNG', async () => {
    const hive = fakeHive({ image: ['sdxs-512-tinySDdistilled_Q8_0.gguf'] });
    const img = createLocalImage({ hive, info: async () => ({ totalRam: 4 * GB }), buildSdArgs, createProgressParser, threads: () => 4 });
    expect(await img.status()).toMatchObject({ runtime: true, ready: true, missingBytes: 0 });
    const progress = [];
    const r = await img.generate({ prompt: 'a red bicycle', seed: 7, onProgress: (p) => progress.push(p) });
    expect(r.url).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(r.model).toBe('sdxs-512');
    const run = hive.calls.find((c) => c[0] === 'imageRun')[1];
    expect(run.output).toMatch(/^\/d\/cache\/pictures\/hd-\d+\.png$/);
    const a = run.args;
    expect(a[a.indexOf('-m') + 1] ?? a[a.indexOf('--model') + 1]).toBe('/d/files/image/sdxs-512-tinySDdistilled_Q8_0.gguf');
    expect(a).toContain('a red bicycle');
    expect(a[a.indexOf('--steps') + 1]).toBe('1');
    expect(a[a.indexOf('--cfg-scale') + 1]).toBe('1');
    expect(a[a.indexOf('-W') + 1] ?? a[a.indexOf('--width') + 1]).toBe('384');
    expect(progress.some((p) => p.phase === 'sampling')).toBe(true);
  });

  it('edits a picture from a data URL and cancels a running one', async () => {
    const hive = fakeHive({ image: ['sdxs-512-tinySDdistilled_Q8_0.gguf'] });
    const img = createLocalImage({ hive, info: async () => ({ totalRam: 4 * GB }), buildSdArgs, createProgressParser });
    await img.generate({ prompt: 'make it blue', init: 'data:image/png;base64,AAAA', strength: 0.5 });
    expect(hive.calls.some((c) => c[0] === 'writeTemp')).toBe(true);
    const args = hive.calls.find((c) => c[0] === 'imageRun')[1].args;
    expect(args.some((x) => /\/d\/cache\/pictures\/edit-\d+\.png$/.test(x))).toBe(true);
    await expect(img.generate({ prompt: 'x', init: 'data:text/plain;base64,AA' })).rejects.toMatchObject({ code: 'bad_request' });

    hive.imagePlan = 'hang';
    const ctrl = new AbortController();
    const p = img.generate({ prompt: 'slow', signal: ctrl.signal });
    for (let i = 0; i < 5; i++) await tick();
    ctrl.abort();
    await tick();
    expect(hive.calls.some((c) => c[0] === 'imageCancel')).toBe(true);
    hive.rejectImage(Object.assign(new Error('stopped'), { code: 'cancelled' }));
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('downloads the picture model with its checksum and removes it', async () => {
    const hive = fakeHive();
    const img = createLocalImage({ hive, info: async () => ({ totalRam: 4 * GB }), buildSdArgs, createProgressParser });
    const m = imageModel('sdxs-512');
    const seen = [];
    await img.download(m, { onProgress: (p) => seen.push(p) });
    expect(hive.calls.find((c) => c[0] === 'fetchAsset')[1]).toMatchObject({ dir: 'image', file: m.files[0].file, sha256: m.files[0].sha256, size: m.files[0].size });
    expect(seen.at(-1)).toEqual({ received: m.files[0].size, total: m.files[0].size });
    await img.remove();
    expect((await hive.assets()).image).toHaveLength(0);
  });
});

describe('speed options and the speed report', () => {
  it('tries the quantized cache, the GPU only when there is one, and the draft model when it is downloaded', () => {
    const ids = (o) => extraOptions(o).map((x) => x.id);
    expect(ids({ info: { totalRam: 4 * GB }, gpu: false, draft: null })).toEqual(['base', 'kv']);
    expect(ids({ info: { totalRam: 8 * GB }, gpu: true, draft: { file: 'd.gguf' } })).toEqual(['base', 'kv', 'gpu', 'draft']);
    expect(extraOptions({ info: { totalRam: 4 * GB } })[1].kv).toBe(KV.Q4_0);
    expect(kvFor({ totalRam: 8 * GB })).toBe(KV.Q8_0);
  });

  it('keeps the quantized cache on a tie, and a heavier option only when it is clearly faster', () => {
    expect(pickExtra([{ id: 'base', tps: 10 }, { id: 'kv', tps: 9.8 }]).id).toBe('kv');
    expect(pickExtra([{ id: 'base', tps: 10 }, { id: 'kv', tps: 9 }, { id: 'gpu', tps: 10.3 }]).id).toBe('base');
    expect(pickExtra([{ id: 'base', tps: 10 }, { id: 'kv', tps: 10 }, { id: 'draft', tps: 14 }]).id).toBe('draft');
    expect(pickExtra([{ id: 'base', tps: 0 }])).toBeNull();
  });

  it('measures each option, sets the winner on the plugin and says when the GPU was slower', async () => {
    const set = [];
    const hive = { devices: async () => ({ devices: [{ type: 'cpu' }, { type: 'gpu' }] }), setLoadOptions: async (o) => { set.push(o); } };
    const speed = { base: 10, kv: 10.1, gpu: 6, draft: 15 };
    const r = await tuneExtras({ hive, model: {}, threads: 4, info: { totalRam: 8 * GB }, draft: { file: 'draft.gguf' }, bench: async (cfg) => ({ tps: speed[cfg.id], accept: cfg.id === 'draft' ? 0.7 : null }) });
    expect(r).toMatchObject({ best: 'draft', draft: 'draft.gguf', draftMax: 4, gpuLayers: 0, gpuNote: 'gpu_slower' });
    expect(set.at(-1)).toEqual({ kv: KV.Q8_0, gpuLayers: 0, draft: 'draft.gguf', draftMax: 4 });
    expect(r.tried.map((x) => x.id)).toEqual(['base', 'kv', 'gpu', 'draft']);
    // an APK without a GPU backend: the note says so
    const r2 = await tuneExtras({ hive: { devices: async () => { throw new Error('no'); }, setLoadOptions: async () => {} }, model: {}, threads: 4, info: { totalRam: 4 * GB }, bench: async () => ({ tps: 5 }) });
    expect(r2.gpuNote).toBe('cpu_only_build');
  });

  it('labels measured and estimated numbers, and has words for every row', () => {
    const ref = CATALOG[0];
    const profile = {
      threads: 4, ref: { id: ref.id, tps: 12 }, measured: { [ref.id]: 12 },
      extras: { kv: KV.Q8_0, gpuLayers: 0, gpuNote: 'cpu_only_build', tried: [{ id: 'base', tps: 12, promptTps: 80 }, { id: 'draft', tps: 16, accept: 0.66 }] }
    };
    const label = (k) => en[`android.speed.${k}`] || k;
    const rep = speedReport({ profile, info: { model: 'Pixel', abi: 'arm64-v8a', cores: 8, totalRam: 8 * GB }, catalog: CATALOG, extra: { imageMs: 9000, imageModel: 'sdxs-512', imageSize: 512 }, label });
    const kinds = Object.fromEntries(rep.rows.map((r) => [r.key, r.kind]));
    expect(kinds[`model:${ref.id}`]).toBe('measured');
    expect(rep.rows.some((r) => r.key.startsWith('model:') && r.kind === 'estimated')).toBe(true);
    expect(kinds.image).toBe('measured');
    expect(rep.text).toContain('(measured)');
    expect(rep.text).toContain('(estimated)');
    expect(rep.text).toContain(en['android.speed.gpu.cpu_only_build']);
    for (const r of rep.rows) if (!r.name) expect(en[`android.speed.${r.key}`]).toBeTruthy();
  });

  it('finds the draft model of the same family for the bigger phone models', () => {
    const big = PHONE.find((m) => m.draft && m.role === 'chat');
    const d = draftFor(big, PHONE);
    expect(d.id).toBe(big.draft);
    expect(draftFor(PHONE.find((m) => m.role === 'draft'), PHONE)).toBeNull();
  });
});
