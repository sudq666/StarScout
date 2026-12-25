package com.starscout.app;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends AppCompatActivity {

    static final String ASSET_DOMAIN = "appassets.androidplatform.net";
    static final String START_URL = "https://" + ASSET_DOMAIN + "/assets/web/index.html";
    static final String INDEX_PATH = "/assets/web/index.html";
    static final String PAGE_BG = "#0E0F13";

    private WebView webView;
    private WebBridge bridge;
    private ShellBridge shellBridge;
    private WebViewAssetLoader assetLoader;
    private FrameLayout root;

    private volatile boolean layerOpen = false;
    private volatile String currentView = "discover";

    private static MainActivity CURRENT;
    private BroadcastReceiver pkgReceiver;

    /** 供 PkgResultReceiver 回来找当前页面；没有前台实例就丢掉结果。 */
    static MainActivity current() {
        return CURRENT;
    }

    void onUninstallStatus(String pkg, int status) {
        if (shellBridge != null) shellBridge.onUninstallStatus(pkg, status);
    }

    /** 装/卸完自动刷新已装列表：不管是从本应用装的，还是用户在系统设置里卸的。 */
    private void registerPackageWatcher() {
        if (pkgReceiver != null) return;
        pkgReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent == null ? null : intent.getAction();
                Uri data = intent == null ? null : intent.getData();
                String pkg = data == null ? "" : data.getSchemeSpecificPart();
                if (action == null || pkg.isEmpty()) return;
                if (pkg.equals(getPackageName())) return;
                boolean added = Intent.ACTION_PACKAGE_ADDED.equals(action);
                if (shellBridge != null) shellBridge.onPackageChanged(pkg, added);
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_PACKAGE_ADDED);
        filter.addAction(Intent.ACTION_PACKAGE_REMOVED);
        filter.addAction(Intent.ACTION_PACKAGE_REPLACED);
        filter.addDataScheme("package");
        registerReceiver(pkgReceiver, filter);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        CURRENT = this;

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.parseColor(PAGE_BG));

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor(PAGE_BG));
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        buildAssetLoader();
        buildWebView();
        applyInsets();
        registerPackageWatcher();
        checkWebViewVersion();

        webView.loadUrl(startUrl());

        // 到点自动清一次缓存（设置里可选关闭/7 天/30 天）；放到页面起来之后再跑，别抢启动
        if (shellBridge != null) {
            webView.postDelayed(new Runnable() {
                public void run() {
                    if (shellBridge != null) shellBridge.autoCleanIfDue();
                }
            }, 6000L);
        }

        // 测速入口：am start ... --ez bench true
        if (getIntent() != null && getIntent().getBooleanExtra("bench", false)) {
            MtBench.run(((StarScoutApp) getApplication()).translation());
        }
    }

    /** TV 版走大屏页面，手机版保持原有首页；两边共用同一套原生桥接。 */
    static String startUrl() {
        if ("tv".equals(BuildConfig.FLAVOR)) {
            // 带版本号：WebViewAssetLoader 走的是 https 缓存，不带 query 会一直吃旧页面
            return "https://" + ASSET_DOMAIN + "/assets/tv/index.html?v=" + BuildConfig.VERSION_NAME;
        }
        return START_URL;
    }

    /** 清缓存要用 WebView.clearCache，给 ShellBridge 一个只读入口。 */
    private void buildAssetLoader() {
        assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(ASSET_DOMAIN)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void buildWebView() {
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor(PAGE_BG));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // 关闭系统长按选中，避免与收藏「长按移除」手势冲突
        webView.setLongClickable(false);
        webView.setHapticFeedbackEnabled(false);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        // 固定文本缩放，避免系统字号二次叠加破坏排版
        s.setTextZoom(100);
        // 固定 1920 宽的逻辑画布：不同电视的 density 千差万别（160/240/320 都有），
        // 按 device-width 排会让同一份 UI 在不同机器上列数、字号全变样。
        // 这里认 viewport meta 的 width=1920，整体等比缩放到屏幕宽，所有机器看到的是同一版式。
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        // 逻辑画布固定 1920 宽（见 index.html viewport），按本机像素宽/密度算出百分比整体缩放，
        // 这样 160/240/320dpi 的电视看到的是同一版式，只是清晰度不同。
        {
            android.util.DisplayMetrics dm = getResources().getDisplayMetrics();
            float dens = dm.density > 0 ? dm.density : 1f;
            int pct = Math.round(100f * dm.widthPixels / (1920f * dens));
            if (pct < 20) pct = 20;
            if (pct > 200) pct = 200;
            webView.setInitialScale(pct);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            s.setForceDark(WebSettings.FORCE_DARK_OFF);
        }
        s.setUserAgentString(s.getUserAgentString() + " StarScoutAndroid/" + BuildConfig.VERSION_NAME);

        bridge = new WebBridge(this, ((StarScoutApp) getApplication()).translation());
        webView.addJavascriptInterface(bridge, "StarScoutHost");
        shellBridge = new ShellBridge(this);
        webView.addJavascriptInterface(shellBridge, "StarScoutShell");

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!ASSET_DOMAIN.equals(url.getHost())) return null;
                if (INDEX_PATH.equals(url.getPath())) {
                    return serveInstrumentedIndex();
                }
                return assetLoader.shouldInterceptRequest(url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return routeUrl(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                injectBridgeFallback();
            }
        });

        root.addView(webView);
    }

    /** index.html 读入内存后在 </head> 前插入桥脚本，确保早于 app.js 执行。 */
    private WebResourceResponse serveInstrumentedIndex() {
        try {
            String html = readAsset("web/index.html");
            String inject = "<script>" + NativeBridgeScript.SCRIPT + "</script>";
            int idx = html.indexOf("</head>");
            if (idx >= 0) {
                html = html.substring(0, idx) + inject + html.substring(idx);
            } else {
                html = inject + html;
            }
            WebResourceResponse resp = new WebResourceResponse(
                    "text/html", "utf-8",
                    new ByteArrayInputStream(html.getBytes("UTF-8")));
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            resp.setResponseHeaders(headers);
            return resp;
        } catch (IOException e) {
            return null;
        }
    }

    private String readAsset(String path) throws IOException {
        try (InputStream in = getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) out.write(chunk, 0, n);
            return new String(out.toByteArray(), "UTF-8");
        }
    }

    /** 兜底：万一注入未生效，页面加载完再补一次。 */
    private void injectBridgeFallback() {
        webView.evaluateJavascript(
                "(function(){if(window.__STAR_BRIDGE__)return;try{" + NativeBridgeScript.SCRIPT + "}catch(e){}})()",
                null);
    }

    private void applyInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            int bottom = Math.max(bars.bottom, ime.bottom);
            // 横向不加安全区内边距：WebView 满幅铺满，避免平板/异形屏两侧留出黑边。
            // 纵向仍避让状态栏、导航栏与输入法。
            v.setPadding(0, bars.top, 0, bottom);
            return insets;
        });
    }

    private void checkWebViewVersion() {
        try {
            android.content.pm.PackageInfo info = WebViewCompat.getCurrentWebViewPackage(this);
            if (info == null) return;
            String ver = info.versionName == null ? "" : info.versionName;
            int major = 0;
            int dot = ver.indexOf('.');
            if (dot > 0) {
                try { major = Integer.parseInt(ver.substring(0, dot)); } catch (NumberFormatException ignored) {}
            }
            if (major > 0 && major < 90) {
                Toast.makeText(this, "系统 WebView 版本较旧（" + ver + "），建议更新 Android System WebView",
                        Toast.LENGTH_LONG).show();
            }
        } catch (Throwable ignored) {
        }
    }

    /** 统一处理页面发起的跳转：站内放行，其余交给系统浏览器。 */
    boolean routeUrl(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();

        if ("x-safari-https".equals(scheme)) {
            String rest = uri.getSchemeSpecificPart();
            if (rest != null && rest.startsWith("//")) {
                openExternal(Uri.parse("https:" + rest));
            } else if (rest != null) {
                openExternal(Uri.parse("https://" + rest));
            }
            return true;
        }
        if ("doubao".equals(scheme)) {
            openDoubao();
            return true;
        }
        if ("http".equals(scheme) || "https".equals(scheme)) {
            if (ASSET_DOMAIN.equals(uri.getHost())) return false;
            openExternal(uri);
            return true;
        }
        return true;
    }

    private void openExternal(Uri uri) {
        runOnUiThread(() -> {
            try {
                CustomTabsIntent.Builder b = new CustomTabsIntent.Builder();
                b.setShowTitle(true);
                b.setUrlBarHidingEnabled(true);
                Intent intent = b.build().intent;
                intent.setData(uri);
                startActivity(intent);
            } catch (ActivityNotFoundException | SecurityException e) {
                try {
                    Intent plain = new Intent(Intent.ACTION_VIEW, uri);
                    plain.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(plain);
                } catch (Exception e2) {
                    Toast.makeText(this, "没有可用的浏览器打开该链接", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void openDoubao() {
        runOnUiThread(() -> {
            Intent direct = new Intent(Intent.ACTION_VIEW, Uri.parse("doubao://"));
            direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                startActivity(direct);
                return;
            } catch (Exception ignored) {
            }
            openExternal(Uri.parse("https://www.doubao.com/chat/"));
        });
    }

    /** 系统分享面板（页面的 navigator.share 落到这里）。 */
    void nativeShare(String title, String text, String url) {
        runOnUiThread(() -> {
            try {
                StringBuilder body = new StringBuilder();
                if (text != null && !text.isEmpty()) body.append(text);
                if (url != null && !url.isEmpty()) {
                    if (body.length() > 0) body.append('\n');
                    body.append(url);
                }
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.putExtra(Intent.EXTRA_TEXT, body.toString());
                Intent chooser = Intent.createChooser(send, "分享到");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
            } catch (Exception e) {
                Toast.makeText(this, "分享不可用", Toast.LENGTH_SHORT).show();
            }
        });
    }

    /**
     * 返回键统一先交给页面判定（ss-back 事件），页面说处理了就到此为止；
     * 页面表示没处理，再走原生兜底，避免出现「弹层关不掉」或「多退一层」。
     */
    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{var ev=new CustomEvent('ss-back',{bubbles:true,cancelable:true});"
                        + "document.dispatchEvent(ev);return ev.defaultPrevented?'1':'0';}catch(e){return '0';}})()",
                value -> {
                    if ("\"1\"".equals(value)) return;
                    fallbackBack();
                });
    }

    private void fallbackBack() {
        if (layerOpen) {
            webView.evaluateJavascript(
                    "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))", null);
            return;
        }
        if (webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    void notifyLayerState(boolean open, String view) {
        this.layerOpen = open;
        if (view != null) this.currentView = view;
    }

    WebView webView() { return webView; }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) webView.onPause();
        if (bridge != null) bridge.onHostPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (bridge != null) bridge.onHostResume();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        // 背景图选择器这类页面发起的结果先给 ShellBridge，其它继续走默认
        if (shellBridge != null && shellBridge.onActivityResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (pkgReceiver != null) {
            try {
                unregisterReceiver(pkgReceiver);
            } catch (Throwable ignored) {
            }
            pkgReceiver = null;
        }
        if (CURRENT == this) CURRENT = null;
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        if (bridge != null) {
            bridge.shutdown();
            bridge = null;
        }
    }
}
