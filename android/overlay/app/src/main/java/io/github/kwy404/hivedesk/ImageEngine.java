package io.github.kwy404.hivedesk;

import android.content.Context;
import android.os.Build;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Pictures made on the phone: stable-diffusion.cpp's command line program, built for Android by CI and
 * shipped as libhivesd.so in the app's library folder (the only place Android lets an app run a program
 * from). The web app builds the arguments with the desktop's src/image/args.js; this class checks them
 * (known options only, every file inside the app's own folders), runs the program, streams its console
 * lines as "image" { line } events (the web app reads the progress with src/image/progress.js), and can
 * cancel it.
 */
final class ImageEngine {
    interface Sink {
        void emit(JSObject data);
    }

    static final String PROGRAM = "libhivesd.so";
    /** Options that take a file the program reads or writes. */
    private static final Set<String> FILE_OPTS = new HashSet<>(Arrays.asList(
        "-m", "--model", "--vae", "--taesd", "--tae", "--lora-model-dir", "-i", "--init-img", "--mask", "-o", "--output", "--upscale-model"));
    /** Options with a plain value. */
    private static final Set<String> VALUE_OPTS = new HashSet<>(Arrays.asList(
        "-p", "--prompt", "-n", "--negative-prompt", "--cfg-scale", "--steps", "--sampling-method", "--scheduler", "-W", "--width",
        "-H", "--height", "-s", "--seed", "--strength", "-t", "--threads", "-M", "--mode", "--rng", "--clip-skip"));
    /** Options without a value. */
    private static final Set<String> FLAG_OPTS = new HashSet<>(Arrays.asList("--vae-tiling", "--offload-to-cpu", "-v", "--verbose", "--diffusion-fa"));

    private final Context ctx;
    private final Sink sink;
    private volatile Process proc = null;
    private volatile boolean cancelled = false;

    ImageEngine(Context ctx, Sink sink) {
        this.ctx = ctx.getApplicationContext();
        this.sink = sink;
    }

    File program() {
        return new File(ctx.getApplicationInfo().nativeLibraryDir, PROGRAM);
    }

    boolean available() {
        // the program is built for Android 9 (API 28) and later; older phones send pictures to the computer
        if (Build.VERSION.SDK_INT < 28) return false;
        File p = program();
        return p.exists() && p.canExecute();
    }

    boolean busy() {
        return proc != null;
    }

    private boolean inside(String path) {
        try {
            String c = new File(path).getCanonicalPath();
            String files = ctx.getFilesDir().getCanonicalPath();
            String cache = ctx.getCacheDir().getCanonicalPath();
            return c.startsWith(files + File.separator) || c.startsWith(cache + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    /** null when the arguments are safe to run, else the reason. */
    String check(List<String> args) {
        for (int i = 0; i < args.size(); i++) {
            String a = args.get(i);
            if (FLAG_OPTS.contains(a)) continue;
            boolean file = FILE_OPTS.contains(a);
            if (!file && !VALUE_OPTS.contains(a)) return "unknown option " + a;
            if (i + 1 >= args.size()) return "option " + a + " needs a value";
            String v = args.get(++i);
            if (file && !inside(v)) return "files must be inside the app";
            if (("-M".equals(a) || "--mode".equals(a)) && !("img_gen".equals(v) || "upscale".equals(v))) return "mode " + v + " is not allowed";
        }
        return null;
    }

    /**
     * Runs the program to the end. Returns null when it made the output file, else a short error with the
     * last console line. Blocking: call it from a worker thread.
     */
    String run(List<String> args, String output) {
        if (!available()) return "no_image_runtime";
        String bad = check(args);
        if (bad != null) return "bad_request: " + bad;
        cancelled = false;
        List<String> cmd = new ArrayList<>();
        cmd.add(program().getAbsolutePath());
        cmd.addAll(args);
        ProcessBuilder pb = new ProcessBuilder(cmd).redirectErrorStream(true).directory(ctx.getCacheDir());
        pb.environment().put("LD_LIBRARY_PATH", ctx.getApplicationInfo().nativeLibraryDir);
        String last = "";
        try {
            File outFile = new File(output);
            outFile.delete();
            File parent = outFile.getParentFile();
            if (parent != null) parent.mkdirs();
            proc = pb.start();
            try (InputStream in = proc.getInputStream()) {
                StringBuilder line = new StringBuilder();
                byte[] buf = new byte[4096];
                long lastSent = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    for (int i = 0; i < n; i++) {
                        char c = (char) (buf[i] & 0xff);
                        if (c == '\r' || c == '\n') {
                            if (line.length() > 0) {
                                last = line.toString();
                                long now = System.currentTimeMillis();
                                // progress bars rewrite themselves many times a second: at most ten a second
                                if (now - lastSent > 100 || !last.contains("|")) {
                                    lastSent = now;
                                    JSObject ev = new JSObject();
                                    ev.put("line", last.length() > 400 ? last.substring(0, 400) : last);
                                    sink.emit(ev);
                                }
                                line.setLength(0);
                            }
                        } else if (line.length() < 2000) {
                            line.append(c);
                        }
                    }
                }
            }
            int code = proc.waitFor();
            if (cancelled) return "cancelled";
            if (code != 0) return "exit " + code + ": " + last;
            File out = new File(output);
            if (!out.exists() || out.length() < 64) return "no picture was written: " + last;
            return null;
        } catch (Exception e) {
            return cancelled ? "cancelled" : "failed: " + e.getMessage();
        } finally {
            proc = null;
        }
    }

    void cancel() {
        cancelled = true;
        Process p = proc;
        if (p != null) p.destroy();
    }
}
