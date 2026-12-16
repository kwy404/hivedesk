// What the phone can download to talk and make pictures offline, and which of it fits this phone.
// Every file is pinned (release tag or Hugging Face commit) with its size and SHA-256, checked by
// HiveNative.fetchAsset before it is used, like the chat models. Sources and how each number was read:
// docs/dev/android-inference-research.md section 5. Pure module (no DOM, no plugin), unit tested.
//
// Voice: sherpa-onnx's Whisper (speech to text, multilingual), Silero (when someone talks) and Piper voices
// (int8, about 21 MB each, with their phoneme data). Pictures: stable-diffusion.cpp with SDXS-512 (one
// step) on most phones and Stable Diffusion 1.5 with the LCM LoRA (four steps) on phones with 8 GB or more.

const GH = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const HF = 'https://huggingface.co';
const GB = 2 ** 30;

/** Silero voice activity detection, 644 KB. */
export const VAD = Object.freeze({
  id: 'silero-vad', name: 'Silero VAD', license: 'MIT', dir: 'voice', file: 'silero_vad.onnx', size: 643854,
  sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6', url: `${GH}/asr-models/silero_vad.onnx`
});

/**
 * Whisper for speech to text (int8). The archives also hold the float32 files and test recordings, which the
 * phone leaves out while unpacking (skip). minRamGB: base needs about 500 MB while it runs, tiny about 300 MB.
 */
export const STT = Object.freeze([
  Object.freeze({
    id: 'whisper-tiny', name: 'Whisper tiny', license: 'MIT', dir: 'voice', file: 'sherpa-onnx-whisper-tiny.tar.bz2', extract: 'tar.bz2',
    size: 116204861, sha256: 'c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1', url: `${GH}/asr-models/sherpa-onnx-whisper-tiny.tar.bz2`,
    skip: '^(test_wavs/|tiny-(encoder|decoder)\\.onnx$)', keep: 103e6, minRamGB: 0,
    encoder: 'tiny-encoder.int8.onnx', decoder: 'tiny-decoder.int8.onnx', tokens: 'tiny-tokens.txt'
  }),
  Object.freeze({
    id: 'whisper-base', name: 'Whisper base', license: 'MIT', dir: 'voice', file: 'sherpa-onnx-whisper-base.tar.bz2', extract: 'tar.bz2',
    size: 207557382, sha256: '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de', url: `${GH}/asr-models/sherpa-onnx-whisper-base.tar.bz2`,
    skip: '^(test_wavs/|base-(encoder|decoder)\\.onnx$)', keep: 161e6, minRamGB: 6,
    encoder: 'base-encoder.int8.onnx', decoder: 'base-decoder.int8.onnx', tokens: 'base-tokens.txt'
  })
]);

const voice = (locale, name, size, sha256) => Object.freeze({
  id: `piper-${name}`, locale, name, license: 'see the voice card (MODEL_CARD)', dir: 'voice', extract: 'tar.bz2',
  file: `vits-piper-${name}-int8.tar.bz2`, size, sha256, url: `${GH}/tts-models/vits-piper-${name}-int8.tar.bz2`,
  model: `${name}.onnx`, tokens: 'tokens.txt', data: 'espeak-ng-data'
});

/**
 * One Piper voice per language, the same voices as the desktop (src/voice/catalog.js) in their int8 form.
 * Japanese and Korean have no Piper voice: the phone's own voice speaks those.
 */
export const VOICES = Object.freeze([
  voice('pt-BR', 'pt_BR-faber-medium', 21336772, 'dbc8b1d7d729fd417ea78a350ed35696c928770ac93513d3f507bd4e88eee3fd'),
  voice('en', 'en_US-lessac-medium', 20969179, 'f1c6d0295cf16087b05f80fdca5b44daca5cd78e2c425d419a42ba34929805f9'),
  voice('es', 'es_ES-davefx-medium', 21171632, '8bb8ac1cefb727caec9bd9c6c3185c673c8b42c53bd29bb25d5a7715dac37125'),
  voice('fr', 'fr_FR-siwis-medium', 20914888, '3909cff9b3cfd4820c66aa13bf554315c82e34899c161f0b446ece372bc4b5ec'),
  voice('de', 'de_DE-thorsten-medium', 20949833, '07e240b7b9c1fc9211d5a69512f8cbe11b3286c2ed79c15c076ac6ed427fdf13'),
  voice('it', 'it_IT-paola-medium', 21143212, '2b975ed305391c056944a4dde67ee754dd824099503a860295bb4c1d724662d8'),
  voice('ru', 'ru_RU-irina-medium', 21149417, 'b0000a509f7551a80742eed5c43b8eb03f469cb9f0a42f6feee96ce0da0ebab8'),
  voice('zh-CN', 'zh_CN-xiao_ya-medium', 14016124, 'eab027e194e70289233cf12308373611fa4e2e96ef2d97354ef433ab663d831f')
]);

