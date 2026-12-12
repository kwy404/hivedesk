# On-device inference on Android: what HiveDesk uses and why

Research for the Android app (goal "ANDROID AT THE TOP LEVEL"), done on 2026-12-11 by reading the
sources below with curl. Every claim about another project points at the file it came from. Numbers
we did not measure on a phone are marked as estimates.

## 1. Options looked at

| Runtime | Android GPU / NPU | Model format | Fit for HiveDesk |
| --- | --- | --- | --- |
| llama.cpp (ggml) | CPU with runtime picked ARM kernels (dotprod, i8mm, SVE, SME through KleidiAI), OpenCL for Adreno, Vulkan, Hexagon NPU (needs the Hexagon SDK) | GGUF, every quant from Q2_K to Q8_0 and the IQ family | Chosen. Same GGUF files and catalog as the desktop, one runtime for every phone, MIT |
| LiteRT-LM (Google AI Edge) | CPU, GPU, NPU | `.litertlm` packages | Good speed on supported phones, but only for models converted to its format; we would need a second catalog and converter. Kept as a later option |
| MediaPipe LLM Inference | CPU, GPU | MediaPipe task files | The genai solution page now points to the newer LiteRT-LM stack; not picked for new work |
| ExecuTorch (PyTorch) | XNNPACK CPU, Vulkan, Qualcomm, MediaTek and others through delegates | `.pte` programs exported per model | Strong for fixed models built ahead of time; every model must be exported and lowered per backend, which does not suit a user picked catalog |
| MLC LLM | Vulkan / OpenCL through TVM compiled kernels | compiled model libraries | Fast on GPUs, but models are compiled per target; last push older than the others |
| Qualcomm QNN / Genie | Hexagon NPU | QNN context binaries per SoC | Only Snapdragon, a vendor SDK under its own license, binaries per chip. Not shippable from our CI |

## 2. What the sources say

- llama.cpp `docs/android.md` (pinned commit 1579b025): a portable arm64-v8a build uses
  `-DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_LLAMAFILE=OFF -DLLAMA_OPENSSL=OFF`; "Do not add a global
  -march flag"; the Android binding "automatically detects the host's hardware to load compatible
  kernels" up to SME2.
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/docs/android.md
- llama.cpp `docs/build.md`, section "Arm KleidiAI": `GGML_CPU_KLEIDIAI=ON` is valid for Android
  arm64-v8a; the kernels use dotprod, i8mm, SVE and SME/SME2 and are selected at run time, with a
  fallback on older CPUs. Section "Notes about GPU-accelerated backends": several backends can be built
  together and, with `GGML_BACKEND_DL`, loaded as dynamic libraries at run time.
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/docs/build.md
- llama.cpp `docs/backend/OPENCL.md`: the OpenCL backend targets Qualcomm Adreno first; listed as
  supported: Adreno 750 (8 Gen 3), 810 (7s Gen 3), 830 (8 Elite), 840 (8 Elite Gen 5). The Android
  build needs the Khronos OpenCL-Headers and an OpenCL-ICD-Loader built with the NDK. Options
  `GGML_OPENCL_USE_ADRENO_KERNELS` (default ON).
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/docs/backend/OPENCL.md
- llama.cpp `docs/backend/snapdragon/README.md`: the Hexagon (NPU) backend is built inside Qualcomm's
  toolchain container with the Hexagon SDK (`GGML_HEXAGON=ON`, `HEXAGON_SDK_ROOT`). That SDK is not
  available to a plain GitHub runner, so the APK does not ship it.
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/docs/backend/snapdragon/README.md
- llama.cpp `include/llama.h` at the same commit: `llama_model_params.load_mode` (`LLAMA_LOAD_MODE_MMAP`),
  `n_gpu_layers`, `llama_context_params.flash_attn_type`, `type_k` / `type_v` (quantized KV cache),
  `llama_set_n_threads` (change threads without reloading), `llama_perf_context` (timings), and the
  backend device registry in `ggml-backend.h` (`ggml_backend_dev_count`, `_name`, `_description`,
  `_type`, `_memory`).
