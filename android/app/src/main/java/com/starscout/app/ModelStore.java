package com.starscout.app;

import android.content.Context;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * 离线翻译模型的按需下载。
 *
 * 与 iOS 形态对齐：iOS 不打包模型，用系统的英→简中语言包，由系统负责下载与进度；
 * 安卓没有系统级翻译 API，引擎必须自带，所以这里把「系统语言包」换成
 * 「首次需要翻译时从镜像下载 3 个 int8 ONNX 到应用私有目录」，其余交互保持一致：
 * 未下载 → 设置页给下载按钮、详情页点「译为中文」弹下载提示；下载完 → 完全离线可用。
 *
 * 下载支持：多镜像切换、断点续传（Range）、大小与 SHA-256 双重校验、可取消。
 */
final class ModelStore {

    static final String ENCODER = "encoder_model_quantized.onnx";
    static final String DECODER = "decoder_model_quantized.onnx";
    static final String DECODER_PAST = "decoder_with_past_model_quantized.onnx";

    static final class Spec {
        final String name;
        final long bytes;
        final String sha256;

        Spec(String name, long bytes, String sha256) {
            this.name = name;
            this.bytes = bytes;
            this.sha256 = sha256;
        }
    }

    /** Xenova/opus-mt-en-zh 的 int8 量化产物，顺序即下载顺序（小的先到，尽早看到进度）。 */
    static final Spec[] SPECS = {
            new Spec(ENCODER, 52899742L, "d3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee"),
            new Spec(DECODER, 59842102L, "2c66a3981099b40edbb3a0d65e015d05964d42fecb9780f8422776eff5939112"),
            new Spec(DECODER_PAST, 56570638L, "ae0e8420f002b7202ab1d5e1fc4f8843ba65bb99362520527089171f2b3351b5"),
    };

    /** 主镜像为国内可达的 hf-mirror，失败自动回落到 HuggingFace 官方源。 */
    private static final String[] BASES = {
            "https://hf-mirror.com/Xenova/opus-mt-en-zh/resolve/main/onnx/",
            "https://huggingface.co/Xenova/opus-mt-en-zh/resolve/main/onnx/",
    };

    interface Progress {
        void onProgress(long done, long total, String file);
    }

    private final Context ctx;
    private final File dir;

    private volatile boolean cancelled;
    private volatile String lastError;

    ModelStore(Context context) {
        this.ctx = context.getApplicationContext();
        this.dir = new File(this.ctx.getFilesDir(), "mt");
    }

    File dir() {
        return dir;
    }

    File file(Spec s) {
        return new File(dir, s.name);
    }

    String lastError() {
        return lastError;
    }

    static long totalBytes() {
        long sum = 0;
        for (Spec s : SPECS) sum += s.bytes;
        return sum;
    }

    long installedBytes() {
        long sum = 0;
        for (Spec s : SPECS) {
            File f = file(s);
            if (f.isFile()) sum += f.length();
        }
        return sum;
    }

    /** 三个 ONNX 大小全部对齐才算装好（SHA 校验只在下载完成时做一次）。 */
    boolean isInstalled() {
        for (Spec s : SPECS) {
            File f = file(s);
            if (!f.isFile() || f.length() != s.bytes) return false;
        }
        return true;
    }

    boolean hasPartial() {
        for (Spec s : SPECS) {
            if (new File(dir, s.name + ".part").isFile()) return true;
        }
        return false;
    }

    void cancel() {
        cancelled = true;
    }

    /** 顺序下载缺失的模型；返回全部就绪与否。 */
    boolean downloadAll(Progress p) {
        cancelled = false;
        lastError = null;
        if (!dir.isDirectory() && !dir.mkdirs()) {
            lastError = "无法创建模型目录";
            return false;
        }
        long total = totalBytes();
        long base = 0;
        for (Spec s : SPECS) {
            File dst = file(s);
            if (dst.isFile() && dst.length() == s.bytes) {
                base += s.bytes;
                if (p != null) p.onProgress(base, total, s.name);
                continue;
            }
            long already = base;
            if (!fetchOne(s, already, total, p) ) return false;
            base += s.bytes;
        }
        return isInstalled();
    }

