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
