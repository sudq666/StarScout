package com.starscout.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.net.InetSocketAddress;
import java.net.Proxy;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 应用内代理（只作用本应用自己的请求，不碰系统代理设置）。
 *
 * 电视盒子常在国内网络下取 GitHub 的包，家里有软路由/Clash 的人希望把请求丢给自己的代理。
 * 形态刻意做得很窄：一个地址栏，支持 http:// 与 socks5:// 两种，地址为空即关闭。
 * 生效范围：原生这一侧的取包、下载、索引/接口请求（WebView 的 fetch 不能带代理，
 * 所以开了代理之后页面侧的重要请求也走 native 的 http_get）。
 */
final class NetProxy {

    private static final String PREFS = "ss_tv_net";
    private static final String K_ON = "proxy_on";
    private static final String K_URL = "proxy_url";
    private static final Pattern ADDR = Pattern.compile(
            "^([a-z0-9]+)://\\[?([^\\]/:]+)\\]?:?(\\d{1,5})?/?$", Pattern.CASE_INSENSITIVE);

    private NetProxy() { }

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean(K_ON, false) && parse(prefs(c).getString(K_URL, "")) != null;
    }

    static String rawUrl(Context c) {
        return prefs(c).getString(K_URL, "");
    }

    static boolean save(Context c, boolean on, String url) {
        String clean = url == null ? "" : url.trim();
        if (!clean.isEmpty() && parse(clean) == null) return false;
        prefs(c).edit().putString(K_URL, clean).putBoolean(K_ON, on && !clean.isEmpty()).apply();
        return true;
    }

    /** 当前生效的 java.net.Proxy；没开代理返回 null，调用方直接直连。 */
    static Proxy get(Context c) {
        if (!enabled(c)) return null;
        Parsed p = parse(prefs(c).getString(K_URL, ""));
        if (p == null) return null;
        Proxy.Type type = "socks5".equals(p.scheme) || "socks".equals(p.scheme)
                ? Proxy.Type.SOCKS : Proxy.Type.HTTP;
        return new Proxy(type, new InetSocketAddress(p.host, p.port));
    }

    /** 校验并规范化用户输入的地址；不合法返回 null。 */
    static String normalize(String url) {
        Parsed p = parse(url);
        if (p == null) return null;
        return p.scheme + "://" + p.host + ":" + p.port;
    }

    private static Parsed parse(String url) {
        if (url == null) return null;
        String s = url.trim();
        if (s.isEmpty()) return null;
        if (s.indexOf("://") < 0) s = "http://" + s;
        Matcher m = ADDR.matcher(s);
        if (!m.matches()) return null;
        String scheme = m.group(1).toLowerCase(Locale.ROOT);
        if (!"http".equals(scheme) && !"https".equals(scheme)
                && !"socks5".equals(scheme) && !"socks".equals(scheme)) return null;
        String host = m.group(2);
        int port;
        try {
            port = m.group(3) == null ? defaultPort(scheme) : Integer.parseInt(m.group(3));
        } catch (NumberFormatException e) {
            return null;
        }
        if (port <= 0 || port > 65535) return null;
        return new Parsed("socks5".equals(scheme) || "socks".equals(scheme) ? "socks5" : "http", host, port);
    }

    private static int defaultPort(String scheme) {
        if ("socks5".equals(scheme) || "socks".equals(scheme)) return 1080;
        if ("https".equals(scheme)) return 443;
        return 8080;
    }

    private static final class Parsed {
        final String scheme;
        final String host;
        final int port;

        Parsed(String scheme, String host, int port) {
            this.scheme = scheme;
            this.host = host;
            this.port = port;
        }
    }
}