- LiteRT-LM README: "Google's production-ready, high-performance, open-source inference framework for
  deploying Large Language Models on edge devices", GPU and NPU acceleration, `.litertlm` files, Kotlin
  API for Android. https://github.com/google-ai-edge/LiteRT-LM
- MediaPipe README lists genai under https://developers.google.com/edge/mediapipe/solutions/genai/llm_inference
- ExecuTorch README: local LLM building blocks with quantization and speculative decoding, Android AAR on
  Maven Central, XNNPACK by default, Qualcomm and other accelerators "require that backend's
  dependencies". https://github.com/pytorch/executorch
- MLC LLM: https://github.com/mlc-ai/mlc-llm (Apache 2.0, last push 2026-11-21 at the time of reading).

## 3. Decisions for the APK

1. One runtime: llama.cpp built with `GGML_BACKEND_DL` and `GGML_CPU_ALL_VARIANTS` (one CPU library per
   ARM feature level, the best one loaded at start), plus KleidiAI.
2. GPU backends are built as extra dynamic libraries (OpenCL for Adreno, Vulkan for Mali and others).
   The CI build tries them first and falls back to the CPU only build with a warning if the GPU build
   fails, so a toolchain problem can never block a release.
3. The app picks per phone at run time (android/web/device.js): the GPU only where it is known to help
   (OpenCL on Adreno 7xx/8xx; Vulkan on Mali G7xx/Immortalis is tried only by the tuner, because ggml's
   Vulkan path is still slower than the CPU on many Mali drivers), else the CPU with as many threads as
   the phone has big cores.
4. Memory: the model is memory mapped from the app's storage (`LLAMA_LOAD_MODE_MMAP`), so Android can
   drop and reread pages instead of killing the app. The KV cache is q8_0 with flash attention on
   (about half the memory of f16), q4_0 on phones under 6 GB.
5. Quality aware size choice (android/web/models.js): the biggest model whose weights, KV cache and
   overhead fit in a safe share of the RAM and whose estimated speed is at least 5 tokens per second.
   A smaller quant of a bigger model wins over a big quant of a smaller model (IQ4_XS of 4B over Q8_0 of
   2B), but never below 3 bits for dense models.
6. Small MoE models: Granite 3.1 3B-A800M (800M active parameters) for mid phones and Qwen3 30B-A3B
   (3.3B active) for 16 GB phones. Only the active experts are read per token, so they run at the speed
   of a 1B or 3B dense model while knowing much more.
7. Speculative decoding: a tiny model of the same family with the same vocabulary drafts 4 tokens, the
   big one checks them in one batch (Qwen3.5 0.8B for Qwen3.5 4B and 9B, Qwen3 0.6B for Qwen3 4B and
   30B-A3B). Used only when the tuner measured that it is faster on this phone.
8. Auto tuner (android/web/tune.js): measures prompt and generation speed for a short list of
   configurations (threads, GPU layers, KV type, draft on or off) and saves the fastest per phone model
   and app version. A rerun is offered after an app update.
9. Heat and battery: Android's thermal status (PowerManager, API 29+) and battery state. Moderate heat:
   fewer threads; severe: fewer threads and shorter answers and a warning; critical: the phone model
   pauses and suggests the computer. Battery saver or under 15 percent: fewer threads.
10. Downloads: resumable (HTTP Range into a .part file), SHA-256 checked, with a free space check that
    leaves 1 GB for the phone, pause and resume from the app.

## 4. What was not possible here

The build server has no Android SDK and no phone, so nothing in this file was measured on a device by
us. Speeds in notes-android.md are estimates from memory bandwidth and model size, and they are marked
as such. The tuner measures the real numbers on each phone and shows them in Settings.

## 5. Voice, pictures and the speed work on the phone (v1.5.0, read 2026-12-12)

Same method: the facts below were read with curl from the linked files and release APIs on
2026-12-12. Sizes and SHA-256 come from the GitHub release digests or, where the release has none,
from hashing the published file here.

### 5.1 Speech to text, voice activity and voices

