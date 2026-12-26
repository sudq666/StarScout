package com.starscout.app;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * 设备端离线翻译（模型按需下载，与 iOS 的「系统语言包」同构）。
 *
 * 推理用 Xenova/opus-mt-en-zh 的 int8 量化 ONNX，纯 CPU、不联网；
 * 模型不进 APK，首次需要翻译时由 {@link ModelStore} 下载到私有目录。
 * 解码走 KV cache 增量路径：首步用完整 decoder 产出 logits + present，
 * 后续每步只喂 1 个 token + 缓存，避免每步重算整段序列。
 */
final class TranslationService {

    enum State {
        INSTALLED, NEEDS_DOWNLOAD, UNSUPPORTED
    }

    private static final String ENCODER = ModelStore.ENCODER;
    private static final String DECODER = ModelStore.DECODER;
    private static final String DECODER_PAST = ModelStore.DECODER_PAST;
    private static final String TOKENIZER = "tokenizer.bin";
    private static final String TARGET_VOCAB = "target_vocab.bin";
    private static final long MIN_PAST_BYTES = 40L * 1024 * 1024;

    private static final int MAX_SOURCE_TOKENS = 512;
    private static final int MAX_NEW_TOKENS = 256;
    private static final int LAYERS = 6;
    private static final int VOCAB = 65001;

    private final Context ctx;
    private final File modelDir;
    private final ModelStore store;

    private volatile State state = State.NEEDS_DOWNLOAD;
    private volatile String lastError;

    private OrtEnvironment env;
    private OrtSession encoder;
    private OrtSession decoder;
    private OrtSession decoderPast;
    private UnigramTokenizer tokenizer;
    private TargetVocab targetVocab;
    private final Object loadLock = new Object();

    TranslationService(Context context) {
        this.ctx = context.getApplicationContext();
        this.store = new ModelStore(this.ctx);
        this.modelDir = store.dir();
        refreshState();
    }

    ModelStore models() {
        return store;
    }

    State state() {
        return state;
    }

    String lastError() {
        return lastError;
    }

    void refreshState() {
        boolean ok = store.isInstalled()
                && size(new File(modelDir, TOKENIZER)) > 0
                && size(new File(modelDir, TARGET_VOCAB)) > 0;
        state = ok ? State.INSTALLED : State.NEEDS_DOWNLOAD;
    }

    private static long size(File f) {
        return f.isFile() ? f.length() : 0L;
    }