/** Whisper's language code for an app locale ('' lets Whisper detect it). */
export function whisperLang(locale) {
  const l = String(locale || '').toLowerCase();
  const base = l.split('-')[0];
  return ['pt', 'en', 'es', 'fr', 'de', 'it', 'ru', 'zh', 'ja', 'ko'].includes(base) ? base : '';
}

/** The Piper voice for a locale (pt-BR, then the base language), or null when only the system voice speaks it. */
export function voiceFor(locale) {
  const l = String(locale || '');
  return VOICES.find((v) => v.locale === l) || VOICES.find((v) => v.locale.split('-')[0] === l.split('-')[0]) || null;
}

const ramGB = (info) => (Number(info?.totalRam) || 0) / GB;

/** Whisper base on phones with 6 GB or more (better words), tiny below (faster, less memory). */
export function pickStt(info) {
  return ramGB(info) + 0.5 >= STT[1].minRamGB ? STT[1] : STT[0];
}

/**
 * Everything the offline voice needs for this phone and language, and what is still missing.
 * @param {{ info: any, locale: string, have?: Set<string> }} o have: names in the voice folder (files, and unpacked folders)
 */
export function voicePack(o) {
  const stt = pickStt(o.info);
  const tts = voiceFor(o.locale);
  const items = [VAD, stt, ...(tts ? [tts] : [])];
  const nameOf = (it) => (it.extract ? it.file.replace(/\.tar\.bz2$/, '') : it.file);
  const have = o.have || new Set();
  const missing = items.filter((it) => !have.has(nameOf(it)));
  return {
    stt, tts, items, missing,
    bytes: missing.reduce((n, it) => n + it.size, 0),
    ready: missing.length === 0,
    nameOf
  };
}

/** The file paths the native voice engine loads (HiveNative.voiceLoad), from the voice folder's path. */
export function voiceFiles(pack, voiceDir, locale) {
  const base = String(voiceDir || '').replace(/\/+$/, '');
  const sttDir = `${base}/${pack.nameOf(pack.stt)}`;
  const out = {
    vad: `${base}/${VAD.file}`,
    asr: { encoder: `${sttDir}/${pack.stt.encoder}`, decoder: `${sttDir}/${pack.stt.decoder}`, tokens: `${sttDir}/${pack.stt.tokens}`, lang: whisperLang(locale) }
  };
  if (pack.tts) {
    const ttsDir = `${base}/${pack.nameOf(pack.tts)}`;
    out.tts = { model: `${ttsDir}/${pack.tts.model}`, tokens: `${ttsDir}/${pack.tts.tokens}`, data: `${ttsDir}/${pack.tts.data}` };
  }
  return out;
}

/**
 * Which voice to use: the phone's own offline engines when they are there, else the system recognizer and
 * voice (which may need the network on many phones), else none.
 * @returns {'local'|'system'|'none'}
 */
export function chooseVoice({ localReady = false, systemAvailable = false } = {}) {
  if (localReady) return 'local';
  if (systemAvailable) return 'system';
  return 'none';
}

// ---------------------------------------------------------------- pictures

/** Picture models for the phone, smallest first. family/defaults follow src/image/models.json, so src/image/args.js builds the command. */
export const IMAGE_MODELS = Object.freeze([
  Object.freeze({
    id: 'sdxs-512', name: 'SDXS 512 (one step)', family: 'sd1', minRamGB: 3.5, sizes: [512, 384, 256],
    license: { id: 'openrail++', name: 'CreativeML OpenRAIL++-M' },
    defaults: { size: 512, steps: 1, cfg: 1, sampler: 'euler_a', scheduler: 'discrete', strength: 0.55 },
    cost: { stepSeconds: 4, loadSeconds: 6, basePixels: 262144 },
    files: [Object.freeze({
      role: 'model', dir: 'image', file: 'sdxs-512-tinySDdistilled_Q8_0.gguf', size: 682847200,
      sha256: '409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a',
      url: `${HF}/concedo/sdxs-512-tinySDdistilled-GGUF/resolve/3144d898d61492f8382ffcabec055733fc5b2a0e/sdxs-512-tinySDdistilled_Q8_0.gguf`
    })]
  }),
  Object.freeze({
    id: 'sd15-lcm', name: 'Stable Diffusion 1.5, fast (4 steps)', family: 'sd1', minRamGB: 7.5, sizes: [512, 384],
    license: { id: 'creativeml-openrail-m', name: 'CreativeML OpenRAIL-M' },
    defaults: { size: 512, steps: 4, cfg: 1, sampler: 'lcm', lora: 'lcm-lora-sdv1-5', strength: 0.6 },
    cost: { stepSeconds: 9, loadSeconds: 10, basePixels: 262144 },
    files: [
      Object.freeze({
        role: 'model', dir: 'image', file: 'stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf', size: 1566768416,
        sha256: 'b8944e9fe0b69b36ae1b5bb0185b3a7b8ef14347fe0fa9af6c64c4829022261f',
        url: `${HF}/second-state/stable-diffusion-v1-5-GGUF/resolve/031b5f5df991f511b3f5fa8fed6d99048ababb69/stable-diffusion-v1-5-pruned-emaonly-Q4_0.gguf`
      }),
      Object.freeze({
        role: 'lora', dir: 'image', file: 'lcm-lora-sdv1-5.safetensors', size: 134621556,
        sha256: '8f90d840e075ff588a58e22c6586e2ae9a6f7922996ee6649a7f01072333afe4',
        url: `${HF}/latent-consistency/lcm-lora-sdv1-5/resolve/main/pytorch_lora_weights.safetensors`
      })
    ]
  })
]);

