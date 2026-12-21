# StarScout · iOS 原生版

**版本 1.1.7（build 11）** — Clean-Room 全新实现。StarScout（星探）是一款只读的 GitHub 开源应用浏览器：发现优质项目、搜索筛选、查看详情与版本资产、收藏、最近查看，并用本地 WKWebView 原生壳交付 iOS。

> 图标沿用用户的原创「星空猫」AI 图标，未替换、未重新设计。

## 1.1.7 更新亮点

- **下载入口统一「原链接 + 镜像」**：不再做自动探测跳转；详情卡片与更新弹窗均提供原链接、镜像两个独立按钮，镜像按清单顺序串行逐个探测。
- **平台图标修瑕**：苹果图标随主题切换（浅色黑 / 深色白），不再跟随分组标题变色；Windows 四格改为内联矢量图，外围白底彻底去除，中间白色十字保留。

## 1.1.6 更新亮点

- **按平台筛选**：底部筛选改为 Windows / macOS / Android / iOS / Linux / 源码 平台标签，外加「隐藏已看」；标签纯文字、不带图标。
- **平台图标原图化**：iOS / macOS 白苹果；Android 机器人、Windows 四格、Linux Tux 采用原图抠背景保留原色；源码为 `</>` 描边字形。
- **平台判定持久化**：各平台安装包数量随浏览缓存保留，无记录时按名称 / 简介关键词启发式兜底；「源码」为五平台信号均为 0 的纯自建项目。

## 1.1.4 更新亮点

- **热门按星标排序、分类在线兜底**：热门取消高星硬门槛（`stars:>50`）由高到低排列；某分类本地为空时按关键词在线补全，列表 / 九宫格空状态统一。
- **翻译在线优先、离线兜底**：先走在线翻译，不通即无缝切设备端离线包；缓存合并到浏览缓存并显示占用体积。
- **界面协调**：顶栏锁定中字号不随全局放大；收敛横向溢出、左右对称；安装包按「本设备适用 / 其它平台」两色着色。

## 1.1.3 更新亮点

- **排序高亮跟随**：修复发现页「热门 / 最新 / 最近更新」切换后选中高亮不跟随、始终停在第一项的问题。
- **回到顶部按钮定位**：分栏横屏下悬浮按钮改贴右浏览区右下角，不再压住卡片「查看详情」按钮。

## 1.1.1 更新亮点

- **左右栏滚动解耦**：Pad 与手机横屏下左侧导航栏固定锚定在屏幕左侧、全程不随内容滚动；右侧浏览区独立上下滑动，左栏菜单、底部工具与搜索框始终可见，浏览区不再与左栏绑死在一起。
- **回到顶部按钮与滚动复位**：分栏模式下跟随右侧独立滚动容器，切视图、点「回到顶部」都作用于当前浏览区。

## 1.1.0 更新亮点

- **应用内更新提醒**：启动后台静默检测最新正式 Release（跳过草稿 / 预发布，24 小时缓存，失败静默降级）；设置页可手动「检查更新」。
- **通用、不绑定侧载工具**：App 内只做提醒，不自动连接 VPN、不自动安装；弹窗前置提示「先在 App 外准备好网络与侧载环境」。下载优先镜像直链，其次 GitHub 原生直链，兜底 Release 详情页。
- **多端包预留**：按运行平台匹配安装包（iOS `.ipa` / Android `.apk`·`.aab` / Android TV 包），后续上架安卓与安卓 TV 时各取各包、不串链。

## 1.0.3 更新亮点

- **手机横屏同一套左栏**：手机横屏照搬 iPad 横屏布局——左侧导航菜单 + 右侧浏览区，底部菜单与顶栏收起，浏览面积最大化；窄高左栏紧凑压缩，网格两列。
- **分栏判定统一**：宽屏（≥1024）与任意横屏（landscape）进入分栏，竖屏沿用手机底部菜单排版。

## 1.0.2 更新亮点

- **iPad / 横屏适配**：同一 Universal 单包兼容 iPhone 与 iPad；横屏采用左菜单 + 右侧浏览区分栏，竖屏沿用手机排版；网格列数随宽度自适应（≥1024 三列、≥1280 四列）。
- **横屏居中弹窗**：点开项目在右侧以遮罩 + 居中限宽卡片呈现，沿用手机式弹窗形态，支持左右滑动关闭。
- **左栏导航与搜索**：横屏标题、主题 / 配色按钮与搜索框收纳到左栏；左栏搜索框可直接输入，与搜索页输入双向同步。

