# 首次准备：生成分词词表（ONNX 模型不再打进 APK，改为运行时按需下载，无需在此准备）
# 用法: pwsh -File scripts/prepare.ps1
#      pwsh -File scripts/prepare.ps1 -WithModels   # 离线环境自测时额外下载模型，仅供本地验证使用

param(
    [switch]$WithModels
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$mt = Join-Path $root 'app\src\main\assets\mt'
New-Item -ItemType Directory -Force -Path $mt | Out-Null

$base = 'https://hf-mirror.com/Xenova/opus-mt-en-zh/resolve/main'

# 分词器只依赖 source.spm（SentencePiece）与 vocab.json，两文件均 < 2MB
$spm  = Join-Path $mt 'source.spm'
$vocab = Join-Path $mt 'vocab.json'
foreach ($f in @(
    @{ remote = 'source.spm'; local = $spm;   min = 500000 },
    @{ remote = 'vocab.json'; local = $vocab; min = 1000000 }
)) {
    if ((Test-Path $f.local) -and ((Get-Item $f.local).Length -ge $f.min)) {
        Write-Host "跳过（已存在）: $($f.remote)"
        continue
    }
    Write-Host "下载: $($f.remote)"
    & curl.exe -L --retry 3 --retry-delay 2 --connect-timeout 30 -o $f.local "$base/$($f.remote)"
    if (-not (Test-Path $f.local) -or (Get-Item $f.local).Length -lt $f.min) {
        throw "下载失败或文件不完整: $($f.remote)"
    }
}

Write-Host '生成分词词表…'
& python (Join-Path $PSScriptRoot 'build_tokenizer.py') --mt $mt --out (Join-Path $mt 'tokenizer.bin')
if ($LASTEXITCODE -ne 0) { throw '生成 tokenizer.bin 失败' }

& python (Join-Path $PSScriptRoot 'build_target_vocab.py') --mt $mt --out (Join-Path $mt 'target_vocab.bin')
if ($LASTEXITCODE -ne 0) { throw '生成 target_vocab.bin 失败' }

if ($WithModels) {
    Write-Host '额外下载 ONNX（仅本地验证用，不会打进 APK）…'
    foreach ($f in @(
        @{ remote = 'onnx/encoder_model_quantized.onnx';          local = 'encoder_model_quantized.onnx';          min = 40000000 },
        @{ remote = 'onnx/decoder_model_quantized.onnx';           local = 'decoder_model_quantized.onnx';           min = 40000000 },
        @{ remote = 'onnx/decoder_with_past_model_quantized.onnx'; local = 'decoder_with_past_model_quantized.onnx'; min = 40000000 }
    )) {
        $out = Join-Path $mt $f.local
        if ((Test-Path $out) -and ((Get-Item $out).Length -ge $f.min)) { continue }
        & curl.exe -L --retry 3 --retry-delay 2 --connect-timeout 30 -o $out "$base/$($f.remote)"
    }
}

Write-Host '全部就绪。'
