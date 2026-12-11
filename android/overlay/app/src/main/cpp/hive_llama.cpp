// The on-device model for the HiveDesk Android app: a tiny JNI bridge over llama.cpp (pinned tag in
// .github/workflows/android.yml). One model and one context at a time. Java (HiveNativePlugin) calls
// these on its own worker thread, never two at once:
//   nativeInit(libDir)                          loads the CPU backend variants that fit this phone
//   nativeLoad(path, nCtx, nThreads) -> String  "" when loaded, else a short error
//   nativeComplete(roles, contents, maxTokens, temperature, topP, callback) -> String
//       applies the model's chat template, reuses the cached prefix of the last prompt, streams each
//       piece as complete UTF-8 bytes to callback.onToken(byte[]) (return false to stop), and returns
//       "ok", "stopped", "length" or "error: ..."
//   nativeUnload()
// Only the stable C API of llama.h is used (the same calls as examples/simple-chat at that tag).

#include <android/log.h>
#include <jni.h>

#include <algorithm>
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

static void log_cb(enum ggml_log_level level, const char * text, void *) {
    if (level >= GGML_LOG_LEVEL_ERROR) LOGE("%s", text);
}

static void free_all() {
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

static int decode_tokens(const llama_token * tokens, int n, llama_pos pos0, int n_batch) {
    for (int i = 0; i < n; i += n_batch) {
        const int m = std::min(n_batch, n - i);
        llama_batch_ext_clear(g_batch);
        for (int j = 0; j < m; j++) {
            const int32_t idx = llama_batch_ext_add_token(g_batch, 0, tokens[i + j]);
            const llama_pos pos = pos0 + i + j;
            llama_batch_ext_set_pos(g_batch, idx, &pos);
        }
        if (i + m == n) llama_batch_ext_set_output_logits(g_batch, m - 1, true);
        const int ret = llama_process(g_ctx, LLAMA_PROCESS_TYPE_DECODE, g_batch);
        if (ret != 0) return ret;
    }
    return 0;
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
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeLoad(JNIEnv * env, jclass, jstring jpath, jint n_ctx, jint n_threads) {
    free_all();
    const std::string path = jstr(env, jpath);
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    g_model = llama_model_load_from_file(path.c_str(), mp);
    if (!g_model) return env->NewStringUTF("the model file could not be loaded");
    llama_context_params cp = llama_context_default_params();
    const int train = llama_model_n_ctx_train(g_model);
    cp.n_ctx = (uint32_t) std::max(512, train > 0 ? std::min((int) n_ctx, train) : (int) n_ctx);
    cp.n_batch = 512;
    cp.n_threads = n_threads;
    cp.n_threads_batch = n_threads;
    g_ctx = llama_init_from_model(g_model, cp);
    if (!g_ctx) { free_all(); return env->NewStringUTF("not enough memory for the model on this phone"); }
    g_batch = llama_batch_ext_init(g_ctx);
    if (!g_batch) { free_all(); return env->NewStringUTF("the model could not start"); }
    LOGI("loaded %s ctx=%u threads=%d", path.c_str(), llama_n_ctx(g_ctx), (int) n_threads);
    return env->NewStringUTF("");
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeUnload(JNIEnv *, jclass) {
    free_all();
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_LlamaBridge_nativeComplete(JNIEnv * env, jclass, jobjectArray jroles, jobjectArray jcontents,
                                                          jint max_tokens, jfloat temperature, jfloat top_p, jobject cb) {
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
    llama_memory_t mem = llama_get_memory(g_ctx);
    size_t keep = 0;
    while (keep < g_cached.size() && keep < tokens.size() && g_cached[keep] == tokens[keep]) keep++;
    if (keep == tokens.size()) keep = tokens.size() - 1; // the last prompt token is decoded again for fresh logits
    if (keep == 0) llama_memory_clear(mem, false);
    else if (!llama_memory_seq_rm(mem, 0, (llama_pos) keep, -1)) { llama_memory_clear(mem, false); keep = 0; }
    g_cached.assign(tokens.begin(), tokens.begin() + (long) keep);

    if (decode_tokens(tokens.data() + keep, n_tok - (int) keep, (llama_pos) keep, 512) != 0) {
        llama_memory_clear(mem, false);
        g_cached.clear();
        return env->NewStringUTF("error: the model could not read the message");
    }
    g_cached.assign(tokens.begin(), tokens.end());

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
    for (int i = 0; i < max_tokens; i++) {
        if ((int) g_cached.size() + 1 >= n_ctx) { result = "length"; break; }
        llama_token tok = llama_sampler_sample(smpl, g_ctx, -1);
        if (llama_vocab_is_eog(vocab, tok)) break;
        char piece[256];
        int n = llama_token_to_piece(vocab, tok, piece, sizeof(piece), 0, false);
        if (n > 0) pending.append(piece, (size_t) n);
        const size_t ready = utf8_complete(pending);
        if (ready > 0) {
            const std::string out = pending.substr(0, ready);
            pending.erase(0, ready);
            if (!emit(env, cb, on_token, out)) { result = "stopped"; break; }
        }
        g_cached.push_back(tok);
        if (decode_tokens(&tok, 1, (llama_pos) (g_cached.size() - 1), 1) != 0) { g_cached.pop_back(); result = "error: the model stopped"; break; }
        if (i + 1 == max_tokens) result = "length";
    }
    if (!pending.empty() && std::strcmp(result, "stopped") != 0) emit(env, cb, on_token, pending);
    llama_sampler_free(smpl);
    return env->NewStringUTF(result);
}