## 功能特性

### 发现

- 顶栏品牌、数据源角标（`GitHub 实时` / `内置精选（离线）`）、主题切换、强调色循环、快捷搜索。
- 三榜：热门 / 最新 / 最近更新；14 个分类 chip（全部 + 13 类）。
- 列表 / 双列网格切换；18 款独立内置精选离线兜底；骨架屏、空状态、首次欢迎卡、最近查看横滑条、回到顶部按钮。

### 搜索

- 即时本地过滤；点击「搜索」或回车才请求 GitHub 在线搜索并记录统计。
- 分类多选（OR）、语言单选（在线查询中切换语言会重新请求 GitHub）、排序单选（再点取消回到默认星标最多）。
- 有发布版 / 有 IPA / 隐藏已看三个开关按 AND 叠加；一键重置筛选；结果计数。
- 关键词 ≥2 字符走仓库搜索，`owner/repo` 直查仓库 API；结果池本地重排；输入变化或重新搜索清空旧池，并用请求序号防止竞态旧响应覆盖新结果。
- 搜索建议：累计统计、历史词、热门词（输入关键词后自动隐藏）。

### 详情

- 真实 GitHub 头像（失败回退首字母渐变）、`owner / repo`、版本标签、收藏心形、开发者入口。
- `#ipaCheck` 安装检测：按 iOS → Android → macOS → Windows → Linux 归类最新版本资产；识别 `/ipa/.tipa/.apk/.aab/.dmg/.pkg/.exe/.msi/.msix/.AppImage/.deb/.rpm/.flatpak/.snap` 以及文件名里的平台关键词；疑似 iOS 压缩包单独归类；每平台最多列 5 个文件并显示大小与下载入口。
- 安装方式线索：TestFlight、App Store、AltStore / 侧载 / 自签名、TrollStore、越狱源、Google Play、F-Droid、Microsoft Store、Homebrew、Flathub，并提取对应链接。
- 简介与 README 翻译：在线通道优先，代码块绝不送出且原样保留；在线不通时回落设备端离线引擎，两层都失败则保留原文；进度显示、可切回原文。
- 六大统计格（星标 / 复刻 / 发布数 / Issue / 语言 / 协议）。
- 「版本与下载 ⇩」主按钮、豆包 / 复制链接 / 分享、下载提示、全平台资产磁贴（原链接 / 镜像）。
- 自动加载 README（raw.githubusercontent.com 依次尝试 7 种文件名，直连失败时回落镜像）；长文折叠 / 展开；关闭自动加载后可手动重试。

### 版本与下载

- 底部弹层：tag、最新徽标、日期、Markdown 更新说明（首条默认展开，其余可点开）、全部资产文件名、大小、原链接、镜像、在 GitHub 查看此版本。
- 错误分类：404 仓库不存在 / 删除 / 改名（确定性错误不重试镜像）；403 / 429 GitHub API 限流；其他网络不可用（直连 + 镜像都失败）。限流与网络错误提供重试。
- 镜像：`https://gh-proxy.com/`、`https://gh.llkk.cc/` 并行 `no-cors` 探测（3 秒超时），先连通者胜出，缓存 5 分钟，全失败回退主镜像；`ss-mirror` 可强制指定。
- 下载前 toast「正在选择可用镜像…」；原生环境下载先试 `x-safari-https://`，1.2 秒未离开回落 `https://`。

### 收藏 / 最近 / 设置

- 收藏：详情页心形、长按卡片移除、检查更新（最新 tag 与已读 seen 比较）、有新版本徽标与 Tab 角标、导出 `JSON`、导入收藏弹层（校验并去重合并）。
- 最近：首页横滑条与最近页，记录打开过的完整应用快照，去重前移，一键清空。
- 设置：深色模式、字号小 / 中 / 大（`--font-scale` 0.90 / 1 / 1.14，顶栏锁定中字号）、4 套强调色（蓝 / 黛青 / 紫 / 橙）、自动加载 README（默认开）、自动检查收藏更新（默认关，5 分钟节流）、清空最近查看、清空搜索记录、清理浏览缓存（含译文、显示占用）、检查应用更新（版本 1.1.7 · iOS 浏览版）。
- 弹层左右滑关闭阈值 70px；主视图不做横向滑动。

