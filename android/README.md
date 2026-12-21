# StarScout Android

StarScout 的 Android 移植版，与 iOS 版 **1.1.2** 共用同一套 Web 资产。

- 包名：`com.starscout.app`
- 版本：`1.1.2`（versionCode 6）
- minSdk 26 / targetSdk 35
- ABI：`armeabi-v7a` + `arm64-v8a`
- 适配：手机 / 平板，竖屏 / 横屏

## 与 iOS 版的关系

Web 层（`app.js`、`data.js`、`index.html`、`styles.css`、`manifest.json`、`icons/`）**不复制进本目录**，构建前由 `syncIosAssets` 任务从仓库根目录的 `StarScout/Web` 逐字节同步，因此永远不会与 iOS 版漂移。

平台差异全部在原生侧消化：

| 事项 | iOS | Android |
|---|---|---|
| 翻译通道 | `webkit.messageHandlers.starTranslate` | 注入同形状的 `window.__STAR_BRIDGE__` + `@JavascriptInterface` |
| 离线翻译引擎 | 系统翻译（Apple） | 内置 ONNX 模型（Opus-MT en→zh int8），纯本机推理 |
| 外链打开 | 系统 Safari / 应用 | 拦截 `x-safari-https://`、`doubao://` 后剥前缀重写 |
| 返回手势 | 边缘返回 | 返回键三级：关弹层 → 回发现页 → 退出 |
| 安全区 | CSS `env(safe-area-inset-*)` | 原生 insets 转成 WebView padding |
| 平板竖屏 | 560px 居中 | 注入 680px 放宽（仅 Android 生效，不改 Web 资产） |

## 离线翻译

不联网，装完即用。模型来自 [Xenova/opus-mt-en-zh](https://huggingface.co/Xenova/opus-mt-en-zh) 的 int8 量化 ONNX。

- 编码器 `encoder_model_quantized.onnx`（50.4MB）
- 解码器 `decoder_model_quantized.onnx`（57.1MB，用于首步产出 KV）
- 增量解码 `decoder_with_past_model_quantized.onnx`（53.9MB）
- 词表 `tokenizer.bin`（649KB）、`target_vocab.bin`（0.8MB）

解码走 KV cache 增量路径，避免每 token 重算整段序列；线程数固定 2（逐 token 解码矩阵很小，多线程只增加调度开销）。

实测（桌面 JVM，8 核）：

| 源文本 | 字符 | 输出 token | 耗时 | 速度 |
|---|---|---|---|---|
| A fast, minimal HTTP framework for Go. | 38 | 14 | 0.49s | 28.7 tok/s |
| StarScout 简介句 | 90 | 27 | 0.83s | 32.6 tok/s |
| 技术描述 | 126 | 33 | 0.98s | 33.5 tok/s |
| 长段落 | 218 | 45 | 1.36s | 33.1 tok/s |

首次启动会把模型从 assets 释放到私有目录（约 163MB），之后不再重复。

## 首次准备

仓库只保存文本，二进制资源全部派生。克隆后先执行：

```powershell
pwsh -File scripts/prepare.ps1
```

该脚本会：

1. 下载三个 ONNX 模型到 `app/src/main/assets/mt/`
2. 从模型包内的 `source.spm` 与 `vocab.json` 生成 `tokenizer.bin`、`target_vocab.bin`

Web 资产与启动图标无需手动处理，构建时由 `syncIosAssets` 自动从 `../StarScout/` 生成。

## 构建

需要 JDK 17、Android SDK（build-tools 35、platform 35）。

```powershell
gradle :app:assembleDebug     # 调试包
gradle :app:assembleRelease   # 签名正式包
```

签名配置从 `keystore.properties` 读取（不入库），缺失时自动回退到 debug 签名：

```properties
storeFile=/absolute/path/starscout-release.jks
storePassword=****
keyAlias=starscout
keyPassword=****
```

## 目录

```
android/
  app/src/main/java/com/starscout/app/
    MainActivity.java        WebView 宿主、资产注入、外链路由、insets、返回键
    NativeBridgeScript.java  注入到页面的桥脚本（含平板竖屏宽度修正）
    WebBridge.java           postMessage/onState，12.5s 翻译预算
    TranslationService.java  模型释放、ORT 会话、KV cache 解码
    UnigramTokenizer.java    纯 Java Unigram 分词（trie + Viterbi）
    TargetVocab.java         id → piece 还原
    StarScoutApp.java        进程单例 + 首启后台释放模型
  app/src/main/res/          布局常量、主题、adaptive icon（图标 PNG 由构建生成）
  scripts/                   模型下载、词表生成
```

## 许可

与上游 StarScout 保持一致。
