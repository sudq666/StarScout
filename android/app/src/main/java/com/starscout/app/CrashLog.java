package com.starscout.app;

import android.content.Context;
import android.os.Build;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 崩溃/关键事件落盘。
 *
 * 电视上没有 logcat 可看，闪退只能靠事后再看现场：这里把未捕获异常连同机型、
 * 版本、当时的翻译/内存状态写进私有目录 crash.log（只留最近 64KB）。
 * 页面侧 shell('log', …) 也会写进来，方便把「点了哪个按钮」和崩溃对上。
 */
final class CrashLog {

    private static final String FILE = "crash.log";
    private static final long MAX = 64L * 1024L;
    private static volatile boolean installed = false;

    private CrashLog() { }

    static synchronized void install(final Context ctx) {
        if (installed) return;
        installed = true;
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, err) -> {
            try {
                write(ctx, "CRASH thread=" + thread.getName(), err);
            } catch (Throwable ignored) {
            }
            if (prev != null) prev.uncaughtException(thread, err);
        });
    }

    static synchronized void note(Context ctx, String msg) {
        try {
            write(ctx, "NOTE", null, msg);
        } catch (Throwable ignored) {
        }
    }

    private static void write(Context ctx, String tag, Throwable err) {
        write(ctx, tag, err, "");
    }

    private static void write(Context ctx, String tag, Throwable err, String msg) {
        File f = new File(ctx.getApplicationContext().getFilesDir(), FILE);
        StringBuilder sb = new StringBuilder(4096);
        sb.append("\n=== ").append(new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date()))
                .append(' ').append(tag).append(" ===\n");
        sb.append("ver=").append(BuildConfig.VERSION_NAME).append('(').append(BuildConfig.VERSION_CODE).append(')')
                .append(" sdk=").append(Build.VERSION.SDK_INT)
                .append(" dev=").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append('\n');
        Runtime rt = Runtime.getRuntime();
        sb.append("mem max=").append(rt.maxMemory() / 1048576L).append("MB used=")
                .append((rt.totalMemory() - rt.freeMemory()) / 1048576L).append("MB\n");
        if (msg != null && !msg.isEmpty()) sb.append(msg).append('\n');
        if (err != null) {
            StringWriter sw = new StringWriter();
            err.printStackTrace(new PrintWriter(sw));
            String st = sw.toString();
            sb.append(st.length() > 12000 ? st.substring(0, 12000) : st).append('\n');
        }
        try (FileOutputStream out = new FileOutputStream(f, true)) {
            out.write(sb.toString().getBytes("UTF-8"));
        } catch (Throwable ignored) {
        }
        // 只留最近 64KB，别让日志把盒子存储吃满
        if (f.length() > MAX) {
            try {
                byte[] all = new byte[(int) f.length()];
                try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
                    int off = 0, n;
                    while (off < all.length && (n = in.read(all, off, all.length - off)) > 0) off += n;
                }
                int keep = (int) MAX / 2;
                byte[] tail = new byte[keep];
                System.arraycopy(all, all.length - keep, tail, 0, keep);
                try (FileOutputStream out = new FileOutputStream(f, false)) {
                    out.write(tail);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    /** 给页面一个入口：读最近一次崩溃（设置页「关于」里能看）。 */
    static String tail(Context ctx, int max) {
        File f = new File(ctx.getApplicationContext().getFilesDir(), FILE);
        if (!f.isFile()) return "";
        try {
            byte[] all = new byte[(int) f.length()];
            try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
                int off = 0, n;
                while (off < all.length && (n = in.read(all, off, all.length - off)) > 0) off += n;
            }
            String s = new String(all, "UTF-8");
            return s.length() <= max ? s : s.substring(s.length() - max);
        } catch (Throwable t) {
            return "";
        }
    }
}
