# Local inference research (December 2026)

Short findings that drove the speed and "bigger models on weak PCs" work. Everything here was fetched with curl
on 2026-12-11 from the sources listed at the end of each section. "Shipped" means HiveDesk uses it now;
"later" means it is noted but not implemented in v1.5.0.

## What the app runs

HiveDesk has two local runtimes:

1. node-llama-cpp 3.22.1 (in process, src/brain/local.js), the everyday chat. It exposes flash attention
   (`flashAttention: 'auto'`), KV cache types (`experimentalKvCacheKeyType` / `experimentalKvCacheValueType`),
   several sequences per context, and a draft model predictor (`DraftSequenceTokenPredictor`). It does NOT
   expose tensor overrides, so MoE expert offload is not possible through it.
2. The official llama.cpp `llama-server` binary, pinned build b11716 (src/brain/pool/llama-release.json, MIT,
   SHA-256 from the GitHub release digests). Downloaded only after a yes. It has every flag below. The newest
   release at the time of writing is b13171 (2026-12-11); the flags we use exist in both.

## llama-server flags that matter (checked in the b11716 and master READMEs)

| Need | Flag | Notes |
| --- | --- | --- |
| MoE experts on CPU, rest on GPU | `-ncmoe N` / `--n-cpu-moe N`, `-cmoe`, `-ot 'ffn_.*_exps=CPU'` | first N layers keep their experts in RAM; the tuner searches N |
| Fit to memory | `-fit on` (default), `-fitt MiB`, `-ngl N\|auto\|all` | we pass explicit `-ngl` when the tuner found a faster value |
| KV cache quantization | `-ctk q8_0 -ctv q8_0` (also q4_0, q4_1, iq4_nl, q5_0, q5_1) | quantized V needs flash attention |
| Flash attention | `-fa on\|off\|auto` | auto by default |
| Weights from SSD | `-lm mmap\|none\|mlock\|mmap+mlock` | replaced `--mmap/--no-mmap`; mmap is the default |
| Prefix reuse across turns | `--cache-prompt` (default on), `--cache-reuse N`, `-cram MiB`, `-sps` | slot is chosen by prompt similarity |
| Speculative decoding | `-md draft.gguf`, `--draft-max N`, `--draft-min N`, `--spec-type ngram-simple,...` | n-gram drafting needs no second model |
| Split across machines | `--rpc host:port,...`, `-ts` | rpc-server on each lending machine |

Sources: https://raw.githubusercontent.com/ggml-org/llama.cpp/b11716/tools/server/README.md,
https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md,
https://api.github.com/repos/ggml-org/llama.cpp/releases (b13171, b13170, b13159: 38 assets each, every asset has
a `digest: sha256:...` field we verify against).

## ik_llama.cpp

A fork focused on CPU and hybrid CPU/GPU speed: extra quant types (IQ*_K, IQ*_KS, trellis IQ*_KT), MLA and FlashMLA
for DeepSeek style models, and CPU resident experts where the MoE combine runs on the CPU with
`-ot 'ffn_.*_exps=CPU'` (their PR 2901 reports about 9x fewer CPU to GPU copies). Its quant types are not readable by
mainline llama.cpp or node-llama-cpp, so files made for it would fail to load in our runtimes. Later: an optional
ik_llama.cpp build for experts on CPU on machines with AVX-512.
Source: https://raw.githubusercontent.com/ikawrakow/ik_llama.cpp/main/README.md

## Techniques and what we did

- MoE expert offload (shipped through llama-server): only the active experts are read per token, so a 30B-A3B model
  runs at roughly the speed of a 3B dense model once attention and shared layers sit on the GPU. Papers: Fiddler
  (CPU-GPU orchestration for MoE, arXiv 2402.07033), PACER (expert placement on flash memory, arXiv 2612.02987),
  COPE (emulating offload policies, arXiv 2610.33404).
- Low-bit quantization (shipped as a choice, not as a quantizer): imatrix IQ2/IQ3/IQ4 GGUFs are published by
  unsloth, bartowski and others (the Hugging Face tree lists `imatrix_*.dat` and IQ1_M to Q8_0 files with their
  sha256). The auto-tuner ranks the quants of a repo by the measured or estimated speed and the quality class
  of the quant. Papers: QuIP# (2402.04396), AQLM (2401.06118), AWQ (2306.00978), Any-Rate multi-precision
  (2611.34402). We do not quantize on the user's machine.
