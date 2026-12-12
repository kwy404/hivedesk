// The on-device model for the HiveDesk Android app: a tiny JNI bridge over llama.cpp (pinned tag in
// .github/workflows/android.yml). One model and one context at a time. Java (HiveNativePlugin) calls
// these on its own worker thread, never two at once:
//   nativeInit(libDir)                          loads the CPU backend variants (and a GPU backend when the APK has one)
//   nativeDevices() -> String                   the compute devices ggml found, as JSON
//   nativeLoad(path, nCtx, nThreads, gpuLayers, kvType) -> String  "" when loaded, else a short error
//       kvType is a ggml_type for the KV cache (1 f16, 8 q8_0, 2 q4_0); a quantized cache turns flash
//       attention on, and a model that refuses it is loaded again with f16
//   nativeLoadDraft(path, nThreads) -> String   a small model of the same family that drafts tokens
//   nativeUnloadDraft()
//   nativeComplete(roles, contents, maxTokens, temperature, topP, draftMax, callback) -> String
//       applies the model's chat template, reuses the cached prefix of the last prompt, streams each
//       piece as complete UTF-8 bytes to callback.onToken(byte[]) (return false to stop), and returns
//       "ok", "stopped", "length" or "error: ..."; with a draft model and draftMax > 0 the draft proposes
//       up to draftMax tokens and the big model checks them in one batch (speculative decoding: every
//       token is still sampled from the big model, the draft only saves time when it guessed right)
//   nativeStats() -> String                     timings of the last answer, as JSON
//   nativeUnload()
// Only the stable C API of llama.h is used (the same calls as examples/simple-chat at that tag).

#include <android/log.h>
#include <jni.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "llama.h"

#define LOG_TAG "HiveLlama"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

static llama_model * g_model = nullptr;
static llama_context * g_ctx = nullptr;
static llama_batch_ext * g_batch = nullptr;
static std::vector<llama_token> g_cached; // the tokens now in the context memory (sequence 0)
static bool g_backend = false;

// The draft model for speculative decoding (optional) and what its context holds.
static llama_model * g_dmodel = nullptr;
static llama_context * g_dctx = nullptr;
static llama_batch_ext * g_dbatch = nullptr;
static std::vector<llama_token> g_dcached;
static bool g_spec_ok = true; // false once the big model's memory could not drop a suffix

struct run_stats {
    int prompt = 0, cached = 0, gen = 0, drafted = 0, accepted = 0;
    double prompt_ms = 0, gen_ms = 0;
    int kv = 1, gpu_layers = 0;
};
static run_stats g_stats;
static int g_kv_type = 1;
static int g_gpu_layers = 0;

static double now_ms() {
    using namespace std::chrono;
    return duration<double, std::milli>(steady_clock::now().time_since_epoch()).count();
}

static void free_draft() {
    if (g_dbatch) { llama_batch_ext_free(g_dbatch); g_dbatch = nullptr; }
    if (g_dctx) { llama_free(g_dctx); g_dctx = nullptr; }
    if (g_dmodel) { llama_model_free(g_dmodel); g_dmodel = nullptr; }
    g_dcached.clear();
}

static void log_cb(enum ggml_log_level level, const char * text, void *) {
    if (level >= GGML_LOG_LEVEL_ERROR) LOGE("%s", text);
}

static void free_all() {
    free_draft();
    if (g_batch) { llama_batch_ext_free(g_batch); g_batch = nullptr; }
    if (g_ctx) { llama_free(g_ctx); g_ctx = nullptr; }
    if (g_model) { llama_model_free(g_model); g_model = nullptr; }
    g_cached.clear();
}

static std::string jstr(JNIEnv * env, jstring s) {
    if (!s) return std::string();
    const char * c = env->GetStringUTFChars(s, nullptr);
    std::string out(c ? c : "");
    if (c) env->ReleaseStringUTFChars(s, c);
    return out;
}