    private boolean fetchOne(Spec s, long baseDone, long total, Progress p) {
        File dst = file(s);
        File part = new File(dir, s.name + ".part");
        //noinspection ResultOfMethodCallIgnored
        dst.delete();
        for (int attempt = 0; attempt < 4; attempt++) {
            if (cancelled) {
                lastError = "已取消";
                return false;
            }
            String base = BASES[Math.min(attempt / 2, BASES.length - 1)];
            HttpURLConnection cn = null;
            try {
                long start = part.isFile() ? part.length() : 0L;
                if (start > s.bytes) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    start = 0L;
                }
                if (start == s.bytes) {
                    // 上次已下完但没来得及改名/校验
                    if (verify(part, s)) return finish(part, dst, s, baseDone, total, p);
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    start = 0L;
                }
                java.net.Proxy px = NetProxy.get(ctx);
                cn = px != null
                        ? (HttpURLConnection) new URL(base + s.name).openConnection(px)
                        : (HttpURLConnection) new URL(base + s.name).openConnection();
                cn.setConnectTimeout(20000);
                cn.setReadTimeout(30000);
                cn.setInstanceFollowRedirects(true);
                cn.setRequestProperty("User-Agent", "StarScout-Android/1.0.1");
                if (start > 0) cn.setRequestProperty("Range", "bytes=" + start + "-");
                int code = cn.getResponseCode();
                if (start > 0 && code == 200) {
                    // 服务器不支持续传：从头来
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    start = 0L;
                } else if (code != 200 && code != 206) {
                    throw new IOException("HTTP " + code);
                }
                long got = start;
                long lastReport = 0L;
                byte[] buf = new byte[1 << 16];
                try (InputStream in = cn.getInputStream();
                     RandomAccessFile raf = new RandomAccessFile(part, "rw")) {
                    raf.seek(start);
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelled) {
                            lastError = "已取消";
                            return false;
                        }
                        raf.write(buf, 0, n);
                        got += n;
                        long now = System.currentTimeMillis();
                        if (p != null && now - lastReport >= 250L) {
                            lastReport = now;
                            p.onProgress(baseDone + got, total, s.name);
                        }
                    }
                } finally {
                    cn.disconnect();
                }
                if (part.length() != s.bytes) throw new IOException("大小不符 " + part.length() + "/" + s.bytes);
                if (!verify(part, s)) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    throw new IOException("SHA-256 校验失败");
                }
                return finish(part, dst, s, baseDone, total, p);
            } catch (Exception e) {
                lastError = e.getClass().getSimpleName() + ": " + e.getMessage();
                android.util.Log.w("StarScoutMT", "download " + s.name + " 第 " + (attempt + 1) + " 次失败: " + lastError);
                if (cn != null) cn.disconnect();
                if (cancelled) return false;
                try {
                    Thread.sleep(600L * (attempt + 1));
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    return false;
                }
            }
        }
        return false;
    }

    private boolean finish(File part, File dst, Spec s, long baseDone, long total, Progress p) {
        //noinspection ResultOfMethodCallIgnored
        dst.delete();
        if (!part.renameTo(dst)) {
            lastError = "无法重命名 " + s.name;
            return false;
        }
        if (p != null) p.onProgress(baseDone + s.bytes, total, s.name);
        return true;
    }

    private boolean verify(File f, Spec s) {
        if (!f.isFile() || f.length() != s.bytes) return false;
        String actual = sha256(f);
        boolean ok = s.sha256.equalsIgnoreCase(actual);
        if (!ok) android.util.Log.w("StarScoutMT", "sha256 mismatch " + s.name + " actual=" + actual);
        return ok;
    }

    private static String sha256(File f) {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            StringBuilder sb = new StringBuilder(64);
            for (byte b : md.digest()) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** 删除已下载的模型，回收空间。分词词表在 assets 里，不受影响。 */
    void deleteModels() {
        for (Spec s : SPECS) {
            //noinspection ResultOfMethodCallIgnored
            file(s).delete();
            //noinspection ResultOfMethodCallIgnored
            new File(dir, s.name + ".part").delete();
        }
    }
}
