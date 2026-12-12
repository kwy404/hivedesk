package io.github.kwy404.hivedesk;

import android.Manifest;
import android.app.ActivityManager;
import android.content.pm.PackageManager;
import android.util.Base64;
import androidx.core.app.ActivityCompat;
import java.io.BufferedInputStream;
import java.util.ArrayList;
import java.util.List;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;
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
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.util.Iterator;
import javax.net.ssl.SSLException;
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
 * v1.5.0: the on-device voice (VoiceEngine: Whisper, Silero, Piper through sherpa-onnx, a foreground service
 * for the lock screen), pictures made on the phone (ImageEngine: stable-diffusion.cpp), voice and picture
 * files downloaded with the same resume and SHA-256 check (fetchAsset, .tar.bz2 unpacked), and the speed
 * options of the model (GPU layers when the APK has a GPU backend, a quantized KV cache, a draft model for
 * speculative decoding) with the timings of every answer.
 * Events: "download" { file, received, total }, "token" { id, text }, "voice" { type, ... }, "image" { line }.
 */
@CapacitorPlugin(name = "HiveNative")
public class HiveNativePlugin extends Plugin {
    private static final Pattern MODEL_FILE = Pattern.compile("^[A-Za-z0-9._-]{1,120}\\.gguf$");
    private static final Pattern ASSET_FILE = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$");
    private static final Pattern ASSET_DIR = Pattern.compile("^(voice|image)$");
    private final ExecutorService voiceExec = Executors.newCachedThreadPool();
    private final ExecutorService imageExec = Executors.newSingleThreadExecutor();
    private VoiceEngine voice = null;
    private ImageEngine image = null;
    // Speed options for the next load (setLoadOptions): GPU layers, KV cache type, draft model.
    private volatile int optGpuLayers = 0;
    private volatile int optKv = LlamaBridge.KV_F16;
    private volatile String optDraft = "";
    private volatile int optDraftMax = 0;
    private volatile int loadedGpu = 0;
    private volatile int loadedKv = LlamaBridge.KV_F16;
    private volatile String loadedDraft = "";
    private final ExecutorService llm = Executors.newSingleThreadExecutor();
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    // Small requests to outside sites (request): their own threads, so a long download never holds them up.
    private final ExecutorService web = Executors.newCachedThreadPool();
    private volatile boolean stopFlag = false;
    private volatile boolean cancelDownload = false;
    // The connection of the running download, closed by cancelDownload so a stalled read stops at once.
    private volatile HttpURLConnection activeDownload = null;
    private volatile String loaded = null;
    private volatile int loadedThreads = 0;
    private volatile int loadedCtx = 0;
    private boolean inited = false;
    // The plugin the phone notifications go to (HiveAlertListener runs as its own service); set when the web
    // app turns forwarding on (a load() override would sit next to the load(PluginCall) method of the model).
    private static volatile HiveNativePlugin current = null;