    /**
     * 32 位进程（armeabi-v7a 的老电视）地址空间只够放一个会话，
     * 再 createSession 就是 native 层 SIGABRT —— Java 里 catch 不到，进程直接消失。
     * 所以 32 位一律不碰 ONNX，翻译退到在线通道，宁可不翻也不闪退。
     */
    static boolean is32BitProcess() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 23) return !android.os.Process.is64Bit();
        } catch (Throwable ignored) {
        }
        String abi = "";
        try {
            if (android.os.Build.SUPPORTED_ABIS != null && android.os.Build.SUPPORTED_ABIS.length > 0) {
                abi = android.os.Build.SUPPORTED_ABIS[0];
            }
        } catch (Throwable ignored) {
        }
        return abi.indexOf("64") < 0;
    }

    boolean offlineSupported() {
        return !is32BitProcess();
    }

    /**
     * 只负责把无人可替代的分词词表从 assets 释放到私有目录（1.4MB，几乎瞬时）。
     * 三个 ONNX 由 {@link ModelStore#downloadAll} 按需下载，不在包里。
     */
    synchronized boolean prepare() {
        try {
            refreshState();
            if (state == State.INSTALLED) return true;
            if (!modelDir.isDirectory() && !modelDir.mkdirs()) {
                lastError = "无法创建模型目录";
                return false;
            }
            copyAsset("mt/" + TOKENIZER, new File(modelDir, TOKENIZER), 1024);
            copyAsset("mt/" + TARGET_VOCAB, new File(modelDir, TARGET_VOCAB), 1024);
            refreshState();
            return state == State.INSTALLED;
        } catch (IOException e) {
            lastError = "释放词表失败：" + e.getMessage();
            return false;
        }
    }

    private void copyAsset(String assetPath, File dest, long minBytes) throws IOException {
        if (dest.isFile() && dest.length() >= minBytes) return;
        File tmp = new File(dest.getParentFile(), dest.getName() + ".part");
        try (InputStream in = ctx.getAssets().open(assetPath);
             FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.flush();
            out.getFD().sync();
        }
        if (tmp.length() < minBytes) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException(assetPath + " 释放不完整");
        }
        //noinspection ResultOfMethodCallIgnored
        dest.delete();
        if (!tmp.renameTo(dest)) {
            throw new IOException("无法重命名 " + dest.getName());
        }
    }

    private void ensureLoaded() throws Exception {
        if (encoder != null && decoder != null && tokenizer != null && targetVocab != null) return;
        if (is32BitProcess()) {
            lastError = "这台电视是 32 位系统，离线模型放不下，已自动改用在线翻译";
            throw new IllegalStateException(lastError);
        }
        synchronized (loadLock) {
            if (encoder != null && decoder != null && tokenizer != null && targetVocab != null) return;
            refreshState();
            if (state != State.INSTALLED) throw new IllegalStateException("模型尚未就绪");
            try {
                env = OrtEnvironment.getEnvironment();
                tokenizer = new UnigramTokenizer(new File(modelDir, TOKENIZER));
                targetVocab = new TargetVocab(new File(modelDir, TARGET_VOCAB),
                        tokenizer.unkId(), tokenizer.eosId(), tokenizer.padId());

                OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
                // 逐 token 解码时矩阵很小，多线程只会被调度开销拖慢：实测 2 线程比 8 线程快一倍以上
                opts.setIntraOpNumThreads(2);
                opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);

                encoder = env.createSession(new File(modelDir, ENCODER).getAbsolutePath(), opts);
                decoder = env.createSession(new File(modelDir, DECODER).getAbsolutePath(), opts);
                File pastFile = new File(modelDir, DECODER_PAST);
                // 盒子内存紧张时放弃「带 KV 缓存的第二个解码器」（它自己就要 100MB 上下）：
                // 少一个 session 只是慢一点，多一个就可能是 OOM 闪退
                if (pastFile.isFile() && pastFile.length() >= MIN_PAST_BYTES && !lowMemory()) {
                    try {
                        decoderPast = env.createSession(pastFile.getAbsolutePath(), opts);
                    } catch (Throwable t) {
                        decoderPast = null;
                    }
                }
            } catch (Throwable t) {
                encoder = null;
                decoder = null;
                decoderPast = null;
                lastError = "加载模型失败：" + t.getMessage();
                throw t;
            }
        }
    }

    void ensureLoadedIfPossible() {
        try {
            ensureLoaded();
        } catch (Throwable ignored) {
        }
    }

    /** 剩余可用堆低于 220MB 就别再加载第二解码器了，宁可退回全序列重算。 */
    private static boolean lowMemory() {
        try {
            Runtime rt = Runtime.getRuntime();
            long free = rt.maxMemory() - (rt.totalMemory() - rt.freeMemory());
            return free < 220L * 1024 * 1024;
        } catch (Throwable t) {
            return false;
        }
    }

    /** 模型是否已经加载进内存（页面拿来做「首次翻译要等一下」的提示）。 */
    boolean loaded() {
        return encoder != null && decoder != null && tokenizer != null && targetVocab != null;
    }

    String translate(String text) throws Exception {
        return translateWithin(text, Long.MAX_VALUE);
    }

    /** 带时间预算：超时先交付已生成的部分译文，避免页面侧 15s 硬超时把整块结果丢掉。 */
    String translateWithin(String text, long budgetMs) throws Exception {
        String source = text == null ? "" : text.trim();
        if (source.isEmpty()) return "";
        ensureLoaded();

        int[] srcIds = tokenizer.encode(source);
        if (srcIds.length == 0) return source;
        // Marian 的编码器要求源序列以 </s> 结尾，缺这一段会让解码显著劣化并陷入复读
        int[] head = srcIds;
        srcIds = Arrays.copyOf(head, head.length + 1);
        srcIds[head.length] = tokenizer.eosId();
        if (srcIds.length > MAX_SOURCE_TOKENS) {
            srcIds = Arrays.copyOf(srcIds, MAX_SOURCE_TOKENS);
            srcIds[MAX_SOURCE_TOKENS - 1] = tokenizer.eosId();
        }

        int n = srcIds.length;
        long[] ids = new long[n];
        long[] mask = new long[n];
        for (int i = 0; i < n; i++) {
            ids[i] = srcIds[i];
            mask[i] = 1L;
        }

        OnnxTensor idsTensor = null;
        OnnxTensor maskTensor = null;
        OnnxTensor hiddenTensor = null;
        OrtSession.Result encResult = null;
        try {
            idsTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(ids), new long[]{1, n});
            maskTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(mask), new long[]{1, n});

            Map<String, OnnxTensor> encIn = new HashMap<>();
            encIn.put("input_ids", idsTensor);
            encIn.put("attention_mask", maskTensor);
            encResult = encoder.run(encIn);

            // 输出是 [1, n, 512]；不同运行时的 getValue() 维度包装不一致（float[][][] / float[][]），
            // 直接读底层缓冲更稳，只依赖元素总数
            OnnxTensor encTensor = (OnnxTensor) encResult.get(0);
            FloatBuffer encBuf = encTensor.getFloatBuffer();
            int need = n * 512;
            if (encBuf.remaining() < need) {
                throw new IllegalStateException("编码器输出不足: " + encBuf.remaining() + " < " + need);
            }
            float[] flat = new float[need];
            encBuf.get(flat);
            hiddenTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(flat), new long[]{1, n, 512});

            return decodeLoop(maskTensor, hiddenTensor, budgetMs);
        } finally {
            closeQuietly(hiddenTensor);
            closeQuietly(encResult);
            closeQuietly(maskTensor);
            closeQuietly(idsTensor);
        }
    }

    private String decodeLoop(OnnxTensor maskTensor, OnnxTensor hiddenTensor, long budgetMs)
            throws Exception {
        if (decoderPast != null) {
            try {
                return decodeWithCache(maskTensor, hiddenTensor, budgetMs);
            } catch (Throwable t) {
                // 缓存路径异常时退回全序列重算，保证功能不中断
                lastError = "增量解码失败，已回退：" + t.getMessage();
                decoderPast = null;
            }
        }
        return decodeNoCache(maskTensor, hiddenTensor, budgetMs);
    }

    // ---------- KV cache 增量解码（主路径） ----------

    private String decodeWithCache(OnnxTensor maskTensor, OnnxTensor hiddenTensor, long budgetMs)
            throws Exception {
        final int padId = tokenizer.padId();
        final int eosId = tokenizer.eosId();
        final long deadline = budgetMs >= Long.MAX_VALUE / 2 ? Long.MAX_VALUE
                : System.currentTimeMillis() + budgetMs;

        int[] produced = new int[MAX_NEW_TOKENS];
        int producedCount = 0;
        boolean truncated = false;

        String[] pastNames = new String[LAYERS * 4];
        for (int l = 0; l < LAYERS; l++) {
            pastNames[l * 4] = "past_key_values." + l + ".decoder.key";
            pastNames[l * 4 + 1] = "past_key_values." + l + ".decoder.value";
            pastNames[l * 4 + 2] = "past_key_values." + l + ".encoder.key";
            pastNames[l * 4 + 3] = "past_key_values." + l + ".encoder.value";
        }

        OnnxTensor[] past = new OnnxTensor[LAYERS * 4];
        long[] first = new long[]{padId};
        OnnxTensor firstTensor = null;
        OrtSession.Result r0 = null;
        try {
            // 首步：完整 decoder，一次把 encoder/decoder 的 KV 全部算出来
            firstTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(first), new long[]{1, 1});
            Map<String, OnnxTensor> in0 = new HashMap<>();
            in0.put("input_ids", firstTensor);
            in0.put("encoder_attention_mask", maskTensor);
            in0.put("encoder_hidden_states", hiddenTensor);
            r0 = decoder.run(in0);

            int best = argmaxLast(r0, padId);
            if (best == eosId) return "";

            // decoder_model 输出顺序：logits, 然后每层 [decoder.key, decoder.value, encoder.key, encoder.value]
            for (int l = 0; l < LAYERS; l++) {
                int base = 1 + l * 4;
                past[l * 4] = cloneTensor((OnnxTensor) r0.get(base));
                past[l * 4 + 1] = cloneTensor((OnnxTensor) r0.get(base + 1));
                past[l * 4 + 2] = cloneTensor((OnnxTensor) r0.get(base + 2));
                past[l * 4 + 3] = cloneTensor((OnnxTensor) r0.get(base + 3));
            }

            produced[producedCount++] = best;
            int last = best;

            for (int step = 1; step < MAX_NEW_TOKENS; step++) {
                if (System.currentTimeMillis() > deadline) {
                    truncated = true;
                    break;
                }
                long[] cur = new long[]{last};
                OnnxTensor curTensor = null;
                OrtSession.Result res = null;
                try {
                    curTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(cur), new long[]{1, 1});
                    Map<String, OnnxTensor> feed = new HashMap<>();
                    feed.put("input_ids", curTensor);
                    feed.put("encoder_attention_mask", maskTensor);
                    for (int i = 0; i < past.length; i++) feed.put(pastNames[i], past[i]);
                    res = decoderPast.run(feed);

                    int next = argmaxLast(res, padId);
                    if (next == eosId) break;

                    OnnxTensor[] nextPast = new OnnxTensor[LAYERS * 4];
                    // decoder_with_past 输出：logits, 然后每层 [decoder.key, decoder.value]
                    for (int l = 0; l < LAYERS; l++) {
                        nextPast[l * 4] = cloneTensor((OnnxTensor) res.get(1 + l * 2));
                        nextPast[l * 4 + 1] = cloneTensor((OnnxTensor) res.get(2 + l * 2));
                        // encoder 侧 KV 由首步给出，后续保持不变
                        nextPast[l * 4 + 2] = past[l * 4 + 2];
                        nextPast[l * 4 + 3] = past[l * 4 + 3];
                        // 旧的 decoder KV 已被新值取代
                        closeQuietly(past[l * 4]);
                        closeQuietly(past[l * 4 + 1]);
                    }
                    past = nextPast;

                    produced[producedCount++] = next;
                    last = next;
                } finally {
                    closeQuietly(res);
                    closeQuietly(curTensor);
                }
            }
        } finally {
            for (OnnxTensor t : past) closeQuietly(t);
            closeQuietly(r0);
            closeQuietly(firstTensor);
        }

        int[] out = Arrays.copyOf(produced, producedCount);
        String text = targetVocab.decode(out);
        if (text == null) text = "";
        if (truncated && !text.isEmpty()) text = text + "…";
        return text;
    }

    /** 取最后一步位置上的 logits 做 argmax，屏蔽 <pad>。 */
    private int argmaxLast(OrtSession.Result res, int padId) throws Exception {
        OnnxTensor logits = (OnnxTensor) res.get(0);
        FloatBuffer fb = logits.getFloatBuffer();
        int total = fb.remaining();
        int base = total - VOCAB;
        int best = 0;
        float bestScore = Float.NEGATIVE_INFINITY;
        for (int v = 0; v < VOCAB; v++) {
            if (v == padId) continue;
            float x = fb.get(base + v);
            if (x > bestScore) {
                bestScore = x;
                best = v;
            }
        }
        return best;
    }

    private OnnxTensor cloneTensor(OnnxTensor src) throws Exception {
        long[] shape = src.getInfo().getShape();
        FloatBuffer fb = src.getFloatBuffer();
        FloatBuffer copy = FloatBuffer.allocate(fb.remaining());
        copy.put(fb);
        copy.rewind();
        return OnnxTensor.createTensor(env, copy, shape);
    }

    // ---------- 全序列重算（兜底路径） ----------

    private String decodeNoCache(OnnxTensor maskTensor, OnnxTensor hiddenTensor, long budgetMs)
            throws Exception {
        int padId = tokenizer.padId();
        int eosId = tokenizer.eosId();
        final long deadline = budgetMs >= Long.MAX_VALUE / 2 ? Long.MAX_VALUE
                : System.currentTimeMillis() + budgetMs;

        long[] seq = new long[MAX_NEW_TOKENS + 1];
        seq[0] = padId;
        int len = 1;
        int[] produced = new int[MAX_NEW_TOKENS];
        int producedCount = 0;
        boolean truncated = false;

        for (int step = 0; step < MAX_NEW_TOKENS; step++) {
            if (System.currentTimeMillis() > deadline) {
                truncated = true;
                break;
            }
            long[] cur = Arrays.copyOf(seq, len);
            OnnxTensor curTensor = null;
            OrtSession.Result res = null;
            try {
                curTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(cur), new long[]{1, len});
                Map<String, OnnxTensor> in = new HashMap<>();
                in.put("encoder_attention_mask", maskTensor);
                in.put("input_ids", curTensor);
                in.put("encoder_hidden_states", hiddenTensor);
                res = decoder.run(in);

                int best = argmaxLast(res, padId);
                if (best == eosId) break;
                produced[producedCount++] = best;
                seq[len++] = best;
            } finally {
                closeQuietly(res);
                closeQuietly(curTensor);
            }
        }
        int[] out = Arrays.copyOf(produced, producedCount);
        String text = targetVocab.decode(out);
        if (text == null) text = "";
        if (truncated && !text.isEmpty()) text = text + "…";
        return text;
    }

    private static void closeQuietly(AutoCloseable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Exception ignored) {
        }
    }

    void shutdown() {
        synchronized (loadLock) {
            closeQuietly(encoder);
            closeQuietly(decoder);
            closeQuietly(decoderPast);
            encoder = null;
            decoder = null;
            decoderPast = null;
        }
    }
}
