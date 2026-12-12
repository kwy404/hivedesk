// What the local voice can download: the speech to text models (whisper.cpp, multilingual), the
// whisper.cpp server build for this platform, the Piper text to speech program and one Piper voice
// per language. Every file has its exact size and SHA-256, so the consent dialog shows the real
// size and the download is verified like the chat models (src/brain/models.js downloadModel).
//
// Sources: huggingface.co/ggerganov/whisper.cpp (models), github.com/ggml-org/whisper.cpp release
// b5454 (server builds), github.com/rhasspy/piper release 2023.11.14-2 (Piper program) and
// huggingface.co/rhasspy/piper-voices (voices). Checksums were read from those sources (LFS oids
// and the release digests) or computed from the published files when no digest was published.

const HF_WHISPER = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
const GH_WHISPER = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454';
const GH_PIPER = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2';
const HF_PIPER = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';

/**
 * Speech to text models. ram: what whisper.cpp needs to run it (its README), so the choice can be
 * honest on a computer with little free memory. speed: rough real time factor on 4 CPU cores.
 */
export const STT_MODELS = [
  { id: 'tiny', name: 'Whisper tiny', file: 'ggml-tiny.bin', bytes: 77691713, sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21', ram: 273e6, quality: 1, cpuRtf: 0.15 },
  { id: 'base', name: 'Whisper base', file: 'ggml-base.bin', bytes: 147951465, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe', ram: 388e6, quality: 2, cpuRtf: 0.3 },
  { id: 'small', name: 'Whisper small', file: 'ggml-small.bin', bytes: 487601967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b', ram: 852e6, quality: 3, cpuRtf: 1 }
].map((m) => ({ ...m, kind: 'stt', license: 'MIT', source: 'huggingface.co/ggerganov/whisper.cpp', url: `${HF_WHISPER}/${m.file}` }));

/**
 * whisper.cpp server builds. A platform without a published build (macOS) uses a whisper-server the
 * user installed (Homebrew: brew install whisper-cpp), found on PATH or in HIVEDESK_WHISPER_SERVER.
 */
export const STT_RUNTIMES = [
  { id: 'whisper-win-x64-cpu', platform: 'win32', arch: 'x64', gpu: null, file: 'whisper-bin-x64.zip', bytes: 8928640, sha256: '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb' },
  { id: 'whisper-win-x64-cuda', platform: 'win32', arch: 'x64', gpu: 'cuda', file: 'whisper-bin-win-cuda-11.8.0-x64.zip', bytes: 284761231, sha256: 'e81c86c542be6e3d7b7245392d4e1c52ab6e5c61dbe38721754bc0ab59d4d027' },
  { id: 'whisper-win-arm64-cpu', platform: 'win32', arch: 'arm64', gpu: null, file: 'whisper-bin-win-cpu-arm64.zip', bytes: 4371193, sha256: '28c37e7b598c3d9bbfef94f3bd67f2ee6f12b7c86f3da5edcf5e4308d615ff6d' },
  { id: 'whisper-linux-x64-cpu', platform: 'linux', arch: 'x64', gpu: null, file: 'whisper-bin-ubuntu-x64.tar.gz', bytes: 10364195, sha256: 'a72becf15d7917f990f6313867a52638b82b7f9ef237fb0c980dac56a135781c' },
  { id: 'whisper-linux-arm64-cpu', platform: 'linux', arch: 'arm64', gpu: null, file: 'whisper-bin-ubuntu-arm64.tar.gz', bytes: 4608377, sha256: '6b95ebfc60447df48e70ef00a73bdc3f41679ed2d01ef465827206a2ff325149' }
].map((r) => ({ ...r, kind: 'stt-runtime', name: `whisper.cpp server (${r.gpu ? r.gpu.toUpperCase() : 'CPU'})`, license: 'MIT', source: 'github.com/ggml-org/whisper.cpp', url: `${GH_WHISPER}/${r.file}`, binary: 'whisper-server' }));

export const TTS_RUNTIMES = [
  { id: 'piper-win-x64', platform: 'win32', arch: 'x64', file: 'piper_windows_amd64.zip', bytes: 22477236, sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea' },
  { id: 'piper-linux-x64', platform: 'linux', arch: 'x64', file: 'piper_linux_x86_64.tar.gz', bytes: 26460462, sha256: 'a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992' },
  { id: 'piper-linux-arm64', platform: 'linux', arch: 'arm64', file: 'piper_linux_aarch64.tar.gz', bytes: 26004717, sha256: 'fea0fd2d87c54dbc7078d0f878289f404bd4d6eea6e7444a77835d1537ab88eb' },
  { id: 'piper-mac-x64', platform: 'darwin', arch: 'x64', file: 'piper_macos_x64.tar.gz', bytes: 19146927, sha256: 'ced85c0a3df13945b1e623b878a48fdc2854d5c485b4b67f62857cf551deaf8b' },
  { id: 'piper-mac-arm64', platform: 'darwin', arch: 'arm64', file: 'piper_macos_aarch64.tar.gz', bytes: 19146957, sha256: '6b1eb03b3735946cb35216e063e7eebcc33a6bbf5dd96ec0217959bf1cdcb0cc' }
].map((r) => ({ ...r, kind: 'tts-runtime', name: 'Piper', license: 'MIT', source: 'github.com/rhasspy/piper', url: `${GH_PIPER}/${r.file}`, binary: 'piper' }));

// Each voice is pinned to a commit of the voice library: the files under main are replaced now and then, and
// the newer exports name phonemes with more than one character, which the shipped Piper runtime cannot read
// ("Phonemes must be one codepoint"). rev is the newest commit whose voice works with that runtime.
const piperAt = (rev) => (rev ? HF_PIPER.replace(/\/resolve\/main$/, `/resolve/${rev}`) : HF_PIPER);
const voice = (locale, dir, name, onnxSha, jsonBytes, jsonSha, bytes = 63201294, extra = {}) => ({
  id: `piper-${name}`, kind: 'tts', locale, name, source: 'huggingface.co/rhasspy/piper-voices', quality: 'medium', ...extra,
  files: [
    // the local file name stays plain ASCII (fileBase) when the published one has an accent
    { file: `${extra.fileBase || name}.onnx`, bytes, sha256: onnxSha, url: `${piperAt(extra.rev)}/${dir}/${name}.onnx` },
    { file: `${extra.fileBase || name}.onnx.json`, bytes: jsonBytes, sha256: jsonSha, url: `${piperAt(extra.rev)}/${dir}/${name}.onnx.json` }
  ]
});

/**
 * Piper voices. The license is the one of the recordings the voice was trained on, read from each voice's
 * MODEL_CARD (Piper itself is MIT). redistribute: whether that license allows shipping the voice with the
 * app; every voice here is only downloaded on demand, after the user's yes. Piper publishes no Japanese or
 * Korean voice, and no female Brazilian voice. Brazilian users can pick among four Brazilian voices and a
 * European Portuguese accent; the low quality one (16 kHz) is the lighter fallback for weak computers.
 */
export const TTS_VOICES = [
  voice('en', 'en/en_US/lessac/medium', 'en_US-lessac-medium', '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f', 4885, 'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0', 63201294, { rev: '5e5cbfd83ff2692b1220d72e3effc4a4a62c6dd7', license: 'Blizzard 2013 Lessac license (non commercial)', redistribute: false, accent: 'en-US', score: { wer: 0.037, rtf: 0.49 } }),
  voice('pt-BR', 'pt/pt_BR/faber/medium', 'pt_BR-faber-medium', '858555e3a064209c57088fe6bd70c4c3dc54d03eaa00c45d5ecaf43a33f95aa7', 4855, '7e694de195ae3fc36dd732c445eb04fb49b649854893cb5506b978f0d50a1d6f', 63201294, { rev: 'ae9d8352b73c1b1750748843e753a504b00e05b0', license: 'CC0', redistribute: true, accent: 'pt-BR', label: 'Faber', score: { wer: 0.059, rtf: 0.47 } }),
  voice('pt-BR', 'pt/pt_BR/cadu/medium', 'pt_BR-cadu-medium', '765f0809a6ea9035d4a6d0d008dbf8876e68b2dd32029312672fa8f405bdb535', 5040, '5fe03aa3d4901880554905b12075713cd552598c8a350455a1ec73f8b4e6be19', 62950044, { rev: 'e7229f7d33a10e145e109b886d661984201ac3c4', license: 'CC0', redistribute: true, accent: 'pt-BR', label: 'Cadu' }),
  voice('pt-BR', 'pt/pt_BR/jeff/medium', 'pt_BR-jeff-medium', '3a6f4c46355813c2b7bbc4d16b6d13d60ed72074b952a393baace82a7d0c94b5', 5041, '7bf8145b572b36806f5ce0f1d3322b6711975bc7d0473e8d36fced4a9ec0030d', 62950044, { rev: 'e7229f7d33a10e145e109b886d661984201ac3c4', license: 'CC0', redistribute: true, accent: 'pt-BR', label: 'Jeff' }),
  voice('pt-BR', 'pt/pt_BR/edresson/low', 'pt_BR-edresson-low', 'de4cecee38b30bb1a6378a337af605d59f0c377df702c6a6752870db8991cd84', 4168, 'f138992d2e777d1e3aa0bbb14c2d324307b0f342c1bcf20978765b3bea506c56', 63104526, { rev: '5e5cbfd83ff2692b1220d72e3effc4a4a62c6dd7', license: 'CC BY 4.0 (credit: Edresson Casanova, TTS-Portuguese-Corpus)', redistribute: true, accent: 'pt-BR', label: 'Edresson', quality: 'low' }),
  voice('pt-BR', 'pt/pt_PT/tug%C3%A3o/medium', 'pt_PT-tug%C3%A3o-medium', '223a7aaca69a155c61897e8ada7c3b13bc306e16c72dbb9c2fed733e2b0927d4', 5026, 'fe0918dfc0f1a89264a6eea4afe8e95d8e9fed3cc6c81b5c2f87fcb2b50c7320', 63201294, { rev: '2f358b6a560e3a913ebf509b2f3344f20b367f94', license: 'CC0', redistribute: true, accent: 'pt-PT', label: 'Tugão', id: 'piper-pt_PT-tugao-medium', fileBase: 'pt_PT-tugao-medium' }),
  voice('es', 'es/es_ES/davefx/medium', 'es_ES-davefx-medium', '6658b03b1a6c316ee4c265a9896abc1393353c2d9e1bca7d66c2c442e222a917', 4817, '0e0dda87c732f6f38771ff274a6380d9252f327dca77aa2963d5fbdf9ec54842', 63201294, { rev: 'e7229f7d33a10e145e109b886d661984201ac3c4', license: 'CC0', redistribute: true, accent: 'es-ES' }),
  voice('fr', 'fr/fr_FR/siwis/medium', 'fr_FR-siwis-medium', '641d1ab097da2b81128c076810edb052b385decc8be3381814802a64a73baf99', 4875, '39479916c2db192b5ac9764daddd0c744d83e023ad890c6976c0633ae4df8959', 63201294, { rev: 'e7229f7d33a10e145e109b886d661984201ac3c4', license: 'CC BY 4.0 (credit: SIWIS database)', redistribute: true, accent: 'fr-FR' }),
  voice('de', 'de/de_DE/thorsten/medium', 'de_DE-thorsten-medium', '7e64762d8e5118bb578f2eea6207e1a35a8e0c30595010b666f983fc87bb7819', 4819, '974adee790533adb273a1ac88f49027d2a1b8f0f2cf4905954a4791e79264e85', 63201294, { rev: 'e7229f7d33a10e145e109b886d661984201ac3c4', license: 'CC0', redistribute: true, accent: 'de-DE' }),
  voice('it', 'it/it_IT/paola/medium', 'it_IT-paola-medium', '6fc918b5a0ea6137382833dddfa567bffbe6a5060c02043c87192ee59c04210c', 7099, 'aea19c0a7fce29fbc359b93f10e7902854401e4c95ae2ea328ae516b15d296cf', 63511038, { rev: '2f358b6a560e3a913ebf509b2f3344f20b367f94', license: 'CC0', redistribute: true, accent: 'it-IT' }),
  voice('zh-CN', 'zh/zh_CN/huayan/medium', 'zh_CN-huayan-medium', '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d', 4822, 'd521dc45504a8ccc99e325822b35946dd701840bfb07e3dbb31a40929ed6a82b', 63201294, { rev: '5e5cbfd83ff2692b1220d72e3effc4a4a62c6dd7', license: 'unknown (not stated in the MODEL_CARD)', redistribute: false, accent: 'zh-CN' }),
  voice('ru', 'ru/ru_RU/irina/medium', 'ru_RU-irina-medium', '8ff38212d23da300bbe3705c645e6e5b9475f0bfde01558eb17813e22acaaaaa', 4765, 'c2ec28bb38e2b59e93b959b3e40348c1afebbd272f30fed5d41205d08e98a9d7', 63201294, { rev: 'b9110752e0ab85cfcf6fc4606b9a08df4c5c1c25', license: 'unknown (not stated in the MODEL_CARD)', redistribute: false, accent: 'ru-RU' })
].map((v) => ({ ...v, bytes: v.files.reduce((n, f) => n + f.bytes, 0) }));

// The natural voices: a second engine beside Piper, the sherpa-onnx text to speech program (Apache 2.0) running two
// open models on the CPU. Pinned to sherpa-onnx v1.13.8, the last release with espeak-ng inside (2.0 dropped it, and
// Kokoro reads Portuguese, Spanish, French and Italian through it). Checksums are the GitHub release digests.
// Research, licenses and the measured scores: docs/dev/voices.md. Piper stays the lighter fallback.
const GH_SHERPA = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const SHERPA_TAG = 'v1.13.8';
export const SHERPA_RUNTIMES = [
  { id: 'sherpa-linux-x64', platform: 'linux', arch: 'x64', file: 'linux-x64-shared', bytes: 28156791, sha256: 'c0bdb7907d3a74bba1d55d22bf4d9fa75586cf1530614ebe88a27b9118e015c4' },
  { id: 'sherpa-linux-arm64', platform: 'linux', arch: 'arm64', file: 'linux-aarch64-shared-cpu', bytes: 28091778, sha256: '4e3734f82bc1379fd91f219f5869c7e9d03b7a4f7561907d8abca4849c51a789' },
  // MT: the C runtime is inside the program, so no Visual C++ package is needed
  { id: 'sherpa-win-x64', platform: 'win32', arch: 'x64', file: 'win-x64-shared-MT-Release', bytes: 24805859, sha256: '6dffdc715a4465b989446a6105265d2cb345e7101591a17d35534b6758f6e8df' },
  { id: 'sherpa-win-arm64', platform: 'win32', arch: 'arm64', file: 'win-arm64-shared-MT-Release', bytes: 23341583, sha256: '455ea18dc44aea188b4f7976037dea3d77e3f8d7afe0760f34244a7a0db53c4c' },
  { id: 'sherpa-mac-x64', platform: 'darwin', arch: 'x64', file: 'osx-x64-shared', bytes: 22846038, sha256: '54aad64acee9d2d596535a6080d6f22602a720af5460e1d50461b1e1b06bee40' },
  { id: 'sherpa-mac-arm64', platform: 'darwin', arch: 'arm64', file: 'osx-arm64-shared', bytes: 20314448, sha256: 'b10e5c7e2c30ea03de9c442655d14860d9edc475c6251d58a8f5f06e913a1d56' }
].map((r) => ({
  ...r, file: `sherpa-onnx-${SHERPA_TAG}-${r.file}.tar.bz2`, url: `${GH_SHERPA}/${SHERPA_TAG}/sherpa-onnx-${SHERPA_TAG}-${r.file}.tar.bz2`,
  kind: 'tts-runtime', engine: 'sherpa', name: 'sherpa-onnx', license: 'Apache 2.0 (with espeak-ng, GPL 3)', source: 'github.com/k2-fsa/sherpa-onnx', binary: 'sherpa-onnx-offline-tts'
}));

/**
 * The model packs the natural voices read (one download serves every voice of the pack). folder: the folder inside
 * the archive; marker: the file whose presence means the pack is unpacked.
 */
export const TTS_MODELS = [
  {
    id: 'supertonic-3', family: 'supertonic', name: 'Supertonic 3', folder: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11', marker: 'vector_estimator.int8.onnx',
    file: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2', bytes: 128774318, sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
    license: 'OpenRAIL-M (model), MIT (code)', redistribute: true, source: 'huggingface.co/Supertone/supertonic-3 (sherpa-onnx export)', ram: 280e6
  },
  {
    id: 'kokoro-1', family: 'kokoro', name: 'Kokoro 82M v1.0', folder: 'kokoro-int8-multi-lang-v1_0', marker: 'model.int8.onnx',
    file: 'kokoro-int8-multi-lang-v1_0.tar.bz2', bytes: 132353410, sha256: '72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653',
    license: 'Apache 2.0', redistribute: true, source: 'huggingface.co/hexgrad/Kokoro-82M (sherpa-onnx export)', ram: 330e6
  }
].map((m) => ({ ...m, kind: 'tts-model', url: `${GH_SHERPA}/tts-models/${m.file}` }));

export const ttsModel = (id) => TTS_MODELS.find((m) => m.id === id) || null;

// Supertonic writes the language code it was trained with; Kokoro reads through espeak-ng (pt-br, es, ...) or a lexicon.
const SUPERTONIC_LANG = { en: 'en', 'pt-BR': 'pt', es: 'es', fr: 'fr', de: 'de', it: 'it', ja: 'ja', ko: 'ko', ru: 'ru' };
const KOKORO_LANG = { en: 'en-us', 'pt-BR': 'pt-br', es: 'es', fr: 'fr-fr', it: 'it' };

/**
 * One natural voice: a speaker (sid) of a model pack. Its files are the pack's archive, so the consent dialog and the
 * daily download check see the real file; installing one voice of a pack installs them all.
 * score: what the voice benchmark measured (scripts/voice-bench.mjs on one CPU core with whisper base, the method of the
 * smoke stage voicequality; docs/dev/voices.md): pooled word error rate and real time factor; null until measured.
 */
const natural = (model, locale, sid, label, extra = {}) => {
  const m = ttsModel(model);
  const id = `${m.family}-${locale}-${label.toLowerCase()}`;
  return {
    id, kind: 'tts', engine: 'sherpa', model: m.id, family: m.family, locale, sid, label, name: `${m.name} ${label}`, quality: 'natural',
    lang: (m.family === 'kokoro' ? KOKORO_LANG : SUPERTONIC_LANG)[locale], license: m.license, redistribute: m.redistribute, source: m.source,
    accent: locale, files: [{ file: m.file, bytes: m.bytes, sha256: m.sha256, url: m.url }], score: null, ...extra
  };
};

/**
 * Natural voices per language. Supertonic: F1..F5 are speakers 0..4, M1..M5 are 5..9 (the sorted style files).
 * Kokoro v1.0 speakers: af_heart 3, am_michael 16, ef_dora 28, ff_siwis 30, if_sara 35, pf_dora 42, pm_alex 43.
 * Kokoro gives Brazilian Portuguese the female voice Piper lacks; Supertonic adds Japanese and Korean.
 */
export const NATURAL_VOICES = [
  natural('supertonic-3', 'pt-BR', 0, 'Clara', { score: { wer: 0.029, rtf: 0.68 } }),
  natural('supertonic-3', 'pt-BR', 5, 'Bruno', { score: { wer: 0.044, rtf: 0.34 } }),
  natural('kokoro-1', 'pt-BR', 42, 'Dora', { score: { wer: 0.074, rtf: 1.1 } }),
  natural('kokoro-1', 'pt-BR', 43, 'Alex', { score: { wer: 0.088, rtf: 1.17 } }),
  natural('supertonic-3', 'en', 0, 'Fiona', { score: { wer: 0.0, rtf: 0.36 } }),
  natural('supertonic-3', 'en', 5, 'Mark'),
  natural('kokoro-1', 'en', 3, 'Heart', { score: { wer: 0.0, rtf: 1.22 } }),
  natural('kokoro-1', 'en', 16, 'Michael'),
  natural('supertonic-3', 'es', 0, 'Lucia'),
  natural('kokoro-1', 'es', 28, 'Dora'),
  natural('supertonic-3', 'fr', 0, 'Camille'),
  natural('kokoro-1', 'fr', 30, 'Siwis'),
  natural('supertonic-3', 'de', 0, 'Greta'),
  natural('supertonic-3', 'it', 0, 'Giulia'),
  natural('kokoro-1', 'it', 35, 'Sara'),
  natural('supertonic-3', 'ja', 0, 'Yui'),
  natural('supertonic-3', 'ko', 0, 'Jiwoo'),
  natural('supertonic-3', 'ru', 0, 'Anna')
].map((v) => ({ ...v, bytes: v.files.reduce((n, f) => n + f.bytes, 0) }));

export const sherpaRuntimeFor = (platform = process.platform, arch = process.arch) => SHERPA_RUNTIMES.find((r) => r.platform === platform && r.arch === arch) || null;

/** whisper.cpp language codes for the ten UI locales. */
export const WHISPER_LANG = { en: 'en', 'pt-BR': 'pt', es: 'es', fr: 'fr', de: 'de', it: 'it', ja: 'ja', ko: 'ko', 'zh-CN': 'zh', ru: 'ru' };

export const sttModel = (id) => STT_MODELS.find((m) => m.id === id) || null;
export const ttsVoice = (locale) => TTS_VOICES.find((v) => v.locale === locale) || null;
export const ttsVoicesFor = (locale) => TTS_VOICES.filter((v) => v.locale === locale);

/**
 * The voice to recommend for a language on this hardware. A decent computer gets the default medium voice
 * (a sentence in well under a second); a weak one (two threads or less, or little free memory) gets the
 * low quality voice where the language has one, and the system voice is the last fallback.
 * @param {string} locale
 * @param {{ cpus?: number, freeRamBytes?: number, ramBytes?: number }} [hw]
 * @returns {{ voice: string | null, engine: 'piper' | 'system', weak: boolean, natural: string | null }}
 */
export function recommendTts(locale, hw = {}) {
  const list = ttsVoicesFor(locale);
  const free = Number(hw.freeRamBytes) || Number(hw.ramBytes) || 0;
  const weak = (Number(hw.cpus) || 4) <= 2 || (free > 0 && free < 700e6);
  // on a capable computer, the natural voice that measured clearest and runs at least in real time on one core
  const fits = !weak && (Number(hw.cpus) || 4) >= 4 && (!free || free >= 1.5e9);
  const best = fits ? NATURAL_VOICES.filter((v) => v.locale === locale && v.score && v.score.rtf < 1).sort((a, b) => a.score.wer - b.score.wer)[0] : null;
  if (!list.length) return { voice: null, engine: 'system', weak, natural: best?.id || null };
  const pick = (weak && list.find((v) => v.quality === 'low')) || list[0];
  // voice stays the Piper default (the first download, small); natural is what Settings marks as recommended
  return { voice: pick.id, engine: 'piper', weak, natural: best?.id || null };
}
export const ttsVoiceById = (id) => TTS_VOICES.find((v) => v.id === id) || NATURAL_VOICES.find((v) => v.id === id) || null;
/** Every voice of a language, Piper first, then the natural voices. */
export const allVoicesFor = (locale) => [...ttsVoicesFor(locale), ...NATURAL_VOICES.filter((v) => v.locale === locale)];

/** The published whisper.cpp server builds for this platform (CPU first). */
export function sttRuntimesFor(platform = process.platform, arch = process.arch) {
  return STT_RUNTIMES.filter((r) => r.platform === platform && r.arch === arch);
}

export function ttsRuntimeFor(platform = process.platform, arch = process.arch) {
  return TTS_RUNTIMES.find((r) => r.platform === platform && r.arch === arch) || null;
}

export function anyById(id) {
  return STT_MODELS.find((m) => m.id === id) || STT_RUNTIMES.find((r) => r.id === id) || TTS_RUNTIMES.find((r) => r.id === id) || SHERPA_RUNTIMES.find((r) => r.id === id) || ttsModel(id) || ttsVoiceById(id);
}

/**
 * Which whisper model and build to recommend for this hardware.
 * A GPU the build can use (NVIDIA on Windows, Metal through a Homebrew build) runs small in real time;
 * on the CPU, base is the best trade off from 8 threads and tiny below, and free RAM caps the choice.
 * @param {{ gpu?: { name?: string, backend?: string, vramBytes?: number } | null, cpus?: number, ramBytes?: number, freeRamBytes?: number, os?: string, arch?: string }} hw
 * @returns {{ model: string, runtime: string | null, device: 'gpu' | 'cpu', reason: string }}
 */
export function recommendStt(hw = {}) {
  const os = hw.os || process.platform;
  const arch = hw.arch || process.arch;
  const builds = sttRuntimesFor(os, arch);
  const nvidia = !!hw.gpu && (/nvidia|geforce|rtx|gtx|quadro|tesla/i.test(hw.gpu.name || '') || hw.gpu.backend === 'cuda');
  const metal = os === 'darwin' && hw.gpu?.backend === 'metal';
  const cudaBuild = nvidia ? builds.find((b) => b.gpu === 'cuda') : null;
  const free = Number(hw.freeRamBytes) || Number(hw.ramBytes) || 0;
  const threads = Number(hw.cpus) || 4;
  const fits = (m) => !free || free > m.ram + 300e6;
  let model;
  let reason;
  if ((cudaBuild || metal) && fits(sttModel('small'))) { model = 'small'; reason = 'gpu'; }
  else if (threads >= 8 && fits(sttModel('base'))) { model = 'base'; reason = 'cpu_fast'; }
  else { model = 'tiny'; reason = free && !fits(sttModel('base')) ? 'low_ram' : 'cpu_small'; }
  const cpuBuild = builds.find((b) => !b.gpu) || null;
  // The CPU build is the default download (9 MB); the CUDA build (285 MB) is offered beside it.
  return { model, runtime: cpuBuild?.id || null, gpuRuntime: cudaBuild?.id || null, device: cudaBuild || metal ? 'gpu' : 'cpu', reason };
}
