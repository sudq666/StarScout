#!/usr/bin/env bash
# 首次准备：下载分词器源文件并生成本地 tokenizer / target_vocab（ONNX 模型不打进 APK，运行时按需下载）。
# 用法: bash scripts/prepare.sh   （在 android/ 目录或任意位置运行均可，脚本按自身位置定位根目录）
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mt="$root/app/src/main/assets/mt"
mkdir -p "$mt"

MIRROR='https://hf-mirror.com/Xenova/opus-mt-en-zh/resolve/main'
HF='https://huggingface.co/Xenova/opus-mt-en-zh/resolve/main'

fetch() {
  local remote="$1" min="$2"
  local local="$mt/$remote"
  if [[ -f "$local" && "$(stat -c%s "$local")" -ge "$min" ]]; then
    echo "跳过（已存在）: $remote"
    return 0
  fi
  echo "下载: $remote"
  local ok=0
  for base_url in "$MIRROR" "$HF"; do
    if curl -L --retry 3 --retry-delay 2 --connect-timeout 30 -o "$local" "$base_url/$remote"; then
      if [[ -f "$local" && "$(stat -c%s "$local")" -ge "$min" ]]; then ok=1; break; fi
    fi
    echo "  上游 $base_url 未取到完整文件，尝试下一个"
  done
  if [[ "$ok" -ne 1 ]]; then
    echo "下载失败或文件不完整: $remote" >&2
    exit 1
  fi
}

fetch source.spm 500000
fetch vocab.json 1000000

PY=python3
if ! command -v python3 >/dev/null 2>&1; then PY=python; fi

"$PY" "$root/scripts/build_tokenizer.py" --mt "$mt" --out "$mt/tokenizer.bin"
"$PY" "$root/scripts/build_target_vocab.py" --mt "$mt" --out "$mt/target_vocab.bin"

echo '全部就绪。'
