package com.starscout.app;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;

/**
 * 局域网扫码输入：电视端开一个临时 HTTP 服务，手机扫二维码打开网页，
 * 在手机上敲完字提交，电视端轮询取走。全程只在本机局域网内，不走公网。
 */
public class PhoneInput {

    private ServerSocket server;
    private Thread worker;
    private volatile boolean running = false;
    private volatile String pending = "";
    /** search = 搜索词；gh = GitHub 个人访问令牌。 */
    private volatile String mode = "search";
    private int port = 0;

    /** 启动服务并返回可访问地址；已在运行则直接复用。 */
    public synchronized String start() {
        return start("search");
    }

    /** mode=gh 时手机页换成「粘贴 GitHub 令牌」，不再按搜索词截断。 */
    public synchronized String start(String m) {
        if (m != null && !m.isEmpty()) mode = m;
        try {
            String ip = localIp();
            if (ip == null) {
                return "{\"ok\":false,\"error\":\"没有找到局域网地址，请确认盒子已连上路由器\"}";
            }
            if (!running || server == null || server.isClosed()) {
                server = new ServerSocket(0);
                server.setReuseAddress(true);
                port = server.getLocalPort();
                running = true;
                worker = new Thread(this::loop, "ss-phone-input");
                worker.setDaemon(true);
                worker.start();
            }
            return "{\"ok\":true,\"url\":\"http://" + ip + ":" + port + "/\",\"port\":" + port + "}";
        } catch (Throwable t) {
            stop();
            return "{\"ok\":false,\"error\":\"无法开启局域网输入：" + t.getMessage() + "\"}";
        }
    }

    /** 取走手机端刚提交的文字（取走即清空）。 */
    public String poll() {
        String text = pending;
        pending = "";
        StringBuilder sb = new StringBuilder();
        sb.append("{\"ok\":true,\"running\":").append(running);
        sb.append(",\"text\":\"").append(escape(text)).append("\"}");
        return sb.toString();
    }

    public synchronized String stop() {
        running = false;
        try {
            if (server != null) server.close();
        } catch (Throwable ignored) {
        }
        server = null;
        return "{\"ok\":true}";
    }

