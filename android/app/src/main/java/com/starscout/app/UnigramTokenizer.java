package com.starscout.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 纯 Java 的 SentencePiece Unigram 分词器。
 * 数据由 tools/build_tokenizer.py 从 source.spm + vocab.json 导出为 tokenizer.bin。
 * 不依赖任何 native 库，双 ABI 无额外体积。
 */
final class UnigramTokenizer {

    private static final char SPIECE_UNDERLINE = '\u2581';
    private static final float NEG = -1.0e18f;

    private static final class Node {
        final Map<Character, Node> next = new HashMap<>(2);
        int piece = -1;
    }

    private final String[] pieces;
    private final int[] vocabIds;
    private final float[] scores;
    private final Node root = new Node();
    private final int unkId;
    private final int eosId;
    private final int padId;
    private final float unkPenalty;

    UnigramTokenizer(File bin) throws IOException {
        byte[] all = readAll(bin);
        ByteBuffer bb = ByteBuffer.wrap(all).order(ByteOrder.LITTLE_ENDIAN);
        byte[] magic = new byte[4];
        bb.get(magic);
        if (magic[0] != 'S' || magic[1] != 'P' || magic[2] != 'M' || magic[3] != 'T') {
            throw new IOException("tokenizer.bin 魔数错误");
        }
        bb.getInt(); // version
        int count = bb.getInt();
        unkId = bb.getInt();
        eosId = bb.getInt();
        padId = bb.getInt();
        bb.getInt(); // reserved

        pieces = new String[count];
        vocabIds = new int[count];
        scores = new float[count];
        float min = Float.MAX_VALUE;
        for (int i = 0; i < count; i++) {
            int vid = bb.getInt();
            int len = bb.getInt();
            byte[] buf = new byte[len];
            bb.get(buf);
            float sc = bb.getFloat();
            String piece = new String(buf, "UTF-8");
            pieces[i] = piece;
            vocabIds[i] = vid;
            scores[i] = sc;
            if (i > 2 && sc < min) min = sc;

            Node node = root;
            for (int c = 0; c < piece.length(); c++) {
                node = node.next.computeIfAbsent(piece.charAt(c), k -> new Node());
            }
            node.piece = i;
        }
        unkPenalty = (min == Float.MAX_VALUE ? -10f : min) - 10f;
    }

    private static byte[] readAll(File f) throws IOException {
        try (InputStream in = new BufferedInputStream(new FileInputStream(f), 1 << 16)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(1024, f.length()));
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    int unkId() { return unkId; }
    int eosId() { return eosId; }
    int padId() { return padId; }

    /** 归一化：NFKC + 控制字符转空格 + 空白折叠 + 句首补空格 + 空格转 ▁ */
    static String normalize(String text) {
        if (text == null) return "";
        String t = Normalizer.normalize(text, Normalizer.Form.NFKC);
        StringBuilder sb = new StringBuilder(t.length() + 8);
        for (int i = 0; i < t.length(); i++) {
            char ch = t.charAt(i);
            if (ch == '\n' || ch == '\r' || ch == '\t') {
                sb.append(' ');
                continue;
            }
            int type = Character.getType(ch);
            if (type == Character.CONTROL || type == Character.FORMAT
                    || type == Character.PRIVATE_USE || type == Character.SURROGATE
                    || type == Character.UNASSIGNED) {
                sb.append(' ');
            } else {
                sb.append(ch);
            }
        }
        String flat = collapseSpaces(sb);
        if (flat.isEmpty()) return "";
        StringBuilder out = new StringBuilder(flat.length() + 1);
        out.append(SPIECE_UNDERLINE);
        for (int i = 0; i < flat.length(); i++) {
            char ch = flat.charAt(i);
            out.append(ch == ' ' ? SPIECE_UNDERLINE : ch);
        }
        return out.toString();
    }

    private static String collapseSpaces(CharSequence src) {
        StringBuilder sb = new StringBuilder(src.length());
        boolean pendingSpace = false;
        for (int i = 0; i < src.length(); i++) {
            char ch = src.charAt(i);
            if (ch == ' ') {
                pendingSpace = sb.length() > 0;
                continue;
            }
            if (pendingSpace) {
                sb.append(' ');
                pendingSpace = false;
            }
            sb.append(ch);
        }
        return sb.toString();
    }

    /** 编码为模型词表 id 序列；连续未知字符合并为一个 unk。 */
    int[] encode(String text) {
        String s = normalize(text);
        if (s.isEmpty()) return new int[0];
        int n = s.length();
        float[] best = new float[n + 1];
        boolean[] has = new boolean[n + 1];
        int[] backPrev = new int[n + 1];
        int[] backPiece = new int[n + 1];
        Arrays.fill(best, NEG);
        best[0] = 0f;
        has[0] = true;

        for (int i = 0; i < n; i++) {
            if (!has[i]) continue;
            Node node = root;
            for (int j = i; j < n; j++) {
                node = node.next.get(s.charAt(j));
                if (node == null) break;
                if (node.piece >= 0) {
                    float sc = best[i] + scores[node.piece];
                    int end = j + 1;
                    if (!has[end] || sc > best[end]) {
                        has[end] = true;
                        best[end] = sc;
                        backPrev[end] = i;
                        backPiece[end] = node.piece;
                    }
                }
            }
            if (!has[i + 1]) {
                has[i + 1] = true;
                best[i + 1] = best[i] + unkPenalty;
                backPrev[i + 1] = i;
                backPiece[i + 1] = -1;
            }
        }
        if (!has[n]) return new int[0];

        List<Integer> rev = new ArrayList<>();
        int k = n;
        while (k > 0) {
            int p = backPiece[k];
            rev.add(p >= 0 ? vocabIds[p] : unkId);
            k = backPrev[k];
        }
        int[] ids = new int[rev.size()];
        for (int i = 0; i < rev.size(); i++) ids[i] = rev.get(rev.size() - 1 - i);

        // 合并相邻 unk，与 sentencepiece 行为一致
        int w = 0;
        for (int i = 0; i < ids.length; i++) {
            if (i > 0 && ids[i] == unkId && ids[w - 1] == unkId) continue;
            ids[w++] = ids[i];
        }
        return Arrays.copyOf(ids, w);
    }

    /** 单元测试用：返回切分后的原始 piece 串。 */
    List<String> encodePieces(String text) {
        String s = normalize(text);
        List<String> out = new ArrayList<>();
        int[] ids = encode(text);
        for (int id : ids) {
            out.add(id == unkId ? "<unk>" : idOf(id));
        }
        return out;
    }

    private String idOf(int vocabId) {
        for (int i = 0; i < vocabIds.length; i++) {
            if (vocabIds[i] == vocabId) return pieces[i];
        }
        return "<unk>";
    }
}
