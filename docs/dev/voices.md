# Voices: research, choice and measurement

What speaks in HiveDesk, why, and how well it measures. Two text to speech engines, both on the CPU, both
downloaded only after the user's yes, every file pinned by size and SHA-256 (src/voice/catalog.js) and checked
every day against the publisher by `node scripts/check-downloads.mjs`.

| Engine | Program | Voices | Role |
| --- | --- | --- | --- |
| Standard | Piper 2023.11.14-2 (MIT, with espeak-ng GPL 3) | one VITS voice per language, about 63 MB each | light fallback, the default |
| Natural | sherpa-onnx v1.13.8 (Apache 2.0, with espeak-ng GPL 3), about 25 MB | Supertonic 3 (128 MB pack) and Kokoro 82M v1.0 (132 MB pack) | closer to a real person, opt in per voice |

## Research (December 2026)

Sources were read with curl: the Hugging Face API (`/api/models/<id>`, card data), the GitHub releases API of
k2-fsa/sherpa-onnx (asset sizes and SHA-256 digests), the sherpa-onnx sources at tag v1.13.8 and master, and the
model cards and VOICES files of each model.

| Model | License | pt-BR | Other app languages | Runs on CPU through something the app can ship | Verdict |
| --- | --- | --- | --- | --- | --- |
| Piper voices (rhasspy/piper-voices) | per voice: CC0, CC BY 4.0, some non commercial | faber, cadu, jeff (male), edresson (low) | all but ja, ko | yes, Piper 2023.11.14-2 | kept as the fallback |
| Piper pt_BR dii, miro (high) | CC BY-NC-ND 4.0 (synthetic data) | yes, incl. female | - | only newer runtimes (multi codepoint phonemes) | rejected: no derivatives, non commercial; the int8 exports are derivatives |
| piper1-gpl (OHF-Voice, v1.9.1) | GPL 3.0 | same voices | same | Python wheels only, no standalone program | not shippable without bundling Python; GPL itself does not block an on demand separate program |
| Kokoro 82M v1.0 (hexgrad) | Apache 2.0 | pf_dora (female), pm_alex, pm_santa | en, es, fr, it, hi, ja, zh | yes: sherpa-onnx | added (natural) |
| Supertonic 3 (Supertone) | OpenRAIL-M weights, MIT code | pt (accent not stated) | 31 languages incl. en, es, fr, de, it, ja, ko, ru | yes: sherpa-onnx, character input (no phonemizer) | added (natural), fastest |
| Pocket TTS (Kyutai) | CC BY 4.0 | in the Dec 2026 card, not in the sherpa-onnx export (English) | en | yes (sherpa-onnx) | used by the "my voice" feature (src/wow/clone.js); pt export not available yet |
| Kitten TTS 0.8 | Apache 2.0 | no | en only | yes (sherpa-onnx) | English only |
| Matcha (icefall) | Apache 2.0 | no | en, zh | yes | no pt-BR |
| Chatterbox multilingual (Resemble) | MIT | pt | 23 languages | PyTorch, 500M parameters, slower than real time on CPU | not shippable today |
| F5-TTS | CC BY-NC 4.0 | - | - | PyTorch | rejected: non commercial |
| Fish Speech / OpenAudio S1 mini, S2 pro | CC BY-NC-SA / Fish research license | yes | many | PyTorch, GPU | rejected: non commercial |
| XTTS v2 (Coqui) | Coqui Public Model License (non commercial) | yes | many | PyTorch | rejected |