## 项目结构

```text
StarScout/
├── StarScoutMain.swift          # SwiftUI @main 入口
├── WebConsoleController.swift   # WKWebView 原生壳与导航路由
├── TranslationBridge.swift      # 设备端离线翻译兜底桥
├── Info.plist                   # 1.1.7 / build 11，iOS 15.6+，arm64，Universal（iPhone + iPad）
├── Assets.xcassets/             # 沿用星空猫 App 图标
└── Web/
    ├── index.html               # 页面骨架
    ├── styles.css               # 设计系统（st-* 命名，主题/配色变量）
    ├── data.js                  # 内置目录 + 分类/格式化纯函数
    ├── app.js                   # StarScoutCore（可单测）+ 浏览器控制器
    ├── manifest.json
    └── icons/                   # 图标集
tests/
├── run-tests.mjs                # Node vm 回归（76 项）
├── static-checks.mjs             # ID / CSS 配平 / 本地资产 / 版本静态检查（19 项）
├── similarity-check.mjs          # 外部基线/上游目录的长行重合率测量
├── last-results.json
├── static-results.json
└── similarity-last-report.json
docs/
└── screenshots/                 # 成品界面截图
LICENSE / THIRD_PARTY_NOTICES.md
project.yml / codemagic.yaml
```

## 构建

### 云编译（无需 Mac）

1. 用 GitHub 登录 [Codemagic](https://codemagic.io/)，添加仓库 `sudq666/StarScout`。
2. 选择 workflows → `build-starscout-ipa`，分支 `main`。
3. 配置见 [codemagic.yaml](codemagic.yaml)：`brew install xcodegen` → `xcodegen generate` → `xcodebuild archive`（`CODE_SIGNING_ALLOWED=NO`）→ `zip -D -qry StarScout.ipa Payload`。
4. 产物为未签名 IPA，用你自己惯用的侧载方式覆盖安装即可。

### Release 安装包命名

上传到 GitHub Release 的安装包按「平台在前、版本号在后」命名，下载下来即可区分版本：

- iOS：`StarScout-iOS-<版本号>.ipa`，如 `StarScout-iOS-1.1.7.ipa`
- Android 手机：`StarScout-Android-<版本号>.apk`
- Android TV：`StarScout-AndroidTV-<版本号>.apk`

App 内按扩展名（`.ipa` / `.apk` / `.aab`）与平台关键词匹配安装包，文件名带不带版本号都能正确识别、不串链。

### 本地预览 Web 层

```bash
cd StarScout/Web
python -m http.server 8080
# 浏览器打开 http://127.0.0.1:8080/index.html
```

### 回归测试

```bash
node --check StarScout/Web/app.js && node --check StarScout/Web/data.js
node tests/run-tests.mjs          # 71 passed
node tests/static-checks.mjs      # 19 passed
```

## 数据兼容

所有持久化键沿用 `ss-` 前缀，JSON 结构保持兼容：

`ss-theme`、`ss-accent`、`ss-favs`、`ss-font`、`ss-layout`、`ss-autoreadme`、`ss-autocheckfav`、`ss-seen`、`ss-recent`、`ss-tags`、`ss-ipa-res`、`ss-rel-count`、`ss-search-stats`、`ss-releases-cache`、`ss-readme-cache`、`ss-onboarded`、`ss-mirror`、`ss-fav-lastcheck`、`ss-searched`、`ss-tr-cache`。

- 会话内存缓存：GitHub JSON、翻译结果、降级标记、镜像胜者（5 分钟）。
- 持久缓存上限：releases 12 个仓库（完整 release 数组）；README 20 篇（原始 Markdown）。

## 说明

- StarScout 只读展示 GitHub 等平台公开项目的发布信息，不托管、不分发第三方安装包，不携带任何账号或凭据。
- 匿名 GitHub API 有速率限制；超限时发现页自动使用内置精选，搜索提示稍后再试。
- 版本沿革见 [HISTORY.md](HISTORY.md)。

License: MIT · Copyright (c) 2026 StarScout contributors · 第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
