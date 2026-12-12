package io.github.kwy404.hivedesk;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;
import android.media.session.MediaSession;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.content.Intent;
import com.getcapacitor.JSObject;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * The phone's own voice, fully offline: the microphone with echo cancellation, Silero voice activity
 * detection (when someone starts and stops talking), Whisper speech to text, and Piper voices played
 * through an AudioTrack, all through VoiceBridge (sherpa-onnx). Also what a spoken conversation needs
 * around it: barge-in (talking over the answer stops it), Bluetooth headsets and the speaker as the
 * route, audio focus, and the headset button.
 *
 * Events go to the web app through the sink as "voice" { type, ... }:
 *   speech { on }      someone started or stopped talking
 *   heard { text, ms } one finished phrase as text (ms: how long the recognition took)
 *   barge {}           the person talked over the answer; the voice stopped
 *   level { level }    microphone level 0..1, about ten times a second
 *   route { device }   'bluetooth' | 'wired' | 'speaker' | 'earpiece'
 *   button {}          the headset button was pressed
 *   focus { lost }     another app (a call) took the audio
 *   error { code, message }
 */
final class VoiceEngine {
    interface Sink {
        void emit(JSObject data);
    }

    static final int RATE = 16000;
    private static final int FRAME = 512; // the Silero window at 16 kHz
    /** Talking over the answer for this long stops it (shorter blips are coughs or the echo). */
    private static final long BARGE_MS = 350;

    private final Context ctx;
    private final Sink sink;
    private final AudioManager am;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService asrExec = Executors.newSingleThreadExecutor();
    private final ExecutorService synthExec = Executors.newSingleThreadExecutor();
    private final ExecutorService playExec = Executors.newSingleThreadExecutor();

    private long vad = 0, asr = 0, tts = 0;
    private String vadPath = "", asrKey = "", ttsKey = "";
    private int ttsRate = 22050;

    private volatile boolean listening = false;
    private volatile boolean hold = false;
    private volatile boolean bargeIn = true;
    private Thread micThread = null;
    private final ArrayList<float[]> holdChunks = new ArrayList<>();

    private volatile boolean playing = false;
    private volatile boolean stopPlay = false;
    private volatile long playGen = 0;
    private AudioTrack track = null;
    private final Map<String, Future<float[]>> prepared = new HashMap<>();

    private boolean routed = false;
    private AudioFocusRequest focus = null;
    private MediaSession session = null;
    private AudioDeviceCallback deviceCb = null;

    VoiceEngine(Context ctx, Sink sink) {
        this.ctx = ctx.getApplicationContext();
        this.sink = sink;
        this.am = (AudioManager) this.ctx.getSystemService(Context.AUDIO_SERVICE);
    }

    private void emit(String type, Object... kv) {
        JSObject o = new JSObject();
        o.put("type", type);
        for (int i = 0; i + 1 < kv.length; i += 2) o.put(String.valueOf(kv[i]), kv[i + 1]);
        try { sink.emit(o); } catch (Exception ignored) { /* the page is gone */ }
    }

    // ------------------------------------------------------------ engines

    /** Loads (or keeps) the engines; null when all asked for are ready, else a short reason. */
    synchronized String load(String vadModel, String encoder, String decoder, String tokens, String lang,
                             String voiceModel, String voiceTokens, String voiceData, int threads) {
        if (!VoiceBridge.available()) return "no_voice_runtime";
        if (vadModel != null && !vadModel.isEmpty() && !vadModel.equals(vadPath)) {
            if (vad != 0) VoiceBridge.nativeVadFree(vad);
            vad = VoiceBridge.nativeVadCreate(vadModel, 0.5f, 0.6f, 0.25f, 20f, RATE);
            vadPath = vad != 0 ? vadModel : "";
            if (vad == 0) return "vad_failed";
        }
        String ak = encoder + "|" + decoder + "|" + tokens + "|" + lang;
        if (encoder != null && !encoder.isEmpty() && !ak.equals(asrKey)) {
            if (asr != 0) VoiceBridge.nativeAsrFree(asr);
            asr = VoiceBridge.nativeAsrCreate(encoder, decoder, tokens, lang == null ? "" : lang, Math.max(1, threads));
            asrKey = asr != 0 ? ak : "";
            if (asr == 0) return "asr_failed";
        }
        String tk = voiceModel + "|" + voiceTokens + "|" + voiceData;
        if (voiceModel != null && !voiceModel.isEmpty() && !tk.equals(ttsKey)) {
            if (tts != 0) VoiceBridge.nativeTtsFree(tts);
            tts = VoiceBridge.nativeTtsCreate(voiceModel, voiceTokens, voiceData, Math.max(1, threads));
            ttsKey = tts != 0 ? tk : "";
            if (tts == 0) return "tts_failed";
            ttsRate = Math.max(8000, VoiceBridge.nativeTtsRate(tts));
            synchronized (prepared) { prepared.clear(); }
        }
        return null;
    }

