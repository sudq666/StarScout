package com.starscout.app;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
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

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
        checkWebViewVersion();

        webView.loadUrl(START_URL);

        // 测速入口：am start ... --ez bench true
        if (getIntent() != null && getIntent().getBooleanExtra("bench", false)) {
            MtBench.run(((StarScoutApp) getApplication()).translation());
        }
    }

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
        s.setLoadWithOverviewMode(false);
        s.setUseWideViewPort(false);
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

    @Override
    public void onBackPressed() {
        if (layerOpen) {
            webView.evaluateJavascript(
                    "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))", null);
            return;
        }
        if (currentView != null && !"discover".equals(currentView)) {
            webView.evaluateJavascript(
                    "(function(){var b=document.querySelector('[data-act=nav][data-nav=discover]');if(b)b.click();})()",
                    null);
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
    protected void onDestroy() {
        super.onDestroy();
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
