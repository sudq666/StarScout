# 首次准备：下载离线翻译模型并生成分词词表
# 用法: pwsh -File scripts/prepare.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$mt = Join-Path $root 'app/src/main/assets/mt'
New-Item -ItemType Directory -Force -Path $mt | Out-Null

$base = 'https://hf-mirror.com/Xenova/opus-mt-en-zh/resolve/main'
$files = @(
    @{ remote = 'onnx/encoder_model_quantized.onnx';            local = 'encoder_model_quantized.onnx';            min = 40000000 },
    @{ remote = 'onnx/decoder_model_quantized.onnx';             local = 'decoder_model_quantized.onnx';             min = 40000000 },
    @{ remote = 'onnx/decoder_with_past_model_quantized.onnx';   local = 'decoder_with_past_model_quantized.onnx';   min = 40000000 },
    @{ remote = 'source.spm';                                    local = 'source.spm';                               min = 500000 },
    @{ remote = 'vocab.json';                                    local = 'vocab.json';                               min = 1000000 }
)

# curl 在 Windows 为 curl.exe，在 Linux/macOS 为 curl
$curl = if (Get-Command curl.exe -ErrorAction SilentlyContinue) { 'curl.exe' } else { 'curl' }
$python = if (Get-Command python -ErrorAction SilentlyContinue) { 'python' } else { 'python3' }

foreach ($f in $files) {
    $out = Join-Path $mt $f.local
    if ((Test-Path $out) -and ((Get-Item $out).Length -ge $f.min)) {
        Write-Host "跳过（已存在）: $($f.local)"
        continue
    }
    Write-Host "下载: $($f.remote)"
    & $curl -L --retry 3 --retry-delay 2 --connect-timeout 30 -o $out "$base/$($f.remote)"
    if (-not (Test-Path $out) -or (Get-Item $out).Length -lt $f.min) {
        throw "下载失败或文件不完整: $($f.remote)"
    }
    Write-Host ("  完成 {0:N1} MB" -f ((Get-Item $out).Length / 1MB))
}

Write-Host '生成分词词表…'
& $python (Join-Path $PSScriptRoot 'build_tokenizer.py') --mt $mt --out (Join-Path $mt 'tokenizer.bin')
if ($LASTEXITCODE -ne 0) { throw '生成 tokenizer.bin 失败' }

& $python (Join-Path $PSScriptRoot 'build_target_vocab.py') --mt $mt --out (Join-Path $mt 'target_vocab.bin')
if ($LASTEXITCODE -ne 0) { throw '生成 target_vocab.bin 失败' }

Write-Host '全部就绪。'
