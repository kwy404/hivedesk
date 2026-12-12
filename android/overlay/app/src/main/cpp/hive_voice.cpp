// The on-device voice for the HiveDesk Android app: a small JNI bridge over the sherpa-onnx C API
// (prebuilt libsherpa-onnx-c-api.so from the pinned release, see .github/workflows/android.yml).
// Three engines, each behind an opaque handle (a pointer as jlong, 0 on failure):
//   Silero voice activity detection   nativeVadCreate / nativeVadAccept / nativeVadPop / nativeVadFlush / nativeVadReset / nativeVadFree
//   Whisper speech to text            nativeAsrCreate / nativeAsrDecode / nativeAsrFree
//   Piper (VITS) text to speech       nativeTtsCreate / nativeTtsGenerate / nativeTtsRate / nativeTtsFree
// Audio is mono float PCM in [-1, 1]. Java (VoiceEngine) calls these from its own threads; one handle is
// never used from two threads at once.

#include <android/log.h>
#include <jni.h>

#include <cstring>
#include <string>

#include "c-api.h"

#define LOG_TAG "HiveVoice"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)

static std::string jstr(JNIEnv * env, jstring s) {
    if (!s) return std::string();
    const char * c = env->GetStringUTFChars(s, nullptr);
    std::string out(c ? c : "");
    if (c) env->ReleaseStringUTFChars(s, c);
    return out;
}

static jfloatArray to_java(JNIEnv * env, const float * samples, int32_t n) {
    jfloatArray arr = env->NewFloatArray(n > 0 ? n : 0);
    if (arr && n > 0) env->SetFloatArrayRegion(arr, 0, n, samples);
    return arr;
}

// ---------------------------------------------------------------- voice activity

extern "C" JNIEXPORT jlong JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeVadCreate(JNIEnv * env, jclass, jstring jmodel, jfloat threshold, jfloat min_silence,
                                                          jfloat min_speech, jfloat max_speech, jint sample_rate) {
    const std::string model = jstr(env, jmodel);
    SherpaOnnxVadModelConfig c;
    std::memset(&c, 0, sizeof(c));
    c.silero_vad.model = model.c_str();
    c.silero_vad.threshold = threshold;
    c.silero_vad.min_silence_duration = min_silence;
    c.silero_vad.min_speech_duration = min_speech;
    c.silero_vad.max_speech_duration = max_speech;
    c.silero_vad.window_size = 512;
    c.sample_rate = sample_rate;
    c.num_threads = 1;
    c.provider = "cpu";
    const SherpaOnnxVoiceActivityDetector * vad = SherpaOnnxCreateVoiceActivityDetector(&c, 30.0f);
    return reinterpret_cast<jlong>(vad);
}

/** Feeds samples; returns 1 while someone is speaking, 0 otherwise. Finished segments wait for nativeVadPop. */
extern "C" JNIEXPORT jint JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeVadAccept(JNIEnv * env, jclass, jlong h, jfloatArray jsamples, jint n) {
    auto * vad = reinterpret_cast<const SherpaOnnxVoiceActivityDetector *>(h);
    if (!vad || !jsamples) return 0;
    jfloat * s = env->GetFloatArrayElements(jsamples, nullptr);
    const jsize len = env->GetArrayLength(jsamples);
    SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, s, n < len ? n : len);
    env->ReleaseFloatArrayElements(jsamples, s, JNI_ABORT);
    return SherpaOnnxVoiceActivityDetectorDetected(vad);
}