    synchronized JSObject status() {
        JSObject r = new JSObject();
        r.put("runtime", VoiceBridge.available());
        if (!VoiceBridge.available()) r.put("runtimeError", VoiceBridge.loadError());
        r.put("vad", vad != 0);
        r.put("asr", asr != 0);
        r.put("tts", tts != 0);
        r.put("listening", listening);
        r.put("playing", playing);
        return r;
    }

    synchronized void unload() {
        stopListening();
        stopSpeaking();
        if (vad != 0) VoiceBridge.nativeVadFree(vad);
        if (asr != 0) VoiceBridge.nativeAsrFree(asr);
        if (tts != 0) VoiceBridge.nativeTtsFree(tts);
        vad = asr = tts = 0;
        vadPath = asrKey = ttsKey = "";
    }

    // ------------------------------------------------------------ listening

    /**
     * Opens the microphone. holdMode: keep everything until stopListening (press and hold); otherwise phrases
     * are cut by the voice activity detection and sent as "heard" events until stopListening.
     */
    synchronized String startListening(boolean holdMode, boolean barge) {
        if (asr == 0) return "asr_not_loaded";
        if (!holdMode && vad == 0) return "vad_not_loaded";
        if (listening) { hold = holdMode; bargeIn = barge; return null; }
        hold = holdMode;
        bargeIn = barge;
        synchronized (holdChunks) { holdChunks.clear(); }
        if (vad != 0) VoiceBridge.nativeVadReset(vad);
        listening = true;
        micThread = new Thread(this::micLoop, "hive-mic");
        micThread.start();
        return null;
    }

