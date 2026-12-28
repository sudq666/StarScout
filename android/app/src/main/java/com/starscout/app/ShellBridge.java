package com.starscout.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.text.TextUtils;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.security.MessageDigest;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 原生安装能力：应用内下载 → 校验 → 交给系统安装器，以及读取已装应用列表。
 *
 * 页面侧只有一个入口 call(action, json)，返回值是 JSON 字符串；耗时动作
 * （下载、安装）通过 window.__ssNativeEvent(json) 回推进度与结果。
 * 这里不碰翻译桥（WebBridge），两个对象各自注册，互不影响。
 */
public class ShellBridge {

    private static final int MAX_INSTALLED = 800;

    private final MainActivity host;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "starscout-install");
        t.setPriority(Thread.NORM_PRIORITY);
        return t;
    });
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private volatile HttpURLConnection connection;
    private volatile boolean cancelled;
    private volatile long lastProgressAt = 0L;

    /** 离线翻译：与手机版共用同一个 TranslationService / ModelStore，链路完全一致。 */
    private static final long MT_BUDGET_MS = 20000L;
    private final TranslationService translator;
    private final ModelStore mtStore;
    private final ExecutorService mtWorker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "starscout-tv-mt");
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });
    private final AtomicBoolean mtPreparing = new AtomicBoolean(false);
    private volatile long mtProgressAt = 0L;

    ShellBridge(MainActivity host) {
        this.host = host;
        this.translator = ((StarScoutApp) host.getApplication()).translation();
        this.mtStore = translator.models();
    }

    @JavascriptInterface
    public String call(String action, String payloadRaw) {
        JSONObject payload;
        try {
            payload = payloadRaw == null || payloadRaw.isEmpty() ? new JSONObject() : new JSONObject(payloadRaw);
        } catch (Exception e) {
            payload = new JSONObject();
        }
        String verb = action == null ? "" : action;
        try {
            switch (verb) {
                case "device":
                    return deviceJson();
                case "installed":
                    return installedJson();
                case "download":
                    startDownload(payload);
                    return ok();
                case "resolve":
                    startResolve(payload);
                    return ok();
                case "probe":
                    startProbe();
                    return ok();
                case "install":
                    return install(payload.optString("path", ""), payload.optString("repo", ""));
                case "input_start":
                    return phoneInput().start(payload.optString("mode", "search"));
                case "input_poll":
                    return phoneInput().poll();
                case "input_stop":
                    return phoneInput().stop();
                case "qr":
                    return qrDataUrl(payload.optString("text", ""), payload.optInt("size", 480));
                case "uninstall":
                    return uninstall(payload.optString("pkg", ""));
                case "launch":
                    return launchApp(payload.optString("pkg", ""));
                case "openurl":
                    return openUrl(payload.optString("url", ""));
                case "cancel":
                    cancelled = true;
                    HttpURLConnection c = connection;
                    if (c != null) {
                        try { c.disconnect(); } catch (Throwable ignored) { }
                    }
                    return ok();
                case "mt_status":
                    return mtStatusJson();
                case "mt_prepare":
                    startMtPrepare();
                    return ok();
                case "mt_cancel":
                    mtStore.cancel();
                    return ok();
                case "mt_translate":
                    startMtTranslate(payload.optString("id", ""), payload.optString("text", ""));
                    return ok();
                case "pick_image":
                    return startPickImage(payload.optString("id", "bg"));
                case "proxy_get":
                    return proxyJson();
                case "proxy_set":
                    return proxySave(payload.optBoolean("on", false), payload.optString("url", ""));
                case "http_get":
                    return startHttpGet(payload.optString("id", ""), payload.optString("url", ""));
                case "log":
                    String note = payload.optString("msg", "");
                    android.util.Log.i("StarScoutUI", note.length() > 400 ? note.substring(0, 400) : note);
                    CrashLog.note(host, note);
                    return ok();
                case "crash_tail":
                    JSONObject cl = new JSONObject();
                    cl.put("ok", true);
                    cl.put("text", CrashLog.tail(host, Math.max(500, Math.min(20000, payload.optInt("max", 4000)))));
                    return cl.toString();
                case "cache_stat":
                    return cacheJson();
                case "cache_clean":
                    return cacheClean();
                case "apk_clean":
                    return apkClean();
                case "clean_set":
                    return cleanSet(payload.optInt("days", 0));
                case "apk_del_set":
                    return apkDelSet(payload.optBoolean("on", false));
                default:
                    return error("未知操作：" + verb);
            }
        } catch (Throwable t) {
            return error(t.getClass().getSimpleName() + ": " + t.getMessage());
        }
    }

    /** 网络或安装失败时，页面需要一个明确的「能不能继续」答案。 */
    private static String ok() {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", true);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false}";
        }
    }

    private static String error(String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("error", message == null ? "未知错误" : message);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false}";
        }
    }

    private String deviceJson() {
        JSONObject o = new JSONObject();
        try {
            String abi = "";
            if (Build.SUPPORTED_ABIS != null && Build.SUPPORTED_ABIS.length > 0) abi = Build.SUPPORTED_ABIS[0];
            o.put("abi", abi);
            // 全部 ABI 一起给：前端按优先级挑包，避免只认首个
            String abis = "";
            if (Build.SUPPORTED_ABIS != null) abis = TextUtils.join(",", Build.SUPPORTED_ABIS);
            o.put("abis", abis);
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("model", Build.MANUFACTURER + " " + Build.MODEL);
            o.put("page", "android");
            o.put("vn", BuildConfig.VERSION_NAME);
            o.put("pkg", host.getPackageName());
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    private String installedJson() {
        JSONArray apps = new JSONArray();
        try {
            PackageManager pm = host.getPackageManager();
            List<PackageInfo> list = pm.getInstalledPackages(0);
            int n = 0;
            for (PackageInfo info : list) {
                if (info == null || info.packageName == null) continue;
                if (info.packageName.equals(host.getPackageName())) continue;
                if (n >= MAX_INSTALLED) break;
                ApplicationInfo app = info.applicationInfo;
                // 系统应用不参与「更新提醒」：它们的版本由系统镜像决定，跟着 GitHub 只会误报。
                if (app != null && (app.flags & ApplicationInfo.FLAG_SYSTEM) != 0
                        && (app.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0) {
                    continue;
                }
                JSONObject row = new JSONObject();
                row.put("pkg", info.packageName);
                row.put("vcode", longVersionCode(info));
                row.put("vn", info.versionName == null ? "" : info.versionName);
                CharSequence label = app != null ? pm.getApplicationLabel(app) : null;
                row.put("label", label == null ? "" : label.toString());
                apps.put(row);
                n += 1;
            }
        } catch (Throwable ignored) {
        }
        JSONObject out = new JSONObject();
        try {
            out.put("apps", apps);
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    private static long longVersionCode(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28) return info.getLongVersionCode();
        return info.versionCode;
    }

    // ── 下载 ────────────────────────────────────────────────────────────────────────────────
    private void startDownload(JSONObject payload) {
        if (!downloading.compareAndSet(false, true)) {
            emit("{\"type\":\"error\",\"message\":\"已有下载在进行\"}");
            return;
        }
        cancelled = false;
        final String url = payload.optString("url", "");
        final String name = payload.optString("name", "app.apk");
        final String repo = payload.optString("repo", "");
        final String sha = payload.optString("sha256", "").toLowerCase(Locale.US);
        final long size = payload.optLong("size", 0L);
        worker.execute(() -> {
            File out = null;
            try {
                emitStage(repo, "准备下载 " + name + "…");
                out = download(url, name, repo, sha, size);
            } catch (Throwable t) {
                emit(event("error", repo, name, "下载失败：" + shortMessage(t)));
            } finally {
                downloading.set(false);
                connection = null;
            }
            if (out == null) return;
            // 下载完成：把安装包里的包名/版本一起报给页面，主页面据此建立 repo -> package 映射。
            JSONObject ev = new JSONObject();
            try {
                ev.put("type", "downloaded");
                ev.put("repo", repo);
                ev.put("name", name);
                ev.put("path", out.getAbsolutePath());
                PackageManager pm = host.getPackageManager();
                PackageInfo info = pm.getPackageArchiveInfo(out.getAbsolutePath(), 0);
                if (info != null) {
                    ev.put("pkg", info.packageName);
                    ev.put("vn", info.versionName == null ? "" : info.versionName);
                    ev.put("vc", longVersionCode(info));
                    ApplicationInfo app = info.applicationInfo;
                    if (app != null) {
                        app.sourceDir = out.getAbsolutePath();
                        app.publicSourceDir = out.getAbsolutePath();
                        CharSequence label = pm.getApplicationLabel(app);
                        if (label != null) ev.put("label", label.toString());
                    }
                }
            } catch (Throwable ignored) {
            }
            emit(ev.toString());
        });
    }

    private File download(String url, String name, String repo, String sha, long expectedSize) throws Exception {
        // 国内网络下直连 GitHub 常年只有十几 KB/s（45MB 的包要下 40 分钟），所以镜像优先，
        // 直连只当最后一条兜底通道。
        String[] candidates = new String[]{
                "https://gh-proxy.com/" + url,
                "https://ghproxy.net/" + url,
                url
        };
        String[] labels = new String[]{"镜像 gh-proxy", "镜像 ghproxy.net", "直连 github"};
        Throwable last = null;
        for (int i = 0; i < candidates.length; i++) {
            if (cancelled) throw new IllegalStateException("已取消");
            emitStage(repo, "下载通道 " + (i + 1) + "/" + candidates.length + "：" + labels[i] + "…");
            try {
                return downloadOne(candidates[i], name, repo, sha, expectedSize);
            } catch (Throwable t) {
                last = t;
                if (cancelled) throw new IllegalStateException("已取消");
                emitStage(repo, labels[i] + " 失败：" + shortMessage(t));
            }
        }
        throw last instanceof Exception ? (Exception) last : new Exception("下载失败");
    }

    private File downloadOne(String url, String name, String repo, String sha, long expectedSize) throws Exception {
        File dir = new File(host.getCacheDir(), "apk");
        if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("无法创建缓存目录");
        File target = new File(dir, safeName(name));
        File temp = new File(dir, safeName(name) + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        connection = c;
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "StarScout/" + BuildConfig.VERSION_NAME);
        c.setRequestProperty("Accept", "application/octet-stream");
        int code = c.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            if (code >= 300 && code < 400) throw new IllegalStateException("下载被重定向且未跟随（HTTP " + code + "）");
            throw new IllegalStateException("服务器返回 HTTP " + code);
        }
        long total = c.getContentLengthLong();
        if (total <= 0) total = expectedSize;
        emitStage(repo, (total > 0 ? ("已连上 " + hostOf(url) + "，共 " + humanSize(total) + "，开始接收…") : ("已连上 " + hostOf(url) + "，开始接收…")));
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long done = 0;
        byte[] buffer = new byte[64 * 1024];
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(temp)) {
            int read;
            while ((read = in.read(buffer)) > 0) {
                if (cancelled) throw new IllegalStateException("已取消");
                out.write(buffer, 0, read);
                digest.update(buffer, 0, read);
                done += read;
                pushProgress(repo, name, done, total);
            }
        } finally {
            try { c.disconnect(); } catch (Throwable ignored) { }
        }
        if (expectedSize > 0 && done != expectedSize) {
            temp.delete();
            throw new IllegalStateException("文件大小不符（期望 " + expectedSize + " 实际 " + done + "）");
        }
        String actual = hex(digest.digest());
        if (!sha.isEmpty() && !sha.equals(actual)) {
            temp.delete();
            throw new IllegalStateException("SHA-256 校验失败（期望 " + sha.substring(0, 12) + "… 实际 " + actual.substring(0, 12) + "…）");
        }
        if (target.exists() && !target.delete()) {
            // 覆盖失败不影响后续：直接改名会抛异常，这里明确报错更接近真相。
            throw new IllegalStateException("旧安装包无法覆盖");
        }
        if (!temp.renameTo(target)) throw new IllegalStateException("保存安装包失败");
        return target;
    }

    /** 阶段上报：取包/下载到了哪一跳、卡在哪一步，页面据此显示「不是白等」。 */
    private void emitStage(String repo, String text) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", "stage");
            ev.put("repo", repo);
            ev.put("message", text == null ? "" : text);
        } catch (Exception ignored) {
        }
        emit(ev.toString());
    }

    private static String humanSize(long n) {
        if (n <= 0) return "未知大小";
        String[] u = new String[]{"B", "KB", "MB", "GB"};
        double v = n;
        int i = 0;
        while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
        return (i == 0 ? String.valueOf((long) v) : String.format(Locale.US, v < 10 ? "%.1f" : "%.0f", v)) + " " + u[i];
    }

    // ── 存储与清理 ──────────────────────────────────────────────────────────
    // 两条线分得很清楚，互不牵连：
    //   「缓存」= 取包残留的临时文件 + 网页 HTTP 缓存 + WebView 代码缓存；
    //   「安装包」= 应用私有目录 apk/ 下所有 .apk/.part（本体升级包、商店包、手机传包都在这）。
    // 离线翻译模型（files/mt）在清理范围外，只统计不删除；设置与收藏在 localStorage，缓存清理不碰。
    private static final String PREFS_CLEAN = "ss_tv_store";
    private static final String K_AUTO_DAYS = "auto_clean_days";
    private static final String K_LAST_CLEAN = "last_clean_at";
    private static final String K_DEL_APK = "del_apk_after_install";

    // 本次安装用的包：系统装完广播回来时，按设置决定要不要删掉它
    private volatile String pendingApkPath = "";
    private volatile String pendingApkPkg = "";

    private android.content.SharedPreferences cleanPrefs() {
        return host.getSharedPreferences(PREFS_CLEAN, Context.MODE_PRIVATE);
    }

    private File apkDir() {
        return new File(host.getCacheDir(), "apk");
    }

    private static long sizeDeep(File f) {
        if (f == null || !f.exists()) return 0L;
        if (f.isFile()) return f.length();
        File[] kids = f.listFiles();
        if (kids == null) return 0L;
        long sum = 0L;
        for (File k : kids) sum += sizeDeep(k);
        return sum;
    }

    private static void deleteDeep(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteDeep(k);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private File webCacheDir(String name) {
        File base = new File(host.getApplicationInfo().dataDir, "app_webview");
        return new File(base, name);
    }

    /** cacheDir 里除掉 apk/ 之外的占用。 */
    private long tempBytes() {
        File cache = host.getCacheDir();
        if (cache == null || !cache.isDirectory()) return 0L;
        String apkPath = apkDir().getAbsolutePath();
        File[] kids = cache.listFiles();
        if (kids == null) return 0L;
        long sum = 0L;
        for (File k : kids) {
            if (k.getAbsolutePath().equals(apkPath)) continue;
            sum += sizeDeep(k);
        }
        return sum;
    }

    private long webBytes() {
        return sizeDeep(webCacheDir("Cache")) + sizeDeep(webCacheDir("Code Cache"));
    }

    private long cacheBytes() {
        return tempBytes() + webBytes();
    }

    private long apkBytes() {
        return sizeDeep(apkDir());
    }

    private int apkCount() {
        File[] kids = apkDir().listFiles();
        return kids == null ? 0 : kids.length;
    }

    private long modelBytes() {
        return sizeDeep(new File(host.getFilesDir(), "mt"));
    }

    private static String sizeText(long n) {
        if (n <= 0L) return "0 B";
        String[] u = new String[]{"B", "KB", "MB", "GB"};
        double v = n;
        int i = 0;
        while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
        return (i == 0 ? String.valueOf((long) v) : String.format(Locale.US, v < 10 ? "%.1f" : "%.0f", v)) + " " + u[i];
    }

    private String cacheJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", true);
            long cache = cacheBytes();
            long apk = apkBytes();
            o.put("cache", cache);
            o.put("cacheText", sizeText(cache));
            o.put("tempText", sizeText(tempBytes()));
            o.put("webText", sizeText(webBytes()));
            o.put("apk", apk);
            o.put("apkText", sizeText(apk));
            o.put("apkCount", apkCount());
            o.put("model", modelBytes());
            o.put("modelText", sizeText(modelBytes()));
            o.put("autoDays", cleanPrefs().getInt(K_AUTO_DAYS, 0));
            o.put("delApk", cleanPrefs().getInt(K_DEL_APK, 0) == 1);
            o.put("lastClean", cleanPrefs().getLong(K_LAST_CLEAN, 0L));
            return o.toString();
        } catch (Exception e) {
            return error(e.getMessage());
        }
    }

    private String cleanSet(int days) {
        int d = days <= 0 ? 0 : (days >= 30 ? 30 : 7);
        cleanPrefs().edit().putInt(K_AUTO_DAYS, d).apply();
        return cacheJson();
    }

    /** 安装成功后自动删掉这次下载的安装包（默认关）。失败/取消不删。 */
    private String apkDelSet(boolean on) {
        cleanPrefs().edit().putInt(K_DEL_APK, on ? 1 : 0).apply();
        return cacheJson();
    }

    /** 只清缓存：临时文件 + 网页缓存。安装包和离线翻译包都不动。 */
    private synchronized String cacheClean() {
        try {
            long before = cacheBytes();
            File cache = host.getCacheDir();
            String apkPath = apkDir().getAbsolutePath();
            File[] kids = cache == null ? null : cache.listFiles();
            if (kids != null) {
                for (File k : kids) {
                    if (k.getAbsolutePath().equals(apkPath)) continue;
                    deleteDeep(k);
                }
            }
            deleteDeep(webCacheDir("Cache"));
            deleteDeep(webCacheDir("Code Cache"));
            main.post(new Runnable() {
                public void run() {
                    WebView wv = host.webView();
                    if (wv == null) return;
                    try { wv.clearCache(true); } catch (Throwable ignored) { }
                }
            });
            cleanPrefs().edit().putLong(K_LAST_CLEAN, System.currentTimeMillis()).apply();
            JSONObject o = new JSONObject(cacheJson());
            o.put("freedText", sizeText(Math.max(0L, before - cacheBytes())));
            return o.toString();
        } catch (Throwable t) {
            return error(t.getClass().getSimpleName() + ": " + t.getMessage());
        }
    }

    /** 只清安装包：apk/ 下所有残留（含 .part）。正在下载时先拒绝，避免删到一半。 */
    private synchronized String apkClean() {
        try {
            if (downloading.get()) return error("正在下载安装包，先取消或等它下完再清");
            long before = apkBytes();
            int n = apkCount();
            File[] kids = apkDir().listFiles();
            if (kids != null) for (File k : kids) deleteDeep(k);
            JSONObject o = new JSONObject(cacheJson());
            o.put("freedText", sizeText(before));
            o.put("removed", n);
            return o.toString();
        } catch (Throwable t) {
            return error(t.getClass().getSimpleName() + ": " + t.getMessage());
        }
    }

    /** 到点就按设置自动清一次：缓存（临时文件 + 网页缓存）+ 残留安装包（正在下载的包跳过）。 */
    void autoCleanIfDue() {
        try {
            int days = cleanPrefs().getInt(K_AUTO_DAYS, 0);
            if (days <= 0) return;
            long last = cleanPrefs().getLong(K_LAST_CLEAN, 0L);
            long due = (long) days * 24L * 3600L * 1000L;
            long now = System.currentTimeMillis();
            if (last > 0L && now - last < due) return;
            worker.execute(new Runnable() {
                public void run() {
                    try {
                        String r = cacheClean();
                        String a = apkClean();
                        CrashLog.note(host, "auto clean: " + r + " | " + a);
                    } catch (Throwable ignored) { }
                }
            });
        } catch (Throwable ignored) { }
    }

    private void pushProgress(String repo, String name, long done, long total) {
        long now = System.currentTimeMillis();
        if (now - lastProgressAt < 260L) return;
        lastProgressAt = now;
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", "progress");
            ev.put("repo", repo);
            ev.put("name", name);
            ev.put("done", done);
            ev.put("total", total);
            ev.put("pct", total > 0 ? Math.min(100, done * 100.0 / total) : 0);
        } catch (Exception ignored) {
        }
        emit(ev.toString());
    }

    // ── 安装 ────────────────────────────────────────────────────────────────────────────────
    // ── 扫码输入 / 二维码 ──────────────────────────────────────────────────────────────────
    private PhoneInput phoneInput;

    private synchronized PhoneInput phoneInput() {
        if (phoneInput == null) phoneInput = new PhoneInput();
        return phoneInput;
    }

    /** 把任意文本渲染成二维码 PNG，直接给页面做 data URL（大屏端搜索用它让手机来打字）。 */
    private String qrDataUrl(String text, int size) {
        if (text == null || text.isEmpty()) return error("内容为空");
        int px = Math.max(160, Math.min(720, size));
        try {
            java.util.Map<com.google.zxing.EncodeHintType, Object> hints = new java.util.HashMap<>();
            hints.put(com.google.zxing.EncodeHintType.MARGIN, 1);
            hints.put(com.google.zxing.EncodeHintType.CHARACTER_SET, "UTF-8");
            com.google.zxing.common.BitMatrix matrix = new com.google.zxing.qrcode.QRCodeWriter()
                    .encode(text, com.google.zxing.BarcodeFormat.QR_CODE, px, px, hints);
            android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(px, px, android.graphics.Bitmap.Config.ARGB_8888);
            int dark = 0xFF0B1020;
            int light = 0xFFFFFFFF;
            for (int y = 0; y < px; y++) {
                for (int x = 0; x < px; x++) {
                    bmp.setPixel(x, y, matrix.get(x, y) ? dark : light);
                }
            }
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out);
            String b64 = android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("data", "data:image/png;base64," + b64);
            return o.toString();
        } catch (Throwable t) {
            return error("二维码生成失败：" + shortMessage(t));
        }
    }

    // ── 卸载 / 启动 / 外部链接（大屏版需要，手机版也可复用） ──────────────────────────────
    private String uninstall(String pkg) {
        if (pkg == null || pkg.isEmpty()) return error("包名为空");
        if (pkg.equals(host.getPackageName())) return error("不能卸载自己");

        // 一律走系统卸载流程：拉起系统「要卸载此应用吗」确认框，用户确认后系统自己卸
        try {
            Intent i = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            host.startActivity(i);
            emit(pkgEvent("uninstall_req", pkg, "dialog"));
            return ok();
        } catch (Throwable ignored) {
            // 有的系统不给 ACTION_DELETE，再试 PackageInstaller
        }

        // 兜底：PackageInstaller 官方卸载流程（同样会弹系统确认框，能拿到结果码）
        try {
            PackageInstaller pi = host.getPackageManager().getPackageInstaller();
            Intent result = new Intent(PKG_STATUS_ACTION).setPackage(host.getPackageName());
            result.putExtra("pkg", pkg);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent cb = PendingIntent.getBroadcast(host, pkg.hashCode(), result, flags);
            pi.uninstall(pkg, cb.getIntentSender());
            emit(pkgEvent("uninstall_req", pkg, "pi"));
            return ok();
        } catch (Throwable t) {
            return error("无法调起卸载：" + shortMessage(t));
        }
    }

    static final String PKG_STATUS_ACTION = "com.starscout.app.PKG_STATUS";

    /** 安装/卸载变化统一回推给页面：让已装列表、卡片「已装」角标自己变。 */
    void onPackageChanged(String pkg, boolean added) {
        emitPkgChange(added ? "installed_ok" : "uninstalled", pkg);
        if (added) deletePendingApk(pkg);
    }

    /** 勾了「安装后自动删包」：确认这次真的装上了，再把安装包删掉；失败、取消都保留。 */
    private void deletePendingApk(String pkg) {
        String path = pendingApkPath;
        String mine = pendingApkPkg;
        if (path == null || path.isEmpty()) return;
        if (mine != null && !mine.isEmpty() && pkg != null && !pkg.isEmpty() && !pkg.equals(mine)) return;
        if (cleanPrefs().getInt(K_DEL_APK, 0) != 1) return;
        pendingApkPath = "";
        pendingApkPkg = "";
        try {
            File f = new File(path);
            if (f.exists()) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        } catch (Throwable ignored) {
        }
    }

    /** PackageInstaller 卸载结果回调（PkgResultReceiver 转进来）。 */
    void onUninstallStatus(String pkg, int status) {
        boolean okStatus = status == PackageInstaller.STATUS_SUCCESS;
        emit(pkgEvent(okStatus ? "uninstalled" : "uninstall_fail", pkg, String.valueOf(status)));
    }

    /** 安装/卸载变化统一回推给页面：让已装列表、卡片「已装」角标自己变。 */
    private void emitPkgChange(String type, String pkg) {
        emit(pkgEvent(type, pkg, ""));
    }

    private static String pkgEvent(String type, String pkg, String via) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", type);
            ev.put("pkg", pkg == null ? "" : pkg);
            ev.put("via", via == null ? "" : via);
        } catch (Exception ignored) {
        }
        return ev.toString();
    }

    private String launchApp(String pkg) {
        if (pkg == null || pkg.isEmpty()) return error("包名为空");
        PackageManager pm = host.getPackageManager();
        try {
            pm.getPackageInfo(pkg, 0);
        } catch (PackageManager.NameNotFoundException e) {
            return error("应用已不存在，回到列表后会自动刷新");
        }
        Intent i = pm.getLaunchIntentForPackage(pkg);
        if (i == null) i = pickLauncherIntent(pm, pkg, Intent.CATEGORY_LAUNCHER);
        if (i == null) i = pickLauncherIntent(pm, pkg, Intent.CATEGORY_LEANBACK_LAUNCHER);
        if (i == null) return error("该应用没有可启动的入口");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            host.startActivity(i);
            return ok();
        } catch (Throwable t) {
            return error("启动失败：" + shortMessage(t));
        }
    }

    /** getLaunchIntentForPackage 拿不到入口时，按标准/大屏启动类别遍历匹配包名兜底。 */
    private Intent pickLauncherIntent(PackageManager pm, String pkg, String category) {
        Intent probe = new Intent(Intent.ACTION_MAIN);
        probe.addCategory(category);
        List<ResolveInfo> list = pm.queryIntentActivities(probe, 0);
        if (list == null) return null;
        for (ResolveInfo ri : list) {
            if (ri.activityInfo != null && pkg.equals(ri.activityInfo.packageName)) {
                Intent i = new Intent(Intent.ACTION_MAIN);
                i.addCategory(category);
                i.setClassName(pkg, ri.activityInfo.name);
                return i;
            }
        }
        return null;
    }

    private String openUrl(String url) {
        if (url == null || url.isEmpty()) return error("链接为空");
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            host.startActivity(i);
            return ok();
        } catch (Throwable t) {
            return error("无法打开链接");
        }
    }

    private String install(String path, String repo) {
        if (path == null || path.isEmpty()) return error("安装包路径为空");
        File file = new File(path);
        if (!file.exists()) return error("安装包不存在：" + path);
        // 记下这次要装的包：系统装完广播回来时才知道该删哪个文件
        pendingApkPath = file.getAbsolutePath();
        pendingApkPkg = "";
        try {
            PackageInfo api = host.getPackageManager().getPackageArchiveInfo(pendingApkPath, 0);
            if (api != null) pendingApkPkg = api.packageName;
        } catch (Throwable ignored) {
        }
        try {
            Uri uri = FileProvider.getUriForFile(host, host.getPackageName() + ".files", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            host.startActivity(intent);
        } catch (Throwable t) {
            String hint = shortMessage(t);
            if (t instanceof SecurityException) {
                hint = "系统限制：请在设置里允许本应用安装未知来源应用（" + hint + "）";
            }
            emit(event("error", repo, file.getName(), "无法调起安装器：" + hint));
            return error(hint);
        }
        // 安装器界面返回后才知道用户是否点了确定；这里先把包信息回报，映射先建立起来，
        // 已装列表在页面下一次刷新时以系统真实状态为准。
        main.postDelayed(() -> {
            try {
                PackageInfo info = host.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), 0);
                JSONObject ev = new JSONObject();
                ev.put("type", "installed");
                ev.put("repo", repo);
                ev.put("path", file.getAbsolutePath());
                if (info != null) {
                    ev.put("pkg", info.packageName);
                    ev.put("vn", info.versionName == null ? "" : info.versionName);
                    ev.put("vc", longVersionCode(info));
                }
                emit(ev.toString());
            } catch (Throwable ignored) {
            }
        }, 600L);
        return ok();
    }

    // ── 找安装包（放在原生做：WebView 的 fetch 受 CORS 限制，且匿名 API 会被限流） ──────────
    private static final String[] MIRROR_PREFIX = new String[]{"", "https://gh-proxy.com/", "https://ghproxy.net/"};
    private static final Pattern HREF_ASSET = Pattern.compile("href=\"(/[^\"\\s]*?/releases/download/[^\"\\s]+)\"");
    private static final Pattern TAG_IN_URL = Pattern.compile("/releases/(?:tag|download)/([^/?#]+)");

    private void startResolve(JSONObject payload) {
        final String repo = payload.optString("repo", "").trim();
        final String tag = payload.optString("tag", "").trim();
        final String tagPrefix = payload.optString("tagPrefix", "").trim();
        if (repo.isEmpty() || repo.indexOf('/') < 0) {
            emit(event("resolve_failed", repo, "", "项目名不完整"));
            return;
        }
        worker.execute(() -> {
            StringBuilder log = new StringBuilder();
            int total = MIRROR_PREFIX.length * 2;
            int step = 0;
            for (String prefix : MIRROR_PREFIX) {
                String who = prefix.isEmpty() ? "GitHub 接口" : "接口/" + hostOf(prefix);
                step++;
                emitStage(repo, "找包 " + step + "/" + total + "：" + who + "…");
                try {
                    JSONObject asset = resolveViaApi(repo, prefix, tag, tagPrefix);
                    if (asset != null) { emitResolved(repo, asset, who); return; }
                    log.append(who).append("：没有 APK；");
                    emitStage(repo, who + "：没有 APK，换下一个…");
                } catch (Throwable t) {
                    log.append(who).append("：").append(shortMessage(t)).append("；");
                    emitStage(repo, who + " 不通（" + shortMessage(t) + "），换下一个…");
                }
            }
            for (String prefix : MIRROR_PREFIX) {
                String who = prefix.isEmpty() ? "网页解析" : "网页/" + hostOf(prefix);
                step++;
                emitStage(repo, "找包 " + step + "/" + total + "：" + who + "…");
                try {
                    JSONObject asset = resolveViaHtml(repo, prefix, tag, tagPrefix);
                    if (asset != null) { emitResolved(repo, asset, who); return; }
                    log.append(who).append("：没有 APK；");
                    emitStage(repo, who + "：没有 APK，换下一个…");
                } catch (Throwable t) {
                    log.append(who).append("：").append(shortMessage(t)).append("；");
                    emitStage(repo, who + " 不通（" + shortMessage(t) + "），换下一个…");
                }
            }
            emit(event("resolve_failed", repo, "", log.toString()));
        });
    }

    /**
     * 网络体检：把取包链路上每一跳都实测一遍，返回状态码与耗时。
     * 电视上的问题经常是「某一条路径不通」，只有逐条测才知道该走哪条。
     */
    private void startProbe() {
        worker.execute(() -> {
            String[][] targets = new String[][]{
                    {"GitHub 接口", "https://api.github.com/repos/sudq666/StarScout/releases?per_page=1"},
                    {"接口/gh-proxy", "https://gh-proxy.com/https://api.github.com/repos/sudq666/StarScout/releases?per_page=1"},
                    {"接口/ghproxy.net", "https://ghproxy.net/https://api.github.com/repos/sudq666/StarScout/releases?per_page=1"},
                    {"网页 github.com", "https://github.com/sudq666/StarScout/releases/latest"},
                    {"索引 raw", "https://raw.githubusercontent.com/sudq666/starscout-index/main/data/index.json"}
            };
            JSONArray out = new JSONArray();
            for (String[] t : targets) {
                JSONObject row = new JSONObject();
                long start = System.currentTimeMillis();
                try {
                    row.put("name", t[0]);
                    HttpURLConnection c = open(t[1]);
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(10000);
                    int code = c.getResponseCode();
                    readSome(c, 2048);
                    c.disconnect();
                    row.put("code", code);
                    row.put("ok", code >= 200 && code < 400);
                } catch (Throwable e) {
                    try {
                        row.put("name", t[0]);
                        row.put("code", 0);
                        row.put("ok", false);
                        row.put("note", shortMessage(e));
                    } catch (Exception ignored) {
                    }
                }
                try {
                    row.put("ms", System.currentTimeMillis() - start);
                } catch (Exception ignored) {
                }
                out.put(row);
            }
            emit(event("probed", "", "", out.toString()));
        });
    }

    private static String readSome(HttpURLConnection c, int limit) {
        try (InputStream in = c.getInputStream()) {
            byte[] buf = new byte[limit];
            int n = in.read(buf);
            return n <= 0 ? "" : new String(buf, 0, n, "UTF-8");
        } catch (Throwable t) {
            return "";
        }
    }

    private void emitResolved(String repo, JSONObject asset, String via) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", "resolved");
            ev.put("repo", repo);
            ev.put("name", asset.optString("name", "app.apk"));
            ev.put("url", asset.optString("url", ""));
            ev.put("size", asset.optLong("size", 0L));
            ev.put("tag", asset.optString("tag", ""));
            ev.put("via", via);
            JSONArray list = asset.optJSONArray("assets");
            ev.put("assets", list == null ? new JSONArray() : list);
        } catch (Exception ignored) {
        }
        emit(ev.toString());
    }

    private static String hostOf(String prefix) {
        String s = prefix.replace("https://", "").replace("http://", "");
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    private JSONObject resolveViaApi(String repo, String prefix, String tag, String tagPrefix) throws Exception {
        if ((tag == null || tag.isEmpty()) && tagPrefix != null && !tagPrefix.isEmpty()) {
            String listUrl = prefix + "https://api.github.com/repos/" + repo + "/releases?per_page=40";
            HttpURLConnection lc = open(listUrl);
            JSONArray list;
            try {
                int code = lc.getResponseCode();
                if (code != HttpURLConnection.HTTP_OK) throw new IllegalStateException("HTTP " + code);
                list = new JSONArray(readAll(lc));
            } finally {
                lc.disconnect();
            }
            boolean matched = false;
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.optJSONObject(i);
                if (r == null) continue;
                String tn = r.optString("tag_name", "");
                if (!tn.startsWith(tagPrefix)) continue;
                matched = true;
                JSONObject best = pickBestApk(r.optJSONArray("assets"), tn);
                if (best != null) return best;
            }
            if (matched) throw new IllegalStateException("该版本系列没有 APK");
            throw new IllegalStateException("没有 " + tagPrefix + " 系列版本");
        }
        String url = (tag == null || tag.isEmpty())
                ? prefix + "https://api.github.com/repos/" + repo + "/releases/latest"
                : prefix + "https://api.github.com/repos/" + repo + "/releases/tags/" + tag;
        HttpURLConnection c = open(url);
        int code = c.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            c.disconnect();
            throw new IllegalStateException("HTTP " + code);
        }
        JSONObject rel;
        try {
            rel = new JSONObject(readAll(c));
        } finally {
            c.disconnect();
        }
        if (tag != null && !tag.isEmpty()) {
            JSONObject r = rel.optJSONObject("release");
            if (r != null) rel = r;
        }
        return pickBestApk(rel.optJSONArray("assets"), rel.optString("tag_name", ""));
    }

    private JSONObject pickBestApk(JSONArray assets, String tagName) throws Exception {
        JSONObject best = null;
        double bestScore = Double.NEGATIVE_INFINITY;
        JSONArray all = new JSONArray();
        if (assets != null) {
            for (int i = 0; i < assets.length(); i++) {
                JSONObject a = assets.optJSONObject(i);
                if (a == null) continue;
                String n = a.optString("name", "");
                if (!n.toLowerCase(Locale.US).endsWith(".apk")) continue;
                double s = scoreApk(n);
                // 目录里把每个安装包都带上：同一版本常有 arm64 / armeabi / universal 好几个包，
                // 该下哪个由用户在页面上自己定，默认只做推荐。
                JSONObject row = new JSONObject();
                row.put("name", n);
                row.put("url", a.optString("browser_download_url", ""));
                row.put("size", a.optLong("size", 0L));
                all.put(row);
                if (s > bestScore) { bestScore = s; best = a; }
            }
        }
        if (best == null) return null;
        JSONObject o = new JSONObject();
        o.put("name", best.optString("name", "app.apk"));
        o.put("url", best.optString("browser_download_url", ""));
        o.put("size", best.optLong("size", 0L));
        o.put("tag", tagName == null ? "" : tagName);
        o.put("assets", all);
        return o;
    }

    private JSONObject resolveViaHtml(String repo, String prefix, String wantedTag, String tagPrefix) throws Exception {
        String tag = wantedTag == null ? "" : wantedTag.trim();
        String body = null;
        String finalUrl = "";
        if (tag.isEmpty()) {
            HttpURLConnection c = open(prefix + "https://github.com/" + repo + "/releases/latest");
            int code = c.getResponseCode();
            try {
                body = readAll(c);
                finalUrl = c.getURL().toString();
            } finally {
                c.disconnect();
            }
            if (code >= 400) throw new IllegalStateException("HTTP " + code);
            Matcher m = TAG_IN_URL.matcher(finalUrl);
            if (m.find()) tag = m.group(1);
            if (tag.isEmpty()) {
                Matcher m2 = Pattern.compile("/releases/tag/([^\"'/?#]+)").matcher(body);
                if (m2.find()) tag = m2.group(1);
            }
        }
        if (tagPrefix != null && !tagPrefix.isEmpty() && (body == null || !tag.startsWith(tagPrefix))) {
            // 指定版本系列（例如 tv-v）：列表页里挑第一条符合前缀的 tag。
            HttpURLConnection lc = open(prefix + "https://github.com/" + repo + "/releases");
            String listHtml;
            try {
                if (lc.getResponseCode() >= 400) throw new IllegalStateException("版本列表 HTTP " + lc.getResponseCode());
                listHtml = readAll(lc);
            } finally {
                lc.disconnect();
            }
            Matcher lm = Pattern.compile("/releases/tag/([^\"'/?#]+)").matcher(listHtml);
            String found = "";
            while (lm.find()) {
                String t = lm.group(1);
                if (t.startsWith(tagPrefix)) { found = t; break; }
            }
            if (found.isEmpty()) throw new IllegalStateException("页面上没有 " + tagPrefix + " 系列版本");
            tag = found;
        }
        if (tag.isEmpty()) throw new IllegalStateException("找不到最新版本号（可能是镜像首页）");
        HttpURLConnection c2 = open(prefix + "https://github.com/" + repo + "/releases/expanded_assets/" + tag);
        String html;
        try {
            if (c2.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IllegalStateException("资源列表 HTTP " + c2.getResponseCode());
            html = readAll(c2);
        } finally {
            c2.disconnect();
        }
        Matcher am = HREF_ASSET.matcher(html);
        String bestHref = null, bestName = null;
        double bestScore = Double.NEGATIVE_INFINITY;
        JSONArray all = new JSONArray();
        String firstTag = tag;
        while (am.find()) {
            String href = am.group(1);
            String name = URLDecoder.decode(href.substring(href.lastIndexOf('/') + 1), "UTF-8");
            if (!name.toLowerCase(Locale.US).endsWith(".apk")) continue;
            JSONObject row = new JSONObject();
            row.put("name", name);
            // 只回规范地址，镜像在下载阶段统一加，避免二次拼接
            row.put("url", "https://github.com" + href);
            row.put("size", 0L);
            all.put(row);
            double s = scoreApk(name);
            if (s > bestScore) { bestScore = s; bestHref = href; bestName = name; }
        }
        if (bestHref == null) return null;
        JSONObject o = new JSONObject();
        o.put("name", bestName);
        // 只回规范地址，镜像在下载阶段统一加，避免二次拼接
        o.put("url", "https://github.com" + bestHref);
        o.put("size", 0L);
        o.put("tag", firstTag);
        o.put("assets", all);
        return o;
    }

    private static double scoreApk(String name) {
        String n = name.toLowerCase(Locale.US);
        String joined = Build.SUPPORTED_ABIS == null ? "arm64-v8a" : TextUtils.join(",", Build.SUPPORTED_ABIS).toLowerCase(Locale.US);
        double s = 0;
        if (joined.contains("arm64") && (n.contains("arm64") || n.contains("aarch64"))) s += 40;
        if (joined.contains("armeabi") && (n.contains("armeabi") || n.contains("armv7"))) s += 30;
        if (n.contains("universal")) s += 25;
        if (n.contains("x86")) s -= 25;
        if (n.contains("debug")) s -= 30;
        if (n.contains("tv")) s += 3;
        return s;
    }

    private HttpURLConnection open(String url) throws Exception {
        HttpURLConnection c;
        java.net.Proxy px = NetProxy.get(host);
        if (px != null) c = (HttpURLConnection) new URL(url).openConnection(px);
        else c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(9000);
        c.setReadTimeout(12000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "StarScout-TV/" + BuildConfig.VERSION_NAME);
        c.setRequestProperty("Accept", "application/json,text/html;q=0.9,*/*;q=0.8");
        return c;
    }

    // ── 应用内代理 ─────────────────────────────────────────────────────────────

    private String proxyJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", true);
            o.put("on", NetProxy.enabled(host));
            o.put("url", NetProxy.rawUrl(host));
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    private String proxySave(boolean on, String url) {
        String norm = url == null ? "" : url.trim();
        if (!norm.isEmpty()) {
            String fixed = NetProxy.normalize(norm);
            if (fixed == null) return error("代理地址要写成 http://主机:端口 或 socks5://主机:端口");
            norm = fixed;
        }
        if (!NetProxy.save(host, on, norm)) return error("代理地址填得不对，示例 http://192.168.1.2:7890");
        return proxyJson();
    }

    /**
     * 页面侧带代理取数据：WebView 的 fetch 无法指定代理，开了代理之后重要请求走这里。
     * 结果通过 http-result 事件回推（携带页面给的 id）。
     */
    private String startHttpGet(final String id, final String url) {
        if (url == null || !url.startsWith("http")) return error("地址不对：" + url);
        worker.execute(() -> {
            boolean ok = false;
            String body = "", err = "";
            long t0 = android.os.SystemClock.elapsedRealtime();
            try {
                HttpURLConnection c = open(url);
                int code = c.getResponseCode();
                if (code != HttpURLConnection.HTTP_OK) throw new IllegalStateException("HTTP " + code);
                body = readAll(c);
                ok = true;
            } catch (Throwable t) {
                err = t.getClass().getSimpleName() + ": " + t.getMessage();
            }
            android.util.Log.i("StarScoutNet", "http_get ms=" + (android.os.SystemClock.elapsedRealtime() - t0)
                    + " ok=" + ok + " len=" + body.length() + " err=" + err);
            try {
                JSONObject p = new JSONObject();
                p.put("type", "http-result");
                p.put("id", id == null ? "" : id);
                p.put("ok", ok);
                p.put("body", body);
                p.put("error", err);
                emit(p.toString());
            } catch (Exception ignored) {
            }
        });
        return ok();
    }

    private static String readAll(HttpURLConnection c) throws Exception {
        try (InputStream in = c.getInputStream();
             BufferedReader r = new BufferedReader(new InputStreamReader(in, "UTF-8"))) {
            StringBuilder sb = new StringBuilder(16384);
            char[] buf = new char[8192];
            int n;
            while ((n = r.read(buf)) > 0) sb.append(buf, 0, n);
            return sb.toString();
        }
    }

    // ── 离线翻译（与手机版同一套：TranslationService + ModelStore） ──────────────────────────

    /** 前端拿状态：installed=词表+三个 ONNX 都在，needs-download=还要下模型。 */
    private String mtStatusJson() {
        JSONObject o = new JSONObject();
        try {
            translator.refreshState();
            o.put("ok", true);
            o.put("state", mtStateName());
            o.put("arch32", TranslationService.is32BitProcess());
            o.put("bytes", mtStore.installedBytes());
            o.put("total", ModelStore.totalBytes());
            o.put("error", mtStore.lastError() == null ? "" : mtStore.lastError());
        } catch (Throwable t) {
            try {
                o.put("ok", false);
                o.put("state", "unknown");
                o.put("error", t.getClass().getSimpleName() + ": " + t.getMessage());
            } catch (Exception ignored) { }
        }
        return o.toString();
    }

    private String mtStateName() {
        switch (translator.state()) {
            case INSTALLED:
                return "installed";
            case NEEDS_DOWNLOAD:
                return "needs-download";
            default:
                return "unsupported";
        }
    }

    /** 开始下载约 154MB 的 ONNX：进度通过 mt-state 事件回推，页面自己画百分比。 */
    private void startMtPrepare() {
        translator.refreshState();
        if (translator.state() == TranslationService.State.INSTALLED) {
            emitMtState(true, 100, mtStore.installedBytes(), ModelStore.totalBytes(), "");
            return;
        }
        if (!mtPreparing.compareAndSet(false, true)) return;
        emitMtState(true, 0, mtStore.installedBytes(), ModelStore.totalBytes(), "");
        mtWorker.execute(() -> {
            long t0 = android.os.SystemClock.elapsedRealtime();
            boolean ok = false;
            String err = "";
            try {
                ok = mtStore.downloadAll((done, total, file) -> pushMtProgress(done, total));
                if (ok) {
                    // 1.1.0：下完只释放词表，不在这里把 3 个 ONNX 全加载进内存。
                    // 以前在下载线程里紧跟着 ensureLoaded，盒子内存一紧就是 SIGABRT 闪退；
                    // 现在改成第一次点「译为中文」时才在后台慢慢加载，失败也只是报警不崩。
                    translator.prepare();
                    translator.refreshState();
                } else {
                    err = mtStore.lastError() == null ? "下载失败" : mtStore.lastError();
                }
            } catch (Throwable t) {
                err = t.getClass().getSimpleName() + ": " + t.getMessage();
                android.util.Log.e("StarScoutMT", "tv prepare failed", t);
            } finally {
                mtPreparing.set(false);
            }
            android.util.Log.i("StarScoutMT", "tv prepare ok=" + ok
                    + " ms=" + (android.os.SystemClock.elapsedRealtime() - t0) + " err=" + err);
            boolean installed = translator.state() == TranslationService.State.INSTALLED;
            emitMtState(ok, installed ? 100 : 0, mtStore.installedBytes(), ModelStore.totalBytes(), err);
        });
    }

    private void pushMtProgress(long done, long total) {
        long now = android.os.SystemClock.elapsedRealtime();
        if (now - mtProgressAt < 400L) return;
        mtProgressAt = now;
        int pct = total <= 0 ? 0 : (int) Math.min(100L, done * 100L / total);
        emitMtState(true, pct, done, total, "");
    }

    private void emitMtState(boolean ok, int pct, long done, long total, String error) {
        try {
            JSONObject p = new JSONObject();
            p.put("type", "mt-state");
            p.put("ok", ok);
            p.put("pct", pct);
            p.put("done", done);
            p.put("total", total);
            p.put("state", mtStateName());
            p.put("error", error == null ? "" : error);
            emit(p.toString());
        } catch (Exception ignored) {
        }
    }

    /** 跑一次设备端离线翻译；结果通过 mt-result 事件回到页面（携带页面给的 id）。 */
    private void startMtTranslate(final String id, final String text) {
        if (text == null || text.trim().isEmpty()) {
            emitMtResult(id, true, "");
            return;
        }
        translator.refreshState();
        if (translator.state() != TranslationService.State.INSTALLED) {
            emitMtResult(id, false, "");
            return;
        }
        // 32 位电视不碰 ONNX：加载就是 native 崩溃，直接让页面走在线翻译
        if (TranslationService.is32BitProcess()) {
            android.util.Log.w("StarScoutMT", "32-bit process, skip onnx");
            emitMtResult(id, false, "");
            return;
        }
        mtWorker.execute(() -> {
            String out = null;
            long t0 = android.os.SystemClock.elapsedRealtime();
            try {
                out = translator.translateWithin(text, MT_BUDGET_MS);
            } catch (Throwable t) {
                android.util.Log.e("StarScoutMT", "tv translate failed: " + t + " / " + translator.lastError(), t);
            }
            android.util.Log.i("StarScoutMT", "tv translate src=" + text.length()
                    + " ms=" + (android.os.SystemClock.elapsedRealtime() - t0)
                    + " out=" + (out == null ? -1 : out.length()));
            emitMtResult(id, out != null && !out.isEmpty(), out == null ? "" : out);
        });
    }

    private void emitMtResult(String id, boolean ok, String text) {
        try {
            JSONObject p = new JSONObject();
            p.put("type", "mt-result");
            p.put("id", id == null ? "" : id);
            p.put("ok", ok);
            p.put("engine", "apple");
            if (ok) p.put("text", text == null ? "" : text);
            emit(p.toString());
        } catch (Exception ignored) {
        }
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────
    // ── 背景图：系统图片选择器 → 缩图 → dataURL 回推 ────────────────────────
    static final int REQ_PICK_BG = 0x5C01;
    private volatile String bgReqId = "";

    private String startPickImage(String id) {
        bgReqId = TextUtils.isEmpty(id) ? "bg" : id;
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("image/*");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            host.startActivityForResult(i, REQ_PICK_BG);
        } catch (Throwable t) {
            return error("打不开图片选择器：" + t.getMessage());
        }
        try {
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("state", "picking");
            return o.toString();
        } catch (Exception e) {
            return ok();
        }
    }

    /** MainActivity 转过来的结果；不是本模块的选择请求就返回 false 交回系统。 */
    boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_PICK_BG) return false;
        final String id = TextUtils.isEmpty(bgReqId) ? "bg" : bgReqId;
        bgReqId = "";
        Uri uri = (resultCode == Activity.RESULT_OK && data != null) ? data.getData() : null;
        if (uri == null) {
            emitBgResult(id, false, null, "cancel");
            return true;
        }
        final Uri picked = uri;
        Thread t = new Thread(() -> {
            try { emitBgResult(id, true, shrinkToDataUrl(picked), ""); }
            catch (Throwable e) { emitBgResult(id, false, null, e.getMessage() == null ? "读图失败" : e.getMessage()); }
        }, "starscout-bg");
        t.setPriority(Thread.NORM_PRIORITY - 1);
        t.start();
        return true;
    }

    /** 背景图只当底图用：最长边压到 1600，太大就再降一档，控制内存与 localStorage 占用。 */
    private String shrinkToDataUrl(Uri uri) throws Exception {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        InputStream in0 = host.getContentResolver().openInputStream(uri);
        BitmapFactory.decodeStream(in0, null, bounds);
        if (in0 != null) in0.close();
        int w = bounds.outWidth, h = bounds.outHeight;
        if (w <= 0 || h <= 0) throw new IllegalStateException("这不是一张能读的图片");
        int[] targets = new int[]{1600, 1200, 900};
        byte[] best = null;
        for (int target : targets) {
            int sample = 1;
            while (Math.max(w, h) / (sample * 2) >= target) sample *= 2;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = sample;
            InputStream in = host.getContentResolver().openInputStream(uri);
            Bitmap bm = BitmapFactory.decodeStream(in, null, o);
            if (in != null) in.close();
            if (bm == null) throw new IllegalStateException("读不出这张图");
            int max = Math.max(bm.getWidth(), bm.getHeight());
            if (max > target) {
                float k = target / (float) max;
                Bitmap sc = Bitmap.createScaledBitmap(bm, Math.max(1, Math.round(bm.getWidth() * k)),
                        Math.max(1, Math.round(bm.getHeight() * k)), true);
                if (sc != bm) bm.recycle();
                bm = sc;
            }
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            bm.compress(Bitmap.CompressFormat.JPEG, 82, bo);
            bm.recycle();
            best = bo.toByteArray();
            if (best.length <= 1_100_000) break;   // base64 后约 1.5MB，localStorage 扛得住
        }
        if (best == null) throw new IllegalStateException("读不出这张图");
        return "data:image/jpeg;base64," + Base64.encodeToString(best, Base64.NO_WRAP);
    }

    private void emitBgResult(String id, boolean okFlag, String dataUrl, String err) {
        JSONObject o = new JSONObject();
        try {
            o.put("type", "bg-result");
            o.put("id", id == null ? "bg" : id);
            o.put("ok", okFlag);
            o.put("dataUrl", dataUrl == null ? "" : dataUrl);
            o.put("error", err == null ? "" : err);
        } catch (Exception ignored) {
        }
        emit(o.toString());
    }

    private void emit(String json) {
        String payload = json == null ? "{}" : json;
        main.post(() -> {
            WebView w = host.webView();
            if (w == null) return;
            w.evaluateJavascript("window.__ssNativeEvent&&window.__ssNativeEvent(" + payload + ")", null);
        });
    }

    private static String event(String type, String repo, String name, String message) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", type);
            ev.put("repo", repo == null ? "" : repo);
            ev.put("name", name == null ? "" : name);
            ev.put("message", message == null ? "" : message);
        } catch (Exception ignored) {
        }
        return ev.toString();
    }

    private static String shortMessage(Throwable t) {
        String m = t.getMessage();
        return m == null || m.isEmpty() ? t.getClass().getSimpleName() : m;
    }

    private static String safeName(String raw) {
        String cleaned = raw == null ? "app.apk" : raw.replaceAll("[^A-Za-z0-9._-]", "_");
        if (cleaned.isEmpty()) cleaned = "app.apk";
        return cleaned.length() > 96 ? cleaned.substring(cleaned.length() - 96) : cleaned;
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
    }
}