| Option | What it gives on Android | Why it was or was not picked |
| --- | --- | --- |
| sherpa-onnx (k2-fsa, Apache 2.0) | One runtime (ONNX Runtime) for Whisper speech to text, Silero voice activity detection and Piper (VITS) voices; prebuilt Android libraries for arm64-v8a, armeabi-v7a, x86 and x86_64; a plain C API | Picked. One prebuilt library covers the three jobs, the x86_64 build makes the emulator test possible, and the C API is stable enough to bind with a small JNI file |
| whisper.cpp (ggml) | Same Whisper weights as the desktop (ggml files); an Android example; no prebuilt Android libraries in the release (v1.9.6 has no assets) | Not picked for the phone: it would be a second copy of ggml next to llama.cpp's (same symbol names in one process), and it has no voice activity detection or voices |
| Piper (rhasspy) | Desktop voice program; no Android build | Its voices are used through sherpa-onnx, which ships them repackaged with the phoneme data |
| Android SpeechRecognizer / TextToSpeech | The system services; offline only when the phone has the offline language pack; quality and latency depend on the maker | Kept as the fallback when the on-device voice pack is not downloaded |

Sources:
- sherpa-onnx release v2.0.4 (2026-12-09): `sherpa-onnx-2.0.4.aar`, 58117176 bytes,
  sha256 1a0408dd0b315e20c2f7a340476c56e5581e923f44e0dc38e9f7750640905efc. Inside: `jni/<abi>/libonnxruntime.so`
  and `libsherpa-onnx-c-api.so` for arm64-v8a, armeabi-v7a, x86, x86_64 (arm64 sizes 22.2 MB and 6.5 MB;
  the C API library needs only libonnxruntime.so and system libraries, checked with readelf).
  https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.4
- C API: `SherpaOnnxCreateOfflineRecognizer` (Whisper encoder, decoder, tokens, language, task),
  `SherpaOnnxCreateVoiceActivityDetector` (Silero: threshold, min silence, min speech, window 512 at
  16 kHz), `SherpaOnnxCreateOfflineTts` (VITS model, tokens, espeak-ng data dir).
  https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.4/sherpa-onnx/c-api/c-api.h
- Models, release `asr-models`: `sherpa-onnx-whisper-tiny.tar.bz2` 116204861 bytes (sha256 computed
  here c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1; int8 encoder 12.9 MB, int8
  decoder 89.9 MB, multilingual), `sherpa-onnx-whisper-base.tar.bz2` 207557382 bytes (sha256
  911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de; int8 29.1 MB + 130.7 MB),
  `silero_vad.onnx` 643854 bytes (sha256 9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6).
  The Whisper archives carry `test_wavs/0.wav` with `trans.txt`, used by the emulator test.
  https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models
- Voices, release `tts-models`: the int8 Piper voices are about 21 MB each and contain the voice, its
  tokens and espeak-ng-data. Brazilian Portuguese: `vits-piper-pt_BR-faber-medium-int8.tar.bz2`
  21336772 bytes, sha256 dbc8b1d7d729fd417ea78a350ed35696c928770ac93513d3f507bd4e88eee3fd (the same
  faber voice the desktop uses). Also cadu, jeff, edresson, miro, dii for pt_BR. There are no Piper
  voices for Japanese or Korean: those languages use the system voice.
  https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models

Per device: base Whisper on phones with 6 GB or more, tiny below (tiny int8 needs about 300 MB while
it runs, base about 500 MB). The system recognizer is used when the voice pack is not there; it may
need the network unless the offline language pack is installed, so the app says so.

### 5.2 Pictures on the phone

| Option | Notes | Decision |
| --- | --- | --- |
| stable-diffusion.cpp (ggml, MIT) | The desktop's picture engine; builds for Android with the NDK (docs/build.md has an Android section, with optional OpenCL); runs SD1.x, SD2.x, SDXS, SDXL; GGUF quantized weights | Picked: the same command line and progress output as the desktop (src/image/args.js and progress.js are reused) |
| Local Diffusion (rmatif) | An Android app around stable-diffusion.cpp (Apache 2.0, last push 2025-07-21) | Confirms the approach works on phones; not a library |
| MNN diffusion (Alibaba, Apache 2.0, active 2026-12-10) | Fast on phones with OpenCL; models must be converted to MNN format | Later option; a second model format |
| ONNX Runtime with NNAPI or QNN | NNAPI is deprecated in Android 15; QNN needs Qualcomm's SDK | Not picked |

