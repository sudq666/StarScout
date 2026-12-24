import re
import shutil
import subprocess
from pathlib import Path

NL = chr(10)
R = Path('.').resolve()

DEL = [
    'android-tv',
    'StarScout/Web/tv.html',
    'StarScout/Web/tv-app.js',
    'StarScout/Web/tv-app.css',
    'StarScout/Web/icons/tv-banner.png',
    '.github/workflows/release-tvsearch.yml',
    '.github/workflows/tv-stream.yml',
    '.github/workflows/release-1011.yml',
    '.github/workflows/release-111.yml',
    '.github/workflows/release-112.yml',
    '.ci/tv-src.txt',
    '.ci/tvsearch.trigger',
    '.ci/rel-1011.trigger',
    '.ci/rel-111.trigger',
    '.ci/rel-112.trigger',
    'tests/tv-search-parity.mjs',
    'tests/tv-search-sheet.mjs',
    'docs/assets/tv-detail.jpg',
    'docs/assets/tv-grid.jpg',
]

TABLE = [
    '| 维度 | iOS（WKWebView） | Android 手机（WebView 宿主） |',
    '| --- | --- | --- |',
    '| 容器 / 加载 | `loadFileURL` 加载 bundle 内 `Web/index.html` | Android WebView 宿主 |',
    '| 外链处理 | 离页 http(s) 交系统浏览器，弹层不新建 WebView | 随系统浏览器 |',
    '| 系统返回 | 手势 / 系统返回键 | 三级：关弹层 → 回发现页 → 退出 |',
    '| 原生桥接 | `WKScriptMessageHandler`（离线翻译） | 按需下载离线翻译模型 |',
]

BLOCKS = [
    (['| 手机 · 发现 | Android TV · 九宫格大屏 |', '|:---:|:---:|', '| ![手机发现页](docs/assets/phone-discover.jpg) | ![TV 九宫格](docs/assets/tv-grid.jpg) |'],
     ['| 手机 · 发现 |', '|:---:|', '| ![手机发现页](docs/assets/phone-discover.jpg) |']),
    (['| 手机 · 项目详情 | Android TV · 详情弹窗 |', '|:---:|:---:|', '| ![手机项目详情](docs/assets/phone-detail.jpg) | ![TV 详情弹窗](docs/assets/tv-detail.jpg) |'],
     ['| 手机 · 项目详情 |', '|:---:|', '| ![手机项目详情](docs/assets/phone-detail.jpg) |']),
    (['| Phone · Discover | Android TV · 3×3 Grid |', '|:---:|:---:|', '| ![Phone discover](docs/assets/phone-discover.jpg) | ![TV grid](docs/assets/tv-grid.jpg) |'],
     ['| Phone · Discover |', '|:---:|', '| ![Phone discover](docs/assets/phone-discover.jpg) |']),
    (['| Phone · Project Detail | Android TV · Detail Sheet |', '|:---:|:---:|', '| ![Phone detail](docs/assets/phone-detail.jpg) | ![TV detail sheet](docs/assets/tv-detail.jpg) |'],
     ['| Phone · Project Detail |', '|:---:|', '| ![Phone detail](docs/assets/phone-detail.jpg) |']),
]

READ = [
    ('收藏与最近查看，三端独立适配。', '收藏与最近查看，双端独立适配。'),
    ('`iOS · Android · Android TV`', '`iOS · Android`'),
    ('分别交付为三个独立适配的构建版本 —— **iOS（iPhone / iPad）**、**Android 手机 / 平板**、**Android TV**，', '分别交付为两个独立适配的构建版本 —— **iOS（iPhone / iPad）**、**Android 手机 / 平板**，'),
    ('ships as three independent, platform-adapted builds — **iOS (iPhone / iPad)**, **Android phone / tablet**, and **Android TV** —', 'ships as two independent, platform-adapted builds — **iOS (iPhone / iPad)** and **Android phone / tablet** —'),
    ('三端版本号保持一致；后续功能升级三端同步发布，界面各自独立维护。', 'iOS 与 Android 版本号保持一致；后续功能升级同步发布，界面各自独立维护。'),
    ('All three builds share the same version. Future feature upgrades are released across all three in sync;', 'iOS and Android share the same version. Future feature upgrades ship in sync;'),
    ('**Android 手机 / 平板 与 TV（JDK 17 + Android SDK 35）**', '**Android 手机 / 平板（JDK 17 + Android SDK 35）**'),
    ('**Android phone / tablet and TV (JDK 17 + Android SDK 35)**', '**Android phone / tablet (JDK 17 + Android SDK 35)**'),
    ('- 手机壳 `android/`、TV 壳 `android-tv/`；', '- 手机壳 `android/`；'),
    ('- Phone shell `android/`, TV shell `android-tv/`;', '- Phone shell `android/`;'),
    ('（手机端）/ tv.html（TV 端）', '（手机端）'),
    ('(phone) or tv.html (TV)', '(phone)'),
]

