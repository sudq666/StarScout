# StarScout 三端跨端开发经验记录（Engineering Notes）

> 本文沉淀 v1.0.1 三端（iOS IPA / Android 手机 / Android TV）开发过程中的工程决策、跨端差异、踩坑与规避、打包发布教训与回归方法。
> README 讲「做了什么」，本文讲「怎么做、为什么、容易踩什么坑」，供后续同类 Web 套壳多端项目复用。

## 1. 项目背景与适用前提

- **形态**：一套共用 Web 内核 + 三个原生壳（WKWebView / Android WebView ×2），只读展示 GitHub 等平台公开项目的发布信息，不托管安装包、不携带账号凭据。
- **三端**：iOS（iPhone / iPad Universal）、Android 手机 / 平板、Android TV。
- **适用场景**：内容以网页呈现、需在 iOS / Android / 大屏多端交付、交互差异主要集中在导航与输入方式的套壳应用。

## 2. 总体架构决策（先定边界，再写代码）

### 2.1 一套 Web 内核，壳只做宿主

- 分层：`data.js`（离线目录数据 + 分类 / 格式化纯函数）→ `Core`（`StarScoutCore`，副作用轻、可在 Node vm 直接运行）→ 浏览器控制器（DOM 渲染 / 事件 / 桥接）。
- 壳的职责边界：加载本地页面、外链路由、原生桥接、系统返回键与生命周期；**不把业务逻辑下沉到壳**。

### 2.2 为什么 TV 单独一套前端

- 手机端 `app.js` 面向触摸 / 竖屏 / 滚动，DOM 结构与控制器耦合；TV 需要大屏九宫格、遥控器焦点层、弹层焦点栈。强行复用手机 `app.js`，等于要在内部塞两套导航模型，风险很高。
- 做法：TV 独立 `tv.html` / `tv-app.js` / `tv-app.css`，共用 `data.js` 离线目录与平台推断口径，**不依赖手机 `app.js`**。

### 2.3 复用基线原则（本次开发定的硬口径）

- 内容能力（搜索、翻译、README、Release 资产、收藏、镜像兜底等）一律以已调试通过的手机版为基线照搬对齐，TV 不另造一套逻辑。
- TV 只新做两件事：大屏 UI、遥控器（D-pad）焦点 / 翻页 / 返回交互。
- 反过来，TV 已定稿的 UI / 控件 / 配色不回搬手机；手机版的平台颜色与图标标识移植到 TV 的 `PLATFORM_CONF`。

## 3. 三端宿主壳实现要点与差异

| 维度 | iOS（WKWebView） | Android 手机（WebView 宿主） | Android TV（WebView 壳） |
| --- | --- | --- | --- |
| 容器 / 加载 | `loadFileURL` 加载 bundle 内 `Web/index.html` | Android WebView 宿主 | `WebViewAssetLoader` 本地 assets 映射到虚拟域名 |
| 外链处理 | 离页 http(s) 交系统浏览器，弹层不新建 WebView | 随系统浏览器 | 站内资产放行，其余交系统浏览器，无可开浏览器时 Toast 提示 |
| 系统返回 | 手势 / 系统返回键 | 三级：关弹层 → 回发现页 → 退出 | 原生返回键读前端回写状态，逐级回退 |
| 原生桥接 | `WKScriptMessageHandler`（离线翻译） | 按需下载离线翻译模型 | `TvBridge` 回写导航状态供返回键判断 |

### 3.1 iOS（WKWebView）

- `loadFileURL` 加载 bundle 内 Web 目录，`allowingReadAccessTo` 整个 Web 文件夹。
- `atDocumentStart` 注入原生标记脚本（平台标识、原生桥开关），供 Web 层探测壳环境。
- 离线翻译走 `WKScriptMessageHandler`（`starTranslate`）：Web 发 `{action,id,text}`，原生回写 `window.__STAR_NATIVE_TRANSLATION__`。
- 外链：`file/about/blob/data` 内嵌放行；http(s) 离页链接交系统浏览器并 `cancel`；弹层不新建额外 `WKWebView`。
- 交互收口：锁 scrollView 双指 / 双击缩放、禁前进后退手势、背景色与深色对齐。
- 进程终止 `webContentProcessDidTerminate` 重载本地页；状态存 localStorage，重载可恢复会话。

### 3.2 Android 手机（WebView 宿主）

- 系统返回键三级：关弹层 → 回发现页 → 退出。
- 离线翻译按需下载模型，一次下载后纯本机推理。

### 3.3 Android TV（WebView 壳）

- `WebViewAssetLoader` 把本地 assets 映射到 `https://appassets.androidplatform.net` 虚拟域名，规避 `file://` 跨域与安全限制。
- `TvBridge` JS 接口回写 `{当前视图, 是否弹层, 是否顶层可退出}`；原生返回键据此决定退出还是调前端 `back()`，实现逐级回退（详情层 → 主页 → 退出）。
- 外链：站内资产放行，其余 http(s) 交系统浏览器；无浏览器可开时 Toast 提示。
- 安全收紧：禁 file / content 访问、禁多窗口自动开、禁缩放、禁地理定位；开 DOM / DB 存储；`DEBUG` 开 WebContents 调试。
- Manifest 兼容：`touchscreen` 非 required、`leanback` 非 required，声明 `LEANBACK_LAUNCHER` 类别，保证无触屏盒子可安装；`configChanges` 全配，防横竖屏 / 尺寸变化重建。

