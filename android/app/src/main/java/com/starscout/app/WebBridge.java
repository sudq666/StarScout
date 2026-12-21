package com.starscout.app;

import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 页面与原生之间的消息桥，方法名与协议对齐 iOS 的 starTranslate 通道：
 * 上行 action = translate / prepare / status；下行 type = result / prepared / status。
 */
public class WebBridge {

    /** 页面侧 15s 硬超时，原生预留 12.5s 预算，超时就先交付已生成的译文。 */
    private static final long TRANSLATE_BUDGET_MS = 12500L;

    private final MainActivity host;
    private final TranslationService translator;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "starscout-mt");
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });
    private final AtomicBoolean preparing = new AtomicBoolean(false);

    WebBridge(MainActivity host, TranslationService translator) {
        this.host = host;
        this.translator = translator;
    }

    @JavascriptInterface
    public void postMessage(String raw) {
        if (raw == null || raw.isEmpty()) return;
        final JSONObject msg;
        try {
            msg = new JSONObject(raw);
        } catch (Exception e) {
            return;
        }
        String action = msg.optString("action", "");
        switch (action) {
            case "status":
                replyStatus();
                break;
            case "prepare":
                handlePrepare();
                break;
            case "translate":
                handleTranslate(msg.optString("id", ""), msg.optString("text", ""));
                break;
            default:
                break;
        }
    }

    @JavascriptInterface
    public void onState(int layerOpen, String view) {
        host.notifyLayerState(layerOpen == 1, view);
    }

    /** 页面 navigator.share 的安卓实现：交给系统分享面板。 */
    @JavascriptInterface
    public void share(String title, String text, String url) {
        host.nativeShare(title, text, url);
    }

    private String stateName() {
        switch (translator.state()) {
            case INSTALLED:
                return "installed";
            case NEEDS_DOWNLOAD:
                return "needs-download";
            default:
                return "unsupported";
        }
    }

    private void replyStatus() {
        try {
            JSONObject p = new JSONObject();
            p.put("type", "status");
            p.put("state", stateName());
            deliver(p);
        } catch (Exception ignored) {
        }
    }

    private void handlePrepare() {
        if (translator.state() == TranslationService.State.INSTALLED) {
            sendPrepared(true);
            return;
        }
        if (!preparing.compareAndSet(false, true)) return;
        worker.execute(() -> {
            boolean ok = false;
            long t0 = android.os.SystemClock.elapsedRealtime();
            try {
                ok = translator.prepare();
                if (ok) translator.ensureLoadedIfPossible();
            } catch (Throwable ignored) {
            } finally {
                preparing.set(false);
            }
            android.util.Log.i("StarScoutMT", "prepare ok=" + ok
                    + " ms=" + (android.os.SystemClock.elapsedRealtime() - t0));
            sendPrepared(ok);
        });
    }

    private void sendPrepared(boolean ok) {
        try {
            JSONObject p = new JSONObject();
            p.put("type", "prepared");
            p.put("ok", ok);
            p.put("state", ok ? "installed" : stateName());
            deliver(p);
        } catch (Exception ignored) {
        }
    }

    private void handleTranslate(final String id, final String text) {
        if (text == null || text.trim().isEmpty()) {
            sendResult(id, true, text == null ? "" : text);
            return;
        }
        if (translator.state() != TranslationService.State.INSTALLED) {
            // 首次启动模型还在释放中：按「环境支持但本次未就绪」返回，页面保留原文
            try {
                JSONObject p = new JSONObject();
                p.put("type", "result");
                p.put("id", id);
                p.put("ok", false);
                p.put("state", stateName());
                deliver(p);
            } catch (Exception ignored) {
            }
            return;
        }
        worker.execute(() -> {
            String out = null;
            long t0 = android.os.SystemClock.elapsedRealtime();
            try {
                out = translator.translateWithin(text, TRANSLATE_BUDGET_MS);
            } catch (Throwable t) {
                android.util.Log.e("StarScoutMT", "translate failed: " + t + " / lastError=" + translator.lastError(), t);
            }
            // 真机测速用：源字符数、耗时、产出字符数
            android.util.Log.i("StarScoutMT", "translate src=" + text.length()
                    + " ms=" + (android.os.SystemClock.elapsedRealtime() - t0)
                    + " out=" + (out == null ? -1 : out.length()));
            sendResult(id, out != null && !out.isEmpty(), out);
        });
    }

    private void sendResult(String id, boolean ok, String text) {
        try {
            JSONObject p = new JSONObject();
            p.put("type", "result");
            p.put("id", id);
            p.put("ok", ok);
            if (ok && text != null) p.put("text", text);
            // engine=apple 让设置页显示「设备端离线」文案，语义与 iOS 侧一致
            p.put("engine", "apple");
            p.put("state", stateName());
            deliver(p);
        } catch (Exception ignored) {
        }
    }

    private void deliver(JSONObject payload) {
        final String js = "window.__STAR_NATIVE_TRANSLATION__&&window.__STAR_NATIVE_TRANSLATION__("
                + payload.toString() + ")";
        main.post(() -> {
            WebView w = host.webView();
            if (w != null) w.evaluateJavascript(js, null);
        });
    }

    void onHostPause() {
    }

    void onHostResume() {
        // 回到前台时同步一次状态，覆盖首次启动后台释放完成的情况
        replyStatus();
    }

    void shutdown() {
        worker.shutdownNow();
    }
}
