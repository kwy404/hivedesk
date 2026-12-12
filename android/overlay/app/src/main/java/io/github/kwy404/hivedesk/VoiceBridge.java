package io.github.kwy404.hivedesk;

/**
 * The JNI side of the on-device voice (src/main/cpp/hive_voice.cpp over sherpa-onnx). Handles are opaque
 * pointers, 0 when the engine could not start. available() is false on a build without the voice library.
 */
final class VoiceBridge {
    private static boolean loaded = false;
    private static String loadError = null;

    static {
        try {
            System.loadLibrary("onnxruntime");
            System.loadLibrary("sherpa-onnx-c-api");
            System.loadLibrary("hivevoice");
            loaded = true;
        } catch (Throwable t) {
            loadError = String.valueOf(t.getMessage());
        }
    }

    private VoiceBridge() {}

    static boolean available() {
        return loaded;
    }

    static String loadError() {
        return loadError;
    }

    static native long nativeVadCreate(String model, float threshold, float minSilence, float minSpeech, float maxSpeech, int sampleRate);

    static native int nativeVadAccept(long h, float[] samples, int n);

    static native float[] nativeVadPop(long h);

    static native void nativeVadFlush(long h);

    static native void nativeVadReset(long h);

    static native void nativeVadFree(long h);

    static native long nativeAsrCreate(String encoder, String decoder, String tokens, String lang, int threads);

    static native String nativeAsrDecode(long h, float[] samples, int sampleRate);

    static native void nativeAsrFree(long h);

    static native long nativeTtsCreate(String model, String tokens, String dataDir, int threads);

    static native int nativeTtsRate(long h);

    static native float[] nativeTtsGenerate(long h, String text, int sid, float speed);

    static native void nativeTtsFree(long h);
}