## 4. Web 内核关键设计与踩坑实录

### 4.1 纯逻辑与视图分离，才好做无浏览器回归

- `Core` 不碰 DOM / fetch，网络可注入 `fetchImpl`；Node vm 沙箱喂最小运行时（console / setTimeout / AbortController / Date / Map / Set …）即可跑断言。
- vm 跨 realm 原型不一致，深比较先 JSON 序列化再比对。

### 4.2 存储契约与键位隔离

- 手机端 `ss-` 前缀；TV 端 `ss_tv_` 前缀，避免两套前端共用 WebView 存储时键位串扰。
- 所有 localStorage 读写 try/catch 包裹（隐私模式 / 存储异常不崩）。
- 缓存上限：持久 releases 12 个仓库、README 20 篇；会话内存缓存 5 分钟。

### 4.3 详情状态机：token 递增防旧详情回填（踩坑）

- **现象**：详情顶部简介正确，但「项目介绍」残留 / 串成上一个项目的 README 句子。
- **根因**：README / 译文是异步回填，打开下一个项目时上一条的异步回调晚到，把旧文案写进了新详情。
- **修复**：`detailState.token` 每次打开详情 +1；回调先比对 token 与当前 app，不一致直接丢弃；每次打开把 README / 译文 / 翻译标记全部重置为空。
- **同类防护**：在线列表用 ticket 序号（`discoveryTicket` / `searchTicket`），旧响应到了直接丢弃，不覆盖更新结果。

### 4.4 搜索：本地即时 + 按需在线，先占位再回填

- 输入变化先本地过滤；点搜索 / 回车才发在线请求。联网期间先以本地结果占位，在线结果回填，避免空白。
- 触发条件：关键词 ≥2 字符，或匹配 `owner/repo` 引用（直查仓库 API）；短词不发起在线检索。
- 历史：搜索统计去重合并计数，按时间倒序展示最近 6 条；内置热门词；建议条含历史 + 热词 + 累计搜索次数。

### 4.5 翻译：在线优先，代码块绝不送出

- 在线通道优先；代码块（`` ``` `` / `~~~`）剥离后原样保留，不参与翻译。
- 长文分段翻译，分段进度回填；译文缓存设上限（TV 300 条），超出淘汰旧条目。
- 两层都失败保留原文，可切回原文。
- **离线引擎只在对应原生壳兜底**：iOS 18+ Apple Translation（en→zh-Hans，12 秒硬超时，防系统提示卡住页面；语言包状态 `unknown / installed / needs-download / unsupported`；后台不可见 host 常驻 `TranslationSession`，队列化翻译任务）；Android 手机按需模型；TV 无原生离线桥，在线失败即留原文。
- 桥接细节：回写脚本里 `U+2028` / `U+2029` 必须转义，再 `evaluateJavaScript`。

### 4.6 README 拉取与安全渲染

- 多文件名（README / README.md / readme 等）依次尝试；直连失败回落镜像；404 视为确定性不存在，不再试镜像。
- Markdown 安全渲染，不直接注入未转义 HTML。

### 4.7 Release 资产归类与平台标识

- 按 iOS → Android → macOS → Windows → Linux → 源码归类；扩展名 + 文件名平台关键词双信号识别。
- 外部渠道线索（TestFlight / App Store / AltStore / TrollStore / Google Play / F-Droid / Microsoft Store / Homebrew / Flathub 等）并提取链接。
- 平台颜色 / 图标集中在 `PLATFORM_CONF`，新增平台只改配置。

### 4.8 镜像兜底与错误分类

- 直连 → 串行探测预设镜像，首个可达胜出并缓存 5 分钟 → 全失败回退首选镜像。
- 错误分类：404 仓库不存在 / 删除 / 改名（确定性，不重试镜像）；403 / 429 限流；其它网络不可用。限流与网络错误提供重试。

### 4.9 收藏与更新

- 收藏在线回查补全快照；检查更新（最新 tag 与已读比较）；新版本徽标与 Tab 角标；导出 / 导入 JSON，校验并去重合并。

## 5. 跨端操作习惯与逻辑差异（不要强行统一）

| 场景 | 手机 / 触摸 | TV 遥控器 |
| --- | --- | --- |
| 导航 | 触摸滚动 / 点按 | D-pad 焦点层：卡片整体作焦点单元，剔除内部按钮抢焦；网格最近邻打分；弹层焦点栈 push / pop；页首 / 尾行或首 / 尾列继续推方向键翻页 |
| 输入 | 点击弹软键盘 | 输入框聚焦时方向键不拦截；按 OK（Enter / Space）才 `focus()` + `click()` 弹键盘 |
| 返回 | 手势 / 系统返回 | 遥控器返回键逐级回退 |
| 分享豆包 | 走豆包 APP | 走网页版 `https://www.doubao.com/chat/`（复制文案后打开）——刻意保留的差异，不要改成一样 |
| 平台标识 | iOS / 安卓颜色与图标 | 标识移植到 TV `PLATFORM_CONF` |

