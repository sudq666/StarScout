/*
 * StarScout 1.0.2 — clean-room browser layer.
 *
 * Original implementation authored from the 2026-12-20 rewrite brief, product screenshots and
 * black-box behaviour notes. No older StarScout web code or third-party project code is reused.
 * The file has two layers:
 *   1) StarScoutCore — side-effect-light logic that is exercised directly by the Node test suite.
 *   2) The UIKit-free browser controller that renders the local WKWebView experience.
 */
(function (globalScope) {
  'use strict';

  var Catalog = globalScope.StarScoutData;
  if (!Catalog) throw new Error('StarScoutData must be loaded before app.js');

  // 原生能力（应用内下载/安装、已装识别）。纯网页环境里是 null，所有调用点都要能没有它。
  function shellNative() {
    var api = globalScope.StarScoutNative;
    return api && typeof api.page === 'function' ? api : null;
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 0. Storage contract and constants
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  var STORAGE_KEYS = Object.freeze({
    theme: 'ss-theme', accent: 'ss-accent', favorites: 'ss-favs', font: 'ss-font', layout: 'ss-layout',
    autoReadme: 'ss-autoreadme', autoCheckFavorites: 'ss-autocheckfav', seen: 'ss-seen', recent: 'ss-recent',
    tags: 'ss-tags', ipaResults: 'ss-ipa-res', releaseCounts: 'ss-rel-count', platformResults: 'ss-platform-res', searchStats: 'ss-search-stats',
    releasesCache: 'ss-releases-cache', readmeCache: 'ss-readme-cache', onboarded: 'ss-onboarded',
    mirror: 'ss-mirror', favoriteLastCheck: 'ss-fav-lastcheck', searched: 'ss-searched',
    searchFilters: 'ss-search-filters', feedFilters: 'ss-feed-filters', ghAuth: 'ss-gh-auth',
    trCache: 'ss-tr-cache', updateCache: 'ss-update-cache', updateDismissed: 'ss-update-dismissed'
  });

  var ACCENT_ORDER = Object.freeze(['blue', 'teal', 'purple', 'orange']);
  var ACCENT_LABELS = Object.freeze({ blue: '蓝', teal: '黛青', purple: '紫', orange: '橙' });

  // 分栏模式判定：宽屏 ≥1024，或任意横屏（手机横屏照搬左栏）。与 CSS 媒体查询保持一致。
  var SPLIT_MEDIA = '(min-width: 1024px), (orientation: landscape)';
  function isWideScreen() {
    try { return !!(globalScope.matchMedia && globalScope.matchMedia(SPLIT_MEDIA).matches); }
    catch (err) { return false; }
  }
  // 分栏模式下右侧浏览区是独立滚动容器，左栏固定不随动；竖屏仍由 window 滚动。统一取当前滚动目标。
  function activeSheet() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return null;
    var open = document.querySelectorAll('.st-layer.is-open .st-sheet');
    return open.length ? open[open.length - 1] : null;
  }
  function scrollTarget() {
    var sheet = activeSheet();
    if (sheet) return sheet;
    if (isWideScreen()) {
      var stage = byId('stage');
      if (stage) return stage;
    }
    return globalScope;
  }
  function currentScrollTop() {
    var el = scrollTarget();
    return (el && el !== globalScope) ? el.scrollTop : (globalScope.pageYOffset || document.documentElement.scrollTop || 0);
  }
  function scrollStageToTop(smooth) {
    var el = scrollTarget();
    if (el && el !== globalScope) {
      try { el.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' }); } catch (err) { el.scrollTop = 0; }
    } else {
      try { globalScope.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' }); } catch (err) { globalScope.scrollTo(0, 0); }
    }
  }
  // 未手动切换过视图时，宽屏默认九宫格，窄屏/手机默认列表；手动切换后以持久化偏好为准。
  function defaultLayout() { return isWideScreen() ? 'grid' : 'list'; }
  var FONT_SCALE = Object.freeze({ small: '0.90', normal: '1', large: '1.14' });
  var FONT_ORDER = Object.freeze(['small', 'normal', 'large']);
  var PLATFORM_ORDER = Object.freeze(['ios', 'android', 'macos', 'windows', 'linux']);
  var PLATFORM_LABELS = Object.freeze({ ios: 'iOS', android: 'Android', macos: 'macOS', windows: 'Windows', linux: 'Linux' });
  // "iOS / Android" — used wherever the chips have to explain what the current level keeps.
  function platformLabelsOf(platforms) {
    var out = [];
    PLATFORM_ORDER.forEach(function (p) {
      if (platforms && typeof platforms.has === 'function' ? platforms.has(p) : (platforms || []).indexOf(p) !== -1) {
        out.push(PLATFORM_LABELS[p]);
      }
    });
    return out.join(' / ') || '该平台';
  }
  var APPLE_ICON = '<svg class="st-apple-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M17.05 12.54c-.03-2.88 2.35-4.26 2.46-4.33-1.34-1.96-3.42-2.23-4.15-2.26-1.76-.18-3.44 1.06-4.33 1.06-.89 0-2.27-1.03-3.74-1.0-1.92.03-3.69 1.12-4.68 2.84-2 3.46-.51 8.59 1.44 11.41.95 1.37 2.08 2.91 3.56 2.85 1.43-.06 1.97-.92 3.69-.92 1.72 0 2.21.92 3.71.89 1.54-.03 2.51-1.39 3.45-2.76 1.08-1.58 1.52-3.11 1.55-3.19-.03-.01-2.96-1.13-2.99-4.45ZM14.2 4.42c.78-.95 1.31-2.27 1.16-3.58-1.12.05-2.48.75-3.29 1.7-.72.83-1.35 2.16-1.18 3.45 1.25.1 2.53-.64 3.31-1.57Z"/></svg>';
  var CODE_ICON = '<i class="st-source-ico" aria-hidden="true"></i>';
  var PLATFORM_ICONS = Object.freeze({
    ios: APPLE_ICON,
    macos: APPLE_ICON,
    android: '<img src="icons/platform/android.png" alt="" class="st-platform-img">',
    windows: '<svg class="st-win-ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0095c5" d="M1 1h10.2v10.2H1zM12.8 1h10.2v10.2H12.8zM1 12.8h10.2v10.2H1zM12.8 12.8h10.2v10.2H12.8z"/><path fill="#ffffff" d="M11.2 1h1.6v22h-1.6zM1 11.2h22v1.6H1z"/></svg>',
    linux: '<img src="icons/platform/linux.png" alt="" class="st-platform-img">',
    source: CODE_ICON
  });
  function platformIconSvg(platform) { return PLATFORM_ICONS[platform] || ''; }
  function platformIconHtml(platform) { return '<span class="st-platform-ico">' + platformIconSvg(platform) + '</span>'; }
  // 1.1.6：镜像池按实测可用性重排。gh.llkk.cc 已长期不通（12s 超时），换成 ghproxy.net。
  // 这三个能力是硬要求：代理 raw.githubusercontent.com、api.github.com、avatars.githubusercontent.com。
  var MIRROR_PRESETS = Object.freeze(['https://gh-proxy.com/', 'https://ghproxy.net/']);
  var MIRROR_TTL_MS = 5 * 60 * 1000;
  var MIRROR_COOLDOWN_MS = 10 * 60 * 1000;
  // 头像走公共图片代理：只有它接受 github.com/{owner}.png 这种「只有用户名」的地址，
  // 不需要数字 id，索引里那点字段就够用。实测 0.7s 出图，直连 avatars 域名经常 12s 超时。
  var AVATAR_MIRROR = Object.freeze({ prefix: 'https://wsrv.nl/?url=', suffix: '&w=160&output=jpg' });
  var AVATAR_SRC_KEY = 'ss_avatar_src';
  var MIRROR_AUTO_KEY = 'ss_mirror_auto';
  // In-app update: self repository, 24h result cache, and per-platform asset naming rules.
  var UPDATE_REPO = 'sudq666/StarScout';
  var UPDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  var UPDATE_BODY_LIMIT = 600;
  var RELEASE_CACHE_LIMIT = 12;
  var README_CACHE_LIMIT = 20;
  // raw 源 900ms 没回音就让镜像并行兜底，别让被墙的主源拖住整页。
  var README_HEDGE_MS = 900;
  var README_NAMES = Object.freeze(['README.md', 'readme.md', 'Readme.md', 'README.MD', 'README.markdown', 'README.rst', 'README.txt']);
  // 仓库自带的中文版说明：命中就直接展示，既最快也最准，不必再走机器翻译。
  var README_ZH_NAMES = Object.freeze([
    // 顺序＝实测命中概率：GitHub 上真实存在的中文自述文件基本集中在前几个
    // （README_CN.md、README_cn.md 是国内项目最常见的两种写法）。
    'README_CN.md', 'README_cn.md', 'README.zh-CN.md', 'README.zh_CN.md',
    'README.zh.md', 'README-cn.md', 'README.zh-Hans.md', 'docs/README.zh-CN.md'
  ]);
  // GitHub 专有词锁定表：译前先换成占位符，译后回填固定译法，保证同一术语每次译法一致。
  var GITHUB_GLOSSARY = Object.freeze([
    ['pull requests', '拉取请求'], ['pull request', '拉取请求'],
    ['release notes', '发行说明'], ['release', '发行版'],
    ['repositories', '仓库'], ['repository', '仓库'],
    ['workflows', '工作流'], ['workflow', '工作流'],
    ['contributors', '贡献者'], ['contributor', '贡献者'],
    ['discussions', '讨论'], ['discussion', '讨论'],
    ['milestones', '里程碑'], ['milestone', '里程碑'],
    ['marketplace', '应用市场'], ['changelog', '更新日志'],
    ['commits', '提交'], ['commit', '提交'],
    ['branches', '分支'], ['branch', '分支'],
    ['issues', '议题'], ['issue', '议题'],
    ['forks', '复刻'], ['fork', '复刻'],
    ['stars', '星标'], ['star', '星标'],
    ['releases', '发行版'], ['readme', '自述文件'],
    ['sponsors', '赞助者'], ['sponsor', '赞助'],
    ['gists', '代码片段'], ['gist', '代码片段']
  ]);
  var SPELL_WORDS = Object.freeze(['flutter', 'download', 'player', 'proxy', 'terminal', 'notes', 'browser', 'android', 'vscode', 'obsidian', 'music', 'video', 'backup', 'monitor']);

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 1. Small utilities
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function escapeAttr(value) { return escapeHtml(value).replace(/`/g, '&#96;'); }

  function formatDateStamp(value) {
    var date = value ? new Date(value) : null;
    if (!date || isNaN(date.getTime())) return '';
    var m = String(date.getMonth() + 1).padStart(2, '0');
    var d = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + m + '-' + d;
  }

  function decodeBasicEntities(text) {
    return String(text || '').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }

  function normaliseMirrorPrefix(raw) {
    var prefix = String(raw || '').trim();
    if (!prefix) return '';
    if (!/^https?:\/\//i.test(prefix)) return '';
    return prefix.endsWith('/') ? prefix : prefix + '/';
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 2. Core: search / filtering / sorting
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function normaliseCategories(input) {
    if (!input) return [];
    if (input instanceof Set) return Array.from(input);
    var list = Array.isArray(input) ? input : Object.keys(input);
    return list.filter(function (k) { return k && k !== 'all'; });
  }

  function repositoryMatchesText(app, rawText) {
    var text = String(rawText == null ? '' : rawText).trim().toLowerCase();
    if (!text) return true;
    var terms = text.split(/\s+/).filter(Boolean);
    var haystack = [app.id, app.owner, app.repo, app.name, app.desc, app.category, app.lang]
      .concat(Array.isArray(app.topics) ? app.topics : []).join(' ').toLowerCase();
    return terms.every(function (term) { return haystack.indexOf(term) !== -1; });
  }

  function isExactIdentity(app, rawText) {
    var q = String(rawText || '').trim().toLowerCase();
    if (!q) return false;
    return String(app.name || '').toLowerCase() === q || String(app.repo || '').toLowerCase() === q ||
      String(app.id || '').toLowerCase() === q;
  }

  function compareApplications(sortKey) {
    if (sortKey === 'updated') {
      return function (a, b) {
        var ah = Number(a.updatedHours); ah = isFinite(ah) ? ah : 1e9;
        var bh = Number(b.updatedHours); bh = isFinite(bh) ? bh : 1e9;
        var delta = ah - bh;
        if (delta !== 0) return delta;
        return (Number(b.stars) || 0) - (Number(a.stars) || 0);
      };
    }
    if (sortKey === 'velocity') {
      // "Stars gained per day since creation": the honest proxy for growth that the
      // public API allows, since GitHub never publishes a per-window star delta.
      return function (a, b) {
        var delta = (Number(b.starVelocity) || 0) - (Number(a.starVelocity) || 0);
        if (delta !== 0) return delta;
        return (Number(b.stars) || 0) - (Number(a.stars) || 0);
      };
    }
    if (sortKey === 'name') {
      return function (a, b) {
        var delta = String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' });
        if (delta !== 0) return delta;
        return (Number(b.stars) || 0) - (Number(a.stars) || 0);
      };
    }
    return function (a, b) {
      var delta = (Number(b.stars) || 0) - (Number(a.stars) || 0);
      if (delta !== 0) return delta;
      return String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' });
    };
  }

  /**
   * Filter and sort a pool of application records without touching the network or the DOM.
   * criteria: { text, categories, sortKey, requireRelease, requireIpa, hideSeen,
   *             seenMap, ipaMap, releaseCountMap }
   */
  /**
   * Resolve which platforms an app ships for. Prefers the per-app install report
   * persisted after opening detail; falls back to keyword signals from metadata.
   * Returns counts per platform (0 = no signal).
   */
  function appPlatformSignals(app, opts) {
    var known = opts && opts.platformMap && opts.platformMap[app.id];
    if (known && typeof known === 'object') return known;
    var text = [app.name, app.repo, app.desc, app.about, (app.topics || []).join(' ')].join(' ').toLowerCase();
    var sig = { ios: 0, android: 0, macos: 0, windows: 0, linux: 0 };
    if (/\b(android|apk|apks|aab)\b/.test(text)) sig.android = 1;
    if (/\b(ios|iphone|ipad|ipados|ipa)\b/.test(text)) sig.ios = 1;
    if (/\b(macos|osx|darwin|dmg|pkg)\b/.test(text)) sig.macos = 1;
    if (/\b(windows|win32|win64|win-x64|win-arm64|msi|msix|exe)\b/.test(text)) sig.windows = 1;
    if (/\b(linux|ubuntu|debian|fedora|appimage|deb|rpm|flatpak|snap)\b/.test(text)) sig.linux = 1;
    return sig;
  }

  // Platforms of an app: a verified install report wins over keyword guesswork.
  function appPlatformsResolved(app, opts) {
    var map = (opts && opts.platformMap) || {};
    var known = map[app.id];
    if (known && typeof known === 'object') {
      return PLATFORM_ORDER.filter(function (p) { return Number(known[p]) > 0; });
    }
    if (Array.isArray(app.verifiedPlatforms)) return app.verifiedPlatforms.slice();
    var sig = appPlatformSignals(app, {});
    return PLATFORM_ORDER.filter(function (p) { return sig[p] > 0; });
  }

  function filterSearchPool(pool, criteria) {
    var opts = criteria || {};
    var selected = normaliseCategories(opts.categories);
    var selectedSet = new Set(selected);
    var sortKey = opts.sortKey === 'updated' || opts.sortKey === 'name' ? opts.sortKey
      : (opts.sortKey === 'relevance' ? 'relevance' : (opts.sortKey === 'velocity' ? 'velocity' : 'stars'));
    var seenMap = opts.seenMap || {};
    var ipaMap = opts.ipaMap || {};
    var releaseCountMap = opts.releaseCountMap || {};
    var platformList = Array.isArray(opts.platforms) ? opts.platforms.filter(Boolean)
      : (opts.platform && opts.platform !== 'all' ? [String(opts.platform)] : []);
    var windowDays = Math.max(0, Number(opts.windowDays) || 0);
    var starMin = Math.max(0, Number(opts.starMin) || 0);
    var source = Array.isArray(pool) ? pool : [];
    var filtered = source.filter(function (app) {
      if (!app || !app.id) return false;
      if (!repositoryMatchesText(app, opts.text)) return false;
      if (selectedSet.size > 0 && !selectedSet.has(app.category)) return false;
      if (windowDays > 0 && Number(app.updatedHours || 0) > windowDays * 24) return false;
      if (starMin > 0 && Number(app.stars || 0) < starMin) return false;
      if (opts.requireRelease) {
        var count = releaseCountMap[app.id] != null ? Number(releaseCountMap[app.id]) : Number(app.releases || 0);
        if (!(count > 0)) return false;
      }
      if (opts.requireIpa) {
        var hasIpa = ipaMap[app.id] != null ? ipaMap[app.id] === true : app.hasIpa === true;
        if (!hasIpa) return false;
      }
      if (opts.hideSeen && Object.prototype.hasOwnProperty.call(seenMap, app.id)) return false;
      if (platformList.length) {
        // Platform now means "this repo really ships a package for it". Only a verified
        // release-asset read counts; a keyword guess is never trusted, and a repo with no
        // matching package is dropped instead of shown as a maybe.
        var indexKnown = (typeof IndexStore !== 'undefined' && IndexStore && IndexStore.platformsOf) ? IndexStore.platformsOf(app.id) : null;
        var knownRaw = (opts.platformMap && opts.platformMap[app.id]) || indexKnown ||
          (Array.isArray(app.verifiedPlatforms) ? app.verifiedPlatforms : null);
        var knownPlat = !knownRaw ? [] : (Array.isArray(knownRaw) ? knownRaw : Object.keys(knownRaw).filter(function (k) { return !!knownRaw[k]; }));
        var platformHit = false;
        for (var p = 0; p < platformList.length; p += 1) {
          if (knownPlat.indexOf(platformList[p]) > -1) { platformHit = true; break; }
        }
        if (!platformHit) return false;
      }
      return true;
    });
    // 'relevance' keeps the order produced by Core.rankSearchRecords untouched.
    var comparator = sortKey === 'relevance' ? function () { return 0; } : compareApplications(sortKey);
    var queryText = String(opts.text || '').trim();
    return filtered.slice().sort(function (a, b) {
      if (queryText) {
        var ea = isExactIdentity(a, queryText) ? 0 : 1;
        var eb = isExactIdentity(b, queryText) ? 0 : 1;
        if (ea !== eb) return ea - eb;
      }
      return comparator(a, b);
    });
  }

  function nextSortKey(current, clicked) {
    var key = clicked === 'updated' || clicked === 'name' || clicked === 'stars' ? clicked : 'stars';
    if (key === 'stars') return 'stars';
    return current === key ? 'stars' : key;
  }

  function searchFiltersAreDefault(box) {
    if (!box) return true;
    var cats = normaliseCategories(box.categories);
    // The search runtime names the time filter `timeWindowDays`, the sheet uses `windowDays`.
    var windowDays = Number(box.windowDays != null ? box.windowDays : box.timeWindowDays) || 0;
    var starMin = Number(box.starMin) || 0;
    var types = box.types && typeof box.types.size === 'number' ? box.types.size : 0;
    var platforms = box.platforms && typeof box.platforms.size === 'number' ? box.platforms.size : 0;
    return cats.length === 0 && types === 0 && platforms === 0 &&
      (!box.platform || box.platform === 'all') &&
      windowDays === 0 && starMin === 0 &&
      (!box.sortKey || box.sortKey === 'stars' || box.sortKey === 'relevance') && !box.requireRelease && !box.requireIpa && !box.hideSeen;
  }

  var SEARCH_HISTORY_LIMIT = 10;

  function registerSearchQuery(stats, query, atMs) {
    var base = stats && typeof stats === 'object' ? stats : { total: 0, items: [] };
    var items = Array.isArray(base.items) ? base.items.map(function (x) { return { q: x.q, count: x.count, ts: x.ts }; }) : [];
    var q = String(query || '').trim();
    if (!q) return { total: Number(base.total) || 0, items: items };
    var total = (Number(base.total) || 0) + 1;
    var stamp = Number(atMs) || Date.now();
    var found = null;
    for (var i = 0; i < items.length; i += 1) {
      if (String(items[i].q).toLowerCase() === q.toLowerCase()) { found = items[i]; break; }
    }
    if (found) { found.count = (Number(found.count) || 0) + 1; found.ts = stamp; }
    else items.push({ q: q, count: 1, ts: stamp });
    // Keep only the most recent entries; the history row never grows without bound.
    if (items.length > SEARCH_HISTORY_LIMIT) {
      items.sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
      items = items.slice(0, SEARCH_HISTORY_LIMIT);
    }
    return { total: total, items: items };
  }

  function removeSearchQuery(stats, query) {
    var base = stats && typeof stats === 'object' ? stats : { total: 0, items: [] };
    var q = String(query || '').trim().toLowerCase();
    var items = (Array.isArray(base.items) ? base.items : []).filter(function (item) {
      return String(item && item.q || '').toLowerCase() !== q;
    });
    return { total: Number(base.total) || 0, items: items };
  }

  function mergeSearchPools(live, seeds) {
    var seen = {};
    var result = [];
    (Array.isArray(live) ? live : []).concat(Catalog.SEED_CATALOG || []).forEach(function (app) {
      if (!app || !app.id || seen[app.id]) return;
      seen[app.id] = true;
      result.push(app);
    });
    return result;
  }

  function languagesAcross(lists) {
    var counts = {};
    lists.forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (app) {
        var lang = app && app.lang && app.lang !== '—' ? String(app.lang) : '';
        if (lang) counts[lang] = (counts[lang] || 0) + 1;
      });
    });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b, 'en'); });
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 3. Core: GitHub transport with deterministic errors + mirror fallback
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  var ghMemo = new Map();

  function makeGitHubError(kind, status, noRetry, cause) {
    var err = new Error(kind === 'notfound' ? 'GitHub 仓库不存在' : (kind === 'ratelimit' ? 'GitHub API 限流' : '网络不可用'));
    err.name = 'GitHubRequestError';
    err.kind = kind;
    err.status = Number(status) || 0;
    err.noRetry = !!noRetry;
    if (cause) err.cause = cause;
    return err;
  }

  var Core = {
    version: Catalog.RELEASE.version,
    STORAGE_KEYS: STORAGE_KEYS,
    ACCENT_ORDER: ACCENT_ORDER,
    ACCENT_LABELS: ACCENT_LABELS,
    FONT_SCALE: FONT_SCALE,
    PLATFORM_ORDER: PLATFORM_ORDER,
    PLATFORM_LABELS: PLATFORM_LABELS,
    MIRROR_PRESETS: MIRROR_PRESETS,
    README_NAMES: README_NAMES,
    README_ZH_NAMES: README_ZH_NAMES,
    GITHUB_GLOSSARY: GITHUB_GLOSSARY,
    RELEASE_CACHE_LIMIT: RELEASE_CACHE_LIMIT,
    README_CACHE_LIMIT: README_CACHE_LIMIT,
    // test seams
    net: { fetchImpl: null, githubMs: 4500, readmeMs: 4500, probeMs: 2000, chineseReadmeMs: 3500, nativeTranslationMs: 15000, onlineTranslateMs: 2200, myMemoryMs: 3000, edgeTranslateMs: 7000, channelProbeMs: 1200, directFails: 0, directCost: 0, now: function () { return Date.now(); } },
    ghMemo: ghMemo,
    mirrorCache: null,
    mirrorOverride: '',
    translation: {
      cache: Object.create(null),
      offline: 'unknown', engine: 'none', seq: 0, waits: Object.create(null), onPrepared: null,
      lastState: 'unknown', packMissing: false,
      onlineDownUntil: 0, onlineMisses: 0, edgeDownUntil: 0, edgeMisses: 0, lastOnline: '',
      // 1.0.11：MyMemory 匿名额度按 IP 计，撞到 429 就整段冷却，避免每块都白撞一次
      mmDownUntil: 0, probeAt: 0, probeOk: null,
      cacheDirty: false, persistTimer: null
    }
  };

  // 请求网关：一个 https:// 反代前缀，命中白名单域名时改写成「前缀 + 原地址」。
  // 网页内核用不了 host:port 的 HTTP 代理，所以这里只认前缀，且必须真能改写请求才算数。
  var NET_GATEWAY_KEY = 'ss_gateway';
  var GATEWAY_HOSTS = ['https://api.github.com/', 'https://github.com/', 'https://raw.githubusercontent.com/', 'https://codeload.github.com/', 'https://objects.githubusercontent.com/'];
  Core.net.gateway = function () {
    try {
      var v = globalScope.localStorage ? globalScope.localStorage.getItem(NET_GATEWAY_KEY) : '';
      return String(v == null ? '' : v).trim();
    } catch (e) { return ''; }
  };
  Core.net.setGateway = function (value) {
    var v = String(value == null ? '' : value).trim();
    try {
      if (globalScope.localStorage) {
        if (v) globalScope.localStorage.setItem(NET_GATEWAY_KEY, v);
        else globalScope.localStorage.removeItem(NET_GATEWAY_KEY);
      }
    } catch (e) { /* noop */ }
    return v;
  };
  Core.net.viaGateway = function (url) {
    var g = Core.net.gateway();
    if (!g) return url;
    var target = String(url || '');
    for (var i = 0; i < GATEWAY_HOSTS.length; i += 1) {
      if (target.indexOf(GATEWAY_HOSTS[i]) === 0) {
        return g.replace(/\/+$/, '') + '/' + target;
      }
    }
    return target;
  };

  function activeFetch() {
    if (Core.net.fetchImpl) return Core.net.fetchImpl;
    if (typeof globalScope.fetch === 'function') return globalScope.fetch.bind(globalScope);
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function fetchWithTimeout(target, options, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var impl = activeFetch();
      if (!impl) { reject(new Error('fetch unavailable')); return; }
      var request = Object.assign({}, options || {});
      var controller = null;
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        request.signal = controller.signal;
      }
      var finished = false;
      var timer = setTimeout(function () {
        if (finished) return;
        finished = true;
        try { if (controller) controller.abort(); } catch (ignored) { /* noop */ }
        reject(new Error('请求超时'));
      }, timeoutMs);
      Promise.resolve().then(function () { return impl(Core.net.viaGateway(target), request); }).then(function (response) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve(response);
      }, function (error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  Core.fetchWithTimeout = fetchWithTimeout;

  function responseIsOk(res) {
    if (!res) return false;
    if (typeof res.ok === 'boolean') return res.ok;
    var status = Number(res.status) || 0;
    return status >= 200 && status < 300;
  }

  function readJsonResponse(res) {
    try { return Promise.resolve(res.json()); }
    catch (err) { return Promise.reject(err); }
  }

  function attemptGitHub(target, timeoutMs) {
    var headers = { Accept: 'application/vnd.github+json' };
    // 只在直连 api.github.com 时带令牌：镜像域名是第三方中转，令牌不能外泄。
    var token = (typeof Core.ghAuth !== 'undefined' && Core.ghAuth) ? Core.ghAuth.token() : '';
    if (token && String(target).indexOf('https://api.github.com/') === 0) headers.Authorization = 'Bearer ' + token;
    return fetchWithTimeout(target, { method: 'GET', headers: headers, cache: 'no-store' }, Number(timeoutMs) || Core.net.githubMs)
      .then(function (res) {
        var status = Number(res && res.status) || 0;
        if (responseIsOk(res)) {
          return readJsonResponse(res).catch(function () { throw makeGitHubError('network', status || 502, false); });
        }
        if (status === 404) throw makeGitHubError('notfound', 404, true);
        if (status === 403) throw makeGitHubError('ratelimit', 403, true);
        if (status === 429) throw makeGitHubError('ratelimit', 429, false);
        if (status >= 400 && status < 500) throw makeGitHubError('network', status, true);
        throw makeGitHubError('network', status || 502, false);
      }, function (err) {
        if (err && err.kind) throw err;
        throw makeGitHubError('network', 0, false, err);
      });
  }

  /**
   * Unified GitHub GET. Direct → 9s timeout. Retryable failures (network / 5xx / 429) fall back
   * through every preset mirror in turn; a deterministic 4xx stays thrown. Successful JSON bodies are memoised for this session only.
   */
  Core.requestGitHub = function (url) {
    if (!url) return Promise.reject(makeGitHubError('network', 0, true));
    if (ghMemo.has(url)) return Promise.resolve(ghMemo.get(url));

    var token = (typeof Core.ghAuth !== 'undefined' && Core.ghAuth) ? Core.ghAuth.token() : '';
    var authedApi = !!(token && String(url).indexOf('https://api.github.com/') === 0);

    var attemptDirect = function () {
      var startedAt = Core.net.now();
      return attemptGitHub(url, Core.directTimeout()).then(function (data) {
        Core.noteDirect(true, Core.net.now() - startedAt);
        ghMemo.set(url, data);
        return data;
      }, function (err) {
        // 404 是「没这个文件」，不是网络差，不能拿它当直连不行的证据。
        if (!(err && err.kind === 'notfound')) Core.noteDirect(false, Core.net.now() - startedAt);
        throw err;
      });
    };

    // 直连连挂两次后，本会话直接先问镜像，省掉每次一个超时的白等；镜像全挂再回头试直连。
    if (!authedApi && Core.preferMirror()) {
      return tryMirrors(url).catch(function () { return attemptDirect(); });
    }

    return attemptDirect().catch(function (directError) {
      if (directError && directError.noRetry) throw directError;
      if (directError && directError.kind === 'notfound') throw directError;
      // 带令牌的 api 请求绝不下沉镜像：镜像不透传 Authorization，换过去只会从 5000 次/小时掉到匿名 60 次。
      if (authedApi) throw directError;
      return tryMirrors(url).catch(function (mirrorError) { throw directError || mirrorError; });
    });
  };

  // 串行遍历健康镜像；任一成功即返回，确定性 4xx 直接抛出。
  function tryMirrors(url) {
    var mirrors = Core.healthyMirrors();
    if (!mirrors.length) return Promise.reject(makeGitHubError('network', 0, true));
    var chain = Promise.reject(makeGitHubError('network', 0, true));
    mirrors.forEach(function (prefix) {
      chain = chain.catch(function (prev) {
        var startedAt = Core.net.now();
        return attemptGitHub(prefix + url, Math.max(2500, Core.net.githubMs)).then(function (data) {
          Core.noteMirror(prefix, true, Core.net.now() - startedAt);
          ghMemo.set(url, data);
          return data;
        }, function (mirrorError) {
          Core.noteMirror(prefix, false, Core.net.now() - startedAt);
          if (mirrorError && (mirrorError.kind === 'ratelimit' || mirrorError.kind === 'notfound')) throw mirrorError;
          throw prev || mirrorError;
        });
      });
    });
    return chain;
  }

  // ── GitHub 账号（可选）────────────────────────────────────────────────────────────────
  // 浏览永远不需要登录。登录只是给自己加便利：请求配额 60 → 5000 次/小时、发现页多一个
  // 「我的 Star」、详情页可一键 Star。WebView 内跑不了 OAuth 设备流（github.com 的令牌端点
  // 不返回 CORS 头），所以走一次性访问令牌：用户在自己账号下生成，粘进设置页即可。
  var GH_API = 'https://api.github.com';
  var GH_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=read%3Auser%2Cpublic_repo&description=StarScout';

  Core.ghAuth = (function () {
    var KEY = STORAGE_KEYS.ghAuth;
    var cache = null;
    var loaded = false;

    function profile() {
      if (!loaded) {
        loaded = true;
        var raw = readJson(KEY, null);
        cache = (raw && typeof raw.token === 'string' && raw.token) ? raw : null;
      }
      return cache;
    }
    function write(next) {
      cache = next;
      loaded = true;
      if (next) writeJson(KEY, next); else removeRaw(KEY);
      return cache;
    }
    function token() { var cur = profile(); return cur ? String(cur.token) : ''; }
    function authed(url, init) {
      var opt = Object.assign({}, init || {});
      opt.headers = Object.assign({ Accept: 'application/vnd.github+json' }, opt.headers || {});
      if (token()) opt.headers.Authorization = 'Bearer ' + token();
      return fetchWithTimeout(url, opt, Core.net.githubMs);
    }
    function codeOf(res) { return Number(res && res.status) || 0; }

    function login(raw) {
      var clean = String(raw || '').trim();
      if (!/^[A-Za-z0-9_]{20,}$/.test(clean)) return Promise.reject(new Error('令牌格式不对，应形如 ghp_ 开头的长串'));
      return fetchWithTimeout(GH_API + '/user', {
        headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + clean },
        cache: 'no-store'
      }, Core.net.githubMs).then(function (res) {
        var code = codeOf(res);
        if (code === 401) throw new Error('令牌无效或已被撤销');
        if (!responseIsOk(res)) throw new Error('校验令牌失败（HTTP ' + code + '）');
        return readJsonResponse(res).then(function (user) {
          return write({
            token: clean,
            login: String((user && user.login) || ''),
            name: String((user && (user.name || user.login)) || ''),
            avatar: String((user && user.avatar_url) || ''),
            at: Core.net.now()
          });
        });
      });
    }

    function logout() { write(null); return true; }

    // 详情页的 Star 状态：204 = 已 Star，404 = 未 Star。任何网络异常都当作「未知/未 Star」。
    function starred(repoId) {
      if (!token()) return Promise.resolve(false);
      return authed(GH_API + '/user/starred/' + String(repoId), { method: 'GET', cache: 'no-store' }).then(function (res) {
        return codeOf(res) === 204;
      }, function () { return false; });
    }

    function setStar(repoId, on) {
      if (!token()) return Promise.reject(new Error('请先在设置里登录 GitHub'));
      return authed(GH_API + '/user/starred/' + String(repoId), {
        method: on ? 'PUT' : 'DELETE',
        cache: 'no-store',
        headers: { 'Content-Length': '0' }
      }).then(function (res) {
        var code = codeOf(res);
        if (code === 204 || code === 200 || code === 304) return true;
        throw new Error('Star 操作失败（HTTP ' + code + '）');
      });
    }

    function myStarred(limit) {
      if (!token()) return Promise.reject(new Error('请先在设置里登录 GitHub'));
      var want = Math.min(300, Math.max(30, Number(limit) || 100));
      var pages = Math.ceil(want / 100);
      var rows = [];
      function step(page) {
        if (page > pages) return Promise.resolve(rows);
        return authed(GH_API + '/user/starred?per_page=100&page=' + page + '&sort=updated&direction=desc', { cache: 'no-store' }).then(function (res) {
          if (!responseIsOk(res)) throw new Error('读取「我的 Star」失败（HTTP ' + codeOf(res) + '）');
          return readJsonResponse(res).then(function (list) {
            var arr = Array.isArray(list) ? list : [];
            arr.forEach(function (row) { if (row && row.full_name) rows.push(row); });
            if (arr.length < 100) return rows;
            return step(page + 1);
          });
        });
      }
      return step(1);
    }

    return {
      profile: profile,
      token: token,
      login: login,
      logout: logout,
      starred: starred,
      setStar: setStar,
      myStarred: myStarred,
      tokenUrl: GH_TOKEN_URL
    };
  })();

  Core.apiRepo = function (repoId) {
    return Core.requestGitHub('https://api.github.com/repos/' + String(repoId));
  };

  Core.apiSearch = function (query, options) {
    var opt = options || {};
    // 'best' asks GitHub for its own relevance ranking instead of star counts.
    var bestMatch = opt.sort === 'best';
    var sort = opt.sort || 'stars';
    var order = opt.order || 'desc';
    var perPage = Math.min(100, Math.max(1, Number(opt.perPage) || 30));
    var page = Math.max(1, Number(opt.page) || 1);
    var url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(query) +
      (bestMatch ? '' : '&sort=' + encodeURIComponent(sort) + '&order=' + encodeURIComponent(order)) +
      '&per_page=' + perPage + (page > 1 ? '&page=' + page : '');
    return Core.requestGitHub(url);
  };

  // 计数只问 GitHub 要 total_count：per_page=1 的轻请求，不取列表。
  // 时间窗本身嵌套（24h ⊂ 7d ⊂ 30d），所以这几个数天然单调，不会再倒挂。
  Core.searchCount = function (query) {
    var expr = String(query || '').trim();
    if (!expr) return Promise.resolve(0);
    var url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(expr) + '&per_page=1';
    return Core.requestGitHub(url).then(function (payload) {
      var n = payload && Number(payload.total_count);
      return isFinite(n) && n > 0 ? n : 0;
    }, function () { return null; });
  };

  Core.apiReleases = function (repoId) {
    return Core.requestGitHub('https://api.github.com/repos/' + String(repoId) + '/releases?per_page=20');
  };

  // ── In-app update detection (self repository, platform-aware, no sideload/VPN binding) ──
  function parseSemVer(input) {
    var raw = String(input || '').trim().replace(/^v/i, '');
    var m = raw.match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return { valid: false, raw: raw, major: 0, minor: 0, patch: 0, build: 0, version: '' };
    var major = Number(m[1]) || 0, minor = Number(m[2]) || 0, patch = Number(m[3]) || 0;
    var build = 0;
    var bm = raw.match(/build[.\-]?(\d+)/i) || raw.match(/[.\-](\d+)$/);
    if (bm) build = Number(bm[1]) || 0;
    return { valid: true, raw: raw, major: major, minor: minor, patch: patch, build: build, version: major + '.' + minor + '.' + patch };
  }

  function compareVersion(a, b) {
    var keys = ['major', 'minor', 'patch'];
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      if (a[k] !== b[k]) return a[k] > b[k] ? 1 : -1;
    }
    return 0;
  }

  function runtimePlatform() {
    var explicit = globalScope.__STAR_SHELL_PLATFORM__;
    if (explicit === 'ios' || explicit === 'android' || explicit === 'androidtv') return explicit;
    if (globalScope.__STAR_NATIVE__ === true) return 'ios';
    try {
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      if (/android/i.test(ua)) return /android[ _-]?tv|tv[ _-]?android/i.test(ua) ? 'androidtv' : 'android';
    } catch (err) { /* fall through to ios default */ }
    return 'ios';
  }

  function assetIsTv(name) { return /(^|[^a-z])tv([^a-z]|$)|androidtv|android-tv/i.test(name); }

  function matchAssetForPlatform(assets, platform) {
    var list = (Array.isArray(assets) ? assets : []).filter(function (a) { return a && a.name; });
    function score(a) {
      var name = String(a.name).toLowerCase();
      var s = 0;
      if (platform === 'ios') {
        if (/\.(ipa|tipa)$/.test(name)) s += 100;
        if (/ios|iphone|ipad/.test(name)) s += 20;
      } else if (platform === 'androidtv') {
        if (/\.(apk|apks|aab)$/.test(name)) s += 80;
        if (assetIsTv(name)) s += 60;
      } else if (platform === 'android') {
        if (/\.(apk|apks|aab)$/.test(name)) s += 100;
        if (/android/.test(name)) s += 20;
        if (assetIsTv(name)) s -= 60;
      }
      return s;
    }
    var best = null, bestScore = -1;
    list.forEach(function (a) {
      var sc = score(a);
      if (sc > bestScore) { bestScore = sc; best = a; }
    });
    if (!best || bestScore <= 0) return null;
    return { name: String(best.name), url: String(best.browser_download_url || best.url || ''), size: Number(best.size) || 0 };
  }

  function buildUpdateResult(release, installed, platform) {
    if (!release || release.draft || release.prerelease) return { hasUpdate: false, reason: 'unavailable', platform: platform };
    var latest = parseSemVer(release.tag_name || release.name || '');
    var cur = parseSemVer((installed && installed.version) || '0.0.0');
    if (!latest.valid) return { hasUpdate: false, reason: 'unparsable', platform: platform };
    var cmp = compareVersion(latest, cur);
    if (cmp === 0) {
      var latestBuild = Number(latest.build) || 0;
      var curBuild = Number(installed && installed.build) || 0;
      cmp = latestBuild > curBuild ? 1 : 0;
    }
    if (cmp <= 0) return { hasUpdate: false, reason: 'latest', platform: platform, latestVersion: latest.version };
    var asset = matchAssetForPlatform(release.assets, platform);
    var body = String(release.body || '').trim();
    return {
      hasUpdate: true,
      latestVersion: latest.version,
      latestBuild: latest.build,
      releaseTag: String(release.tag_name || ''),
      releaseName: String(release.name || release.tag_name || ''),
      body: body.length > UPDATE_BODY_LIMIT ? body.slice(0, UPDATE_BODY_LIMIT) + '…' : body,
      asset: asset,
      releaseUrl: String(release.html_url || ('https://github.com/' + UPDATE_REPO + '/releases/tag/' + encodeURIComponent(latest.raw))),
      platform: platform
    };
  }

  // 只认手机线：releases/latest 是全仓库最新，TV 版一发布就会把指针抢到 tv-vX，
  // 手机端于是误报一条更新。这里改成拉列表、跳过 tv- 前缀，取第一条手机线正式版。
  Core.apiLatestRelease = function () {
    return Core.requestGitHub('https://api.github.com/repos/' + UPDATE_REPO + '/releases?per_page=30').then(function (list) {
      var rows = list && typeof list.length === 'number' ? list : [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r || r.draft || r.prerelease) continue;
        if (/^tv-/i.test(String(r.tag_name || ''))) continue;
        return r;
      }
      return null;
    });
  };

  Core.checkForUpdate = function (opts) {
    var opt = opts || {};
    var installed = opt.installed || { version: Core.version, build: 0 };
    var platform = opt.platform || runtimePlatform();
    return Core.apiLatestRelease().then(function (release) { return buildUpdateResult(release, installed, platform); });
  };

  Core.parseSemVer = parseSemVer;
  Core.compareVersion = compareVersion;
  Core.runtimePlatform = runtimePlatform;
  Core.matchAssetForPlatform = matchAssetForPlatform;
  Core.buildUpdateResult = buildUpdateResult;

  Core.apiUserRepos = function (owner) {
    return Core.requestGitHub('https://api.github.com/users/' + encodeURIComponent(String(owner)) + '/repos?per_page=100&sort=updated');
  };

  /**
   * Discovery query builder.
   * options: { starMin, windowDays, perPage, page }
   *   - starMin:   explicit minimum stars (0 = no star cut-off). Omitted keeps the legacy defaults.
   *   - windowDays: extra "pushed:>Nd" recency guard for hot / rising.
   */
  Core.discoveryRequest = function (kind, nowMs, options) {
    var opt = options && typeof options === 'object' ? options : null;
    var now = Number(nowMs) || Date.now();
    function daysAgo(days) { return new Date(now - days * 86400000).toISOString().slice(0, 10); }
    var windowDays = opt ? Math.max(0, Number(opt.windowDays) || 0) : 0;
    var perPage = Math.min(100, Math.max(1, Number(opt && opt.perPage) || 30));
    var page = Math.max(1, Number(opt && opt.page) || 1);
    var starMin = opt && opt.starMin != null ? Math.max(0, Number(opt.starMin) || 0) : null;
    var parts = [];
    var sort = 'stars', order = 'desc';
    if (kind === 'rising') {
      // Young projects that already gathered real traction: recent + a sane star floor.
      var riseMin = starMin == null ? 100 : starMin;
      parts.push('created:>' + daysAgo(windowDays || 180));
      if (riseMin > 0) parts.push('stars:>=' + riseMin);
      if (riseMin <= 1000) parts.push('stars:<3000');
      sort = 'stars';
    } else if (kind === 'fresh') {
      parts.push('created:>' + daysAgo(windowDays || 45));
      var freshMin = starMin == null ? 10 : starMin;
      if (freshMin > 0) parts.push('stars:>=' + freshMin);
    } else if (kind === 'updated') {
      parts.push('pushed:>' + daysAgo(windowDays || 3));
      var updMin = starMin == null ? 50 : starMin;
      if (updMin > 0) parts.push('stars:>=' + updMin);
      sort = 'updated';
    } else {
      var hotMin = starMin == null ? 50 : starMin;
      if (hotMin > 0) parts.push('stars:>=' + hotMin);
      if (windowDays) parts.push('pushed:>' + daysAgo(windowDays));
    }
    return { query: parts.join(' '), sort: sort, order: order, perPage: perPage, page: page };
  };

  Core.discoverPage = function (kind, nowMs, options) {
    var spec = Core.discoveryRequest(kind, nowMs, options);
    return Core.apiSearch(spec.query, { sort: spec.sort, order: spec.order, perPage: spec.perPage, page: spec.page }).then(function (payload) {
      var items = payload && Array.isArray(payload.items) ? payload.items : [];
      var now = Number(nowMs) || Date.now();
      var total = payload && typeof payload.total_count === 'number' ? payload.total_count : items.length;
      return {
        items: items.map(function (raw) { return Catalog.toApplicationRecord(raw, now); }),
        total: total,
        page: spec.page,
        perPage: spec.perPage,
        hasMore: spec.page * spec.perPage < Math.min(total, 1000)
      };
    });
  };

  Core.discover = function (kind, nowMs, options) {
    return Core.discoverPage(kind, nowMs, options).then(function (payload) { return payload.items; });
  };

  Core.searchRepositories = function (query, options) {
    var opt = options || {};
    var text = String(query || '').trim();
    var reference = Catalog.parseRepositoryReference(text);
    if (reference) {
      return Core.apiRepo(reference.owner + '/' + reference.repo).then(function (raw) {
        return raw ? [Catalog.toApplicationRecord(raw, Core.net.now())] : [];
      });
    }
    var expression = text;
    // Best match by default: a search engine should not hand back the most-starred
    // repository that merely mentions the word in its README.
    var order = opt.sort && opt.sort !== 'best' ? { sort: opt.sort, order: opt.order || 'desc' } : { sort: 'best' };
    return Core.apiSearch(expression, Object.assign({ perPage: opt.perPage || 30, page: opt.page || 1 }, order)).then(function (payload) {
      var items = payload && Array.isArray(payload.items) ? payload.items : [];
      return items.map(function (raw) { return Catalog.toApplicationRecord(raw, Core.net.now()); });
    });
  };

  function dedupeRecords(list) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (app) {
      if (!app) return;
      var key = String(app.id || '').toLowerCase();
      if (!key && app.owner && app.repo) key = String(app.owner).toLowerCase() + '/' + String(app.repo).toLowerCase();
      if (!key || seen[key]) return;
      seen[key] = true;
      out.push(app);
    });
    return out;
  }

  // Cards per discover screenful. One constant so the counter, the first paint and "load more"
  // can never disagree about how big a page is.
  var FEED_PAGE_SIZE = 30;

  // How long the launch greeting stays before it collapses on its own. The greeting is the only
  // place the app tagline lives now, so it must still be readable, then get out of the way.
  var WELCOME_HOLD_MS = 3000;
  Core.WELCOME_HOLD_MS = WELCOME_HOLD_MS;

  /**
   * One feed, filtered and ordered. Both the index pager and the discover list go through here,
   * so the number printed in "共 N 个" always describes the cards paging can actually deliver.
   * options: { starMin, starFloor, windowDays, category }
   */
  Core.feedSelect = function (records, kind, options) {
    var opt = options && typeof options === 'object' ? options : {};
    var windowDays = Number(opt.windowDays) || 0;
    var starMin = Number(opt.starMin) || 0;
    var starFloor = Number(opt.starFloor) || 0;
    var list = (records || []).filter(Boolean);
    if (starFloor > 0) {
      list = list.filter(function (app) { return Number(app.stars || 0) >= starFloor; });
    }
    if (windowDays > 0) {
      list = list.filter(function (app) { return Number(app.updatedHours || 0) <= windowDays * 24; });
    }
    if (starMin > 0) {
      list = list.filter(function (app) { return Number(app.stars || 0) >= starMin; });
    }
    // The category chip narrows the very list the counter is taken from.
    if (opt.category && opt.category !== 'all') {
      list = list.filter(function (app) { return app.category === opt.category; });
    }
    // Newest first for 最新 / 最近更新, and an undated row sinks to the bottom instead of
    // jumping to the top (a missing date must never win a recency sort).
    function recency(field) {
      return function (a, b) {
        var ah = Number(a[field]); ah = isFinite(ah) ? ah : 1e9;
        var bh = Number(b[field]); bh = isFinite(bh) ? bh : 1e9;
        if (ah !== bh) return ah - bh;
        return (Number(b.stars) || 0) - (Number(a.stars) || 0);
      };
    }
    if (kind === 'fresh') {
      list.sort(recency('createdHours'));
    } else if (kind === 'updated') {
      list.sort(recency('updatedHours'));
    } else if (kind === 'rising') {
      list.sort(function (a, b) {
        var va = Number(a.stars || 0) / Math.max(1, Number(a.createdHours || 1) / 24);
        var vb = Number(b.stars || 0) / Math.max(1, Number(b.createdHours || 1) / 24);
        return vb - va;
      });
    } else {
      list.sort(function (a, b) {
        var delta = (Number(b.stars) || 0) - (Number(a.stars) || 0);
        if (delta !== 0) return delta;
        return String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' });
      });
    }
    return list;
  };

  // Slice a whole feed into one screenful. total / shown / hasMore all come out of the same
  // array, so the counter can never promise cards that paging cannot reach, and the button
  // only appears while there really is more to show.
  Core.feedWindow = function (records, shown) {
    var all = dedupeRecords(records || []);
    var total = all.length;
    var wanted = Number(shown) > 0 ? Number(shown) : FEED_PAGE_SIZE;
    var count = Math.min(total, Math.max(FEED_PAGE_SIZE, wanted));
    return {
      apps: all.slice(0, count),
      total: total,
      shown: count,
      hasMore: count < total,
      perPage: FEED_PAGE_SIZE
    };
  };
  Core.FEED_PAGE_SIZE = FEED_PAGE_SIZE;

  /**
   * Score real GitHub results by how well they answer what the user typed.
   * A Chinese scope word ("影音") is scored against its English concept words,
   * so a player / media server / ffmpeg frontend all rank above noise.
   */
  Core.rankSearchRecords = function (list, terms, rawText) {
    var lowered = String(rawText || '').trim().toLowerCase();
    var words = (terms || []).map(function (t) { return String(t).toLowerCase(); }).filter(Boolean);
    // A qualifier-only board (时间 / 星标 / 平台 with no keyword) has nothing to score
    // against: dropping every row for "no word hit" would empty the list, so GitHub's
    // own order survives untouched.
    if (!words.length) return (list || []).slice();
    var scored = [];
    (list || []).forEach(function (app) {
      if (!app || !app.id || app.archived) return;
      var name = String(app.name || '') + ' ' + String(app.repo || '') + ' ' + String(app.id || '');
      var body = String(app.desc || '') + ' ' + String(app.about || '');
      var topics = (app.topics || []).join(' ');
      var hay = (name + ' ' + body + ' ' + topics + ' ' + String(app.lang || '')).toLowerCase();
      var score = 0;
      var hits = 0;
      words.forEach(function (word) {
        if (!word) return;
        var weight = word === lowered ? 4 : 3;
        if (name.toLowerCase().indexOf(word) > -1) { score += weight * 2; hits += 2; }
        else if (body.toLowerCase().indexOf(word) > -1) { score += weight * 0.6; hits += 1; }
        if (topics.toLowerCase().indexOf(word) > -1) { score += weight; hits += 1; }
      });
      if (!hits) return;
      // Popularity matters as much as a literal word hit: jellyfin must outrank a
      // 100-star repo that happens to be named "video".
      score += 2.2 * Math.log10(Math.max(1, Number(app.stars) || 1));
      if (Number(app.updatedHours) <= 24 * 60) score += 1.2;             // freshness nudge
      if (Number(app.updatedHours) <= 24 * 14) score += 0.8;
      scored.push({ app: app, score: score });
    });
    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return (Number(b.app.stars) || 0) - (Number(a.app.stars) || 0);
    });
    return scored.map(function (item) { return item.app; });
  };

  // Qualifier string shared by every request of one search:
  // pushed:* means "recently active", created:* means "born inside the window".
  Core.searchQualifiers = function (options) {
    var opt = options || {};
    var parts = [];
    if (Number(opt.windowDays) > 0) {
      var edge = new Date(Core.net.now() - Number(opt.windowDays) * 86400000).toISOString().slice(0, 10);
      parts.push((opt.windowMode === 'created' ? 'created:>=' : 'pushed:>=') + edge);
    }
    if (Number(opt.starMin) > 0) parts.push('stars:>=' + Math.floor(Number(opt.starMin)));
    return parts.length ? ' ' + parts.join(' ') : '';
  };

  // Turn the typed text + chosen types into the concrete GitHub queries one search spends.
  // GitHub has no OR, so a Chinese scope word becomes a few serial queries, and every
  // selected type spends one more query on its concept word.
  Core.buildSearchRequests = function (text, options) {
    var opt = options || {};
    var rawText = String(text || '').trim();
    var qualifiers = Core.searchQualifiers(opt);
    var plan = Catalog.searchPlan(rawText);
    var requests = [];
    var terms = [];
    if (rawText) {
      requests.push(rawText + qualifiers);
      if (plan.matched) {
        plan.queries.slice(0, 2).forEach(function (term) {
          // A concept word matches a huge number of tiny repos; keep the ones that matter.
          requests.push(term + ' in:name,description,topics' + qualifiers + (Number(opt.starMin) > 0 ? '' : ' stars:>=100'));
        });
      }
      terms = plan.matched ? plan.terms.slice() : [];
      terms.push(rawText);
    }
    var typeWords = Array.isArray(opt.typeWords) ? opt.typeWords.filter(Boolean) : [];
    var typeBudget = Math.max(0, 5 - requests.length);
    // Browsing by type alone has no keyword to lean on, so it may spend the whole budget
    // fanning the category's English synonyms; a typed query keeps at most two type words.
    var typeCap = rawText ? 2 : 5;
    typeWords.slice(0, Math.min(typeCap, typeBudget)).forEach(function (word) {
      requests.push(word + ' in:name,description,topics' + qualifiers + (Number(opt.starMin) > 0 || rawText ? '' : ' stars:>=100'));
      terms.push(word);
    });
    if (!requests.length && qualifiers.trim()) requests.push(qualifiers.trim());
    return { requests: requests.slice(0, 5), terms: terms, qualified: qualifiers };
  };

  // Every qualifier-only board (时间 / 星标 / 平台 / 类型) still needs a pool to filter, and
  // a platform check needs a pool most of all: its rows are only decided by real release
  // assets, so an empty pool can only ever answer "nothing". With no keyword and no type
  // the pool therefore comes from the most-starred repos first, which is also where
  // installers actually live.
  Core.platformCandidateFloor = function (options) {
    var opt = options || {};
    var starMin = Number(opt.starMin) || 0;
    if (String(opt.query || '').trim()) return starMin;
    if (Number(opt.typeCount) || 0) return starMin;
    if (!Number(opt.platformCount)) return starMin;
    return Math.max(starMin, 500);
  };

  // Run every request of one page one after another. GitHub's secondary limits punish
  // bursts, so a 403 / 429 gets a short backoff and up to two retries before we move on.
  Core.searchMany = function (requests, page, perPage, terms, rawText, sort) {
    var list = Array.isArray(requests) && requests.length ? requests : [String(rawText || '')];
    var order = sort && sort !== 'best' ? sort : 'best';
    var acc = [];
    var failures = 0;
    var chain = Promise.resolve();
    function fetchPage(expression, attempt) {
      return Core.searchRepositories(expression, { perPage: perPage, page: page || 1, sort: order, order: 'desc' }).then(function (records) {
        return records;
      }, function (err) {
        if (attempt < 2 && err && err.kind === 'ratelimit') {
          return new Promise(function (resolve) { setTimeout(resolve, 2200); }).then(function () {
            return fetchPage(expression, attempt + 1);
          });
        }
        failures += 1;
        return [];
      });
    }
    list.forEach(function (expression) {
      chain = chain.then(function () {
        return fetchPage(expression, 0).then(function (records) {
          acc = acc.concat(records);
        });
      });
    });
    return chain.then(function () {
      Core.lastSearchPartial = failures > 0;
      var merged = dedupeRecords(acc);
      // An explicit order (stars / velocity / updated) must survive the merge, otherwise
      // the user picks "星标最多" and still sees relevance order.
      if (order !== 'best') {
        var key = order === 'velocity' ? 'velocity' : order;
        return merged.slice().sort(compareApplications({ sortKey: key }));
      }
      return Core.rankSearchRecords(merged, terms, rawText);
    });
  };

  // Search is pulled one GitHub page at a time (50 rows per request), never 5 queries x 100
  // up front: the first page paints after roughly one round-trip, and the next page is only
  // asked for when the reader actually reaches the bottom of the list.
  Core.SEARCH_BATCH = 50;
  Core.SEARCH_MAX_PAGE = 10;       // GitHub stops paging at 1000 rows per query
  Core.SEARCH_PREFETCH_LANES = 1;  // 首屏只等一条请求，第二条在后台补上来
  Core.createSearchStream = function (requests, terms, rawText, sort) {
    var list = Array.isArray(requests) && requests.length ? requests.slice() : [String(rawText || '')];
    var order = sort && sort !== 'best' ? sort : 'best';
    var queue = list.map(function (expr) { return { expr: expr, page: 1 }; });
    var acc = [];
    var visible = [];
    var seenIds = {};
    var failures = 0;
    var stopped = false;

    function fetchPage(expr, pageNo, attempt) {
      return Core.searchRepositories(expr, { perPage: Core.SEARCH_BATCH, page: pageNo, sort: order, order: 'desc' }).then(function (records) {
        return records;
      }, function (err) {
        if (attempt < 2 && err && err.kind === 'ratelimit') {
          return new Promise(function (resolve) { setTimeout(resolve, 2200); }).then(function () {
            return fetchPage(expr, pageNo, attempt + 1);
          });
        }
        failures += 1;
        return [];
      });
    }

    function merge() {
      var merged = dedupeRecords(acc);
      var ranked;
      if (order !== 'best') {
        var key = order === 'velocity' ? 'velocity' : order;
        ranked = merged.slice().sort(compareApplications({ sortKey: key }));
      } else {
        ranked = Core.rankSearchRecords(merged, terms, rawText);
      }
      // Append-only: rows already on screen keep their slot, a new page lands below them.
      var fresh = [];
      ranked.forEach(function (app) {
        var id = app && app.id ? String(app.id) : '';
        if (!id || seenIds[id]) return;
        seenIds[id] = true;
        fresh.push(app);
      });
      if (fresh.length) visible = visible.concat(fresh);
    }

    function hasMore() {
      return !stopped && queue.length > 0 && visible.length < SEARCH_RESULT_CAP;
    }

    function snapshot(appended) {
      return { appended: appended || 0, visible: visible.slice(), hasMore: hasMore() };
    }

    function pump(count) {
      var take = Math.min(Math.max(1, count || 1), queue.length);
      if (stopped || !take || visible.length >= SEARCH_RESULT_CAP) {
        queue.length = 0;
        return Promise.resolve(snapshot(0));
      }
      var jobs = queue.splice(0, take);
      return Promise.all(jobs.map(function (job) {
        return fetchPage(job.expr, job.page, 0).then(function (records) {
          if (stopped) return 0;
          if (records && records.length) {
            acc = acc.concat(records);
            // A full page means there is plausibly another one behind it: queue it at the tail
            // so every query's page 1 is served before anyone's page 2.
            if (records.length >= Core.SEARCH_BATCH && job.page < Core.SEARCH_MAX_PAGE) {
              queue.push({ expr: job.expr, page: job.page + 1 });
            }
          }
          return records ? records.length : 0;
        });
      })).then(function () {
        if (stopped) return snapshot(0);
        var before = visible.length;
        merge();
        return snapshot(visible.length - before);
      });
    }

    return {
      pump: pump,
      hasMore: hasMore,
      visible: function () { return visible.slice(); },
      partial: function () { return failures > 0; },
      stop: function () { stopped = true; queue.length = 0; }
    };
  };

  /**
   * Live GitHub search that behaves like a search engine rather than a local filter:
   * 1. the typed text is always sent to /search/repositories;
   * 2. a Chinese scope word fans out into its English concept words (a few parallel
   *    queries, because GitHub has no OR), and results are merged and de-duplicated;
   * 3. merged results are scored by name / description / topics match, then popularity
   *    and freshness, with archived repositories dropped;
   * 4. sparse answers get one wider `in:name,description,readme` pass before giving up.
   */
  Core.searchRepositoriesSmart = function (query, options) {
    var opt = options || {};
    var rawText = String(query || '').trim();
    if (!rawText) return Promise.resolve([]);
    var reference = Catalog.parseRepositoryReference(rawText);
    if (reference) return Core.searchRepositories(rawText, opt);
    var perPage = Math.min(Number(opt.perPage) || 30, 50);
    var built = Core.buildSearchRequests(rawText, opt);
    return Core.searchMany(built.requests, 1, perPage, built.terms, rawText).then(function (ranked) {
      if (ranked.length >= 8) return ranked;
      var wide = rawText + ' in:name,description,readme' + built.qualified;
      return Core.apiSearch(wide, { perPage: perPage, sort: 'best' }).then(function (payload) {
        var items = payload && Array.isArray(payload.items) ? payload.items : [];
        var extra = items.map(function (raw) { return Catalog.toApplicationRecord(raw, Core.net.now()); });
        return Core.rankSearchRecords(dedupeRecords(ranked.concat(extra)), built.terms, rawText);
      }, function () { return ranked; });
    });
  };

  // Typo tolerance: one edit away from a known hot word, only for 4+ characters.
  Core.spellSuggestion = function (query) {
    var text = String(query || '').trim().toLowerCase();
    if (text.length < 4 || /\s/.test(text)) return '';
    function distance(a, b) {
      var prev = [];
      for (var j = 0; j <= b.length; j += 1) prev[j] = j;
      for (var i = 1; i <= a.length; i += 1) {
        var cur = [i];
        for (var k = 1; k <= b.length; k += 1) {
          cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
        }
        prev = cur;
      }
      return prev[b.length];
    }
    var candidates = SPELL_WORDS;
    for (var c = 0; c < candidates.length; c += 1) {
      var word = String(candidates[c]).toLowerCase();
      if (!word || word === text) continue;
      if (distance(text, word) === 1) return word;
    }
    return '';
  };

  Core.fetchReadmeDocument = function (app, options) {
    var opt = options || {};
    var branch = opt.branch || app.version || 'main';
    var names = Array.isArray(opt.names) && opt.names.length ? opt.names.slice() : README_NAMES.slice();
    var mirrorLimit = typeof opt.mirrorLimit === 'number' && opt.mirrorLimit > 0 ? opt.mirrorLimit : 0;

    // 单个源：成功返回文本；404 标记为确定性不存在；其余网络/5xx 失败交由上层尝试镜像。
    // 注意 body 读取也可能在被 abort 时 reject，必须一并兜住，否则整条链路会静默挂住。
    function attemptUrl(url) {
      return fetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, Core.net.readmeMs)
        .then(function (res) {
          var status = Number(res && res.status) || 0;
          if (!(responseIsOk(res) || status === 200)) return { __readmeStatus: status };
          return res.text().then(function (text) {
            return text && text.trim() ? text : null;
          }, function () { return { __readmeFail: true }; });
        }, function () { return { __readmeFail: true }; });
    }

    // 一个文件名：主源(raw)先上；主源 900ms 没回音就并行镜像兜底，谁先拿到用谁。
    // 国内 raw.githubusercontent.com 常被墙，旧逻辑要干等 9 秒才换镜像，这是「介绍半天不出来」的主因。
    function fetchName(name) {
      var raw = 'https://raw.githubusercontent.com/' + encodeURIComponent(app.owner) + '/' + encodeURIComponent(app.repo) +
        '/' + encodeURIComponent(branch) + '/' + name;
      var mirrors = Core.mirrorOptions().map(function (p) { return Core.mirrorLink(p, raw); });
      if (mirrorLimit) mirrors = mirrors.slice(0, mirrorLimit);
      return new Promise(function (resolve) {
        var finished = false;
        var rawSettled = false;
        var mirrorStarted = false;
        var mirrorDone = false;
        var mirrorMisses = 0;
        var hedgeTimer = null;
        var finish = function (value) {
          if (finished) return;
          finished = true;
          if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
          resolve(value);
        };
        var maybeDone = function () {
          if (finished) return;
          if (mirrorStarted && mirrorDone) { finish(null); return; }
          if (rawSettled && !mirrorStarted) finish(null);
        };
        var runMirror = function (i) {
          if (finished) return;
          if (i >= mirrors.length) {
            mirrorDone = true;
            // 所有镜像都确定性 404：文件确实不存在，不必再等被墙的主源超时。
            if (mirrors.length && mirrorMisses === mirrors.length) { finish(null); return; }
            maybeDone();
            return;
          }
          attemptUrl(mirrors[i]).then(function (result) {
            if (finished) return;
            if (typeof result === 'string') { finish(result); return; }
            if (result && result.__readmeStatus === 404) mirrorMisses += 1;
            runMirror(i + 1);
          }, function () { runMirror(i + 1); });
        };
        var startMirror = function () {
          if (finished || mirrorStarted) return;
          mirrorStarted = true;
          if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
          runMirror(0);
        };
        hedgeTimer = setTimeout(startMirror, README_HEDGE_MS);
        attemptUrl(raw).then(function (result) {
          rawSettled = true;
          if (finished) return;
          if (typeof result === 'string') { finish(result); return; }
          // 主源确定性 404 且镜像还没开跑：镜像同样是 404，不再浪费请求。
          if (result && result.__readmeStatus === 404 && !mirrorStarted) { finish(null); return; }
          startMirror();
          // 所有镜像都确定性 404：不必再等被墙的主源超时。
          if (mirrorDone && mirrors.length && mirrorMisses === mirrors.length) { finish(null); return; }
          maybeDone();
        }, function () {
          rawSettled = true;
          startMirror();
          maybeDone();
        });
      });
    }

    if (opt.parallel) {
      // 命中即返回，不等最慢的那个（否则被墙的主源超时会把整次探测拖到 9 秒）。
      return new Promise(function (resolve) {
        var remaining = names.length;
        var settled = false;
        var settle = function (value) { if (settled) return; settled = true; resolve(value); };
        names.forEach(function (name) {
          fetchName(name).then(function (text) {
            if (typeof text === 'string') { settle(text); return; }
            remaining -= 1;
            if (remaining <= 0) settle(null);
          }, function () {
            remaining -= 1;
            if (remaining <= 0) settle(null);
          });
        });
      });
    }

    var index = 0;
    function next() {
      if (index >= names.length) return Promise.resolve(null);
      var name = names[index];
      index += 1;
      return fetchName(name).then(function (text) { return typeof text === 'string' ? text : next(); });
    }
    return next();
  };

  /** 仓库自带的中文说明（作者自己写的），命中即可直接展示，省掉整篇机器翻译。 */
  Core.fetchChineseReadme = function (app, options) {
    var opt = options || {};
    var budget = Number(Core.net.chineseReadmeMs) || 4500;
    // 三个最可能的文件名并行探、每个只挂 2 个镜像，整体 ~4.5 秒预算：
    // 探不到就当没有，交给机器翻译，绝不让详情页等它。
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        resolve(null);
      }, budget);
      var done = function (value) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(typeof value === 'string' && value.trim() ? value : null);
      };
      Core.fetchReadmeDocument(app, {
        branch: opt.branch,
        names: README_ZH_NAMES.slice(0, 6),
        parallel: true,
        // 6 个候选名并行探、每个只挂 1 个镜像（raw 直接 404 时镜像根本不会发请求），
        // 单轮最多 6 个请求，避免对镜像造成突发压力。
        mirrorLimit: 1
      }).then(done, function () { done(null); });
    });
  };

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 4. Core: mirrors
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  Core.setMirrorOverride = function (value) {
    Core.mirrorOverride = normaliseMirrorPrefix(value);
    Core.mirrorCache = null;
  };

  // 自动镜像总开关：默认开。挂代理时直连本来就快，代码不会因为开关开着就绕远路——
  // 只有直连真的卡住才启用镜像；怕被打扰的人可以一键关成「仅直连」。
  Core.autoMirror = function () {
    try {
      var v = globalScope.localStorage ? globalScope.localStorage.getItem(MIRROR_AUTO_KEY) : null;
      return v == null ? true : String(v) !== '0';
    } catch (e) { return true; }
  };

  Core.setAutoMirror = function (on) {
    try { if (globalScope.localStorage) globalScope.localStorage.setItem(MIRROR_AUTO_KEY, on ? '1' : '0'); } catch (e) { /* noop */ }
    Core.mirrorCache = null;
  };

  Core.mirrorOptions = function () {
    if (Core.mirrorOverride) return [Core.mirrorOverride];
    if (!Core.autoMirror()) return [];
    return MIRROR_PRESETS.slice();
  };

  // 直连健康度。连续失败两次，本会话把直连超时压到 1.2s 并改为镜像优先；
  // 只要直连成功一次就清零——用户挂上代理后，下一次请求立刻回到直连，不会一直绕镜像。
  Core.noteDirect = function (ok, costMs) {
    var n = Core.net;
    if (ok) { n.directFails = 0; n.directCost = Math.max(1, Number(costMs) || 1); return; }
    n.directFails = (n.directFails || 0) + 1;
  };

  Core.directTimeout = function () {
    return (Core.net.directFails || 0) >= 2 ? 1200 : Math.min(2500, Core.net.githubMs);
  };

  // 镜像优先只在「直连已经连挂两次」且「确实有镜像成功过」时成立，避免无谓绕路。
  Core.preferMirror = function () {
    if (!Core.autoMirror()) return false;
    if ((Core.net.directFails || 0) < 2) return false;
    var list = Core.healthyMirrors();
    for (var i = 0; i < list.length; i += 1) {
      var rec = Core.mirrorHealth[normaliseMirrorPrefix(list[i])] || {};
      if (rec.state === 'ok' && !Core.mirrorCooling(list[i])) return true;
    }
    return false;
  };

  // 1.1.6：镜像健康度记忆。第一次走不通的镜像冷却 10 分钟排到队尾，用户不用每次都先白等一个超时。
  Core.mirrorHealth = Core.mirrorHealth || Object.create(null);

  Core.noteMirror = function (prefix, ok, costMs) {
    var key = normaliseMirrorPrefix(prefix);
    if (!key) return;
    var now = Core.net.now();
    var rec = Core.mirrorHealth[key] || { fails: 0, okAt: 0, failAt: 0, cost: 0, state: '' };
    if (ok) { rec.okAt = now; rec.cost = Math.max(1, Number(costMs) || 1); rec.fails = 0; rec.state = 'ok'; }
    else { rec.failAt = now; rec.fails = (rec.fails || 0) + 1; rec.state = 'fail'; }
    Core.mirrorHealth[key] = rec;
  };

  Core.mirrorCooling = function (prefix) {
    var rec = Core.mirrorHealth[normaliseMirrorPrefix(prefix)];
    if (!rec || rec.state !== 'fail') return false;
    return Core.net.now() - rec.failAt < MIRROR_COOLDOWN_MS;
  };

  // 健康优先，其次按上次成功耗时从快到慢；全在冷却里时照原顺序兜底，总比不试强。
  Core.healthyMirrors = function () {
    var list = Core.mirrorOptions().slice();
    list.sort(function (a, b) {
      var ca = Core.mirrorCooling(a) ? 1 : 0;
      var cb = Core.mirrorCooling(b) ? 1 : 0;
      if (ca !== cb) return ca - cb;
      var ra = Core.mirrorHealth[normaliseMirrorPrefix(a)] || {};
      var rb = Core.mirrorHealth[normaliseMirrorPrefix(b)] || {};
      return (Number(ra.cost) || 99999) - (Number(rb.cost) || 99999);
    });
    return list;
  };

  Core.mirrorLink = function (prefix, originalUrl) {
    return normaliseMirrorPrefix(prefix) + String(originalUrl || '');
  };

  Core.probeMirror = function (prefix) {
    var target = normaliseMirrorPrefix(prefix);
    if (!target) return Promise.reject(new Error('无效的镜像地址'));
    return fetchWithTimeout(target, { method: 'GET', mode: 'no-cors', cache: 'no-store' }, Core.net.probeMs).then(function () { return true; });
  };

  Core.resetMirror = function () { Core.mirrorCache = null; };

  /**
   * Probe candidates in order; the first reachable one wins and is cached five minutes.
   * A hanging/rejected mirror is skipped and the next candidate is tried. If every
   * probe fails, the primary preset is returned as fallback.
   */
  Core.pickMirror = function () {
    var now = Core.net.now();
    if (Core.mirrorOverride) return Promise.resolve(Core.mirrorOverride);
    if (Core.mirrorCache && now - Core.mirrorCache.at < MIRROR_TTL_MS) return Promise.resolve(Core.mirrorCache.prefix);
    var candidates = Core.mirrorOptions();
    var index = 0;
    var next = function () {
      if (index >= candidates.length) {
        var fallback = candidates[0] || (Core.autoMirror() ? MIRROR_PRESETS[0] : '');
        Core.mirrorCache = { prefix: fallback, at: Core.net.now() };
        return Promise.resolve(fallback);
      }
      var candidate = candidates[index];
      index += 1;
      return Core.probeMirror(candidate).then(function () {
        Core.mirrorCache = { prefix: candidate, at: Core.net.now() };
        return candidate;
      }, function () { return next(); });
    };
    return next();
  };

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 5. Core: translation (online first, on-device offline fallback) with code-block protection
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  var TRANSLATION_CACHE_LIMIT = 300;

  Core.resetTranslation = function () {
    Core.translation.cache = Object.create(null);
    Core.translation.waits = Object.create(null);
    Core.translation.engine = 'none';
    Core.translation.packMissing = false;
    Core.translation.lastState = 'unknown';
    Core.translation.cacheDirty = false;
    Core.translation.onlineDownUntil = 0;
    Core.translation.onlineMisses = 0;
    Core.translation.mmDownUntil = 0;
    Core.translation.probeAt = 0;
    Core.translation.probeOk = null;
    Core.translation.edgeDownUntil = 0;
    Core.translation.edgeMisses = 0;
    Core.translation.lastOnline = '';
  };

  // ── Native bridge ─────────────────────────────────────────────────────────────────────────────
  // Inside the iOS shell the page hands translation to native code after the online attempt.
  // Online translation is tried first; when the endpoint is unreachable the on-device Apple
  // engine answers, and only then does the page keep the original text.

  function nativeBridge() {
    var scope = globalScope || {};
    var kit = scope.webkit;
    return (scope.__STAR_BRIDGE__ && kit && kit.messageHandlers && kit.messageHandlers.starTranslate) || null;
  }
  Core.nativeBridge = nativeBridge;

  function loadTranslationCache() {
    var stored = readJson(STORAGE_KEYS.trCache, null);
    if (!stored || typeof stored !== 'object') return;
    Object.keys(stored).forEach(function (key) {
      if (typeof stored[key] === 'string' && stored[key]) Core.translation.cache[key] = stored[key];
    });
  }

  function flushTranslationCache() {
    if (!Core.translation.cacheDirty) return;
    Core.translation.cacheDirty = false;
    var keys = Object.keys(Core.translation.cache);
    if (keys.length > TRANSLATION_CACHE_LIMIT) {
      keys.slice(0, keys.length - TRANSLATION_CACHE_LIMIT).forEach(function (key) { delete Core.translation.cache[key]; });
      keys = Object.keys(Core.translation.cache);
    }
    var snapshot = Object.create(null);
    keys.forEach(function (key) { snapshot[key] = Core.translation.cache[key]; });
    writeJson(STORAGE_KEYS.trCache, snapshot);
  }

  function rememberTranslation(key, value) {
    Core.translation.cache[key] = value;
    Core.translation.cacheDirty = true;
    if (Core.translation.persistTimer || typeof setTimeout !== 'function') return;
    Core.translation.persistTimer = setTimeout(function () {
      Core.translation.persistTimer = null;
      flushTranslationCache();
    }, 400);
  }
  Core.rememberTranslation = rememberTranslation;

  /** Ask native to translate; resolves null when the shell is absent, busy or fails. */
  function nativeTranslate(text) {
    return new Promise(function (resolve) {
      var bridge = nativeBridge();
      if (!bridge) { resolve(null); return; }
      var id = 'tr' + (Core.translation.seq += 1);
      var settled = false;
      var timer = null;
      var finish = function (value) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        delete Core.translation.waits[id];
        resolve(value);
      };
      timer = setTimeout(function () { finish(null); }, Core.net.nativeTranslationMs || 15000);
      Core.translation.waits[id] = function (payload) {
        var st = payload && payload.state ? String(payload.state) : null;
        if (st) { Core.translation.lastState = st; Core.translation.offline = st; }
        if (payload && payload.ok === false && payload.state === 'needs-download') {
          Core.translation.packMissing = true;
        }
        finish(payload && payload.ok && payload.text ? String(payload.text) : null);
      };
      try {
        bridge.postMessage({ action: 'translate', id: id, text: String(text == null ? '' : text) });
      } catch (err) {
        finish(null);
      }
    });
  }
  Core.nativeTranslate = nativeTranslate;

  // Online machine translation. 2026-12-26 起在线首选换成微软 Edge 翻译网关，
  // 失败再退 MyMemory / Google；全都不通才交给设备端离线包。
  function trNow() { return Core.net.now ? Core.net.now() : Date.now(); }

  // MyMemory 匿名额度按 IP 计；一旦被限流就整段冷却，别让每个 480 字片都先撞一次 429。
  function myMemoryOpen() { return trNow() >= Number(Core.translation.mmDownUntil || 0); }
  function markMyMemoryDown(ms) { Core.translation.mmDownUntil = trNow() + Number(ms || 30 * 60 * 1000); }
  Core.mmLiving = myMemoryOpen;

  // ── 微软 Edge 翻译网关 ───────────────────────────────────────────────────────────────
  // 只认 POST + application/json：GET、text/plain、不带浏览器 UA 都会被 400 顶回来；
  // OPTIONS 预检回 204 + Access-Control-Allow-Origin:*，所以 WebView / WKWebView 里能直接 fetch。
  // 国内直连可达、免密钥、没有每日额度；实测单次 4k 字符、6 路并发都在 1 秒级返回，
  // 所以手机版和 iPhone/iPad 版都把它排在第一，MyMemory / Google 只做兜底。
  var EDGE_TR_URL = 'https://edge.microsoft.com/translate/translatetext?fromLang=en&to=zh-Hans';
  function edgeOpen() { return trNow() >= Number(Core.translation.edgeDownUntil || 0); }
  // 只轻冷却 60 秒：这一轮别每段都先白等一次，下一分钟自然重试。
  function markEdgeDown(ms) {
    Core.translation.edgeMisses = Number(Core.translation.edgeMisses || 0) + 1;
    Core.translation.edgeDownUntil = trNow() + Number(ms || 60 * 1000);
  }
  function edgePickText(payload) {
    var item = Array.isArray(payload) ? payload[0] : payload;
    var t = item && item.translations && item.translations[0];
    var out = t && t.text ? String(t.text) : '';
    return out.trim() ? out : null;
  }
  function edgeTranslate(source, timeoutMs) {
    var body = JSON.stringify([String(source == null ? '' : source)]);
    var wait = Math.max(2000, Number(timeoutMs) || Number(Core.net.edgeTranslateMs) || 7000);
    return fetchWithTimeout(EDGE_TR_URL, {
      method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body
    }, wait).then(function (res) {
      if (!responseIsOk(res)) throw new Error('edge http ' + (res && res.status));
      if (typeof res.text === 'function') {
        return res.text().then(function (raw) { return edgePickText(JSON.parse(String(raw || ''))); });
      }
      if (typeof res.json === 'function') return res.json().then(edgePickText);
      return null;
    });
  }
  Core.edgeTranslate = edgeTranslate;

  /** 启动后空闲探一次 Edge；结论存 sessionStorage 30 分钟，省掉首屏那一次白等。 */
  Core.probeTranslationChannel = function (options) {
    var opt = options || {};
    var KEY = 'ss_tr_probe';
    var nowT = trNow();
    var cached = null;
    try { cached = JSON.parse(globalScope.sessionStorage.getItem(KEY) || 'null'); } catch (ignored) { cached = null; }
    if (!opt.force && cached && nowT - Number(cached.at || 0) < 30 * 60 * 1000) {
      Core.translation.probeAt = Number(cached.at || 0);
      Core.translation.probeOk = !!cached.ok;
      if (!cached.ok) markEdgeDown(60 * 1000);
      return Promise.resolve(!!cached.ok);
    }
    return edgeTranslate('ok', Math.max(2500, Number(Core.net.channelProbeMs) || 1200)).then(function (t) {
      var ok = !!t;
      if (!ok) markEdgeDown(60 * 1000);
      Core.translation.probeAt = nowT;
      Core.translation.probeOk = ok;
      try { globalScope.sessionStorage.setItem(KEY, JSON.stringify({ at: nowT, ok: ok })); } catch (ignored) { /* 存不下只留内存 */ }
      return ok;
    }, function () {
      markEdgeDown(60 * 1000);
      Core.translation.probeAt = nowT;
      Core.translation.probeOk = false;
      return false;
    });
  };

  function onlineTranslate(text) {
    var source = String(text == null ? '' : text);
    // ① Edge 先行
    var viaEdge = function () {
      if (!edgeOpen()) return Promise.resolve(null);
      return edgeTranslate(source).then(function (t) {
        if (!t) { markEdgeDown(60 * 1000); return null; }
        Core.translation.edgeDownUntil = 0;
        Core.translation.edgeMisses = 0;
        Core.translation.lastOnline = 'edge';
        return t;
      }, function () {
        markEdgeDown(60 * 1000);
        return null;
      });
    };
    // ② MyMemory：免 key、CORS *，但单次上限 500 字符、每天约 500 字额度
    var viaMyMemory = function () {
      if (!myMemoryOpen() || source.length > 480) return Promise.resolve(null);
      var u = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(source) + '&langpair=en%7Czh-CN';
      return fetchWithTimeout(u, { method: 'GET', cache: 'no-store' }, Core.net.myMemoryMs)
        .then(function (res) {
          var code = Number(res && res.status) || 0;
          // 429/403 = 当天匿名额度没了，冷却期间不再尝试，省掉每片一次白等
          if (code === 429 || code === 403) { markMyMemoryDown(30 * 60 * 1000); return null; }
          if (!responseIsOk(res)) return null;
          return res.json();
        })
        .then(function (payload) {
          var t = payload && payload.responseData && payload.responseData.translatedText;
          if (!t) return null;
          var raw = String(t);
          if (/MYMEMORY WARNING/i.test(raw)) { markMyMemoryDown(30 * 60 * 1000); return null; }
          if (/QUERY LENGTH LIMIT|INVALID/i.test(raw)) return null;
          if (!raw.trim()) return null;
          Core.translation.lastOnline = 'mymemory';
          return raw.trim();
        }, function () { return null; });
    };
    // ③ Google：只做最后兜底，URL 长度受限，长段先切 900 字再拼回去
    var googleOnce = function (piece) {
      var url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=' + encodeURIComponent(piece);
      return fetchWithTimeout(url, { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } }, Core.net.onlineTranslateMs)
        .then(function (res) {
          if (!responseIsOk(res)) throw new Error('translate http ' + (res && res.status));
          return res.json();
        })
        .then(function (payload) {
          if (!Array.isArray(payload) || !Array.isArray(payload[0])) return null;
          var out = payload[0].map(function (seg) { return Array.isArray(seg) && seg[0] ? String(seg[0]) : ''; }).join('');
          return out.trim() ? out : null;
        });
    };
    var viaGoogle = function () {
      if (source.length <= 900) return googleOnce(source);
      var pieces = sliceIntoChunks(source, 900);
      return runPool(pieces, 2, function (piece) {
        return googleOnce(piece).then(function (part) { return part == null ? piece : part; }, function () { return piece; });
      }).then(function (parts) { return parts.join(''); });
    };
    return viaEdge().then(function (t) { return t || viaMyMemory(); }).then(function (t) {
      if (t) return t;
      return viaGoogle().then(function (g) { if (g) Core.translation.lastOnline = 'google'; return g; });
    });
  }
  Core.onlineTranslate = onlineTranslate;

  // 在线通道整体降级：连续失败就别让每段都先等一次网络。
  function onlineChannelOpen() {
    var nowT = (Core.net.now ? Core.net.now() : Date.now());
    return nowT >= Number(Core.translation.onlineDownUntil || 0);
  }

  function markOnlineChannelDown() {
    var nowT = (Core.net.now ? Core.net.now() : Date.now());
    Core.translation.onlineMisses = Number(Core.translation.onlineMisses || 0) + 1;
    // 免费端点本来就抖：首次失败只歇 90 秒（下一段还能试），连续 3 次才整体降级 10 分钟。
    if (Core.translation.onlineMisses >= 3) Core.translation.onlineDownUntil = nowT + 10 * 60 * 1000;
    else Core.translation.onlineDownUntil = nowT + 90 * 1000;
  }

  // 设备端离线包固定 en → zh-Hans。日/韩/俄/阿/泰/印地语原文交给在线 auto 检测，
  // 否则会被硬按英文直译，结果和原文对不上。
  var NON_LATIN = /[\u0400-\u052f\u0590-\u05ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
  function offlineScriptFits(text) {
    var source = String(text == null ? '' : text);
    if (!source.trim()) return true;
    if (NON_LATIN.test(source)) return false;
    // 完全不含字母（纯数字/符号）时也没必要动用语言包
    return /[A-Za-z]/.test(source);
  }
  Core.offlineScriptFits = offlineScriptFits;

  function translateWithFallback(text) {
    var offline = function () {
      return nativeTranslate(text).then(function (offlineText) {
        if (offlineText) { Core.translation.engine = 'apple'; return offlineText; }
        return null;
      });
    };
    var online = function () {
      return onlineTranslate(text).then(function (onlineText) {
        if (onlineText) {
          Core.translation.engine = Core.translation.lastOnline || 'google';
          Core.translation.onlineMisses = 0;
          return onlineText;
        }
        markOnlineChannelDown();
        return offline();
      }, function () {
        markOnlineChannelDown();
        return offline();
      });
    };
    // 在线可用就永远在线优先（Edge 单段 1 秒级，比设备端模型还省事，也就不用再催人下 154MB 离线包）；
    // 只有在线已降级、或 Edge 正在冷却时，才让已经装好的离线包先行兜底。
    var onlineReady = onlineChannelOpen() && edgeOpen();
    if (!onlineReady && Core.translation.offline === 'installed' && !Core.translation.packMissing && offlineScriptFits(text)) {
      return offline().then(function (offlineText) {
        if (offlineText) return offlineText;
        return onlineChannelOpen() ? online() : null;
      });
    }
    if (!onlineChannelOpen()) return offline();
    return online();
  }
  Core.translateWithFallback = translateWithFallback;

  function requestTranslationStatus() {
    var bridge = nativeBridge();
    if (!bridge) return;
    try { bridge.postMessage({ action: 'status' }); } catch (err) { /* noop */ }
  }

  /** Trigger the system language-pack download; resolves true once the pair is usable. */
  function prepareOfflinePack() {
    var bridge = nativeBridge();
    if (!bridge) { if (uiReady()) showToast('当前环境不支持离线翻译'); return Promise.resolve(false); }
    return new Promise(function (resolve) {
      Core.translation.onPrepared = function (ok) { resolve(!!ok); };
      try { bridge.postMessage({ action: 'prepare' }); }
      catch (err) { Core.translation.onPrepared = null; resolve(false); }
    });
  }
  Core.prepareOfflinePack = prepareOfflinePack;

  /** Re-probe the offline pack state through the native bridge; resolves the current state. */
  Core.refreshTranslationState = function () {
    var bridge = nativeBridge();
    if (!bridge) return Promise.resolve(Core.translation.offline);
    var before = Core.translation.offline;
    requestTranslationStatus();
    return new Promise(function (resolve) {
      var deadline = Date.now() + 2500;
      (function poll() {
        if (Core.translation.offline !== before || Date.now() > deadline) { resolve(Core.translation.offline); return; }
        if (typeof setTimeout !== 'function') { resolve(Core.translation.offline); return; }
        setTimeout(poll, 60);
      })();
    });
  };

  /** Wait until the README document currently being loaded has settled (ready / error / disabled). */
  function ensureReadmeReady() {
    var d = runtime.detail;
    return d.readmePromise ? d.readmePromise : Promise.resolve();
  }
  Core.ensureReadmeReady = ensureReadmeReady;

  function clearTranslationCache() {
    Core.translation.cache = Object.create(null);
    Core.translation.cacheDirty = false;
    writeJson(STORAGE_KEYS.trCache, {});
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
  }
  Core.clearTranslationCache = clearTranslationCache;

  var ENGINE_LABELS = { apple: '设备端离线', edge: '在线 · 微软 Edge', mymemory: '在线 · MyMemory', google: '在线 · Google', none: '未使用' };

  /** The pure-logic test harness runs without a DOM, so every UI side effect checks first. */
  function uiReady() {
    return typeof document !== 'undefined' && !!document && typeof document.getElementById === 'function';
  }
  Core.uiReady = uiReady;

  function engineLabel(key) {
    return ENGINE_LABELS[key || Core.translation.engine] || '未使用';
  }
  Core.engineLabel = engineLabel;

  // Replies from native arrive as one object per call.
  globalScope.__STAR_NATIVE_TRANSLATION__ = function (payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.type === 'result') {
      var waiter = Core.translation.waits[payload.id];
      if (typeof waiter === 'function') waiter(payload);
      if (payload.state) Core.translation.offline = payload.state;
      if (payload.ok && payload.engine && payload.engine !== 'inline') {
        Core.translation.engine = payload.engine;
        if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
      }
      return;
    }
    if (payload.type === 'status') {
      Core.translation.offline = payload.state || 'unknown';
      if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
      return;
    }
    if (payload.type === 'prepared') {
      Core.translation.offline = payload.state || Core.translation.offline;
      var settle = Core.translation.onPrepared;
      Core.translation.onPrepared = null;
      if (typeof settle === 'function') { try { settle(!!payload.ok); } catch (ignored) { /* noop */ } }
      if (uiReady()) showToast(payload.ok ? '离线翻译语言包已就绪' : '语言包未能下载，将保留原文');
      if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
    }
  };

  /** Description-sized text: online engine first, on-device pack as fallback. */
  Core.translatePlain = function (text) {
    var source = String(text == null ? '' : text).trim();
    if (!source) return Promise.resolve('');
    var cacheKey = 'plain:' + source;
    if (Core.translation.cache[cacheKey]) return Promise.resolve(Core.translation.cache[cacheKey]);
    return translateWithFallback(source).then(function (viaNative) {
      if (!viaNative) return null;
      rememberTranslation(cacheKey, viaNative);
      return viaNative;
    });
  };

  /** A single README chunk: online first, on-device pack fallback; original kept on failure. */
  Core.translateChunk = function (chunk) {
    var text = String(chunk == null ? '' : chunk);
    if (!text.trim()) return Promise.resolve(text);
    // 内容寻址：同一句在任何仓库、任何版本下都命中同一条缓存，localStorage 也不再按全文堆 key
    var cacheKey = 'chunk:' + contentHash(text);
    if (Core.translation.cache[cacheKey] !== undefined) return Promise.resolve(Core.translation.cache[cacheKey]);
    return translateWithFallback(text).then(function (viaNative) {
      var finalText = viaNative == null ? text : viaNative;
      rememberTranslation(cacheKey, finalText);
      return finalText;
    });
  };

  /** Split prose into <=maxLength chunks while preserving every original character. */
  function sliceIntoChunks(text, maxLength) {
    var limit = Number(maxLength) || 1000;
    if (text.length <= limit) return text ? [text] : [];
    var chunks = [];
    var cursor = 0;
    while (cursor < text.length) {
      var end = Math.min(text.length, cursor + limit);
      if (end < text.length) {
        var newline = text.lastIndexOf('\n', end - 1);
        var space = text.lastIndexOf(' ', end - 1);
        var preferred = Math.max(newline, space);
        if (preferred > cursor + Math.floor(limit * 0.45)) end = preferred + (text[preferred] === '\n' ? 1 : 0);
      }
      chunks.push(text.slice(cursor, end));
      cursor = end;
    }
    return chunks;
  }
  Core.sliceIntoChunks = sliceIntoChunks;

  /**
   * 有界并发：MyMemory 免 key 端点扛得住小并发，串行才是 1.0.9/1.0.10 慢的主因。
   * 结果按输入顺序回填，拼接顺序永远和原文一致。
   */
  function runPool(items, concurrency, worker) {
    var list = Array.isArray(items) ? items.slice() : [];
    var results = new Array(list.length);
    var next = 0;
    var limit = Math.max(1, Math.min(Number(concurrency) || 1, list.length || 1));
    var lane = function () {
      if (next >= list.length) return Promise.resolve();
      var index = next;
      next += 1;
      return Promise.resolve(worker(list[index], index)).then(function (value) {
        results[index] = value;
        return lane();
      });
    };
    var lanes = [];
    for (var i = 0; i < limit; i += 1) lanes.push(lane());
    return Promise.all(lanes).then(function () { return results; });
  }
  Core.runPool = runPool;
  // Edge 单次实测能吞 4k 字符，1600 字一片既少请求又快；6 路并发实测全部 200、1 秒级返回。
  Core.TRANSLATE_CONCURRENCY = 6;
  Core.TRANSLATE_CHUNK = 1600;

  /** Fenced code blocks stay verbatim; only surrounding prose is sent to translation. */
  function splitCodeAndProse(markdown) {
    var text = String(markdown || '');
    var pattern = /^(?:[ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm;
    var segments = [];
    var last = 0;
    var match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) segments.push({ code: false, text: text.slice(last, match.index) });
      segments.push({ code: true, text: match[0] });
      last = pattern.lastIndex;
    }
    if (last < text.length) segments.push({ code: false, text: text.slice(last) });
    return segments;
  }
  // The line-anchored fence regex above only matches when the closing fence sits on its own line;
  // fall back to a plain scan so the markdown structure is never reordered or dropped.
  function splitMarkdownSegments(markdown) {
    var segments = splitCodeAndProse(markdown);
    if (segments.length === 1) return segments;
    var rebuilt = segments.map(function (seg) { return seg.text; }).join('');
    if (rebuilt !== String(markdown || '')) return [{ code: false, text: String(markdown || '') }];
    return segments;
  }
  Core.splitCodeAndProse = splitCodeAndProse;

  Core.translateMarkdown = function (markdown, onProgress) {
    var source = String(markdown || '');
    if (!source.trim()) return Promise.resolve(source);
    var cacheKey = 'markdown:' + source;
    if (Core.translation.cache[cacheKey] !== undefined) return Promise.resolve(Core.translation.cache[cacheKey]);
    var segments = splitMarkdownSegments(source);
    var plan = segments.map(function (seg) {
      return { code: seg.code, raw: seg.text, chunks: seg.code ? [] : sliceIntoChunks(seg.text, Core.TRANSLATE_CHUNK) };
    });
    var total = plan.reduce(function (sum, item) { return sum + item.chunks.length; }, 0);
    var done = 0;
    var jobs = [];
    plan.forEach(function (item) {
      if (item.code || item.chunks.length === 0) return;
      item.chunks.forEach(function (chunk) { jobs.push(chunk); });
    });
    if (!jobs.length) {
      var asIs = plan.map(function (item) { return item.code ? item.raw : item.raw; }).join('');
      return Promise.resolve(asIs);
    }
    return runPool(jobs, Core.TRANSLATE_CONCURRENCY, function (chunk) {
      // 离线包缺失不再拦截：在线（Edge 优先）能译就译，真翻不了时 fallback 会返回原文。
      return Core.translateChunk(chunk).then(function (translated) {
        done += 1;
        if (typeof onProgress === 'function') {
          try { onProgress(done, total); } catch (ignored) { /* noop */ }
        }
        return translated;
      });
    }).then(function (results) {
      var output = [];
      var cursor = 0;
      plan.forEach(function (item) {
        if (item.code || item.chunks.length === 0) { output.push(item.raw); return; }
        for (var k = 0; k < item.chunks.length; k += 1) { output.push(results[cursor]); cursor += 1; }
      });
      var joined = output.join('');
      // Do not cache a pack-missing result; the next attempt should retry once the pack is downloaded.
      Core.translation.cache[cacheKey] = joined;
      return joined;
    });
  };

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 5b. Core: glossary lock, block-level progressive translation, content-addressed cache
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 术语锁定：译前把 GitHub 专有词替换成占位符，译后回填固定译法，保证 Pull requests/Issue/Fork/Star
  // 这类词每次译成同一个中文，不会被直译成“拉请求”“问题”“叉子”。
  function glossaryPattern(phrase) {
    return new RegExp('\\b' + String(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi');
  }
  var GLOSSARY_RULES = GITHUB_GLOSSARY.slice()
    .sort(function (a, b) { return b[0].length - a[0].length; })
    .map(function (pair) { return { re: glossaryPattern(pair[0]), zh: pair[1] }; });

  Core.glossaryLock = function (text) {
    var out = String(text == null ? '' : text);
    var terms = [];
    GLOSSARY_RULES.forEach(function (rule) {
      out = out.replace(rule.re, function () {
        terms.push(rule.zh);
        return '[[T' + (terms.length - 1) + ']]';
      });
    });
    return { text: out, terms: terms };
  };

  Core.glossaryUnlock = function (text, terms) {
    var list = terms || [];
    return String(text == null ? '' : text).replace(/\[\[\s*T\s*(\d+)\s*\]\]/gi, function (match, idx) {
      var zh = list[Number(idx)];
      return typeof zh === 'string' ? zh : match;
    });
  };

  // FNV-1a over the block text: the hash *is* the content, so repo + hash already covers
  // “哪个仓库 + 哪个版本 + 哪一段”，改一个字只失效那一段，其余段落继续命中缓存。
  function contentHash(text) {
    var str = String(text || '');
    var hash = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
    }
    return hash.toString(36);
  }
  Core.contentHash = contentHash;

  Core.readmeBlockCacheKey = function (repoId, block) {
    return 'blk:' + String(repoId || '') + ':' + contentHash(block);
  };

  /** Split markdown into paragraph-level blocks; joining them back reproduces the input exactly. */
  Core.splitReadmeBlocks = function (markdown) {
    var text = String(markdown == null ? '' : markdown);
    if (!text) return [];
    var blocks = [];
    var buffer = '';
    var inFence = false;
    var fenceMark = '';
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fence = /^[ \t]{0,3}(```|~~~)/.exec(line);
      if (fence) {
        if (!inFence) { inFence = true; fenceMark = fence[1]; }
        else if (line.replace(/^[ \t]+/, '').indexOf(fenceMark) === 0) { inFence = false; }
      }
      buffer += line + (i === lines.length - 1 ? '' : '\n');
      if (!inFence && line.trim() === '') { blocks.push(buffer); buffer = ''; }
    }
    if (buffer) blocks.push(buffer);
    return blocks;
  };

  /** True when a block actually carries prose worth translating (code, links, Chinese-only are skipped). */
  function blockNeedsTranslation(block) {
    var text = String(block || '');
    if (!text.trim()) return false;
    var prose = splitMarkdownSegments(text).filter(function (seg) { return !seg.code; })
      .map(function (seg) { return seg.text; }).join('');
    var stripped = prose
      .replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[^\w\u4e00-\u9fa5]+/g, '');
    if (stripped.length < 2) return false;
    // 已经是中文的段落不再送翻译，省额度也省时间。
    var cjk = (stripped.match(/[\u4e00-\u9fa5]/g) || []).length;
    return cjk * 2 < stripped.length;
  }
  Core.blockNeedsTranslation = blockNeedsTranslation;

  /** One block: glossary-locked, translated, unlocked, cached by content. Failure keeps the original. */
  Core.translateBlock = function (repoId, block) {
    var text = String(block == null ? '' : block);
    if (!text.trim()) return Promise.resolve(text);
    var cacheKey = Core.readmeBlockCacheKey(repoId, text);
    if (Core.translation.cache[cacheKey] !== undefined) return Promise.resolve(Core.translation.cache[cacheKey]);
    var locked = Core.glossaryLock(text);
    var pieces = sliceIntoChunks(locked.text, Core.TRANSLATE_CHUNK);
    return runPool(pieces, Core.TRANSLATE_CONCURRENCY, function (piece) {
      return translateWithFallback(piece).then(function (part) {
        return part == null ? piece : String(part);
      });
    }).then(function (parts) {
      var joined = parts.join('');
      if (!joined.trim()) return text;
      var finalText = Core.glossaryUnlock(joined, locked.terms);
      if (!String(finalText).trim()) finalText = text;
      rememberTranslation(cacheKey, finalText);
      return finalText;
    });
  };

  /**
   * Progressive README translation: block by block, first screen first, reporting partial text
   * so the reader can start reading before the whole document is done.
   */
  Core.translateBlocks = function (markdown, options) {
    var opt = options || {};
    var source = String(markdown == null ? '' : markdown);
    var repoId = String(opt.repoId || '');
    var onBlock = typeof opt.onBlock === 'function' ? opt.onBlock : null;
    var blocks = Core.splitReadmeBlocks(source);
    if (!blocks.length) return Promise.resolve(source);
    var pending = [];
    blocks.forEach(function (block, index) { if (blockNeedsTranslation(block)) pending.push(index); });
    var total = pending.length;
    if (!total) return Promise.resolve(source);
    // 首屏优先：前 3 块先翻，其余排队；两条泳道并行，界面每完成一块立刻更新。
    var head = pending.filter(function (index) { return index < 3; });
    var tail = pending.filter(function (index) { return index >= 3; });
    var order = head.concat(tail);
    var parts = blocks.slice();
    var done = 0;
    var cursor = 0;
    // opt.shouldStop：用户关掉详情页就别再翻后面的段落，省时间也省额度。
    var stopped = function () {
      if (typeof opt.shouldStop !== 'function') return false;
      try { return !!opt.shouldStop(); } catch (ignored) { return false; }
    };
    var lane = function () {
      if (cursor >= order.length || stopped()) return Promise.resolve();
      var index = order[cursor];
      cursor += 1;
      // 同上：packMissing 只是「设备端离线包没装」，不该挡住在线翻译。
      return Core.translateBlock(repoId, blocks[index]).then(function (translated) {
        parts[index] = translated;
        done += 1;
        if (onBlock) {
          try { onBlock(index, translated, done, total, parts.join('')); } catch (ignored) { /* noop */ }
        }
        return lane();
      });
    };
    // 6 条泳道并行；order 已把首屏前 3 块排在前面，第一帧该多快还是多快。
    var lanes = [];
    var laneCount = Math.min(Core.TRANSLATE_CONCURRENCY, order.length);
    for (var i = 0; i < laneCount; i++) lanes.push(lane());
    return Promise.all(lanes).then(function () { return parts.join(''); });
  };

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 6. Core: Markdown → safe HTML
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function resolveLinkTarget(rawHref, context) {
    var href = decodeBasicEntities(String(rawHref || '').trim());
    if (!href) return '';
    if (/^(https?:|mailto:)/i.test(href)) return href;
    if (href.charAt(0) === '#') return href;
    if (/^\s*javascript:/i.test(href) || /^\s*data:/i.test(href) || /^\s*vbscript:/i.test(href)) return '';
    var ctx = context || {};
    if (href.slice(0, 2) === '//') return 'https:' + href;
    if (!ctx.base) return '';
    if (href.charAt(0) === '/') return 'https://github.com' + href;
    return ctx.base + href.replace(/^\.\//, '');
  }

  function renderInline(source, context) {
    var text = escapeHtml(source);
    var codes = [];
    text = text.replace(/`([^`\n]+)`/g, function (match, inner) {
      codes.push('<code>' + inner + '</code>');
      return '\u0001K' + (codes.length - 1) + '\u0001';
    });
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (match, alt, href) {
      var resolved = resolveLinkTarget(href, context);
      if (!/^https?:\/\//i.test(resolved)) return alt;
      return '<img src="' + escapeAttr(resolved) + '" alt="' + escapeAttr(decodeBasicEntities(alt)) + '" loading="lazy">';
    });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (match, label, href) {
      var resolved = resolveLinkTarget(href, context);
      if (!resolved) return label;
      return '<a href="' + escapeAttr(resolved) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });
    text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s<)]+)/g, function (match, lead, url) {
      var clean = url.replace(/[.,;:!?]+$/, '');
      var tail = url.slice(clean.length);
      return lead + '<a href="' + escapeAttr(clean) + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + tail;
    });
    text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    text = text.replace(/\u0001K(\d+)\u0001/g, function (match, idx) { return codes[Number(idx)] || ''; });
    return text;
  }

  function isHorizontalRule(line) { return /^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/.test(line); }
  function isFenceStart(line) { return /^\s{0,3}(```|~~~)/.test(line); }
  function headingMatch(line) { return /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line); }
  function listMatch(line) { return /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line); }
  function isQuote(line) { return /^\s{0,3}>\s?/.test(line); }
  function startsBlock(line) { return isFenceStart(line) || headingMatch(line) || isHorizontalRule(line) || listMatch(line) || isQuote(line); }

  function parseTableCells(line) {
    var trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return trimmed.split('|').map(function (cell) { return cell.trim(); });
  }

  /**
   * README files often mix Markdown with small HTML fragments (centering divs, badges, tables).
   * Convert harmless presentation HTML into its text/Markdown equivalent and drop the tags, so the
   * renderer never shows literal markup nor injects raw HTML.
   */
  function softenHtmlFragment(fragment) {
    var text = String(fragment || '');
    text = text.replace(/<img\b[^>]*>/gi, function (tag) {
      var src = /src\s*=\s*["']([^"']+)["']/i.exec(tag);
      var alt = /alt\s*=\s*["']([^"']*)["']/i.exec(tag);
      if (src && /^https?:\/\//i.test(src[1])) return '\n\n![' + (alt ? alt[1] : '') + '](' + src[1] + ')\n\n';
      return alt ? alt[1] : '';
    });
    text = text.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, function (match, href, label) {
      return '[' + label + '](' + href + ')';
    });
    text = text.replace(/<br\s*\/?>/gi, '\n');
    text = text.replace(/<\/(td|th)>/gi, ' ');
    text = text.replace(/<li\b[^>]*>/gi, '\n- ');
    text = text.replace(/<\/(p|div|h[1-6]|li|tr|summary|details|table|blockquote)>/gi, '\n\n');
    text = text.replace(/<[^>]+>/g, '');
    text = text.replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
    return text;
  }

  function softenRawHtml(markdown) {
    return splitMarkdownSegments(String(markdown || '')).map(function (segment) {
      return segment.code ? segment.text : softenHtmlFragment(segment.text);
    }).join('');
  }

  function renderMarkdown(markdown, context) {
    var lines = softenRawHtml(markdown).replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    var index = 0;
    while (index < lines.length) {
      var line = lines[index];
      if (!line.trim()) { index += 1; continue; }

      var fence = /^\s{0,3}(```|~~~)\s*([\w+-]*)/.exec(line);
      if (fence) {
        var marker = fence[1];
        var language = fence[2] || '';
        var codeLines = [];
        index += 1;
        while (index < lines.length && !new RegExp('^\\s{0,3}' + marker).test(lines[index])) {
          codeLines.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) index += 1;
        out.push('<pre class="st-code"><code' + (language ? ' class="lang-' + escapeAttr(language) + '"' : '') + '>' +
          escapeHtml(codeLines.join('\n')) + '</code></pre>');
        continue;
      }

      var heading = headingMatch(line);
      if (heading) {
        var level = heading[1].length;
        out.push('<h' + level + '>' + renderInline(heading[2], context) + '</h' + level + '>');
        index += 1;
        continue;
      }

      if (isHorizontalRule(line)) { out.push('<hr>'); index += 1; continue; }

      if (line.indexOf('|') !== -1 && index + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[index + 1])) {
        var headers = parseTableCells(line);
        index += 2;
        var rows = [];
        while (index < lines.length && lines[index].indexOf('|') !== -1 && lines[index].trim()) {
          rows.push(parseTableCells(lines[index]));
          index += 1;
        }
        var table = '<div class="st-table-scroll"><table><thead><tr>' +
          headers.map(function (cell) { return '<th>' + renderInline(cell, context) + '</th>'; }).join('') +
          '</tr></thead><tbody>' +
          rows.map(function (cells) {
            return '<tr>' + headers.map(function (unused, col) { return '<td>' + renderInline(cells[col] || '', context) + '</td>'; }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>';
        out.push(table);
        continue;
      }

      if (isQuote(line)) {
        var quoteLines = [];
        while (index < lines.length && isQuote(lines[index])) {
          quoteLines.push(lines[index].replace(/^\s{0,3}>\s?/, ''));
          index += 1;
        }
        out.push('<blockquote>' + renderInline(quoteLines.join(' '), context) + '</blockquote>');
        continue;
      }

      var firstList = listMatch(line);
      if (firstList) {
        var ordered = /\d/.test(firstList[2]);
        var items = [];
        while (index < lines.length) {
          var item = listMatch(lines[index]);
          if (!item) break;
          if (/\d/.test(item[2]) !== ordered) break;
          var body = item[3];
          index += 1;
          while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !listMatch(lines[index])) {
            body += ' ' + lines[index].trim();
            index += 1;
          }
          var taskBox = /^\[([ xX])\]\s+(.*)$/.exec(body);
          if (taskBox) body = '<span class="st-task">' + (taskBox[1].trim() ? '☑' : '☐') + '</span> ' + renderInline(taskBox[2], context);
          else body = renderInline(body, context);
          items.push('<li>' + body + '</li>');
        }
        out.push('<' + (ordered ? 'ol' : 'ul') + '>' + items.join('') + '</' + (ordered ? 'ol' : 'ul') + '>');
        continue;
      }

      var paragraph = [line];
      index += 1;
      while (index < lines.length && lines[index].trim() && !startsBlock(lines[index])) {
        if (lines[index].indexOf('|') !== -1 && index + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[index + 1])) break;
        paragraph.push(lines[index]);
        index += 1;
      }
      out.push('<p>' + renderInline(paragraph.join(' '), context) + '</p>');
    }
    return out.join('\n');
  }
  Core.escapeHtml = escapeHtml;
  Core.escapeAttr = escapeAttr;
  Core.renderMarkdown = renderMarkdown;
  Core.renderInline = renderInline;
  Core.formatDateStamp = formatDateStamp;

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 7. Core: install-package detection and release diagnostics
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function hasWord(text, word) {
    return new RegExp('(^|[^a-z0-9])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(text);
  }

  /** Return ios/android/macos/windows/linux or null for an asset filename. */
  // Filtering by platform may only be driven by a real installer file. A name such as
  // "last30days-core-darwin-arm64" is a CLI binary inside a source archive, and
  // "ventoy-linux.tar.gz" is a source bundle — neither is an install package, so neither
  // may ever satisfy the iOS / Android / macOS / Windows / Linux chips.
  function installerPlatformOfAsset(filename) {
    var lower = String(filename || '').trim().toLowerCase();
    if (!lower) return null;
    if (/\.(ipa|tipa)$/.test(lower)) return 'ios';
    if (/\.(apk|apks|aab)$/.test(lower)) return 'android';
    if (/\.(dmg|pkg)$/.test(lower)) return 'macos';
    if (/\.(exe|msi|msix|msixbundle|appx|appxbundle)$/.test(lower)) return 'windows';
    if (/\.(appimage|deb|rpm|flatpak|snap)$/.test(lower)) return 'linux';
    return null;
  }

  function platformOfAsset(filename) {
    var lower = String(filename || '').trim().toLowerCase();
    if (!lower) return null;
    var installer = installerPlatformOfAsset(lower);
    if (installer) return installer;
    if (hasWord(lower, 'android')) return 'android';
    if (hasWord(lower, 'ios') || hasWord(lower, 'iphone') || hasWord(lower, 'ipad')) return 'ios';
    if (hasWord(lower, 'macos') || hasWord(lower, 'osx') || hasWord(lower, 'darwin') || hasWord(lower, 'mac') || hasWord(lower, 'apple')) return 'macos';
    if (hasWord(lower, 'windows') || hasWord(lower, 'win32') || hasWord(lower, 'win64') || hasWord(lower, 'win-x64') || hasWord(lower, 'win-arm64') || hasWord(lower, 'win64') || hasWord(lower, 'win')) return 'windows';
    if (hasWord(lower, 'linux') || hasWord(lower, 'ubuntu') || hasWord(lower, 'debian') || hasWord(lower, 'fedora')) return 'linux';
    return null;
  }

  function looksLikeArchive(filename) {
    return /\.(zip|tgz|tar\.gz|tar\.xz|tar\.bz2|7z|rar)$/i.test(String(filename || '').trim());
  }

  function groupReleaseAssets(assets) {
    var groups = { ios: [], android: [], macos: [], windows: [], linux: [] };
    var archives = [];
    var seen = {};
    (Array.isArray(assets) ? assets : []).forEach(function (asset) {
      if (!asset) return;
      var name = String(asset.name || '');
      if (!name) return;
      var platform = platformOfAsset(name);
      var record = {
        name: name,
        size: Number(asset.size) || 0,
        sizeLabel: Catalog.readableBytes(Number(asset.size) || 0),
        url: String(asset.browser_download_url || asset.url || '')
      };
      if (!record.url) return;
      if (platform === 'ios' && looksLikeArchive(name)) {
        if (!seen['archive:' + name]) { seen['archive:' + name] = true; archives.push(record); }
        return;
      }
      if (platform && groups[platform]) {
        var key = platform + ':' + name;
        if (!seen[key]) { seen[key] = true; groups[platform].push(record); }
      }
    });
    return { groups: groups, archives: archives };
  }

  var INSTALL_SIGNALS = [
    { id: 'testflight', label: 'TestFlight', platform: 'ios', pattern: /testflight/i, domains: ['testflight.apple.com'] },
    { id: 'appstore', label: 'App Store（iOS）', platform: 'ios', pattern: /app\s*store|apps\.apple\.com|itunes\.apple\.com/i, domains: ['apps.apple.com', 'itunes.apple.com'] },
    { id: 'altstore', label: 'AltStore / 侧载 / 自签名', platform: 'ios', pattern: /altstore|sideloadly|侧载|自签名|sideload/i, domains: ['altstore.io', 'faq.altstore.io', 'sideloadly.io'] },
    { id: 'trollstore', label: 'TrollStore', platform: 'ios', pattern: /trollstore/i, domains: [] },
    { id: 'jailbreak', label: '越狱源（Cydia / Sileo）', platform: 'ios', pattern: /越狱源|cydia|sileo|havoc\.app|packix|chariz/i, domains: ['cydia.saurik.com', 'havoc.app', 'repo.chariz.com'] },
    { id: 'googleplay', label: 'Google Play', platform: 'android', pattern: /google\s*play|play\.google\.com/i, domains: ['play.google.com'] },
    { id: 'fdroid', label: 'F-Droid', platform: 'android', pattern: /f-droid|f-droid\.org|fdroid/i, domains: ['f-droid.org', 'f-droid.org'] },
    { id: 'msstore', label: 'Microsoft Store', platform: 'windows', pattern: /microsoft\s*store|apps\.microsoft\.com|ms-windows-store/i, domains: ['apps.microsoft.com', 'www.microsoft.com'] },
    { id: 'homebrew', label: 'Homebrew', platform: 'macos', pattern: /homebrew|brew\s+install|formulae\.brew\.sh/i, domains: ['brew.sh', 'formulae.brew.sh'] },
    { id: 'flathub', label: 'Flathub', platform: 'linux', pattern: /flathub|flathub\.org|flatpak\s+install/i, domains: ['flathub.org'] }
  ];

  function extractUrls(text) {
    var found = [];
    var re = /https?:\/\/[^\s<>"'`)\]]+/g;
    var m;
    while ((m = re.exec(String(text || ''))) !== null) {
      var url = m[0].replace(/[.,;:!?]+$/, '');
      found.push(url);
    }
    return found;
  }

  function collectInstallSignals(text) {
    var source = String(text || '');
    var hits = [];
    INSTALL_SIGNALS.forEach(function (signal) {
      if (signal.pattern.test(source)) hits.push({ id: signal.id, label: signal.label, platform: signal.platform });
    });
    return hits;
  }

  function collectInstallLinks(text, hints) {
    var domains = [];
    hints.forEach(function (hint) {
      var signal = INSTALL_SIGNALS.filter(function (s) { return s.id === hint.id; })[0];
      if (signal) domains = domains.concat(signal.domains || []);
    });
    if (!domains.length) return [];
    var seen = {};
    return extractUrls(text).filter(function (url) {
      var lower = url.toLowerCase();
      if (!domains.some(function (d) { return lower.indexOf('://' + d) !== -1 || lower.indexOf('://www.' + d) !== -1; })) return false;
      if (seen[lower]) return false;
      seen[lower] = true;
      return true;
    }).slice(0, 6).map(function (url) {
      return { url: url, display: url.replace(/^https?:\/\//i, '').replace(/\/$/, '') };
    });
  }

  /**
   * Build the full report shown in #ipaCheck from release assets + free text (README/release notes).
   * releases: newest first; readme: raw Markdown or ''.
   */
  function buildInstallReport(releases, readme, extraText) {
    var list = Array.isArray(releases) ? releases : [];
    var latest = list[0] || null;
    var assets = latest && Array.isArray(latest.assets) ? latest.assets : [];
    var grouped = groupReleaseAssets(assets);
    var prose = [String(readme || ''), String(extraText || ''), latest && latest.body ? String(latest.body) : ''].join('\n');
    var hints = collectInstallSignals(prose);
    var links = collectInstallLinks(prose, hints);
    return {
      latest: latest,
      platforms: grouped.groups,
      archives: grouped.archives,
      hints: hints,
      links: links,
      hasIpa: grouped.groups.ios.length > 0,
      packageCount: PLATFORM_ORDER.reduce(function (sum, key) { return sum + grouped.groups[key].length; }, 0)
    };
  }
  Core.platformOfAsset = platformOfAsset;
  Core.looksLikeArchive = looksLikeArchive;
  Core.groupReleaseAssets = groupReleaseAssets;
  Core.appPlatformSignals = appPlatformSignals;
  Core.collectInstallSignals = collectInstallSignals;
  Core.buildInstallReport = buildInstallReport;

  /** Map transport failure to copy for the releases sheet. */
  function describeReleaseFailure(error) {
    var kind = error && error.kind ? error.kind : (error && error.status === 404 ? 'notfound' : 'network');
    if (kind === 'notfound') {
      return { kind: 'notfound', title: '仓库不存在、已删除或已改名（404）', detail: 'GitHub 没有返回这个仓库的发布信息，无法重试镜像。', retry: false };
    }
    if (kind === 'ratelimit') {
      return { kind: 'ratelimit', title: 'GitHub API 限流（403 / 429）', detail: '匿名接口额度暂时用尽，请稍后重试。', retry: true };
    }
    return { kind: 'network', title: '网络不可用', detail: '直连与加速镜像均未能取得发布信息，请检查网络后重试。', retry: true };
  }
  Core.describeReleaseFailure = describeReleaseFailure;

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 8. Core: favorites import/export + assorted pure helpers
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function serializeFavorites(list) {
    var ids = [];
    var seen = {};
    (Array.isArray(list) ? list : Array.from(list || [])).forEach(function (value) {
      var id = typeof value === 'string' ? value.trim() : (value && typeof value.id === 'string' ? value.id.trim() : '');
      if (id && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id) && !seen[id]) { seen[id] = true; ids.push(id); }
    });
    return JSON.stringify(ids);
  }

  function parseFavorites(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return { ok: false, ids: [], error: '请粘贴收藏 JSON' };
    var parsed;
    try { parsed = JSON.parse(raw); } catch (err) { return { ok: false, ids: [], error: 'JSON 格式无效' }; }
    var source = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.favorites) ? parsed.favorites : null);
    if (!source) return { ok: false, ids: [], error: '需要字符串数组，例如 ["owner/repo"]' };
    var ids = [];
    var seen = {};
    source.forEach(function (entry) {
      var candidate = typeof entry === 'string' ? entry.trim() : (entry && typeof entry.id === 'string' ? entry.id.trim() : '');
      if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(candidate) && !seen[candidate]) { seen[candidate] = true; ids.push(candidate); }
    });
    if (!ids.length) return { ok: false, ids: [], error: '没有找到有效的 owner/repo 条目' };
    return { ok: true, ids: ids, error: '' };
  }
  Core.serializeFavorites = serializeFavorites;
  Core.parseFavorites = parseFavorites;

  /** Move an application to the front of the recent list, removing any older duplicate. */
  function pushRecent(list, app, limit) {
    var max = Number(limit) || 30;
    var rest = (Array.isArray(list) ? list : []).filter(function (item) { return item && item.id && app && item.id !== app.id; });
    return app && app.id ? [app].concat(rest).slice(0, max) : rest.slice(0, max);
  }
  Core.pushRecent = pushRecent;

  /**
   * Restore every persisted preference and cache from a raw localStorage-style key→string map.
   * Used by the browser at boot and by the Node compatibility tests with legacy snapshots.
   */
  function restoreMemory(rawMap) {
    var raw = rawMap || {};
    function maybe(rawValue, fallback) {
      if (rawValue == null || rawValue === '') return fallback;
      try { var parsed = JSON.parse(rawValue); return parsed == null ? fallback : parsed; } catch (err) { return fallback; }
    }
    function plain(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
    var favorites = maybe(raw[STORAGE_KEYS.favorites], []);
    var recent = maybe(raw[STORAGE_KEYS.recent], []);
    var seen = maybe(raw[STORAGE_KEYS.seen], {});
    var tags = maybe(raw[STORAGE_KEYS.tags], {});
    var ipa = maybe(raw[STORAGE_KEYS.ipaResults], {});
    var counts = maybe(raw[STORAGE_KEYS.releaseCounts], {});
    // Older builds accepted "claw-macos-arm64" (a bare binary) as a macOS package. Any cache
    // written under the loose rule is dropped here, so the shipped build starts from installer facts only.
    var rawPlats = maybe(raw[STORAGE_KEYS.platformResults], {});
    var plats = (rawPlats && rawPlats.__rule === 2 && plain(rawPlats.results)) ? rawPlats.results : {};
    var releases = maybe(raw[STORAGE_KEYS.releasesCache], {});
    var readmes = maybe(raw[STORAGE_KEYS.readmeCache], {});
    var stats = maybe(raw[STORAGE_KEYS.searchStats], { total: 0, items: [] });
    var searched = maybe(raw[STORAGE_KEYS.searched], []);
    var mirrorValue = raw[STORAGE_KEYS.mirror];
    if (mirrorValue != null) {
      try { var parsedMirror = JSON.parse(mirrorValue); if (typeof parsedMirror === 'string') mirrorValue = parsedMirror; } catch (ignored) { /* plain prefix */ }
    }
    return {
      theme: raw[STORAGE_KEYS.theme] === 'light' ? 'light' : 'dark',
      accent: ACCENT_ORDER.indexOf(raw[STORAGE_KEYS.accent]) !== -1 ? raw[STORAGE_KEYS.accent] : 'blue',
      font: FONT_ORDER.indexOf(raw[STORAGE_KEYS.font]) !== -1 ? raw[STORAGE_KEYS.font] : 'normal',
      layout: (raw[STORAGE_KEYS.layout] === 'grid' || raw[STORAGE_KEYS.layout] === 'list') ? raw[STORAGE_KEYS.layout] : defaultLayout(),
      autoReadme: raw[STORAGE_KEYS.autoReadme] !== '0',
      autoCheckFavorites: raw[STORAGE_KEYS.autoCheckFavorites] === '1',
      onboarded: raw[STORAGE_KEYS.onboarded] === '1',
      favorites: Array.from(new Set((Array.isArray(favorites) ? favorites : []).filter(function (id) { return typeof id === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id); }))),
      recent: (Array.isArray(recent) ? recent : []).filter(function (app) { return app && typeof app.id === 'string'; }),
      seen: plain(seen) ? seen : {},
      tags: { seen: plain(tags) && plain(tags.seen) ? tags.seen : {}, latest: plain(tags) && plain(tags.latest) ? tags.latest : {} },
      ipaResults: plain(ipa) ? ipa : {},
      releaseCounts: plain(counts) ? counts : {},
      platformResults: plain(plats) ? plats : {},
      releasesCache: plain(releases) ? releases : {},
      readmeCache: plain(readmes) ? readmes : {},
      searchStats: { total: Number(stats && stats.total) || 0, items: stats && Array.isArray(stats.items) ? stats.items.filter(function (item) { return item && typeof item.q === 'string'; }) : [] },
      searched: Array.isArray(searched) ? searched.filter(function (x) { return typeof x === 'string'; }) : [],
      mirror: mirrorValue || ''
    };
  }
  Core.restoreMemory = restoreMemory;

  Core.filterSearchPool = filterSearchPool;
  Core.nextSortKey = nextSortKey;
  Core.searchFiltersAreDefault = searchFiltersAreDefault;
  Core.registerSearchQuery = registerSearchQuery;
  Core.removeSearchQuery = removeSearchQuery;
  Core.SEARCH_HISTORY_LIMIT = SEARCH_HISTORY_LIMIT;
  Core.mergeSearchPools = mergeSearchPools;
  Core.languagesAcross = languagesAcross;
  Core.normaliseCategories = normaliseCategories;
  Core.escapeHtml = escapeHtml;
  Core.normaliseMirrorPrefix = normaliseMirrorPrefix;
  Core.decodeBasicEntities = decodeBasicEntities;

  // 头像双源：直连先上（挂代理时 0.3s 就出图，不会绕路），2.6s 还没到才切图片代理。
  // 不挂代理时直连常 12s 超时，2.6s 后从 wsrv.nl 出图；两条都挂就退回首字母色块。
  Core.avatarChain = function (owner) {
    var enc = encodeURIComponent(String(owner || ''));
    if (!enc) return [];
    var direct = 'https://github.com/' + enc + '.png?size=160';
    var mirror = AVATAR_MIRROR.prefix + 'github.com/' + enc + '.png' + AVATAR_MIRROR.suffix;
    var pref = '';
    try { pref = String((globalScope.localStorage && globalScope.localStorage.getItem(AVATAR_SRC_KEY)) || ''); } catch (e) { pref = ''; }
    return pref === 'mirror' ? [mirror, direct] : [direct, mirror];
  };

  Core.noteAvatarSource = function (which) {
    try {
      if (globalScope.localStorage) globalScope.localStorage.setItem(AVATAR_SRC_KEY, which === 'mirror' ? 'mirror' : 'direct');
    } catch (e) { /* noop */ }
  };

  globalScope.StarScoutCore = Core;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 9. Browser controller: runtime state, persistence and shared view helpers
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  if (typeof document === 'undefined' || !document.addEventListener) return;

  var runtime = {
    view: 'discover', source: 'boot', onboarded: false,
    theme: 'dark', accent: 'blue', font: 'normal', layout: 'list',
    autoReadme: true, autoCheckFavorites: false,
    feedKind: 'hot', discoverCategory: 'all', feedLoading: {}, feedTickets: {}, feedSource: {},
    discovery: { hot: null, fresh: null, updated: null, rising: null, starred: null },
    authForm: false, authBusy: false, starBusy: false,
    discoveryMeta: {}, feedMoreLoading: {}, filterTarget: 'search', feedShown: {},
    feedFilter: { windowDays: 0, starMin: 0 },
    categoryFallback: {},
    known: new Map(),
    search: {
      counts: {}, countsKey: '', countsLoading: false, query: '', categories: new Set(), types: new Set(), platforms: new Set(), platformMode: 'verified', platformChecking: false, verifyLimited: false, sortKey: 'relevance', platform: 'all', requireRelease: false, requireIpa: false, hideSeen: false, pool: null, onlineQuery: '', loading: false, ticket: 0, timeWindowDays: 0, windowMode: 'pushed', starMin: 0, page: 0, total: 0, hasMore: false, moreLoading: false, spell: '', pageQueries: null, searchTerms: null, partial: false },
    favorites: new Set(), favoriteUpdates: new Set(), favChecking: false, hydrated: new Set(),
    recent: [], seen: {}, tags: { seen: {}, latest: {} }, ipaResults: {}, releaseCounts: {}, platformResults: {},
    releasesCache: {}, readmeCache: {}, searchStats: { total: 0, items: [] }, searched: [],
    releasePending: new Map(),
    update: { checking: false, result: null, dismissedDay: '' },
    detail: { token: 0, app: null, starred: {}, releases: null, releasesLoaded: false, releasesError: null, readme: '', readmeState: 'idle', translated: false, translating: false, readmeZh: null, repoZh: null, zhFromRepo: false, repoZhPromise: null, renderTimer: 0, descZh: null, installReport: null, readmeExpanded: false, readmePromise: null, packPrompt: false },
    toastTimer: null,
    welcome: 'pending', welcomeTimer: 0
  };

  var ICONS = {
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 14.6A8.7 8.7 0 0 1 9.4 3.8 8.8 8.8 0 1 0 20.2 14.6Z"/></svg>',
    palette: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2a8.8 8.8 0 1 0 0 17.6h1.3a1.9 1.9 0 0 0 1.2-3.3 1.4 1.4 0 0 1 1-2.4h2.1a3.2 3.2 0 0 0 3.2-3.2c0-4.8-3.9-8.7-8.8-8.7Z"/><circle cx="7.9" cy="11.2" r="1.1"/><circle cx="10.3" cy="7.7" r="1.1"/><circle cx="14.4" cy="7.4" r="1.1"/><circle cx="16.6" cy="10.7" r="1.1"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.6 4.6"/></svg>',
    home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 11.2 12 4l8.5 7.2v8.3a1 1 0 0 1-1 1h-4.4V14H8.9v6.5H4.5a1 1 0 0 1-1-1z"/></svg>',
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.6 5.8a5.1 5.1 0 0 0-7.2 0L12 7.2l-1.4-1.4a5.1 5.1 0 0 0-7.2 7.2L12 21.5l8.6-8.5a5.1 5.1 0 0 0 0-7.2Z"/></svg>',
    history: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.2 12a7.8 7.8 0 1 0 2.3-5.5L4 8.9"/><path d="M4.1 4.5v4.6h4.5"/><path d="M12 8.1v4.3l2.9 1.8"/></svg>',
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.1"/><path d="M12 2.9v2.2M12 18.9v2.2M2.9 12h2.2M18.9 12h2.2M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/></svg>',
    grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.6" height="6.6" rx="1.2"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.2"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.2"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.2"/></svg>',
    list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.2 6.5h11.2M8.2 12h11.2M8.2 17.5h11.2"/><circle cx="4.8" cy="6.5" r=".9"/><circle cx="4.8" cy="12" r=".9"/><circle cx="4.8" cy="17.5" r=".9"/></svg>',
    external: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 4.5h6v6"/><path d="M19.2 4.8 11 13"/><path d="M18 14.2v4.3a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 18.5v-10A1.5 1.5 0 0 1 6.5 7h4.3"/></svg>',
    arrowUp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5.5M5.8 11.8 12 5.5l6.2 6.3"/></svg>',
    fork: '<svg viewBox="0 0 24 24" aria-hidden="true" class="st-fork-svg"><circle cx="6" cy="5" r="2.1"/><circle cx="18" cy="5" r="2.1"/><circle cx="12" cy="19" r="2.1"/><path d="M6 7.1v2.2c0 3.3 6 2.3 6 5.6v2M18 7.1v2.2c0 3.3-6 2.3-6 5.6"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" aria-hidden="true" class="st-chev"><path d="m6 9 6 6 6-6"/></svg>',
    retry: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.4 9.5A8 8 0 1 0 20 14"/><path d="M19.6 4.8v4.9h-4.9"/></svg>'
  };

  function byId(id) { return document.getElementById(id); }
  function readRaw(key) { try { return globalScope.localStorage.getItem(key); } catch (err) { return null; } }
  function writeRaw(key, value) { try { globalScope.localStorage.setItem(key, value); return true; } catch (err) { return false; } }
  function removeRaw(key) { try { globalScope.localStorage.removeItem(key); } catch (err) { /* noop */ } }
  function readJson(key, fallback) {
    var raw = readRaw(key);
    if (raw == null || raw === '') return fallback;
    try { var parsed = JSON.parse(raw); return parsed == null ? fallback : parsed; } catch (err) { return fallback; }
  }
  function writeJson(key, value) { return writeRaw(key, JSON.stringify(value)); }

  function isPlainObject(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

  function loadPersistentState() {
    var rawMap = {};
    Object.keys(STORAGE_KEYS).forEach(function (name) { rawMap[STORAGE_KEYS[name]] = readRaw(STORAGE_KEYS[name]); });
    var memory = restoreMemory(rawMap);
    runtime.theme = memory.theme;
    runtime.accent = memory.accent;
    runtime.font = memory.font;
    runtime.layout = memory.layout;
    runtime.autoReadme = memory.autoReadme;
    runtime.autoCheckFavorites = memory.autoCheckFavorites;
    runtime.onboarded = memory.onboarded;
    runtime.favorites = new Set(memory.favorites);
    runtime.recent = memory.recent;
    runtime.seen = memory.seen;
    runtime.tags = memory.tags;
    runtime.ipaResults = memory.ipaResults;
    runtime.releaseCounts = memory.releaseCounts;
    runtime.platformResults = memory.platformResults;
    runtime.releasesCache = memory.releasesCache;
    runtime.readmeCache = memory.readmeCache;
    runtime.searchStats = memory.searchStats;
    runtime.searched = memory.searched;
    Core.setMirrorOverride(memory.mirror || '');
    runtime.update.dismissedDay = readRaw(STORAGE_KEYS.updateDismissed) || '';

    // Filters are a per-session choice, never a launch default: a window restored from a
    // previous run silently hides results and makes an empty screen look like a broken search.
    try {
      localStorage.removeItem(STORAGE_KEYS.feedFilters);
      localStorage.removeItem(STORAGE_KEYS.searchFilters);
    } catch (err) { /* storage may be unavailable */ }

    (Catalog.SEED_CATALOG || []).forEach(function (app) { runtime.known.set(app.id, app); });
    runtime.recent.forEach(function (app) { runtime.known.set(app.id, app); });
    updateFavoriteBadgesFromTags();
  }

  function persistFilters() {
    // Deliberately nothing is stored. Time windows and star floors stay inside the session so
    // a filter picked yesterday can never come back and hide every result today.
  }

  function updateFavoriteBadgesFromTags() {
    runtime.favoriteUpdates = new Set();
    runtime.favorites.forEach(function (id) {
      var latest = runtime.tags.latest[id];
      var viewed = runtime.tags.seen[id];
      if (latest && viewed && latest !== viewed) runtime.favoriteUpdates.add(id);
    });
  }

  function applyPreferences() {
    var root = document.documentElement;
    root.setAttribute('data-theme', runtime.theme);
    root.setAttribute('data-accent', runtime.accent);
    root.style.setProperty('--font-scale', FONT_SCALE[runtime.font] || '1');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', runtime.theme === 'dark' ? '#0e0f13' : '#eef2f8');
  }

  function showToast(message) {
    var el = byId('toastBar');
    if (!el) return;
    el.textContent = String(message || '');
    el.classList.add('is-visible');
    if (runtime.toastTimer) clearTimeout(runtime.toastTimer);
    runtime.toastTimer = setTimeout(function () { el.classList.remove('is-visible'); }, 2300);
  }

  function paintSourceBadge() {
    var badge = byId('sourceBadge');
    if (!badge) return;
    var live = runtime.source !== 'offline';
    var indexed = IndexStore.ready();
    badge.classList.toggle('is-live', live || indexed);
    badge.classList.toggle('is-offline', !(live || indexed));
    var label = indexed
      ? '已收录 ' + IndexStore.count().toLocaleString() + ' 个可装应用'
      : (live ? 'GitHub 实时' : '内置精选（离线）');
    badge.innerHTML = '<i></i><span>' + label + '</span>';
  }

  function copyText(text) {
    var value = String(text == null ? '' : text);
    if (globalScope.navigator && globalScope.navigator.clipboard && typeof globalScope.navigator.clipboard.writeText === 'function') {
      return globalScope.navigator.clipboard.writeText(value).then(function () { return true; }, function () { return legacyCopy(value); });
    }
    return Promise.resolve(legacyCopy(value));
  }
  function legacyCopy(value) {
    try {
      var area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed'; area.style.opacity = '0'; area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select(); area.setSelectionRange(0, value.length);
      var ok = document.execCommand('copy');
      area.remove();
      return !!ok;
    } catch (err) { return false; }
  }

  function tapAnchor(href, blank) {
    var anchor = document.createElement('a');
    anchor.href = href;
    if (blank) { anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; }
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    try { anchor.click(); } catch (err) { /* noop */ }
    setTimeout(function () { try { anchor.remove(); } catch (err) { /* noop */ } }, 800);
  }

  function launchWithFallback(primary, fallback, delayMs) {
    var left = false;
    function markLeft() { if (document.hidden) left = true; }
    document.addEventListener('visibilitychange', markLeft);
    tapAnchor(primary, true);
    if (fallback) {
      setTimeout(function () {
        document.removeEventListener('visibilitychange', markLeft);
        if (!left && !document.hidden) tapAnchor(fallback, true);
      }, delayMs);
    }
  }

  /** Open an http(s) address outside the app. Native shell gets x-safari-https first, then https. */
  function launchOutsideBrowser(url) {
    var target = String(url || '').trim();
    if (!target) return;
    if (!/^https?:\/\//i.test(target)) { tapAnchor(target, false); return; }
    var native = globalScope.__STAR_NATIVE__ === true;
    if (!native) { tapAnchor(target, true); return; }
    var forced = 'x-safari-https://' + target.replace(/^https?:\/\//i, '');
    launchWithFallback(forced, target, 1200);
  }

  function launchDoubao(promptText) {
    copyText(promptText);
    var web = 'https://www.doubao.com/chat/';
    var native = globalScope.__STAR_NATIVE__ === true;
    if (native) launchWithFallback('doubao://', web, 1300);
    else {
      tapAnchor('doubao://', false);
      setTimeout(function () { if (!document.hidden) tapAnchor(web, true); }, 1300);
    }
  }

  async function fetchViaSelectedMirror(url) {
    if (!url) return;
    if (!Core.mirrorOverride) showToast('正在选择可用镜像…');
    var prefix = await Core.pickMirror();
    launchOutsideBrowser(Core.mirrorLink(prefix, url));
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 10. Shared presentational fragments
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function safeIdAttr(id) { return escapeAttr(id); }
  function githubUrlFor(app) { return 'https://github.com/' + app.id; }

  function initialLetters(app) {
    var raw = String(app.name || app.repo || 'SS').replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '');
    return (raw.slice(0, 2) || 'SS').toUpperCase();
  }

  function avatarTone(app) {
    var palette = ['#5b8def', '#8b6cf6', '#22a8a0', '#e58b4b', '#d9648d', '#4aa3df', '#7a6fd1'];
    var sum = 0;
    String(app.id || '').split('').forEach(function (ch) { sum = (sum * 31 + ch.charCodeAt(0)) >>> 0; });
    return palette[sum % palette.length];
  }

  // <img> 没有超时回调，只能自己盯着：出图就收工，2.6s 还没 complete 就换下一个源。
  var AvatarLoader = (function () {
    var WAIT_MS = 2600;
    var io = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          io.unobserve(entry.target);
          arm(entry.target);
        });
      }, { rootMargin: '240px' });
    }
    function chainOf(img) { return String(img.getAttribute('data-avatar') || '').split('|').filter(Boolean); }
    function clear(img) { if (img.__ssAvatarTimer) { clearTimeout(img.__ssAvatarTimer); img.__ssAvatarTimer = null; } }
    function arm(img) {
      clear(img);
      img.__ssAvatarTimer = setTimeout(function () {
        img.__ssAvatarTimer = null;
        if (img.complete && img.naturalWidth > 0) return;
        next(img);
      }, WAIT_MS);
    }
    function next(img) {
      var list = chainOf(img);
      var i = Number(img.getAttribute('data-avatar-i') || 0) + 1;
      if (i >= list.length) { clear(img); img.style.display = 'none'; return; }
      img.setAttribute('data-avatar-i', String(i));
      img.src = list[i];
      arm(img);
    }
    function scan() {
      var imgs = document.querySelectorAll('img[data-avatar]');
      for (var i = 0; i < imgs.length; i += 1) {
        var img = imgs[i];
        if (img.__ssAvatarSeen) continue;
        img.__ssAvatarSeen = true;
        if (io) io.observe(img); else arm(img);
      }
    }
    function done(img) {
      clear(img);
      var i = Number(img.getAttribute('data-avatar-i') || 0);
      Core.noteAvatarSource(i > 0 ? 'mirror' : 'direct');
      img.removeAttribute('data-avatar');
    }
    function fail(img) { clear(img); next(img); }
    return { scan: scan, done: done, fail: fail };
  })();

  globalScope.SSAvatar = { scan: AvatarLoader.scan, done: AvatarLoader.done, fail: AvatarLoader.fail };

  function scanAvatars() {
    try { AvatarLoader.scan(); } catch (e) { /* 头像只影响观感，绝不连累渲染 */ }
  }

  function avatarHtml(app, size) {
    var px = Number(size) || 54;
    var owner = String(app.owner || String(app.id || '').split('/')[0] || '');
    var chain = Core.avatarChain(owner);
    if (!chain.length) chain = [''];
    return '<span class="st-avatar" style="width:' + px + 'px;height:' + px + 'px;font-size:' + Math.round(px * 0.34) + 'px">' +
      '<span class="st-avatar-initial" style="background:' + avatarTone(app) + '">' + escapeHtml(initialLetters(app)) + '</span>' +
      '<img data-avatar="' + escapeAttr(chain.join('|')) + '" data-avatar-i="0" src="' + escapeAttr(chain[0]) + '"' +
      ' alt="" loading="lazy" onload="SSAvatar.done(this)" onerror="SSAvatar.fail(this)">' +
      '</span>';
  }

  function languageHtml(app) {
    var color = app.langColor || Catalog.swatchFor(app.lang);
    return '<span class="st-stat"><i class="st-lang-dot" style="background:' + escapeAttr(color) + '"></i>' + escapeHtml(app.lang || '—') + '</span>';
  }

  // Platform facts come from the published index, so a card can say "iOS · Android"
  // without spending a request. Unknown repositories simply show no badges.
  function platformBadgesHtml(app) {
    var list = Array.isArray(app.verifiedPlatforms) ? app.verifiedPlatforms : null;
    if (!list || !list.length) return '';
    var seen = {};
    var chips = [];
    list.forEach(function (platform) {
      var label = PLATFORM_LABELS[platform];
      if (!label || seen[platform]) return;
      seen[platform] = true;
      chips.push('<span class="st-plat">' + escapeHtml(label) + '</span>');
    });
    return chips.length ? '<div class="st-app-plats">' + chips.join('') + '</div>' : '';
  }

  function appCardHtml(app, options) {
    var opt = options || {};
    var fav = runtime.favorites.has(app.id);
    var fresh = runtime.favoriteUpdates.has(app.id) && runtime.favorites.has(app.id);
    var updateBadge = fresh ? '<span class="st-new-tag">有新版本</span>' : '';
    var installedBadge = shellNative() && shellNative().canInstall() ? shellNative().badgeHtml(app.id) : '';
    var externalLabel = '在 GitHub 打开';
    return '<article class="st-app" data-card-id="' + safeIdAttr(app.id) + '">' +
      '<div class="st-app-head">' + avatarHtml(app, 54) +
        '<div class="st-app-ident"><div class="st-app-slug">' + escapeHtml(app.owner) + ' / ' + escapeHtml(app.repo) + '</div>' +
        '<h3 class="st-app-title">' + escapeHtml(app.name) + '</h3></div>' +
        '<button type="button" class="st-heart' + (fav ? ' is-loved' : '') + '" data-act="toggle-fav" data-id="' + safeIdAttr(app.id) + '" aria-label="' + (fav ? '取消收藏' : '收藏') + '" aria-pressed="' + fav + '">' + ICONS.heart + '</button>' +
      '</div>' +
      '<p class="st-app-desc">' + escapeHtml(app.desc || '暂无简介') + '</p>' +
      '<div class="st-app-metrics">' +
        '<span class="st-stat st-stat-stars"><span class="st-star-glyph">★</span>' + escapeHtml(Catalog.compactNumber(app.stars)) + '</span>' +
        '<span class="st-stat"><span class="st-fork-glyph">' + ICONS.fork + '</span>' + escapeHtml(Catalog.compactNumber(app.forks)) + '</span>' +
        languageHtml(app) +
      '</div>' +
      platformBadgesHtml(app) +
      '<div class="st-app-time"><span>' + escapeHtml(Catalog.relativeUpdate(app.updatedHours)) + '</span>' + updateBadge + installedBadge + '</div>' +
      '<div class="st-app-actions">' +
        '<button type="button" class="st-btn st-btn-tint st-btn-grow" data-act="open-detail" data-id="' + safeIdAttr(app.id) + '">查看详情</button>' +
        '<button type="button" class="st-btn st-btn-square" data-act="open-url" data-url="' + escapeAttr(githubUrlFor(app)) + '" aria-label="' + externalLabel + '">' + ICONS.external + '</button>' +
      '</div>' +
    '</article>';
  }

  function skeletonCardsHtml(count) {
    var html = '';
    for (var i = 0; i < count; i += 1) {
      html += '<div class="st-skeleton" aria-hidden="true"><div class="st-skel-top"><span class="st-skel-dot"></span><span class="st-skel-lines"><i></i><i></i></span></div><i class="st-skel-line"></i><i class="st-skel-line short"></i><div class="st-skel-actions"><i></i><i class="st-skel-square"></i></div></div>';
    }
    return html;
  }

  function emptyStateHtml(glyph, title, hint) {
    return '<div class="st-empty"><div class="st-empty-glyph">' + glyph + '</div><h4>' + escapeHtml(title) + '</h4><p>' + escapeHtml(hint || '') + '</p></div>';
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // ── Platform index ───────────────────────────────────────────────────────────────────────────
  // Platform facts are precomputed every night and published as one JSON file. Reading that file
  // turns "does this repository ship an iOS build?" into a dictionary lookup, so a platform
  // filter costs no GitHub request and can never end in "API quota exhausted".
  var INDEX_URL = 'https://raw.githubusercontent.com/sudq666/starscout-index/main/data/index.json';
  var INDEX_STORAGE = 'ss-index-v2';

  var IndexStore = (function () {
    var state = { at: '', repos: {}, ready: false, loading: null, cache: null };

    function platformsOfEntry(entry) {
      var list = entry && entry.p;
      return Array.isArray(list) ? list.filter(Boolean) : [];
    }

    function restore() {
      var saved = null;
      try { saved = readJson(INDEX_STORAGE, null); } catch (err) { saved = null; }
      if (!saved || !saved.repos || typeof saved.repos !== 'object') return;
      var count = 0;
      for (var key in saved.repos) { if (Object.prototype.hasOwnProperty.call(saved.repos, key)) count += 1; }
      if (!count) return;
      state.repos = saved.repos;
      state.at = String(saved.at || '');
      state.ready = true;
    }

    function apply(payload) {
      var repos = payload && payload.r;
      if (!repos || typeof repos !== 'object') return false;
      var count = 0;
      for (var key in repos) { if (Object.prototype.hasOwnProperty.call(repos, key)) count += 1; }
      if (!count) return false;
      state.repos = repos;
      state.at = String(payload.v || '');
      state.ready = true;
      state.cache = null;
      try { writeJson(INDEX_STORAGE, { at: state.at, repos: repos }); } catch (err) { /* storage is full: memory only */ }
      return true;
    }

    // One request per launch at most, and a failed refresh keeps the copy already on disk.
    function load() {
      if (state.loading) return state.loading;
      var urls = [INDEX_URL].concat(Core.healthyMirrors().map(function (p) { return Core.mirrorLink(p, INDEX_URL); }));
      state.loading = new Promise(function (resolve) {
        var settled = false;
        var finish = function (ok) { if (settled) return; settled = true; state.loading = null; resolve(!!ok); };
        var started = {};
        var tryOne = function (i) {
          if (settled || started[i] || i >= urls.length) { if (i >= urls.length) finish(false); return; }
          started[i] = true;
          fetchWithTimeout(urls[i], { method: 'GET', cache: 'no-cache' }, i === 0 ? Core.directTimeout() + 600 : 5000)
            .then(function (res) { return responseIsOk(res) ? readJsonResponse(res) : null; })
            .then(function (payload) {
              if (settled) return;
              if (payload && apply(payload)) { finish(true); return; }
              tryOne(i + 1);
            }, function () { if (!settled) tryOne(i + 1); });
          if (i === 0 && urls.length > 1) setTimeout(function () { if (!settled) tryOne(1); }, 700);
        };
        tryOne(0);
      });
      return state.loading;
    }

    function platformsOf(id) {
      var entry = state.repos[String(id || '')];
      var list = platformsOfEntry(entry);
      return list.length ? list : null;
    }

    function toApp(full, entry) {
      var parts = String(full).split('/');
      if (parts.length !== 2) return null;
      var platforms = platformsOfEntry(entry);
      if (!platforms.length) return null;
      var app = Catalog.toApplicationRecord({
        full_name: full,
        name: parts[1],
        owner: { login: parts[0] },
        description: entry.d || '',
        stargazers_count: Number(entry.s) || 0,
        forks_count: Number(entry.f) || 0,
        language: entry.l || '',
        pushed_at: entry.u ? entry.u + 'T00:00:00Z' : '',
        created_at: entry.c ? entry.c + 'T00:00:00Z' : '',
        topics: Array.isArray(entry.k) ? entry.k : [],
        license: null
      }, Date.now());
      app.verifiedPlatforms = platforms.slice();
      app.indexed = true;
      if (entry.t) app.version = entry.t;
      if (entry.a) app.releasedAt = entry.a;
      var createdMs = entry.c ? Date.parse(entry.c + 'T00:00:00Z') : NaN;
      app.createdHours = isFinite(createdMs) ? Math.max(0, (Date.now() - createdMs) / 36e5) : 1e9;
      return app;
    }

    function apps() {
      if (state.cache) return state.cache;
      var out = [];
      for (var full in state.repos) {
        if (!Object.prototype.hasOwnProperty.call(state.repos, full)) continue;
        var app = toApp(full, state.repos[full]);
        if (app) out.push(app);
      }
      state.cache = out;
      return out;
    }

    function feed(kind, options) {
      if (!state.ready) return null;
      var opt = options || {};
      // Catalog-only entries carry platform facts but no popularity data; the discover feed
      // only wants projects people actually star. Same selector the counter uses.
      var list = Core.feedSelect(apps(), kind, {
        starFloor: 50,
        starMin: opt.starMin,
        windowDays: opt.windowDays,
        category: opt.category
      });
      var page = Math.max(1, Number(opt.page) || 1);
      var perPage = Math.max(1, Number(opt.perPage) || FEED_PAGE_SIZE);
      var start = (page - 1) * perPage;
      return {
        items: list.slice(start, start + perPage),
        total: list.length,
        page: page,
        hasMore: start + perPage < list.length
      };
    }

    // 首装没有本地副本时先读包里那份 index.json：同目录、零网络，首屏不必等 raw.githubusercontent。
    function bootstrap() {
      if (state.ready) return Promise.resolve(true);
      return fetchWithTimeout('index.json', { method: 'GET', cache: 'force-cache' }, 2500)
        .then(function (res) { return responseIsOk(res) ? readJsonResponse(res) : null; })
        .then(function (payload) { return !!(payload && apply(payload)); },
          function () { return false; });
    }

    return {
      restore: restore,
      bootstrap: bootstrap,
      load: load,
      ready: function () { return state.ready; },
      count: function () {
        if (state.cache) return state.cache.length;
        return Object.keys(state.repos || {}).length;
      },
      builtAt: function () { return state.at; },
      platformsOf: platformsOf,
      apps: apps,
      feed: feed,
      // Test/integration hook: install a fetched payload without a network round-trip.
      apply: apply
    };
  })();

  Core.IndexStore = IndexStore;

  // 11. Discover view
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function offlineFallback(kind) {
    var list = (Catalog.SEED_CATALOG || []).map(function (app) { return Object.assign({}, app, { topics: (app.topics || []).slice() }); });
    if (kind === 'fresh') list.sort(function (a, b) { return (a.updatedHours - b.updatedHours) || (b.stars - a.stars); });
    else if (kind === 'updated') list.sort(function (a, b) { return (a.updatedHours + (a.category === 'tools' ? 12 : 0)) - (b.updatedHours + (b.category === 'tools' ? 12 : 0)); });
    else list.sort(function (a, b) { return b.stars - a.stars; });
    return list;
  }

  function resetStarredFeed() {
    runtime.discovery.starred = null;
    runtime.discoveryMeta.starred = null;
    runtime.feedShown.starred = FEED_PAGE_SIZE;
  }

  // 「我的 Star」：登录后才有。直接读用户的 starred 列表，按仓库更新时间倒序，和 GitHub 页面一致。
  function loadStarredDiscovery(force) {
    var kind = 'starred';
    if (runtime.discovery[kind] && !force) return Promise.resolve(runtime.discovery[kind]);
    if (!Core.ghAuth.token()) {
      runtime.discovery[kind] = [];
      runtime.discoveryMeta[kind] = { total: 0, page: 1, hasMore: false };
      runtime.feedLoading[kind] = false;
      return Promise.resolve([]);
    }
    runtime.feedLoading[kind] = true;
    var ticket = (runtime.feedTickets[kind] || 0) + 1;
    runtime.feedTickets[kind] = ticket;
    if (runtime.view === 'discover' && runtime.feedKind === kind) paintDiscover();
    return Core.ghAuth.myStarred(100).then(function (rows) {
      if (runtime.feedTickets[kind] !== ticket) return runtime.discovery[kind] || [];
      var now = Core.net.now();
      var apps = (rows || []).map(function (raw) { return Catalog.toApplicationRecord(raw, now); })
        .filter(function (app) { return !!(app && app.id); });
      apps = dedupeRecords(apps);
      runtime.discovery[kind] = apps;
      runtime.discoveryMeta[kind] = { total: apps.length, page: 1, hasMore: false };
      runtime.feedSource[kind] = 'live';
      apps.forEach(function (app) { runtime.known.set(app.id, app); });
      runtime.feedLoading[kind] = false;
      if (runtime.view === 'discover') { paintSourceBadge(); paintDiscover(); }
      return apps;
    }, function (err) {
      if (runtime.feedTickets[kind] !== ticket) return runtime.discovery[kind] || [];
      runtime.discovery[kind] = [];
      runtime.discoveryMeta[kind] = { total: 0, page: 1, hasMore: false };
      runtime.feedSource[kind] = 'live';
      runtime.feedLoading[kind] = false;
      if (runtime.view === 'discover') paintDiscover();
      showToast(String((err && err.message) || '读取「我的 Star」失败，稍后再试'));
      return [];
    });
  }

  function discoveryFilterOptions() {    return {
      starMin: Number(runtime.feedFilter.starMin) > 0 ? Number(runtime.feedFilter.starMin) : 0,
      windowDays: Number(runtime.feedFilter.windowDays) || 0
    };
  }

  function loadDiscovery(kind, force) {
    if (kind === 'starred') return loadStarredDiscovery(force);
    if (runtime.discovery[kind] && !force) return Promise.resolve(runtime.discovery[kind]);
    // The published index is the preferred source: every row in it already ships a real
    // installer, so the default feed costs no request and cannot show uninstallable repos.
    if (IndexStore.ready()) {
      var local = IndexStore.feed(kind, Object.assign({ perPage: 30, page: 1 }, discoveryFilterOptions()));
      if (local && local.items.length) {
        runtime.discovery[kind] = local.items;
        runtime.discoveryMeta[kind] = { total: local.total, page: 1, hasMore: local.hasMore };
        runtime.feedSource[kind] = 'index';
        runtime.source = 'index';
        local.items.forEach(function (app) { runtime.known.set(app.id, app); });
        runtime.feedLoading[kind] = false;
        return Promise.resolve(local.items);
      }
    }
    {
      runtime.feedLoading[kind] = true;
      var ticket = (runtime.feedTickets[kind] || 0) + 1;
      runtime.feedTickets[kind] = ticket;
      if (runtime.view === 'discover' && runtime.feedKind === kind) paintDiscover();
      return Core.discoverPage(kind, Date.now(), {
        starMin: Number(runtime.feedFilter.starMin) > 0 ? Number(runtime.feedFilter.starMin) : null, windowDays: runtime.feedFilter.windowDays, perPage: 30, page: 1
      }).then(function (payload) {
        if (runtime.feedTickets[kind] !== ticket) return runtime.discovery[kind] || [];
        var apps = payload.items || [];
        runtime.discovery[kind] = apps.length ? apps : offlineFallback(kind);
        runtime.discoveryMeta[kind] = { total: apps.length ? payload.total : apps.length, page: 1, hasMore: !!payload.hasMore };
        runtime.feedSource[kind] = apps.length ? 'live' : 'offline';
        runtime.source = runtime.feedSource[kind];
        apps.forEach(function (app) { runtime.known.set(app.id, app); });
        runtime.feedLoading[kind] = false;
        if (runtime.view === 'discover') { paintSourceBadge(); paintDiscover(); }
        return runtime.discovery[kind];
      }, function () {
        if (runtime.feedTickets[kind] !== ticket) return offlineFallback(kind);
        runtime.discovery[kind] = offlineFallback(kind);
        runtime.discoveryMeta[kind] = { total: runtime.discovery[kind].length, page: 1, hasMore: false };
        runtime.feedSource[kind] = 'offline';
        runtime.source = 'offline';
        runtime.feedLoading[kind] = false;
        if (runtime.view === 'discover') { paintSourceBadge(); paintDiscover(); }
        return runtime.discovery[kind];
      });
    }
    return Promise.resolve(runtime.discovery[kind]);
  }

  function loadMoreFeed() {
    var kind = runtime.feedKind;
    if (runtime.feedMoreLoading[kind]) return;
    if (discoverIndexBacked()) {
      // The whole filtered feed is already in memory, so paging is just a bigger window.
      // Guard on the same hasMore the button was painted from: never a click that does nothing.
      var view = discoverListForDisplay();
      if (!view.hasMore) return;
      runtime.feedShown[kind] = Math.min(view.total, view.shown + FEED_PAGE_SIZE);
      if (runtime.view === 'discover') paintDiscover();
      return;
    }
    var meta = runtime.discoveryMeta[kind];
    if (!meta || !meta.hasMore) return;
    runtime.feedMoreLoading[kind] = true;
    paintDiscover();
    Core.discoverPage(kind, Date.now(), {
      starMin: Number(runtime.feedFilter.starMin) > 0 ? Number(runtime.feedFilter.starMin) : null, windowDays: runtime.feedFilter.windowDays, perPage: 30, page: (Number(meta.page) || 1) + 1
    }).then(function (payload) {
      var existing = runtime.discovery[kind] || [];
      var seen = {};
      existing.forEach(function (app) { seen[app.id] = true; });
      var merged = existing.slice();
      (payload.items || []).forEach(function (app) {
        if (seen[app.id]) return;
        seen[app.id] = true;
        merged.push(app);
        runtime.known.set(app.id, app);
      });
      runtime.discovery[kind] = merged;
      runtime.discoveryMeta[kind] = { total: payload.total, page: (Number(meta.page) || 1) + 1, hasMore: !!payload.hasMore };
      runtime.feedMoreLoading[kind] = false;
      if (runtime.view === 'discover') paintDiscover();
    }, function () {
      runtime.feedMoreLoading[kind] = false;
      showToast('加载更多失败，稍后再试');
      if (runtime.view === 'discover') paintDiscover();
    });
  }

  // Re-query the active feed after a time / star filter change.
  function refreshFeed() {
    runtime.discovery[runtime.feedKind] = null;
    runtime.discoveryMeta[runtime.feedKind] = null;
    runtime.feedShown[runtime.feedKind] = FEED_PAGE_SIZE;
    loadDiscovery(runtime.feedKind, true);
    paintDiscover();
  }

  function discoverPoolFor(kind) {
    // 「我的 Star」是用户自己的清单，不能拿热门榜单顶上，否则等于谎报。
    if (kind === 'starred') return (runtime.discovery.starred || []).slice();
    var ordered = kind === 'fresh' ? ['fresh', 'hot'] : (kind === 'updated' ? ['updated', 'hot'] : [kind, 'hot']);
    for (var i = 0; i < ordered.length; i += 1) {
      var pool = runtime.discovery[ordered[i]];
      if (pool && pool.length) return pool.slice();
    }
    return offlineFallback(kind);
  }

  // The full catalogue when the index is loaded; otherwise only the pools already fetched.
  function discoverIndexBacked() {
    // 「我的 Star」不在索引里，永远走在线那一支。
    if (runtime.feedKind === 'starred') return false;
    return (typeof IndexStore !== 'undefined' && IndexStore && IndexStore.ready && IndexStore.ready());
  }

  function discoverListForDisplay() {
    var kind = runtime.feedKind;
    var category = runtime.discoverCategory;
    var windowDays = Number(runtime.feedFilter.windowDays) || 0;
    var starMin = Number(runtime.feedFilter.starMin) || 0;
    function passes(app) {
      if (!app || !app.id) return false;
      if (category !== 'all' && app.category !== category) return false;
      if (windowDays > 0 && Number(app.updatedHours || 0) > windowDays * 24) return false;
      if (starMin > 0 && Number(app.stars || 0) < starMin) return false;
      return true;
    }
    var indexBacked = discoverIndexBacked();

    if (!indexBacked) {
      // Online / offline sources only know the pages they already fetched, so the total is
      // whatever came back and "load more" keeps asking the network.
      var pool = discoverPoolFor(kind).filter(passes);
      if (category !== 'all') {
        (runtime.categoryFallback[category] || []).forEach(function (app) {
          if (passes(app)) pool.push(app);
        });
      }
      // 「我的 Star」沿用仓库更新时间排序（与 GitHub 的 sort=updated 一致），其余榜单照旧。
      pool = Core.feedSelect(dedupeRecords(pool), kind === 'starred' ? 'updated' : kind);
      var more = !!(runtime.discoveryMeta[kind] && runtime.discoveryMeta[kind].hasMore);
      return { apps: pool, total: pool.length, shown: pool.length, hasMore: more, perPage: FEED_PAGE_SIZE };
    }

    // Index mode: one call returns the whole filtered, already ordered feed, so the counter and
    // the cards come from the same universe and paging stays local (no dead "load more").
    var whole = IndexStore.feed(kind, {
      perPage: FEED_PAGE_SIZE * 200,
      page: 1,
      starMin: starMin,
      windowDays: windowDays,
      category: category
    });
    var all = dedupeRecords((whole && whole.items) ? whole.items.slice() : []);
    return Core.feedWindow(all, runtime.feedShown[kind]);
  }


  // When the local pool has no item for a chosen category, relax to an online query
  // built from the category keywords instead of showing an empty screen.
  function ensureCategoryFallback() {
    var key = runtime.discoverCategory;
    if (key === 'all') return;
    if (runtime.categoryFallback[key]) return;
    var query = Catalog.CATEGORY_QUERIES[key];
    if (!query) return;
    runtime.categoryFallback[key] = [];
    Core.apiSearch(query, { sort: 'stars', order: 'desc', perPage: 30 }).then(function (payload) {
      var items = payload && Array.isArray(payload.items) ? payload.items : [];
      var recs = items.map(function (raw) { return Catalog.toApplicationRecord(raw, Core.net.now()); });
      // Keep the record's own classification: the online query is broad, so a generic
      // emulator / tool must not be force-labelled as the browsed category.
      recs.forEach(function (app) { runtime.known.set(app.id, app); });
      runtime.categoryFallback[key] = recs.filter(function (app) { return app.category === key; });
      if (runtime.view === 'discover') paintDiscover();
    }, function () {
      runtime.categoryFallback[key] = [];
    });
  }

  // The launch greeting carries the tagline that used to sit under a big "发现" heading. It is
  // shown once per cold start, then collapses by itself so the feed starts at the top of the screen.
  function welcomeHtml() {
    // First launch after install keeps the old "what is this" hint; later launches only greet.
    var tip = runtime.onboarded ? '' : '<p class="st-lw-tip">点开卡片可看详情、版本与项目介绍；收藏支持导出备份。</p>';
    return '<div class="st-launch-welcome" id="launchWelcome" role="note">' +
      '<button type="button" class="st-welcome-x" data-act="dismiss-welcome" aria-label="关闭">✕</button>' +
      '<h3>欢迎来到 StarScout</h3>' +
      '<p>发现 <em>GitHub</em> 上的优质开源应用</p>' + tip + '</div>';
  }

  function mountWelcome() {
    var slot = byId('onboardSlot');
    if (!slot) return;
    if (runtime.welcome === 'pending') {
      runtime.welcome = 'shown';
      slot.innerHTML = welcomeHtml();
      var box = byId('launchWelcome');
      if (box) {
        // Force a frame so the height transition starts from the collapsed state.
        void box.offsetHeight;
      }
      slot.classList.add('is-in');
      if (runtime.welcomeTimer) window.clearTimeout(runtime.welcomeTimer);
      runtime.welcomeTimer = window.setTimeout(dismissWelcome, WELCOME_HOLD_MS);
      return;
    }
    if (runtime.welcome === 'shown' && !byId('launchWelcome') && slot.innerHTML === '') {
      // Repainting must not drop a greeting that is still counting down.
      slot.innerHTML = welcomeHtml();
      slot.classList.add('is-in');
    }
  }

  function dismissWelcome() {
    if (runtime.welcomeTimer) { window.clearTimeout(runtime.welcomeTimer); runtime.welcomeTimer = 0; }
    if (runtime.welcome === 'done') return;
    runtime.welcome = 'done';
    runtime.onboarded = true;
    writeRaw(STORAGE_KEYS.onboarded, '1');
    var slot = byId('onboardSlot');
    var box = byId('launchWelcome');
    if (slot) slot.classList.remove('is-in');
    if (box) box.classList.add('is-out');
    window.setTimeout(function () {
      if (slot) {
        slot.innerHTML = '';
        slot.classList.remove('is-in');
      }
    }, 380);
  }

  // GitHub 命中数：只问 total_count，不占列表预算；10 分钟内同条件复用。
  var COUNT_TTL_MS = 10 * 60 * 1000;
  var COUNT_WINDOWS = [1, 7, 30];
  var countCache = Object.create(null);
  function countKeyFor(base) {
    var s = runtime.search;
    return [base, Number(s.starMin) || 0].join('|');
  }
  function searchCountBase(text) {
    var s = runtime.search;
    var built = Core.buildSearchRequests(String(text || '').trim(), {
      windowDays: 0, windowMode: 'pushed', starMin: s.starMin, typeWords: searchTypeWords()
    });
    return built.requests[0] || '';
  }

  function loadSearchCounts(base) {
    var s = runtime.search;
    var key = countKeyFor(base);
    s.countsKey = key;
    var hit = countCache[key];
    if (hit && Core.net.now() - hit.at < COUNT_TTL_MS) { s.counts = hit.counts; s.countsLoading = false; refreshSearch(); return; }
    s.countsLoading = true;
    refreshSearch();
    Promise.all(COUNT_WINDOWS.map(function (days) {
      var expr = String(base || '').trim() + Core.searchQualifiers({ windowDays: days, windowMode: 'pushed', starMin: s.starMin });
      return Core.searchCount(expr.trim());
    })).then(function (list) {
      if (s.countsKey !== key) return;
      var counts = {};
      COUNT_WINDOWS.forEach(function (days, i) { if (list[i] != null) counts[days] = list[i]; });
      countCache[key] = { at: Core.net.now(), counts: counts };
      s.counts = counts;
      s.countsLoading = false;
      refreshSearch();
    }, function () {
      if (s.countsKey !== key) return;
      s.countsLoading = false;
      refreshSearch();
    });
  }

  function timeChipsHtml(activeDays, act, counts) {
    return Catalog.TIME_WINDOWS.map(function (win) {
      var on = Number(activeDays) === Number(win.days);
      var n = counts && counts[win.days];
      var suffix = (n == null) ? '' : '<em class="st-chip-count">' + escapeHtml(Catalog.compactNumber(n)) + '</em>';
      return '<button type="button" class="st-chip' + (on ? ' is-on' : '') + '" data-act="' + act + '" data-days="' + win.days + '" aria-pressed="' + on + '">' + escapeHtml(win.label) + suffix + '</button>';
    }).join('');
  }

  // A horizontally scrolling rail only fades its edge while there is more content hidden,
  // so chips never look like they are sliced by the 筛选 button sitting next to them.
  function syncRailFade(el) {
    if (!el) return;
    var left = Math.round(el.scrollLeft || 0);
    var hidden = el.scrollWidth - el.clientWidth - left;
    el.classList.toggle('is-fade-right', hidden > 4);
    el.classList.toggle('is-fade-left', left > 4);
  }
  function bindRailFade(el) {
    if (!el) return;
    if (el.getAttribute('data-fade-bound') !== '1') {
      el.setAttribute('data-fade-bound', '1');
      el.addEventListener('scroll', function () { syncRailFade(el); }, { passive: true });
    }
    syncRailFade(el);
    window.setTimeout(function () { syncRailFade(el); }, 80);
  }

  function paintDiscover() {
    var section = byId('viewDiscover');
    if (!section) return;
    mountWelcome();

    var segment = byId('feedSegment');
    if (segment) {
      var signedIn = !!Core.ghAuth.token();
      Array.prototype.forEach.call(segment.querySelectorAll('[data-kind]'), function (btn) {
        var isStarredTab = btn.getAttribute('data-kind') === 'starred';
        if (isStarredTab) {
          // 「我的 Star」是登录后的附加榜单：未登录时整格收起，别让主榜单挤成五格。
          btn.hidden = !signedIn;
          if (!signedIn) { btn.classList.remove('is-on'); return; }
        }
        var on = btn.getAttribute('data-kind') === runtime.feedKind;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    }
    var layoutBtn = byId('layoutToggle');
    if (layoutBtn) {
      layoutBtn.innerHTML = runtime.layout === 'grid' ? ICONS.list : ICONS.grid;
      layoutBtn.setAttribute('aria-label', runtime.layout === 'grid' ? '切换到列表视图' : '切换到网格视图');
      layoutBtn.setAttribute('title', runtime.layout === 'grid' ? '列表视图' : '网格视图');
    }
    var rail = byId('discoverCategories');
    if (rail) {
      rail.innerHTML = Catalog.TAXONOMY.map(function (cat) {
        var on = cat.key === runtime.discoverCategory;
        return '<button type="button" class="st-chip' + (on ? ' is-on' : '') + '" data-act="discover-category" data-key="' + cat.key + '" aria-pressed="' + on + '">' + escapeHtml(cat.label) + '</button>';
      }).join('');
      bindRailFade(rail);
    }
    var feedBtn = byId('feedFilterBtn');
    if (feedBtn) {
      feedBtn.textContent = '筛选';
      feedBtn.classList.remove('is-on');
    }
    var feed = byId('feedSlot');
    if (!feed) return;
    feed.classList.toggle('is-grid', runtime.layout === 'grid');
    if (runtime.feedLoading[runtime.feedKind]) { feed.innerHTML = skeletonCardsHtml(3); return; }
    var list = discoverListForDisplay();
    var apps = list.apps;
    var moreHost = byId('feedMore');
    if (!apps.length) {
      if (runtime.feedKind === 'starred') {
        // 未登录时这一格本来就是收起的；真出现空列表只可能是登录了但没 Star 过。
        feed.innerHTML = Core.ghAuth.token()
          ? emptyStateHtml('⭐', '你还没 Star 过仓库', '在 GitHub 上点过 Star 的项目会按更新时间出现在这里。')
          : emptyStateHtml('⭐', '登录后可查看「我的 Star」', '到设置里登录 GitHub，就能在这里看到自己 Star 过的项目。');
        if (moreHost) moreHost.innerHTML = '';
        return;
      }
      ensureCategoryFallback();
      feed.innerHTML = emptyStateHtml('🛰️', '这个筛选下暂时没有内容', '换一个时间档或分类试试。');
      if (moreHost) moreHost.innerHTML = '';
      return;
    }
    // Index rows arrive fully formed, so a card painted from the index can open straight into
    // a complete detail view without a placeholder round-trip.
    apps.forEach(function (app) { if (app && app.id) runtime.known.set(app.id, app); });
    feed.innerHTML = apps.map(function (app) { return appCardHtml(app); }).join('');
    if (moreHost) {
      // Read straight off the list that produced the cards: the button can only appear when
      // paging really has more to give, so a tap is never a no-op.
      var shown = list.shown;
      var filteredTotal = list.total;
      var hasMore = !!list.hasMore;
      if (runtime.feedMoreLoading[runtime.feedKind]) {
        moreHost.innerHTML = '<button type="button" class="st-more-btn" disabled>正在加载…</button>';
      } else if (hasMore) {
        moreHost.innerHTML = '<button type="button" class="st-more-btn" data-act="feed-more">加载更多 · 已显示 ' + shown + ' / 共 ' + escapeHtml(Catalog.compactNumber(filteredTotal)) + '</button>';
      } else if (shown > 0) {
        moreHost.innerHTML = '<p class="st-more-done">已显示 ' + shown + ' 个 · 这就是全部了</p>';
      } else {
        moreHost.innerHTML = '';
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 12. Search view
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function localSearchUniverse() {
    var live = []
      .concat(runtime.discovery.hot || [], runtime.discovery.fresh || [], runtime.discovery.updated || [], runtime.recent || []);
    return mergeSearchPools(live, Catalog.SEED_CATALOG);
  }

  function searchTypeWords() {
    var s = runtime.search;
    var groups = [];
    s.types.forEach(function (key) {
      var list = Catalog.categoryTerms(key).filter(function (word) { return word && word.trim(); });
      if (list.length) groups.push(list);
    });
    // Interleave the groups so a limited request budget still touches every selected type
    // instead of spending all of it on the first one.
    var words = [];
    var seen = {};
    var depth = 0;
    var maxDepth = groups.reduce(function (n, list) { return Math.max(n, list.length); }, 0);
    for (depth = 0; depth < maxDepth; depth += 1) {
      groups.forEach(function (list) {
        var word = list[depth];
        if (!word || seen[word]) return;
        seen[word] = true;
        words.push(word);
      });
    }
    return words;
  }

  function platformList() {
    var out = [];
    runtime.search.platforms.forEach(function (key) { out.push(key); });
    return out;
  }

  // Time window semantics: a single day means "still active today", while week /
  // month / year mean "born inside the window", which is what a growth board needs.
  // 一次搜索最多花 5 条查询、每条 100 条（GitHub 单页上限），所以 500 就是单次能拿到的上限。
  var SEARCH_RESULT_CAP = 1000;

  function windowModeFor(days) {
    // 每一个时间档都是“还有发版”，只是窗口长短不同：24 小时 ⊂ 7 天 ⊂ 30 天 ⊂ 1 年。
    // 早先 7 天以上走 created:*（“在窗口内才建库”），于是“近 7 天”返回得比“24 小时”还少 —
    // 时间窗越宽结果越少，是逻辑错，不是数据少。现在统一 pushed:*。
    return 'pushed';
  }

  // Filters are levels, not separate boards: 类型 → 时间 → 星标 → 平台 each narrow the set
  // produced by the level above, and 平台 only keeps rows with a real installer. The verified
  // index below is therefore a *cache for the release check*, never a result list of its own.
  var platformSeedIndex = null;
  function platformSeedPlatformsOf(id) {
    if (!platformSeedIndex) {
      platformSeedIndex = {};
      var seed = Catalog.PLATFORM_SEED;
      ((seed && seed.items) || []).forEach(function (item) {
        if (!item || !item.full) return;
        platformSeedIndex[item.full] = (item.platforms || []).slice();
      });
    }
    return platformSeedIndex[id] || null;
  }

  // Kept so a verified repo opened from a result list still resolves without a request.
  var platformSeedCache = null;
  function platformSeedRecords() {
    if (platformSeedCache) return platformSeedCache;
    var seed = Catalog.PLATFORM_SEED;
    var out = [];
    if (seed && Array.isArray(seed.items)) {
      seed.items.forEach(function (item) {
        if (!item || !item.full) return;
        var app = Catalog.toApplicationRecord({
          full_name: item.full,
          name: item.name,
          owner: { login: item.owner },
          description: item.desc,
          stargazers_count: item.stars,
          forks_count: item.forks,
          language: item.lang,
          pushed_at: item.pushed,
          created_at: item.created,
          topics: item.topics,
          license: item.license ? { spdx_id: item.license } : null
        }, Date.now());
        app.verifiedPlatforms = (item.platforms || []).slice();
        app.seedVerified = true;
        out.push(app);
        if (!runtime.known.has(app.id)) { try { runtime.known.set(app.id, app); } catch (e) { /* best-effort */ } }
      });
    }
    platformSeedCache = out;
    return out;
  }

  function currentSearchResults() {
    var s = runtime.search;
    var isLive = s.pool !== null;
    var pool = isLive ? s.pool : [];
    return filterSearchPool(pool, {
      // A live pool is already GitHub's answer to the query: re-matching the typed
      // Chinese word against English repo names would throw the concept results away.
      text: '', categories: s.categories,
      sortKey: s.sortKey, requireRelease: s.requireRelease, requireIpa: s.requireIpa,
      hideSeen: s.hideSeen, platforms: platformList(), platformMode: s.platformMode,
      platformChecking: s.platformChecking === true,
      // The window is enforced by the query itself; re-checking it locally would drop
      // fresh "born this week" repos whose last push is older than the window.
      windowDays: 0, starMin: 0,
      seenMap: runtime.seen, ipaMap: runtime.ipaResults, releaseCountMap: runtime.releaseCounts, platformMap: runtime.platformResults
    });
  }

  function historyItems() {
    return (runtime.searchStats.items || []).slice()
      .sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); })
      .slice(0, Core.SEARCH_HISTORY_LIMIT);
  }

  // Hints derived from the topics of favourited apps: still useful, never a hard-coded list.
  function suggestionHtml() {
    var s = runtime.search;
    // While typing we stay silent: suggestions must never look like local matches,
    // and every real answer has to come from GitHub.
    if (s.query.trim()) return '';
    var items = historyItems();
    if (!items.length) return '';
    var history = '<div class="st-suggest-row st-suggest-history"><span class="st-suggest-label">最近搜索</span>' +
      '<button type="button" class="st-suggest-clear" data-act="clear-suggestions">清空</button></div><div class="st-suggest-chips">' +
      items.map(function (item) {
        return '<span class="st-suggest-chip"><button type="button" class="st-suggest-word" data-act="use-suggestion" data-q="' + escapeAttr(item.q) + '">' + escapeHtml(item.q) + '</button>' +
          '<button type="button" class="st-suggest-drop" data-act="drop-suggestion" data-q="' + escapeAttr(item.q) + '" aria-label="删除这条记录">✕</button></span>';
      }).join('') + '</div>';
    return '<div class="st-suggest">' + history + '</div>';
  }

  // Search filters all live in the drawer; the discover feed no longer has its own sheet.

  // Keyword + qualifiers, used for both the first page and "load more".
  function searchQueryWithQualifiers(text) {
    var base = String(text || '').trim();
    var qual = Core.searchQualifiers({
      windowDays: runtime.search.timeWindowDays,
      windowMode: runtime.search.windowMode,
      starMin: runtime.search.starMin
    }).trim();
    return (base + (qual ? ' ' + qual : '')).trim();
  }

  function sortLabelOf(key) {
    if (key === 'velocity') return '星速最高';
    if (key === 'stars') return '星标最多';
    if (key === 'updated') return '最近更新';
    if (key === 'name') return '按名称';
    return '相关度';
  }

  // Search results are installed apps, so the useful star floors sit higher than on the feed.
  var SEARCH_STAR_TIERS = Catalog.STAR_TIERS.concat([{ key: '10000', label: '10k+', min: 10000 }]);

  function renderSearch() {
    var s = runtime.search;
    var typeMount = byId('searchTypes');
    if (typeMount) {
      typeMount.innerHTML = Catalog.TAXONOMY.filter(function (cat) { return cat.key !== 'all'; }).map(function (cat) {
        var on = s.types.has(cat.key);
        return '<button type="button" class="st-chip' + (on ? ' is-on' : '') + '" data-act="search-type" data-key="' + cat.key + '" aria-pressed="' + on + '">' +
          escapeHtml(cat.label) + '</button>';
      }).join('');
    }
    var typeHint = byId('typeHint');
    if (typeHint) typeHint.textContent = s.types.size ? '已选 ' + s.types.size + ' / 3' : '最多 3 个';
    var timeMount = byId('searchTime');
    if (timeMount) timeMount.innerHTML = timeChipsHtml(s.timeWindowDays, 'search-time', s.counts);
    var timeHint = byId('timeHint');
    if (timeHint) {
      var winDays = Number(s.timeWindowDays) || 0;
      timeHint.textContent = !winDays ? '不限' : (winDays === 1 ? '近 24 小时有发版' : '近 ' + winDays + ' 天有发版');
    }
    var platMount = byId('searchPlatforms');
    if (platMount) {
      platMount.innerHTML = PLATFORM_ORDER.map(function (p) {
        var on = s.platforms.has(p);
        return '<button type="button" class="st-chip' + (on ? ' is-on' : '') + '" data-act="search-platform" data-platform="' + p + '" aria-pressed="' + on + '">' +
          escapeHtml(PLATFORM_LABELS[p]) + '</button>';
      }).join('');
    }
    var platHint = byId('platformHint');
    if (platHint) {
      if (!s.platforms.size) platHint.textContent = '选平台＝只看有该平台安装包的';
      else platHint.textContent = '已只保留带' + platformLabelsOf(s.platforms) + '安装包的';
    }
    var sortBtn = byId('sortBtn');
    if (sortBtn) {
      sortBtn.textContent = '排序 · ' + sortLabelOf(s.sortKey);
      sortBtn.classList.toggle('is-on', s.sortKey !== 'relevance');
    }
    var suggestMount = byId('suggestMount');
    if (suggestMount) suggestMount.innerHTML = suggestionHtml();

    // Levels narrow each other: whatever the chips above already produced is the "上一级" set,
    // and the platform chips can only take rows out of it — never add a board of their own.
    var results = s.pool !== null ? currentSearchResults() : [];
    var baseCount = Array.isArray(s.pool) ? s.pool.length : 0;
    var hasQuery = s.query.trim() !== '';
    var hasFilter = !searchFiltersAreDefault(s);
    var toolsRow = document.querySelector('.st-search-tools');
    // Always reachable: filtering without typing is a first-class way in.
    if (toolsRow) toolsRow.hidden = false;
    var meta = byId('queryMeta');
    if (meta) {
      var text;
      if (s.loading) {
        text = '<span class="st-mini-spin"></span>正在搜索 GitHub…' +
          (s.pool && s.pool.length ? ' 已加载 ' + results.length + ' 个，继续补充…' : '');
      }
      else if (s.pool === null) text = '';
      else if (s.platforms.size) {
        // Say the arithmetic out loud, so "点了 iOS 只剩几个" reads as narrowing, not as a bug.
        text = '上一级 ' + baseCount + ' 个 → 带' + platformLabelsOf(s.platforms) +
          '安装包 ' + results.length + ' 个' +
          (s.partial ? ' · 部分结果（GitHub 限流）' : '');
      } else {
        var hitNum = s.counts && s.counts[Number(s.timeWindowDays) || 0];
        var hitText = hitNum ? ('GitHub 命中 ' + Catalog.compactNumber(hitNum) + ' 个 · ') : '';
        text = hitText + (runtime.source === 'index' ? '已收录' : 'GitHub 实时') + ' · 已加载 ' + results.length + ' 个' +
          (hasFilter ? '（已筛选）' : '') +
          (s.partial ? ' · 部分结果（GitHub 限流）' : '') +
          // Paging is explicit now: the list holds what has actually been pulled, and the
          // cap is the only ceiling worth naming.
          (results.length >= SEARCH_RESULT_CAP ? ' · 已达单次上限 ' + SEARCH_RESULT_CAP + ' 个' : '');
      }
      meta.innerHTML = '<span class="st-meta-text">' + text + '</span>';
    }
    var mount = byId('searchResults');
    if (!mount) return;
    var moreHost = byId('searchMore');
    if (moreHost) moreHost.innerHTML = '';
    if (s.loading && s.pool === null) { mount.innerHTML = skeletonCardsHtml(2); return; }
    if (!hasQuery && !hasFilter) { mount.innerHTML = ''; return; }
    if (!results.length && s.platforms.size && baseCount) {
      // The index already knows the platform facts, so an empty narrowed set is a real
      // answer, not a check in progress.
      mount.innerHTML = emptyStateHtml('🧩', '这 ' + baseCount + ' 个结果里没有带' + platformLabelsOf(s.platforms) + '安装包的',
        '平台只做减法，不会另找一批。换个分类、放宽时间，或者去掉平台筛选。');
      return;
    }
    if (!results.length) {
      if (s.platforms.size) {
        // Everything above was checked and none of it ships the platform: that is a real
        // answer, and the way forward is a bigger 上一级 set, not a relaxed rule.
        mount.innerHTML = emptyStateHtml('🧩', '这 ' + baseCount + ' 个结果里没有带' + platformLabelsOf(s.platforms) + '安装包的',
          '平台这一级只做减法：只从上面几级的结果里挑，不会另外找一批。想看更多就把上面几级放宽，或加载更多结果再核。');
        if (moreHost && s.hasMore) {
          moreHost.innerHTML = s.moreLoading
            ? '<button type="button" class="st-more-btn" disabled>正在加载…</button>'
            : '<button type="button" class="st-more-btn" data-act="search-more">加载更多结果 · 继续核</button>';
        }
        return;
      }
      var spell = hasQuery ? Core.spellSuggestion(s.query) : '';
      var spellHtml = spell ? '<button type="button" class="st-empty-suggest" data-act="use-suggestion" data-q="' + escapeAttr(spell) + '">你是不是要找 “' + escapeHtml(spell) + '”</button>' : '';
      mount.innerHTML = emptyStateHtml('🔍', hasQuery ? '没有找到匹配的应用' : '这个筛选下没有内容', hasQuery ? '换个关键词，或放宽筛选条件。' : '试试「重置筛选」。') + spellHtml;
      return;
    }
    mount.innerHTML = results.map(function (app) { return appCardHtml(app); }).join('');
    if (moreHost && s.pool !== null) {
      var moreHtml = '';
      if (s.hasMore) {
        moreHtml = s.moreLoading
          ? '<button type="button" class="st-more-btn" disabled>正在加载下一批…</button>'
          : '<button type="button" class="st-more-btn" data-act="search-more">继续加载 · 每次 ' + Core.SEARCH_BATCH + ' 个</button>' +
            '<p class="st-more-hint">下拉到底也会自动加载</p>';
      }
      moreHost.innerHTML = moreHtml;
    }
  }

  function recordSearch(query) {
    var q = String(query || '').trim();
    if (!q) return;
    runtime.searchStats = registerSearchQuery(runtime.searchStats, q, Date.now());
    writeJson(STORAGE_KEYS.searchStats, runtime.searchStats);
    runtime.searched = [q].concat(runtime.searched.filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); })).slice(0, 20);
    writeJson(STORAGE_KEYS.searched, runtime.searched);
  }

  function dropSearchQuery(query) {
    var q = String(query || '').trim();
    if (!q) return;
    runtime.searchStats = removeSearchQuery(runtime.searchStats, q);
    writeJson(STORAGE_KEYS.searchStats, runtime.searchStats);
    runtime.searched = runtime.searched.filter(function (x) { return String(x).toLowerCase() !== q.toLowerCase(); });
    writeJson(STORAGE_KEYS.searched, runtime.searched);
    renderSearch();
    showToast('已删除这条搜索记录');
  }

  function clearSearchSuggestions() {
    runtime.searchStats = { total: runtime.searchStats.total || 0, items: [] };
    writeJson(STORAGE_KEYS.searchStats, runtime.searchStats);
    runtime.searched = [];
    writeJson(STORAGE_KEYS.searched, runtime.searched);
    renderSearch();
    showToast('已清空最近搜索');
  }

  function searchDrawerOpen() {
    var layer = byId('searchLayer');
    return !!(layer && layer.classList.contains('is-open'));
  }

  // Every repaint of the drawer goes through here, so a closed drawer never pays for it.
  function refreshSearch() {
    if (searchDrawerOpen()) renderSearch();
  }

  function sortParamFor(key) {
    if (key === 'updated') return 'updated';
    // "星标最多" and "星速最高" both ask GitHub for the most-starred repos of the query,
    // because the star *delta* of a window is never published: velocity then reorders
    // that same candidate set locally. Only relevance keeps GitHub's best-match order.
    if (key === 'stars' || key === 'velocity') return 'stars';
    return 'best';
  }

  function searchSortParam() {
    return sortParamFor(runtime.search.sortKey);
  }

  // GitHub can only sort relevance / stars / updated, so those three mean "ask again at page 1"
  // (one round-trip, not a re-download of everything). 名称 is alphabetical over what is already
  // loaded, so it never leaves the device.
  function sortNeedsRefetch(prevKey, nextKey) {
    if (nextKey === 'name') return false;
    if (nextKey === 'velocity') return sortParamFor(prevKey) !== 'stars';
    return sortParamFor(prevKey) !== sortParamFor(nextKey);
  }

  function applySearchSort(nextKey) {
    var s = runtime.search;
    if (s.sortKey === nextKey) return;
    var refetch = sortNeedsRefetch(s.sortKey, nextKey);
    s.sortKey = nextKey;
    if (!refetch) { renderSearch(); return; }
    // Restart the stream at page 1 in the new server order; the already-loaded tail is stale.
    if (String(s.onlineQuery || '').trim()) executeOnlineSearch(s.onlineQuery, false);
    else if (!searchFiltersAreDefault(s)) searchByFiltersOnly();
    else renderSearch();
  }

  async function executeOnlineSearch(query, shouldRecord) {
    var q = String(query || '').trim();
    var s = runtime.search;
    // No keyword is not "no search": the chips alone are a query, and they own their own
    // ticket so the two paths can never race each other.
    if (!q) { searchByFiltersOnly(); return; }
    var ticket = s.ticket + 1;
    s.ticket = ticket;
    s.onlineQuery = q;
    var built = Core.buildSearchRequests(q, {
      windowDays: s.timeWindowDays, windowMode: s.windowMode, starMin: s.starMin, typeWords: searchTypeWords()
    });
    s.pageQueries = built.requests.slice();
    s.pageQuery = s.pageQueries[0] || '';
    s.searchTerms = built.terms;
    s.page = 0; s.total = 0; s.hasMore = false; s.moreLoading = false;
    if (shouldRecord) recordSearch(q);
    var reference = Catalog.parseRepositoryReference(q);
    if (q.length < 2 && !reference && !s.types.size) {
      s.pool = null; s.loading = false;
      refreshSearch();
      return;
    }
    if (!s.pageQueries.length) {
      s.pool = null; s.loading = false;
      refreshSearch();
      return;
    }
    s.loading = true;
    s.pool = null;
    s.streaming = true;
    resetSearchStream();
    refreshSearch();
    var stream = Core.createSearchStream(s.pageQueries, s.searchTerms, q, searchSortParam());
    s.stream = stream;
    try {
      // Fastest possible first paint: wait for ONE request only, then top up in the background.
      var first = await stream.pump(Core.SEARCH_PREFETCH_LANES);
      if (s.ticket !== ticket) { stream.stop(); return; }
      s.pool = first.visible;
      s.loading = false;
      s.streaming = false;
      s.partial = stream.partial();
      s.page = 1;
      s.total = first.visible.length;
      s.hasMore = first.hasMore;
      runtime.source = 'live';
      first.visible.forEach(function (app) { runtime.known.set(app.id, app); });
      paintSourceBadge();
      refreshSearch();
      loadSearchCounts(searchCountBase(s.onlineQuery || ''));
      s.autoVerifyBatches = 0; s.verifyLimited = false;
      maybeAutoVerifyPlatforms(first.visible);
      topUpSearch(ticket, stream);
    } catch (err) {
      if (s.ticket !== ticket) return;
      s.loading = false;
      s.streaming = false;
      s.pool = null;
      s.hasMore = false;
      showToast('GitHub 搜索失败，请检查网络后重试');
      refreshSearch();
    }
  }

  // Filters such as time/star/type always hit GitHub live: with no keyword they become a
  // qualifier-only query (e.g. "created:>=2026-12-16 stars:>=1000"), never a local scan.
  function resetSearchStream() {
    var s = runtime.search;
    if (s.stream && typeof s.stream.stop === 'function') {
      try { s.stream.stop(); } catch (ignored) { /* nothing to unwind */ }
    }
    s.stream = null;
  }

  function searchByFiltersOnly() {
    var s = runtime.search;
    if (String(s.query || '').trim()) { executeOnlineSearch(s.query, false); return; }
    var floor = Core.platformCandidateFloor({
      query: s.query, starMin: s.starMin, typeCount: s.types.size, platformCount: s.platforms.size
    });
    var built = Core.buildSearchRequests('', {
      windowDays: s.timeWindowDays, windowMode: s.windowMode, starMin: floor, typeWords: searchTypeWords()
    });
    if (!built.requests.length) {
      s.ticket += 1;
      resetSearchStream();
      s.pool = null; s.onlineQuery = ''; s.pageQuery = ''; s.loading = false;
      s.page = 0; s.total = 0; s.hasMore = false; s.moreLoading = false;
      refreshSearch();
      return;
    }
    var ticket = s.ticket + 1;
    s.ticket = ticket;
    s.onlineQuery = '';
    s.pageQueries = built.requests.slice();
    s.pageQuery = s.pageQueries[0] || '';
    s.searchTerms = built.terms;
    s.page = 0; s.total = 0; s.hasMore = false; s.moreLoading = false;
    s.loading = true;
    s.pool = null;
    s.streaming = true;
    resetSearchStream();
    refreshSearch();
    var stream = Core.createSearchStream(s.pageQueries, s.searchTerms, '', searchSortParam());
    s.stream = stream;
    stream.pump(Core.SEARCH_PREFETCH_LANES).then(function (first) {
      if (s.ticket !== ticket) { stream.stop(); return; }
      s.pool = first.visible;
      s.loading = false;
      s.streaming = false;
      s.partial = stream.partial();
      s.page = 1;
      s.total = first.visible.length;
      s.hasMore = first.hasMore;
      runtime.source = 'live';
      first.visible.forEach(function (app) { runtime.known.set(app.id, app); });
      paintSourceBadge();
      refreshSearch();
      loadSearchCounts(searchCountBase(''));
      s.autoVerifyBatches = 0; s.verifyLimited = false;
      maybeAutoVerifyPlatforms(first.visible);
      topUpSearch(ticket, stream);
    }, function () {
      if (s.ticket !== ticket) return;
      s.loading = false;
      s.streaming = false;
      s.pool = null;
      s.hasMore = false;
      showToast('GitHub 搜索失败，请检查网络后重试');
      refreshSearch();
    });
  }

  // After the first page is on screen, quietly fetch one more so the list is already ~100 deep
  // by the time the reader scrolls. Never toasts, never blocks: it is a bonus page.
  function topUpSearch(ticket, stream) {
    var s = runtime.search;
    if (!stream || !stream.hasMore() || s.stream !== stream) return;
    stream.pump(1).then(function (res) {
      if (s.ticket !== ticket || s.stream !== stream) return;
      s.pool = res.visible;
      s.total = res.visible.length;
      s.hasMore = res.hasMore;
      s.partial = stream.partial();
      res.visible.forEach(function (app) { runtime.known.set(app.id, app); });
      refreshSearch();
    }, function () { /* a failed top-up is not worth interrupting the reader */ });
  }

  // Both the scroll sentinel and the "加载更多" button land here: pull the next page only.
  function pumpSearchMore() {
    var s = runtime.search;
    var stream = s.stream;
    if (!stream || s.loading || s.moreLoading) return;
    if (!stream.hasMore()) { s.hasMore = false; refreshSearch(); return; }
    s.moreLoading = true;
    s.hasMore = true;
    refreshSearch();
    stream.pump(1).then(function (res) {
      s.pool = res.visible;
      s.total = res.visible.length;
      s.hasMore = res.hasMore;
      s.moreLoading = false;
      s.partial = stream.partial();
      res.visible.forEach(function (app) { runtime.known.set(app.id, app); });
      refreshSearch();
    }, function () {
      s.moreLoading = false;
      s.hasMore = false;
      showToast('加载更多失败，稍后再试');
      refreshSearch();
    });
  }

  function loadMoreSearch() {
    pumpSearchMore();
  }

  function onSearchInput(value) {
    var s = runtime.search;
    s.query = value;
    s.ticket += 1;
    s.pool = null;
    s.onlineQuery = '';
    s.loading = false;
    s.page = 0; s.total = 0; s.hasMore = false; s.moreLoading = false;
    refreshSearch();
    // Deleting the keyword must not strand the chips: the chosen filters become the query.
    if (!String(value || '').trim() && !searchFiltersAreDefault(s)) scheduleFilterSearch();
  }

  function syncSearchInput() {
    var input = byId('qInput');
    if (input && input.value !== runtime.search.query) input.value = runtime.search.query;
  }

  // Tapping three type chips in a row must not fire three five-request fan-outs; the chips
  // repaint instantly and only the last state is sent to GitHub once the finger stops.
  var filterSearchTimer = null;
  function scheduleFilterSearch() {
    if (filterSearchTimer) clearTimeout(filterSearchTimer);
    filterSearchTimer = setTimeout(function () {
      filterSearchTimer = null;
      searchByFiltersOnly();
    }, 380);
  }

  function openSearchDrawer(prefill) {
    if (typeof prefill === 'string' && prefill) {
      runtime.search.query = prefill;
      runtime.search.pool = null;
    }
    syncSearchInput();
    renderSearch();
    openLayer('searchLayer');
    var layer = byId('searchLayer');
    var sheet = byId('searchSheet');
    if (sheet) {
      sheet.style.removeProperty('transform');
      try { sheet.scrollTop = 0; } catch (e) { /* non-scrolling container */ }
    }
    if (layer) layer.scrollTop = 0;
    var input = byId('qInput');
    if (input) { try { input.focus({ preventScroll: true }); } catch (e2) { /* iOS focus guard */ } }
  }

  // ── Platform filtering ────────────────────────────────────────────────────────────────────────
  // "预判" reads topics / description / name (zero requests, may be wrong).
  // "精确核对" downloads each repo's latest release and looks at the asset names, which is
  // exact but costs one request per repo, so it only ever runs on what is already loaded.
  function recordPlatforms(app) {
    if (!app) return [];
    return appPlatformsResolved(app, { platformMap: runtime.platformResults || {} });
  }

  function platformsOfRelease(rel) {
    var out = [];
    ((rel && rel.assets) || []).forEach(function (asset) {
      // Installer files only: a darwin/linux binary inside a source archive proves nothing
      // about "this app ships for macOS", which is what the chip promises.
      var p = installerPlatformOfAsset(asset && (asset.name || asset.browser_download_url || ''));
      if (p && out.indexOf(p) === -1) out.push(p);
    });
    return out;
  }

  // Platform results are only ever installer facts, so they carry the rule version that
  // produced them; a stale cache from an older rule is ignored on read (see restoreMemory).
  function savePlatformResults() {
    try {
      writeJson(STORAGE_KEYS.platformResults, { __rule: 2, results: runtime.platformResults || {} });
    } catch (err) { /* storage full */ }
  }

  // Platform facts now come from the published index and the local cache. There is no
  // per-repository request left, so nothing has to be "continued" and nothing can run out of
  // quota: a repository the index does not know simply keeps no platform badge.
  function verifyPlatforms() {
    var s = runtime.search;
    var pool = Array.isArray(s.pool) && s.pool.length ? s.pool : currentSearchResults();
    if (!runtime.platformResults) runtime.platformResults = {};
    pool.forEach(function (app) {
      if (app.verifiedPlatforms && app.verifiedPlatforms.length) return;
      var fromIndex = (typeof IndexStore !== 'undefined' && IndexStore && IndexStore.platformsOf ? IndexStore.platformsOf(app.id) : null) ||
        platformSeedPlatformsOf(app.id);
      if (!fromIndex || !fromIndex.length) return;
      app.verifiedPlatforms = fromIndex.slice();
      var counts = {};
      fromIndex.forEach(function (p) { counts[p] = 1; });
      runtime.platformResults[app.id] = counts;
    });
    s.platformChecking = false;
    s.verifyLimited = false;
    s.autoVerifyBatches = 0;
    savePlatformResults();
    refreshSearch();
  }

  // Platform filtering is asset-verified only, so a fresh result set is checked without
  // being asked; anything still unchecked is simply not shown.
  function maybeAutoVerifyPlatforms(records) {
    var s = runtime.search;
    if (!s.platforms.size) return;
    if (!records || !records.length) return;
    verifyPlatforms(12);
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 13. Layers (sheets) & application detail
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function anyLayerOpen() { return !!document.querySelector('.st-layer.is-open'); }
  function syncBodyLock() { document.body.classList.toggle('st-modal-open', anyLayerOpen()); }
  function openLayer(id) {
    var layer = byId(id);
    if (!layer) return;
    layer.classList.add('is-open');
    layer.setAttribute('aria-hidden', 'false');
    syncBodyLock();
  }
  function closeLayer(id) {
    var layer = byId(id);
    if (!layer) return;
    layer.classList.remove('is-open');
    layer.setAttribute('aria-hidden', 'true');
    var sheet = layer.querySelector('.st-sheet');
    if (sheet) sheet.style.removeProperty('transform');
    syncBodyLock();
  }

  function completeAppRecord(app) {
    var base = app && typeof app === 'object' ? app : {};
    var id = String(base.id || 'unknown/unknown');
    var parts = id.split('/');
    var filename = parts[1] || 'unknown';
    var merged = Object.assign({
      id: id, owner: parts[0] || 'unknown', repo: filename, name: filename, category: 'tools',
      lang: '—', langColor: '#8b93a7', stars: 0, forks: 0, issues: 0, license: '', updatedHours: 0,
      version: 'main', desc: '暂无简介', about: '暂无简介', topics: [], releases: 0, size: '—', downloads: 0
    }, base);
    merged.langColor = merged.langColor || Catalog.swatchFor(merged.lang);
    merged.desc = merged.desc || '暂无简介';
    merged.about = merged.about || merged.desc;
    merged.topics = Array.isArray(merged.topics) ? merged.topics : [];
    return merged;
  }

  function placeholderRecord(id) {
    return completeAppRecord({ id: id, desc: '正在加载仓库信息…' });
  }

  function resolveKnownApp(ref) {
    if (ref && typeof ref === 'object' && ref.id) {
      var existing = runtime.known.get(ref.id);
      var merged = completeAppRecord(Object.assign({}, existing || {}, ref));
      runtime.known.set(merged.id, merged);
      return merged;
    }
    var id = String(ref || '').trim();
    if (runtime.known.has(id)) return completeAppRecord(runtime.known.get(id));
    var seed = (Catalog.SEED_CATALOG || []).filter(function (a) { return a.id === id; })[0];
    if (seed) { runtime.known.set(id, seed); return completeAppRecord(seed); }
    var placeholder = placeholderRecord(id);
    runtime.known.set(id, placeholder);
    return placeholder;
  }

  // 详情页的 Star 只在登录后出现：未登录时整行不占位，页面观感和以前一致。
  function detailStarRowHtml(app) {
    if (!Core.ghAuth.token()) return '';
    var on = !!(runtime.detail.starred && app && runtime.detail.starred[app.id]);
    var busy = !!runtime.starBusy;
    return '<div class="st-detail-star-row">' +
      '<button type="button" class="st-btn st-btn-pill st-star-action' + (on ? ' is-on' : '') + '" data-act="toggle-star" data-id="' + safeIdAttr(app.id) + '" aria-pressed="' + on + '"' + (busy ? ' disabled' : '') + '>' +
        (on ? '★ 已 Star' : '☆ Star 这个项目') +
      '</button>' +
      '<span class="st-star-hint">' + (on ? '已在你 GitHub 账号的 Star 列表里' : '用你的 GitHub 账号收藏它') + '</span>' +
    '</div>';
  }

  // 打开详情后异步确认 Star 状态（204 / 404），只刷新这一行，不动整页。
  function refreshDetailStar(app) {
    if (!app || !Core.ghAuth.token()) return;
    var id = app.id;
    Core.ghAuth.starred(id).then(function (on) {
      if (!runtime.detail || !runtime.detail.app || runtime.detail.app.id !== id) return;
      runtime.detail.starred = runtime.detail.starred || {};
      runtime.detail.starred[id] = on;
      var row = document.querySelector('.st-detail-star-row');
      if (row) {
        var btn = row.querySelector('[data-act="toggle-star"]');
        if (btn) {
          btn.classList.toggle('is-on', on);
          btn.setAttribute('aria-pressed', String(on));
          btn.textContent = on ? '★ 已 Star' : '☆ Star 这个项目';
        }
        var hint = row.querySelector('.st-star-hint');
        if (hint) hint.textContent = on ? '已在你 GitHub 账号的 Star 列表里' : '用你的 GitHub 账号收藏它';
      }
    });
  }

  function toggleDetailStar() {
    var app = runtime.detail ? runtime.detail.app : null;
    if (!app) return;
    if (!Core.ghAuth.token()) { showToast('先在设置里登录 GitHub'); return; }
    if (runtime.starBusy) return;
    runtime.detail.starred = runtime.detail.starred || {};
    var next = !runtime.detail.starred[app.id];
    runtime.starBusy = true;
    var row = document.querySelector('.st-detail-star-row');
    var btn = row ? row.querySelector('[data-act="toggle-star"]') : null;
    if (btn) btn.disabled = true;
    Core.ghAuth.setStar(app.id, next).then(function () {
      runtime.starBusy = false;
      runtime.detail.starred[app.id] = next;
      resetStarredFeed();
      var holder = document.querySelector('.st-detail-star-row');
      if (holder) holder.outerHTML = detailStarRowHtml(app);
      showToast(next ? '已 Star，可在「我的 Star」里找到它' : '已取消 Star');
    }, function (err) {
      runtime.starBusy = false;
      if (btn) btn.disabled = false;
      showToast(String((err && err.message) || 'Star 操作失败'));
    });
  }

  function detailMarkup(app) {
    var fav = runtime.favorites.has(app.id);
    var stats = [
      ['stars', '星标', Catalog.compactNumber(app.stars)], ['forks', '复刻', Catalog.compactNumber(app.forks)],
      ['releases', '发布数', Catalog.compactNumber(runtime.releaseCounts[app.id] != null ? runtime.releaseCounts[app.id] : app.releases)],
      ['issues', 'Issue', Catalog.compactNumber(app.issues)], ['license', '协议', app.license || '—'],
      ['language', '语言', app.lang && app.lang !== '—' ? app.lang : '—']
    ];
    // Layout mirrors the product's six-tile grid: stars / forks / releases / issues / language / licence.
    var ordered = [stats[0], stats[1], stats[2], stats[3], stats[5], stats[4]];
    return '<div class="st-grab" aria-hidden="true"></div>' +
      '<button type="button" class="st-round-close" id="detailClose" data-act="close-detail" aria-label="关闭">' + ICONS.close + '</button>' +
      '<div class="st-detail-head">' + avatarHtml(app, 72) +
        '<div class="st-detail-ident"><div class="st-detail-slug">' + escapeHtml(app.owner) + ' / ' + escapeHtml(app.repo) + '</div>' +
          '<h2 class="st-detail-title">' + escapeHtml(app.name) + '</h2>' +
          '<button type="button" class="st-dev-link" data-act="open-developer" data-owner="' + escapeAttr(app.owner) + '">由 ' + escapeHtml(app.owner) + ' 开发 ›</button>' +
          '<span class="st-version-pill">' + escapeHtml(app.version || 'main') + '</span>' +
        '</div>' +
        '<button type="button" class="st-heart st-heart-big' + (fav ? ' is-loved' : '') + '" id="detailHeart" data-act="toggle-fav" data-id="' + safeIdAttr(app.id) + '" aria-label="' + (fav ? '取消收藏' : '收藏') + '" aria-pressed="' + fav + '">' + ICONS.heart + '</button>' +
      '</div>' +
      detailStarRowHtml(app) +
      '<div id="ipaCheck" class="st-install" aria-live="polite"><div class="st-install-loading"><span class="st-orbit"></span>◌ 正在检测可用平台与安装包…</div></div>' +
      '<p class="st-detail-desc" id="descText">' + escapeHtml(app.desc || '暂无简介') + '</p>' +
      '<div class="st-detail-desc-tools"><button type="button" class="st-btn st-btn-pill" id="detailTranslate" data-act="translate-detail">译为中文</button></div>' +
      '<div id="descPackPrompt"></div>' +
      '<button type="button" class="st-detail-download" id="detailReleasesBtn" data-act="open-releases">' +
        '<span class="st-download-title">版本与下载 ⇩</span><small id="releaseSub">' + escapeHtml(app.version || 'main') + ' · ' + escapeHtml(app.size || '—') + '</small>' +
      '</button>' +
      '<div class="st-detail-tools">' +
        '<button type="button" class="st-tool" data-act="doubao"><strong>豆包</strong><small>复制并打开</small></button>' +
        '<button type="button" class="st-tool" data-act="copy-link"><strong>复制链接</strong><small>GitHub</small></button>' +
        '<button type="button" class="st-tool" data-act="share-app"><strong>分享</strong><small>系统分享</small></button>' +
      '</div>' +
      '<p class="st-download-note">⚠️ 点击下载将在浏览器中打开；IPA / APK / PC 安装包需在对应系统上安装。</p>' +
      '<div id="platformTiles" class="st-platform-tiles"></div>' +
      '<div class="st-detail-stats">' + ordered.map(function (item) {
        return '<div class="st-metric"><strong data-stat="' + item[0] + '">' + escapeHtml(item[2]) + '</strong><span>' + item[1] + '</span></div>';
      }).join('') + '</div>' +
      '<section class="st-readme-section"><h3 class="st-section-heading">项目介绍</h3><div id="readmeBox"></div></section>';
  }

  function updateDetailFavoriteButton(id) {
    var button = byId('detailHeart');
    if (!button || button.getAttribute('data-id') !== id) return;
    var fav = runtime.favorites.has(id);
    button.classList.toggle('is-loved', fav);
    button.setAttribute('aria-pressed', String(fav));
    button.setAttribute('aria-label', fav ? '取消收藏' : '收藏');
  }

  function openDetail(ref) {
    var app = resolveKnownApp(ref);
    if (!app || !app.id || app.id === 'unknown/unknown') return;
    runtime.known.set(app.id, app);
    runtime.recent = pushRecent(runtime.recent, app, 30);
    writeJson(STORAGE_KEYS.recent, runtime.recent);
    runtime.seen[app.id] = Date.now();
    writeJson(STORAGE_KEYS.seen, runtime.seen);

    var d = runtime.detail;
    d.token += 1;
    d.app = app;
    d.origDesc = app.desc || '';
    d.descZh = null;
    d.releases = null;
    d.releasesLoaded = false;
    d.releasesError = null;
    d.installReport = null;
    d.translated = false;
    d.translating = false;
    d.readmeZh = null;
    d.repoZh = null;
    d.zhFromRepo = false;
    d.readme = '';
    d.readmeExpanded = false;
    d.readmePromise = null;
    d.repoZhPromise = null;
    d.renderTimer = 0;
    d.packPrompt = false;
    d.readmeState = runtime.autoReadme ? 'loading' : 'disabled';
    if (runtime.autoReadme) {
      var cachedReadme = runtime.readmeCache[app.id];
      if (typeof cachedReadme === 'string' && cachedReadme.length) {
        d.readme = cachedReadme; d.readmeState = 'ready';
        d.readmePromise = Promise.resolve(d.readme);
      }
    }

    var sheet = byId('detailSheet');
    if (!sheet) return;
    sheet.innerHTML = detailMarkup(app);
    sheet.scrollTop = 0;
    openLayer('detailLayer');
    updateDetailFavoriteButton(app.id);
    refreshDetailStar(app);
    renderReadmeBox();
    // 不管 README 是否命中缓存，都探一次作者自带的中文说明（后台跑，不挡首屏）。
    probeRepoChineseReadme(app, d.token);
    loadDetailData(app, d.token);
  }

  async function loadDetailData(app, token) {
    var d = runtime.detail;
    refreshInstallArea();
    // Release metadata drives package detection, counts and update badges.
    getReleasesForApp(app, { force: false }).then(function (releases) {
      if (d.token !== token || d.app.id !== app.id) return;
      d.releases = releases;
      d.releasesLoaded = true;
      d.releasesError = null;
      runtime.releaseCounts[app.id] = releases.length;
      writeJson(STORAGE_KEYS.releaseCounts, runtime.releaseCounts);
      var cell = document.querySelector('#detailSheet [data-stat="releases"]');
      if (cell) cell.textContent = Catalog.compactNumber(releases.length);
      renderPlatformTiles(releases);
      var latest = releases[0];
      var tag = latest && (latest.tag_name || latest.name);
      if (tag) {
        runtime.tags.latest[app.id] = tag;
        runtime.tags.seen[app.id] = tag;
        runtime.favoriteUpdates.delete(app.id);
        writeJson(STORAGE_KEYS.tags, runtime.tags);
        updateTabBadge();
        syncHearts(app.id);
      }
      recomputeInstallReport();
      if (d.readmeState === 'ready' && !d.readmeZh && d.translated && !d.translating) translateLoadedReadmeOnly(token);
    }, function (error) {
      if (d.token !== token || d.app.id !== app.id) return;
      d.releasesError = error;
      refreshInstallArea();
    });

    if (d.readmeState === 'loading') {
      fetchReadmeForDetail(app, token, false);
    } else if (d.readmeState === 'ready') {
      recomputeInstallReport();
    }
  }

  function recomputeInstallReport() {
    var d = runtime.detail;
    if (!d.app) return;
    var proseExtra = (d.app.desc || '') + '\n' + (d.app.about || '');
    var report = buildInstallReport(d.releases || [], d.readmeState === 'ready' ? d.readme : '', proseExtra);
    d.installReport = report;
    runtime.ipaResults[d.app.id] = report.hasIpa;
    var platformCounts = {};
    PLATFORM_ORDER.forEach(function (p) { platformCounts[p] = report.platforms[p].length; });
    runtime.platformResults[d.app.id] = platformCounts;
    writeJson(STORAGE_KEYS.ipaResults, runtime.ipaResults);
    savePlatformResults();
    refreshInstallArea();
  }

  function assetListHtml(items, max) {
    return '<ul class="st-package-list">' + items.slice(0, max || 5).map(function (asset) {
      return '<li><span class="st-pkg-name">' + escapeHtml(asset.name) + '</span><span class="st-pkg-size">' + escapeHtml(asset.sizeLabel) + '</span></li>';
    }).join('') + '</ul>';
  }

  function refreshInstallArea() {
    var mount = byId('ipaCheck');
    var d = runtime.detail;
    if (!mount || !d.app) return;
    if (d.releasesError) {
      var failure = describeReleaseFailure(d.releasesError);
      mount.innerHTML = '<div class="st-install-failure">⚠️ 检测失败：' + escapeHtml(failure.title) + '（网络或 API 限流）</div>';
      return;
    }
    if (!d.installReport) {
      mount.innerHTML = '<div class="st-install-loading"><span class="st-orbit"></span>◌ 正在检测可用平台与安装包…</div>';
      return;
    }
    var report = d.installReport;
    var hasAnything = report.packageCount > 0 || report.archives.length > 0 || report.hints.length > 0;
    var blocks = [];
    var currentPlatform = Core.runtimePlatform();
    PLATFORM_ORDER.forEach(function (platform) {
      var assets = report.platforms[platform] || [];
      if (!assets.length) return;
      var isMine = platform === currentPlatform;
      var titleClass = isMine ? 'st-package-title st-package-ok' : 'st-package-title st-package-other';
      var suffix = isMine ? '' : '（其它平台）';
      blocks.push('<div class="st-package-group"><div class="' + titleClass + '">' + platformIconHtml(platform) + ' ' + escapeHtml(PLATFORM_LABELS[platform]) + suffix + ' · ' + assets.length + ' 个安装包</div>' + assetListHtml(assets, 5) + '</div>');
    });
    if (report.archives.length) {
      blocks.push('<div class="st-package-group st-package-archive"><div class="st-package-title">📦 疑似 iOS 压缩包 · ' + report.archives.length + ' 个</div>' + assetListHtml(report.archives, 5) + '</div>');
    }
    if (report.hints.length) {
      var hintLabels = report.hints.map(function (h) { return h.label; }).join('、');
      var linksHtml = report.links.length ? '<div class="st-hint-links">' + report.links.map(function (link) {
        return '<button type="button" class="st-hint-link" data-act="open-url" data-url="' + escapeAttr(link.url) + '">' + escapeHtml(link.display) + ' ↗</button>';
      }).join('') + '</div>' : '';
      blocks.push('<div class="st-install-hints"><div class="st-hint-title">ℹ️ 其它安装方式：' + escapeHtml(hintLabels) + '</div>' + linksHtml + '</div>');
    }
    if (!hasAnything) {
      mount.innerHTML = d.readmeState === 'loading' && d.releasesLoaded === false ? '<div class="st-install-loading"><span class="st-orbit"></span>◌ 正在检测可用平台与安装包…</div>'
        : '<div class="st-install-none">未发现常见平台安装包（IPA / APK / EXE / DMG 等）</div>';
      return;
    }
    mount.innerHTML = blocks.join('');
  }

  function renderPlatformTiles(releases) {
    var mount = byId('platformTiles');
    if (!mount) return;
    var latest = releases && releases[0];
    if (!latest) { mount.innerHTML = ''; return; }
    var grouped = groupReleaseAssets(latest.assets || []);
    var tiles = [];
    PLATFORM_ORDER.forEach(function (platform) {
      var assets = grouped.groups[platform];
      if (!assets || !assets.length) return;
      var total = assets.reduce(function (sum, asset) { return sum + (Number(asset.size) || 0); }, 0);
      var primary = assets.slice().sort(function (a, b) { return (Number(b.size) || 0) - (Number(a.size) || 0); })[0];
      tiles.push('<div class="st-platform-tile"><div class="st-tile-head"><span class="st-tile-title">' + platformIconHtml(platform) + '<strong>' + escapeHtml(PLATFORM_LABELS[platform]) + '</strong></span>' +
        '<span>' + escapeHtml(latest.tag_name || latest.name || '') + ' · ' + escapeHtml(Catalog.readableBytes(total)) + '</span></div>' +
        '<div class="st-tile-actions"><button type="button" class="st-outline" data-act="open-url" data-url="' + escapeAttr(primary.url) + '">原链接</button>' +
        '<button type="button" class="st-outline st-outline-accent" data-act="mirror-url" data-url="' + escapeAttr(primary.url) + '">镜像</button>' +
        (shellNative() ? shellNative().installButtonHtml(primary, runtime.detailId || '') : '') + '</div></div>');
    });
    mount.innerHTML = tiles.join('');
  }

  // ── README loading, rendering and translation ────────────────────────────────────────────────
  function cacheReadme(id, text) {
    if (typeof text !== 'string') return;
    if (Object.prototype.hasOwnProperty.call(runtime.readmeCache, id)) delete runtime.readmeCache[id];
    runtime.readmeCache[id] = text;
    var keys = Object.keys(runtime.readmeCache);
    while (keys.length > README_CACHE_LIMIT) { delete runtime.readmeCache[keys.shift()]; }
    writeJson(STORAGE_KEYS.readmeCache, runtime.readmeCache);
  }

  /** 后台探一次仓库自带的中文说明；命中就存下来，翻译按钮立刻可用、无需机器翻译。 */
  function probeRepoChineseReadme(app, token) {
    var d = runtime.detail;
    if (d.repoZhPromise) return d.repoZhPromise;
    d.repoZhPromise = Core.fetchChineseReadme(app).then(function (text) {
      if (d.token !== token || !d.app || d.app.id !== app.id) return null;
      if (!text) return null;
      d.repoZh = text;
      d.zhFromRepo = true;
      if (d.translated) {
        d.readmeZh = text;
        renderReadmeBox();
      }
      return text;
    }, function () { return null; });
    return d.repoZhPromise;
  }

  function fetchReadmeForDetail(app, token, force) {
    var d = runtime.detail;
    probeRepoChineseReadme(app, token);
    var cached = (!force && typeof runtime.readmeCache[app.id] === 'string' && runtime.readmeCache[app.id].length)
      ? runtime.readmeCache[app.id] : null;
    if (cached != null) {
      d.readme = cached;
      d.readmeState = 'ready';
      renderReadmeBox();
      recomputeInstallReport();
      d.readmePromise = Promise.resolve(d.readme);
      if (d.translated && !d.readmeZh && !d.translating) translateLoadedReadmeOnly(token);
      return d.readmePromise;
    }
    d.readmeState = 'loading';
    renderReadmeBox();
    d.readmePromise = Core.fetchReadmeDocument(app, { parallel: true }).then(function (markdown) {
      if (d.token !== token || d.app.id !== app.id) return null;
      if (markdown == null) {
        d.readmeState = 'error';
        renderReadmeBox();
        refreshInstallArea();
        return null;
      }
      d.readme = markdown;
      d.readmeState = 'ready';
      cacheReadme(app.id, markdown);
      renderReadmeBox();
      recomputeInstallReport();
      if (d.translated && !d.readmeZh && !d.translating) translateLoadedReadmeOnly(token);
      return markdown;
    }, function () {
      if (d.token !== token || d.app.id !== app.id) return null;
      d.readmeState = 'error';
      renderReadmeBox();
      refreshInstallArea();
      return null;
    });
    return d.readmePromise;
  }

  function renderReadmeBox() {
    var mount = byId('readmeBox');
    var d = runtime.detail;
    if (!mount || !d.app) return;
    if (d.readmeState === 'disabled') {
      mount.innerHTML = '<div class="st-readme-placeholder"><p>已关闭自动加载项目介绍</p><button type="button" class="st-btn st-btn-pill" data-act="readme-load">加载项目介绍</button></div>';
      return;
    }
    if (d.readmeState === 'loading') {
      mount.innerHTML = '<div class="st-readme-status"><span class="st-orbit"></span>正在加载项目介绍…</div>';
      return;
    }
    if (d.readmeState === 'error') {
      mount.innerHTML = '<div class="st-readme-placeholder"><p>项目介绍加载失败</p><button type="button" class="st-btn st-btn-pill" data-act="readme-load">重试</button></div>';
      return;
    }
    var source = d.translated && d.readmeZh ? d.readmeZh : d.readme;
    var context = { base: 'https://github.com/' + d.app.id + '/blob/' + encodeURIComponent(d.app.version || 'main') + '/' };
    var html = renderMarkdown(source, context) || '<p>这个项目没有可显示的项目介绍。</p>';
    var longRead = String(d.readme || '').length > 1100 || html.length > 1900;
    var collapsed = longRead && !d.readmeExpanded;
    var note = (d.translated && d.zhFromRepo) ? '<p class="st-readme-note">中文说明由作者随仓库提供</p>' : '';
    mount.innerHTML = '<div class="st-prose' + (collapsed ? ' is-collapsed' : '') + '" id="readmeContent">' + html + '</div>' + note +
      (longRead ? '<button type="button" class="st-readme-toggle" data-act="toggle-readme">' + (d.readmeExpanded ? '收起 ▴' : '展开全文 ▾') + '</button>' : '');
  }

  /** 渐进刷新：译文每回来一块就重画一次，但最多 ~5 次/秒，避免整篇翻完才显示。 */
  function scheduleReadmeRender(token) {
    var d = runtime.detail;
    if (d.token !== token || d.renderTimer) return;
    d.renderTimer = setTimeout(function () {
      d.renderTimer = 0;
      if (d.token !== token || !d.translated) return;
      renderReadmeBox();
    }, 180);
  }

  function setDetailTranslateLabel(text) {
    var btn = byId('detailTranslate');
    if (btn) btn.textContent = text;
  }

  async function translateLoadedReadmeOnly(token) {
    var d = runtime.detail;
    await ensureReadmeReady();
    if (d.token !== token || !d.readme) return;
    if (d.repoZh) { d.readmeZh = d.repoZh; d.zhFromRepo = true; if (d.translated) renderReadmeBox(); return; }
    await Core.translateBlocks(d.readme, {
      repoId: d.app.id,
      shouldStop: function () { return d.token !== token; },
      onBlock: function (index, text, done, total, partial) {
        if (d.token !== token) return;
        d.readmeZh = partial;
        if (d.translating) setDetailTranslateLabel(d.translated ? '显示原文' : '翻译中…');
        scheduleReadmeRender(token);
      }
    }).then(function (translated) {
      if (d.token !== token) return;
      d.readmeZh = translated || d.readme;
      if (d.translated) renderReadmeBox();
    });
  }

  /** Inline prompt asking to download the offline language pack before translating. */
  function renderPackPrompt() {
    var mount = byId('descPackPrompt');
    var d = runtime.detail;
    if (!mount) return;
    if (!d.packPrompt) { mount.innerHTML = ''; return; }
    mount.innerHTML = '<div class="st-pack-prompt">' +
      '<p>设备端离线包约 154MB，是可选的：在线翻译已经够快，不下也能译。</p>' +
      '<div class="st-pack-actions">' +
      '<button type="button" class="st-btn st-btn-pill" data-act="tr-pack-dismiss">暂不</button>' +
      '<button type="button" class="st-btn st-btn-tint" data-act="tr-pack-download">下载语言包</button>' +
      '</div></div>';
  }

  /** Actually translate the description and README once the pack is usable. */
  async function runDetailTranslation(token) {
    var d = runtime.detail;
    d.translating = true;
    d.packPrompt = false;
    renderPackPrompt();
    setDetailTranslateLabel('翻译中…');
    Core.translation.packMissing = false;
    var markdown = d.readmeState === 'ready' ? d.readme : '';
    var ensureText = String(d.origDesc || '');

    // The short description renders as soon as it returns, instead of waiting for the long README.
    Core.translatePlain(ensureText).then(function (out) {
      if (d.token !== token) return;
      d.descZh = out || ensureText;
      var descNode = byId('descText');
      if (descNode) descNode.textContent = d.descZh;
    });

    var readmePromise;
    if (markdown) {
      if (d.readmeZh) readmePromise = Promise.resolve(d.readmeZh);
      else readmePromise = Core.translateBlocks(markdown, {
        repoId: d.app.id,
        shouldStop: function () { return d.token !== token; },
        onBlock: function (index, text, done, total, partial) {
          if (d.token !== token) return;
          // 第一块回来就切到中文，后面的段落边翻边补。
          d.readmeZh = partial;
          if (!d.translated) { d.translated = true; d.zhFromRepo = false; }
          setDetailTranslateLabel(d.translated ? '显示原文' : '翻译中…');
          scheduleReadmeRender(token);
        }
      }).then(function (out) { return out || markdown; });
    } else readmePromise = Promise.resolve('');
    try {
      var readmeOut = await readmePromise;
      if (d.token !== token) return;

      if (Core.translation.packMissing) {
        // 在线三源全不通、设备端离线包也没装：保留原文并提示换网络，不再催人下包。
        d.translating = false;
        d.translated = false;
        d.packPrompt = false;
        renderPackPrompt();
        renderReadmeBox();
        setDetailTranslateLabel('译为中文');
        showToast('在线翻译没连上，换个网络再试');
        return;
      }

      d.translating = false;
      d.translated = true;
      if (markdown) d.readmeZh = readmeOut;
      renderReadmeBox();
      setDetailTranslateLabel('显示原文');
    } catch (err) {
      if (d.token !== token) return;
      d.translating = false;
      d.translated = false;
      renderReadmeBox();
      setDetailTranslateLabel('译为中文');
      showToast('翻译暂时不可用，请稍后再试');
    }
  }

  async function onTranslateDetail() {
    var d = runtime.detail;
    if (!d.app || d.translating) return;
    var token = d.token;
    if (d.translated) {
      d.translated = false;
      d.packPrompt = false;
      var original = d.origDesc || d.app.desc || '';
      var descEl = byId('descText');
      if (descEl) descEl.textContent = original;
      renderPackPrompt();
      renderReadmeBox();
      setDetailTranslateLabel('译为中文');
      return;
    }

    // Wait until the README document has settled so the body is never skipped by a race.
    await ensureReadmeReady();
    if (d.token !== token) return;

    // 仓库自带中文说明：等它落地（很快），命中就直接显示，不探测语言包、不走机器翻译。
    if (!d.repoZh && d.repoZhPromise) { try { await d.repoZhPromise; } catch (ignored) { /* noop */ } }
    if (d.token !== token) return;
    if (d.repoZh) {
      d.translated = true;
      d.zhFromRepo = true;
      d.readmeZh = d.repoZh;
      d.packPrompt = false;
      renderPackPrompt();
      renderReadmeBox();
      setDetailTranslateLabel('显示原文');
      var repoDesc = String(d.origDesc || '');
      Core.translatePlain(repoDesc).then(function (out) {
        if (d.token !== token || !d.translated) return;
        d.descZh = out || repoDesc;
        var descNode2 = byId('descText');
        if (descNode2) descNode2.textContent = d.descZh;
      });
      return;
    }

    // 顺手刷一次离线包状态（设置页要显示），但不再拿它当门槛：
    // 在线（Edge 优先）能译就直接译，离线包只在线不通时兜底。
    await Core.refreshTranslationState();
    if (d.token !== token) return;

    await runDetailTranslation(token);
  }

  // ── Releases cache + version sheet ─────────────────────────────────────────────────────────
  function cacheReleases(id, releases) {
    if (Object.prototype.hasOwnProperty.call(runtime.releasesCache, id)) delete runtime.releasesCache[id];
    runtime.releasesCache[id] = releases;
    var keys = Object.keys(runtime.releasesCache);
    while (keys.length > RELEASE_CACHE_LIMIT) { delete runtime.releasesCache[keys.shift()]; }
    writeJson(STORAGE_KEYS.releasesCache, runtime.releasesCache);
  }

  function getReleasesForApp(app, options) {
    var opt = options || {};
    var id = app.id;
    if (!opt.force && Array.isArray(runtime.releasesCache[id])) return Promise.resolve(runtime.releasesCache[id]);
    if (runtime.releasePending.has(id)) return runtime.releasePending.get(id);
    var request = Core.apiReleases(id).then(function (list) {
      if (!Array.isArray(list)) { var bad = new Error('发布信息格式异常'); bad.kind = 'network'; throw bad; }
      cacheReleases(id, list);
      runtime.releaseCounts[id] = list.length;
      writeJson(STORAGE_KEYS.releaseCounts, runtime.releaseCounts);
      return list;
    });
    runtime.releasePending.set(id, request);
    request.then(function () { runtime.releasePending.delete(id); }, function () { runtime.releasePending.delete(id); });
    return request;
  }

  function releaseSheetFrame(app, bodyHtml, subtitle) {
    return '<div class="st-grab" aria-hidden="true"></div>' +
      '<button type="button" class="st-round-close" id="releaseDismiss" data-act="close-layer" data-layer="releaseLayer" aria-label="关闭">' + ICONS.close + '</button>' +
      '<div class="st-sheet-heading"><h2>版本</h2><p>' + escapeHtml(subtitle || (app.owner + ' / ' + app.repo)) + '</p></div>' + bodyHtml;
  }

  function releaseArticleHtml(app, release, index) {
    var tag = escapeHtml(release.tag_name || release.name || '未命名版本');
    var date = formatDateStamp(release.published_at || release.created_at);
    var body = renderMarkdown(release.body || '', { base: 'https://github.com/' + app.id + '/blob/' + encodeURIComponent(release.tag_name || app.version || 'main') + '/' });
    var assets = Array.isArray(release.assets) ? release.assets : [];
    var assetsHtml;
    if (!assets.length) assetsHtml = '<p class="st-no-assets">该版本暂无可下载文件</p>';
    else assetsHtml = '<div class="st-asset-list">' + assets.map(function (asset) {
      var url = asset.browser_download_url || '';
      var nativeInstall = shellNative() ? shellNative().installButtonHtml({
        name: asset.name, size: Number(asset.size) || 0, url: url
      }, app.id) : '';
      return '<div class="st-asset-row"><div class="st-asset-meta"><span class="st-asset-name">' + escapeHtml(asset.name || '未命名文件') + '</span>' +
        '<span class="st-asset-size">' + escapeHtml(Catalog.readableBytes(Number(asset.size) || 0)) + '</span></div>' +
        '<div class="st-asset-btns"><button type="button" class="st-outline" data-act="open-url" data-url="' + escapeAttr(url) + '">原链接</button>' +
        '<button type="button" class="st-outline st-outline-accent" data-act="mirror-url" data-url="' + escapeAttr(url) + '">镜像</button>' +
        nativeInstall + '</div></div>';
    }).join('') + '</div>';
    var releaseUrl = release.html_url || ('https://github.com/' + app.id + '/releases/tag/' + encodeURIComponent(release.tag_name || ''));
    var open = index === 0;
    return '<article class="st-release' + (open ? ' is-open' : '') + '" data-release-index="' + index + '">' +
      '<button type="button" class="st-release-head" data-act="toggle-release" data-index="' + index + '" aria-expanded="' + open + '">' +
        '<span class="st-release-tag">' + tag + '</span>' + (index === 0 ? '<span class="st-badge-latest">最新</span>' : '') +
        '<span class="st-release-date">' + escapeHtml(date) + '</span><span class="st-release-chev">' + ICONS.chevron + '</span>' +
      '</button>' +
      '<div class="st-release-body">' +
        '<div class="st-prose st-prose-release">' + (body || '<p>暂未填写更新说明。</p>') + '</div>' +
        '<h4 class="st-release-subtitle">可下载文件</h4>' + assetsHtml +
        '<button type="button" class="st-release-gh" data-act="open-url" data-url="' + escapeAttr(releaseUrl) + '">在 GitHub 查看此版本 ↗</button>' +
      '</div></article>';
  }

  function openReleasesSheet(app, options) {
    var opt = options || {};
    if (!app) return;
    runtime.releaseToken = (runtime.releaseToken || 0) + 1;
    var token = runtime.releaseToken;
    var sheet = byId('releaseSheet');
    if (!sheet) return;
    runtime.releaseOpen = true;
    sheet.innerHTML = releaseSheetFrame(app, '<div class="st-release-loading"><span class="st-orbit"></span>正在加载版本信息…</div>');
    sheet.scrollTop = 0;
    openLayer('releaseLayer');
    getReleasesForApp(app, { force: !!opt.force }).then(function (releases) {
      if (runtime.releaseToken !== token) return;
      var body = releases.length ? '<div class="st-release-list">' + releases.map(function (rel, i) { return releaseArticleHtml(app, rel, i); }).join('') + '</div>'
        : '<div class="st-release-empty">这个仓库还没有发布任何版本。</div>';
      sheet.innerHTML = releaseSheetFrame(app, body, app.owner + ' / ' + app.repo + ' · 共 ' + releases.length + ' 个');
    }, function (error) {
      if (runtime.releaseToken !== token) return;
      var info = describeReleaseFailure(error);
      var retry = info.retry ? '<button type="button" class="st-btn st-btn-tint" data-act="releases-retry">重试加载</button>' : '';
      var body = '<div class="st-release-error"><div class="st-error-glyph">⚠️</div><h3>' + escapeHtml(info.title) + '</h3><p>' + escapeHtml(info.detail) + '</p>' +
        '<div class="st-error-actions">' + retry + '<button type="button" class="st-outline" data-act="open-url" data-url="' + escapeAttr('https://github.com/' + app.id + '/releases') + '">在 GitHub 查看发布页 ↗</button></div></div>';
      sheet.innerHTML = releaseSheetFrame(app, body);
    });
  }

  // ── Developer sheet ─────────────────────────────────────────────────────────────────────────
  function renderDeveloperList(owner, repos) {
    var sheet = byId('devSheet');
    if (!sheet) return;
    var rows = repos.map(function (app) {
      return '<button type="button" class="st-dev-repo" data-act="open-from-developer" data-id="' + safeIdAttr(app.id) + '">' +
        '<span class="st-dev-repo-main"><strong>' + escapeHtml(app.name) + '</strong><em>' + escapeHtml(app.desc || '暂无简介') + '</em></span>' +
        '<span class="st-dev-repo-side"><b>★ ' + escapeHtml(Catalog.compactNumber(app.stars)) + '</b><small>' + escapeHtml(app.lang || '—') + '</small></span></button>';
    }).join('');
    sheet.innerHTML = '<div class="st-grab" aria-hidden="true"></div>' +
      '<button type="button" class="st-round-close" data-act="close-layer" data-layer="devLayer" aria-label="关闭">' + ICONS.close + '</button>' +
      '<div class="st-sheet-heading"><h2>' + escapeHtml(owner) + '</h2><p>公开仓库 · ' + repos.length + ' 个</p></div>' +
      '<button type="button" class="st-dev-github" data-act="open-url" data-url="' + escapeAttr('https://github.com/' + owner) + '">在 GitHub 查看 ' + escapeHtml(owner) + ' ›</button>' +
      '<div class="st-dev-list">' + (rows || emptyStateHtml('📂', '没有公开仓库', '这个账号暂时没有可展示的公开项目。')) + '</div>';
  }

  function openDeveloper(owner) {
    var sheet = byId('devSheet');
    if (!sheet) return;
    runtime.devToken = (runtime.devToken || 0) + 1;
    var token = runtime.devToken;
    sheet.innerHTML = '<div class="st-grab" aria-hidden="true"></div>' +
      '<button type="button" class="st-round-close" data-act="close-layer" data-layer="devLayer" aria-label="关闭">' + ICONS.close + '</button>' +
      '<div class="st-sheet-heading"><h2>' + escapeHtml(owner) + '</h2><p>公开仓库</p></div>' +
      '<div class="st-release-loading"><span class="st-orbit"></span>正在加载开发者仓库…</div>';
    sheet.scrollTop = 0;
    openLayer('devLayer');
    Core.apiUserRepos(owner).then(function (rawList) {
      if (runtime.devToken !== token) return;
      var now = Date.now();
      var apps = (Array.isArray(rawList) ? rawList : []).map(function (raw) { return Catalog.toApplicationRecord(raw, now); });
      apps.forEach(function (app) { runtime.known.set(app.id, app); });
      renderDeveloperList(owner, apps);
    }, function (error) {
      if (runtime.devToken !== token) return;
      var info = describeReleaseFailure(error);
      sheet.innerHTML = '<div class="st-grab" aria-hidden="true"></div>' +
        '<button type="button" class="st-round-close" data-act="close-layer" data-layer="devLayer" aria-label="关闭">' + ICONS.close + '</button>' +
        '<div class="st-sheet-heading"><h2>' + escapeHtml(owner) + '</h2><p>公开仓库</p></div>' +
        '<div class="st-release-error"><div class="st-error-glyph">⚠️</div><h3>' + escapeHtml(info.title) + '</h3><p>无法加载该开发者的公开仓库。</p></div>';
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 14. Favorites, recent history and settings
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  function updateTabBadge() {
    var badge = byId('navFavBadge');
    if (!badge) return;
    var count = runtime.favoriteUpdates.size;
    if (count > 0) { badge.hidden = false; badge.textContent = count > 99 ? '99+' : String(count); }
    else { badge.hidden = true; badge.textContent = ''; }
  }

  function syncHearts(id) {
    var buttons = document.querySelectorAll('[data-act="toggle-fav"]');
    Array.prototype.forEach.call(buttons, function (button) {
      if (button.getAttribute('data-id') !== id) return;
      var on = runtime.favorites.has(id);
      button.classList.toggle('is-loved', on);
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', on ? '取消收藏' : '收藏');
    });
    updateDetailFavoriteButton(id);
  }

  function toggleFavorite(id) {
    if (!id) return;
    if (runtime.favorites.has(id)) {
      runtime.favorites.delete(id);
      runtime.favoriteUpdates.delete(id);
      showToast('已取消收藏');
    } else {
      runtime.favorites.add(id);
      showToast('已收藏');
    }
    writeJson(STORAGE_KEYS.favorites, Array.from(runtime.favorites));
    syncHearts(id);
    updateTabBadge();
    if (runtime.view === 'favorites') renderFavorites();
  }

  function hydrateFavorite(id) {
    if (runtime.hydrated.has(id)) return;
    runtime.hydrated.add(id);
    Core.apiRepo(id).then(function (raw) {
      if (!raw) return;
      var record = Catalog.toApplicationRecord(raw, Date.now());
      runtime.known.set(id, record);
      if (runtime.view === 'favorites') renderFavorites();
      if (runtime.detail.app && runtime.detail.app.id === id) {
        // If the detail sheet was opened from a placeholder, quietly refresh its identity fields.
        var d = runtime.detail;
        if (d.app.owner === 'unknown' || !d.app.stars) {
          runtime.detail.app = record;
          runtime.detail.origDesc = record.desc;
        }
      }
    }, function () {
      var current = runtime.known.get(id);
      if (current && current.desc === '正在加载仓库信息…') {
        current.desc = '暂时无法加载仓库信息，请稍后重试。';
      }
      if (runtime.view === 'favorites') renderFavorites();
    });
  }

  function renderFavorites() {
    var mount = byId('favList');
    if (!mount) return;
    var checkBtn = byId('favRefreshBtn');
    if (checkBtn) { checkBtn.textContent = runtime.favChecking ? '检查中…' : '检查更新'; checkBtn.disabled = runtime.favChecking; }
    var ids = Array.from(runtime.favorites);
    if (!ids.length) {
      mount.innerHTML = emptyStateHtml('💗', '还没有收藏', '在应用详情页点亮心形，收藏会保存在这台设备上。');
      updateTabBadge();
      return;
    }
    var apps = ids.map(function (id) {
      var existing = runtime.known.get(id);
      if (!existing) { existing = placeholderRecord(id); runtime.known.set(id, existing); }
      if (existing.desc === '正在加载仓库信息…' || runtime.known.get(id).desc === '正在加载仓库信息…') hydrateFavorite(id);
      return completeAppRecord(existing);
    });
    mount.innerHTML = apps.map(function (app) { return appCardHtml(app); }).join('');
    updateTabBadge();
  }

  function renderRecent() {
    var mount = byId('recentList');
    if (!mount) return;
    var clearBtn = byId('recentClearBtn');
    if (clearBtn) { clearBtn.hidden = runtime.recent.length === 0; }
    if (!runtime.recent.length) {
      mount.innerHTML = emptyStateHtml('🕘', '还没有最近查看', '打开任意应用的详情后，它会出现在这里。');
      return;
    }
    mount.innerHTML = runtime.recent.map(function (app) { return appCardHtml(completeAppRecord(app)); }).join('');
  }

  function clearRecentHistory() {
    runtime.recent = [];
    writeJson(STORAGE_KEYS.recent, []);
    showToast('已清空最近查看');
    if (runtime.view === 'recent') renderRecent();
    if (runtime.view === 'discover') paintDiscover();
  }

  function clearSearchHistory() {
    runtime.searchStats = { total: 0, items: [] };
    runtime.searched = [];
    writeJson(STORAGE_KEYS.searchStats, runtime.searchStats);
    writeJson(STORAGE_KEYS.searched, runtime.searched);
    showToast('已清空搜索记录');
    refreshSearch();
  }

  /** Clear regenerable browse caches: README, release info, tag/asset recognition and translated text. Keeps favorites, preferences, recent and search history. */
  function clearBrowseCache() {
    runtime.readmeCache = {};
    runtime.releasesCache = {};
    runtime.tags = { seen: {}, latest: {} };
    runtime.ipaResults = {};
    runtime.releaseCounts = {};
    runtime.platformResults = {};
    Core.translation.cache = Object.create(null);
    Core.translation.cacheDirty = false;
    writeJson(STORAGE_KEYS.readmeCache, runtime.readmeCache);
    writeJson(STORAGE_KEYS.releasesCache, runtime.releasesCache);
    writeJson(STORAGE_KEYS.tags, runtime.tags);
    writeJson(STORAGE_KEYS.ipaResults, runtime.ipaResults);
    writeJson(STORAGE_KEYS.releaseCounts, runtime.releaseCounts);
    savePlatformResults();
    writeJson(STORAGE_KEYS.trCache, {});
    showToast('已清理浏览缓存与译文缓存');
    if (runtime.view === 'discover') paintDiscover();
  }

  function roughObjectBytes(obj) {
    try { return Math.round(JSON.stringify(obj || {}).length * 2); } catch (err) { return 0; }
  }

  /** Approximate on-device footprint of all regenerable browse/translation caches. */
  function browseCacheSizeBytes() {
    var groups = [runtime.readmeCache, runtime.releasesCache, Core.translation.cache, runtime.tags, runtime.ipaResults, runtime.releaseCounts];
    return groups.reduce(function (sum, group) { return sum + roughObjectBytes(group); }, 0);
  }

  function downloadTextFile(filename, text) {
    try {
      var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var anchor = document.createElement('a');
      anchor.href = url; anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      setTimeout(function () { try { anchor.remove(); URL.revokeObjectURL(url); } catch (ignored) { /* noop */ } }, 1500);
      return true;
    } catch (err) { return false; }
  }

  function exportFavorites() {
    var ids = Array.from(runtime.favorites);
    if (!ids.length) { showToast('还没有可导出的收藏'); return; }
    var text = serializeFavorites(ids);
    if (downloadTextFile('StarScout-favorites.json', text)) showToast('已导出 ' + ids.length + ' 个收藏');
    else copyText(text).then(function () { showToast('已复制收藏 JSON'); });
  }

  function showImportPanel() {
    var sheet = byId('importSheet');
    if (!sheet) return;
    sheet.innerHTML = '<div class="st-grab" aria-hidden="true"></div>' +
      '<button type="button" class="st-round-close" data-act="close-layer" data-layer="importLayer" aria-label="关闭">' + ICONS.close + '</button>' +
      '<div class="st-sheet-heading"><h2>导入收藏</h2><p>粘贴导出的收藏 JSON（例如 ["owner/repo", ...]）</p></div>' +
      '<textarea id="importText" class="st-import-area" rows="6" spellcheck="false" placeholder="粘贴导出的收藏 JSON（例如 [&quot;owner/repo&quot;, ...]）"></textarea>' +
      '<div class="st-import-actions"><button type="button" class="st-outline" data-act="close-layer" data-layer="importLayer">取消</button>' +
      '<button type="button" class="st-btn st-btn-tint" id="importConfirmBtn" data-act="import-confirm">导入</button></div>';
    openLayer('importLayer');
  }

  function confirmImport() {
    var area = byId('importText');
    var result = parseFavorites(area ? area.value : '');
    if (!result.ok) { showToast(result.error || '导入内容无效'); return; }
    var added = 0;
    result.ids.forEach(function (id) { if (!runtime.favorites.has(id)) { runtime.favorites.add(id); added += 1; } });
    writeJson(STORAGE_KEYS.favorites, Array.from(runtime.favorites));
    closeLayer('importLayer');
    showToast('已导入 ' + added + ' 个收藏');
    if (runtime.view === 'favorites') renderFavorites();
    updateTabBadge();
  }

  async function checkFavoriteUpdates(manual) {
    if (runtime.favChecking) return;
    var ids = Array.from(runtime.favorites);
    if (!ids.length) { if (manual) showToast('还没有收藏可以检查'); return; }
    runtime.favChecking = true;
    if (runtime.view === 'favorites') renderFavorites();
    var checked = 0;
    var failed = 0;
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      var app = completeAppRecord(runtime.known.get(id) || placeholderRecord(id));
      try {
        var releases = await getReleasesForApp(app, { force: true });
        var latest = releases && releases[0];
        var tag = latest && (latest.tag_name || latest.name);
        if (tag) {
          runtime.tags.latest[id] = tag;
          if (!runtime.tags.seen[id]) runtime.tags.seen[id] = tag;
        }
        checked += 1;
      } catch (err) { failed += 1; }
    }
    writeJson(STORAGE_KEYS.tags, runtime.tags);
    writeRaw(STORAGE_KEYS.favoriteLastCheck, String(Date.now()));
    runtime.favChecking = false;
    updateFavoriteBadgesFromTags();
    updateTabBadge();
    if (runtime.view === 'favorites') renderFavorites();
    if (manual) {
      var suffix = failed ? '，' + failed + ' 个加载失败' : '';
      showToast(runtime.favoriteUpdates.size > 0 ? ('检查完成：' + runtime.favoriteUpdates.size + ' 个应用有新版本' + suffix) : ('检查完成：全部已是最新' + suffix));
    }
  }

  function openImportDialog() {
    var d = runtime.detail;
    if (!d.app) return;
    showImportPanel();
  }

  function translationCacheCount() { return Object.keys(Core.translation.cache).length; }

  function offlinePackHint() {
    var state = Core.translation.offline;
    if (state === 'installed') return '已装；在线优先，仅在线不通时兜底';
    if (state === 'needs-download') return '未下载（可选，约 154MB）；在线翻译已够快，不下也能译';
    if (state === 'unsupported') return '当前系统不支持离线引擎，只走在线翻译';
    return '正在检测可用性…';
  }

  function offlinePackControl() {
    var state = Core.translation.offline;
    if (state === 'installed') return '<span class="st-tag is-good">已安装</span>';
    if (state === 'needs-download') return '<button type="button" class="st-btn st-btn-pill" data-act="tr-prepare">下载</button>';
    if (state === 'unsupported') return '<span class="st-tag">不支持</span>';
    return '<span class="st-tag">检测中</span>';
  }

  function githubAccountCard() {
    var me = Core.ghAuth.profile();
    if (me && me.token) {
      var name = escapeHtml(me.name || me.login || 'GitHub 账号');
      var avatar = me.avatar
        ? '<img class="st-auth-avatar" src="' + escapeAttr(me.avatar) + '" alt="" width="40" height="40" referrerpolicy="no-referrer">'
        : '<span class="st-auth-avatar st-auth-avatar-fallback">' + escapeHtml((me.login || 'G').slice(0, 1).toUpperCase()) + '</span>';
      return '<div class="st-settings-card st-auth-card">' +
        '<div class="st-auth-me">' + avatar +
          '<div class="st-auth-id"><strong>' + name + '</strong><span>@' + escapeHtml(me.login || '') + ' · 已登录</span></div>' +
        '</div>' +
        '<p class="st-auth-note">接口配额已提升到 5000 次/小时；发现页多出「我的 Star」，详情页可一键 Star。</p>' +
        '<button type="button" class="st-btn st-btn-pill" data-act="gh-logout">退出登录</button>' +
      '</div>';
    }
    if (!runtime.authForm) {
      return '<div class="st-settings-card st-auth-card">' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>GitHub 登录（可选）</strong><span>不登录也能正常浏览；登录后配额 60 → 5000 次/小时，并解锁「我的 Star」与一键 Star</span></div>' +
        '<button type="button" class="st-btn st-btn-pill" data-act="gh-login-open">登录</button></div>' +
      '</div>';
    }
    return '<div class="st-settings-card st-auth-card">' +
      '<p class="st-auth-step">① 在自己的 GitHub 账号下生成一个只用于 StarScout 的访问令牌（已预选 read:user、public_repo 权限）</p>' +
      '<button type="button" class="st-btn st-btn-tint st-auth-wide" data-act="open-url" data-url="' + escapeAttr(GH_TOKEN_URL) + '">打开 GitHub 令牌页</button>' +
      '<p class="st-auth-step">② 复制生成的令牌，粘到下面</p>' +
      '<input class="st-auth-input" id="ghTokenInput" type="password" placeholder="ghp_… 或 github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="GitHub 访问令牌">' +
      '<div class="st-auth-actions">' +
        '<button type="button" class="st-btn st-btn-tint st-btn-grow" data-act="gh-login-submit"' + (runtime.authBusy ? ' disabled' : '') + '>' + (runtime.authBusy ? '校验中…' : '登录') + '</button>' +
        '<button type="button" class="st-btn st-btn-pill" data-act="gh-login-close">取消</button>' +
      '</div>' +
      '<p class="st-auth-fine">令牌只存在本机浏览器存储里，只发往 api.github.com；随时可在这里退出登录清除。</p>' +
    '</div>';
  }

  function netChannelLabel() {
    if (Core.net.gateway()) return '网关 ' + String(Core.net.gateway()).replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!Core.autoMirror()) return '仅直连';
    if (Core.preferMirror()) return '镜像 ' + String(Core.healthyMirrors()[0] || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    var cost = Number(Core.net.directCost) || 0;
    return cost ? ('直连 ' + Math.round(cost) + 'ms，卡住自动切镜像') : '直连，卡住自动切镜像';
  }

  function settingsMarkup() {    var sw = function (act, on, label) {
      return '<button type="button" class="st-switch' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' + on + '" aria-label="' + escapeAttr(label) + '" data-act="' + act + '"><span></span></button>';
    };
    var accentButtons = ACCENT_ORDER.map(function (key) {
      return '<button type="button" class="st-swatch st-swatch-' + key + (runtime.accent === key ? ' is-on' : '') + '" data-act="settings-accent" data-accent="' + key + '" aria-pressed="' + (runtime.accent === key) + '"><i></i><span>' + ACCENT_LABELS[key] + '</span></button>';
    }).join('');
    var fontButtons = [['small', '小'], ['normal', '中'], ['large', '大']].map(function (pair) {
      return '<button type="button" class="st-font-btn' + (runtime.font === pair[0] ? ' is-on' : '') + '" data-act="settings-font" data-size="' + pair[0] + '" aria-pressed="' + (runtime.font === pair[0]) + '">' + pair[1] + '</button>';
    }).join('');
    return '<div class="st-view-heading"><h1>设置</h1><p>偏好设置与关于</p></div>' +
      '<h4 class="st-group-label">GitHub 账号</h4>' +
      githubAccountCard() +
      '<h4 class="st-group-label">网络</h4>' +
      '<div class="st-settings-card">' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>请求网关（可选）</strong><span>填一个 https:// 反代前缀，GitHub 请求改走它；留空直连。网页内核用不了 host:port 形式的 HTTP 代理，填了也不会生效。</span></div><span class="st-tag' + (Core.net.gateway() ? ' is-good' : '') + '">' + (Core.net.gateway() ? '已设置' : '未设置') + '</span></div>' +
        '<div class="st-gateway-edit"><input id="gatewayInput" type="text" inputmode="url" placeholder="https://proxy.example.com/" value="' + escapeAttr(Core.net.gateway()) + '" autocomplete="off" spellcheck="false">' +
        '<button type="button" class="st-btn st-btn-pill" data-act="save-gateway">保存</button>' +
        '<button type="button" class="st-btn st-btn-pill" data-act="clear-gateway">清除</button></div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>镜像加速（自动）</strong><span>直连卡住时才换 GitHub 镜像；挂着代理直连快的时候不会绕路。当前走：' + escapeHtml(netChannelLabel()) + '</span></div>' + sw('toggle-mirror', Core.autoMirror(), '镜像加速') + '</div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>网络自检</strong><span>分别测直连与每个镜像，告诉你现在哪条路最快</span></div><button type="button" class="st-btn st-btn-pill" data-act="mirror-speedtest">测速</button></div>' +
      '</div>' +
      '<h4 class="st-group-label">外观</h4>' +
      '<div class="st-settings-card">' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>深色模式</strong><span>在深色与浅色主题之间切换</span></div>' + sw('toggle-theme', runtime.theme === 'dark', '深色模式') + '</div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>字号大小</strong><span>调整界面文字大小</span></div><div class="st-font-group">' + fontButtons + '</div></div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>强调色</strong><span>切换按钮、标签与高亮色</span></div><div class="st-swatches">' + accentButtons + '</div></div>' +
      '</div>' +
      '<h4 class="st-group-label">内容</h4>' +
      '<div class="st-settings-card">' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>自动加载项目介绍</strong><span>打开详情时自动加载 README</span></div>' + sw('toggle-autoreadme', runtime.autoReadme, '自动加载项目介绍') + '</div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>自动检查收藏更新</strong><span>打开收藏页时检查是否有新版本</span></div>' + sw('toggle-autocheck', runtime.autoCheckFavorites, '自动检查收藏更新') + '</div>' +
      '</div>' +
      '<h4 class="st-group-label">翻译</h4>' +
      '<div class="st-settings-card">' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>设备端离线包（可选）</strong><span>' + escapeHtml(offlinePackHint()) + '</span></div>' + offlinePackControl() + '</div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>翻译引擎</strong><span>微软 Edge 在线优先，不通时自动切 MyMemory / Google，最后才用离线包</span></div><span class="st-tag">' + escapeHtml(engineLabel()) + '</span></div>' +
      '</div>' +
      '<h4 class="st-group-label">数据</h4>' +
      '<div class="st-settings-card">' +
      (shellNative() && shellNative().canInstall() ? installedRowsHtml() : '') +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>清理浏览缓存</strong><span>清除 README、版本信息与译文等可重新加载缓存 · 已占用 ' + escapeHtml(Catalog.readableBytes(browseCacheSizeBytes())) + '</span></div><button type="button" class="st-btn st-btn-pill" data-act="clear-browse-cache">清理</button></div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>清空最近查看</strong><span>清除「最近查看」记录</span></div><button type="button" class="st-btn st-btn-pill" data-act="clear-recent">清空</button></div>' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>清空搜索记录</strong><span>清除搜索统计与历史词</span></div><button type="button" class="st-btn st-btn-pill" data-act="clear-search-history">清空</button></div>' +
      '</div>' +
      '<h4 class="st-group-label">更新</h4>' +
      '<div class="st-settings-card">' +
        '<div class="st-setting-row"><div class="st-setting-info"><strong>当前版本</strong><span>' + escapeHtml(Catalog.RELEASE.label) + '</span></div>' +
        '<button type="button" class="st-btn st-btn-pill" data-act="check-update"' + (runtime.update.checking ? ' disabled' : '') + '>' + (runtime.update.checking ? '检查中…' : '检查更新') + '</button></div>' +
        updateSettingHint() +
      '</div>' +
      '<h4 class="st-group-label">关于</h4>' +
      '<div class="st-about-card"><img src="icons/icon-152.png" alt="StarScout 星空猫图标" width="66" height="66">' +
        '<div class="st-about-copy"><strong>StarScout</strong><em>' + escapeHtml(Catalog.RELEASE.label) + '</em>' +
        '<p>一款只读的开源应用浏览工具，帮你发现 GitHub 上的优质开源项目。</p><small>Clean-Room 全新实现 · MIT License</small></div>' +
      '</div>';
  }

  // 设置页里唯一一条讲「这台设备上装了什么」的行：只在安卓壳里出现。
  function installedRowsHtml() {
    var api = shellNative();
    if (!api || !api.canInstall()) return '';
    var info = api.summary ? api.summary() : { installed: 0, mapped: 0, updatable: 0 };
    var detail = info.installed
      ? '本机已装 ' + info.installed + ' 个应用 · 已绑定 ' + info.mapped + ' 个 · ' + (info.updatable ? info.updatable + ' 个可更新' : '暂无更新')
      : '还没读到已装应用列表';
    return '<div class="st-setting-row"><div class="st-setting-info"><strong>已装应用与更新</strong><span>' + escapeHtml(detail) + '</span></div>' +
      '<button type="button" class="st-btn st-btn-pill" data-act="check-updates">检查更新</button></div>';
  }

  function renderSettings() {
    var mount = byId('settingsMount');
    if (mount) mount.innerHTML = settingsMarkup();
  }

  // ── In-app update controller: cached check, silent auto-prompt, centered modal ──
  function todayStamp() {
    var d = new Date();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + mm + '-' + dd;
  }

  function readUpdateCache() {
    var cached = readJson(STORAGE_KEYS.updateCache, null);
    if (!cached || !cached.checkedAt) return null;
    if (Core.net.now() - Number(cached.checkedAt) > UPDATE_CACHE_TTL_MS) return null;
    return cached;
  }

  function writeUpdateCache(result) { writeJson(STORAGE_KEYS.updateCache, { checkedAt: Core.net.now(), result: result }); }

  function updateSettingHint() {
    if (runtime.update.checking) return '';
    var res = runtime.update.result;
    if (res && res.hasUpdate) {
      return '<div class="st-setting-row st-update-hint"><div class="st-setting-info"><strong>发现新版本 ' + escapeHtml(res.latestVersion) + '</strong><span>请在 App 外准备好网络与侧载环境后再前往下载</span></div></div>';
    }
    if (res && !res.hasUpdate) {
      var localVer = Catalog.RELEASE.version;
      var remoteVer = res.latestVersion ? (' · 远端 ' + res.latestVersion) : '';
      var latestLabel = res.reason === 'latest'
        ? ('当前已是最新版本（本地 ' + localVer + remoteVer + '）')
        : '检查完成，暂无更新';
      return '<div class="st-setting-row"><div class="st-setting-info"><span>' + escapeHtml(latestLabel) + '</span></div></div>';
    }
    return '';
  }

  function maybeAutoPrompt(result) {
    if (!result || !result.hasUpdate) return;
    if (runtime.update.dismissedDay === todayStamp()) return;
    openUpdateSheet(result);
  }

  function runUpdateCheck(opts) {
    var opt = opts || {};
    var silent = !!opt.silent;
    if (runtime.update.checking) return Promise.resolve(runtime.update.result);
    // 手动强制复查：同时清空会话内的响应内存缓存与镜像选择缓存，确保重新发请求、重选可用镜像。
    if (opt.force) {
      try { Core.ghMemo.clear(); } catch (err) { /* noop */ }
      try { Core.resetMirror(); } catch (err) { /* noop */ }
    }
    var cached = readUpdateCache();
    if (!opt.force && cached) {
      runtime.update.result = cached.result;
      if (silent) maybeAutoPrompt(cached.result);
      else renderSettings();
      return Promise.resolve(cached.result);
    }
    runtime.update.checking = true;
    if (!silent) renderSettings();
    return Core.checkForUpdate({ installed: { version: Catalog.RELEASE.version, build: Catalog.RELEASE.build } }).then(function (result) {
      runtime.update.checking = false;
      runtime.update.result = result;
      writeUpdateCache(result);
      if (!silent) {
        renderSettings();
        if (result && result.hasUpdate) openUpdateSheet(result);
        else showToast(result && result.reason === 'latest' ? '当前已是最新版本' : '检查完成，暂无更新');
      } else {
        maybeAutoPrompt(result);
      }
      return result;
    }, function () {
      runtime.update.checking = false;
      if (!silent) { renderSettings(); showToast('检查更新失败：网络或接口限流，请稍后再试'); }
      return null;
    });
  }

  function openUpdateSheet(result) {
    runtime.update.result = result;
    var mount = byId('updateSheet');
    if (!mount) return;
    var versionLine = '新版本 ' + escapeHtml(result.latestVersion) + (result.latestBuild ? '（Build ' + result.latestBuild + '）' : '');
    var assetLine = result.asset && result.asset.name ? '<div class="st-update-asset">安装包：' + escapeHtml(result.asset.name) + '</div>' : '';
    var bodyHtml = result.body ? '<div class="st-prose st-prose-release st-update-body">' + Core.renderMarkdown(result.body, { base: result.releaseUrl }) + '</div>' : '';
    mount.innerHTML =
      '<div class="st-sheet-head"><strong>发现新版本</strong><button type="button" class="st-icon-btn" data-act="update-dismiss" aria-label="关闭">' + ICONS.close + '</button></div>' +
      '<div class="st-update-banner">更新前请先在 App 外连接好所需网络与侧载环境；本 App 不会自动连接网络、也不会自动安装应用。</div>' +
      '<div class="st-update-version">' + versionLine + '</div>' +
      assetLine + bodyHtml +
      '<div class="st-update-actions">' +
        '<button type="button" class="st-btn st-btn-pill" data-act="update-open">原链接下载</button>' +
        '<button type="button" class="st-outline st-outline-accent" data-act="update-mirror">镜像下载</button>' +
        '<button type="button" class="st-outline" data-act="update-dismiss">稍后再说</button>' +
      '</div>';
    openLayer('updateLayer');
  }

  function openUpdateDownload() {
    var res = runtime.update.result;
    if (!res) return;
    var direct = res.asset && res.asset.url ? res.asset.url : '';
    if (direct) { launchOutsideBrowser(direct); } else { launchOutsideBrowser(res.releaseUrl); }
  }

  function openUpdateMirror() {
    var res = runtime.update.result;
    if (!res) return;
    var direct = res.asset && res.asset.url ? res.asset.url : '';
    if (direct) { fetchViaSelectedMirror(direct); } else { launchOutsideBrowser(res.releaseUrl); }
  }

  function dismissUpdate() {
    runtime.update.dismissedDay = todayStamp();
    writeRaw(STORAGE_KEYS.updateDismissed, runtime.update.dismissedDay);
    closeLayer('updateLayer');
  }

  function persistPreference(key, value) { writeRaw(key, value); }

  function toggleTheme() {
    runtime.theme = runtime.theme === 'dark' ? 'light' : 'dark';
    persistPreference(STORAGE_KEYS.theme, runtime.theme);
    applyPreferences();
    showToast(runtime.theme === 'light' ? '浅色模式' : '深色模式');
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
  }

  function cycleAccent() {
    var idx = ACCENT_ORDER.indexOf(runtime.accent);
    runtime.accent = ACCENT_ORDER[(idx + 1) % ACCENT_ORDER.length];
    persistPreference(STORAGE_KEYS.accent, runtime.accent);
    applyPreferences();
    showToast('强调色 · ' + ACCENT_LABELS[runtime.accent]);
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
  }

  function chooseAccent(key) {
    if (ACCENT_ORDER.indexOf(key) === -1) return;
    runtime.accent = key;
    persistPreference(STORAGE_KEYS.accent, key);
    applyPreferences();
    showToast('强调色 · ' + ACCENT_LABELS[key]);
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
  }

  function chooseFont(size) {
    if (FONT_ORDER.indexOf(size) === -1) return;
    runtime.font = size;
    persistPreference(STORAGE_KEYS.font, size);
    applyPreferences();
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
  }

  function toggleAutoReadme() {
    runtime.autoReadme = !runtime.autoReadme;
    persistPreference(STORAGE_KEYS.autoReadme, runtime.autoReadme ? '1' : '0');
    showToast(runtime.autoReadme ? '已开启自动加载项目介绍' : '已关闭自动加载项目介绍');
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
  }

  function toggleAutoCheckFavorites() {
    runtime.autoCheckFavorites = !runtime.autoCheckFavorites;
    persistPreference(STORAGE_KEYS.autoCheckFavorites, runtime.autoCheckFavorites ? '1' : '0');
    showToast(runtime.autoCheckFavorites ? '已开启自动检查收藏更新' : '已关闭自动检查收藏更新');
    if (uiReady() && runtime && runtime.view === 'settings') renderSettings();
    if (runtime.autoCheckFavorites && runtime.view === 'favorites') checkFavoriteUpdates(false);
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  // 15. Navigation, actions, events and startup
  // ─────────────────────────────────────────────────────────────────────────────────────────────
  var VIEW_IDS = { discover: 'viewDiscover', favorites: 'viewFavorites', recent: 'viewRecent', settings: 'viewSettings' };

  function switchView(name) {
    if (!VIEW_IDS[name]) return;
    runtime.view = name;
    // 分栏模式下切换导航时收起右侧详情面板，避免旧详情残留在右栏。
    if (typeof window.matchMedia === 'function' && window.matchMedia(SPLIT_MEDIA).matches) {
      closeLayer('detailLayer');
    }
    Object.keys(VIEW_IDS).forEach(function (key) {
      var section = byId(VIEW_IDS[key]);
      if (section) section.classList.toggle('is-on', key === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'), function (button) {
      var active = button.getAttribute('data-nav') === name;
      button.classList.toggle('is-on', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    scrollStageToTop(false);
    if (name === 'discover') {
      paintSourceBadge();
      paintDiscover();
      if (!runtime.discovery[runtime.feedKind] && !runtime.feedLoading[runtime.feedKind]) loadDiscovery(runtime.feedKind, false);
    } else if (name === 'favorites') {
      renderFavorites();
      if (runtime.autoCheckFavorites && runtime.favorites.size > 0) {
        var last = Number(readRaw(STORAGE_KEYS.favoriteLastCheck)) || 0;
        if (!last || Date.now() - last > 5 * 60 * 1000) setTimeout(function () { checkFavoriteUpdates(false); }, 60);
      }
    } else if (name === 'recent') renderRecent();
    else if (name === 'settings') renderSettings();
  }

  function dismissDetail() {
    closeLayer('detailLayer');
    runtime.detail.token += 1;
    runtime.detail.translating = false;
    if (runtime.view === 'discover') paintDiscover();
    else if (runtime.view === 'recent') renderRecent();
    else if (runtime.view === 'favorites') renderFavorites();
  }

  function shareCurrent() {
    var app = runtime.detail.app;
    if (!app) return;
    var url = githubUrlFor(app);
    var payload = { title: 'StarScout · ' + app.name, text: (app.desc || app.about || '') + '\n' + url, url: url };
    if (globalScope.navigator && typeof globalScope.navigator.share === 'function') {
      globalScope.navigator.share(payload).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copyText(url).then(function (ok) { showToast(ok ? '已复制链接' : '分享不可用'); });
      });
      return;
    }
    copyText(url).then(function (ok) { showToast(ok ? '已复制链接' : '分享不可用'); });
  }

  function composeDoubaoMessage(app) {
    return '请帮我看看这个 GitHub 开源项目：\n' +
      '项目：' + app.name + '（' + app.id + '）\n' +
      '简介：' + (app.desc || app.about || '') + '\n' +
      '链接：' + githubUrlFor(app) + '\n' +
      '请用中文介绍它的主要功能、适用场景和安装方式。';
  }

  function attachSwipeClose(sheet, onClosed) {
    if (!sheet) return;
    var origin = null;
    var axis = null;
    var offset = 0;
    sheet.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (ev.target.closest && ev.target.closest('button,input,textarea,select,a')) return;
      origin = { x: ev.clientX, y: ev.clientY };
      axis = null; offset = 0;
    });
    sheet.addEventListener('pointermove', function (ev) {
      if (!origin) return;
      var dx = ev.clientX - origin.x;
      var dy = ev.clientY - origin.y;
      if (!axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      }
      if (axis === 'x') { offset = dx; sheet.style.transform = 'translateX(' + dx + 'px)'; }
      else if (Math.abs(dy) > 14) { origin = null; axis = null; offset = 0; sheet.style.removeProperty('transform'); }
    });
    function finish() {
      if (!origin) return;
      var dx = offset;
      var shouldClose = axis === 'x' && Math.abs(dx) > 70;
      origin = null; axis = null; offset = 0;
      sheet.style.removeProperty('transform');
      if (shouldClose) onClosed();
    }
    sheet.addEventListener('pointerup', finish);
    sheet.addEventListener('pointercancel', finish);
    sheet.addEventListener('pointerleave', function () { if (origin) finish(); });
  }

  function onDocumentClick(ev) {
    var target = ev.target;
    if (target && target.classList && target.classList.contains('st-layer')) {
      var layerId = target.id;
      if (layerId === 'detailLayer') dismissDetail();
      else if (layerId === 'updateLayer') dismissUpdate();
      else closeLayer(layerId);
      return;
    }
    var hit = target && target.closest ? target.closest('[data-act]') : null;
    if (!hit) return;
    var act = hit.getAttribute('data-act');
    var id = hit.getAttribute('data-id');
    var s = runtime.search;
    switch (act) {
      case 'nav': switchView(hit.getAttribute('data-nav')); break;
      case 'toggle-theme': toggleTheme(); break;
      case 'cycle-accent': cycleAccent(); break;
      case 'jump-search':
        openSearchDrawer();
        break;
      case 'scroll-top': scrollStageToTop(true); break;
      case 'dismiss-onboard':
      case 'dismiss-welcome':
        dismissWelcome();
        break;
      case 'feed-kind':
        var kind = hit.getAttribute('data-kind');
        if (kind === runtime.feedKind) break;
        runtime.feedKind = kind;
        runtime.feedShown[kind] = FEED_PAGE_SIZE;
        if (runtime.feedSource && runtime.feedSource[kind]) runtime.source = runtime.feedSource[kind];
        paintSourceBadge();
        paintDiscover();
        loadDiscovery(kind, false);
        break;
      case 'layout-toggle':
        runtime.layout = runtime.layout === 'grid' ? 'list' : 'grid';
        persistPreference(STORAGE_KEYS.layout, runtime.layout);
        paintDiscover();
        break;
      case 'discover-category':
        runtime.discoverCategory = hit.getAttribute('data-key') || 'all';
        // A new chip is a new screenful: start it at page one instead of inheriting the
        // previous category's expanded window.
        runtime.feedShown[runtime.feedKind] = FEED_PAGE_SIZE;
        paintDiscover();
        break;
      case 'feed-more': loadMoreFeed(); break;
      case 'open-search': openSearchDrawer(); break;
      case 'search-type': {
        var typeKey = hit.getAttribute('data-key');
        if (!typeKey) break;
        if (s.types.has(typeKey)) s.types.delete(typeKey);
        else if (s.types.size >= 3) { showToast('类型最多选 3 个'); break; }
        else s.types.add(typeKey);
        persistFilters();
        renderSearch();
        scheduleFilterSearch();
        break;
      }
      case 'search-platform':
        var platKey = hit.getAttribute('data-platform');
        if (!platKey) break;
        if (s.platforms.has(platKey)) s.platforms.delete(platKey);
        else s.platforms.add(platKey);
        renderSearch();
        if (s.platforms.size) {
          // Checking needs candidates. With none loaded yet, the chips first pull a live
          // pool and the release check starts as soon as it lands.
          if (Array.isArray(s.pool) && s.pool.length) verifyPlatforms(12);
          else scheduleFilterSearch();
        }
        break;
      case 'verify-platforms': verifyPlatforms(); break;
      case 'search-time': {
        var sDays = Number(hit.getAttribute('data-days')) || 0;
        if (Number(s.timeWindowDays) === sDays) break;
        s.timeWindowDays = sDays;
        s.windowMode = windowModeFor(sDays);
        // 天 = still active today, ranked by stars. 周 / 月 = born inside the window, ranked
        // by star speed (the only growth signal GitHub exposes). 年 = born this year,
        // ranked by stars, because a year of "per-day since creation" flattens into stars.
        s.sortKey = sDays === 1 ? 'stars' : (sDays >= 365 ? 'stars' : (sDays > 1 ? 'velocity' : s.sortKey));
        persistFilters();
        renderSearch();
        scheduleFilterSearch();
        break;
      }
      case 'search-stars': {
        var minStars = Number(hit.getAttribute('data-min')) || 0;
        s.starMin = Number(s.starMin) === minStars ? 0 : minStars;
        persistFilters();
        renderSearch();
        scheduleFilterSearch();
        break;
      }
      case 'search-more': loadMoreSearch(); break;
      case 'drop-suggestion': dropSearchQuery(hit.getAttribute('data-q') || ''); break;
      case 'clear-suggestions': clearSearchSuggestions(); break;
      case 'open-detail': openDetail(id); break;
      case 'toggle-fav': toggleFavorite(id); break;
      case 'open-url': launchOutsideBrowser(hit.getAttribute('data-url')); break;
      case 'mirror-url': fetchViaSelectedMirror(hit.getAttribute('data-url')); break;
      case 'clear-browse-cache': clearBrowseCache(); break;
      case 'check-updates': {
        var shellApi = shellNative();
        if (!shellApi || !shellApi.canInstall()) break;
        showToast('正在检查已装应用的新版本…');
        shellApi.checkUpdates({ force: true, releases: function (id) { return Core.apiReleases(id); } }).then(function () {
          renderSettings();
          paintDiscover();
          var info = shellApi.summary();
          showToast(info.updatable ? info.updatable + ' 个应用可更新' : '已装应用都是最新版本');
        });
        break;
      }
      case 'toggle-mirror': {
        var mirrorOn = !Core.autoMirror();
        Core.setAutoMirror(mirrorOn);
        renderSettings();
        showToast(mirrorOn ? '已开启镜像加速：直连卡住时自动切换' : '已关闭镜像加速：只走直连');
        break;
      }
      case 'mirror-speedtest': {
        showToast('正在测速：直连与镜像…');
        var probes = [''].concat(Core.mirrorOptions());
        Promise.all(probes.map(function (prefix) {
          var target = prefix ? Core.mirrorLink(prefix, INDEX_URL) : INDEX_URL;
          var startedAt = Core.net.now();
          var settle = function (ok) {
            var cost = Core.net.now() - startedAt;
            if (prefix) Core.noteMirror(prefix, ok, cost); else Core.noteDirect(ok, cost);
            return { label: prefix || '直连', ok: ok, cost: cost };
          };
          return fetchWithTimeout(target, { method: 'GET', cache: 'no-store' }, 6000)
            .then(function (res) { return settle(responseIsOk(res)); }, function () { return settle(false); });
        })).then(function (rows) {
          renderSettings();
          var best = null;
          rows.forEach(function (row) { if (row.ok && (!best || row.cost < best.cost)) best = row; });
          showToast(best
            ? ('最快通道：' + String(best.label).replace(/^https?:\/\//, '').replace(/\/+$/, '') + '（' + Math.round(best.cost) + 'ms）')
            : '两种通道都不通，检查网络后重试');
        });
        break;
      }
      case 'save-gateway': {
        var gi = byId('gatewayInput');
        var gv = gi ? String(gi.value || '').trim() : '';
        if (gv && !/^https?:\/\//i.test(gv)) { showToast('网关要填 https:// 开头的地址'); break; }
        Core.net.setGateway(gv);
        renderSettings();
        showToast(gv ? '已保存网关，之后走 ' + gv : '已清除网关，恢复直连');
        break;
      }
      case 'clear-gateway': Core.net.setGateway(''); renderSettings(); showToast('已清除网关，恢复直连'); break;
      case 'clear-recent': clearRecentHistory(); break;
      case 'cycle-sort': {
        var order = ['relevance', 'velocity', 'stars', 'updated', 'name'];
        var at = order.indexOf(s.sortKey);
        applySearchSort(order[(at + 1) % order.length]);
        showToast('排序：' + sortLabelOf(s.sortKey));
        break;
      }
      case 'search-sort':
        applySearchSort(nextSortKey(s.sortKey, hit.getAttribute('data-sort')));
        break;
      case 'search-flag':
        var flag = hit.getAttribute('data-flag');
        if (flag === 'seen') s.hideSeen = !s.hideSeen;
        renderSearch();
        break;
      case 'search-reset':
        s.categories.clear(); s.types.clear(); s.platforms.clear(); s.platformMode = 'verified';
        s.sortKey = 'relevance'; s.platform = 'all';
        s.requireRelease = false; s.requireIpa = false; s.hideSeen = false;
        s.timeWindowDays = 0; s.windowMode = 'pushed'; s.starMin = 0;
        persistFilters();
        searchByFiltersOnly();
        break;
      case 'search-clear-query':
        // The platform board is the whole point of the chips: dropping the keyword keeps
        // the platform selection and shows the full verified list instead of an empty page.
        onSearchInput('');
        syncSearchInput();
        break;
      case 'submit-search':
        var typed = byId('qInput') ? byId('qInput').value.trim() : '';
        s.query = typed;
        executeOnlineSearch(typed, true);
        break;
      case 'clear-query':
        s.query = '';
        var input = byId('qInput'); if (input) { input.value = ''; input.focus(); }
        onSearchInput('');
        break;
      case 'use-suggestion':
        var word = hit.getAttribute('data-q') || '';
        s.query = word;
        syncSearchInput();
        executeOnlineSearch(word, true);
        break;
      case 'close-detail': dismissDetail(); break;
      case 'close-layer': closeLayer(hit.getAttribute('data-layer') || 'importLayer'); break;
      case 'check-update': runUpdateCheck({ force: true }); break;
      case 'update-open': openUpdateDownload(); break;
      case 'update-mirror': openUpdateMirror(); break;
      case 'update-dismiss': dismissUpdate(); break;
      case 'open-developer': openDeveloper(hit.getAttribute('data-owner')); break;
      case 'translate-detail': onTranslateDetail(); break;
      case 'open-releases': openReleasesSheet(runtime.detail.app, { force: false }); break;
      case 'releases-retry': openReleasesSheet(runtime.detail.app, { force: true }); break;
      case 'toggle-release':
        var article = hit.closest('.st-release');
        if (article) {
          var open = article.classList.toggle('is-open');
          hit.setAttribute('aria-expanded', String(open));
        }
        break;
      case 'toggle-readme':
        runtime.detail.readmeExpanded = !runtime.detail.readmeExpanded;
        var prose = byId('readmeContent');
        if (prose) prose.classList.toggle('is-collapsed', !runtime.detail.readmeExpanded);
        hit.textContent = runtime.detail.readmeExpanded ? '收起 ▴' : '展开全文 ▾';
        break;
      case 'readme-load':
        if (runtime.detail.app) fetchReadmeForDetail(runtime.detail.app, runtime.detail.token, true);
        break;
      case 'doubao':
        if (runtime.detail.app) { copyText(composeDoubaoMessage(runtime.detail.app)); launchDoubao(composeDoubaoMessage(runtime.detail.app)); }
        break;
      case 'copy-link':
        if (runtime.detail.app) copyText(githubUrlFor(runtime.detail.app)).then(function (ok) { showToast(ok ? '已复制链接' : '复制失败'); });
        break;
      case 'share-app': shareCurrent(); break;
      case 'open-from-developer':
        closeLayer('devLayer');
        openDetail(id);
        break;
      case 'fav-check': checkFavoriteUpdates(true); break;
      case 'fav-export': exportFavorites(); break;
      case 'fav-import-open': openImportDialog(); break;
      case 'import-confirm': confirmImport(); break;
      case 'clear-search-history': clearSearchHistory(); break;
      case 'tr-prepare': prepareOfflinePack(); break;
      case 'tr-pack-dismiss':
        runtime.detail.packPrompt = false; renderPackPrompt();
        break;
      case 'tr-pack-download': {
        var packD = runtime.detail;
        prepareOfflinePack().then(function (ok) {
          if (packD.token !== runtime.detail.token) return;
          if (ok) { runtime.detail.packPrompt = false; renderPackPrompt(); onTranslateDetail(); }
          else showToast('语言包未能下载，可稍后在设置里重试');
        });
        break;
      }
      case 'tr-clear-cache': clearTranslationCache(); break;
      case 'gh-login-open':
        runtime.authForm = true; renderSettings();
        break;
      case 'gh-login-close':
        runtime.authForm = false; renderSettings();
        break;
      case 'gh-login-submit': {
        var tokenField = byId('ghTokenInput');
        var tokenValue = tokenField ? tokenField.value : '';
        if (!String(tokenValue || '').trim()) { showToast('先把令牌粘进来'); break; }
        runtime.authBusy = true; renderSettings();
        Core.ghAuth.login(tokenValue).then(function (me) {
          runtime.authBusy = false; runtime.authForm = false;
          resetStarredFeed();
          renderSettings();
          showToast('已登录 @' + String((me && me.login) || 'GitHub'));
          if (runtime.feedKind === 'starred') refreshFeed();
          paintDiscover();
        }, function (err) {
          runtime.authBusy = false; renderSettings();
          var again = byId('ghTokenInput');
          if (again) again.value = tokenValue;
          showToast(String((err && err.message) || '登录失败，请检查令牌'));
        });
        break;
      }
      case 'gh-logout':
        Core.ghAuth.logout();
        runtime.authForm = false;
        resetStarredFeed();
        if (runtime.feedKind === 'starred') {
          runtime.feedKind = 'hot';
          runtime.feedShown.hot = FEED_PAGE_SIZE;
        }
        renderSettings();
        paintDiscover();
        showToast('已退出登录，浏览不受影响');
        break;
      case 'toggle-star': toggleDetailStar(); break;
      case 'settings-accent': chooseAccent(hit.getAttribute('data-accent')); break;      case 'settings-font': chooseFont(hit.getAttribute('data-size')); break;
      case 'toggle-autoreadme': toggleAutoReadme(); break;
      case 'toggle-autocheck': toggleAutoCheckFavorites(); break;
      default: break;
    }
  }

  function onDocumentInput(ev) {
    if (!ev.target) return;
    if (ev.target.id === 'qInput') {
      onSearchInput(ev.target.value);
    }
  }

  function onDocumentKeydown(ev) {
    if (ev.key === 'Enter' && ev.target && ev.target.id === 'qInput') {
      ev.preventDefault();
      var typed = ev.target.value.trim();
      runtime.search.query = typed;
      executeOnlineSearch(typed, true);
    } else if (ev.key === 'Escape') {
      var openLayers = Array.prototype.slice.call(document.querySelectorAll('.st-layer.is-open'));
      if (!openLayers.length) return;
      var top = openLayers[openLayers.length - 1];
      if (top.id === 'detailLayer') dismissDetail(); else closeLayer(top.id);
    }
  }

  function bindWindowAndLists() {
    var favList = byId('favList');
    if (favList) {
      var timer = null;
      var startPoint = null;
      var cancelHold = function () { if (timer) { clearTimeout(timer); timer = null; } startPoint = null; };
      favList.addEventListener('pointerdown', function (ev) {
        if (ev.target.closest && ev.target.closest('button')) return;
        var card = ev.target.closest ? ev.target.closest('.st-app[data-card-id]') : null;
        if (!card) return;
        var idToRemove = card.getAttribute('data-card-id');
        startPoint = { x: ev.clientX, y: ev.clientY };
        timer = setTimeout(function () {
          timer = null;
          if (runtime.favorites.has(idToRemove)) {
            runtime.favorites.delete(idToRemove);
            runtime.favoriteUpdates.delete(idToRemove);
            writeJson(STORAGE_KEYS.favorites, Array.from(runtime.favorites));
            updateTabBadge();
            showToast('已取消收藏');
            renderFavorites();
          }
        }, 560);
      });
      favList.addEventListener('pointermove', function (ev) {
        if (startPoint && (Math.abs(ev.clientX - startPoint.x) > 10 || Math.abs(ev.clientY - startPoint.y) > 10)) cancelHold();
      });
      favList.addEventListener('pointerup', cancelHold);
      favList.addEventListener('pointercancel', cancelHold);
      favList.addEventListener('pointerleave', cancelHold);
    }
    function syncFab() {
      var fab = byId('fabTop');
      if (fab) fab.classList.toggle('is-visible', currentScrollTop() > 320);
    }
    globalScope.addEventListener('scroll', syncFab, {passive:true});
    // Search pages on demand: reaching the bottom of the drawer pulls the next 50.
    var searchScrollEl = byId('searchScroll');
    if (searchScrollEl) {
      searchScrollEl.addEventListener('scroll', function () {
        var s = runtime.search;
        if (!s.stream || s.loading || s.moreLoading) return;
        var remaining = searchScrollEl.scrollHeight - searchScrollEl.scrollTop - searchScrollEl.clientHeight;
        if (remaining < 480) pumpSearchMore();
      }, { passive: true });
    }
    var stageEl = byId('stage');
    if (stageEl) stageEl.addEventListener('scroll', syncFab, {passive:true});
    var sheets = document.querySelectorAll('.st-sheet');
    Array.prototype.forEach.call(sheets, function (sheet) {
      sheet.addEventListener('scroll', syncFab, {passive:true});
    });
  }

  function boot() {
    loadPersistentState();
    IndexStore.restore();
    applyPreferences();
    loadTranslationCache();
    requestTranslationStatus();
    paintSourceBadge();
    updateTabBadge();
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('input', onDocumentInput);
    document.addEventListener('keydown', onDocumentKeydown);
    bindWindowAndLists();
    attachSwipeClose(byId('detailSheet'), dismissDetail);
    attachSwipeClose(byId('releaseSheet'), function () { closeLayer('releaseLayer'); });
    attachSwipeClose(byId('devSheet'), function () { closeLayer('devLayer'); });
    attachSwipeClose(byId('importSheet'), function () { closeLayer('importLayer'); });
    attachSwipeClose(byId('searchSheet'), function () { closeLayer('searchLayer'); });
    paintDiscover();
    renderSettings();
    syncSearchInput();
    renderSearch();
    loadDiscovery('hot', false);
    // 任何一次重绘后自动补扫头像，不必在十几个渲染函数里逐个插桩。
    if (typeof MutationObserver !== 'undefined') {
      var avatarScanQueued = false;
      new MutationObserver(function () {
        if (avatarScanQueued) return;
        avatarScanQueued = true;
        setTimeout(function () { avatarScanQueued = false; scanAvatars(); }, 50);
      }).observe(document.body, { childList: true, subtree: true });
    } else {
      scanAvatars();
    }
    // 原生壳能力：装完之后立刻能回报包名，下次打开就有「已安装 / 可更新」。
    if (shellNative()) {
      shellNative().bind({
        releases: function (id) { return Core.apiReleases(id); },
        onInstalled: function () { renderSettings(); paintDiscover(); }
      });
      shellNative().syncInstalled();
    }
    // 首屏三条路：内存里已恢复的索引 → 包里那份 index.json → 后台刷新。
    IndexStore.bootstrap().then(function (ok) {
      if (ok && runtime.view === 'discover') { loadDiscovery(runtime.feedKind || 'hot', false); paintDiscover(); }
      if (!ok) return null;
      paintSourceBadge();
      return null;
    }).then(function () {
      return IndexStore.load();
    }).then(function (ok) {
      if (!ok) return;
      paintSourceBadge();
      runtime.feedSource = {};
      runtime.discoveryMeta = {};
      runtime.discovery = { hot: null, fresh: null, updated: null, rising: null };
      if (runtime.view === 'discover') { loadDiscovery(runtime.feedKind || 'hot', false); paintDiscover(); }
      if (runtime.view === 'search') { refreshSearch(); }
    });
    runUpdateCheck({ silent: true });
    // 空闲探一次翻译通道：探到 MyMemory 被限流就先记住，详情页第一段就不用白等一次 429。
    setTimeout(function () {
      try { Core.probeTranslationChannel(); } catch (ignored) { /* noop */ }
    }, 1500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
