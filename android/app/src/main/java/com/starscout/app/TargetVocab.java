package com.starscout.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** 目标语言词表：id → piece，用于把解码出的 id 还原成中文文本。 */
final class TargetVocab {

    private final String[] byId;
    private final int unkId;
    private final int eosId;
    private final int padId;

    TargetVocab(File bin, int unkId, int eosId, int padId) throws IOException {
        this.unkId = unkId;
        this.eosId = eosId;
        this.padId = padId;
        byte[] all;
        try (InputStream in = new BufferedInputStream(new FileInputStream(bin), 1 << 16)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(1024, bin.length()));
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            all = out.toByteArray();
        }
        ByteBuffer bb = ByteBuffer.wrap(all).order(ByteOrder.LITTLE_ENDIAN);
        byte[] magic = new byte[4];
        bb.get(magic);
        if (magic[0] != 'T' || magic[1] != 'V' || magic[2] != 'O' || magic[3] != 'C') {
            throw new IOException("target_vocab.bin 魔数错误");
        }
        int count = bb.getInt();
        byId = new String[count];
        for (int i = 0; i < count; i++) {
            int len = bb.getInt();
            byte[] buf = new byte[len];
            bb.get(buf);
            byId[i] = new String(buf, "UTF-8");
        }
    }

    String piece(int id) {
        if (id < 0 || id >= byId.length) return "";
        return byId[id];
    }

    /** 把 id 序列拼成中文文本：去掉特殊标记与 task token，▁ 还原为空格，清理中文之间的多余空格。 */
    String decode(int[] ids) {
        StringBuilder sb = new StringBuilder(ids.length * 2);
        for (int id : ids) {
            if (id == eosId || id == padId) continue;
            String p = piece(id);
            if (p == null || p.isEmpty()) continue;
            if (p.charAt(0) == '<' && p.charAt(p.length() - 1) == '>') continue;
            if (p.charAt(0) == '>' && p.charAt(p.length() - 1) == '<') continue;
            if (id == unkId) continue;
            sb.append(p);
        }
        String s = sb.toString().replace('\u2581', ' ').trim();
        s = s.replaceAll("(?<=[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]) (?=[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF])", "");
        s = s.replaceAll("(?<=[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]) (?=[，。、；：！？（）《》〈〉“”‘’…—])", "");
        s = s.replaceAll("(?<=[，。、；：！？（）《》〈〉“”‘’…—]) (?=[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF])", "");
        s = s.replaceAll(" +([，。、；：！？])", "$1");
        return s;
    }
}
