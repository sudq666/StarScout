#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从 source.spm + vocab.json 生成 Android 侧使用的 tokenizer.bin，并验证分词一致性。

用法:
    python build_tokenizer.py --mt app/src/main/assets/mt --out app/src/main/assets/mt/tokenizer.bin
"""
import argparse
import json
import os
import struct
import unicodedata

import sentencepiece as spm

ap = argparse.ArgumentParser()
ap.add_argument('--mt', required=True, help='模型目录，需含 source.spm 与 vocab.json')
ap.add_argument('--out', required=True, help='输出 tokenizer.bin 路径')
args = ap.parse_args()

MT = args.mt
OUT = args.out


def load_vocab(mt_dir):
    for name in ('vocab.json', 'hel_vocab.json'):
        p = os.path.join(mt_dir, name)
        if os.path.exists(p):
            return json.load(open(p, encoding='utf-8')), p
    raise SystemExit('未找到 vocab.json')


vocab, vocab_path = load_vocab(MT)
sp = spm.SentencePieceProcessor(model_file=os.path.join(MT, 'source.spm'))
n = sp.get_piece_size()
pieces = [sp.id_to_piece(i) for i in range(n)]
scores = [sp.get_score(i) for i in range(n)]

print('vocab=%s  spm pieces=%d  vocab=%d' % (vocab_path, n, len(vocab)))

missing = [p for p in pieces if p not in vocab]
print('pieces 不在 vocab 中的数量: %d %s' % (len(missing), missing[:6]))

unk_id = vocab.get('<unk>')
eos_id = vocab.get('</s>')
pad_id = vocab.get('<pad>')
print('unk=%s eos=%s pad=%s' % (unk_id, eos_id, pad_id))
if pad_id is None or eos_id is None:
    raise SystemExit('词表缺少 </s> 或 <pad>，vocab.json 不匹配该模型')


# ---------- 归一化（与 Java 侧 UnigramTokenizer 同构） ----------
def normalize(text):
    t = unicodedata.normalize('NFKC', text)
    buf = []
    for ch in t:
        if ch in '\n\r\t':
            buf.append(' ')
            continue
        if unicodedata.category(ch) in ('Cc', 'Cf', 'Co', 'Cs'):
            buf.append(' ')
        else:
            buf.append(ch)
    t = ' '.join(''.join(buf).split())
    if not t:
        return ''
    return (' ' + t).replace(' ', '\u2581')


# ---------- trie + viterbi ----------
trie = {}
for i, p in enumerate(pieces):
    node = trie
    for ch in p:
        node = node.setdefault(ch, {})
    node['#'] = i

NEG = -1e18


def encode(text):
    s = normalize(text)
    if not s:
        return []
    m = len(s)
    best = [NEG] * (m + 1)
    back = [None] * (m + 1)
    best[0] = 0.0
    unk_pen = min(scores[3:]) - 10.0
    for i in range(m):
        if best[i] == NEG:
            continue
        node = trie
        j = i
        while j < m and s[j] in node:
            node = node[s[j]]
            j += 1
            if '#' in node:
                idx = node['#']
                sc = best[i] + scores[idx]
                if sc > best[j]:
                    best[j] = sc
                    back[j] = (i, idx)
        if back[i + 1] is None:
            sc = best[i] + unk_pen
            if best[i + 1] == NEG or sc > best[i + 1]:
                best[i + 1] = sc
                back[i + 1] = (i, -1)
    if back[m] is None:
        return []
    seq = []
    k = m
    while k > 0:
        prev, idx = back[k]
        seq.append(idx)
        k = prev
    seq.reverse()
    out = []
    for idx in seq:
        if idx < 0:
            if out and out[-1] == '<unk>':
                continue
            out.append('<unk>')
        else:
            out.append(pieces[idx])
    return out


samples = [
    'A fast, minimal HTTP framework for Go.',
    'type-safe libraries for building web apps',
    'This is a lightweight download manager written in Kotlin.',
    'Pull request welcome. Please open an issue first.',
    'Apache License 2.0',
    '支持 iOS 与 Android 的代理客户端，内置规则分流。',
    'A terminal emulator for Android with SSH support.',
    'Build: ./gradlew assembleRelease',
    'https://github.com/example/project',
    'AI 代理 / 播放器 / 笔记应用合集',
    'StarScout is a clean-room GitHub browser for iOS that helps you discover open source apps.',
    'It supports favorites, offline translation, release notes and mirror acceleration.',
    'Requires iOS 15.0 or later. Install via TrollStore or SideStore.',
    'The macOS build ships as a universal binary for Apple Silicon and Intel.',
]

ok = 0
bad = []
for s in samples:
    ref = sp.encode_as_pieces(s)
    got = encode(s)
    if ref == got:
        ok += 1
    else:
        bad.append((s, ref, got))
print('\n分词一致率: %d/%d' % (ok, len(samples)))
for s, r, g in bad[:5]:
    print('  DIFF:', s)
    print('    ref:', r)
    print('    got:', g)

os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
with open(OUT, 'wb') as f:
    f.write(b'SPMT')
    f.write(struct.pack('<i', 2))
    f.write(struct.pack('<i', n))
    f.write(struct.pack('<i', unk_id))
    f.write(struct.pack('<i', eos_id))
    f.write(struct.pack('<i', pad_id))
    f.write(struct.pack('<i', 0))
    for p, sc in zip(pieces, scores):
        vid = vocab.get(p, -1)
        b = p.encode('utf-8')
        f.write(struct.pack('<i', vid))
        f.write(struct.pack('<i', len(b)))
        f.write(b)
        f.write(struct.pack('<f', sc))

print('\n已写出 %s (%.1f KB)' % (OUT, os.path.getsize(OUT) / 1024))
