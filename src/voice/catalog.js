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

const voice = (locale, dir, name, onnxSha, jsonBytes, jsonSha, bytes = 63201294, extra = {}) => ({
  id: `piper-${name}`, kind: 'tts', locale, name, source: 'huggingface.co/rhasspy/piper-voices', quality: 'medium', ...extra,
  files: [
    // the local file name stays plain ASCII (fileBase) when the published one has an accent
    { file: `${extra.fileBase || name}.onnx`, bytes, sha256: onnxSha, url: `${HF_PIPER}/${dir}/${name}.onnx` },
    { file: `${extra.fileBase || name}.onnx.json`, bytes: jsonBytes, sha256: jsonSha, url: `${HF_PIPER}/${dir}/${name}.onnx.json` }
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
  voice('en', 'en/en_US/lessac/medium', 'en_US-lessac-medium', '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f', 4885, 'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0', 63201294, { license: 'Blizzard 2013 Lessac license (non commercial)', redistribute: false, accent: 'en-US' }),
  voice('pt-BR', 'pt/pt_BR/faber/medium', 'pt_BR-faber-medium', '75e913eb463db0b6ac7ddf68d3e4c9ac19ace36dc3b710a81039b448352b8ffc', 6257, '6b6801319e5a70aa4d75c63343515f55d1cd671ecd1ac511586bc16216812261', 63221984, { license: 'CC0', redistribute: true, accent: 'pt-BR', label: 'Faber' }),
  voice('pt-BR', 'pt/pt_BR/cadu/medium', 'pt_BR-cadu-medium', 'd5a662e3f606d5a49dd29ba9ce90c304ae45dd9543f8b0c773bcb0de282499de', 6256, '28c27ae86debf5e304176c5be533bbb3a483e456f42272eeb7dbfede48dae741', 63221984, { license: 'CC0', redistribute: true, accent: 'pt-BR', label: 'Cadu' }),
  voice('pt-BR', 'pt/pt_BR/jeff/medium', 'pt_BR-jeff-medium', '82ddcdb01a0342f078bd89ce2815eda27185818d15e15f06fb9a72ac3bce94e1', 6256, '8dc6e33760a02bc217ae83f8a8ede973c08b0e46c240f48f7f9fb9f0dbe45e0b', 63221984, { license: 'CC0', redistribute: true, accent: 'pt-BR', label: 'Jeff' }),
  voice('pt-BR', 'pt/pt_BR/edresson/low', 'pt_BR-edresson-low', 'de4cecee38b30bb1a6378a337af605d59f0c377df702c6a6752870db8991cd84', 4168, 'f138992d2e777d1e3aa0bbb14c2d324307b0f342c1bcf20978765b3bea506c56', 63104526, { license: 'CC BY 4.0 (credit: Edresson Casanova, TTS-Portuguese-Corpus)', redistribute: true, accent: 'pt-BR', label: 'Edresson', quality: 'low' }),
  voice('pt-BR', 'pt/pt_PT/tug%C3%A3o/medium', 'pt_PT-tug%C3%A3o-medium', 'f90d87efaa88ba0d24018f7e74a0ea3feeddeb407bf46332322a3824e9451219', 6280, '511b014b3baeeb7dabc0c96b35ebdc1a039e9436f6912ec94cd85e6a7a6a533e', 63221984, { license: 'CC0', redistribute: true, accent: 'pt-PT', label: 'Tugão', id: 'piper-pt_PT-tugao-medium', fileBase: 'pt_PT-tugao-medium' }),
  voice('es', 'es/es_ES/davefx/medium', 'es_ES-davefx-medium', 'd2c9224e122321aac3c33343957fff4d0f465226cb74c66b0f520ca3f8c0dd07', 6175, '7d82d069eccca0f87963bd23c33166fe1ef6d24a6b231543931bfe692397f256', 63221984, { license: 'CC0', redistribute: true, accent: 'es-ES' }),
  voice('fr', 'fr/fr_FR/siwis/medium', 'fr_FR-siwis-medium', 'b1d946fd68d0347155fa59bce0a018924abbef3c1561181db45ca463d83963ef', 6369, '3b3efdbcdcae930c40d8255527170ec5c87bf05e510b67f53d75fd028df40f43', 63221984, { license: 'CC BY 4.0 (credit: SIWIS database)', redistribute: true, accent: 'fr-FR' }),
  voice('de', 'de/de_DE/thorsten/medium', 'de_DE-thorsten-medium', 'fd270eb3d1ebf91d763f8a0f949b1b1bebdfefaea18c3aaf8577dd34536e064f', 6455, 'e5bb7410dcbbcc0be6f4544f6bc66612b315ab5cb3099ec44bb46d860bc7cca9', 63221984, { license: 'CC0', redistribute: true, accent: 'de-DE' }),
  voice('it', 'it/it_IT/paola/medium', 'it_IT-paola-medium', 'f9b8658aa8c01f8280aa88488f6e7643a639b6225a81514c40440a01f6364a20', 6114, '10e46e8534dd2d4051f1534ba6542f189f854454acea44a6d45ff464a83260fa', 63221984, { license: 'CC0', redistribute: true, accent: 'it-IT' }),
  voice('zh-CN', 'zh/zh_CN/huayan/medium', 'zh_CN-huayan-medium', '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d', 4822, 'd521dc45504a8ccc99e325822b35946dd701840bfb07e3dbb31a40929ed6a82b', 63201294, { license: 'unknown (not stated in the MODEL_CARD)', redistribute: false, accent: 'zh-CN' }),
  voice('ru', 'ru/ru_RU/irina/medium', 'ru_RU-irina-medium', '4b728cb782e535c3042df35a7f29c08a720e72ceb3ad681d5bc786db4011fadd', 6142, 'f525573fbc96f2f8c07cb4a1299496bd1aee3b807c81a27f408a6a282310491f', 63221984, { license: 'unknown (not stated in the MODEL_CARD)', redistribute: false, accent: 'ru-RU' })
].map((v) => ({ ...v, bytes: v.files.reduce((n, f) => n + f.bytes, 0) }));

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
 * @returns {{ voice: string | null, engine: 'piper' | 'system', weak: boolean }}
 */
export function recommendTts(locale, hw = {}) {
  const list = ttsVoicesFor(locale);
  const free = Number(hw.freeRamBytes) || Number(hw.ramBytes) || 0;
  const weak = (Number(hw.cpus) || 4) <= 2 || (free > 0 && free < 700e6);
  if (!list.length) return { voice: null, engine: 'system', weak };
  const pick = (weak && list.find((v) => v.quality === 'low')) || list[0];
  return { voice: pick.id, engine: 'piper', weak };
}
export const ttsVoiceById = (id) => TTS_VOICES.find((v) => v.id === id) || null;

/** The published whisper.cpp server builds for this platform (CPU first). */
export function sttRuntimesFor(platform = process.platform, arch = process.arch) {
  return STT_RUNTIMES.filter((r) => r.platform === platform && r.arch === arch);
}

export function ttsRuntimeFor(platform = process.platform, arch = process.arch) {
  return TTS_RUNTIMES.find((r) => r.platform === platform && r.arch === arch) || null;
}

export function anyById(id) {
  return STT_MODELS.find((m) => m.id === id) || STT_RUNTIMES.find((r) => r.id === id) || TTS_RUNTIMES.find((r) => r.id === id) || ttsVoiceById(id);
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