## 6. 打包与发布流程

### 6.1 iOS 免签名 IPA（Codemagic Mac 云编译）

- `brew install xcodegen` → `xcodegen generate` → `xcodebuild archive`（`CODE_SIGNING_ALLOWED=NO` / `CODE_SIGNING_REQUIRED=NO`、空签名身份）→ 组装 Payload → `zip -D` 打包（`-D` 不写目录条目，体积更小、解包更干净）。
- 产物为未签名 IPA，侧载安装。

### 6.2 Android（JDK 17 + SDK 35）

- Gradle `syncTvAssets` 任务在 `mergeAssets` 前把 Web 源目录同步进 `assets/web`，排除手机专用 `index.html` / `app.js` / `manifest.json`；仓库内不重复保存二进制。
- release 无正式密钥回退 debug 签名，保证产物可直接安装；`minify` / `shrinkResources` 关闭（WebView 壳不混淆）；双 ABI（`armeabi-v7a` + `arm64-v8a`）。
- Kotlin stdlib 排除 jdk7 / jdk8 模块并强制版本，避免重复类。

### 6.3 版本号三端统一

- 落点：iOS `Info.plist`、Android `build.gradle`（`versionCode` / `versionName`）、Web `data.js` 的 `RELEASE` 常量；三端保持一致，升级时三处同改。

### 6.4 Release 附件替换踩坑

- **同名唯一校验**：删旧包与给新包改名不能同批提交（旧包未删时同名先冲突，整体回滚）。必须分两步：先删旧包提交，再把新包改回正式名提交。
- Release 附件独立于 tag：换附件不影响源码检出；tag 指向的是源码快照。

### 6.5 大文件同步仓库

- 内联 content 推大 JS 有截断风险；大文件走浏览器 Upload files 表单直传本地文件到指定目录。
- 一致性复核：以 raw SHA256 / 字节 / 行数为准（连接器返回的 size 有固定计量偏差）。

## 7. 回归与校验方法

- **语法**：`node --check` 各 JS。
- **回归**：`node tests/run-tests.mjs`（76 例，Core 纯逻辑 + 传输 / 缓存 / 分类）。
- **静态**：`node tests/static-checks.mjs`（19 项）：ID 引用可解析、动态 ID 唯一、必要输入 / 层级存在、旧运行时 ID 不复用、CSS 括号配平、字号缩放、深浅 / 四色主题、仅本地脚本样式、无远程 CDN / `@import`、manifest 图标存在、版本标签、旧版本串 / 旧品牌残留、功能钩子齐全、存储契约键齐全。
- **重合率**：`similarity-check.mjs` 对长行归一化哈希测重合比例，只输出比例不打印源码；UI 文案 / API 端点 / 框架骨架行豁免。
- 每次改完先跑语法 + 回归 + 静态，再出包。

## 8. 真机调试教训（Android TV 盒子）

- 无线 adb 反复 offline / 错误 10060：先 `adb disconnect` 再 `connect`。
- 重装后进程 pid 变，需重取 abstract socket 再 forward。
- 软键盘弹起期间，坐标点击清空 / DEL 可能失效。
- CDP abstract socket 转发不稳，page target 常为空；本地 node 无 `ws` 模块，不要依赖本地直连 DevTools。

## 9. 已知受限与遗留

- tag 对齐 main HEAD 受凭证限制：当前通道无 git refs 写权限；附件下载不受影响。
- App 级代理本阶段未落地（pending）。
- 部分真机冒烟（搜索历史回显、详情翻译完成态）未在盒子截图亲眼复核；代码路径与单测已覆盖。

## 10. 同类项目上手 Checklist

- [ ] 先划壳 / Web 边界：业务逻辑全在 Web 层，壳只做宿主 / 路由 / 桥接
- [ ] Core 与视图分离，Core 可在 Node vm 跑回归
- [ ] 持久化键位按端隔离，读写全 try/catch，缓存设上限
- [ ] 异步回填配 token / 序号，防旧数据覆盖新界面
- [ ] 在线请求先本地占位再回填，竞态用 ticket 丢弃旧响应
- [ ] 翻译剥离代码块、分段进度、失败留原文；离线兜底只挂原生壳
- [ ] 镜像兜底串行探测 + 缓存胜者；确定性 404 不重试
- [ ] 大屏端单独做焦点层与返回层级，输入框聚焦时方向键不拦截
- [ ] 三端版本号落点统一，改号三处同改
- [ ] 出包前跑语法 + 回归 + 静态校验；附件替换分两步，避免同名冲突