/** The oldest finished speech segment, or null when there is none. */
extern "C" JNIEXPORT jfloatArray JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeVadPop(JNIEnv * env, jclass, jlong h) {
    auto * vad = reinterpret_cast<const SherpaOnnxVoiceActivityDetector *>(h);
    if (!vad || SherpaOnnxVoiceActivityDetectorEmpty(vad)) return nullptr;
    const SherpaOnnxSpeechSegment * seg = SherpaOnnxVoiceActivityDetectorFront(vad);
    jfloatArray out = seg ? to_java(env, seg->samples, seg->n) : nullptr;
    if (seg) SherpaOnnxDestroySpeechSegment(seg);
    SherpaOnnxVoiceActivityDetectorPop(vad);
    return out;
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeVadFlush(JNIEnv *, jclass, jlong h) {
    auto * vad = reinterpret_cast<const SherpaOnnxVoiceActivityDetector *>(h);
    if (vad) SherpaOnnxVoiceActivityDetectorFlush(vad);
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeVadReset(JNIEnv *, jclass, jlong h) {
    auto * vad = reinterpret_cast<const SherpaOnnxVoiceActivityDetector *>(h);
    if (vad) SherpaOnnxVoiceActivityDetectorReset(vad);
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeVadFree(JNIEnv *, jclass, jlong h) {
    auto * vad = reinterpret_cast<const SherpaOnnxVoiceActivityDetector *>(h);
    if (vad) SherpaOnnxDestroyVoiceActivityDetector(vad);
}

// ---------------------------------------------------------------- speech to text (Whisper)

extern "C" JNIEXPORT jlong JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeAsrCreate(JNIEnv * env, jclass, jstring jencoder, jstring jdecoder, jstring jtokens,
                                                          jstring jlang, jint threads) {
    const std::string encoder = jstr(env, jencoder), decoder = jstr(env, jdecoder), tokens = jstr(env, jtokens), lang = jstr(env, jlang);
    SherpaOnnxOfflineRecognizerConfig c;
    std::memset(&c, 0, sizeof(c));
    c.feat_config.sample_rate = 16000;
    c.feat_config.feature_dim = 80;
    c.model_config.whisper.encoder = encoder.c_str();
    c.model_config.whisper.decoder = decoder.c_str();
    c.model_config.whisper.language = lang.c_str(); // "" lets Whisper detect the language
    c.model_config.whisper.task = "transcribe";
    c.model_config.tokens = tokens.c_str();
    c.model_config.num_threads = threads > 0 ? threads : 2;
    c.model_config.provider = "cpu";
    c.decoding_method = "greedy_search";
    const SherpaOnnxOfflineRecognizer * r = SherpaOnnxCreateOfflineRecognizer(&c);
    LOGI("whisper %s", r ? "ready" : "failed");
    return reinterpret_cast<jlong>(r);
}

extern "C" JNIEXPORT jstring JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeAsrDecode(JNIEnv * env, jclass, jlong h, jfloatArray jsamples, jint sample_rate) {
    auto * r = reinterpret_cast<const SherpaOnnxOfflineRecognizer *>(h);
    if (!r || !jsamples) return env->NewStringUTF("");
    const SherpaOnnxOfflineStream * stream = SherpaOnnxCreateOfflineStream(r);
    if (!stream) return env->NewStringUTF("");
    jfloat * s = env->GetFloatArrayElements(jsamples, nullptr);
    const jsize n = env->GetArrayLength(jsamples);
    SherpaOnnxAcceptWaveformOffline(stream, sample_rate, s, n);
    env->ReleaseFloatArrayElements(jsamples, s, JNI_ABORT);
    SherpaOnnxDecodeOfflineStream(r, stream);
    const SherpaOnnxOfflineRecognizerResult * res = SherpaOnnxGetOfflineStreamResult(stream);
    jstring out = env->NewStringUTF(res && res->text ? res->text : "");
    if (res) SherpaOnnxDestroyOfflineRecognizerResult(res);
    SherpaOnnxDestroyOfflineStream(stream);
    return out;
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeAsrFree(JNIEnv *, jclass, jlong h) {
    auto * r = reinterpret_cast<const SherpaOnnxOfflineRecognizer *>(h);
    if (r) SherpaOnnxDestroyOfflineRecognizer(r);
}

// ---------------------------------------------------------------- text to speech (Piper voices)

extern "C" JNIEXPORT jlong JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeTtsCreate(JNIEnv * env, jclass, jstring jmodel, jstring jtokens, jstring jdata, jint threads) {
    const std::string model = jstr(env, jmodel), tokens = jstr(env, jtokens), data = jstr(env, jdata);
    SherpaOnnxOfflineTtsConfig c;
    std::memset(&c, 0, sizeof(c));
    c.model.vits.model = model.c_str();
    c.model.vits.tokens = tokens.c_str();
    c.model.vits.data_dir = data.c_str();
    c.model.vits.noise_scale = 0.667f;
    c.model.vits.noise_scale_w = 0.8f;
    c.model.vits.length_scale = 1.0f;
    c.model.num_threads = threads > 0 ? threads : 2;
    c.model.provider = "cpu";
    c.max_num_sentences = 1;
    c.silence_scale = 0.2f;
    const SherpaOnnxOfflineTts * tts = SherpaOnnxCreateOfflineTts(&c);
    LOGI("voice %s", tts ? "ready" : "failed");
    return reinterpret_cast<jlong>(tts);
}

extern "C" JNIEXPORT jint JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeTtsRate(JNIEnv *, jclass, jlong h) {
    auto * tts = reinterpret_cast<const SherpaOnnxOfflineTts *>(h);
    return tts ? SherpaOnnxOfflineTtsSampleRate(tts) : 0;
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeTtsGenerate(JNIEnv * env, jclass, jlong h, jstring jtext, jint sid, jfloat speed) {
    auto * tts = reinterpret_cast<const SherpaOnnxOfflineTts *>(h);
    if (!tts) return nullptr;
    const std::string text = jstr(env, jtext);
    const SherpaOnnxGeneratedAudio * audio = SherpaOnnxOfflineTtsGenerate(tts, text.c_str(), sid, speed > 0 ? speed : 1.0f);
    if (!audio) return nullptr;
    jfloatArray out = to_java(env, audio->samples, audio->n);
    SherpaOnnxDestroyOfflineTtsGeneratedAudio(audio);
    return out;
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_kwy404_hivedesk_VoiceBridge_nativeTtsFree(JNIEnv *, jclass, jlong h) {
    auto * tts = reinterpret_cast<const SherpaOnnxOfflineTts *>(h);
    if (tts) SherpaOnnxDestroyOfflineTts(tts);
}