NOTE = [
    ('# StarScout 三端跨端开发经验记录', '# StarScout 双端跨端开发经验记录'),
    ('> 本文沉淀 v1.0.1 三端（iOS IPA / Android 手机 / Android TV）', '> 本文沉淀 v1.0.1 双端（iOS IPA / Android 手机）'),
    ('一套共用 Web 内核 + 三个原生壳（WKWebView / Android WebView ×2）', '一套共用 Web 内核 + 两个原生壳（WKWebView / Android WebView）'),
    ('- **三端**：iOS（iPhone / iPad Universal）、Android 手机 / 平板、Android TV。', '- **双端**：iOS（iPhone / iPad Universal）、Android 手机 / 平板。'),
    ('需在 iOS / Android / 大屏多端交付', '需在 iOS / Android 双端交付'),
    ('## 3. 三端宿主壳实现要点与差异', '## 3. 双端宿主壳实现要点与差异'),
    ('- 手机端 `ss-` 前缀；TV 端 `ss_tv_` 前缀，避免两套前端共用 WebView 存储时键位串扰。', '- 手机端 `ss-` 前缀。'),
    ('译文缓存设上限（TV 300 条）', '译文缓存设上限'),
    ('；Android 手机按需模型；TV 无原生离线桥，在线失败即留原文。', '；Android 手机按需模型；两壳都不可用时在线失败即留原文。'),
    ('三端保持一致，升级时三处同改', '两端保持一致，升级时三处同改'),
    ('### 6.3 版本号三端统一', '### 6.3 版本号双端统一'),
    ('- 部分真机冒烟（搜索历史回显、详情翻译完成态）未在盒子截图亲眼复核；', '- 部分真机冒烟（搜索历史回显、详情翻译完成态）未做完整截图复核；'),
    ('- [ ] 大屏端单独做焦点层与返回层级，输入框聚焦时方向键不拦截' + NL, ''),
    ('- [ ] 三端版本号落点统一', '- [ ] 双端版本号落点统一'),
    ('- Gradle `syncTvAssets` 任务在 `mergeAssets` 前把 Web 源目录同步进 `assets/web`，排除手机专用 `index.html` / `app.js` / `manifest.json`；仓库内不重复保存二进制。' + NL, ''),
]

DROPRE = [
    '(?ms)^### 2[.]2 .*?(?=^#)',
    '(?ms)^### 2[.]3 .*?(?=^#)',
    '(?ms)^### 3[.]3 .*?(?=^#)',
    '(?ms)^## 5[.].*?(?=^#)',
    '(?ms)^## 8[.].*?(?=^#)',
]

TVLINE = re.compile('Android TV|android-tv|tv-app[.]|tv[.]html|docs/assets/tv-|AndroidTV')


def subs(s, pairs):
    for a, b in pairs:
        s = s.replace(a, b)
    return s


def no_tv(s):
    return NL.join([x for x in s.splitlines() if not TVLINE.search(x)])


def fix_readme(s):
    for old, new in BLOCKS:
        s = s.replace(NL.join(old), NL.join(new))
    return no_tv(subs(s, READ))


def fix_notes(s):
    for p in DROPRE:
        s = re.sub(p, '', s)
    s = subs(s, NOTE)
    i = s.find('| 维度 |')
    if i >= 0:
        j = s.find(NL + NL, i)
        s = s[:i] + NL.join(TABLE) + s[j if j > 0 else len(s):]
    s = s.replace('## 6.', '## 5.').replace('### 6.', '### 5.')
    s = s.replace('## 7.', '## 6.').replace('## 9.', '## 7.').replace('## 10.', '## 8.')
    return re.sub(NL + '{3,}', NL + NL, s)


def fix_sh(s):
    keep = [x for x in s.splitlines() if not re.search('tv-app[.]js|android-tv|AndroidTV', x)]
    s = NL.join([x.replace(' android android-tv', ' android') for x in keep])
    return s.replace(' dist/StarScout-AndroidTV-${V}.apk', '')


def fix_111(s):
    s = re.sub('(?ms)^### TV 版.*?(?=^### |\\Z)', '', s)
    s = s.replace('- **请求网关（两端真实现）**：手机端新增「设置 → 网络 → 请求网关」；TV 版原来的 `host:port` 代理只是存了个字符串、从未进入请求，本次改成同款 `https://` 反代前缀并真正改写 GitHub 请求。', '- **请求网关（真实现）**：手机端新增「设置 → 网络 → 请求网关」，把 `https://` 反代前缀真正接进 GitHub 请求。')
    s = s.replace('- 三端统一 **1.1.1 / build 10**（手机 APK、TV APK、iOS IPA）。', '- 双端统一 **1.1.1 / build 10**（手机 APK、iOS IPA）。')
    s = s.replace('、`tv-search-sheet` 23 项，全绿。', '，全绿。')
    return re.sub(NL + '{3,}', NL + NL, s)


def fix_counts(s):
    return re.sub('(?ms)^// ── 6[.] TV .*?(?=^// ── )', '', s)


def fix_113(s):
    return s.replace('SRC=$(head -n1 .ci/tv-src.txt)', 'SRC=https://aka.doubaocdn.com/s/UjjtaIgObq')


def rm(p):
    q = R / p
    if not q.exists():
        return
    subprocess.run(['git', 'rm', '-r', '-q', '-f', '--ignore-unmatch', p], cwd=str(R))
    if q.is_dir():
        shutil.rmtree(q, ignore_errors=True)
    elif q.exists():
        q.unlink()


def ed(p, fn):
    q = R / p
    if not q.exists():
        return
    old = q.read_text(encoding='utf-8')
    new = fn(old)
    if old.endswith(NL) and not new.endswith(NL):
        new += NL
    if new != old:
        q.write_text(new, encoding='utf-8')


for p in DEL:
    rm(p)
ed('README.md', fix_readme)
ed('.ci/run-release.sh', fix_sh)
ed('docs/engineering-notes.md', fix_notes)
ed('RELEASE_1.1.1.md', fix_111)
ed('tests/counts-gateway.mjs', fix_counts)
ed('.github/workflows/release-113.yml', fix_113)