Why sherpa-onnx v1.13.8 and not 2.0.4: version 2.0 removed espeak-ng ("Ignored since v2.0.0: espeak-ng is no longer
used", offline-tts-kokoro-model-config.cc), so Kokoro would only read English and Chinese (lexicon files). 1.13.8
is the last release with espeak-ng inside and already reads Supertonic 3. Its builds exist for Windows x64 and
arm64 (MT: no Visual C++ package needed), macOS x64 and arm64 and Linux x64 and arm64.

GPL note: Piper and sherpa-onnx 1.13.8 both contain espeak-ng (GPL 3). HiveDesk does not ship them; it downloads the
unmodified upstream programs after the user's yes and talks to them as separate processes (arguments in, a WAV out),
the same arrangement as before. The sources are upstream (github.com/rhasspy/piper, github.com/k2-fsa/sherpa-onnx,
github.com/espeak-ng/espeak-ng).

Windows text path: the sherpa-onnx program reads the text as a command line argument (no stdin), and on Windows
the C runtime turns arguments into the ANSI code page. src/voice/sherpa.js reads the code page from the registry
and, for UTF-8 or a single byte code page (1250 to 1258), sends each UTF-8 byte as the code page character with
that byte, so the program receives UTF-8. On a multibyte code page (Japanese, Chinese, Korean Windows) natural
voices with letters outside ASCII are not offered and Piper speaks. Model paths are relative to the pack folder, so
accented user folders never reach the arguments.

## Per device tier

| Tier | Voice | Why |
| --- | --- | --- |
| Decent PC (4+ threads, 1.5 GB free) | natural voice, Supertonic 3 by default where measured clear | fastest natural voice; Kokoro offered for English and the female Brazilian voice |
| Weak PC (2 threads or less, or under 700 MB free) | Piper medium, or Piper low (pt-BR edresson) | a sentence in well under a second |
| Phone (Android helper, android/web/ondevice.js) | Piper int8 through sherpa-onnx (21 MB) | small; Supertonic 3 int8 is the candidate for capable phones (its authors report RTF 0.3 on an e-reader CPU) |

## Method (smoke stage `voicequality`)

test/smoke/stages/voicequality.mjs runs against the packaged app on the ubuntu, windows and macos runners;
`node scripts/voice-bench.mjs --home <home>` runs the same benchmark on any computer with the voices installed.

- Test set (test/smoke/lib/voicebench.mjs): 10 pt-BR and 8 English sentences with money, dates, times,
  percentages, big numbers, abbreviations, acronyms, English words in Portuguese, a sad and a happy sentence,
  questions and a list.
- Each voice speaks every sentence through POST /api/voice/tts (the app's own normalization and the `x-voice` header
  proves no silent fallback). All synthesis runs first, then all transcription, so whisper never shares the CPU.
- Intelligibility: whisper.cpp base (the app's speech to text) hears each WAV; word error rate against what the
  voice was asked to say, both sides through the same speech normalization (src/voice/wer.js), pooled over words.
  The stage fails above 15 % (pt-BR) or 10 % (English); the worst voice measured 8.8 % in pt-BR.
- Speed: real time factor (seconds to make the speech over seconds of speech) and the time to the first audio (the
  first sentence, a cold start that includes loading the model: one process per sentence, like Piper).
- Expressiveness: pitch variation in semitones (standard deviation around the median pitch). It only catches a
  flat, robotic reading; it is not a naturalness score.
- Naturalness (MOS): not measured. The open MOS predictors (UTMOS22, UTMOSv2) are PyTorch models with no ONNX
  export the app's programs can run, and adding a Python runtime to CI only for them was out of scope. The blind
  A/B kit below is the human check.
- Blind A/B: the stage writes `voicequality/blind-ab/<lang>-A.wav, -B.wav, ...` (the same sentence from each
  voice under a neutral name) and the key in `blind-ab-key.json`, in the smoke artifact.

## Measured scores

Local run, 2026-12-12: `node scripts/voice-bench.mjs` on this project's build server, **one CPU core shared with
other jobs** (so speed numbers are pessimistic; a 4 core PC is several times faster), whisper.cpp base, Linux x64.
Word error rates are pooled over the 10 pt-BR and 8 English sentences. First audio is a cold start (the program
loads the model for each sentence).

| Voice | Language | Word error rate | Real time factor | First audio | Median sentence | Pitch variation (st) |
| --- | --- | --- | --- | --- | --- | --- |
| Supertonic 3 Clara (F1) | pt-BR | 2.9 % | 0.68 | 6936 ms | 3112 ms | 3.51 |
| Supertonic 3 Bruno (M1) | pt-BR | 4.4 % | 0.34 | 1556 ms | 1998 ms | 3.83 |
| Piper faber medium | pt-BR | 5.9 % | 0.47 | 1472 ms | 1899 ms | 3.77 |
| Kokoro Dora (pf_dora) | pt-BR | 7.4 % | 1.10 | 4045 ms | 4570 ms | 4.05 |
| Kokoro Alex (pm_alex) | pt-BR | 8.8 % | 1.17 | 4175 ms | 5149 ms | 4.51 |
| Supertonic 3 Fiona (F1) | en | 0.0 % | 0.36 | 1374 ms | 1835 ms | 3.61 |
| Kokoro Heart (af_heart) | en | 0.0 % | 1.22 | 3193 ms | 4438 ms | 3.95 |
| Piper lessac medium | en | 3.7 % | 0.49 | 1506 ms | 1694 ms | 4.53 |

Peak memory of one sentence (`/usr/bin/time -v`): Supertonic 3 int8 272 MB, Kokoro int8 298 to 327 MB.
CPU time per second of speech on that core: Supertonic about 0.27 s, Kokoro about 1.1 s.

What the errors were: most are whisper writing numbers its own way ("700 e 80", "2020 de 5") or mishearing a word
("Parabéns" as "Para bem", "chá" as "já"). One was the voices': "ENEM" was spelled out by the espeak based voices
(Piper, Kokoro); acronyms read as words are now written in lower case (Enem, Nasa), measured before that fix.

Choice per tier, from these numbers: on a capable computer (4 threads and 1.5 GB free) Settings recommends the
natural voice that measured clearest and runs faster than real time on one core (Supertonic 3 Clara for pt-BR,
Fiona for English); Kokoro stays on offer (the female Brazilian voice Dora, English Heart) but is two to three
times slower; Piper stays the default first download and the weak computer voice.

The CI run of the stage (ubuntu, windows, macos) writes the same table to `voicequality/scores.md` in the smoke
artifact, with the blind A/B kit; add its numbers here when the run lands. Not scored yet: the natural voices of
es, fr, de, it, ja, ko and ru. Each was checked with one greeting sentence, heard back by whisper base with all
words right (Supertonic es, fr, de, it, ja, ko, ru; Kokoro es, it; Kokoro fr after its espeak code was fixed from
"fr-fr" to "fr"), but the scored test set covers pt-BR and English only. Supertonic's accent in Portuguese
(European or Brazilian) needs a listener.
