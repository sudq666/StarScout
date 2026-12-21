# StarScout Android

StarScout 的 Android 移植版，与 iOS 版 **1.1.2** 共用同一套 Web 资产。

- 包名：`com.starscout.app`
- 版本：`1.1.2`（versionCode 6）
- minSdk 26 / targetSdk 35
- ABI：`armeabi-v7a` + `arm64-v8a`（单包 universal，194MB）
- 适配：手机 / 平板，竖屏 / 横屏

## 与 iOS 版的关系

Web 层（`app.js`、`data.js`、`index.html`、`styles.css`、`manifest.json`、`icons/`）**不复制进本目录**，构建前由 `syncIosAssets` 任务从仓库根目录的 `StarScout/Web` 逐字节同步，因此永远不会与 iOS 版漂移。

平台差异全部在原生侧消化：

| 事项 | iOS | Android |
|---|---|---|
| 翻译通道 | `webkit.messageHandlers.starTranslate` | 注入同形状的 `window.__STAR_BRIDGE__` + `@JavascriptInterface` |
| 离线翻译引擎 | 系统翻译（Apple） | 内置 ONNX 模型（Opus-MT en→zh int8），纯本机推理 |
| 外链打开 | Safari / 应用跳转 | 拦截 `x-safari-https://`、`doubao://` 后剥前缀，交系统浏览器（Custom Tabs 优先，失败退 ACTION_VIEW） |
| `target=_blank` | 新窗口 | WebView 关多窗口，注入脚本改写为 `_self`，否则点击被丢弃 |
| 系统分享 | `navigator.share` 原生支持 | WebView 无 Web Share，注入 polyfill → `StarScoutHost.share` → `ACTION_SEND` 选择器 |
| 下载提示文案 | 「Safari 中打开」 | 安卓侧替换为「系统浏览器中打开」（不改 Web 资产） |
| 返回手势 | 边缘返回 | 返回键三级：关弹层 → 回发现页 → 退出 |
| 安全区 | CSS `env(safe-area-inset-*)` | 原生 insets：纵向避让状态栏/导航栏/输入法，横向满幅 |
| 平板竖屏 | 560px 居中 | 注入 680px 放宽（Android 生效，不改 Web 资产） |
| 窄屏字体 | 苹方，≤360pt 降级 | 安卓中文字体更宽，降级区间延伸到 420pt（标题、顶栏、统计块） |

## 离线翻译

不联网，装完即用。模型来自 [Xenova/opus-mt-en-zh](https://huggingface.co/Xenova/opus-mt-en-zh) 的 int8 量化 ONNX。

- 编码器 `encoder_model_quantized.onnx`（50.4MB）
- 解码器 `decoder_model_quantized.onnx`（57.1MB，用于首步产出 KV）
- 增量解码 `decoder_with_past_model_quantized.onnx`（53.9MB）
- 词表 `tokenizer.bin`（649KB）、`target_vocab.bin`（0.8MB）

解码走 KV cache 增量路径，避免每 token 重算整段序列；线程数固定 2（逐 token 解码矩阵很小，多线程只增加调度开销）。

## 真机验证（1.1.2）

设备：HONOR TNA-AN00，Android 14（SDK 34），1200×2652 @520dpi，arm64-v8a。

翻译耗时（`MtBench`，两轮取热态）：

| 源字符 | 输出字数 | 冷 | 热 |
|---|---|---|---|
| 38 | 19 | 964ms | 514ms |
| 165 | 65 | 1851ms | 1701ms |
| 293 | 87 | 1755ms | 1700ms |

约 30–35 tok/s，与桌面 JVM 持平；12.5s 预算可覆盖 1000 字符级分块。首次启动：模型释放 445ms、会话加载 1376ms，约 2s 后翻译就绪。

已验证：冷启动 475ms、五视图 + 五弹层、收藏/取消收藏/长按移除、搜索与筛选、系统分享面板、外链→Firefox Custom Tabs、`doubao://` 无客户端时回落网页、返回键三级、字号/强调色切换、手机横屏分栏、平板竖屏 680px、平板横屏分栏。

已知限制：

- APK 194MB（内置 163MB 模型），未做按 ABI 拆分。
- 本仓库不保存二进制，APK 需通过 CI artifact 或手动上传到 Release。
- 模型为通用领域小模型，专业术语（如 `Master programming` → “掌握程序”）仍会有偏差。

### 跑测速

```bash
adb shell am start -n com.starscout.app/.MainActivity --ez bench true
adb logcat -d -s StarScoutMT:*
```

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

## 发布 APK

`.github/workflows/android.yml` 已就位，无需本地环境：

- `workflow_dispatch`：在 Actions 页点一次 Run workflow，产物在 run 的 Artifacts 里
- `push tag android-v*`：自动构建并挂到对应 Release（同时供应用内更新检测拉取 `.apk` 资产）

如需签名正式包，在仓库 Secrets 配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_STORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`，否则默认 debug 签名。

## 目录

```
android/
  app/src/main/java/com/starscout/app/
    MainActivity.java        WebView 宿主、资产注入、外链路由、insets、返回键、原生分享
    NativeBridgeScript.java  注入到页面的桥脚本（布局修正、_blank 改写、share polyfill、文案补丁）
    WebBridge.java           postMessage/onState/share，12.5s 翻译预算
    TranslationService.java  模型释放、ORT 会话、KV cache 解码
    UnigramTokenizer.java    纯 Java Unigram 分词（trie + Viterbi）
    TargetVocab.java         id → piece 还原
    StarScoutApp.java        进程单例 + 首启后台释放模型
    MtBench.java             真机测速入口（--ez bench true）
  app/src/main/res/          主题、颜色、字符串、adaptive icon（图标 PNG 由构建生成）
  scripts/                   模型下载、词表生成
```

## 许可

与上游 StarScout 保持一致。
