# StarScout Android

StarScout 的 Android 移植版，与 iOS 版 **1.1.2** 共用同一套 Web 资产。

- 包名：`com.starscout.app`
- 版本：`1.1.2`（versionCode 6）
- minSdk 26 / targetSdk 35
- ABI：`armeabi-v7a` + `arm64-v8a`
- 适配：手机 / 平板，竖屏 / 横屏
- 安装包：**32.96 MB**（universal，双 ABI 合一）

## 与 iOS 版的关系

Web 层（`app.js`、`data.js`、`index.html`、`styles.css`、`manifest.json`、`icons/`）**不复制进本目录**，构建前由 `syncIosAssets` 任务从仓库根目录的 `StarScout/Web` 逐字节同步，因此永远不会与 iOS 版漂移。

平台差异全部在原生侧消化：

| 事项 | iOS | Android |
|---|---|---|
| 翻译通道 | `webkit.messageHandlers.starTranslate` | 注入同形状的 `window.__STAR_BRIDGE__` + `@JavascriptInterface` |
| 离线翻译引擎 | 系统翻译（Apple 语言包，按需下载） | 下载 ONNX 模型（Opus-MT en→zh int8）后纯本机推理 |
| 语言包获取 | 系统弹窗下载 | 设置页 / 详情页触发，应用内下载（断点续传 + 校验） |
| 外链打开 | 系统 Safari / 应用 | 拦截 `x-safari-https://`、`doubao://` 后剥前缀重写；其他链接交系统浏览器 |
| 返回手势 | 边缘返回 | 返回键三级：关弹层 → 回发现页 → 退出 |
| 安全区 | CSS `env(safe-area-inset-*)` | 原生 insets 转成 WebView padding |
| 平板竖屏 | 560px 居中 | 注入 680px 放宽（仅 Android 生效，不改 Web 资产） |
| 更新检测 | 匹配 `.ipa` 资产 | 包装 `StarScoutCore.checkForUpdate`，强制 `platform:'android'`，无 `.apk` 资产时不提示 |

## 离线翻译

与 iOS 一致的「按需下载」形态：APK 内只带 1.4MB 分词词表，模型在首次使用时下载，一次下载后完全离线。

- 编码器 `encoder_model_quantized.onnx`（50.4MB）
- 解码器 `decoder_model_quantized.onnx`（57.1MB，用于首步产出 KV）
- 增量解码 `decoder_with_past_model_quantized.onnx`（53.9MB）
- 合计 161.5MB，存放于应用私有目录 `files/mt`
- 随包词表 `tokenizer.bin`（649KB）、`target_vocab.bin`（0.8MB）

下载实现（`ModelStore.java`）：

- 镜像优先 `hf-mirror.com`，失败自动回落 `huggingface.co`
- HTTP Range 断点续传（`.part` 文件），取消后重下可续
- 完成后校验文件大小与 SHA-256，双重不通过则丢弃重下
- 单文件最多 4 次重试，每次换镜像并退避
- 非 Wi-Fi 环境先弹确认（约 154 MiB）
- 设置页该行实时显示「下载中 N% · x/y MB」，右侧按钮可点「取消」

解码走 KV cache 增量路径，避免每 token 重算整段序列；线程数固定 2（逐 token 解码矩阵很小，多线程只增加调度开销）。

引擎基准（桌面 JVM，8 核）：

| 源文本 | 字符 | 输出 token | 耗时 | 速度 |
|---|---|---|---|---|
| A fast, minimal HTTP framework for Go. | 38 | 14 | 0.49s | 28.7 tok/s |
| StarScout 简介句 | 90 | 27 | 0.83s | 32.6 tok/s |
| 技术描述 | 126 | 33 | 0.98s | 33.5 tok/s |
| 长段落 | 218 | 45 | 1.36s | 33.1 tok/s |

真机实测（HONOR TNA-AN00 / Android 14 / 8 核）：

| 场景 | 结果 |
|---|---|
| 首次完整下载（Wi-Fi） | 43.3s |
| 取消后断点续传 | 39.8s（已下 5.5MB 起算） |
| 短句 19 字 | 853ms |
| 段落 65 字 | 1727ms |
| 长段 87 字 | 1658ms |

## 首次准备

仓库只保存文本，二进制资源全部派生。克隆后先执行：

```powershell
pwsh -File scripts/prepare.ps1
```

该脚本会下载 `source.spm` 与 `vocab.json`（< 2MB），并生成 `tokenizer.bin`、`target_vocab.bin`。

- ONNX 模型**不再需要**准备，运行时按需下载
- 本地离线自测时可加 `-WithModels` 额外下载三个模型（不会打进 APK）
- Web 资产与启动图标无需手动处理，构建时由 `syncIosAssets` 自动从 `../StarScout/` 生成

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
    NativeBridgeScript.java  注入到页面的桥脚本（平板竖屏宽度修正、平台伪装修正）
    WebBridge.java           postMessage/onState、翻译预算、下载流程与进度注入
    TranslationService.java  词表释放、ORT 会话、KV cache 解码
    ModelStore.java          模型按需下载（镜像回落、断点续传、SHA-256 校验）
    UnigramTokenizer.java    纯 Java Unigram 分词（trie + Viterbi）
    TargetVocab.java         id → piece 还原
    StarScoutApp.java        进程单例 + 词表预释放
  app/src/main/assets/mt/    分词词表（模型不随包）
  app/src/main/res/          布局常量、主题、adaptive icon（图标 PNG 由构建生成）
  scripts/                   词表下载与生成
```

## 许可

与上游 StarScout 保持一致。