    // ── 内部实现 ─────────────────────────────────────────────────────────────────────────
    private void loop() {
        while (running) {
            Socket socket = null;
            try {
                ServerSocket srv = server;
                if (srv == null) break;
                socket = srv.accept();
                socket.setSoTimeout(6000);
                handle(socket);
            } catch (Throwable ignored) {
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
    }

    private void handle(Socket socket) throws IOException {
        InputStream in = socket.getInputStream();
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        String requestLine = reader.readLine();
        if (requestLine == null) return;
        String[] parts = requestLine.split(" ");
        String method = parts.length > 0 ? parts[0] : "GET";
        String path = parts.length > 1 ? parts[1] : "/";

        int length = 0;
        String line;
        while ((line = reader.readLine()) != null && !line.isEmpty()) {
            int idx = line.indexOf(':');
            if (idx > 0 && "content-length".equalsIgnoreCase(line.substring(0, idx).trim())) {
                try {
                    length = Integer.parseInt(line.substring(idx + 1).trim());
                } catch (Throwable ignored) {
                }
            }
        }

        OutputStream out = socket.getOutputStream();
        if ("POST".equalsIgnoreCase(method) && path.startsWith("/send")) {
            char[] buf = new char[Math.min(length, 4096)];
            int read = 0;
            while (read < buf.length) {
                int n = reader.read(buf, read, buf.length - read);
                if (n <= 0) break;
                read += n;
            }
            String body = new String(buf, 0, read);
            String text = formValue(body, "text");
            int cap = "gh".equals(mode) ? 400 : ("proxy".equals(mode) ? 120 : 80);
            if (text.length() > cap) text = text.substring(0, cap);
            if (!text.isEmpty()) pending = text;
            respond(out, "text/html; charset=utf-8", sentPage(escape("gh".equals(mode) ? "令牌" : text), mode));
            return;
        }
        respond(out, "text/html; charset=utf-8", formPage(mode));
    }

    private static String formValue(String body, String key) {
        if (body == null || body.isEmpty()) return "";
        for (String pair : body.split("&")) {
            int idx = pair.indexOf('=');
            if (idx <= 0) continue;
            if (!key.equals(pair.substring(0, idx))) continue;
            try {
                return URLDecoder.decode(pair.substring(idx + 1), "UTF-8").trim();
            } catch (Throwable ignored) {
                return "";
            }
        }
        return "";
    }

    private static void respond(OutputStream out, String type, String html) throws IOException {
        byte[] bytes = html.getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 200 OK\r\nContent-Type: " + type
                + "\r\nContent-Length: " + bytes.length
                + "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(bytes);
        out.flush();
    }

    private static String page(String body) {
        return "<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>StarScout 扫码输入</title>"
                + "<style>body{margin:0;padding:28px 22px;font-family:-apple-system,system-ui,'PingFang SC',sans-serif;"
                + "background:#0b1020;color:#eef2ff} h1{font-size:20px;margin:0 0 8px}"
                + "p{color:#9aa7c7;font-size:14px;line-height:1.6;margin:0 0 18px}"
                + "input{width:100%;box-sizing:border-box;font-size:18px;padding:14px 16px;border-radius:12px;"
                + "border:1px solid #2b3550;background:#141a2e;color:#fff}"
                + "button{margin-top:14px;width:100%;font-size:17px;padding:14px;border:0;border-radius:12px;"
                + "background:#4f7cff;color:#fff;font-weight:600}"
                + ".ok{font-size:17px;line-height:1.7}</style>"
                + body + "</html>";
    }

    private static String formPage(String mode) {
        if ("gh".equals(mode)) {
            return page("<h1>StarScout · 登录 GitHub</h1>"
                    + "<p>在手机上粘贴你的 GitHub 个人访问令牌（ghp_… 或 github_pat_…），提交后电视端自动登录。"
                    + "令牌只存在电视本机，只发往 api.github.com。</p>"
                    + "<form method=\"post\" action=\"/send\">"
                    + "<input name=\"text\" maxlength=\"300\" autofocus autocomplete=\"off\" autocapitalize=\"off\" "
                    + "spellcheck=\"false\" placeholder=\"ghp_… 或 github_pat_…\">"
                    + "<button type=\"submit\">发送到电视</button></form>");
        }
        if ("proxy".equals(mode)) {
            return page("<h1>StarScout · 应用内代理</h1>"
                    + "<p>填代理地址，提交后电视端立刻开启。支持 http:// 与 socks5://，"
                    + "例如 http://192.168.1.2:7890、socks5://192.168.1.2:7891。只影响本应用，不改系统代理。</p>"
                    + "<form method=\"post\" action=\"/send\">"
                    + "<input name=\"text\" maxlength=\"120\" autofocus autocomplete=\"off\" autocapitalize=\"off\" "
                    + "spellcheck=\"false\" placeholder=\"http://192.168.1.2:7890\">"
                    + "<button type=\"submit\">发送到电视</button></form>");
        }
        return page("<h1>StarScout · 扫码输入</h1>"
                + "<p>在这台手机上输入要搜索的内容，提交后电视端会自动填进搜索框。</p>"
                + "<form method=\"post\" action=\"/send\">"
                + "<input name=\"text\" maxlength=\"60\" autofocus autocomplete=\"off\" placeholder=\"应用名 / 关键词\">"
                + "<button type=\"submit\">发送到电视</button></form>");
    }

    private static String sentPage(String text, String mode) {
        if ("gh".equals(mode)) {
            return page("<h1>已发送</h1>"
                    + "<div class=\"ok\">电视端已收到令牌，正在校验账号。<br><br>回电视上看结果，本页可以关掉。</div>");
        }
        if ("proxy".equals(mode)) {
            return page("<h1>已发送</h1>"
                    + "<div class=\"ok\">电视端已收到代理地址，正在生效。<br><br>回电视上看设置页，本页可以关掉。</div>");
        }
        return page("<h1>已发送</h1>"
                + "<div class=\"ok\">电视端已收到：「" + text + "」<br><br>可以继续输入下一个，"
                + "或直接关掉本页。</div>");
    }

    /** 找一个可用的局域网 IPv4（优先无线/有线网卡，跳过回环与链路本地）。 */
    static String localIp() {
        try {
            List<NetworkInterface> list = Collections.list(NetworkInterface.getNetworkInterfaces());
            String fallback = null;
            for (NetworkInterface nif : list) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress()) continue;
                    String host = addr.getHostAddress();
                    if (host == null || host.startsWith("169.254.")) continue;
                    if (addr.isSiteLocalAddress()) return host;
                    if (fallback == null) fallback = host;
                }
            }
            return fallback;
        } catch (Throwable t) {
            return null;
        }
    }

    private static String escape(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", " ");
    }
}