export const imageModel = (id) => IMAGE_MODELS.find((m) => m.id === id) || null;
export const modelBytes = (m) => (m?.files || []).reduce((n, f) => n + f.size, 0);

/**
 * The picture model for this phone: the best one whose memory floor fits; null when none does.
 * quality 'best' asks for the bigger one even when a smaller one is already there.
 */
export function pickImageModel(info, { have = new Set(), quality = 'auto' } = {}) {
  const ram = ramGB(info);
  const fit = IMAGE_MODELS.filter((m) => ram + 0.5 >= m.minRamGB);
  if (!fit.length) return null;
  if (quality !== 'best') {
    // a model already downloaded wins over downloading a bigger one
    const ready = [...fit].reverse().find((m) => m.files.every((f) => have.has(f.file)));
    if (ready) return ready;
  }
  return fit[fit.length - 1];
}

/**
 * Where a picture is made. 'phone' when the phone can (runtime in the APK and a model that fits), unless
 * the person asked for the best quality and a computer is paired; 'computer' when paired; else 'none' with
 * the reason ('no_runtime' | 'too_small'). With 'auto', a paired computer that is connected right now makes
 * it (bigger models, no phone download, no hot phone), whatever mode the chat is in.
 * @param {{ info: any, runtime: boolean, paired: boolean, online?: boolean, want?: 'auto'|'phone'|'computer', have?: Set<string> }} o
 */
export function imageRoute(o) {
  const want = o.want || 'auto';
  const model = o.runtime ? pickImageModel(o.info, { have: o.have }) : null;
  if (want === 'computer' && o.paired) return { where: 'computer' };
  if (want === 'auto' && o.paired && o.online) return { where: 'computer' };
  if (model) return { where: 'phone', model }; // asked for the computer but none is paired: the phone still makes it
  if (o.paired) return { where: 'computer' };
  return { where: 'none', reason: o.runtime ? 'too_small' : 'no_runtime' };
}

/** Width and height for a model: its default size, never more than the phone can hold comfortably. */
export function imageSize(model, info) {
  const ram = ramGB(info);
  const sizes = model?.sizes || [512];
  const max = ram < 5 ? 384 : 512;
  return sizes.find((s) => s <= max) || sizes[sizes.length - 1];
}

/** Rough seconds a picture takes on this phone (shown before it starts), from the model's cost and the tuner's speed. */
export function imageSeconds(model, { size = 512, tps = 0 } = {}) {
  const c = model?.cost || { stepSeconds: 5, loadSeconds: 6, basePixels: 262144 };
  const px = (size * size) / c.basePixels;
  // the tuner's chat speed says how fast this phone is next to a mid phone (12 tokens a second on 0.5B)
  const factor = tps > 0 ? Math.min(3, Math.max(0.3, 12 / tps)) : 1;
  return Math.round(c.loadSeconds + c.stepSeconds * (model?.defaults?.steps || 1) * px * factor + 3 * px * factor);
}

// ---------------------------------------------------------------- speed options of the chat model

/** ggml types for the KV cache (HiveNative.setLoadOptions kv). */
export const KV = Object.freeze({ F16: 1, Q4_0: 2, Q8_0: 8 });

/** The KV cache type: q8_0 (half the memory of f16, same answers in practice), q4_0 under 6 GB. */
export function kvFor(info) {
  return ramGB(info) + 0.5 < 6 ? KV.Q4_0 : KV.Q8_0;
}

/**
 * The draft model for speculative decoding: the smallest model of the same family marked as a draft in the
 * phone catalog, smaller than the main one. null when there is none.
 * @param {any} model the chat model (an entry of the phone catalog, with family and params)
 * @param {any[]} catalog phone-models.js entries
 */
export function draftFor(model, catalog = []) {
  if (!model?.family) return null;
  const p = Number.parseFloat(model.params) || 0;
  const drafts = catalog.filter((m) => m.role === 'draft' && m.family === model.family && m.file !== model.file && (Number(m.params) || 0) < p * 0.5);
  return drafts.sort((a, b) => a.size - b.size)[0] || null;
}