    /** A phone notification posted or removed (HiveAlertListener), to the web app as the "phoneAlert" event. */
    static void alert(JSObject o) {
        HiveNativePlugin p = current;
        if (p != null) p.notifyListeners("phoneAlert", o);
    }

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
            if (file.equals(loaded)) { LlamaBridge.nativeUnload(); loaded = null; loadedThreads = 0; loadedCtx = 0; loadedDraft = ""; }
            if (file.equals(loadedDraft)) { LlamaBridge.nativeUnloadDraft(); loadedDraft = ""; }
            new File(modelsDir(), file).delete();
            new File(modelsDir(), file + ".part").delete();
            call.resolve();
        });
    }

    /**
     * A whole number from the web app. PluginCall.getLong only accepts a value the JSON parser made a Long, and it
     * makes an Integer of anything below 2^31 (every model and voice file size), so getLong gave 0 and every
     * download was refused as "bad download request" before it started (the 1.5.0 phone bug).
     */
    /** Which part of a download request is wrong, in words. */
    static String badDownload(String url, String file, boolean nameOk, long size, String sha) {
        StringBuilder b = new StringBuilder("bad download request:");
        if (!url.startsWith("https://")) b.append(" the link is not https;");
        if (!nameOk) b.append(" bad file name ").append(file).append(';');
        if (size <= 0) b.append(" no size;");
        if (!sha.matches("^[0-9a-f]{64}$")) b.append(" no SHA-256;");
        return b.toString();
    }

    static long longArg(PluginCall call, String name) {
        Object v = call.getData().opt(name);
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return d == Math.floor(d) && !Double.isInfinite(d) ? ((Number) v).longValue() : 0L;
        }
        if (v instanceof String) {
            try { return Long.parseLong((String) v); } catch (NumberFormatException e) { return 0L; }
        }
        return 0L;
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelDownload = true;
        HttpURLConnection c = activeDownload;
        if (c != null) {
            try { c.disconnect(); } catch (Exception ignored) { /* already closed */ }
        }
        call.resolve();
    }

    /** { url (https), file, size, sha256 } -> { path }. Resumes a .part file, checks size and SHA-256. */
    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url", "");
        final String file = call.getString("file", "");
        final long size = longArg(call, "size");
        final String sha = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        if (!url.startsWith("https://") || !MODEL_FILE.matcher(file).matches() || size <= 0 || !sha.matches("^[0-9a-f]{64}$")) {
            call.reject(badDownload(url, file, MODEL_FILE.matcher(file).matches(), size, sha), "bad_request");
            return;
        }
        net.execute(() -> {
            cancelDownload = false;
            fetchInto(call, url, modelsDir(), file, size, sha, null, null);
        });
    }

    private File assetDir(String dir) {
        File d = new File(getContext().getFilesDir(), dir);
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /**
     * A voice or picture file: { url (https), dir: 'voice'|'image', file, size, sha256, extract?: 'tar.bz2' }
     * -> { path }. Same resume, space and SHA-256 checks as the models; an archive is unpacked into
     * dir/<name without .tar.bz2>/ and then removed (a ".ok" file marks a finished unpack).
     */
    @PluginMethod
    public void fetchAsset(PluginCall call) {
        final String url = call.getString("url", "");
        final String dir = call.getString("dir", "");
        final String file = call.getString("file", "");
        final long size = longArg(call, "size");
        final String sha = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        final String extract = call.getString("extract", "");
        final String skipRe = call.getString("skip", "");
        final Pattern skip;
        try {
            skip = skipRe.isEmpty() || skipRe.length() > 300 ? null : Pattern.compile(skipRe);
        } catch (Exception e) {
            call.reject("bad skip pattern", "bad_request");
            return;
        }
        if (!url.startsWith("https://") || !ASSET_DIR.matcher(dir).matches() || !ASSET_FILE.matcher(file).matches() || size <= 0
            || !sha.matches("^[0-9a-f]{64}$") || !(extract.isEmpty() || ("tar.bz2".equals(extract) && file.endsWith(".tar.bz2")))) {
            call.reject(badDownload(url, file, ASSET_DIR.matcher(dir).matches() && ASSET_FILE.matcher(file).matches(), size, sha) + (extract.isEmpty() || "tar.bz2".equals(extract) ? "" : " (unknown archive " + extract + ")"), "bad_request");
            return;
        }
        net.execute(() -> {
            cancelDownload = false;
            File base = assetDir(dir);
            if (!extract.isEmpty()) {
                File out = new File(base, file.substring(0, file.length() - ".tar.bz2".length()));
                if (new File(out, ".ok").exists()) {
                    JSObject r = new JSObject();
                    r.put("path", out.getAbsolutePath());
                    call.resolve(r);
                    return;
                }
            }
            fetchInto(call, url, base, file, size, sha, extract.isEmpty() ? null : extract, skip);
        });
    }

    /** What voice and picture files are on the phone: { voice: [{ name, size, dir }], image: [...] }. */
    @PluginMethod
    public void assets(PluginCall call) {
        JSObject r = new JSObject();
        for (String d : new String[] { "voice", "image" }) {
            JSArray list = new JSArray();
            File[] files = assetDir(d).listFiles();
            if (files != null) {
                for (File f : files) {
                    JSObject o = new JSObject();
                    o.put("name", f.getName());
                    o.put("dir", f.isDirectory());
                    o.put("ok", !f.isDirectory() || new File(f, ".ok").exists());
                    o.put("size", f.isDirectory() ? treeSize(f) : f.length());
                    o.put("path", f.getAbsolutePath());
                    list.put(o);
                }
            }
            r.put(d, list);
        }
        call.resolve(r);
    }

    private static long treeSize(File f) {
        if (!f.isDirectory()) return f.length();
        long n = 0;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) n += treeSize(k);
        return n;
    }

    private static void deleteTree(File f) {
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        f.delete();
    }

    /** { dir: 'voice'|'image', name } removes a downloaded file or unpacked folder (and its partial download). */
    @PluginMethod
    public void deleteAsset(PluginCall call) {
        final String dir = call.getString("dir", "");
        final String name = call.getString("name", "");
        if (!ASSET_DIR.matcher(dir).matches() || !ASSET_FILE.matcher(name).matches()) { call.reject("bad file name", "bad_request"); return; }
        net.execute(() -> {
            deleteTree(new File(assetDir(dir), name));
            new File(assetDir(dir), name + ".part").delete();
            call.resolve();
        });
    }

    /** The app's folders, so the web app can name files for the voice and the picture engines. */
    @PluginMethod
    public void paths(PluginCall call) {
        JSObject r = new JSObject();
        r.put("files", getContext().getFilesDir().getAbsolutePath());
        r.put("cache", getContext().getCacheDir().getAbsolutePath());
        r.put("models", modelsDir().getAbsolutePath());
        r.put("voice", assetDir("voice").getAbsolutePath());
        r.put("image", assetDir("image").getAbsolutePath());
        r.put("lib", getContext().getApplicationInfo().nativeLibraryDir);
        call.resolve(r);
    }

    /** Unpacks a .tar.bz2 into `out` (plain files and folders only, nothing outside it, entries matching skip left out). */
    private static void untarBz2(File archive, File out, Pattern skip) throws Exception {
        String root = out.getCanonicalPath() + File.separator;
        deleteTree(out);
        out.mkdirs();
        byte[] buf = new byte[1 << 16];
        try (InputStream raw = new BufferedInputStream(new FileInputStream(archive), 1 << 16);
             TarArchiveInputStream tar = new TarArchiveInputStream(new BZip2CompressorInputStream(raw))) {
            TarArchiveEntry e;
            while ((e = tar.getNextEntry()) != null) {
                String name = e.getName();
                // the archives hold one top folder: drop it
                int slash = name.indexOf('/');
                String rel = slash >= 0 ? name.substring(slash + 1) : name;
                if (rel.isEmpty() || (skip != null && skip.matcher(rel).find())) continue;
                File f = new File(out, rel);
                if (!f.getCanonicalPath().startsWith(root)) throw new Exception("bad path in the archive");
                if (e.isDirectory()) { f.mkdirs(); continue; }
                if (!e.isFile()) continue;
                f.getParentFile().mkdirs();
                try (OutputStream o = new FileOutputStream(f)) {
                    int n;
                    while ((n = tar.read(buf)) > 0) o.write(buf, 0, n);
                }
            }
        }
        new FileOutputStream(new File(out, ".ok")).close();
    }

    /** The shared download: resume from .part, space check, progress events, size and SHA-256, then rename or unpack. */
    private void fetchInto(PluginCall call, String url, File dir, String file, long size, String sha, String extract, Pattern skip) {
        File done = new File(dir, file);
        File part = new File(dir, file + ".part");
        try {
            if (extract == null && done.exists() && done.length() == size) {
                JSObject r = new JSObject();
                r.put("path", done.getAbsolutePath());
                call.resolve(r);
                return;
            }
            long unpacked = extract != null ? size * 2 : 0;
            if (dir.getUsableSpace() + (part.exists() ? part.length() : 0) < size + unpacked + 64L * 1024 * 1024) {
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
            if (have < size) {
                HttpURLConnection c = open(url, have, 0);
                int code = c.getResponseCode();
                if (have > 0 && code == 416) {
                    // The server has nothing past what is saved (a changed file or a full part): start over once.
                    c.disconnect();
                    part.delete();
                    have = 0;
                    md.reset();
                    c = open(url, 0, 0);
                    code = c.getResponseCode();
                }
                if (have > 0 && code == 200) {
                    // The server ignored the range: start over.
                    have = 0;
                    md.reset();
                } else if (code != 200 && code != 206) {
                    String why = httpError(c, code);
                    c.disconnect();
                    JSObject d = new JSObject();
                    d.put("status", code);
                    call.reject(why, "http", d);
                    return;
                }
                long last = 0;
                activeDownload = c;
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
                    JSObject p = new JSObject();
                    p.put("file", file);
                    p.put("received", got);
                    p.put("total", size);
                    notifyListeners("download", p);
                } catch (Exception e) {
                    if (cancelDownload) { call.reject("cancelled", "cancelled"); return; }
                    throw e;
                } finally {
                    activeDownload = null;
                    c.disconnect();
                }
            }
            if (part.length() != size) {
                call.reject("the download stopped at " + part.length() + " of " + size + " bytes (the connection closed early), try again", "incomplete");
                return;
            }
            String hex = toHex(md.digest());
            if (!hex.equals(sha)) {
                part.delete();
                call.reject("the downloaded file does not match its SHA-256 checksum (got " + hex.substring(0, 12) + ", expected " + sha.substring(0, 12) + ")", "bad_checksum");
                return;
            }
            if (extract != null) {
                File out = new File(dir, file.substring(0, file.length() - ".tar.bz2".length()));
                try {
                    untarBz2(part, out, skip);
                } catch (Exception e) {
                    deleteTree(out);
                    call.reject("the download could not be unpacked: " + e.getMessage(), "io");
                    return;
                }
                part.delete();
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                call.resolve(r);
                return;
            }
            if (!part.renameTo(done)) { call.reject("could not save the file " + done.getAbsolutePath(), "io"); return; }
            JSObject r = new JSObject();
            r.put("path", done.getAbsolutePath());
            call.resolve(r);
        } catch (Exception e) {
            if (cancelDownload) { call.reject("cancelled", "cancelled"); return; }
            call.reject("the download failed: " + netMessage(e), "network");
        }
    }

    /** A network failure in plain words with the exact cause (the host, the exception and its text). */
    static String netMessage(Throwable e) {
        Throwable t = e;
        String host = "";
        if (e instanceof NetException) {
            host = ((NetException) e).host;
            if (e.getCause() == null) return (host.isEmpty() ? "" : host + ": ") + e.getMessage();
            t = e.getCause();
        }
        String at = host.isEmpty() ? "the server" : host;
        String text = t.getMessage() == null ? "" : t.getMessage();
        String why = t.getClass().getSimpleName() + (text.isEmpty() ? "" : ": " + text);
        if (t instanceof UnknownHostException) return "cannot find " + at + " (no internet, or the name could not be looked up; " + why + ")";
        if (t instanceof SocketTimeoutException) return "no answer from " + at + " in time (" + why + ")";
        if (t instanceof SSLException) return "the secure connection to " + at + " failed (" + why + ")";
        if (t instanceof ConnectException) return "could not connect to " + at + " (" + why + ")";
        return at + ": " + why;
    }

    /** An I/O error with the host it happened at. */
    static final class NetException extends IOException {
        final String host;
        NetException(String host, Throwable cause) {
            super(cause.getMessage(), cause);
            this.host = host;
        }
        NetException(String host, String message) {
            super(message);
            this.host = host;
        }
    }

    /** "HTTP 403 from host: the server's own reason" (Hugging Face says why in X-Error-Message or the body). */
    private static String httpError(HttpURLConnection c, int code) {
        String host = c.getURL().getHost();
        String why = c.getHeaderField("X-Error-Message");
        if (why == null || why.isEmpty()) {
            try (InputStream es = c.getErrorStream()) {
                if (es != null) {
                    byte[] b = readUpTo(es, 400);
                    why = new String(b, StandardCharsets.UTF_8).replaceAll("<[^>]*>", " ").replaceAll("\\s+", " ").trim();
                }
            } catch (Exception ignored) {
                why = null;
            }
        }
        String msg = "the download failed: HTTP " + code + " from " + host;
        return why == null || why.isEmpty() ? msg : msg + ": " + (why.length() > 200 ? why.substring(0, 200) : why);
    }

    private static byte[] readUpTo(InputStream in, int max) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while (o.size() < max && (n = in.read(b, 0, Math.min(b.length, max - o.size()))) > 0) o.write(b, 0, n);
        return o.toByteArray();
    }

    /**
     * Opens a https URL and follows its redirects by hand (Hugging Face: huggingface.co, then a signed link on
     * its CDN with a long query; GitHub: release-assets): relative Location headers are resolved against the
     * current URL, http is refused, at most 10 hops. The body is not compressed, so byte ranges stay exact.
     * timeoutMs 0 = 20 s to connect and 60 s between reads.
     */
    private static HttpURLConnection open(String url, long from, int timeoutMs) throws IOException {
        String u = url;
        for (int i = 0; i < 10; i++) {
            URL at;
            try {
                at = new URL(u);
            } catch (Exception e) {
                throw new NetException("", "bad link: " + u);
            }
            String host = at.getHost();
            HttpURLConnection c;
            int code;
            try {
                c = (HttpURLConnection) at.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(timeoutMs > 0 ? timeoutMs : 20000);
                c.setReadTimeout(timeoutMs > 0 ? timeoutMs : 60000);
                c.setRequestProperty("User-Agent", "hivedesk-android");
                c.setRequestProperty("Accept-Encoding", "identity");
                if (from > 0) c.setRequestProperty("Range", "bytes=" + from + "-");
                code = c.getResponseCode();
            } catch (IOException e) {
                throw new NetException(host, e);
            }
            if (code >= 300 && code < 400 && code != 304) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.isEmpty()) throw new NetException(host, "HTTP " + code + " redirect without a Location header");
                URL next;
                try {
                    next = new URL(at, loc);
                } catch (Exception e) {
                    throw new NetException(host, "bad redirect: " + loc);
                }
                if (!"https".equals(next.getProtocol())) throw new NetException(host, "redirect away from https: " + next.getProtocol());
                u = next.toString();
                continue;
            }
            return c;
        }
        throw new NetException(new URL(url).getHost(), "too many redirects");
    }

    /**
     * A small request to an outside site from the app's own (native) network path, so a site that does not
     * allow the app's web page (CORS) still answers: { url (https), method?: GET|POST|HEAD, headers?: {},
     * body?: string, timeout?: ms (20000), maxBytes?: (8 MB), as?: 'text'|'base64' } ->
     * { status, url (after redirects), headers (lower case names), text | base64, ms }. Any HTTP status
     * resolves (the caller decides); a network failure rejects with code "network" and the exact cause.
     */
    @PluginMethod
    public void request(PluginCall call) {
        final String url = call.getString("url", "");
        final String method = call.getString("method", "GET").toUpperCase(Locale.ROOT);
        final JSObject headers = call.getObject("headers", new JSObject());
        final String body = call.getString("body", null);
        final int timeout = Math.max(1000, Math.min(120000, call.getInt("timeout", 20000)));
        final int maxBytes = Math.max(1, Math.min(32 << 20, call.getInt("maxBytes", 8 << 20)));
        final boolean base64 = "base64".equals(call.getString("as", "text"));
        if (!url.startsWith("https://") || !(method.equals("GET") || method.equals("POST") || method.equals("HEAD"))) {
            call.reject("bad request: only https GET, POST or HEAD", "bad_request");
            return;
        }
        web.execute(() -> {
            long t0 = System.currentTimeMillis();
            String u = url;
            String m = method;
            String b = body;
            String host = "";
            try {
                for (int hop = 0; ; hop++) {
                    if (hop >= 10) throw new NetException(host, "too many redirects");
                    URL at = new URL(u);
                    host = at.getHost();
                    HttpURLConnection c;
                    int code;
                    try {
                        c = (HttpURLConnection) at.openConnection();
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(timeout);
                        c.setReadTimeout(timeout);
                        c.setRequestMethod(m);
                        c.setRequestProperty("User-Agent", "hivedesk-android");
                        Iterator<String> keys = headers.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            c.setRequestProperty(k, String.valueOf(headers.opt(k)));
                        }
                        if (b != null && m.equals("POST")) {
                            byte[] out = b.getBytes(StandardCharsets.UTF_8);
                            c.setDoOutput(true);
                            c.setFixedLengthStreamingMode(out.length);
                            try (OutputStream os = c.getOutputStream()) { os.write(out); }
                        }
                        code = c.getResponseCode();
                    } catch (IOException e) {
                        throw new NetException(host, e);
                    }
                    if (code >= 300 && code < 400 && code != 304 && c.getHeaderField("Location") != null) {
                        URL next = new URL(at, c.getHeaderField("Location"));
                        c.disconnect();
                        if (!"https".equals(next.getProtocol())) throw new NetException(host, "redirect away from https: " + next.getProtocol());
                        if (code == 301 || code == 302 || code == 303) { if (!m.equals("HEAD")) m = "GET"; b = null; }
                        u = next.toString();
                        continue;
                    }
                    JSObject h = new JSObject();
                    for (java.util.Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                        if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) h.put(e.getKey().toLowerCase(Locale.ROOT), e.getValue().get(0));
                    }
                    byte[] data;
                    try {
                        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                        data = in == null || m.equals("HEAD") ? new byte[0] : readUpTo(in, maxBytes);
                        if (in != null) in.close();
                    } catch (IOException e) {
                        throw new NetException(host, e);
                    } finally {
                        c.disconnect();
                    }
                    JSObject r = new JSObject();
                    r.put("status", code);
                    r.put("url", u);
                    r.put("headers", h);
                    if (base64) r.put("base64", Base64.encodeToString(data, Base64.NO_WRAP));
                    else r.put("text", new String(data, StandardCharsets.UTF_8));
                    r.put("ms", System.currentTimeMillis() - t0);
                    call.resolve(r);
                    return;
                }
            } catch (Exception e) {
                call.reject(netMessage(e instanceof NetException ? e : new NetException(host, e)), "network");
            }
        });
    }

    private static String toHex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }

    /**
     * { file, nCtx?, threads?, gpuLayers?, kv?, draft?, draftMax? } loads a downloaded model. Options left out
     * come from setLoadOptions (so the chat's own load call gets the tuner's choice). The same file with the
     * same threads, context, GPU layers and KV cache again is a no op; anything else reloads it (mmap, a few
     * seconds). A draft file (same family, in the models folder) is loaded next to it for speculative decoding.
     */
    @PluginMethod
    public void load(PluginCall call) {
        final String file = call.getString("file", "");
        final int nCtx = call.getInt("nCtx", 4096);
        int cores = Runtime.getRuntime().availableProcessors();
        final int threads = Math.max(1, Math.min(cores, call.getInt("threads", Math.max(2, Math.min(4, cores - 2)))));
        final int gpu = Math.max(0, Math.min(999, call.getInt("gpuLayers", optGpuLayers)));
        final int kvIn = call.getInt("kv", optKv);
        final int kv = kvIn == LlamaBridge.KV_Q8_0 || kvIn == LlamaBridge.KV_Q4_0 ? kvIn : LlamaBridge.KV_F16;
        final String draft = call.getString("draft", optDraft);
        if (!MODEL_FILE.matcher(file).matches() || !(draft.isEmpty() || MODEL_FILE.matcher(draft).matches())) { call.reject("bad file name", "bad_request"); return; }
        llm.execute(() -> {
            try {
                ensureInit();
                boolean same = file.equals(loaded) && threads == loadedThreads && nCtx == loadedCtx && gpu == loadedGpu && kv == loadedKv;
                if (!same) {
                    File f = new File(modelsDir(), file);
                    if (!f.exists()) { call.reject("the model is not downloaded yet", "missing"); return; }
                    if (loaded != null) LlamaBridge.nativeUnload();
                    loaded = null;
                    loadedDraft = "";
                    String err = LlamaBridge.nativeLoad(f.getAbsolutePath(), nCtx, threads, gpu, kv);
                    if (err != null && !err.isEmpty()) { call.reject(err, "load_failed"); return; }
                    loaded = file;
                    loadedThreads = threads;
                    loadedCtx = nCtx;
                    loadedGpu = gpu;
                    loadedKv = kv;
                }
                String draftNote = null;
                if (!draft.equals(loadedDraft)) {
                    LlamaBridge.nativeUnloadDraft();
                    loadedDraft = "";
                    File d = new File(modelsDir(), draft);
                    if (!draft.isEmpty() && d.exists()) {
                        String err = LlamaBridge.nativeLoadDraft(d.getAbsolutePath(), Math.max(1, Math.min(2, threads)));
                        if (err == null || err.isEmpty()) loadedDraft = draft;
                        else draftNote = err;
                    }
                }
                JSObject r = loadedInfo();
                if (draftNote != null) r.put("draftError", draftNote);
                call.resolve(r);
            } catch (Throwable t) {
                call.reject("the model could not start: " + t.getMessage(), "load_failed");
            }
        });
    }

    private void ensureInit() {
        if (!inited) {
            LlamaBridge.nativeInit(getContext().getApplicationInfo().nativeLibraryDir);
            inited = true;
        }
    }

    private JSObject loadedInfo() {
        JSObject r = new JSObject();
        r.put("file", loaded);
        r.put("threads", loadedThreads);
        r.put("nCtx", loadedCtx);
        r.put("gpuLayers", loadedGpu);
        r.put("kv", loadedKv);
        r.put("draft", loadedDraft);
        return r;
    }

    /**
     * The speed options the next loads use when the call does not name them: { gpuLayers?, kv?, draft?,
     * draftMax? } (kv: 1 f16, 8 q8_0, 2 q4_0; draft: a model file or "" for none). The auto-tuner sets them.
     */
    @PluginMethod
    public void setLoadOptions(PluginCall call) {
        optGpuLayers = Math.max(0, Math.min(999, call.getInt("gpuLayers", optGpuLayers)));
        int kv = call.getInt("kv", optKv);
        optKv = kv == LlamaBridge.KV_Q8_0 || kv == LlamaBridge.KV_Q4_0 ? kv : LlamaBridge.KV_F16;
        String d = call.getString("draft", optDraft);
        optDraft = d.isEmpty() || MODEL_FILE.matcher(d).matches() ? d : "";
        optDraftMax = Math.max(0, Math.min(8, call.getInt("draftMax", optDraftMax)));
        JSObject r = new JSObject();
        r.put("gpuLayers", optGpuLayers);
        r.put("kv", optKv);
        r.put("draft", optDraft);
        r.put("draftMax", optDraftMax);
        call.resolve(r);
    }

    /** The compute devices the model can use: { devices: [{ name, description, type: 'cpu'|'gpu'|..., free, total }] }. */
    @PluginMethod
    public void devices(PluginCall call) {
        llm.execute(() -> {
            try {
                ensureInit();
                JSObject r = new JSObject();
                r.put("devices", new JSArray(LlamaBridge.nativeDevices()));
                call.resolve(r);
            } catch (Throwable t) {
                call.reject("could not list the devices: " + t.getMessage(), "io");
            }
        });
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
            loadedDraft = "";
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopFlag = true;
        call.resolve();
    }

    /**
     * { id, messages: [{ role, content }], maxTokens?, temperature?, topP?, draftMax? } -> { text, finish, stats }
     * with "token" events. stats: { promptTokens, cachedTokens, promptMs, tokens, genMs, drafted, accepted, kv,
     * gpuLayers, draft, specOk } of this answer.
     */
    @PluginMethod
    public void complete(PluginCall call) {
        final String id = call.getString("id", "");
        final JSONArray msgs = call.getData().optJSONArray("messages");
        final int maxTokens = call.getInt("maxTokens", 1024);
        final float temperature = call.getFloat("temperature", 0.7f);
        final float topP = call.getFloat("topP", 0.95f);
        final int draftMax = Math.max(0, Math.min(8, call.getInt("draftMax", optDraftMax)));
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
            String finish = LlamaBridge.nativeComplete(roles, contents, maxTokens, temperature, topP, loadedDraft.isEmpty() ? 0 : draftMax, (bytes) -> {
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
            try { r.put("stats", new JSObject(LlamaBridge.nativeStats())); } catch (Exception ignored) { /* no timings */ }
            call.resolve(r);
        });
    }

    // ------------------------------------------------------------ voice (VoiceEngine)

    private synchronized VoiceEngine voice() {
        if (voice == null) {
            voice = new VoiceEngine(getContext(), (data) -> notifyListeners("voice", data));
            VoiceService.setEndListener(() -> {
                JSObject o = new JSObject();
                o.put("type", "end");
                notifyListeners("voice", o);
            });
        }
        return voice;
    }

    private String voicePath(String p) {
        if (p == null || p.isEmpty()) return "";
        try {
            String c = new File(p).getCanonicalPath();
            String root = new File(getContext().getFilesDir(), "voice").getCanonicalPath() + File.separator;
            return c.startsWith(root) ? c : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** What the on-device voice can do now: { runtime, vad, asr, tts, listening, playing }. */
    @PluginMethod
    public void voiceStatus(PluginCall call) {
        call.resolve(voice().status());
    }

    /**
     * { vad?, asr?: { encoder, decoder, tokens, lang? }, tts?: { model, tokens, data }, threads? } loads the
     * voice engines from files in the voice folder (a few hundred ms to two seconds). Missing parts stay as they are.
     */
    @PluginMethod
    public void voiceLoad(PluginCall call) {
        JSObject d = call.getData();
        JSObject asr = call.getObject("asr", new JSObject());
        JSObject tts = call.getObject("tts", new JSObject());
        String vad = voicePath(d.optString("vad", ""));
        String enc = voicePath(asr.optString("encoder", "")), dec = voicePath(asr.optString("decoder", "")), tok = voicePath(asr.optString("tokens", ""));
        String vm = voicePath(tts.optString("model", "")), vt = voicePath(tts.optString("tokens", "")), vd = voicePath(tts.optString("data", ""));
        if (vad == null || enc == null || dec == null || tok == null || vm == null || vt == null || vd == null) { call.reject("voice files must be in the voice folder", "bad_request"); return; }
        final String lang = asr.optString("lang", "").replaceAll("[^a-z]", "");
        final int threads = Math.max(1, Math.min(4, call.getInt("threads", 2)));
        voiceExec.execute(() -> {
            String err = voice().load(vad, enc, dec, tok, lang, vm, vt, vd, threads);
            if (err != null) { call.reject("the voice could not start: " + err, err); return; }
            call.resolve(voice().status());
        });
    }

    /** { hold?, bargeIn? } opens the microphone: "heard" events (hands free) or the text at listenStop (hold). */
    @PluginMethod
    public void listenStart(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            call.reject("the microphone is not allowed", "no_permission");
            return;
        }
        String err = voice().startListening(call.getBoolean("hold", false), call.getBoolean("bargeIn", true));
        if (err != null) { call.reject("the voice is not ready: " + err, err); return; }
        call.resolve();
    }

    /** Closes the microphone: { text } (what was said while holding; "" in hands-free mode). */
    @PluginMethod
    public void listenStop(PluginCall call) {
        voiceExec.execute(() -> {
            JSObject r = new JSObject();
            r.put("text", voice().stopListening());
            call.resolve(r);
        });
    }

    /** { text, speed? } speaks one sentence with the on-device voice; resolves { done } when it ended or was stopped. */
    @PluginMethod
    public void speak(PluginCall call) {
        final String text = call.getString("text", "");
        final float speed = Math.max(0.5f, Math.min(2f, call.getFloat("speed", 1f)));
        if (text.isEmpty() || text.length() > 2000) { call.reject("nothing to say", "bad_request"); return; }
        voiceExec.execute(() -> {
            try {
                JSObject r = new JSObject();
                r.put("done", voice().speak(text, speed));
                call.resolve(r);
            } catch (Exception e) {
                call.reject("the voice could not speak: " + e.getMessage(), "tts_failed");
            }
        });
    }

    /** { text, speed? } makes the sound of the next sentence ahead, while the current one plays. */
    @PluginMethod
    public void speakPrepare(PluginCall call) {
        String text = call.getString("text", "");
        if (!text.isEmpty() && text.length() <= 2000) voice().prepare(text, Math.max(0.5f, Math.min(2f, call.getFloat("speed", 1f))));
        call.resolve();
    }

    @PluginMethod
    public void speakStop(PluginCall call) {
        voice().stopSpeaking();
        call.resolve();
    }

    /** { path } (a WAV file inside the app) -> { text, ms }: the same recognition as the microphone. */
    @PluginMethod
    public void transcribeFile(PluginCall call) {
        final String path = call.getString("path", "");
        if (!insideApp(path)) { call.reject("the file must be inside the app", "bad_request"); return; }
        voiceExec.execute(() -> {
            try {
                long t0 = System.currentTimeMillis();
                String text = voice().transcribeFile(path);
                JSObject r = new JSObject();
                r.put("text", text);
                r.put("ms", System.currentTimeMillis() - t0);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("the recording could not be read: " + e.getMessage(), "io");
            }
        });
    }

    /** { text, path } writes the on-device voice to a WAV file -> { path, samples, rate, ms }. */
    @PluginMethod
    public void synthToFile(PluginCall call) {
        final String text = call.getString("text", "");
        final String path = call.getString("path", "");
        if (text.isEmpty() || !insideApp(path)) { call.reject("bad request", "bad_request"); return; }
        voiceExec.execute(() -> {
            try {
                long t0 = System.currentTimeMillis();
                int n = voice().synthToFile(text, 1f, path);
                if (n <= 0) { call.reject("the voice made no sound", "tts_failed"); return; }
                JSObject r = new JSObject();
                r.put("path", path);
                r.put("samples", n);
                r.put("rate", voice().ttsRate());
                r.put("ms", System.currentTimeMillis() - t0);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("the voice could not be saved: " + e.getMessage(), "io");
            }
        });
    }

    /**
     * { title, text, end } a spoken conversation starts: headset or loudspeaker route, audio focus, the
     * headset button, and the foreground service that keeps it going with the screen locked.
     */
    @PluginMethod
    public void conversationStart(PluginCall call) {
        voice().startRoute();
        if (Build.VERSION.SDK_INT >= 33 && getActivity() != null
            && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, 4712);
        }
        try {
            VoiceService.start(getContext(), call.getString("title", "HiveDesk"), call.getString("text", ""), call.getString("end", "End"));
        } catch (Exception e) {
            // no lock screen conversation on this phone; the rest works
        }
        call.resolve();
    }

    @PluginMethod
    public void conversationEnd(PluginCall call) {
        voice().endRoute();
        try { VoiceService.stop(getContext()); } catch (Exception ignored) { /* not running */ }
        call.resolve();
    }

    private boolean insideApp(String path) {
        if (path == null || path.isEmpty()) return false;
        try {
            String c = new File(path).getCanonicalPath();
            return c.startsWith(getContext().getFilesDir().getCanonicalPath() + File.separator)
                || c.startsWith(getContext().getCacheDir().getCanonicalPath() + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    // ------------------------------------------------------------ pictures (ImageEngine)

    private synchronized ImageEngine image() {
        if (image == null) image = new ImageEngine(getContext(), (data) -> notifyListeners("image", data));
        return image;
    }

    /** { available, busy }: whether this APK can make pictures on the phone. */
    @PluginMethod
    public void imageStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", image().available());
        r.put("busy", image().busy());
        call.resolve(r);
    }

    /**
     * { args: string[], output } runs stable-diffusion.cpp with arguments from src/image/args.js (checked) ->
     * { path, base64 (PNG), ms }. Console lines arrive as "image" { line } events.
     */
    @PluginMethod
    public void imageRun(PluginCall call) {
        final String output = call.getString("output", "");
        JSArray a = call.getArray("args", new JSArray());
        final List<String> args = new ArrayList<>();
        try {
            for (int i = 0; i < a.length(); i++) args.add(a.getString(i));
        } catch (Exception e) {
            call.reject("bad arguments", "bad_request");
            return;
        }
        if (!insideApp(output) || !output.endsWith(".png")) { call.reject("the picture must be saved inside the app", "bad_request"); return; }
        if (image().busy()) { call.reject("a picture is already being made", "busy"); return; }
        imageExec.execute(() -> {
            long t0 = System.currentTimeMillis();
            String err = image().run(args, output);
            if (err != null) {
                call.reject(err, err.startsWith("cancelled") ? "cancelled" : err.startsWith("bad_request") ? "bad_request" : err.startsWith("no_image_runtime") ? "no_image_runtime" : "image_failed");
                return;
            }
            try {
                File f = new File(output);
                byte[] png = new byte[(int) f.length()];
                try (InputStream in = new FileInputStream(f)) {
                    int at = 0, n;
                    while (at < png.length && (n = in.read(png, at, png.length - at)) > 0) at += n;
                }
                JSObject r = new JSObject();
                r.put("path", output);
                r.put("base64", Base64.encodeToString(png, Base64.NO_WRAP));
                r.put("ms", System.currentTimeMillis() - t0);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("the picture could not be read: " + e.getMessage(), "io");
            }
        });
    }

    @PluginMethod
    public void imageCancel(PluginCall call) {
        image().cancel();
        call.resolve();
    }

    /** { name, base64 } saves a picture for the next edit (img2img) in the cache -> { path }. */
    @PluginMethod
    public void writeTemp(PluginCall call) {
        String name = call.getString("name", "");
        String b64 = call.getString("base64", "");
        if (!ASSET_FILE.matcher(name).matches() || b64.isEmpty() || b64.length() > 40_000_000) { call.reject("bad request", "bad_request"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "pictures");
            dir.mkdirs();
            File f = new File(dir, name);
            try (OutputStream o = new FileOutputStream(f)) { o.write(Base64.decode(b64, Base64.DEFAULT)); }
            JSObject r = new JSObject();
            r.put("path", f.getAbsolutePath());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("could not save the picture: " + e.getMessage(), "io");
        }
    }

    @Override
    protected void handleOnDestroy() {
        try {
            if (voice != null) { voice.endRoute(); voice.unload(); }
            if (image != null) image.cancel();
            VoiceService.stop(getContext());
        } catch (Exception ignored) {
            // the app is closing
        }
        super.handleOnDestroy();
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

    /** Whether HiveDesk may read notifications (Settings, Notification access), and whether they are forwarded. */
    @PluginMethod
    public void notificationAccess(PluginCall call) {
        String enabled = android.provider.Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
        boolean granted = enabled != null && enabled.contains(getContext().getPackageName() + "/");
        JSObject r = new JSObject();
        r.put("granted", granted);
        r.put("running", HiveAlertListener.running != null);
        r.put("forward", HiveAlertListener.forward);
        call.resolve(r);
    }

    /** Opens the phone settings page where the person turns on notification access for HiveDesk. */
    @PluginMethod
    public void openNotificationAccess(PluginCall call) {
        Intent i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Turns forwarding on or off (the web app turns it on only while the computer allows it). */
    @PluginMethod
    public void setNotificationForward(PluginCall call) {
        current = this;
        HiveAlertListener.forward = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** Answers a notification through its own reply action (a text typed on the computer). */
    @PluginMethod
    public void replyNotification(PluginCall call) {
        String key = call.getString("key", "");
        String text = call.getString("text", "");
        if (key.isEmpty() || text.isEmpty() || text.length() > 2000) { call.reject("a key and a text are needed", "bad_request"); return; }
        JSObject r = new JSObject();
        r.put("sent", HiveAlertListener.reply(key, text));
        call.resolve(r);
    }

    /** Clears a notification on the phone (Dismiss on the computer). */
    @PluginMethod
    public void dismissNotification(PluginCall call) {
        JSObject r = new JSObject();
        r.put("dismissed", HiveAlertListener.dismiss(call.getString("key", "")));
        call.resolve(r);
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

    /**
     * Shows a notification from the app: a Chirp character's message, a routine notice or a price alert.
     * Tapping it opens the app. On Android 13 and later the system asks the person once; until they say yes,
     * nothing is shown and { posted: false, reason: "permission" } comes back.
     */
    @PluginMethod
    public void postNotification(PluginCall call) {
        String title = call.getString("title", "HiveDesk");
        String text = call.getString("text", "");
        String channel = call.getString("channel", "everyday");
        String channelName = call.getString("channelName", "HiveDesk");
        int id = call.getInt("id", 1);
        Context ctx = getContext();
        JSObject r = new JSObject();
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            if (getActivity() != null) ActivityCompat.requestPermissions(getActivity(), new String[] { "android.permission.POST_NOTIFICATIONS" }, 4711);
            r.put("posted", false);
            r.put("reason", "permission");
            call.resolve(r);
            return;
        }
        android.app.NotificationManager nm = (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) { call.reject("no notification service", "unavailable"); return; }
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(channel) == null) {
            nm.createNotificationChannel(new android.app.NotificationChannel(channel, channelName, android.app.NotificationManager.IMPORTANCE_DEFAULT));
        }
        int imm = Build.VERSION.SDK_INT >= 23 ? android.app.PendingIntent.FLAG_IMMUTABLE : 0;
        Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        android.app.PendingIntent pi = android.app.PendingIntent.getActivity(ctx, 2, open, imm | android.app.PendingIntent.FLAG_UPDATE_CURRENT);
        android.app.Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new android.app.Notification.Builder(ctx, channel) : new android.app.Notification.Builder(ctx);
        b.setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new android.app.Notification.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(pi);
        nm.notify(channel, id, b.build());
        r.put("posted", true);
        call.resolve(r);
    }
}
