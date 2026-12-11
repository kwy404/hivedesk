package io.github.kwy404.hivedesk;

/** The JNI side of the on-device model (src/main/cpp/hive_llama.cpp). Call from one thread at a time. */
final class LlamaBridge {
    static {
        System.loadLibrary("hivellama");
    }

    interface TokenCallback {
        /** One piece of the answer as complete UTF-8 bytes. Return false to stop. */
        boolean onToken(byte[] utf8);
    }

    private LlamaBridge() {}

    static native void nativeInit(String nativeLibDir);

    static native String nativeLoad(String path, int nCtx, int nThreads);

    static native String nativeComplete(String[] roles, String[] contents, int maxTokens, float temperature, float topP, TokenCallback cb);

    static native void nativeUnload();
}
