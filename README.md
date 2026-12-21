# StarScout

[中文](#chinese) · [English](#english)

![StarScout 横幅](docs/assets/banner.jpg)

> 一款面向新手的 GitHub 开源应用浏览器：开箱即用地发现、搜索、查看项目详情与版本资产；内置镜像兜底，不必自备代理也能浏览。收藏与最近查看，三端独立适配。

`v1.0.1` · `MIT License` · `iOS · Android · Android TV`

---

## 中文

### 项目简介

StarScout（星探）让第一次接触 GitHub 的新手也能快速上手：无需记忆命令或折腾配置，打开就能发现优质开源项目、搜索筛选、查看详情与版本资产，并管理收藏与最近查看。网络上内置镜像串行兜底，直连不通时自动切换到可用镜像，不必自备代理也能顺畅浏览。一套共用 Web 内核，分别交付为三个独立适配的构建版本 —— **iOS（iPhone / iPad）**、**Android 手机 / 平板**、**Android TV**，各端拥有各自的界面。

### 界面预览

| 手机 · 发现 | Android TV · 九宫格大屏 |
|:---:|:---:|
| ![手机发现页](docs/assets/phone-discover.jpg) | ![TV 九宫格](docs/assets/tv-grid.jpg) |

### 安装包

| 平台 | 安装包 | 标识 | 适配说明 |
|---|---|---|---|
| iOS（iPhone / iPad） | `StarScout-iOS-1.0.1.ipa` | `app.starscout.ios` | iOS 15.6+，Universal，横竖屏自适应，侧载安装 |
| Android 手机 / 平板 | `StarScout-Android-1.0.1-universal.apk` | `com.starscout.app` | minSdk 26 / targetSdk 35，armv7 + arm64 |
| Android TV | `StarScout-AndroidTV-1.0.1.apk` | `com.starscout.tv` | minSdk 26 / targetSdk 35，双 ABI，遥控器操作 |

三端版本号保持一致；后续功能升级三端同步发布，界面各自独立维护。

### 功能亮点

**发现**
- 热门 / 最新 / 最近更新三榜；14 个分类筛选；列表 / 网格视图切换。
- 18 款内置精选离线兜底；骨架屏、空状态、首次欢迎卡、最近查看横滑条、回到顶部按钮。

**搜索与筛选**
- 即时本地过滤；点击「搜索」或回车才请求 GitHub 在线搜索并记录统计。
- 分类多选（OR）、语言单选、排序单选；有发布版 / 有安装包 / 隐藏已看三个开关按 AND 叠加；一键重置筛选；结果计数。
- 关键词 ≥2 字符走仓库搜索，`owner/repo` 直查仓库 API；结果池本地重排；输入变化或重新搜索清空旧池，并用请求序号防止竞态旧响应覆盖新结果。
- 搜索建议：累计统计、历史词、热门词。

**项目详情**
- 真实 GitHub 头像（失败回退首字母渐变）、`owner / repo`、版本标签、收藏心形、开发者入口。
- 按 iOS → Android → macOS → Windows → Linux → 源码归类最新版本资产；识别 `/ipa/.tipa/.apk/.aab/.dmg/.pkg/.exe/.msi/.msix/.AppImage/.deb/.rpm/.flatpak/.snap` 及文件名里的平台关键词；每平台显示文件名、大小与下载入口。
- 安装方式线索：TestFlight、App Store、AltStore / 侧载 / 自签名、TrollStore、越狱源、Google Play、F-Droid、Microsoft Store、Homebrew、Flathub，并提取对应链接。
- 简介与 README 翻译：在线通道优先，代码块绝不送出且原样保留；在线不通时回落设备端离线引擎，两层都失败则保留原文；进度显示、可切回原文。
- 六大统计格（星标 / 复刻 / 发布数 / Issue / 语言 / 协议）。
- README 自动加载（直连失败回落镜像）；长文折叠 / 展开；关闭自动加载后可手动重试。

**版本与下载**
- 版本弹层：tag、最新徽标、日期、Markdown 更新说明、全部资产文件名与大小、原链接 / 镜像入口、在 GitHub 查看此版本。
- 错误分类：404 仓库不存在 / 删除 / 改名（确定性错误不重试镜像）；403 / 429 GitHub API 限流；其它网络不可用；限流与网络错误提供重试。
- 镜像串行兜底：直连失败后依次探测预设镜像，首个可用即返回并缓存；全失败回退主镜像。

**收藏 / 最近 / 设置**
- 收藏：详情页心形、长按卡片移除、检查更新（最新 tag 与已读比较）、新版本徽标与 Tab 角标、导出 `JSON`、导入收藏弹层（校验并去重合并）。
- 最近：首页横滑条与最近页，记录打开过的完整应用快照，去重前移，一键清空。
- 设置：深色模式、字号小 / 中 / 大、4 套强调色（蓝 / 黛青 / 紫 / 橙）、自动加载 README、自动检查收藏更新、清空最近查看、清空搜索记录、清理浏览缓存（含译文、显示占用）、检查应用更新。

### 各端界面

| 手机 · 项目详情 | Android TV · 详情弹窗 |
|:---:|:---:|
| ![手机项目详情](docs/assets/phone-detail.jpg) | ![TV 详情弹窗](docs/assets/tv-detail.jpg) |

- **iOS（iPhone / iPad）**：Universal 单包兼容 iPhone 与 iPad；横屏采用左菜单 + 右侧浏览区分栏，竖屏沿用手机排版；网格列数随宽度自适应。
- **Android 手机 / 平板**：WebView 宿主，系统返回键三级（关弹层 → 回发现页 → 退出）；本机离线翻译按需下载模型，一次下载后纯本机推理。
- **Android TV**：1920×1080 大屏，3×3 九宫格分页展示；遥控器方向键焦点导航；TV 横幅图标；详情弹窗大字号、内部可滚动。

### 项目结构

```text
StarScout/
├── StarScoutMain.swift          # SwiftUI @main 入口
├── WebConsoleController.swift   # WKWebView 原生壳与导航路由
├── TranslationBridge.swift      # 设备端离线翻译兜底桥
├── Info.plist                   # iOS 15.6+，arm64，Universal（iPhone + iPad）
├── Assets.xcassets/             # 星空猫 App 图标
└── Web/
    ├── index.html               # 手机端页面骨架
    ├── styles.css               # 设计系统（st-* 命名，主题 / 配色变量）
    ├── data.js                  # 内置目录 + 分类 / 格式化纯函数
    ├── app.js                   # StarScoutCore（可单测）+ 浏览器控制器
    ├── tv.html / tv-app.js / tv-app.css   # Android TV 大屏入口与样式
    ├── manifest.json
    └── icons/                   # 图标集
android/                         # Android 手机 / 平板 WebView 壳
android-tv/                      # Android TV 大屏 WebView 壳
ci/                              # Codemagic 构建脚本（XcodeGen、免签名 IPA 打包）
tests/                           # Node vm 回归 + 静态校验 + 重合率测量
docs/                            # 设计稿与界面截图
LICENSE / THIRD_PARTY_NOTICES.md
project.yml / codemagic.yaml
```

### 构建

**iOS（免签名 IPA，Codemagic Mac 云编译）**

1. 用 GitHub 登录 [Codemagic](https://codemagic.io/)，添加仓库 `sudq666/StarScout`。
2. 选择 workflows → `build-starscout-ipa`，分支 `main`。
3. 配置见 [codemagic.yaml](codemagic.yaml)：`brew install xcodegen` → `xcodegen generate` → `xcodebuild archive`（`CODE_SIGNING_ALLOWED=NO`）→ 组装 Payload 打包 IPA。
4. 产物为未签名 IPA，用自己惯用的侧载方式覆盖安装即可。

**Android 手机 / 平板 与 TV（JDK 17 + Android SDK 35）**

- 手机壳 `android/`、TV 壳 `android-tv/`；构建前由 Gradle 任务把共用 Web 资产同步进 `assets/web`。
- release 无正式密钥时回退 debug 签名，保证产物可直接安装；双 ABI（`armeabi-v7a` + `arm64-v8a`）。

**本地预览 Web 层**

```bash
cd StarScout/Web
python -m http.server 8080
# 浏览器打开 http://127.0.0.1:8080/index.html（手机端）/ tv.html（TV 端）
```

**回归测试**

```bash
node --check StarScout/Web/app.js && node --check StarScout/Web/data.js
node tests/run-tests.mjs
node tests/static-checks.mjs
```

### 数据兼容

所有持久化键沿用 `ss-` 前缀，JSON 结构保持兼容：

`ss-theme`、`ss-accent`、`ss-favs`、`ss-font`、`ss-layout`、`ss-autoreadme`、`ss-autocheckfav`、`ss-seen`、`ss-recent`、`ss-tags`、`ss-ipa-res`、`ss-rel-count`、`ss-search-stats`、`ss-releases-cache`、`ss-readme-cache`、`ss-onboarded`、`ss-mirror`、`ss-fav-lastcheck`、`ss-searched`、`ss-tr-cache`。

- 会话内存缓存：GitHub JSON、翻译结果、降级标记、镜像胜者（5 分钟）。
- 持久缓存上限：releases 12 个仓库（完整 release 数组）；README 20 篇（原始 Markdown）。

### 说明

- StarScout 只读展示 GitHub 等平台公开项目的发布信息，不托管、不分发第三方安装包，不携带任何账号或凭据。
- 匿名 GitHub API 有速率限制；超限时发现页自动使用内置精选，搜索提示稍后再试。

License: MIT · Copyright (c) 2026 StarScout contributors · 第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## English

### Overview

StarScout gets you started with GitHub even if you have never used it before: no commands or configuration to learn — just open it to discover quality open-source projects, search and filter, inspect details and release assets, and keep favorites and recents. A built-in serial mirror fallback automatically switches to an available mirror when the direct connection fails, so it works smoothly without your own proxy. One shared web core ships as three independent, platform-adapted builds — **iOS (iPhone / iPad)**, **Android phone / tablet**, and **Android TV** — each with its own interface.

### Screenshots

| Phone · Discover | Android TV · 3×3 Grid |
|:---:|:---:|
| ![Phone discover](docs/assets/phone-discover.jpg) | ![TV grid](docs/assets/tv-grid.jpg) |

### Downloads

| Platform | Package | Identifier | Notes |
|---|---|---|---|
| iOS (iPhone / iPad) | `StarScout-iOS-1.0.1.ipa` | `app.starscout.ios` | iOS 15.6+, Universal, portrait & landscape, side-load install |
| Android phone / tablet | `StarScout-Android-1.0.1-universal.apk` | `com.starscout.app` | minSdk 26 / targetSdk 35, armv7 + arm64 |
| Android TV | `StarScout-AndroidTV-1.0.1.apk` | `com.starscout.tv` | minSdk 26 / targetSdk 35, dual ABI, D-pad remote |

All three builds share the same version. Future feature upgrades are released across all three in sync; each platform keeps its own UI.

### Highlights

**Discover**
- Trending / latest / recently updated boards; 14 category filters; list and grid views.
- 18 built-in curated offline fallback picks; skeletons, empty states, welcome card, recent-viewed strip, back-to-top button.

**Search & Filter**
- Instant local filtering; online GitHub search only on demand (Enter or search button) with recorded statistics.
- Multi-select categories (OR), single-select language and sort; availability / has-asset / hide-read toggles combined with AND; one-tap reset and result count.
- Keywords of ≥2 characters run repository search; `owner/repo` looks up the repo API directly; results are locally reordered; a request sequence number prevents stale responses from overwriting newer results.
- Search suggestions from accumulated statistics, history and popular terms.

**Project Details**
- Real GitHub avatar (fallback to initials gradient), `owner / repo`, release tag, favorite heart, developer link.
- Latest release assets grouped by platform (iOS → Android → macOS → Windows → Linux → source); recognized extensions: `/ipa/.tipa/.apk/.aab/.dmg/.pkg/.exe/.msi/.msix/.AppImage/.deb/.rpm/.flatpak/.snap`, plus platform keywords in filenames; filename, size and download entry per platform.
- Install-method hints: TestFlight, App Store, AltStore / side-load / self-sign, TrollStore, jailbreak repos, Google Play, F-Droid, Microsoft Store, Homebrew, Flathub, with extracted links.
- Summary and README translation: online channel first, code blocks are never sent out and are preserved verbatim; on-device offline engine on fallback; original text retained if both fail; progress shown and original restorable.
- Six stat tiles: stars, forks, releases, issues, language, license.
- README auto-load (mirror fallback on direct failure); long-text collapse / expand; manual retry after disabling auto-load.

**Releases & Downloads**
- Release sheet: tag, latest badge, date, Markdown notes, every asset name and size, original / mirror entry, "view this release on GitHub".
- Error classification: 404 (repo missing / deleted / renamed — no mirror retry), 403 / 429 GitHub API rate limit, other network unreachable; retry offered for rate limit and network errors.
- Serial mirror fallback: probes preset mirrors after direct failure, first available wins and is cached; main mirror as last resort.

**Favorites / Recents / Settings**
- Favorites: detail heart, long-press card removal, update check (latest tag vs seen), new-version badge and tab count, JSON export, import with validation and dedup merge.
- Recents: home strip and recents page, full app snapshots, dedup moved to front, one-tap clear.
- Settings: dark mode, small / medium / large font, four accent colors (blue / teal / purple / orange), auto-load README, auto-check favorite updates, clear recents, clear search history, clear browse cache (including translations and size), check app update.

### Per-Platform UI

| Phone · Project Detail | Android TV · Detail Sheet |
|:---:|:---:|
| ![Phone detail](docs/assets/phone-detail.jpg) | ![TV detail sheet](docs/assets/tv-detail.jpg) |

- **iOS (iPhone / iPad)**: one Universal package for iPhone and iPad; landscape uses a left-menu + right-browser split, portrait keeps the phone layout; grid columns adapt to width.
- **Android phone / tablet**: WebView host; three-level system back (close sheet → back to discover → exit); on-device offline translation downloads its model on demand and runs purely locally afterward.
- **Android TV**: 1920×1080 large screen, 3×3 paginated grid; D-pad directional focus navigation; TV banner icon; large, internally scrollable detail dialog.

### Project Structure

```text
StarScout/
├── StarScoutMain.swift          # SwiftUI @main entry
├── WebConsoleController.swift   # WKWebView native shell and navigation
├── TranslationBridge.swift      # On-device offline translation bridge
├── Info.plist                   # iOS 15.6+, arm64, Universal (iPhone + iPad)
├── Assets.xcassets/             # StarCat app icon
└── Web/
    ├── index.html               # Phone page skeleton
    ├── styles.css               # Design system (st-* names, theme / accent vars)
    ├── data.js                  # Built-in catalog + category / formatting pure functions
    ├── app.js                   # StarScoutCore (unit-testable) + browser controller
    ├── tv.html / tv-app.js / tv-app.css   # Android TV large-screen entry & styles
    ├── manifest.json
    └── icons/                   # Icon set
android/                         # Android phone / tablet WebView shell
android-tv/                      # Android TV large-screen WebView shell
ci/                              # Codemagic build scripts (XcodeGen, unsigned IPA)
tests/                           # Node vm regression + static checks + similarity measure
docs/                            # Design drafts and screenshots
LICENSE / THIRD_PARTY_NOTICES.md
project.yml / codemagic.yaml
```

### Build

**iOS (unsigned IPA, Codemagic Mac cloud build)**

1. Sign in to [Codemagic](https://codemagic.io/) with GitHub and add the `sudq666/StarScout` repo.
2. Pick the `build-starscout-ipa` workflow, branch `main`.
3. See [codemagic.yaml](codemagic.yaml): `brew install xcodegen` → `xcodegen generate` → `xcodebuild archive` (`CODE_SIGNING_ALLOWED=NO`) → assemble Payload and package the IPA.
4. The result is an unsigned IPA; install it with your preferred side-load method.

**Android phone / tablet and TV (JDK 17 + Android SDK 35)**

- Phone shell `android/`, TV shell `android-tv/`; a Gradle task syncs the shared web assets into `assets/web` before build.
- Release falls back to debug signing when no official keystore is present, so the artifact installs directly; dual ABI (`armeabi-v7a` + `arm64-v8a`).

**Preview the web layer locally**

```bash
cd StarScout/Web
python -m http.server 8080
# open http://127.0.0.1:8080/index.html (phone) or tv.html (TV)
```

**Regression tests**

```bash
node --check StarScout/Web/app.js && node --check StarScout/Web/data.js
node tests/run-tests.mjs
node tests/static-checks.mjs
```

### Data Compatibility

All persisted keys keep the `ss-` prefix and JSON structure stays compatible:

`ss-theme`, `ss-accent`, `ss-favs`, `ss-font`, `ss-layout`, `ss-autoreadme`, `ss-autocheckfav`, `ss-seen`, `ss-recent`, `ss-tags`, `ss-ipa-res`, `ss-rel-count`, `ss-search-stats`, `ss-releases-cache`, `ss-readme-cache`, `ss-onboarded`, `ss-mirror`, `ss-fav-lastcheck`, `ss-searched`, `ss-tr-cache`.

- In-memory session cache: GitHub JSON, translations, degraded flags, mirror winner (5 minutes).
- Persistent cache limit: releases for 12 repos (full release arrays); 20 READMEs (raw Markdown).

### Notes

- StarScout only displays public release information from GitHub and similar platforms; it does not host or redistribute third-party installables and carries no account credentials.
- Anonymous GitHub API has a rate limit; when exceeded, the discover page falls back to the built-in picks and search prompts to retry later.

License: MIT · Copyright (c) 2026 StarScout contributors · Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