// Length of the longest prefix of s that ends on a complete UTF-8 character.
static size_t utf8_complete(const std::string & s) {
    size_t n = s.size();
    size_t i = n;
    // Walk back over at most 3 continuation bytes to the lead byte of the last character.
    size_t back = 0;
    while (i > 0 && back < 4) {
        unsigned char c = (unsigned char) s[i - 1];
        if ((c & 0xC0) != 0x80) {
            size_t need = (c & 0x80) == 0 ? 1 : (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : (c & 0xF8) == 0xF0 ? 4 : 1;
            size_t have = n - (i - 1);
            return have >= need ? n : i - 1;
        }
        i--;
        back++;
    }
    return n;
}

static bool emit(JNIEnv * env, jobject cb, jmethodID on_token, const std::string & bytes) {
    jbyteArray arr = env->NewByteArray((jsize) bytes.size());
    env->SetByteArrayRegion(arr, 0, (jsize) bytes.size(), reinterpret_cast<const jbyte *>(bytes.data()));
    jboolean go = env->CallBooleanMethod(cb, on_token, arr);
    env->DeleteLocalRef(arr);
    if (env->ExceptionCheck()) { env->ExceptionClear(); return false; }
    return go == JNI_TRUE;
}

static int decode_in(llama_context * ctx, llama_batch_ext * batch, const llama_token * tokens, int n, llama_pos pos0, int n_batch, bool all_logits = false) {
    for (int i = 0; i < n; i += n_batch) {
        const int m = std::min(n_batch, n - i);
        llama_batch_ext_clear(batch);
        for (int j = 0; j < m; j++) {
            const int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[i + j]);
            if (idx < 0) return -100 + idx;
            const llama_pos pos = pos0 + i + j;
            llama_batch_ext_set_pos(batch, idx, &pos);
            if (all_logits) llama_batch_ext_set_output_logits(batch, j, true);
        }
        if (!all_logits && i + m == n) llama_batch_ext_set_output_logits(batch, m - 1, true);
        const int ret = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
        if (ret != 0) return ret;
    }
    return 0;
}

static int decode_tokens(const llama_token * tokens, int n, llama_pos pos0, int n_batch) {
    return decode_in(g_ctx, g_batch, tokens, n, pos0, n_batch);
}

// Makes ctx's memory (sequence 0) hold exactly `tokens`, reusing the common prefix of `cached`, with fresh
// logits for the last token. Returns false when the memory could not be brought there.
static bool sync_context(llama_context * ctx, llama_batch_ext * batch, std::vector<llama_token> & cached, const std::vector<llama_token> & tokens) {
    llama_memory_t mem = llama_get_memory(ctx);
    size_t keep = 0;
    while (keep < cached.size() && keep < tokens.size() && cached[keep] == tokens[keep]) keep++;
    if (keep == tokens.size()) keep = tokens.size() - 1;
    if (keep == 0) llama_memory_clear(mem, false);
    else if (!llama_memory_seq_rm(mem, 0, (llama_pos) keep, -1)) { llama_memory_clear(mem, false); keep = 0; }
    cached.assign(tokens.begin(), tokens.begin() + (long) keep);
    if (decode_in(ctx, batch, tokens.data() + keep, (int) (tokens.size() - keep), (llama_pos) keep, 512) != 0) {
        llama_memory_clear(mem, false);
        cached.clear();
        return false;
    }
    cached.assign(tokens.begin(), tokens.end());
    return true;
}

