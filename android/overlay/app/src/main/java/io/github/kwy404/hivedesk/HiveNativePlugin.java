package io.github.kwy404.hivedesk;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.PowerManager;
import androidx.core.content.ContextCompat;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the web app needs from Android that no stock plugin gives: the phone's memory (to pick a model
 * that fits), a resumable, SHA-256 checked model download, the on-device model (llama.cpp through
 * LlamaBridge) with streamed tokens, and opening a link in the browser (the APK update).
 * Also the battery and the thermal status (power), so the web app writes with fewer threads on a hot phone.
 * Events: "download" { file, received, total }, "token" { id, text }.
 */
@CapacitorPlugin(name = "HiveNative")
public class HiveNativePlugin extends Plugin {
    private static final Pattern MODEL_FILE = Pattern.compile("^[A-Za-z0-9._-]{1,120}\\.gguf$");
    private final ExecutorService llm = Executors.newSingleThreadExecutor();
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private volatile boolean stopFlag = false;
    private volatile boolean cancelDownload = false;
    private volatile String loaded = null;
    private volatile int loadedThreads = 0;
    private volatile int loadedCtx = 0;
    private boolean inited = false;

    private File modelsDir() {
        File d = new File(getContext().getFilesDir(), "models");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    @PluginMethod
    public void info(PluginCall call) {
        Context ctx = getContext();
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        JSObject r = new JSObject();
        r.put("totalRam", mi.totalMem);
        r.put("availRam", mi.availMem);
        r.put("lowRam", mi.lowMemory);
        r.put("freeDisk", modelsDir().getUsableSpace());
        r.put("cores", Runtime.getRuntime().availableProcessors());
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        r.put("model", Build.MODEL);
        r.put("loaded", loaded);
        try {
            PackageInfo p = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            r.put("versionName", p.versionName);
            r.put("versionCode", Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode);
        } catch (Exception ignored) {
            r.put("versionName", "");
        }
        call.resolve(r);
    }

    @PluginMethod
    public void models(PluginCall call) {
        JSArray list = new JSArray();
        File[] files = modelsDir().listFiles();
        if (files != null) {
            for (File f : files) {
                String n = f.getName();
                boolean part = n.endsWith(".part") && MODEL_FILE.matcher(n.substring(0, n.length() - 5)).matches();
                if (!part && !MODEL_FILE.matcher(n).matches()) continue;
                JSObject o = new JSObject();
                o.put("file", n);
                o.put("size", f.length());
                if (part) o.put("partial", true);
                list.put(o);
            }
        }
        JSObject r = new JSObject();
        r.put("models", list);
        call.resolve(r);
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String file = call.getString("file", "");
        if (!MODEL_FILE.matcher(file).matches()) { call.reject("bad file name", "bad_request"); return; }
        llm.execute(() -> {
            if (file.equals(loaded)) { LlamaBridge.nativeUnload(); loaded = null; loadedThreads = 0; loadedCtx = 0; }
            new File(modelsDir(), file).delete();
            new File(modelsDir(), file + ".part").delete();
            call.resolve();
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelDownload = true;
        call.resolve();
    }

    /** { url (https), file, size, sha256 } -> { path }. Resumes a .part file, checks size and SHA-256. */
    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url", "");
        final String file = call.getString("file", "");
        final long size = call.getLong("size", 0L);
        final String sha = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        if (!url.startsWith("https://") || !MODEL_FILE.matcher(file).matches() || size <= 0 || !sha.matches("^[0-9a-f]{64}$")) {
            call.reject("bad download request", "bad_request");
            return;
        }
        cancelDownload = false;
        net.execute(() -> {
            File done = new File(modelsDir(), file);
            File part = new File(modelsDir(), file + ".part");
            try {
                if (done.exists() && done.length() == size) {
                    JSObject r = new JSObject();
                    r.put("path", done.getAbsolutePath());
                    call.resolve(r);
                    return;
                }
                if (modelsDir().getUsableSpace() + (part.exists() ? part.length() : 0) < size + 64L * 1024 * 1024) {
                    call.reject("not enough free space on the phone", "no_space");
                    return;
                }
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long have = part.exists() ? part.length() : 0;
                if (have > size) { part.delete(); have = 0; }
                byte[] buf = new byte[1 << 16];
                if (have > 0) {
                    try (InputStream in = new FileInputStream(part)) {
                        int n;
                        while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
                    }
                }
                HttpURLConnection c = open(url, have);
                int code = c.getResponseCode();
                if (have > 0 && code == 200) {
                    // The server ignored the range: start over.
                    have = 0;
                    md.reset();
                } else if (code != 200 && code != 206) {
                    call.reject("the download failed (HTTP " + code + ")", "http");
                    return;
                }
                long last = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part, have > 0)) {
                    int n;
                    long got = have;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelDownload) { call.reject("cancelled", "cancelled"); return; }
                        out.write(buf, 0, n);
                        md.update(buf, 0, n);
                        got += n;
                        long now = System.currentTimeMillis();
                        if (now - last > 300) {
                            last = now;
                            JSObject p = new JSObject();
                            p.put("file", file);
                            p.put("received", got);
                            p.put("total", size);
                            notifyListeners("download", p);
                        }
                        if (got > size) break;
                    }
                } finally {
                    c.disconnect();
                }
                if (part.length() != size) { call.reject("the download is incomplete, try again", "incomplete"); return; }
                String hex = toHex(md.digest());
                if (!hex.equals(sha)) {
                    part.delete();
                    call.reject("the downloaded file does not match its SHA-256 checksum", "bad_checksum");
                    return;
                }
                if (!part.renameTo(done)) { call.reject("could not save the model", "io"); return; }
                JSObject r = new JSObject();
                r.put("path", done.getAbsolutePath());
                call.resolve(r);
            } catch (Exception e) {
                call.reject("the download failed: " + e.getMessage(), "network");
            }
        });
    }

    private static HttpURLConnection open(String url, long from) throws Exception {
        String u = url;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(60000);
            c.setRequestProperty("User-Agent", "hivedesk-android");
            if (from > 0) c.setRequestProperty("Range", "bytes=" + from + "-");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new Exception("redirect without location");
                URL next = new URL(new URL(u), loc);
                if (!"https".equals(next.getProtocol())) throw new Exception("redirect away from https");
                u = next.toString();
                continue;
            }
            return c;
        }
        throw new Exception("too many redirects");
    }

    private static String toHex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }

    /**
     * { file, nCtx?, threads? } loads a downloaded model. The same file with the same threads and context
     * again is a no op; other threads (the auto-tuner, a hot phone) or another context reload it.
     */
    @PluginMethod
    public void load(PluginCall call) {
        final String file = call.getString("file", "");
        final int nCtx = call.getInt("nCtx", 4096);
        int cores = Runtime.getRuntime().availableProcessors();
        final int threads = Math.max(1, Math.min(cores, call.getInt("threads", Math.max(2, Math.min(4, cores - 2)))));
        if (!MODEL_FILE.matcher(file).matches()) { call.reject("bad file name", "bad_request"); return; }
        llm.execute(() -> {
            try {
                if (!inited) {
                    LlamaBridge.nativeInit(getContext().getApplicationInfo().nativeLibraryDir);
                    inited = true;
                }
                if (file.equals(loaded) && threads == loadedThreads && nCtx == loadedCtx) { resolveLoaded(call); return; }
                File f = new File(modelsDir(), file);
                if (!f.exists()) { call.reject("the model is not downloaded yet", "missing"); return; }
                if (loaded != null) LlamaBridge.nativeUnload();
                loaded = null;
                String err = LlamaBridge.nativeLoad(f.getAbsolutePath(), nCtx, threads);
                if (err != null && !err.isEmpty()) { call.reject(err, "load_failed"); return; }
                loaded = file;
                loadedThreads = threads;
                loadedCtx = nCtx;
                resolveLoaded(call);
            } catch (Throwable t) {
                call.reject("the model could not start: " + t.getMessage(), "load_failed");
            }
        });
    }

    private void resolveLoaded(PluginCall call) {
        JSObject r = new JSObject();
        r.put("file", loaded);
        r.put("threads", loadedThreads);
        r.put("nCtx", loadedCtx);
        call.resolve(r);
    }

    /**
     * The battery and how hot the phone is: { level (0..1), charging, tempC (battery), thermal (PowerManager
     * THERMAL_STATUS_*, Android 10 and later, else -1), saver (battery saver on) }.
     */
    @PluginMethod
    public void power(PluginCall call) {
        Context ctx = getContext();
        JSObject r = new JSObject();
        try {
            Intent b = ContextCompat.registerReceiver(ctx, null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED), ContextCompat.RECEIVER_EXPORTED);
            if (b != null) {
                int level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                int status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                int temp = b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Integer.MIN_VALUE);
                if (level >= 0 && scale > 0) r.put("level", (double) level / scale);
                r.put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
                if (temp != Integer.MIN_VALUE) r.put("tempC", temp / 10.0);
            }
        } catch (Exception ignored) {
            // no battery information on this device
        }
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            r.put("saver", pm != null && pm.isPowerSaveMode());
            int thermal = -1;
            if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) thermal = pm.getCurrentThermalStatus();
            r.put("thermal", thermal);
        } catch (Exception ignored) {
            r.put("thermal", -1);
        }
        call.resolve(r);
    }

    @PluginMethod
    public void unload(PluginCall call) {
        stopFlag = true;
        llm.execute(() -> {
            LlamaBridge.nativeUnload();
            loaded = null;
            loadedThreads = 0;
            loadedCtx = 0;
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopFlag = true;
        call.resolve();
    }

    /** { id, messages: [{ role, content }], maxTokens?, temperature?, topP? } -> { text, finish } with "token" events. */
    @PluginMethod
    public void complete(PluginCall call) {
        final String id = call.getString("id", "");
        final JSONArray msgs = call.getData().optJSONArray("messages");
        final int maxTokens = call.getInt("maxTokens", 1024);
        final float temperature = call.getFloat("temperature", 0.7f);
        final float topP = call.getFloat("topP", 0.95f);
        if (msgs == null || msgs.length() == 0) { call.reject("no messages", "bad_request"); return; }
        stopFlag = false;
        llm.execute(() -> {
            if (loaded == null) { call.reject("no model is loaded", "not_loaded"); return; }
            String[] roles = new String[msgs.length()];
            String[] contents = new String[msgs.length()];
            for (int i = 0; i < msgs.length(); i++) {
                JSONObject m = msgs.optJSONObject(i);
                roles[i] = m == null ? "user" : m.optString("role", "user");
                contents[i] = m == null ? "" : m.optString("content", "");
            }
            final StringBuilder all = new StringBuilder();
            String finish = LlamaBridge.nativeComplete(roles, contents, maxTokens, temperature, topP, (bytes) -> {
                String piece = new String(bytes, StandardCharsets.UTF_8);
                all.append(piece);
                JSObject ev = new JSObject();
                ev.put("id", id);
                ev.put("text", piece);
                notifyListeners("token", ev);
                return !stopFlag;
            });
            if (finish != null && finish.startsWith("error: ")) {
                String msg = finish.substring(7);
                call.reject(msg, "context_full".equals(msg) ? "context_full" : "model_error");
                return;
            }
            JSObject r = new JSObject();
            r.put("text", all.toString());
            r.put("finish", finish);
            call.resolve(r);
        });
    }

    /**
     * How far the system bars, the display cutout and the keyboard cover the web view, in CSS pixels.
     * Some Android System WebView versions report 0 for env(safe-area-inset-*) under edge to edge, so the
     * page reads the real overlap here (only the part that covers the web view, never counted twice).
     */
    @PluginMethod
    public void insets(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject r = new JSObject();
            try {
                View web = getBridge().getWebView();
                View root = getActivity().getWindow().getDecorView();
                WindowInsetsCompat wi = ViewCompat.getRootWindowInsets(root);
                float d = getContext().getResources().getDisplayMetrics().density;
                int[] at = new int[2];
                web.getLocationOnScreen(at);
                int sw = root.getWidth(), sh = root.getHeight();
                Insets bars = wi == null ? Insets.NONE : wi.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                Insets ime = wi == null ? Insets.NONE : wi.getInsets(WindowInsetsCompat.Type.ime());
                int top = Math.max(0, bars.top - at[1]);
                int left = Math.max(0, bars.left - at[0]);
                int right = Math.max(0, (at[0] + web.getWidth()) - (sw - bars.right));
                int bottom = Math.max(0, (at[1] + web.getHeight()) - (sh - bars.bottom));
                r.put("top", Math.round(top / d));
                r.put("left", Math.round(left / d));
                r.put("right", Math.round(right / d));
                r.put("bottom", Math.round(bottom / d));
                r.put("ime", Math.round(Math.max(0, (at[1] + web.getHeight()) - (sh - ime.bottom)) / d));
                r.put("fontScale", getContext().getResources().getConfiguration().fontScale);
            } catch (Exception e) {
                r.put("top", 0); r.put("left", 0); r.put("right", 0); r.put("bottom", 0); r.put("ime", 0);
            }
            call.resolve(r);
        });
    }

    /** Opens a https link outside the app (the browser downloads the new APK). */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) { call.reject("only https links", "bad_request"); return; }
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
