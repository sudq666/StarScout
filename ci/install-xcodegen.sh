#!/usr/bin/env bash
# 安装 XcodeGen（Codemagic mac 机器自带 Homebrew）。已装则直接复用，避免重复下载。
set -euo pipefail

export HOMEBREW_NO_AUTO_UPDATE=1
export HOMEBREW_NO_INSTALL_CLEANUP=1
export HOMEBREW_NO_ENV_HINTS=1

if ! command -v xcodegen >/dev/null 2>&1; then
  brew install xcodegen
fi

xcodegen --version