static void json_str(std::string & out, const char * s) {
    out += '"';
    for (const char * p = s ? s : ""; *p; p++) {
        const unsigned char c = (unsigned char) *p;
        if (c == '"' || c == '\\') { out += '\\'; out += (char) c; }
        else if (c < 0x20) { char b[8]; std::snprintf(b, sizeof(b), "\\u%04x", c); out += b; }
        else out += (char) c;
    }
    out += '"';
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeInit(JNIEnv * env, jclass, jstring lib_dir) {
    if (g_backend) return;
    llama_log_set(log_cb, nullptr);
    const std::string dir = jstr(env, lib_dir);
    ggml_backend_load_all_from_path(dir.c_str());
    llama_backend_init();
    g_backend = true;
    LOGI("backend ready: %s", llama_print_system_info());
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeDevices(JNIEnv * env, jclass) {
    std::string out = "[";
    const size_t n = ggml_backend_dev_count();
    for (size_t i = 0; i < n; i++) {
        ggml_backend_dev_t dev = ggml_backend_dev_get(i);
        if (!dev) continue;
        size_t free_b = 0, total_b = 0;
        ggml_backend_dev_memory(dev, &free_b, &total_b);
        const enum ggml_backend_dev_type type = ggml_backend_dev_type(dev);
        const char * kind = type == GGML_BACKEND_DEVICE_TYPE_CPU ? "cpu" : type == GGML_BACKEND_DEVICE_TYPE_GPU ? "gpu"
            : type == GGML_BACKEND_DEVICE_TYPE_IGPU ? "igpu" : type == GGML_BACKEND_DEVICE_TYPE_ACCEL ? "accel" : "other";
        if (out.size() > 1) out += ',';
        out += "{\"name\":";
        json_str(out, ggml_backend_dev_name(dev));
        out += ",\"description\":";
        json_str(out, ggml_backend_dev_description(dev));
        out += ",\"type\":";
        json_str(out, kind);
        char mem[96];
        std::snprintf(mem, sizeof(mem), ",\"free\":%zu,\"total\":%zu}", free_b, total_b);
        out += mem;
    }
    out += "]";
    return env->NewStringUTF(out.c_str());
}

static llama_context * make_context(llama_model * model, int n_ctx, int n_threads, int kv_type) {
    llama_context_params cp = llama_context_default_params();
    const int train = llama_model_n_ctx_train(model);
    cp.n_ctx = (uint32_t) std::max(512, train > 0 ? std::min(n_ctx, train) : n_ctx);
    cp.n_batch = 512;
    cp.n_threads = n_threads;
    cp.n_threads_batch = n_threads;
    if (kv_type == GGML_TYPE_Q8_0 || kv_type == GGML_TYPE_Q4_0) {
        // A quantized V cache needs flash attention.
        cp.type_k = (enum ggml_type) kv_type;
        cp.type_v = (enum ggml_type) kv_type;
        cp.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_ENABLED;
    }
    return llama_init_from_model(model, cp);
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeLoad(JNIEnv * env, jclass, jstring jpath, jint n_ctx, jint n_threads, jint gpu_layers, jint kv_type) {
    free_all();
    g_spec_ok = true;
    const std::string path = jstr(env, jpath);
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = std::max(0, (int) gpu_layers);
    g_model = llama_model_load_from_file(path.c_str(), mp);
    if (!g_model && gpu_layers > 0) {
        // The GPU could not take it: the CPU still can.
        mp.n_gpu_layers = 0;
        g_model = llama_model_load_from_file(path.c_str(), mp);
    }
    if (!g_model) return env->NewStringUTF("the model file could not be loaded");
    g_gpu_layers = mp.n_gpu_layers;
    g_kv_type = (kv_type == GGML_TYPE_Q8_0 || kv_type == GGML_TYPE_Q4_0) ? (int) kv_type : (int) GGML_TYPE_F16;
    g_ctx = make_context(g_model, (int) n_ctx, (int) n_threads, g_kv_type);
    if (!g_ctx && g_kv_type != GGML_TYPE_F16) {
        LOGI("quantized KV cache refused, loading with f16");
        g_kv_type = GGML_TYPE_F16;
        g_ctx = make_context(g_model, (int) n_ctx, (int) n_threads, g_kv_type);
    }
    if (!g_ctx) { free_all(); return env->NewStringUTF("not enough memory for the model on this phone"); }
    g_batch = llama_batch_ext_init(g_ctx);
    if (!g_batch) { free_all(); return env->NewStringUTF("the model could not start"); }
    LOGI("loaded %s ctx=%u threads=%d gpu_layers=%d kv=%d", path.c_str(), llama_n_ctx(g_ctx), (int) n_threads, g_gpu_layers, g_kv_type);
    return env->NewStringUTF("");
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeLoadDraft(JNIEnv * env, jclass, jstring jpath, jint n_threads) {
    free_draft();
    if (!g_model || !g_ctx) return env->NewStringUTF("load the main model first");
    const std::string path = jstr(env, jpath);
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    g_dmodel = llama_model_load_from_file(path.c_str(), mp);
    if (!g_dmodel) return env->NewStringUTF("the draft model file could not be loaded");
    const llama_vocab * a = llama_model_get_vocab(g_model);
    const llama_vocab * b = llama_model_get_vocab(g_dmodel);
    if (llama_vocab_type(a) != llama_vocab_type(b) || std::abs(llama_vocab_n_tokens(a) - llama_vocab_n_tokens(b)) > 128) {
        free_draft();
        return env->NewStringUTF("the draft model does not share the vocabulary");
    }
    g_dctx = make_context(g_dmodel, (int) llama_n_ctx(g_ctx), (int) n_threads, GGML_TYPE_F16);
    if (!g_dctx) { free_draft(); return env->NewStringUTF("not enough memory for the draft model"); }
    g_dbatch = llama_batch_ext_init(g_dctx);
    if (!g_dbatch) { free_draft(); return env->NewStringUTF("the draft model could not start"); }
    LOGI("draft loaded %s", path.c_str());
    return env->NewStringUTF("");
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeUnloadDraft(JNIEnv *, jclass) {
    free_draft();
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeStats(JNIEnv * env, jclass) {
    char buf[384];
    std::snprintf(buf, sizeof(buf),
        "{\"promptTokens\":%d,\"cachedTokens\":%d,\"promptMs\":%.1f,\"tokens\":%d,\"genMs\":%.1f,\"drafted\":%d,\"accepted\":%d,\"kv\":%d,\"gpuLayers\":%d,\"draft\":%s,\"specOk\":%s}",
        g_stats.prompt, g_stats.cached, g_stats.prompt_ms, g_stats.gen, g_stats.gen_ms, g_stats.drafted, g_stats.accepted,
        g_kv_type, g_gpu_layers, g_dctx ? "true" : "false", g_spec_ok ? "true" : "false");
    return env->NewStringUTF(buf);
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeUnload(JNIEnv *, jclass) {
    free_all();
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeComplete(JNIEnv * env, jclass, jobjectArray jroles, jobjectArray jcontents,
                                                          jint max_tokens, jfloat temperature, jfloat top_p, jint draft_max, jobject cb) {
    if (!g_ctx || !g_model) return env->NewStringUTF("error: no model loaded");
    jclass cls = env->GetObjectClass(cb);
    jmethodID on_token = env->GetMethodID(cls, "onToken", "([B)Z");
    if (!on_token) return env->NewStringUTF("error: bad callback");

    // 1. The prompt from the chat template of the model.
    const jsize n_msg = env->GetArrayLength(jroles);
    std::vector<std::string> roles(n_msg), contents(n_msg);
    std::vector<llama_chat_message> msgs(n_msg);
    size_t total = 0;
    for (jsize i = 0; i < n_msg; i++) {
        roles[i] = jstr(env, (jstring) env->GetObjectArrayElement(jroles, i));
        contents[i] = jstr(env, (jstring) env->GetObjectArrayElement(jcontents, i));
        total += contents[i].size() + 32;
    }
    for (jsize i = 0; i < n_msg; i++) msgs[i] = { roles[i].c_str(), contents[i].c_str() };
    const char * tmpl = llama_model_chat_template(g_model, nullptr);
    std::vector<char> buf(total * 2 + 1024);
    int len = llama_chat_apply_template(tmpl, msgs.data(), msgs.size(), true, buf.data(), (int32_t) buf.size());
    if (len > (int) buf.size()) {
        buf.resize(len + 16);
        len = llama_chat_apply_template(tmpl, msgs.data(), msgs.size(), true, buf.data(), (int32_t) buf.size());
    }
    if (len < 0) {
        // No known template: a plain transcript still works with most instruct models.
        std::string plain;
        for (jsize i = 0; i < n_msg; i++) plain += roles[i] + ": " + contents[i] + "\n";
        plain += "assistant: ";
        buf.assign(plain.begin(), plain.end());
        len = (int) plain.size();
    }
    const std::string prompt(buf.data(), (size_t) len);

    const llama_vocab * vocab = llama_model_get_vocab(g_model);
    int n_tok = -llama_tokenize(vocab, prompt.c_str(), (int32_t) prompt.size(), nullptr, 0, true, true);
    if (n_tok <= 0) return env->NewStringUTF("error: the message could not be read");
    std::vector<llama_token> tokens(n_tok);
    if (llama_tokenize(vocab, prompt.c_str(), (int32_t) prompt.size(), tokens.data(), n_tok, true, true) < 0) {
        return env->NewStringUTF("error: the message could not be read");
    }
    const int n_ctx = (int) llama_n_ctx(g_ctx);
    if (n_tok + 8 >= n_ctx) return env->NewStringUTF("error: context_full");

    // 2. Keep what the context already holds from the last turn, process only the new part.
    g_stats = run_stats();
    const double t0 = now_ms();
    llama_memory_t mem = llama_get_memory(g_ctx);
    {
        size_t same = 0;
        while (same < g_cached.size() && same < tokens.size() && g_cached[same] == tokens[same]) same++;
        g_stats.cached = (int) same;
    }
    if (!sync_context(g_ctx, g_batch, g_cached, tokens)) return env->NewStringUTF("error: the model could not read the message");
    const bool spec = g_dctx && draft_max > 0 && g_spec_ok;
    if (spec && !sync_context(g_dctx, g_dbatch, g_dcached, tokens)) free_draft();
    g_stats.prompt = n_tok;
    g_stats.prompt_ms = now_ms() - t0;
    const double t1 = now_ms();

    // 3. Sample and stream.
    llama_sampler * smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(smpl, llama_sampler_init_penalties(llama_vocab_n_tokens(vocab), 64, 1.1f, 0.0f, 0.0f));
    if (temperature <= 0.0f) {
        llama_sampler_chain_add(smpl, llama_sampler_init_greedy());
    } else {
        llama_sampler_chain_add(smpl, llama_sampler_init_top_k(40));
        llama_sampler_chain_add(smpl, llama_sampler_init_top_p(top_p > 0.0f ? top_p : 0.95f, 1));
        llama_sampler_chain_add(smpl, llama_sampler_init_min_p(0.05f, 1));
        llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(smpl, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
    }

    std::string pending;
    const char * result = "ok";
    bool stop = false;
    // Streams one token to Java; false when the person stopped the answer.
    auto put = [&](llama_token tok) -> bool {
        char piece[256];
        const int n = llama_token_to_piece(vocab, tok, piece, sizeof(piece), 0, false);
        if (n > 0) pending.append(piece, (size_t) n);
        const size_t ready = utf8_complete(pending);
        if (ready > 0) {
            const std::string out = pending.substr(0, ready);
            pending.erase(0, ready);
            if (!emit(env, cb, on_token, out)) return false;
        }
        return true;
    };

    if (!(g_dctx && draft_max > 0 && g_spec_ok)) {
        for (int i = 0; i < max_tokens; i++) {
            if ((int) g_cached.size() + 1 >= n_ctx) { result = "length"; break; }
            llama_token tok = llama_sampler_sample(smpl, g_ctx, -1);
            if (llama_vocab_is_eog(vocab, tok)) break;
            if (!put(tok)) { result = "stopped"; stop = true; break; }
            g_stats.gen++;
            g_cached.push_back(tok);
            if (decode_tokens(&tok, 1, (llama_pos) (g_cached.size() - 1), 1) != 0) { g_cached.pop_back(); result = "error: the model stopped"; break; }
            if (i + 1 == max_tokens) result = "length";
        }
    } else {
        // Speculative decoding. Invariant at the top of the loop: both memories hold exactly g_cached (the
        // draft's copy is g_dcached) and `tok`, sampled from the big model, is not in either memory yet.
        llama_sampler * dsmpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
        llama_sampler_chain_add(dsmpl, llama_sampler_init_greedy());
        llama_memory_t dmem = llama_get_memory(g_dctx);
        const int dmax = std::min(8, (int) draft_max);
        llama_token tok = llama_sampler_sample(smpl, g_ctx, -1);
        std::vector<llama_token> drafts;
        std::vector<llama_token> verify;
        while (true) {
            if (llama_vocab_is_eog(vocab, tok)) break;
            if (g_stats.gen >= max_tokens) { result = "length"; break; }
            if ((int) g_cached.size() + dmax + 2 >= n_ctx) { result = "length"; break; }
            if (!put(tok)) { result = "stopped"; stop = true; break; }
            g_stats.gen++;

            // a. The draft guesses the next tokens after tok (greedy).
            drafts.clear();
            llama_token din = tok;
            for (int k = 0; k < dmax; k++) {
                if (decode_in(g_dctx, g_dbatch, &din, 1, (llama_pos) g_dcached.size(), 1) != 0) break;
                g_dcached.push_back(din);
                const llama_token d = llama_sampler_sample(dsmpl, g_dctx, -1);
                if (llama_vocab_is_eog(vocab, d)) break;
                drafts.push_back(d);
                din = d;
            }

            // b. The big model reads tok and the guesses in one batch, with logits for each.
            verify.assign(1, tok);
            verify.insert(verify.end(), drafts.begin(), drafts.end());
            const llama_pos base = (llama_pos) g_cached.size();
            if (decode_in(g_ctx, g_batch, verify.data(), (int) verify.size(), base, (int) verify.size(), true) != 0) { result = "error: the model stopped"; break; }
            g_cached.push_back(tok);
            g_stats.drafted += (int) drafts.size();

            // c. Keep the guesses the big model agrees with; its own choice replaces the first wrong one.
            llama_token next = 0;
            bool done = false;
            size_t ok = 0;
            for (size_t i = 0; i <= drafts.size(); i++) {
                const llama_token want = llama_sampler_sample(smpl, g_ctx, (int32_t) i);
                if (i < drafts.size() && want == drafts[i]) {
                    ok++;
                    g_cached.push_back(want);
                    if (llama_vocab_is_eog(vocab, want)) { done = true; break; }
                    if (g_stats.gen >= max_tokens) { result = "length"; done = true; break; }
                    if (!put(want)) { result = "stopped"; stop = true; done = true; break; }
                    g_stats.gen++;
                    continue;
                }
                next = want;
                break;
            }
            g_stats.accepted += (int) ok;
            // An accepted end token was pushed for the memory but is not part of the answer.
            if (done) break;

            // d. Drop what the big model read past g_cached (the rejected guesses).
            if (!llama_memory_seq_rm(mem, 0, (llama_pos) g_cached.size(), -1)) {
                // Recurrent layers cannot forget a suffix: read the kept text again and stop drafting.
                g_spec_ok = false;
                std::vector<llama_token> keep_tokens = g_cached;
                g_cached.clear();
                if (!sync_context(g_ctx, g_batch, g_cached, keep_tokens)) { result = "error: the model stopped"; break; }
                llama_sampler_free(dsmpl);
                dsmpl = nullptr;
                free_draft();
                // Continue without the draft: next is still the big model's own choice.
                tok = next;
                for (;;) {
                    if (llama_vocab_is_eog(vocab, tok)) break;
                    if (g_stats.gen >= max_tokens || (int) g_cached.size() + 1 >= n_ctx) { result = "length"; break; }
                    if (!put(tok)) { result = "stopped"; stop = true; break; }
                    g_stats.gen++;
                    g_cached.push_back(tok);
                    if (decode_tokens(&tok, 1, (llama_pos) (g_cached.size() - 1), 1) != 0) { g_cached.pop_back(); result = "error: the model stopped"; break; }
                    tok = llama_sampler_sample(smpl, g_ctx, -1);
                }
                break;
            }
            // The draft read tok and drafts[0..n-2]; keep the part that matches g_cached.
            size_t dkeep = 0;
            while (dkeep < g_dcached.size() && dkeep < g_cached.size() && g_dcached[dkeep] == g_cached[dkeep]) dkeep++;
            if (dkeep < g_dcached.size()) {
                if (!llama_memory_seq_rm(dmem, 0, (llama_pos) dkeep, -1)) { llama_memory_clear(dmem, false); dkeep = 0; }
                g_dcached.resize(dkeep);
            }
            if (g_dcached.size() < g_cached.size()) {
                // The last accepted guess (or all of it after a reset) was never read by the draft.
                std::vector<llama_token> rest(g_cached.begin() + (long) g_dcached.size(), g_cached.end());
                if (decode_in(g_dctx, g_dbatch, rest.data(), (int) rest.size(), (llama_pos) g_dcached.size(), 512) != 0) {
                    llama_memory_clear(dmem, false);
                    g_dcached.clear();
                } else {
                    g_dcached.insert(g_dcached.end(), rest.begin(), rest.end());
                }
            }
            tok = next;
        }
        if (dsmpl) llama_sampler_free(dsmpl);
        if (g_dctx && g_dcached.size() > g_cached.size()) {
            llama_memory_seq_rm(llama_get_memory(g_dctx), 0, (llama_pos) g_cached.size(), -1);
            g_dcached.resize(g_cached.size());
        }
    }
    if (!pending.empty() && !stop) emit(env, cb, on_token, pending);
    llama_sampler_free(smpl);
    g_stats.gen_ms = now_ms() - t1;
    return env->NewStringUTF(result);
}
