#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从 vocab.json 生成 id → piece 的目标词表 target_vocab.bin。

用法:
    python build_target_vocab.py --mt app/src/main/assets/mt --out app/src/main/assets/mt/target_vocab.bin
"""
import argparse
import json
import os
import struct

ap = argparse.ArgumentParser()
ap.add_argument('--mt', required=True, help='模型目录，需含 vocab.json')
ap.add_argument('--out', required=True, help='输出 target_vocab.bin 路径')
args = ap.parse_args()


def load_vocab(mt_dir):
    for name in ('vocab.json', 'hel_vocab.json'):
        p = os.path.join(mt_dir, name)
        if os.path.exists(p):
            return json.load(open(p, encoding='utf-8')), p
    raise SystemExit('未找到 vocab.json')


vocab, vocab_path = load_vocab(args.mt)
items = sorted(vocab.items(), key=lambda kv: kv[1])
count = items[-1][1] + 1
print('vocab=%s  size=%d  max id=%d' % (vocab_path, len(items), items[-1][1]))

os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
with open(args.out, 'wb') as f:
    f.write(b'TVOC')
    f.write(struct.pack('<i', count))
    # 缺失 id 补空串，保证下标即 id
    table = [''] * count
    for piece, vid in items:
        table[vid] = piece
    for piece in table:
        b = piece.encode('utf-8')
        f.write(struct.pack('<i', len(b)))
        f.write(b)

print('已写出 %s (%.2f MB)' % (args.out, os.path.getsize(args.out) / 1048576))