Model files (sizes and SHA-256 from the Hugging Face resolve headers `x-linked-size` and
`x-linked-etag`, pinned to the repository commit in `x-repo-commit`):
- SDXS-512 (one step, distilled SD 1.x with a tiny autoencoder, license openrail++):
  `concedo/sdxs-512-tinySDdistilled-GGUF` commit 3144d898d61492f8382ffcabec055733fc5b2a0e,
  `sdxs-512-tinySDdistilled_Q8_0.gguf` 682847200 bytes, sha256
  409ab23582ee074c6b9d5395784fc0741b0599fb9d138686c69087c71678eb6a. stable-diffusion.cpp
  `docs/models/distilled_sd.md` lists this repository as ready to run and says SDXS needs
  `--cfg-scale 1 --steps 1`.
- Stable Diffusion 1.5 Q4_0: `second-state/stable-diffusion-v1-5-GGUF` commit
  031b5f5df991f511b3f5fa8fed6d99048ababb69, 1566768416 bytes, sha256
  b8944e9fe0b69b36ae1b5bb0185b3a7b8ef14347fe0fa9af6c64c4829022261f, with the LCM LoRA the desktop
  already pins (4 steps).
- SD-Turbo GGUF exists (`Green-Sky/SD-Turbo-GGUF`, `sd_turbo-f16-q8_0.gguf` 2023745376 bytes) but its
  license is not one the desktop downloads automatically, so the phone does not either.

Per device: SDXS on every phone with 4 GB or more (one step, 512 px); SD 1.5 with LCM on phones with 8 GB
or more for better pictures; below 4 GB, or when the person asks for the best quality, the job goes to
the paired computer (the desktop's bigger models, Qwen-Image and others).

### 5.3 GPU, quantized cache and speculative decoding in the pinned llama.cpp

- `llama.h` at 1579b025 has `llama_context_params.type_k` / `type_v` and `flash_attn_type`: the JNI bridge
  now loads the KV cache as q8_0 (q4_0 under 6 GB) with flash attention on, and falls back to f16 when a
  model refuses it.
- Speculative decoding needs only the public API (two contexts, `llama_batch_ext` with logits for every
  drafted token, `llama_memory_seq_rm` to drop rejected tokens). The bridge implements it with a tiny
  draft model of the same family (role "draft" in the phone catalog). A model whose memory cannot drop a
  suffix (recurrent layers) turns drafting off by itself.
- GPU: `ggml/src` at that commit has `ggml-vulkan` and `ggml-opencl`. With `GGML_BACKEND_DL` a GPU backend
  is one more library that `ggml_backend_load_all_from_path` picks up from the app's library folder. The
  APK workflow now tries to build `libggml-vulkan.so` with the NDK as an optional step; when it builds, the
  tuner measures GPU layers against the CPU on that phone and keeps the faster one. OpenCL needs the
  Khronos ICD loader built for Android and the vendor library listed in `uses-native-library`; not done
  yet. If the Vulkan step fails in CI, the APK is CPU only and the tuner says so (gpuNote cpu_only_build).

### 5.4 Emulator test

- reactivecircus/android-emulator-runner v2.38.0 (inputs `api-level`, `arch` default x86, `target`,
  `ram-size`, `disk-size`, `emulator-options` default `-no-window -gpu swiftshader_indirect -no-snapshot
  -noaudio -no-boot-anim`). https://github.com/ReactiveCircus/android-emulator-runner/blob/v2.38.0/action.yml
- The test APK is a debug build for x86_64 only (the release APK stays arm64-v8a). Everything that runs is
  the same code as on a phone, but on an emulated x86_64 CPU with no GPU, so the numbers it prints are not
  phone numbers.
