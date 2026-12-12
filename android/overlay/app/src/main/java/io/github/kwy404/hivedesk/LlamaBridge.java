package io.github.kwy404.hivedesk;

/** The JNI side of the on-device model (src/main/cpp/hive_llama.cpp). Call from one thread at a time. */
final class LlamaBridge {
    static {
        System.loadLibrary("hivellama");
    }

    /** ggml types for the KV cache (nativeLoad kvType). */
    static final int KV_F16 = 1;
    static final int KV_Q4_0 = 2;
    static final int KV_Q8_0 = 8;

    interface TokenCallback {
        /** One piece of the answer as complete UTF-8 bytes. Return false to stop. */
        boolean onToken(byte[] utf8);
    }

    private LlamaBridge() {}

    static native void nativeInit(String nativeLibDir);

    /** The compute devices ggml found (CPU, and a GPU when the APK has a GPU backend), as a JSON array. */
    static native String nativeDevices();

    static native String nativeLoad(String path, int nCtx, int nThreads, int gpuLayers, int kvType);

    static native String nativeLoadDraft(String path, int nThreads);

    static native void nativeUnloadDraft();

    static native String nativeComplete(String[] roles, String[] contents, int maxTokens, float temperature, float topP, int draftMax, TokenCallback cb);

    /** Timings of the last answer, as a JSON object. */
    static native String nativeStats();

    static native void nativeUnload();
}
