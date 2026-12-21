#!/usr/bin/env bash
# StarScout 免签名 IPA 构建：xcodegen 生成工程 → xcodebuild archive → Payload 打包。
# 可在 Codemagic（CM_BUILD_DIR 由平台注入）或本地 mac 上执行。
set -euo pipefail

ROOT="${CM_BUILD_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
APP="StarScout"
SCHEME="${SCHEME:-$APP}"
BUILD="$ROOT/build"
ARCHIVE="$BUILD/$APP.xcarchive"

cd "$ROOT"
xcodegen generate

rm -rf "$BUILD"
mkdir -p "$BUILD/Payload"

xcodebuild \
  -project "$APP.xcodeproj" \
  -scheme "$SCHEME" \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -archivePath "$ARCHIVE" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  archive 2>&1 | tee "$BUILD/xcodebuild.log"

cp -R "$ARCHIVE/Products/Applications/$APP.app" "$BUILD/Payload/"

cd "$BUILD"
rm -f "$APP.ipa"
# -D 不写目录条目：发布用 IPA 只保留文件项，体积更小、解包更干净。
zip -D -qry "$APP.ipa" Payload

echo "IPA ready: $BUILD/$APP.ipa"
unzip -l "$APP.ipa"
