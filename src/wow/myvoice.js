// Your own voice in another language. The person makes a voice profile of THEIR OWN voice only: the app shows a
// consent phrase with a fresh random code, the person reads it into the microphone right then, and the recording
// is accepted only when the local speech to text hears that phrase and that code within a few minutes (a recording
// of someone else, or an older one, cannot contain the code; there is no upload). Then the person speaks (in
// Portuguese, or any app language), the local model translates, and the translation is spoken:
//   - in English: in the person's own voice (Pocket TTS through sherpa-onnx, src/wow/clone.js), when installed;
//   - in the other languages, or before that download: by the closest local Piper voice, tuned toward the
//     person's pitch. The answer says which (engine 'own' or 'closest'), and the UI says it in plain words.
// The audio can go to a virtual microphone for calls: on Linux the app makes one (PulseAudio / PipeWire null sink
// plus a remapped source, pactl); on Windows and macOS the person installs a free virtual cable once and picks it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { LANGS, translateMessages, cleanTranslation } from '../../ui/listen/text.js';
import { WowError, str, words, newId } from './common.js';
import { readWav, writeWav, resample, pitchUp, joinPieces, medianPitch } from './audio.js';
import { CLONE_LANGS } from './clone.js';
import { defaultRun, hasProgram } from '../control/screen.js';

const NONCE_MS = 3 * 60000;
const OUT_RATE = 24000;

/** The consent phrase in the app's languages ({name} and {code} filled in). */
export const PHRASES = {
  en: 'I, {name}, agree that HiveDesk makes a voice from my own voice, on this computer only. My code is {code}.',
  'pt-BR': 'Eu, {name}, concordo que o HiveDesk crie uma voz a partir da minha própria voz, só neste computador. Meu código é {code}.',
  es: 'Yo, {name}, acepto que HiveDesk cree una voz a partir de mi propia voz, solo en este ordenador. Mi código es {code}.',
  fr: 'Moi, {name}, j\'accepte que HiveDesk crée une voix à partir de ma propre voix, sur cet ordinateur seulement. Mon code est {code}.',
  de: 'Ich, {name}, bin einverstanden, dass HiveDesk aus meiner eigenen Stimme eine Stimme macht, nur auf diesem Computer. Mein Code ist {code}.',
  it: 'Io, {name}, accetto che HiveDesk crei una voce dalla mia voce, solo su questo computer. Il mio codice è {code}.',
  ja: '私{name}は、HiveDeskがこのコンピューターの中だけで私自身の声から声を作ることに同意します。私のコードは{code}です。',
  ko: '저 {name}은 HiveDesk가 이 컴퓨터에서만 제 목소리로 목소리를 만드는 것에 동의합니다. 제 코드는 {code}입니다.',
  'zh-CN': '我{name}同意HiveDesk只在这台电脑上用我自己的声音制作一个声音。我的代码是{code}。',
  ru: 'Я, {name}, согласен, чтобы HiveDesk сделал голос из моего собственного голоса, только на этом компьютере. Мой код {code}.'
};

const DIGIT_WORDS = {
  0: ['zero', 'zéro', 'null', 'zero', 'cero', 'ноль'], 1: ['one', 'um', 'uno', 'un', 'une', 'eins', 'один'], 2: ['two', 'dois', 'duas', 'dos', 'deux', 'zwei', 'due', 'два'],
  3: ['three', 'tres', 'três', 'trois', 'drei', 'tre', 'три'], 4: ['four', 'quatro', 'cuatro', 'quatre', 'vier', 'quattro', 'четыре'], 5: ['five', 'cinco', 'cinq', 'fünf', 'funf', 'cinque', 'пять'],
  6: ['six', 'seis', 'sechs', 'sei', 'шесть'], 7: ['seven', 'sete', 'siete', 'sept', 'sieben', 'sette', 'семь'], 8: ['eight', 'oito', 'ocho', 'huit', 'acht', 'otto', 'восемь'], 9: ['nine', 'nove', 'nueve', 'neuf', 'neun', 'девять']
};

/** The digits said in a transcript, as written by the speech to text ("4719", "4, 7, 1, 9" or "four seven"). */
export function digitsSaid(text) {
  const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const byWord = new Map();
  for (const [d, list] of Object.entries(DIGIT_WORDS)) for (const w of list) byWord.set(fold(w), d);
  let out = '';
  for (const tok of String(text || '').match(/\d|[\p{L}]+/gu) || []) {
    if (/^\d$/.test(tok)) out += tok;
    else if (byWord.has(fold(tok))) out += byWord.get(fold(tok));
  }
  return out;
}