    /** Closes the microphone. In hold mode, returns the text of everything said (else ""). */
    String stopListening() {
        Thread t;
        synchronized (this) {
            if (!listening) return "";
            listening = false;
            t = micThread;
            micThread = null;
        }
        if (t != null) {
            try { t.join(1500); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        }
        if (!hold) return "";
        float[] all;
        synchronized (holdChunks) {
            all = join(holdChunks);
            holdChunks.clear();
        }
        if (all.length < RATE / 4) return "";
        return decode(all);
    }

    private static float[] join(List<float[]> parts) {
        int n = 0;
        for (float[] p : parts) n += p.length;
        float[] out = new float[n];
        int at = 0;
        for (float[] p : parts) { System.arraycopy(p, 0, out, at, p.length); at += p.length; }
        return out;
    }

    private String decode(float[] samples) {
        long h;
        synchronized (this) { h = asr; }
        if (h == 0) return "";
        String text = VoiceBridge.nativeAsrDecode(h, samples, RATE);
        return clean(text);
    }

    /** Whisper's markers ([BLANK_AUDIO], (music)) out, single spaces. */
    static String clean(String text) {
        if (text == null) return "";
        return text.replaceAll("\\[[^\\]]*\\]|\\([^)]*\\)|\\*[^*]*\\*", " ").replaceAll("\\s+", " ").trim();
    }

    private void micLoop() {
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord rec;
        try {
            rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE * 2 / 2));
        } catch (Exception e) {
            listening = false;
            emit("error", "code", "mic", "message", String.valueOf(e.getMessage()));
            return;
        }
        if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
            rec.release();
            listening = false;
            emit("error", "code", "mic", "message", "the microphone could not open");
            return;
        }
        AcousticEchoCanceler aec = null;
        NoiseSuppressor ns = null;
        try {
            if (AcousticEchoCanceler.isAvailable()) { aec = AcousticEchoCanceler.create(rec.getAudioSessionId()); if (aec != null) aec.setEnabled(true); }
            if (NoiseSuppressor.isAvailable()) { ns = NoiseSuppressor.create(rec.getAudioSessionId()); if (ns != null) ns.setEnabled(true); }
        } catch (Exception ignored) {
            // effects are optional
        }
        short[] buf = new short[FRAME];
        float[] f = new float[FRAME];
        boolean was = false;
        long speechStart = 0;
        boolean overPlayback = false;
        boolean barged = false;
        long lastLevel = 0;
        try {
            rec.startRecording();
            while (listening) {
                int n = rec.read(buf, 0, FRAME);
                if (n <= 0) continue;
                double sum = 0;
                for (int i = 0; i < n; i++) { f[i] = buf[i] / 32768f; sum += f[i] * f[i]; }
                long now = System.currentTimeMillis();
                if (now - lastLevel > 100) {
                    lastLevel = now;
                    emit("level", "level", Math.min(1.0, Math.sqrt(sum / n) * 6));
                }
                if (hold) {
                    float[] copy = new float[n];
                    System.arraycopy(f, 0, copy, 0, n);
                    synchronized (holdChunks) { holdChunks.add(copy); }
                    continue;
                }
                long h;
                synchronized (this) { h = vad; }
                if (h == 0) continue;
                boolean speaking = VoiceBridge.nativeVadAccept(h, f, n) != 0;
                if (speaking && !was) { speechStart = now; emit("speech", "on", true); }
                if (!speaking && was) emit("speech", "on", false);
                if (speaking && playing) {
                    overPlayback = true;
                    if (bargeIn && !barged && now - speechStart >= BARGE_MS) {
                        barged = true;
                        stopSpeaking();
                        emit("barge");
                    }
                }
                was = speaking;
                float[] seg;
                while ((seg = VoiceBridge.nativeVadPop(h)) != null) {
                    // A phrase heard only while the phone itself was talking is its own echo, unless the person barged in.
                    final boolean echo = overPlayback && !barged;
                    overPlayback = false;
                    barged = false;
                    if (echo || seg.length < RATE / 5) continue;
                    final float[] s = seg;
                    asrExec.execute(() -> {
                        long t0 = System.currentTimeMillis();
                        String text = decode(s);
                        if (!text.isEmpty()) emit("heard", "text", text, "ms", System.currentTimeMillis() - t0);
                    });
                }
            }
        } catch (Exception e) {
            emit("error", "code", "mic", "message", String.valueOf(e.getMessage()));
        } finally {
            try { rec.stop(); } catch (Exception ignored) { /* not started */ }
            rec.release();
            if (aec != null) aec.release();
            if (ns != null) ns.release();
        }
    }

    // ------------------------------------------------------------ files (tests, shared recordings)

    /** Text of a WAV file (PCM 16 bit, any rate, mono or stereo), cut into phrases by the voice activity detection when it is loaded. */
    String transcribeFile(String path) throws IOException {
        float[] pcm = readWav(path);
        if (vad == 0 || pcm.length <= RATE * 25) return decode(pcm);
        StringBuilder all = new StringBuilder();
        VoiceBridge.nativeVadReset(vad);
        for (int i = 0; i < pcm.length; i += FRAME) {
            int n = Math.min(FRAME, pcm.length - i);
            float[] f = new float[FRAME];
            System.arraycopy(pcm, i, f, 0, n);
            VoiceBridge.nativeVadAccept(vad, f, FRAME);
            float[] seg;
            while ((seg = VoiceBridge.nativeVadPop(vad)) != null) all.append(' ').append(decode(seg));
        }
        VoiceBridge.nativeVadFlush(vad);
        float[] seg;
        while ((seg = VoiceBridge.nativeVadPop(vad)) != null) all.append(' ').append(decode(seg));
        VoiceBridge.nativeVadReset(vad);
        return all.toString().replaceAll("\\s+", " ").trim();
    }

    /** 16 kHz mono float samples from a PCM WAV file. */
    static float[] readWav(String path) throws IOException {
        byte[] data;
        File file = new File(path);
        try (InputStream in = new FileInputStream(file)) {
            data = new byte[(int) file.length()];
            new DataInputStream(in).readFully(data);
        }
        ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        if (data.length < 44 || b.getInt(0) != 0x46464952 || b.getInt(8) != 0x45564157) throw new IOException("not a WAV file");
        int channels = 1, rate = RATE, bits = 16, at = 12, dataAt = -1, dataLen = 0;
        while (at + 8 <= data.length) {
            int id = b.getInt(at), len = b.getInt(at + 4);
            if (id == 0x20746d66) { // "fmt "
                channels = b.getShort(at + 10);
                rate = b.getInt(at + 12);
                bits = b.getShort(at + 22);
            } else if (id == 0x61746164) { // "data"
                dataAt = at + 8;
                dataLen = Math.min(len, data.length - dataAt);
                break;
            }
            at += 8 + len + (len & 1);
        }
        if (dataAt < 0 || bits != 16 || channels < 1) throw new IOException("only 16 bit PCM WAV files");
        int frames = dataLen / (2 * channels);
        float[] mono = new float[frames];
        for (int i = 0; i < frames; i++) {
            float s = 0;
            for (int c = 0; c < channels; c++) s += b.getShort(dataAt + (i * channels + c) * 2) / 32768f;
            mono[i] = s / channels;
        }
        return rate == RATE ? mono : resample(mono, rate, RATE);
    }

    static float[] resample(float[] in, int from, int to) {
        if (from == to || in.length == 0) return in;
        int n = (int) ((long) in.length * to / from);
        float[] out = new float[n];
        double step = (double) from / to;
        for (int i = 0; i < n; i++) {
            double x = i * step;
            int a = (int) x;
            int b2 = Math.min(in.length - 1, a + 1);
            double t = x - a;
            out[i] = (float) (in[a] * (1 - t) + in[b2] * t);
        }
        return out;
    }

    // ------------------------------------------------------------ speaking

    private float[] synth(String text, float speed) {
        long h;
        synchronized (this) { h = tts; }
        if (h == 0) return null;
        return VoiceBridge.nativeTtsGenerate(h, text, 0, speed);
    }

    /** Starts making the sound of a sentence that comes next, so it plays without a gap. */
    void prepare(String text, float speed) {
        if (tts == 0 || text == null || text.isEmpty()) return;
        synchronized (prepared) {
            if (prepared.containsKey(text) || prepared.size() > 6) return;
            prepared.put(text, synthExec.submit(() -> synth(text, speed)));
        }
    }

    /** Speaks one sentence and returns when it was played to the end (true) or stopped (false). */
    boolean speak(String text, float speed) throws Exception {
        if (tts == 0) throw new IllegalStateException("tts_not_loaded");
        final long gen = playGen;
        Future<float[]> f;
        synchronized (prepared) { f = prepared.remove(text); }
        if (f == null) f = synthExec.submit(() -> synth(text, speed));
        float[] pcm = f.get();
        if (pcm == null || gen != playGen) return false;
        return playExec.submit(() -> play(pcm, gen)).get();
    }

    private boolean play(float[] pcm, long gen) {
        if (gen != playGen) return false;
        stopPlay = false;
        int usage = routed ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_ASSISTANT;
        AudioTrack t;
        try {
            int min = AudioTrack.getMinBufferSize(ttsRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT);
            t = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(ttsRate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(Math.max(min, ttsRate))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
        } catch (Exception e) {
            emit("error", "code", "speaker", "message", String.valueOf(e.getMessage()));
            return false;
        }
        synchronized (this) { track = t; }
        playing = true;
        boolean done = true;
        try {
            t.play();
            int at = 0;
            while (at < pcm.length) {
                if (stopPlay || gen != playGen) { done = false; break; }
                int n = Math.min(2048, pcm.length - at);
                int w = t.write(pcm, at, n, AudioTrack.WRITE_BLOCKING);
                if (w <= 0) break;
                at += w;
            }
            if (done) {
                // Wait for the last samples to leave the speaker.
                long end = System.currentTimeMillis() + 3000 + (long) pcm.length * 1000 / ttsRate;
                while (!stopPlay && gen == playGen && t.getPlaybackHeadPosition() < pcm.length && System.currentTimeMillis() < end) Thread.sleep(15);
                if (stopPlay || gen != playGen) done = false;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            done = false;
        } catch (Exception e) {
            done = false;
        } finally {
            playing = false;
            synchronized (this) { track = null; }
            try { t.pause(); t.flush(); } catch (Exception ignored) { /* already stopped */ }
            t.release();
        }
        return done;
    }

    /** Stops the voice now and forgets the sentences made ahead. */
    void stopSpeaking() {
        stopPlay = true;
        playGen++;
        synchronized (prepared) {
            for (Future<float[]> f : prepared.values()) f.cancel(false);
            prepared.clear();
        }
        AudioTrack t;
        synchronized (this) { t = track; }
        if (t != null) {
            try { t.pause(); t.flush(); } catch (Exception ignored) { /* released */ }
        }
    }

    boolean isPlaying() {
        return playing;
    }

    /** Writes the voice of a text to a 16 bit WAV file; returns its sample count (0 when nothing was made). */
    int synthToFile(String text, float speed, String path) throws IOException {
        float[] pcm = synth(text, speed);
        if (pcm == null || pcm.length == 0) return 0;
        try (FileOutputStream out = new FileOutputStream(path)) {
            ByteBuffer h = ByteBuffer.allocate(44 + pcm.length * 2).order(ByteOrder.LITTLE_ENDIAN);
            h.putInt(0x46464952).putInt(36 + pcm.length * 2).putInt(0x45564157);
            h.putInt(0x20746d66).putInt(16).putShort((short) 1).putShort((short) 1).putInt(ttsRate).putInt(ttsRate * 2).putShort((short) 2).putShort((short) 16);
            h.putInt(0x61746164).putInt(pcm.length * 2);
            for (float s : pcm) h.putShort((short) Math.max(-32768, Math.min(32767, Math.round(s * 32767))));
            out.write(h.array());
        }
        return pcm.length;
    }

    int ttsRate() {
        return ttsRate;
    }

    // ------------------------------------------------------------ route, focus, headset button

    /** A spoken conversation starts: Bluetooth or wired headset when there is one, else the loudspeaker. */
    void startRoute() {
        if (routed) return;
        routed = true;
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setOnAudioFocusChangeListener((change) -> {
                        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                            stopSpeaking();
                            emit("focus", "lost", true);
                        }
                    })
                    .build();
                am.requestAudioFocus(focus);
            }
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
        } catch (Exception ignored) {
            // the route stays the default one
        }
        pickDevice();
        if (deviceCb == null) {
            deviceCb = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] added) { if (routed) pickDevice(); }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) { if (routed) pickDevice(); }
            };
            am.registerAudioDeviceCallback(deviceCb, main);
        }
        startSession();
    }

    private static boolean isBt(int type) {
        return type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || (Build.VERSION.SDK_INT >= 31 && (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER));
    }

    private static boolean isWired(int type) {
        return type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_USB_HEADSET || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES;
    }

    private void pickDevice() {
        String route = "speaker";
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo bt = null, wired = null, speaker = null;
                for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                    if (isBt(d.getType()) && bt == null) bt = d;
                    else if (isWired(d.getType()) && wired == null) wired = d;
                    else if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) speaker = d;
                }
                AudioDeviceInfo pick = bt != null ? bt : wired != null ? wired : speaker;
                if (pick != null) am.setCommunicationDevice(pick);
                route = bt != null ? "bluetooth" : wired != null ? "wired" : speaker != null ? "speaker" : "earpiece";
            } else {
                boolean bt = false, wired = false;
                for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                    if (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) bt = true;
                    if (isWired(d.getType())) wired = true;
                }
                if (bt) {
                    am.startBluetoothSco();
                    am.setBluetoothScoOn(true);
                    am.setSpeakerphoneOn(false);
                    route = "bluetooth";
                } else {
                    am.stopBluetoothSco();
                    am.setBluetoothScoOn(false);
                    am.setSpeakerphoneOn(!wired);
                    route = wired ? "wired" : "speaker";
                }
            }
        } catch (Exception ignored) {
            // keep whatever Android picked
        }
        emit("route", "device", route);
    }

    private void startSession() {
        main.post(() -> {
            try {
                if (session == null) {
                    session = new MediaSession(ctx, "HiveDeskVoice");
                    session.setCallback(new MediaSession.Callback() {
                        @Override
                        public boolean onMediaButtonEvent(Intent intent) {
                            KeyEvent ev = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                            if (ev != null && ev.getAction() == KeyEvent.ACTION_UP) emit("button");
                            return true;
                        }
                    });
                }
                session.setActive(true);
            } catch (Exception ignored) {
                // no headset button then
            }
        });
    }

    /** The conversation ended: the normal audio route and focus again. */
    void endRoute() {
        if (!routed) return;
        routed = false;
        try {
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            else { am.stopBluetoothSco(); am.setBluetoothScoOn(false); am.setSpeakerphoneOn(false); }
            am.setMode(AudioManager.MODE_NORMAL);
            if (focus != null && Build.VERSION.SDK_INT >= 26) am.abandonAudioFocusRequest(focus);
        } catch (Exception ignored) {
            // nothing to undo
        }
        focus = null;
        if (deviceCb != null) { am.unregisterAudioDeviceCallback(deviceCb); deviceCb = null; }
        main.post(() -> {
            if (session != null) { session.setActive(false); session.release(); session = null; }
        });
    }
}
