package com.starscout.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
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

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.List;
import java.util.Locale;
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

    ShellBridge(MainActivity host) {
        this.host = host;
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
                case "install":
                    return install(payload.optString("path", ""), payload.optString("repo", ""));
                case "cancel":
                    cancelled = true;
                    HttpURLConnection c = connection;
                    if (c != null) {
                        try { c.disconnect(); } catch (Throwable ignored) { }
                    }
                    return ok();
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
    private String install(String path, String repo) {
        if (path == null || path.isEmpty()) return error("安装包路径为空");
        File file = new File(path);
        if (!file.exists()) return error("安装包不存在：" + path);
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

    // ── helpers ─────────────────────────────────────────────────────────────────────────────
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