/** Whether what was heard is the consent phrase with its code. */
export function phraseHeard(heard, phrase, code, lang) {
  const codeOk = digitsSaid(heard).includes(code);
  // languages written without spaces between words are compared by characters
  const cjk = lang === 'ja' || lang === 'zh-CN';
  let share;
  if (cjk) {
    const a = [...String(phrase).replace(/\d|\s|[。、.,]/g, '')];
    const b = new Set([...String(heard)]);
    share = a.filter((c) => b.has(c)).length / Math.max(1, a.length);
  } else {
    const w = new Set(words(heard));
    const want = words(String(phrase).replace(code, ''));
    share = want.filter((x) => w.has(x)).length / Math.max(1, want.length);
  }
  return { ok: codeOk && share >= 0.5, codeOk, share: Math.round(share * 100) / 100 };
}

/**
 * @param {{ home: string, voice: { transcribe: Function, speak: Function, status: Function } | null, clone: ReturnType<import('./clone.js').createClone>,
 *   ask: Function|null, check?: Function, now?: () => number, run?: Function, platform?: string, has?: Function }} o
 */
export function createMyVoice(o) {
  const dir = path.join(o.home, 'wow', 'myvoice');
  const out = path.join(dir, 'out');
  const now = o.now || Date.now;
  const nonces = new Map();
  const profileFile = path.join(dir, 'profile.json');
  const refFile = path.join(dir, 'reference.wav');
  const readProfile = () => { try { return JSON.parse(fs.readFileSync(profileFile, 'utf8')); } catch { return null; } };
  const run = o.run || defaultRun;
  const platform = o.platform || process.platform;
  const has = o.has || ((n) => hasProgram(n, process.env, platform));
  const voiceCache = new Map();

  async function installedVoices(lang) {
    const st = await o.voice?.status?.().catch(() => null);
    return (st?.tts?.voices || []).filter((v) => v.installed && v.locale === lang);
  }

  /** The pitch of a Piper voice, measured once from a short sample. */
  async function voicePitch(id, lang) {
    if (voiceCache.has(id)) return voiceCache.get(id);
    let p = 0;
    try { const w = readWav(await o.voice.speak({ text: 'Hello, this is a short test of my voice.', lang, voice: id })); p = medianPitch(w.samples, w.rate); } catch { p = 0; }
    voiceCache.set(id, p);
    return p;
  }

  return {
    async status() {
      const p = readProfile();
      return {
        profile: p ? { created: p.created, seconds: p.seconds, pitch: p.pitch, lang: p.lang } : null,
        clone: o.clone.status(), languages: Object.keys(LANGS), own: CLONE_LANGS,
        mic: { kind: platform === 'linux' ? (has('pactl') ? 'pulse' : 'none') : platform === 'win32' ? 'cable' : 'blackhole', made: !!(p?.mic) }
      };
    },
    /** A consent phrase with a fresh code, valid for three minutes. */
    start({ lang = 'en', name = '' }) {
      const l = PHRASES[lang] ? lang : 'en';
      const code = String(crypto.randomInt(1000, 10000));
      const spaced = code.split('').join(' ');
      const nonce = crypto.randomBytes(12).toString('hex');
      const phrase = PHRASES[l].replace('{name}', str(name, 60).trim() || '').replace(/,\s*,/g, ',').replace('{code}', spaced).replace(/\s{2,}/g, ' ');
      for (const [k, v] of nonces) if (v.expires < now()) nonces.delete(k);
      nonces.set(nonce, { phrase, code, lang: l, expires: now() + NONCE_MS });
      return { nonce, phrase, code: spaced, expiresAt: now() + NONCE_MS };
    },
    /** The live recording of the phrase. Accepted only with a valid code, heard by the local speech to text. */
    async consent({ nonce, wav }) {
      const n = nonces.get(String(nonce || ''));
      if (!n || n.expires < now()) throw new WowError('expired', 'the consent phrase expired: ask for a new one and read it now');
      nonces.delete(String(nonce));
      if (!o.voice?.transcribe) throw new WowError('needs_install', 'speech to text is not installed', { what: 'stt' });
      const w = readWav(wav);
      if (w.seconds < 3) throw new WowError('too_short', 'the recording is too short: read the whole phrase');
      if (w.seconds > 30) throw new WowError('too_long', 'the recording is too long');
      const pcm16 = resample(w.samples, w.rate, 16000);
      const heard = String((await o.voice.transcribe(Buffer.from(writeWav(pcm16, 16000)), n.lang))?.text || '');
      const m = phraseHeard(heard, n.phrase, n.code, n.lang);
      if (!m.ok) return { accepted: false, heard, codeOk: m.codeOk, share: m.share };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(refFile, writeWav(resample(w.samples, w.rate, OUT_RATE), OUT_RATE));
      const pitch = medianPitch(pcm16, 16000);
      const p = { created: now(), seconds: Math.round(w.seconds * 10) / 10, pitch, lang: n.lang, phrase: n.phrase, heard: str(heard, 600) };
      fs.writeFileSync(profileFile, JSON.stringify(p));
      return { accepted: true, heard, profile: { created: p.created, seconds: p.seconds, pitch } };
    },
    remove() { fs.rmSync(dir, { recursive: true, force: true }); return { removed: true }; },
    /**
     * Speech (text, or a WAV to transcribe) in `from`, said in `to`.
     * @returns {Promise<{ heard: string, text: string, engine: 'own'|'closest', voice: string|null, id: string, seconds: number }>}
     */
    async say({ text = '', wav = null, from = 'pt-BR', to = 'en' }) {
      const p = readProfile();
      if (!p) throw new WowError('no_profile', 'record the consent phrase first');
      let heard = str(text, 2000).trim();
      if (!heard && wav) {
        const w = readWav(wav);
        heard = String((await o.voice.transcribe(Buffer.from(writeWav(resample(w.samples, w.rate, 16000), 16000)), from))?.text || '').trim();
      }
      if (!heard) return { heard: '', text: '', engine: null, voice: null, id: null, seconds: 0 };
      const c = o.check?.(heard);
      if (c?.blocked) return { refused: true, rule: c.rule };
      let said = heard;
      if (from !== to) {
        if (!o.ask) throw new WowError('needs_install', 'the chat model is not ready to translate', { what: 'model' });
        const r = await o.ask({ messages: translateMessages(heard, to, { from }), maxTokens: 400, temperature: 0.1 });
        said = cleanTranslation(r?.text);
        if (!said) throw new WowError('model_unusable', 'no translation came');
      }
      let samples;
      let engine;
      let voiceId = null;
      if (CLONE_LANGS.includes(to) && o.clone.status().ready) {
        const wavs = await o.clone.speak(said, refFile);
        samples = joinPieces(wavs.map((b) => { const w = readWav(b); return resample(w.samples, w.rate, OUT_RATE); }), OUT_RATE, 200);
        engine = 'own';
      } else {
        const list = await installedVoices(to);
        if (!list.length) throw new WowError('needs_install', 'no local voice is installed for that language', { what: 'voice', lang: to });
        // the voice whose pitch is closest to the person's, then tuned toward it (at most 20 % either way)
        let best = list[0];
        let bestPitch = 0;
        if (p.pitch && list.length > 1) {
          let gap = Infinity;
          for (const v of list) { const vp = await voicePitch(v.id, to); if (vp && Math.abs(vp - p.pitch) < gap) { gap = Math.abs(vp - p.pitch); best = v; bestPitch = vp; } }
        } else if (p.pitch) bestPitch = await voicePitch(best.id, to);
        const factor = p.pitch && bestPitch ? Math.max(0.8, Math.min(1.2, p.pitch / bestPitch)) : 1;
        const w = readWav(await o.voice.speak({ text: said, lang: to, voice: best.id, prosody: factor !== 1 ? { lengthScale: factor } : undefined }));
        samples = pitchUp(resample(w.samples, w.rate, OUT_RATE), factor);
        engine = 'closest';
        voiceId = best.id;
      }
      fs.mkdirSync(out, { recursive: true });
      const id = newId('mv');
      fs.writeFileSync(path.join(out, `${id}.wav`), writeWav(samples, OUT_RATE));
      // keep the last 20
      const files = fs.readdirSync(out).filter((f) => f.endsWith('.wav')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - 20))) fs.rmSync(path.join(out, f), { force: true });
      return { heard, text: said, engine, voice: voiceId, id, seconds: Math.round((samples.length / OUT_RATE) * 100) / 100 };
    },
    audioFile(id) { return /^mv_[a-z0-9]{6,40}$/.test(String(id || '')) ? path.join(out, `${id}.wav`) : null; },
    /** Linux: a virtual microphone named "HiveDesk microphone" that calls can pick (removed with micRemove). */
    async micSetup() {
      if (platform !== 'linux') return { manual: true, kind: platform === 'win32' ? 'cable' : 'blackhole' };
      if (!has('pactl')) return { manual: true, kind: 'none' };
      const p = readProfile() || {};
      if (p.mic) return { ready: true, sink: 'hivedesk_voice', mic: 'hivedesk_mic' };
      const sink = String((await run('pactl', ['load-module', 'module-null-sink', 'sink_name=hivedesk_voice', 'sink_properties=device.description=HiveDesk_voice'])).stdout).trim();
      const src = String((await run('pactl', ['load-module', 'module-remap-source', 'master=hivedesk_voice.monitor', 'source_name=hivedesk_mic', 'source_properties=device.description=HiveDesk_microphone'])).stdout).trim();
      if (fs.existsSync(profileFile)) fs.writeFileSync(profileFile, JSON.stringify({ ...p, mic: { sink, src } }));
      return { ready: true, sink: 'hivedesk_voice', mic: 'hivedesk_mic' };
    },
    async micRemove() {
      const p = readProfile();
      if (!p?.mic) return { removed: false };
      for (const m of [p.mic.src, p.mic.sink]) if (/^\d+$/.test(String(m))) await run('pactl', ['unload-module', String(m)]).catch(() => {});
      delete p.mic;
      fs.writeFileSync(profileFile, JSON.stringify(p));
      return { removed: true };
    }
  };
}