- KV cache quantization (shipped in both runtimes): q8_0 halves the cache with near lossless quality, q4_0 quarters
  it with a small loss. Papers: KIVI (2402.02750), KVQuant (2401.18079), recent Trans-KV (2612.16389) and local
  affine KV quantization (2612.03029). The KIVI style per-channel 2-bit cache is not in llama.cpp: later.
- Flash attention (shipped): `auto` in both runtimes, with a retry without it when the context refuses it.
- mmap from SSD (shipped): weights stay memory mapped on the CPU path, so a model larger than free RAM still loads
  and streams pages from disk. On a spinning disk this is extremely slow, so the app detects HDDs (Linux
  `/sys/block/*/queue/rotational`, Windows `Get-PhysicalDisk` MediaType) and warns.
- Partial GPU offload tuned by tokens per second (shipped): the tuner tries layer counts and keeps the fastest that
  fits, instead of only "as many as fit".
- Speculative decoding (shipped): a small draft model of the same family (node-llama-cpp
  DraftSequenceTokenPredictor, llama-server `-md`), and n-gram drafting (`--spec-type ngram-simple`) when no draft
  exists. Papers: speculative decoding (2211.17192), EAGLE (2401.15077), lookahead decoding (2402.02057), recent
  HiDraft long context drafting (2612.14420). EAGLE/MTP heads need models that ship them: later.
- KV prefix reuse per chat (shipped): node-llama-cpp keeps one sequence per chat id, so the system prompt and
  earlier turns are not evaluated again; llama-server gets `--cache-reuse 256`.
- Distributed inference (shipped, experimental, already in src/brain/pool): llama.cpp RPC splits layers across
  the user's own machines and friends who lend compute. v1.5.0 adds a list of the user's own devices.
- Layer skipping and early exit (later): LayerSkip (2404.16710), VALSE (2610.07606), vSkipper (2609.37062) need
  models trained for it or runtime support that llama.cpp lacks.
- Activation sparsity (later): Deja Vu (2310.17157), PowerInfer (2312.12456), TopK-Guided (2610.01763) and
  offloaded weight sparsity (2610.02598) need special kernels or predictor files; not in llama.cpp mainline.

## Rough speed model used for estimates

Token generation is memory bound: tokens/s is about the memory bandwidth divided by the bytes read per token
(the active weights plus the KV cache read). We use typical bandwidths per class (dual channel DDR4 about
40 GB/s effective, DDR5 about 60 GB/s, a mid GPU about 300 to 450 GB/s, Apple unified memory from 100 to 400 GB/s)
with an efficiency factor of 0.55. Layers on the GPU and layers on the CPU add their times. Measured results from
the auto-tuner replace the estimate when they exist. These are estimates and the UI says so.

arXiv sources (all checked with the arXiv API, https://export.arxiv.org/api/query): 2211.17192, 2401.15077,
2402.02057, 2402.02750, 2401.18079, 2402.04396, 2401.06118, 2306.00978, 2402.07033, 2404.16710, 2312.12456,
2310.17157, 2612.02987, 2610.33404, 2612.16389, 2612.03029, 2612.14420, 2611.34402, 2610.07606, 2609.37062,
2610.01763, 2610.02598.

## Status after the v1.5.0 wiring (December 2026)

- Auto-tuner: wired (src/brain/tune/service.js). It measures the in-process runtime: GPU or CPU, GPU layers, threads,
  KV cache q8_0, flash attention and memory mapping, with a 55 s budget (30 s for the automatic run after a download),
  cancel, and a profile saved per model file and hardware that every later load applies. Settings shows "this computer
  writes about N words per second with the model X" and warns when the model sits on a hard disk.
- MoE expert offload: not in the shipped runtime. node-llama-cpp 3.22.1 has no tensor override option
  (https://unpkg.com/node-llama-cpp@3.22.1/dist/evaluator/LlamaModel/LlamaModel.d.ts lists gpuLayers, useMmap, useDirectIo,
  KV cache types, but no override). llama-server can (`-ncmoe`, `-ot`), and src/brain/runtime-server.js builds those
  arguments, but the chat does not run on llama-server yet: later.
- Bigger models: the Models window lists MoE and IQ2/IQ3/IQ4 models larger than the one in use, with a speed predicted
  from the planner scaled by this computer's speed test (measured over estimated), or marked as an estimate before a test.
- Test-time compute ("Think more", "Maximum"): a time budget (45 s and 90 s) after the first answer, so a slow computer
  stops sampling early and says it is thinking longer.
