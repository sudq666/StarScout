/* StarScout TV 版 —— 独立前端。
 * 数据来自 data.js 的离线目录 StarScoutData；不依赖手机端 app.js。
 * 包含：五屏渲染、本地偏好（收藏/最近/布局/主题/配色/字号/代理）、遥控器 D-pad 焦点层。
 * 键位：↑↓←→ 方向，Enter/Space 为 OK，Escape 逐层返回；输入框聚焦时不拦截。 */
(function () {
  'use strict';

  var D = window.StarScoutData || {};
  var byId = function (id) { return document.getElementById(id); };

  /* ── 数据整理 ─────────────────────────────────────────────────────────── */
  // 平台关键词信号（与手机版口径一致）：从名称/仓库/简介/话题推断可运行平台
  function platformSignals(raw) {
    var text = [raw.name, raw.repo, raw.desc, raw.about, (raw.topics || []).join(' '), raw.lang].join(' ').toLowerCase();
    var sig = { android: 0, ios: 0, macos: 0, windows: 0, linux: 0 };
    if (/\b(android|apk|apks|aab)\b/.test(text)) sig.android = 1;
    if (/\b(ios|iphone|ipad|ipados|ipa)\b/.test(text)) sig.ios = 1;
    if (/\b(macos|osx|darwin|dmg|pkg)\b/.test(text)) sig.macos = 1;
    if (/\b(windows|win32|win64|win-x64|win-arm64|msi|msix|exe)\b/.test(text)) sig.windows = 1;
    if (/\b(linux|ubuntu|debian|fedora|appimage|deb|rpm|flatpak|snap)\b/.test(text)) sig.linux = 1;
    return sig;
  }

  function inferPlatforms(raw) {
    var set = {};
    var cross = ['Dart', 'Kotlin', 'Swift', 'Java', 'C#'];
    if (cross.indexOf(raw.lang) >= 0) { set.android = 1; set.ios = 1; }
    var sig = platformSignals(raw);
    Object.keys(sig).forEach(function (p) { if (sig[p]) set[p] = 1; });
    if (['tools', 'media', 'network', 'efficiency'].indexOf(raw.category) >= 0 && (raw.downloads || 0) > 0) {
      set.tv = 1; set.android = 1;
    }
    var hasSignal = Object.keys(sig).some(function (p) { return sig[p]; });
    if (!hasSignal && !set.android && !set.ios) set.source = 1;
    return Object.keys(set);
  }

  function normalize(raw) {
    return {
      id: raw.id, owner: raw.owner, repo: raw.repo, name: raw.name,
      category: raw.category, lang: raw.lang,
      langColor: raw.langColor || D.swatchFor(raw.lang),
      stars: raw.stars || 0, forks: raw.forks || 0, issues: raw.issues || 0,
      license: raw.license || '—', updatedHours: raw.updatedHours || 0,
      version: raw.version || 'main', desc: raw.desc || '', about: raw.about || '',
      topics: raw.topics || [], size: raw.size || '—', releases: raw.releases || 1,
      platforms: inferPlatforms(raw)
    };
  }

  var APPS = (D.SEED_CATALOG || []).map(normalize);
  var byIdMap = {};
  APPS.forEach(function (a) { byIdMap[a.id] = a; });

  /* ── 本地持久化 ────────────────────────────────────────────────────────── */
  function readStore(key, fallback) {
    try { var v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function writeStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  // 内容能力对齐手机版：可重新加载的浏览/译文缓存，持久化到 localStorage
  function loadCache(key, fallback) {
    var v = readStore(key, fallback);
    return (v && typeof v === 'object') ? v : fallback;
  }

  var state = {
    view: 'discover',
    feedKind: 'hot',
    layout: readStore('ss_layout', 'grid') === 'list' ? 'list' : 'grid',
    category: 'all',
    lang: 'all',
    sort: 'stars',
    flag: 'all',
    query: '',
    favs: readStore('ss_tv_favs', []),
    recent: readStore('ss_tv_recent', []),
    theme: document.documentElement.dataset.theme || 'dark',
    accent: document.documentElement.dataset.accent || 'blue',
    font: readStore('ss_tv_font', 'normal'),
    navStack: [],
    // 在线搜索状态
    onlineCache: {},   // id -> 在线仓库记录（详情/收藏/最近回查）
    onlineList: [],    // 最近一次在线结果（已映射为 TV 记录）
    searchSource: 'local', // local / online
    searchLoading: false,
    searchError: '',
    searchTicket: 0,
    // 发现页在线榜单缓存：hot / fresh / updated
    discovery: { hot: [], fresh: [], updated: [] },
    discoveryTicket: 0,
    categoryFallback: {}, // 分类 -> 在线兜底记录
    // ── 对齐手机版：持久化缓存与偏好 ──
    autoReadme: readStore('ss_tv_autoreadme', true) !== false,
    autoCheckFav: readStore('ss_tv_autocheckfav', false) === true,
    readmeCache: loadCache('ss_tv_readme', {}),       // id -> README markdown
    releasesCache: loadCache('ss_tv_releases', {}),   // id -> release 列表
    trCache: loadCache('ss_tv_trcache', {}),          // 翻译缓存 key -> 译文
    searchStats: loadCache('ss_tv_searchstats', { total: 0, items: [] }),
    tags: loadCache('ss_tv_tags', { seen: {}, latest: {} }),
    favChecking: false,
    hydratedFavs: {},
    // ── 1.0.9：与手机端对齐的功能面 ──
    starFeed: [],            // 「我的 Star」记录
    starLoading: false,
    starredMap: {},          // id -> 是否已 Star
    starBusy: false,
    zhCache: loadCache('ss_tv_zhreadme', {}),   // id -> 仓库自带中文说明
    zhProbe: {}
  };

  /* ── 九宫格分页：每屏 9 条（3×3），按列表 slot 独立记页 ────────────────── */
  var PAGE_SIZE = 9;
  var pageMap = {};   // slotId -> 当前页码
  var pgMap = {};     // slotId -> { pages, list }
  var SLOT_RENDER = { feedSlot: 'discover', searchResults: 'search', favList: 'favs', recentList: 'recent' };

  function resetPage(slotId) { pageMap[slotId] = 0; }
  function renderPageIndicator(el, pages, page) {
    var ind = el.parentElement && el.parentElement.querySelector('.st-page-indicator');
    if (!ind) return;
    if (pages <= 1) { ind.innerHTML = ''; return; }
    var dots = '';
    for (var i = 0; i < pages; i++) dots += '<span class="st-page-dot' + (i === page ? ' is-on' : '') + '"></span>';
    ind.innerHTML = dots;
  }
  function renderFeed(slotId, list, emptyMsg) {
    var el = byId(slotId);
    if (!el) return;
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    var page = pageMap[slotId] || 0;
    if (page > pages - 1) page = pages - 1;
    if (page < 0) page = 0;
    pageMap[slotId] = page;
    pgMap[slotId] = { pages: pages, page: page, list: list };
    var items = list.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
    el.innerHTML = items.length ? items.map(cardHtml).join('') :
      '<div class="st-empty">' + emptyMsg + '</div>';
    var ind = el.parentElement && el.parentElement.querySelector('.st-page-indicator');
    if (!ind) { ind = document.createElement('div'); ind.className = 'st-page-indicator'; el.parentElement.insertBefore(ind, el.nextSibling); }
    renderPageIndicator(el, pages, page);
  }

  /* ── 展示辅助 ──────────────────────────────────────────────────────────── */
  var TONES = ['#5b8def', '#8b6cf6', '#22a8a0', '#e58b4b', '#d9648d', '#4aa3df', '#7a6fd1'];
  function fmtStars(n) { return D.compactNumber ? D.compactNumber(n) : String(n); }
  function initial(a) { return String(a.name || a.repo || 'SS').replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 1).toUpperCase(); }
  function toneOf(i) { return TONES[i % TONES.length]; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function githubUrl(a) { return 'https://github.com/' + a.owner + '/' + a.repo; }
  function openExternal(url) {
    var target = String(url || '').trim();
    if (!target) return;
    try {
      var a = document.createElement('a');
      a.href = target; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { a.remove(); } catch (e) {} }, 800);
    } catch (e) {
      try { window.open(target, '_blank'); } catch (ignored) {}
    }
  }
  function composeDoubaoMessage(a) {
    return '请帮我看看这个 GitHub 开源项目：\n' +
      '项目：' + a.name + '（' + a.owner + '/' + a.repo + '）\n' +
      '简介：' + (a.about || a.desc || '') + '\n' +
      '链接：' + githubUrl(a) + '\n' +
      '请用中文介绍它的主要功能、适用场景和安装方式。';
  }

  var PLATFORM_CONF = {
    tv:      { label: 'Android TV', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm1.5 2v7h15V7h-15ZM9 19.5h6v1.5H9z"/></svg>' },
    android: { label: 'Android', icon: '<img src="icons/platform/android.png" alt="">' },
    windows: { label: 'Windows', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#0095c5" d="M1 1h10.2v10.2H1zM12.8 1h10.2v10.2H12.8zM1 12.8h10.2v10.2H1zM12.8 12.8h10.2v10.2H12.8z"/><path fill="#ffffff" d="M11.2 1h1.6v22h-1.6zM1 11.2h22v1.6H1z"/></svg>' },
    macos:   { label: 'macOS', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.05 12.54c-.03-2.88 2.35-4.26 2.46-4.33-1.34-1.96-3.42-2.23-4.15-2.26-1.76-.18-3.44 1.06-4.33 1.06-.89 0-2.27-1.03-3.74-1.0-1.92.03-3.69 1.12-4.68 2.84-2 3.46-.51 8.59 1.44 11.41.95 1.37 2.08 2.91 3.56 2.85 1.43-.06 1.97-.92 3.69-.92 1.72 0 2.21.92 3.71.89 1.54-.03 2.51-1.39 3.45-2.76 1.08-1.58 1.52-3.11 1.55-3.19-.03-.01-2.96-1.13-2.99-4.45ZM14.2 4.42c.78-.95 1.31-2.27 1.16-3.58-1.12.05-2.48.75-3.29 1.7-.72.83-1.35 2.16-1.18 3.45 1.25.1 2.53-.64 3.31-1.57Z"/></svg>' },
    linux:   { label: 'Linux', icon: '<img src="icons/platform/linux.png" alt="">' },
    ios:     { label: 'iOS', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.05 12.54c-.03-2.88 2.35-4.26 2.46-4.33-1.34-1.96-3.42-2.23-4.15-2.26-1.76-.18-3.44 1.06-4.33 1.06-.89 0-2.27-1.03-3.74-1.0-1.92.03-3.69 1.12-4.68 2.84-2 3.46-.51 8.59 1.44 11.41.95 1.37 2.08 2.91 3.56 2.85 1.43-.06 1.97-.92 3.69-.92 1.72 0 2.21.92 3.71.89 1.54-.03 2.51-1.39 3.45-2.76 1.08-1.58 1.52-3.11 1.55-3.19-.03-.01-2.96-1.13-2.99-4.45ZM14.2 4.42c.78-.95 1.31-2.27 1.16-3.58-1.12.05-2.48.75-3.29 1.7-.72.83-1.35 2.16-1.18 3.45 1.25.1 2.53-.64 3.31-1.57Z"/></svg>' },
    source:  { label: '源码', icon: '<img class="st-source-ico" src="icons/platform/source.png" alt="">' }
  };
  var PLATFORM_ORDER = ['tv', 'android', 'windows', 'macos', 'linux', 'ios', 'source'];

  /* ── 卡片渲染 ──────────────────────────────────────────────────────────── */
  function cardHtml(a, i) {
    var loved = state.favs.indexOf(a.id) >= 0;
    return '' +
      '<article class="st-app tv-card" tabindex="0" data-card-id="' + esc(a.id) + '">' +
        '<div class="st-app-head">' +
          '<span class="st-avatar"><span class="st-avatar-initial" style="background:' + toneOf(i) + '">' + initial(a) + '</span></span>' +
          '<div class="st-app-ident">' +
            '<h3 class="st-app-title">' + esc(a.name) + '</h3>' +
            '<div class="st-app-slug">' + esc(a.owner) + ' / ' + esc(a.repo) + '</div>' +
          '</div>' +
        '</div>' +
        '<p class="st-app-desc">' + esc(a.desc) + '</p>' +
        '<div class="st-app-metrics">' +
          '<span class="st-stat"><i class="st-lang-dot" style="background:' + a.langColor + '"></i>' + esc(a.lang) + '</span>' +
          (a.stars > 50 ? '<span class="st-stat"><span class="st-star-glyph">★</span>' + fmtStars(a.stars) + '</span>' : '') +
          '<span class="st-stat">☆ ' + fmtStars(a.forks) + '</span>' +
        '</div>' +
        '<div class="st-app-time"><span>' + D.relativeUpdate(a.updatedHours) + '</span></div>' +
      '</article>';
  }

  function chipHtml(label, key, group, active) {
    return '<button type="button" class="st-chip' + (active ? ' is-on' : '') + '" data-group="' + group + '" data-key="' + esc(key) + '">' + esc(label) + '</button>';
  }

  function renderCategoryRail(el, group, active) {
    if (!el) return;
    var html = (D.TAXONOMY || []).map(function (t) {
      return chipHtml(t.label, t.key, group, active === t.key);
    }).join('');
    el.innerHTML = html;
  }

  function renderLanguageRail(el, active) {
    if (!el) return;
    var langs = [];
    APPS.forEach(function (a) { if (a.lang && langs.indexOf(a.lang) < 0) langs.push(a.lang); });
    langs.sort();
    var html = chipHtml('所有语言', 'all', 'lang', active === 'all');
    html += langs.map(function (l) { return chipHtml(l, l, 'lang', active === l); }).join('');
    el.innerHTML = html;
  }

  function discoverRequest(kind) {
    function daysAgo(days) { return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10); }
    if (kind === 'fresh') return { query: 'created:>' + daysAgo(45) + ' stars:>10', sort: 'stars', order: 'desc' };
    if (kind === 'updated') return { query: 'pushed:>' + daysAgo(3) + ' stars:>50', sort: 'updated', order: 'desc' };
    return { query: 'stars:>50', sort: 'stars', order: 'desc' };
  }

  function discoverPool() {
    var merged = [];
    var seen = {};
    function push(list) {
      (list || []).forEach(function (a) {
        if (a && !seen[a.id]) { seen[a.id] = 1; merged.push(a); }
      });
    }
    Object.keys(state.discovery).forEach(function (k) { push(state.discovery[k] || []); });
    Object.keys(state.categoryFallback || {}).forEach(function (k) { push(state.categoryFallback[k] || []); });
    push(APPS);
    return merged;
  }

  function discoverList() {
    if (state.feedKind === 'star') {
      var mine = state.starFeed.slice();
      if (state.category !== 'all') mine = mine.filter(function (a) { return a.category === state.category; });
      // 与 GitHub 的 sort=updated 一致：最近发版的排前面
      mine.sort(function (x, y) { return x.updatedHours - y.updatedHours; });
      return mine;
    }
    var list = discoverPool().slice();
    if (state.category !== 'all') list = list.filter(function (a) { return a.category === state.category; });
    if (state.feedKind === 'fresh') list.sort(function (x, y) { return x.updatedHours - y.updatedHours; });
    // updatedHours 是「多少小时前更新」，越小越新：最近更新榜单按升序，刚刚发版的排最前
    else if (state.feedKind === 'updated') list.sort(function (x, y) { return x.updatedHours - y.updatedHours; });
    else list.sort(function (x, y) { return y.stars - x.stars; });
    return list;
  }

  function ensureCategoryFallback() {
    var key = state.category;
    if (key === 'all' || state.categoryFallback[key]) return;
    var query = D.CATEGORY_QUERIES && D.CATEGORY_QUERIES[key];
    if (!query) return;
    state.categoryFallback[key] = [];
    ghSearchRepos(query, 'stars', 'desc', 30).then(function (payload) {
      var items = payload && Array.isArray(payload.items) ? payload.items : [];
      var records = items.map(recordFromRaw);
      records.forEach(function (r) { r.category = key; state.onlineCache[r.id] = r; });
      state.categoryFallback[key] = records;
      renderDiscover();
    }, function () {
      state.categoryFallback[key] = [];
    });
  }

  function loadDiscovery(kind) {
    if (state.discovery[kind] && state.discovery[kind].length) return;
    var spec = discoverRequest(kind);
    var ticket = ++state.discoveryTicket;
    ghSearchRepos(spec.query, spec.sort, spec.order, 30).then(function (payload) {
      if (ticket !== state.discoveryTicket) return;
      var items = payload && Array.isArray(payload.items) ? payload.items : [];
      var records = items.map(recordFromRaw);
      records.forEach(function (r) { state.onlineCache[r.id] = r; });
      state.discovery[kind] = records;
      if (state.feedKind === kind) { resetPage('feedSlot'); renderDiscover(); }
    }, function () {
      if (ticket !== state.discoveryTicket) return;
      // 在线失败保留本地种子回退，不写空缓存
    });
  }

  function matchesQuery(a, q) {
    var hay = (a.name + ' ' + a.owner + ' ' + a.repo + ' ' + a.desc + ' ' + (a.topics || []).join(' ')).toLowerCase();
    return !q || hay.indexOf(q) >= 0;
  }
  function matchesFlag(a, flag) {
    if (flag === 'all') return true;
    var plats = a.platforms || [];
    if (flag === 'source') return plats.indexOf('source') >= 0;
    return plats.indexOf(flag) >= 0;
  }
  function filterApps(list) {
    var q = state.query.trim().toLowerCase();
    var out = list.filter(function (a) {
      if (state.category !== 'all' && a.category !== state.category) return false;
      if (state.lang !== 'all' && a.lang !== state.lang) return false;
      if (!matchesQuery(a, q)) return false;
      if (!matchesFlag(a, state.flag)) return false;
      return true;
    });
    if (state.sort === 'updated') out.sort(function (x, y) { return x.updatedHours - y.updatedHours; });
    else if (state.sort === 'name') out.sort(function (x, y) { return x.name.localeCompare(y.name); });
    else out.sort(function (x, y) { return y.stars - x.stars; });
    return out;
  }

  function searchList() { return filterApps(APPS); }

  /* ── 「我的 Star」榜单：登录后用，取用户 starred 列表并按最近发版排 ──────── */
  function loadStarFeed() {
    if (!ghToken()) { state.starFeed = []; renderDiscover(); return; }
    if (state.starLoading) return;
    state.starLoading = true;
    state.starFeed = [];
    resetPage('feedSlot');
    renderDiscover();
    ghMyStarred(100).then(function (rows) {
      state.starLoading = false;
      var records = rows.map(recordFromRaw).filter(Boolean);
      records.forEach(function (r) { state.onlineCache[r.id] = r; });
      state.starFeed = records;
      resetPage('feedSlot');
      renderDiscover();
    }, function (err) {
      state.starLoading = false;
      showToast((err && err.message) || '读取「我的 Star」失败');
      renderDiscover();
    });
  }

  // 登录态变化时同步「我的 Star」入口：未登录整格收起
  function renderStarSegment() {
    var btn = byId('starSegment');
    if (!btn) return;
    var on = !!ghToken();
    btn.hidden = !on;
    if (!on && state.feedKind === 'star') {
      state.feedKind = 'hot';
      var hot = byId('feedSegment').querySelector('[data-kind="hot"]');
      if (hot) { hot.classList.add('is-on'); hot.setAttribute('aria-pressed', 'true'); }
      state.starFeed = [];
    }
  }

  /* ── 详情页一键 Star：登录后才出现这一行，未登录不占位 ─────────────────── */
  function starRowHtml(app, on) {
    return '<button type="button" class="st-btn st-btn-pill st-star-action' + (on ? ' is-on' : '') +
      '" data-star-toggle="1" aria-pressed="' + on + '"' + (state.starBusy ? ' disabled' : '') + '>' +
      (on ? '★ 已 Star' : '☆ Star 这个项目') + '</button>' +
      '<span class="st-star-hint">' + (on ? '已在你 GitHub 账号的 Star 列表里' : '用你的 GitHub 账号收藏它') + '</span>';
  }

  function renderDetailStar() {
    var row = byId('detailStarRow');
    if (!row) return;
    var app = detailState.app;
    if (!app || !ghToken()) { row.hidden = true; row.innerHTML = ''; return; }
    row.hidden = false;
    row.innerHTML = starRowHtml(app, !!state.starredMap[app.id]);
    var id = app.id;
    ghStarred(id).then(function (on) {
      if (!detailState.app || detailState.app.id !== id) return;
      state.starredMap[id] = on;
      var holder = byId('detailStarRow');
      if (holder && !holder.hidden) holder.innerHTML = starRowHtml(app, on);
    });
  }

  function toggleDetailStar(btn) {
    var app = detailState.app;
    if (!app) return;
    if (!ghToken()) { showToast('先在设置里登录 GitHub'); return; }
    if (state.starBusy) return;
    var next = !state.starredMap[app.id];
    state.starBusy = true;
    if (btn) btn.disabled = true;
    ghSetStar(app.id, next).then(function () {
      state.starBusy = false;
      state.starredMap[app.id] = next;
      state.starFeed = [];
      var holder = byId('detailStarRow');
      if (holder && !holder.hidden) holder.innerHTML = starRowHtml(app, next);
      showToast(next ? '已 Star，可在「我的 Star」里找到它' : '已取消 Star');
      if (state.feedKind === 'star') loadStarFeed();
    }, function (err) {
      state.starBusy = false;
      if (btn) btn.disabled = false;
      showToast(String((err && err.message) || 'Star 操作失败'));
    });
  }

  /* ── 设置页 GitHub 账号行 + 登录浮层 ───────────────────────────────────── */
  function renderGhRow() {
    var sub = byId('ghSub');
    var tag = byId('ghTag');
    if (!sub || !tag) return;
    var p = ghProfile();
    if (p && p.token) {
      sub.textContent = (p.login || p.name || '已登录') + ' · 配额 5000 次/小时，已解锁「我的 Star」与一键 Star';
      tag.textContent = p.login || '已登录';
      tag.classList.add('is-good');
    } else {
      sub.textContent = '未登录（可选）：登录后配额 60 → 5000 次/小时，解锁「我的 Star」与一键 Star';
      tag.textContent = '未登录';
      tag.classList.remove('is-good');
    }
  }
  function openGh() {
    var input = byId('ghInput');
    if (input) input.value = '';
    byId('ghLayer').classList.remove('hidden');
    syncState();
  }
  function closeGh() {
    byId('ghLayer').classList.add('hidden');
    focus.refresh();
    syncState();
  }
  function saveGh() {
    var input = byId('ghInput');
    var value = input ? input.value.trim() : '';
    if (!value) return;
    var btn = byId('ghSave');
    if (btn) btn.disabled = true;
    ghLogin(value).then(function (profile) {
      if (btn) btn.disabled = false;
      closeGh();
      renderGhRow();
      renderStarSegment();
      renderDetailStar();
      showToast('已登录为 ' + ((profile && profile.login) || 'GitHub 用户'));
      if (state.feedKind === 'star') loadStarFeed();
    }, function (err) {
      if (btn) btn.disabled = false;
      showToast(String((err && err.message) || '登录失败'));
    });
  }
  function logoutGh() {
    ghLogout();
    closeGh();
    renderGhRow();
    state.starFeed = [];
    renderStarSegment();
    renderDetailStar();
    renderDiscover();
    showToast('已退出 GitHub 账号');
  }

  /* ── 检查更新：比对自己仓库的最新 Release ──────────────────────────────── */
  function compareVersionText(a, b) {
    function parse(raw) {
      var m = String(raw || '').replace(/^v/i, '').match(/(\d+)\.(\d+)\.(\d+)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    }
    var pa = parse(a), pb = parse(b);
    if (!pa || !pb) return 0;
    for (var i = 0; i < 3; i += 1) {
      if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
  }
  function checkSelfUpdate() {
    var current = String((D.RELEASE && D.RELEASE.version) || '');
    showToast('正在检查更新…');
    apiReleases('sudq666/StarScout').then(function (list) {
      var latest = (list && list[0]) || null;
      var tag = latest ? String(latest.tag_name || latest.name || '') : '';
      var remote = tag.replace(/^v/i, '');
      if (!remote) { showToast('暂时拿不到最新版本号'); return; }
      if (!current || compareVersionText(remote, current) <= 0) {
        showToast('已是最新版本 v' + (current || remote));
        return;
      }
      showToast('发现新版本 v' + remote + '，已打开下载页');
      openExternal(latest.html_url || ('https://github.com/sudq666/StarScout/releases/tag/' + tag));
    }, function () { showToast('检查更新失败，请检查网络'); });
  }

  /* ── 平台可用性：以远端预计算索引为准，关键词推断降级为兜底 ─────────────── */
  var INDEX_URL = 'https://raw.githubusercontent.com/sudq666/starscout-index/main/data/index.json';
  var INDEX_KEY = 'ss_tv_index';
  var indexState = { repos: null, at: '', loading: null };

  function restoreIndex() {
    var saved = readStore(INDEX_KEY, null);
    if (saved && saved.repos && typeof saved.repos === 'object') {
      indexState.repos = saved.repos;
      indexState.at = String(saved.at || '');
    }
  }
  function loadIndex() {
    if (indexState.loading) return indexState.loading;
    indexState.loading = ghFetchWithTimeout(INDEX_URL, { method: 'GET', cache: 'no-store' }, 12000).then(function (res) {
      if (!responseOk(res)) return false;
      return res.json().then(function (payload) {
        var repos = payload && payload.r;
        if (!repos || typeof repos !== 'object') return false;
        indexState.repos = repos;
        indexState.at = String(payload.v || '');
        try { writeStore(INDEX_KEY, { at: indexState.at, repos: repos }); } catch (e) { /* 存不下就只留内存 */ }
        return true;
      });
    }, function () { return false; }).then(function (ok) {
      indexState.loading = null;
      return ok;
    });
    return indexState.loading;
  }
  function indexedPlatforms(fullName) {
    var repos = indexState.repos;
    if (!repos) return null;
    var entry = repos[String(fullName || '')];
    if (!entry || !Array.isArray(entry.p)) return null;
    var list = entry.p.filter(Boolean).map(function (p) { return p === 'androidtv' ? 'tv' : p; });
    return list.length ? list : null;
  }
  // 索引到了就把所有已知记录的 platforms 换成实测结果（关键词推断只做兜底）
  function applyIndexPlatforms() {
    var touched = 0;
    function fix(rec) {
      if (!rec || !rec.id) return;
      var verified = indexedPlatforms(rec.id);
      if (!verified) return;
      rec.platforms = verified.slice();
      rec.verified = true;
      touched += 1;
    }
    APPS.forEach(fix);
    Object.keys(state.onlineCache || {}).forEach(function (k) { fix(state.onlineCache[k]); });
    return touched;
  }



  /* ── 在线搜索：直连优先，可重试失败串行镜像兜底（对齐手机版链路） ────────── */
  var GH_MIRRORS = ['https://gh-proxy.com/', 'https://gh.llkk.cc/'];
  var GH_MEMO = new Map();
  var GH_TIMEOUT = 9000;

  function ghFetchWithTimeout(target, options, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var impl = (typeof fetch === 'function') ? fetch : null;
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
        try { if (controller) controller.abort(); } catch (ignored) {}
        reject(new Error('请求超时'));
      }, timeoutMs);
      Promise.resolve().then(function () { return impl(viaGateway(target), request); }).then(function (res) {
        if (finished) return;
        finished = true; clearTimeout(timer); resolve(res);
      }, function (err) {
        if (finished) return;
        finished = true; clearTimeout(timer); reject(err);
      });
    });
  }

  function ghError(kind, status, cause) {
    var err = new Error(kind === 'notfound' ? '仓库不存在' : (kind === 'ratelimit' ? 'API 限流' : '网络不可用'));
    err.name = 'GitHubRequestError';
    err.kind = kind;
    err.status = Number(status) || 0;
    err.noRetry = kind === 'notfound' || kind === 'ratelimit';
    if (cause) err.cause = cause;
    return err;
  }

  function responseOk(res) {
    if (!res) return false;
    if (typeof res.ok === 'boolean') return res.ok;
    var s = Number(res.status) || 0;
    return s >= 200 && s < 300;
  }

  function attemptGh(target) {
    var headers = { Accept: 'application/vnd.github+json' };
    // 令牌只发给官方 API；镜像域名一律不带，避免泄露
    if (ghToken() && String(target).indexOf('https://api.github.com/') === 0) headers.Authorization = 'Bearer ' + ghToken();
    return ghFetchWithTimeout(target, { method: 'GET', headers: headers, cache: 'no-store' }, GH_TIMEOUT)
      .then(function (res) {
        var status = Number(res && res.status) || 0;
        if (responseOk(res)) {
          return Promise.resolve(res.json()).catch(function () { throw ghError('network', status || 502); });
        }
        if (status === 404) throw ghError('notfound', 404);
        if (status === 403) throw ghError('ratelimit', 403);
        if (status === 429) throw ghError('ratelimit', 429);
        if (status >= 400 && status < 500) throw ghError('network', status, true);
        throw ghError('network', status || 502);
      }, function (err) {
        if (err && err.kind) throw err;
        throw ghError('network', 0, err);
      });
  }

  function requestGh(url) {
    if (!url) return Promise.reject(ghError('network', 0, true));
    if (GH_MEMO.has(url)) return Promise.resolve(GH_MEMO.get(url));
    return attemptGh(url).then(function (data) {
      GH_MEMO.set(url, data);
      return data;
    }, function (directError) {
      if (directError && (directError.noRetry || directError.kind === 'notfound')) throw directError;
      var chain = Promise.reject(directError);
      GH_MIRRORS.forEach(function (prefix) {
        chain = chain.catch(function (prev) {
          return attemptGh(prefix + url).then(function (data) {
            GH_MEMO.set(url, data);
            return data;
          }, function (mirrorError) {
            if (mirrorError && (mirrorError.kind === 'ratelimit' || mirrorError.kind === 'notfound')) throw mirrorError;
            throw prev || mirrorError;
          });
        });
      });
      return chain;
    });
  }

  function ghSearchRepos(query, sort, order, perPage) {
    var srt = sort || 'stars';
    var ord = order || 'desc';
    var url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(query) +
      '&sort=' + encodeURIComponent(srt) + '&order=' + encodeURIComponent(ord) + '&per_page=' + (perPage || 30);
    return requestGh(url);
  }

  /* ── GitHub 账号（可选）：一次性访问令牌，只存在本机，只发给 api.github.com ── */
  var GH_AUTH_KEY = 'ss_tv_ghauth';

  function ghProfile() {
    var raw = readStore(GH_AUTH_KEY, null);
    return (raw && typeof raw.token === 'string' && raw.token) ? raw : null;
  }
  function ghToken() { var p = ghProfile(); return p ? String(p.token) : ''; }

  function ghApiFetch(url, init) {
    var opt = Object.assign({}, init || {});
    opt.headers = Object.assign({ Accept: 'application/vnd.github+json' }, opt.headers || {});
    opt.cache = 'no-store';
    if (ghToken()) opt.headers.Authorization = 'Bearer ' + ghToken();
    return ghFetchWithTimeout(url, opt, GH_TIMEOUT);
  }

  function ghLogin(raw) {
    var clean = String(raw || '').trim();
    if (!/^[A-Za-z0-9_]{20,}$/.test(clean)) return Promise.reject(new Error('令牌格式不对，应形如 ghp_ 开头的长串'));
    return ghFetchWithTimeout('https://api.github.com/user', {
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + clean }, cache: 'no-store'
    }, GH_TIMEOUT).then(function (res) {
      var code = Number(res && res.status) || 0;
      if (code === 401) throw new Error('令牌无效或已被撤销');
      if (!responseOk(res)) throw new Error('校验令牌失败（HTTP ' + code + '）');
      return res.json().then(function (user) {
        var profile = {
          token: clean,
          login: String((user && user.login) || ''),
          name: String((user && (user.name || user.login)) || ''),
          at: Date.now()
        };
        writeStore(GH_AUTH_KEY, profile);
        return profile;
      });
    });
  }

  function ghLogout() { writeStore(GH_AUTH_KEY, null); }

  // 204 = 已 Star，404 = 未 Star；任何网络异常都按「未知/未 Star」处理
  function ghStarred(id) {
    if (!ghToken()) return Promise.resolve(false);
    return ghApiFetch('https://api.github.com/user/starred/' + String(id)).then(function (res) {
      return (Number(res && res.status) || 0) === 204;
    }, function () { return false; });
  }

  function ghSetStar(id, on) {
    if (!ghToken()) return Promise.reject(new Error('请先在设置里登录 GitHub'));
    return ghApiFetch('https://api.github.com/user/starred/' + String(id), {
      method: on ? 'PUT' : 'DELETE', headers: { 'Content-Length': '0' }
    }).then(function (res) {
      var code = Number(res && res.status) || 0;
      if (code === 204 || code === 200 || code === 304) return true;
      throw new Error('Star 操作失败（HTTP ' + code + '）');
    });
  }

  function ghMyStarred(limit) {
    if (!ghToken()) return Promise.reject(new Error('请先在设置里登录 GitHub'));
    var want = Math.min(300, Math.max(30, Number(limit) || 100));
    var pages = Math.ceil(want / 100);
    var rows = [];
    function step(page) {
      if (page > pages) return Promise.resolve(rows);
      return ghApiFetch('https://api.github.com/user/starred?per_page=100&page=' + page + '&sort=updated&direction=desc')
        .then(function (res) {
          if (!responseOk(res)) throw new Error('读取「我的 Star」失败（HTTP ' + (Number(res && res.status) || 0) + '）');
          return res.json().then(function (list) {
            var arr = Array.isArray(list) ? list : [];
            arr.forEach(function (row) { if (row && row.full_name) rows.push(row); });
            if (arr.length < 100) return rows;
            return step(page + 1);
          });
        });
    }
    return step(1);
  }

  // 原始 GitHub 仓库对象 → TV 记录（复用 data.js 映射，再补 TV 平台字段）
  function recordFromRaw(raw) {
    var rec = D.toApplicationRecord ? D.toApplicationRecord(raw, Date.now()) : raw;
    return normalize(rec);
  }

  /* ── 镜像 / API / README（对齐手机版链路，复用上方 requestGh 传输层） ── */
  var MIRROR_PRESETS = GH_MIRRORS.slice();
  var MIRROR_TTL_MS = 5 * 60 * 1000;
  var mirrorCache = null;

  function normaliseMirrorPrefix(raw) {
    var prefix = String(raw || '').trim();
    if (!prefix) return '';
    if (!/^https?:\/\//i.test(prefix)) return '';
    return prefix.endsWith('/') ? prefix : prefix + '/';
  }
  function mirrorLink(prefix, originalUrl) {
    return normaliseMirrorPrefix(prefix) + String(originalUrl || '');
  }
  function probeMirror(prefix) {
    var target = normaliseMirrorPrefix(prefix);
    if (!target) return Promise.reject(new Error('无效镜像'));
    return ghFetchWithTimeout(target, { method: 'GET', mode: 'no-cors', cache: 'no-store' }, 4000);
  }
  // 依次探测候选镜像，首个可达者胜出并缓存 5 分钟；全失败回退预设首选
  function pickMirror() {
    var now = Date.now();
    if (mirrorCache && now - mirrorCache.at < MIRROR_TTL_MS) return Promise.resolve(mirrorCache.prefix);
    var candidates = MIRROR_PRESETS.slice();
    var index = 0;
    var next = function () {
      if (index >= candidates.length) {
        var fallback = candidates[0] || MIRROR_PRESETS[0];
        mirrorCache = { prefix: fallback, at: Date.now() };
        return Promise.resolve(fallback);
      }
      var candidate = candidates[index];
      index += 1;
      return probeMirror(candidate).then(function () {
        mirrorCache = { prefix: candidate, at: Date.now() };
        return candidate;
      }, function () { return next(); });
    };
    return next();
  }

  function apiRepo(id) { return requestGh('https://api.github.com/repos/' + String(id)); }
  function apiReleases(id) { return requestGh('https://api.github.com/repos/' + String(id) + '/releases?per_page=20'); }

  var README_NAMES = ['README.md', 'readme.md', 'Readme.md', 'README.MD', 'README.markdown', 'README.rst', 'README.txt'];
  function readmeRawUrl(app, branch, name) {
    return 'https://raw.githubusercontent.com/' + encodeURIComponent(app.owner) + '/' + encodeURIComponent(app.repo) +
      '/' + encodeURIComponent(branch) + '/' + name;
  }
  var README_TIMEOUT = 4500;
  function fetchReadmeDocument(app) {
    var branch = app.version || 'main';
    var names = README_NAMES.slice(0, 3);
    function attemptUrl(url) {
      return ghFetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, README_TIMEOUT)
        .then(function (res) {
          var status = Number(res && res.status) || 0;
          if (responseOk(res) || status === 200) {
            return res.text().then(function (text) { return text && text.trim() ? text : null; });
          }
          return { __status: status };
        }, function () { return { __fail: true }; });
    }
    function trySources(sources, i) {
      if (i >= sources.length) return Promise.resolve(null);
      return attemptUrl(sources[i]).then(function (result) {
        if (typeof result === 'string') return result;
        if (result && result.__status === 404) return null;
        return trySources(sources, i + 1);
      });
    }
    // 并发抢首：直连 + 各镜像同时发，谁先拿到正文用谁，避免"直连超时 9 秒再试镜像"的串行等待
    function tryName(name) {
      var raw = readmeRawUrl(app, branch, name);
      var sources = [raw].concat(MIRROR_PRESETS.map(function (p) { return mirrorLink(p, raw); }));
      return new Promise(function (resolve) {
        var left = sources.length;
        var settled = false;
        sources.forEach(function (src) {
          attemptUrl(src).then(function (result) {
            left -= 1;
            if (settled) return;
            if (typeof result === 'string' && result.trim()) { settled = true; resolve(result); return; }
            if (left <= 0) resolve(null);
          }, function () {
            left -= 1;
            if (!settled && left <= 0) resolve(null);
          });
        });
      });
    }
    var i = 0;
    function nextName() {
      if (i >= names.length) return Promise.resolve(null);
      var name = names[i];
      i += 1;
      return tryName(name).then(function (md) { return md != null ? md : nextName(); });
    }
    return nextName();
  }

  /* ── GitHub 术语锁定：译前换占位符，译后回填固定译法（与手机端同一张表） ── */
  var GITHUB_GLOSSARY = [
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
  ];
  function glossaryPattern(phrase) {
    return new RegExp('\\b' + String(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi');
  }
  var GLOSSARY_RULES = GITHUB_GLOSSARY.slice()
    .sort(function (a, b) { return b[0].length - a[0].length; })
    .map(function (pair) { return { re: glossaryPattern(pair[0]), zh: pair[1] }; });

  function glossaryLock(text) {
    var out = String(text == null ? '' : text);
    var terms = [];
    GLOSSARY_RULES.forEach(function (rule) {
      out = out.replace(rule.re, function () {
        terms.push(rule.zh);
        return '[[T' + (terms.length - 1) + ']]';
      });
    });
    return { text: out, terms: terms };
  }
  function glossaryUnlock(text, terms) {
    var list = terms || [];
    return String(text == null ? '' : text).replace(/\[\[\s*T\s*(\d+)\s*\]\]/gi, function (match, idx) {
      var zh = list[Number(idx)];
      return typeof zh === 'string' ? zh : match;
    });
  }

  /* ── 仓库自带的中文说明：命中直接展示，省掉整篇机翻（与手机端同序探测） ── */
  var README_ZH_NAMES = [
    'README_CN.md', 'README_cn.md', 'README.zh-CN.md', 'README.zh_CN.md',
    'README.zh.md', 'README-cn.md', 'README.zh-Hans.md', 'docs/README.zh-CN.md'
  ];
  function probeReadmeName(app, name, branch) {
    var raw = readmeRawUrl(app, branch, name);
    var sources = [raw].concat(MIRROR_PRESETS.slice(0, 1).map(function (p) { return mirrorLink(p, raw); }));
    function attempt(i) {
      if (i >= sources.length) return Promise.resolve(null);
      return ghFetchWithTimeout(sources[i], { method: 'GET', cache: 'no-store' }, 4000).then(function (res) {
        var status = Number(res && res.status) || 0;
        if (responseOk(res) || status === 200) return res.text().then(function (text) { return text && text.trim() ? text : null; });
        if (status === 404) return null;
        return attempt(i + 1);
      }, function () { return attempt(i + 1); });
    }
    return attempt(0);
  }
  // 八个候选名并行探，整体 4.5 秒预算：探不到就当没有，绝不让详情页等它。
  function fetchChineseReadme(app) {
    var branch = app.version || 'main';
    var names = README_ZH_NAMES.slice(0, 6);
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () { if (!settled) { settled = true; resolve(null); } }, 4500);
      Promise.all(names.map(function (n) {
        return probeReadmeName(app, n, branch).catch(function () { return null; });
      })).then(function (list) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        for (var i = 0; i < list.length; i += 1) {
          if (typeof list[i] === 'string' && list[i].trim()) { resolve(list[i]); return; }
        }
        resolve(null);
      }, function () {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(null);
      });
    });
  }

  /* ── 翻译（在线优先；TV 壳无离线桥，失败保留原文） ── */
  var TRANSLATION_CACHE_LIMIT = 300;
  function rememberTranslation(key, value) {
    state.trCache[key] = value;
    var keys = Object.keys(state.trCache);
    if (keys.length > TRANSLATION_CACHE_LIMIT) keys.slice(0, keys.length - TRANSLATION_CACHE_LIMIT).forEach(function (k) { delete state.trCache[k]; });
    writeStore('ss_tv_trcache', state.trCache);
  }
  /* ── 1.0.11：MyMemory 优先 + 有界并发（与手机端同一条链路） ── */
  var MM_DOWN_UNTIL = 0;
  var TV_PROBE_KEY = 'ss_tv_tr_probe';
  var TV_CONCURRENCY = 6;
  var TV_CHUNK_MAX = 480;

  function tvNow() { return Date.now(); }
  function mmLiving() { return tvNow() >= MM_DOWN_UNTIL; }
  function markMyMemoryDown(ms) { MM_DOWN_UNTIL = tvNow() + Number(ms || 10 * 60 * 1000); }
  function contentHashOf(text) {
    var s = String(text == null ? '' : text);
    var h = 2166136261;
    for (var i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }
  // 有界并发：结果按输入顺序回填，拼接顺序与原文完全一致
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

  function viaMyMemory(text) {
    var source = String(text == null ? '' : text);
    if (!mmLiving() || source.length > TV_CHUNK_MAX) return Promise.resolve(null);
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(source) + '&langpair=en%7Czh-CN';
    return ghFetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 3500).then(function (res) {
      var code = Number(res && res.status) || 0;
      if (code === 429 || code === 403) { markMyMemoryDown(10 * 60 * 1000); return null; }
      if (!responseOk(res)) return null;
      return res.json();
    }).then(function (payload) {
      var t = payload && payload.responseData && payload.responseData.translatedText;
      if (!t) return null;
      var raw = String(t);
      if (/MYMEMORY WARNING/i.test(raw)) { markMyMemoryDown(10 * 60 * 1000); return null; }
      if (/QUERY LENGTH LIMIT|INVALID/i.test(raw)) return null;
      return raw.trim() ? raw.trim() : null;
    }, function () { return null; });
  }

  function viaGoogle(text) {
    var source = String(text == null ? '' : text);
    var url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=' + encodeURIComponent(source);
    return ghFetchWithTimeout(url, { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } }, 8000)
      .then(function (res) {
        if (!responseOk(res)) throw new Error('translate http');
        return res.json();
      })
      .then(function (payload) {
        if (!Array.isArray(payload) || !Array.isArray(payload[0])) return null;
        var out = payload[0].map(function (seg) { return Array.isArray(seg) && seg[0] ? String(seg[0]) : ''; }).join('');
        return out.trim() ? out : null;
      });
  }

  function onlineTranslate(text) {
    return viaMyMemory(text).then(function (hit) {
      if (hit) return hit;
      return viaGoogle(text);
    });
  }

  /** 启动后空闲探一次：MyMemory 被限流就先记住，详情页第一段不再白等一次 429。 */
  function probeMyMemory(force) {
    var cached = null;
    try { cached = JSON.parse(window.localStorage.getItem(TV_PROBE_KEY) || 'null'); } catch (ignored) { cached = null; }
    if (!force && cached && tvNow() - Number(cached.at || 0) < 30 * 60 * 1000) {
      if (!cached.ok) markMyMemoryDown(10 * 60 * 1000);
      return Promise.resolve(!!cached.ok);
    }
    var url = 'https://api.mymemory.translated.net/get?q=ok&langpair=en%7Czh-CN';
    return ghFetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 2500).then(function (res) {
      var code = Number(res && res.status) || 0;
      var ok = responseOk(res);
      if (code === 429 || code === 403) { ok = false; markMyMemoryDown(10 * 60 * 1000); }
      try { window.localStorage.setItem(TV_PROBE_KEY, JSON.stringify({ at: tvNow(), ok: ok })); } catch (ignored) {}
      return ok;
    }, function () {
      try { window.localStorage.setItem(TV_PROBE_KEY, JSON.stringify({ at: tvNow(), ok: false })); } catch (ignored) {}
      return false;
    });
  }
  // 在线优先；任何失败返回 null，调用方保留原文
  function translateWithFallback(text) {
    return onlineTranslate(text).then(function (onlineText) { return onlineText; }, function () { return null; });
  }
  function translatePlain(text) {
    var source = String(text == null ? '' : text).trim();
    if (!source) return Promise.resolve('');
    var cacheKey = 'plain:' + source;
    if (state.trCache[cacheKey]) return Promise.resolve(state.trCache[cacheKey]);
    var locked = glossaryLock(source);
    return translateWithFallback(locked.text).then(function (via) {
      if (!via) return null;
      var out = glossaryUnlock(via, locked.terms);
      rememberTranslation(cacheKey, out);
      return out;
    });
  }
  function translateChunk(chunk) {
    var text = String(chunk == null ? '' : chunk);
    if (!text.trim()) return Promise.resolve(text);
    // 内容寻址：同一句跨仓库、跨版本命中同一条缓存
    var cacheKey = 'chunk:' + contentHashOf(text);
    if (state.trCache[cacheKey] !== undefined) return Promise.resolve(state.trCache[cacheKey]);
    var locked = glossaryLock(text);
    return translateWithFallback(locked.text).then(function (via) {
      var finalText = via == null ? text : glossaryUnlock(via, locked.terms);
      rememberTranslation(cacheKey, finalText);
      return finalText;
    });
  }
  function sliceIntoChunks(text, maxLength) {
    var limit = Number(maxLength) || 1000;
    if (text.length <= limit) return text ? [text] : [];
    var chunks = [];
    var cursor = 0;
    while (cursor < text.length) {
      var end = Math.min(text.length, cursor + limit);
      if (end < text.length) {
        var nl = text.lastIndexOf('\n', end - 1);
        var sp = text.lastIndexOf(' ', end - 1);
        var preferred = Math.max(nl, sp);
        if (preferred > cursor + Math.floor(limit * 0.45)) end = preferred + (text[preferred] === '\n' ? 1 : 0);
      }
      chunks.push(text.slice(cursor, end));
      cursor = end;
    }
    return chunks;
  }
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
  function splitMarkdownSegments(markdown) {
    var segments = splitCodeAndProse(markdown);
    if (segments.length === 1) return segments;
    var rebuilt = segments.map(function (s) { return s.text; }).join('');
    if (rebuilt !== String(markdown || '')) return [{ code: false, text: String(markdown || '') }];
    return segments;
  }
  function translateMarkdown(markdown, onProgress) {
    var source = String(markdown || '');
    if (!source.trim()) return Promise.resolve(source);
    var cacheKey = 'markdown:' + source;
    if (state.trCache[cacheKey] !== undefined) return Promise.resolve(state.trCache[cacheKey]);
    var segments = splitMarkdownSegments(source);
    var plan = segments.map(function (seg) {
      return { code: seg.code, raw: seg.text, chunks: seg.code ? [] : sliceIntoChunks(seg.text, TV_CHUNK_MAX) };
    });
    var total = plan.reduce(function (sum, item) { return sum + item.chunks.length; }, 0);
    var done = 0;
    var jobs = [];
    plan.forEach(function (item) {
      if (item.code || item.chunks.length === 0) return;
      item.chunks.forEach(function (chunk) { jobs.push(chunk); });
    });
    if (!jobs.length) {
      var passthrough = plan.map(function (item) { return item.raw; }).join('');
      state.trCache[cacheKey] = passthrough;
      return Promise.resolve(passthrough);
    }
    return runPool(jobs, TV_CONCURRENCY, function (chunk) {
      return translateChunk(chunk).then(function (translated) {
        done += 1;
        if (typeof onProgress === 'function') { try { onProgress(done, total); } catch (ignored) {} }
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
      state.trCache[cacheKey] = joined;
      writeStore('ss_tv_trcache', state.trCache);
      return joined;
    });
  }

  /* ── Markdown → 安全 HTML（移植手机版渲染器，不注入原始 HTML） ── */
  function escAttr(s) { return esc(s); }
  function decodeBasicEntities(s) {
    return String(s == null ? '' : s).replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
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
    var text = esc(source);
    var codes = [];
    text = text.replace(/`([^`\n]+)`/g, function (match, inner) {
      codes.push('<code>' + inner + '</code>');
      return '\u0001K' + (codes.length - 1) + '\u0001';
    });
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (match, alt, href) {
      var resolved = resolveLinkTarget(href, context);
      if (!/^https?:\/\//i.test(resolved)) return alt;
      return '<img src="' + escAttr(resolved) + '" alt="' + escAttr(decodeBasicEntities(alt)) + '" loading="lazy">';
    });
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (match, label, href) {
      var resolved = resolveLinkTarget(href, context);
      if (!resolved) return label;
      return '<a href="' + escAttr(resolved) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });
    text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s<)]+)/g, function (match, lead, url) {
      var clean = url.replace(/[.,;:!?]+$/, '');
      var tail = url.slice(clean.length);
      return lead + '<a href="' + escAttr(clean) + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + tail;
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
  function headingMatch(line) { return /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line); }
  function listMatch(line) { return /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line); }
  function isQuote(line) { return /^\s{0,3}>\s?/.test(line); }
  function startsBlock(line) { return /^\s{0,3}(```|~~~)/.test(line) || headingMatch(line) || isHorizontalRule(line) || listMatch(line) || isQuote(line); }
  function parseTableCells(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (cell) { return cell.trim(); });
  }
  function softenHtmlFragment(fragment) {
    var text = String(fragment || '');
    text = text.replace(/<img\b[^>]*>/gi, function (tag) {
      var src = /src\s*=\s*["']([^"']+)["']/i.exec(tag);
      var alt = /alt\s*=\s*["']([^"']*)["']/i.exec(tag);
      if (src && /^https?:\/\//i.test(src[1])) return '\n\n![' + (alt ? alt[1] : '') + '](' + src[1] + ')\n\n';
      return alt ? alt[1] : '';
    });
    text = text.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, function (m, href, label) { return '[' + label + '](' + href + ')'; });
    text = text.replace(/<br\s*\/?>/gi, '\n');
    text = text.replace(/<\/(td|th)>/gi, ' ');
    text = text.replace(/<li\b[^>]*>/gi, '\n- ');
    text = text.replace(/<\/(p|div|h[1-6]|li|tr|summary|details|table|blockquote)>/gi, '\n\n');
    text = text.replace(/<[^>]+>/g, '');
    text = text.replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
    return text;
  }
  function softenRawHtml(markdown) {
    return splitMarkdownSegments(String(markdown || '')).map(function (seg) {
      return seg.code ? seg.text : softenHtmlFragment(seg.text);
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
        var marker = fence[1], language = fence[2] || '', codeLines = [];
        index += 1;
        while (index < lines.length && !new RegExp('^\\s{0,3}' + marker).test(lines[index])) { codeLines.push(lines[index]); index += 1; }
        if (index < lines.length) index += 1;
        out.push('<pre class="st-code"><code' + (language ? ' class="lang-' + escAttr(language) + '"' : '') + '>' +
          esc(codeLines.join('\n')) + '</code></pre>');
        continue;
      }
      var heading = headingMatch(line);
      if (heading) {
        var level = heading[1].length;
        out.push('<h' + level + '>' + renderInline(heading[2], context) + '</h' + level + '>');
        index += 1; continue;
      }
      if (isHorizontalRule(line)) { out.push('<hr>'); index += 1; continue; }
      if (line.indexOf('|') !== -1 && index + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[index + 1])) {
        var headers = parseTableCells(line);
        index += 2;
        var rows = [];
        while (index < lines.length && lines[index].indexOf('|') !== -1 && lines[index].trim()) { rows.push(parseTableCells(lines[index])); index += 1; }
        var table = '<div class="st-table-scroll"><table><thead><tr>' +
          headers.map(function (cell) { return '<th>' + renderInline(cell, context) + '</th>'; }).join('') +
          '</tr></thead><tbody>' +
          rows.map(function (cells) {
            return '<tr>' + headers.map(function (unused, col) { return '<td>' + renderInline(cells[col] || '', context) + '</td>'; }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>';
        out.push(table); continue;
      }
      if (isQuote(line)) {
        var quoteLines = [];
        while (index < lines.length && isQuote(lines[index])) { quoteLines.push(lines[index].replace(/^\s{0,3}>\s?/, '')); index += 1; }
        out.push('<blockquote>' + renderInline(quoteLines.join(' '), context) + '</blockquote>'); continue;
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
          while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !listMatch(lines[index])) { body += ' ' + lines[index].trim(); index += 1; }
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
        paragraph.push(lines[index]); index += 1;
      }
      out.push('<p>' + renderInline(paragraph.join(' '), context) + '</p>');
    }
    return out.join('\n');
  }

  function renderDiscover() {
    var empty = state.feedKind === 'star'
      ? (state.starLoading ? '正在读取你的 Star…' : '你的 GitHub 账号还没有 Star 过项目。')
      : '这个分类下暂时没有应用。';
    renderFeed('feedSlot', discoverList(), empty);
  }

  function currentSearchList() {
    // 在线结果优先，否则回退本地种子
    if (state.searchSource === 'online' && state.onlineList.length) return filterApps(state.onlineList);
    return searchList();
  }

  function renderSearch() {
    var wrap = byId('searchResults');
    var meta = byId('queryMeta');
    // 关键词为空：展示最近搜索 / 热搜词 / 累计次数
    if (!state.query.trim()) {
      if (wrap) wrap.innerHTML = suggestionHtml();
      if (meta) meta.querySelector('.st-meta-text').textContent = '输入关键词搜索所有应用，也可以输入 owner/repo 直接查找仓库';
      return;
    }
    var list = currentSearchList();
    var emptyMsg = state.searchSource === 'online'
      ? '在线没有匹配的仓库，换个关键词试试。'
      : '没有匹配的应用，换个关键词试试。';
    renderFeed('searchResults', list, emptyMsg);
    if (meta) {
      var prefix = state.searchLoading ? '在线搜索中' : (state.searchSource === 'online' ? '在线' : '本地匹配');
      if (state.searchError && state.searchSource === 'local') prefix = '在线不可用，本地';
      meta.querySelector('.st-meta-text').textContent = prefix + ' · 共 ' + list.length + ' 个结果';
    }
  }

  function runSearch() {
    state.query = byId('qInput').value;
    resetPage('searchResults');
    state.searchLoading = false;
    state.searchError = '';
    if (!state.query.trim()) {
      state.searchSource = 'local';
      state.onlineList = [];
      renderSearch();
      return;
    }
    var q = state.query.trim();
    recordSearch(q);
    var ticket = ++state.searchTicket;
    // 短词且非 owner/repo 引用：不发起在线检索，本地占位
    if (!isValidSearch(q)) {
      state.searchSource = 'local';
      state.onlineList = [];
      renderSearch();
      return;
    }
    // 先以本地结果占位，避免联网期间空白
    state.searchSource = 'local';
    state.searchLoading = true;
    renderSearch();
    var ghSort = state.sort === 'updated' ? 'updated' : 'stars';
    var expression = q;
    if (state.lang !== 'all') expression += ' language:"' + String(state.lang).replace(/"/g, '') + '"';
    ghSearchRepos(expression, ghSort, 'desc', 100).then(function (payload) {
      if (ticket !== state.searchTicket) return; // 已被更新的搜索取代
      var items = payload && Array.isArray(payload.items) ? payload.items : [];
      var records = items.map(recordFromRaw);
      records.forEach(function (r) { state.onlineCache[r.id] = r; });
      state.onlineList = records;
      state.searchSource = 'online';
      state.searchLoading = false;
      state.searchError = '';
      resetPage('searchResults');
      renderSearch();
    }, function (err) {
      if (ticket !== state.searchTicket) return;
      state.searchLoading = false;
      state.searchError = (err && err.message) || 'network';
      state.searchSource = 'local';
      state.onlineList = [];
      renderSearch();
    });
  }

  function lookupApp(id) { return byIdMap[id] || state.onlineCache[id] || null; }

  /* ── 搜索历史 / 建议词（对齐手机版口径） ── */
  var SEARCH_HOT_WORDS = ['flutter', '代理', '播放器', '下载器', '笔记', 'terminal'];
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
    return { total: total, items: items };
  }
  function recordSearch(query) {
    var q = String(query || '').trim();
    if (!q) return;
    state.searchStats = registerSearchQuery(state.searchStats, q, Date.now());
    writeStore('ss_tv_searchstats', state.searchStats);
  }
  function isValidSearch(q) {
    var ref = D.parseRepositoryReference ? D.parseRepositoryReference(q) : null;
    return q.length >= 2 || ref != null;
  }
  function suggestionHtml() {
    var items = (state.searchStats.items || []).slice().sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); }).slice(0, 6);
    var history = items.length ? '<div class="st-suggest-row"><span class="st-suggest-label">最近搜索：</span>' +
      items.map(function (it) { return '<button type="button" class="st-suggest-word" data-act="use-suggestion" data-q="' + escAttr(it.q) + '">' + esc(it.q) + '</button>'; }).join('') + '</div>' : '';
    var hot = '<div class="st-suggest-row"><span class="st-suggest-label">试试：</span>' +
      SEARCH_HOT_WORDS.map(function (w) { return '<button type="button" class="st-suggest-word" data-act="use-suggestion" data-q="' + escAttr(w) + '">' + esc(w) + '</button>'; }).join('') + '</div>';
    var stat = state.searchStats.total > 0 ? '<div class="st-suggest-stats">已累计搜索 ' + state.searchStats.total + ' 次</div>' : '';
    return '<div class="st-suggest">' + history + hot + stat + '</div>';
  }

  var toastTimer = null;
  function showToast(msg) {
    var t = byId('toast');
    if (!t) return;
    t.textContent = msg; t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2000);
  }

  function hydrateFavs() {
    state.favs.forEach(function (id) {
      if (lookupApp(id) || state.hydratedFavs[id]) return;
      state.hydratedFavs[id] = true;
      apiRepo(id).then(function (raw) {
        var rec = recordFromRaw(raw);
        if (rec && rec.id) state.onlineCache[rec.id] = rec;
        renderFavs();
      }, function () { /* 离线保留占位，不报错 */ });
    });
  }

  function renderFavs() {
    hydrateFavs();
    var list = state.favs.map(lookupApp).filter(Boolean);
    renderFeed('favList', list, '还没有收藏的应用，在发现页选中卡片即可收藏。');
  }

  function renderRecent() {
    var list = state.recent.map(lookupApp).filter(Boolean);
    renderFeed('recentList', list, '暂无最近查看记录。');
  }

  // 收藏更新检查：拉取每个收藏的最新 Release，比对版本标签
  async function checkFavoriteUpdates(manual) {
    if (state.favChecking) return;
    var ids = state.favs.slice();
    if (!ids.length) { if (manual) showToast('还没有收藏可以检查'); return; }
    state.favChecking = true;
    renderFavs();
    var checked = 0, failed = 0, updates = 0;
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      var app = lookupApp(id);
      if (!app) { failed += 1; continue; }
      try {
        var releases = await loadReleases(app);
        var latest = releases && releases[0];
        var tag = latest && (latest.tag_name || latest.name);
        if (tag) {
          var prev = state.tags.latest[id];
          if (prev && prev !== tag) updates += 1;
          state.tags.latest[id] = tag;
          if (!state.tags.seen[id]) state.tags.seen[id] = tag;
        }
        checked += 1;
      } catch (err) { failed += 1; }
    }
    writeStore('ss_tv_tags', state.tags);
    state.favChecking = false;
    renderFavs();
    if (manual) {
      var suffix = failed ? ('，' + failed + ' 个加载失败') : '';
      showToast(updates > 0 ? ('检查完成：' + updates + ' 个应用有新版本' + suffix) : ('检查完成：全部已是最新' + suffix));
    }
  }

  function applyLayout() {
    ['feedSlot', 'searchResults', 'favList', 'recentList'].forEach(function (id) {
      var el = byId(id);
      if (el) el.classList.toggle('is-grid', state.layout === 'grid');
    });
    var btn = byId('layoutToggle');
    if (btn) {
      var grid = state.layout === 'grid';
      btn.innerHTML = grid
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.2 6.5h11.2M8.2 12h11.2M8.2 17.5h11.2"/><circle cx="4.8" cy="6.5" r=".9"/><circle cx="4.8" cy="12" r=".9"/><circle cx="4.8" cy="17.5" r=".9"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.6" height="6.6" rx="1.2"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.2"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.2"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.2"/></svg>';
      btn.setAttribute('aria-label', grid ? '切换到列表视图' : '切换到网格视图');
      btn.title = grid ? '列表视图' : '网格视图';
    }
  }

  function showView(name, opts) {
    var push = !(opts && opts.noPush);
    if (push && state.view !== name && state.navStack.indexOf(name) === -1) state.navStack.push(name);
    state.view = name;
    ['discover', 'favorites', 'recent', 'settings'].forEach(function (n) {
      var sec = byId('view' + n[0].toUpperCase() + n.slice(1));
      if (sec) sec.classList.toggle('is-on', n === name);
    });
    document.querySelectorAll('.st-side-nav-btn').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.nav === name);
      b.setAttribute('aria-current', b.dataset.nav === name ? 'page' : 'false');
    });
    var slotByView = { discover: 'feedSlot', search: 'searchResults', favorites: 'favList', recent: 'recentList' };
    if (slotByView[name]) resetPage(slotByView[name]);
    if (name === 'favorites') {
      renderFavs();
      if (state.autoCheckFav && state.favs.length) checkFavoriteUpdates(false);
    }
    if (name === 'recent') renderRecent();
    var navBtn = document.querySelector('.st-side-nav-btn[data-nav="' + name + '"]');
    if (navBtn) focus.apply(navBtn);
    else focus.resetToFirst();
    syncState();
  }

  /* ── 搜索浮层（对齐手机版：发现页右上入口 + 浮层，不再是独立页面） ─────── */
  function searchLayerEl() { return byId('searchLayer'); }
  function searchOpen() {
    var l = searchLayerEl();
    return !!(l && !l.classList.contains('hidden'));
  }
  function openSearch() {
    var l = searchLayerEl(); if (!l) return;
    l.classList.remove('hidden');
    l.setAttribute('aria-hidden', 'false');
    renderSearch();
    // 焦点先落到搜索输入框（视觉高亮，不抢原生焦点、不弹键盘），确认键再进输入
    var qi = byId('qInput');
    if (qi) focus.apply(qi); else focus.resetToFirst();
    syncState();
  }
  function closeSearch() {
    var l = searchLayerEl(); if (!l) return;
    l.classList.add('hidden');
    l.setAttribute('aria-hidden', 'true');
    var back = byId('searchOpen');
    if (back) focus.apply(back); else focus.refresh();
    syncState();
  }

  /* ── 详情浮层 ───────────────────────────────────────────────────────────── */
  function statHtml(label, value) {
    return '<div class="st-metric"><strong>' + esc(value) + '</strong><span>' + esc(label) + '</span></div>';
  }

  /* ── 安装包 / Release：平台识别、分块（对齐手机版 buildInstallReport 口径） ── */
  function hasWord(lower, word) { return new RegExp('(^|[^a-z0-9])' + word + '([^a-z0-9]|$)').test(lower); }
  function platformOfAsset(filename) {
    var lower = String(filename || '').trim().toLowerCase();
    if (!lower) return null;
    if (/\.(ipa|tipa)$/.test(lower)) return 'ios';
    if (/\.(apk|apks|aab)$/.test(lower)) return 'android';
    if (/\.(dmg|pkg)$/.test(lower)) return 'macos';
    if (/\.(exe|msi|msix|msixbundle)$/.test(lower)) return 'windows';
    if (/\.(appimage|deb|rpm|flatpak|snap)$/.test(lower)) return 'linux';
    if (hasWord(lower, 'android')) return 'android';
    if (hasWord(lower, 'ios') || hasWord(lower, 'iphone') || hasWord(lower, 'ipad')) return 'ios';
    if (hasWord(lower, 'macos') || hasWord(lower, 'osx') || hasWord(lower, 'darwin')) return 'macos';
    if (hasWord(lower, 'windows') || hasWord(lower, 'win32') || hasWord(lower, 'win64') || hasWord(lower, 'win-x64') || hasWord(lower, 'win-arm64')) return 'windows';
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
        sizeLabel: D.readableBytes ? D.readableBytes(Number(asset.size) || 0) : '—',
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

  /* ── 外部安装渠道识别（对齐手机版 collectInstallSignals / collectInstallLinks） ── */
  var INSTALL_SIGNALS = [
    { id: 'testflight', label: 'TestFlight', platform: 'ios', pattern: /testflight/i, domains: ['testflight.apple.com'] },
    { id: 'appstore', label: 'App Store（iOS）', platform: 'ios', pattern: /app\s*store|apps\.apple\.com|itunes\.apple\.com/i, domains: ['apps.apple.com', 'itunes.apple.com'] },
    { id: 'altstore', label: 'AltStore / 侧载 / 自签名', platform: 'ios', pattern: /altstore|sideloadly|侧载|自签名|sideload/i, domains: ['altstore.io', 'faq.altstore.io', 'sideloadly.io'] },
    { id: 'trollstore', label: 'TrollStore', platform: 'ios', pattern: /trollstore/i, domains: [] },
    { id: 'jailbreak', label: '越狱源（Cydia / Sileo）', platform: 'ios', pattern: /越狱源|cydia|sileo|havoc\.app|packix|chariz/i, domains: ['cydia.saurik.com', 'havoc.app', 'repo.chariz.com'] },
    { id: 'googleplay', label: 'Google Play', platform: 'android', pattern: /google\s*play|play\.google\.com/i, domains: ['play.google.com'] },
    { id: 'fdroid', label: 'F-Droid', platform: 'android', pattern: /f-droid|f-droid\.org|fdroid/i, domains: ['f-droid.org'] },
    { id: 'msstore', label: 'Microsoft Store', platform: 'windows', pattern: /microsoft\s*store|apps\.microsoft\.com|ms-windows-store/i, domains: ['apps.microsoft.com', 'www.microsoft.com'] },
    { id: 'homebrew', label: 'Homebrew', platform: 'macos', pattern: /homebrew|brew\s+install|formulae\.brew\.sh/i, domains: ['brew.sh', 'formulae.brew.sh'] },
    { id: 'flathub', label: 'Flathub', platform: 'linux', pattern: /flathub|flathub\.org|flatpak\s+install/i, domains: ['flathub.org'] }
  ];
  function extractInstallUrls(text) {
    var found = [];
    var re = /https?:\/\/[^\s<>"'`)\]]+/g;
    var m;
    while ((m = re.exec(String(text || ''))) !== null) {
      found.push(m[0].replace(/[.,;:!?]+$/, ''));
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
    return extractInstallUrls(text).filter(function (url) {
      var lower = url.toLowerCase();
      if (!domains.some(function (d) { return lower.indexOf('://' + d) !== -1 || lower.indexOf('://www.' + d) !== -1; })) return false;
      if (seen[lower]) return false;
      seen[lower] = true;
      return true;
    }).slice(0, 6).map(function (url) {
      return { url: url, display: url.replace(/^https?:\/\//i, '').replace(/\/$/, '') };
    });
  }
  function buildInstallReport(releases, readme, extraText) {
    var list = Array.isArray(releases) ? releases : [];
    var latest = list[0] || null;
    var assets = latest && Array.isArray(latest.assets) ? latest.assets : [];
    var grouped = groupReleaseAssets(assets);
    var prose = [String(readme || ''), String(extraText || ''), latest && latest.body ? String(latest.body) : ''].join('\n');
    var hints = collectInstallSignals(prose);
    var links = collectInstallLinks(prose, hints);
    return { latest: latest, groups: grouped.groups, archives: grouped.archives, hints: hints, links: links };
  }

  function loadReleases(app) {
    if (state.releasesCache[app.id]) return Promise.resolve(state.releasesCache[app.id]);
    return apiReleases(app.id).then(function (list) {
      if (!Array.isArray(list)) throw new Error('发布信息格式异常');
      state.releasesCache[app.id] = list;
      writeStore('ss_tv_releases', state.releasesCache);
      return list;
    });
  }

  function sourceArchiveUrls(app) {
    var branch = app.version || 'main';
    var base = 'https://github.com/' + app.owner + '/' + app.repo + '/archive/refs/heads/' + encodeURIComponent(branch);
    return [
      { name: 'Source code (zip)', size: '—', url: base + '.zip' },
      { name: 'Source code (tar.gz)', size: '—', url: base + '.tar.gz' }
    ];
  }

  function assetRows(app, report) {
    var latest = report.latest || null;
    var groups = report.groups || { ios: [], android: [], macos: [], windows: [], linux: [] };
    var tiles = [];
    var order = ['android', 'ios', 'windows', 'macos', 'linux'];
    order.forEach(function (pk) {
      var assets = groups[pk];
      if (!assets || !assets.length) return;
      var c = PLATFORM_CONF[pk]; if (!c) return;
      var total = assets.reduce(function (sum, a) { return sum + (Number(a.size) || 0); }, 0);
      var tag = latest && (latest.tag_name || latest.name) ? latest.tag_name || latest.name : app.version;
      var rows = assets.map(function (a) {
        return '<div class="st-asset-row">' +
          '<div class="st-asset-meta"><span class="st-asset-name">' + esc(a.name) + '</span><span class="st-asset-size">' + esc(a.sizeLabel) + '</span></div>' +
          '<div class="st-asset-btns">' +
            '<button type="button" class="st-outline" data-act="open-url" data-url="' + escAttr(a.url) + '">原链接</button>' +
            '<button type="button" class="st-outline st-outline-accent" data-act="mirror-url" data-url="' + escAttr(a.url) + '">镜像</button>' +
          '</div></div>';
      }).join('');
      tiles.push('<div class="st-platform-tile">' +
        '<div class="st-tile-title"><span class="st-platform-ico">' + c.icon + '</span>' + esc(c.label) +
        '<span class="st-tile-count">' + esc(tag) + ' · ' + (D.readableBytes ? D.readableBytes(total) : '') + '</span></div>' +
        '<div class="st-asset-list">' + rows + '</div></div>');
    });

    // 外部安装渠道（App Store / Google Play / F-Droid 等外链）
    var linkRows = (report.links || []).map(function (ln) {
      return '<div class="st-asset-row">' +
        '<div class="st-asset-meta"><span class="st-asset-name">' + esc(ln.display) + '</span><span class="st-asset-size">' + esc(ln.url) + '</span></div>' +
        '<div class="st-asset-btns">' +
          '<button type="button" class="st-outline" data-act="open-url" data-url="' + escAttr(ln.url) + '">打开</button>' +
        '</div></div>';
    }).join('');
    var linkTile = linkRows ? '<div class="st-platform-tile">' +
      '<div class="st-tile-title"><span class="st-platform-ico">' + PLATFORM_CONF.source.icon + '</span>其他安装渠道' +
      '<span class="st-tile-count">外部链接</span></div>' +
      '<div class="st-asset-list">' + linkRows + '</div></div>' : '';

    // 纯源码归档（无平台安装包，或附带源码包）
    var hasInstaller = order.some(function (pk) { return groups[pk].length; });
    var src = sourceArchiveUrls(app).map(function (a) {
      return '<div class="st-asset-row">' +
        '<div class="st-asset-meta"><span class="st-asset-name">' + esc(a.name) + '</span><span class="st-asset-size">' + esc(a.size) + '</span></div>' +
        '<div class="st-asset-btns">' +
          '<button type="button" class="st-outline" data-act="open-url" data-url="' + escAttr(a.url) + '">原链接</button>' +
          '<button type="button" class="st-outline st-outline-accent" data-act="mirror-url" data-url="' + escAttr(a.url) + '">镜像</button>' +
        '</div></div>';
    }).join('');
    var srcTile = '<div class="st-platform-tile">' +
      '<div class="st-tile-title"><span class="st-platform-ico">' + PLATFORM_CONF.source.icon + '</span>' + esc(PLATFORM_CONF.source.label) +
      '<span class="st-tile-count">源码归档</span></div>' +
      '<div class="st-asset-list">' + src + '</div></div>';

    if (!tiles.length) {
      return '<div class="st-install-none">未发现常见平台安装包（IPA / APK / EXE / DMG 等）</div>' + linkTile + srcTile;
    }
    return tiles.join('') + linkTile + srcTile;
  }

  // 异步探仓库自带中文说明：命中就存下来，点「译为中文」时直接用，免整篇机翻
  function probeChineseReadme(app, token) {
    if (!app || !app.id) return;
    if (state.zhCache[app.id]) { detailState.readmeZhAuto = state.zhCache[app.id]; return; }
    if (state.zhProbe[app.id]) return;
    state.zhProbe[app.id] = true;
    fetchChineseReadme(app).then(function (markdown) {
      delete state.zhProbe[app.id];
      if (!markdown) return;
      state.zhCache[app.id] = markdown;
      writeStore('ss_tv_zhreadme', state.zhCache);
      if (detailState.app === app && detailState.token === token) {
        detailState.readmeZhAuto = markdown;
        if (detailState.translated) {
          detailState.readmeZh = markdown;
          renderReadmeBox();
        }
      }
    }, function () { delete state.zhProbe[app.id]; });
  }

  /* ── 详情状态 ── */
  var detailState = {
    app: null, token: 0,
    readme: '', readmeState: 'idle', readmeZh: '', descZh: '',
    translated: false, translating: false, readmePromise: null, readmeZhAuto: ''
  };
  var a_current = null;

  function renderInstallAssets(app) {
    var mount = byId('detailAssets');
    if (!mount) return;
    mount.innerHTML = '<div class="st-install-loading"><span class="st-orbit"></span>◌ 正在检测可用平台与安装包…</div>';
    loadReleases(app).then(function (releases) {
      if (detailState.app !== app) return;
      var report = buildInstallReport(releases, detailState.readme, '');
      mount.innerHTML = assetRows(app, report);
    }, function () {
      if (detailState.app !== app) return;
      mount.innerHTML = '<div class="st-install-none">安装包信息加载失败，请检查网络后重试</div>';
    });
  }

  function readmeContext(app) {
    return { base: 'https://github.com/' + app.id + '/blob/' + encodeURIComponent(app.version || 'main') + '/' };
  }

  function renderReadmeBox() {
    var wrap = byId('readmeWrap');
    if (!wrap || !detailState.app) return;
    var d = detailState;
    if (d.readmeState === 'disabled') {
      wrap.innerHTML = '<p>已关闭自动加载项目介绍</p>';
      return;
    }
    if (d.readmeState === 'loading') {
      wrap.innerHTML = '<div class="st-readme-status"><span class="st-orbit"></span>正在加载项目介绍…</div>';
      return;
    }
    if (d.readmeState === 'error') {
      wrap.innerHTML = '<p>项目介绍加载失败，可稍后重试。</p>';
      return;
    }
    if (d.readmeState !== 'ready' || !d.readme) {
      wrap.innerHTML = '<p>' + esc(d.app.about || d.app.desc || '') + '</p>';
      return;
    }
    var source = d.translated && d.readmeZh ? d.readmeZh : d.readme;
    var html = renderMarkdown(source, readmeContext(d.app)) || '<p>这个项目没有可显示的项目介绍。</p>';
    wrap.innerHTML = '<div class="st-prose">' + html + '</div>';
  }

  function loadReadme(app, token) {
    var cached = state.readmeCache[app.id];
    if (typeof cached === 'string' && cached.length) {
      detailState.readme = cached;
      detailState.readmeState = 'ready';
      renderReadmeBox();
      detailState.readmePromise = Promise.resolve(detailState.readme);
      return detailState.readmePromise;
    }
    detailState.readmeState = 'loading';
    renderReadmeBox();
    detailState.readmePromise = fetchReadmeDocument(app).then(function (markdown) {
      if (detailState.token !== token || detailState.app !== app) return null;
      if (markdown == null) {
        detailState.readmeState = 'error';
        renderReadmeBox();
        return null;
      }
      detailState.readme = markdown;
      detailState.readmeState = 'ready';
      state.readmeCache[app.id] = markdown;
      writeStore('ss_tv_readme', state.readmeCache);
      renderReadmeBox();
      return markdown;
    }, function () {
      if (detailState.token !== token || detailState.app !== app) return null;
      detailState.readmeState = 'error';
      renderReadmeBox();
      return null;
    });
    return detailState.readmePromise;
  }

  function setReadme(open) {
    var wrap = byId('readmeWrap');
    var lbl = byId('readmeToggleLabel');
    wrap.classList.toggle('is-collapsed', !open);
    lbl.setAttribute('aria-expanded', String(open));
    lbl.textContent = open ? '收起 ▴' : '展开全文 ▾';
  }

  function openDetail(a) {
    if (!a) return;
    detailState.token += 1;
    var token = detailState.token;
    detailState.app = a;
    a_current = a;
    detailState.readme = '';
    detailState.readmeState = 'idle';
    detailState.readmeZh = '';
    detailState.descZh = '';
    detailState.translated = false;
    detailState.translating = false;
    detailState.readmeZhAuto = state.zhCache[a.id] || '';

    var idx = APPS.indexOf(a);
    byId('detailInitial').textContent = initial(a);
    byId('detailAvatar').querySelector('.st-avatar-initial').style.background = toneOf(idx < 0 ? 0 : idx);
    byId('detailSlug').textContent = a.owner + ' / ' + a.repo;
    byId('detailTitle').textContent = a.name;
    byId('detailDev').textContent = '由 ' + a.owner + ' 开发 ›';
    byId('detailVersion').textContent = a.version;
    byId('detailDesc').textContent = a.desc;
    byId('detailTranslate').textContent = '译为中文';

    var detailStats = [];
    if (a.stars > 50) detailStats.push(statHtml('Star', fmtStars(a.stars)));
    detailStats.push(statHtml('Fork', fmtStars(a.forks)));
    detailStats.push(statHtml('发布数', String(a.releases)));
    detailStats.push(statHtml('Issue', String(a.issues)));
    detailStats.push(statHtml('语言', a.lang));
    detailStats.push(statHtml('协议', a.license));
    byId('detailStats').innerHTML = detailStats.join('');
    var heart = byId('detailHeart');
    var loved = state.favs.indexOf(a.id) >= 0;
    heart.classList.toggle('is-loved', loved);
    heart.setAttribute('aria-pressed', String(loved));
    heart.setAttribute('aria-label', loved ? '取消收藏' : '收藏');
    renderDetailStar();

    renderInstallAssets(a);
    // README：按自动加载开关
    if (state.autoReadme) {
      loadReadme(a, token);
      probeChineseReadme(a, token);
    } else {
      detailState.readmeState = 'disabled';
      renderReadmeBox();
    }
    setReadme(false);

    byId('detailLayer').classList.remove('hidden');
    byId('detailLayer').setAttribute('aria-hidden', 'false');

    // 记入最近查看
    state.recent = [a.id].concat(state.recent.filter(function (x) { return x !== a.id; })).slice(0, 30);
    writeStore('ss_tv_recent', state.recent);
    syncState();
  }

  function closeDetail() {
    byId('detailLayer').classList.add('hidden');
    byId('detailLayer').setAttribute('aria-hidden', 'true');
    focus.refresh();
    syncState();
  }

  function toggleFav(id) {
    var i = state.favs.indexOf(id);
    if (i >= 0) state.favs.splice(i, 1); else state.favs.push(id);
    writeStore('ss_tv_favs', state.favs);
    var heart = byId('detailHeart');
    if (heart) {
      var loved = state.favs.indexOf(id) >= 0;
      heart.classList.toggle('is-loved', loved);
      heart.setAttribute('aria-pressed', String(loved));
      heart.setAttribute('aria-label', loved ? '取消收藏' : '收藏');
    }
  }

  /* ── 详情翻译：在线优先，失败保留原文；简介先回填，README 带进度 ── */
  function setTranslateLabel(text) {
    var btn = byId('detailTranslate');
    if (btn) btn.textContent = text;
  }
  function runDetailTranslation(token) {
    var d = detailState;
    d.translating = true;
    setTranslateLabel('翻译中…');
    var origDesc = d.app.desc || '';

    // 简介先返回先回填
    translatePlain(origDesc).then(function (out) {
      if (d.token !== token) return;
      d.descZh = out || origDesc;
      byId('detailDesc').textContent = d.descZh;
    });

    var markdown = d.readmeState === 'ready' ? d.readme : '';
    // 仓库自带中文说明优先：有就不机翻，直接展示
    var autoZh = d.readmeZhAuto || state.zhCache[d.app.id] || '';
    var readmePromise;
    if (autoZh) {
      readmePromise = Promise.resolve(autoZh);
    } else if (markdown) {
      readmePromise = d.readmeZh ? Promise.resolve(d.readmeZh)
        : translateMarkdown(markdown, function (done, total) {
            if (d.token === token) setTranslateLabel('翻译中… ' + done + '/' + total);
          }).then(function (out) { return out || markdown; });
    } else readmePromise = Promise.resolve('');

    readmePromise.then(function (readmeOut) {
      if (d.token !== token) return;
      d.translating = false;
      d.translated = true;
      if (markdown) d.readmeZh = readmeOut;
      renderReadmeBox();
      setTranslateLabel('显示原文');
    }).catch(function () {
      if (d.token !== token) return;
      d.translating = false;
      d.translated = false;
      renderReadmeBox();
      setTranslateLabel('译为中文');
    });
  }
  function onTranslateDetail() {
    var d = detailState;
    if (!d.app || d.translating) return;
    var token = d.token;
    if (d.translated) {
      // 切回原文
      d.translated = false;
      byId('detailDesc').textContent = d.app.desc || '';
      renderReadmeBox();
      setTranslateLabel('译为中文');
      return;
    }
    runDetailTranslation(token);
  }

  /* ── 代理浮层 ──────────────────────────────────────────────────────────── */
  // 1.1.1：原来的 host:port 「HTTP 代理」只是存了个字符串、从未进过请求；
  // 现在改成真生效的请求网关（https:// 反代前缀），命中 GitHub 域名时改写地址。
  var PROXY_KEY = 'ss_tv_proxy';
  var GATEWAY_HOSTS = ['https://api.github.com/', 'https://github.com/', 'https://raw.githubusercontent.com/', 'https://codeload.github.com/', 'https://objects.githubusercontent.com/'];
  function viaGateway(url) {
    var g = loadProxy();
    if (!g) return url;
    var target = String(url || '');
    for (var i = 0; i < GATEWAY_HOSTS.length; i += 1) {
      if (target.indexOf(GATEWAY_HOSTS[i]) === 0) return g.replace(/\/+$/, '') + '/' + target;
    }
    return target;
  }
  function loadProxy() { return readStore(PROXY_KEY, ''); }
  function renderProxySub() {
    var p = loadProxy();
    byId('proxySub').textContent = p || '未设置（使用系统网络 / VPN）';
    var tag = byId('proxyTag');
    tag.textContent = p ? '已设置' : '未设置';
    tag.classList.toggle('is-good', !!p);
  }
  function openProxy() {
    byId('proxyInput').value = loadProxy();
    byId('proxyLayer').classList.remove('hidden');
    syncState();
  }
  function closeProxy() { byId('proxyLayer').classList.add('hidden'); focus.refresh(); syncState(); }
  function saveProxy() {
    var v = byId('proxyInput').value.trim();
    if (v && !/^https?:\/\//i.test(v)) { showToast('网关要填 https:// 开头的地址'); return; }
    writeStore(PROXY_KEY, v); closeProxy(); renderProxySub();
  }
  function clearProxy() { writeStore(PROXY_KEY, ''); closeProxy(); renderProxySub(); }

  /* ── 事件绑定 ─────────────────────────────────────────────────────────── */
  function bindEvents() {
    // 侧栏导航
    document.querySelectorAll('.st-side-nav-btn[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () { showView(b.dataset.nav); });
    });

    // 榜单分段
    byId('feedSegment').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-kind]'); if (!btn) return;
      state.feedKind = btn.dataset.kind;
      this.querySelectorAll('[data-kind]').forEach(function (b) {
        var on = b === btn; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
      });
      resetPage('feedSlot');
      renderDiscover();
      if (state.feedKind === 'star') loadStarFeed();
      else loadDiscovery(state.feedKind);
    });

    // 布局切换
    byId('layoutToggle').addEventListener('click', function () {
      state.layout = state.layout === 'grid' ? 'list' : 'grid';
      writeStore('ss_layout', state.layout);
      applyLayout();
    });

    // GitHub 账号浮层与检查更新
    var ghRow = byId('ghRow');
    if (ghRow) ghRow.addEventListener('click', openGh);
    var ghSaveBtn = byId('ghSave');
    if (ghSaveBtn) ghSaveBtn.addEventListener('click', saveGh);
    var ghCancelBtn = byId('ghCancel');
    if (ghCancelBtn) ghCancelBtn.addEventListener('click', closeGh);
    var ghLogoutBtn = byId('ghLogout');
    if (ghLogoutBtn) ghLogoutBtn.addEventListener('click', logoutGh);
    var ghInput = byId('ghInput');
    if (ghInput) ghInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === 'NumpadEnter' || e.keyCode === 13) { e.preventDefault(); saveGh(); }
    });
    var checkUpdateBtn = byId('checkUpdateBtn');
    if (checkUpdateBtn) checkUpdateBtn.addEventListener('click', checkSelfUpdate);

    // 分类 / 语言 chips 单选
    document.querySelectorAll('.st-rail').forEach(function (rail) {
      rail.addEventListener('click', function (e) {
        var btn = e.target.closest('.st-chip[data-group]'); if (!btn) return;
        var group = btn.dataset.group, key = btn.dataset.key;
        rail.querySelectorAll('.st-chip[data-group="' + group + '"]').forEach(function (b) {
          b.classList.toggle('is-on', b === btn);
        });
        if (group === 'category') {
          state.category = key; resetPage('feedSlot'); renderDiscover();
          if (rail.id === 'discoverCategories') ensureCategoryFallback();
        }
        else if (group === 'lang') { state.lang = key; resetPage('searchResults'); runSearch(); }
      });
    });

    // 排序 chips
    byId('searchSorts').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-sort]'); if (!btn) return;
      state.sort = btn.dataset.sort;
      this.querySelectorAll('[data-sort]').forEach(function (b) { b.classList.toggle('is-on', b === btn); });
      resetPage('searchResults');
      runSearch();
    });

    // 平台 chips：单选 toggle，再点当前项回到“全部”
    var flagRail = byId('searchFlags');
    if (flagRail) flagRail.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-flag]'); if (!btn) return;
      var flag = btn.dataset.flag;
      state.flag = state.flag === flag ? 'all' : flag;
      this.querySelectorAll('[data-flag]').forEach(function (b) {
        b.classList.toggle('is-on', b.dataset.flag === state.flag);
      });
      resetPage('searchResults');
      renderSearch();
    });

    // 搜索
    function doSearch() {
      runSearch();
      // 提交后焦点落到结果首卡片；无结果则离开输入框，收起键盘观感
      var cards = document.querySelectorAll('#searchResults .tv-card');
      if (cards.length) focus.apply(cards[0]);
      else { var qi = byId('qInput'); if (qi) { try { qi.blur(); } catch (e) {} } }
    }
    var inputTimer = null;
    byId('qSubmit').addEventListener('click', doSearch);
    byId('qClear').addEventListener('click', function () { byId('qInput').value = ''; runSearch(); });
    byId('searchForm').addEventListener('submit', function (e) { e.preventDefault(); doSearch(); });
    byId('qInput').addEventListener('input', function () {
      state.query = this.value;
      if (inputTimer) clearTimeout(inputTimer);
      inputTimer = setTimeout(runSearch, 250);
    });
    byId('qInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === 'NumpadEnter' || e.keyCode === 13 || e.keyCode === 10) { e.preventDefault(); doSearch(); return; }
      // 遥控器：输入框里按「下」/「右」直接跳到结果区，避免方向键只在光标里打转
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        var firstCard = document.querySelector('#searchResults .tv-card');
        var firstChip = document.querySelector('#viewSearch .st-rail .st-chip');
        if (firstCard || firstChip) { e.preventDefault(); focus.apply(firstCard || firstChip); }
      }
    });

    // 详情：卡片点击
    document.addEventListener('click', function (e) {
      // 搜索浮层：发现页右上入口打开，浮层内「关闭」或返回键收起
      var sBtn = e.target.closest ? e.target.closest('#searchOpen, #searchClose') : null;
      if (sBtn) {
        if (sBtn.id === 'searchClose') closeSearch(); else openSearch();
        return;
      }
      // 建议词回填：最近搜索 / 热搜词
      var sug = e.target.closest ? e.target.closest('[data-act="use-suggestion"]') : null;
      if (sug) {
        var qi = byId('qInput');
        qi.value = sug.dataset.q || '';
        doSearch();
        return;
      }
      var card = e.target.closest ? e.target.closest('.tv-card') : null;
      if (card) {
        var app = lookupApp(card.dataset.cardId);
        openDetail(app); return;
      }
      var heart = e.target.closest ? e.target.closest('#detailHeart') : null;
      if (heart) { toggleFav(a_current.id); return; }
      var starBtn = e.target.closest ? e.target.closest('[data-star-toggle]') : null;
      if (starBtn) { toggleDetailStar(starBtn); return; }

      // 安装包：原链接 / 镜像
      var actBtn = e.target.closest ? e.target.closest('[data-act="open-url"], [data-act="mirror-url"]') : null;
      if (actBtn) {
        var url = actBtn.dataset.url || '';
        if (!url) return;
        if (actBtn.dataset.act === 'mirror-url') {
          showToast('正在选择可用镜像…');
          pickMirror().then(function (prefix) {
            openExternal(mirrorLink(prefix, url));
          }).catch(function () { openExternal(url); });
        } else {
          openExternal(url);
        }
        return;
      }

      var tool = e.target.closest ? e.target.closest('.st-tool') : null;
      if (tool) {
        if (tool.dataset.tool === 'doubao' && a_current) {
          // TV 端分享到豆包网页版（手机端才走豆包 APP，保持区别）
          var doubaoMsg = composeDoubaoMessage(a_current);
          var openDoubaoWeb = function () { openExternal('https://www.doubao.com/chat/'); };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(doubaoMsg).then(function () { showToast('已复制，正在打开豆包'); openDoubaoWeb(); }).catch(function () { showToast('复制失败，仍打开豆包'); openDoubaoWeb(); });
          } else {
            openDoubaoWeb();
          }
        }
        if (tool.dataset.tool === 'copy' && a_current) {
          openExternal(githubUrl(a_current));
        }
        if (tool.dataset.tool === 'share' && a_current) {
          var shareUrl = githubUrl(a_current);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(shareUrl).then(function () { showToast('已复制 GitHub 链接'); }).catch(function () { showToast('复制失败'); });
          } else {
            showToast('当前环境不支持复制');
          }
        }
        return;
      }
    });

    // 翻译按钮
    byId('detailTranslate').addEventListener('click', onTranslateDetail);

    // README 折叠
    byId('readmeToggleLabel').addEventListener('click', function () {
      setReadme(byId('readmeWrap').classList.contains('is-collapsed'));
    });

    // 收藏/最近工具钮
    byId('favRefreshBtn').addEventListener('click', function () { checkFavoriteUpdates(true); });

    byId('favExportBtn').addEventListener('click', function () {
      var ids = state.favs.slice();
      var blob = new Blob([JSON.stringify(ids, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'StarScout-favorites.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 500);
      showToast('已导出 ' + ids.length + ' 个收藏');
    });

    byId('favImportBtn').addEventListener('click', function () { byId('favFileInput').click(); });
    byId('favFileInput').addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var parsed;
        try { parsed = JSON.parse(String(reader.result || '')); } catch (e) { showToast('JSON 格式无效'); return; }
        var arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.favorites) ? parsed.favorites : null);
        if (!arr) { showToast('需要 owner/repo 数组'); return; }
        var seen = {};
        state.favs.forEach(function (id) { seen[id] = 1; });
        var added = 0;
        arr.forEach(function (entry) {
          var id = typeof entry === 'string' ? entry.trim() : (entry && typeof entry.id === 'string' ? entry.id.trim() : '');
          if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id)) return;
          if (!byIdMap[id] || seen[id]) return;
          seen[id] = 1; state.favs.push(id); added++;
        });
        writeStore('ss_tv_favs', state.favs); renderFavs();
        showToast(added ? ('已导入 ' + added + ' 个收藏') : '没有可导入的新收藏');
      };
      reader.readAsText(f);
      this.value = '';
    });

    // 主题 / 配色 / 字号
    function syncThemeSwitch() {
      var sw = byId('themeSwitch');
      sw.classList.toggle('is-on', state.theme === 'dark');
      sw.setAttribute('aria-checked', String(state.theme === 'dark'));
    }
    function toggleTheme() {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = state.theme;
      writeStore('ss_tv_theme', state.theme);
      syncThemeSwitch();
    }
    byId('themeBtn').addEventListener('click', toggleTheme);
    byId('themeSwitch').addEventListener('click', toggleTheme);

    var ACCENT_CYCLE = ['blue', 'teal', 'purple', 'orange'];
    byId('accentBtn').addEventListener('click', function () {
      var next = ACCENT_CYCLE[(ACCENT_CYCLE.indexOf(state.accent) + 1) % ACCENT_CYCLE.length];
      state.accent = next;
      document.documentElement.dataset.accent = next;
      writeStore('ss_tv_accent', next);
      var grp = byId('swatchGroup');
      if (grp) grp.querySelectorAll('.st-swatch').forEach(function (b) {
        var on = b.dataset.accent === next;
        b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
      });
    });

    byId('fontGroup').addEventListener('click', function (e) {
      var btn = e.target.closest('.st-font-btn'); if (!btn) return;
      state.font = btn.dataset.size;
      writeStore('ss_tv_font', state.font);
      this.querySelectorAll('.st-font-btn').forEach(function (b) { b.classList.toggle('is-on', b === btn); });
    });

    byId('swatchGroup').addEventListener('click', function (e) {
      var btn = e.target.closest('.st-swatch'); if (!btn) return;
      state.accent = btn.dataset.accent;
      document.documentElement.dataset.accent = state.accent;
      writeStore('ss_tv_accent', state.accent);
      this.querySelectorAll('.st-swatch').forEach(function (b) {
        var on = b === btn; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
      });
    });

    // 偏好开关：自动加载 README / 自动检查收藏更新
    function syncPrefSwitch(sw) {
      var pref = sw.dataset.pref;
      var on = pref === 'autoReadme' ? state.autoReadme : state.autoCheckFav;
      sw.classList.toggle('is-on', on);
      sw.setAttribute('aria-checked', String(on));
    }
    document.querySelectorAll('[data-toggle-switch]').forEach(function (sw) {
      syncPrefSwitch(sw);
      sw.addEventListener('click', function () {
        var pref = sw.dataset.pref;
        if (!pref) return;
        var on = !sw.classList.contains('is-on');
        sw.classList.toggle('is-on', on);
        sw.setAttribute('aria-checked', String(on));
        if (pref === 'autoReadme') { state.autoReadme = on; writeStore('ss_tv_autoreadme', on); }
        if (pref === 'autoCheckFav') { state.autoCheckFav = on; writeStore('ss_tv_autocheckfav', on); }
      });
    });

    // 清空最近查看（最近页 + 设置页）
    function clearRecentAll() {
      state.recent = []; writeStore('ss_tv_recent', state.recent); renderRecent(); showToast('已清空最近查看');
    }
    if (byId('recentClearBtn')) byId('recentClearBtn').addEventListener('click', clearRecentAll);
    if (byId('clearRecentBtn')) byId('clearRecentBtn').addEventListener('click', clearRecentAll);
    // 清空搜索记录
    if (byId('clearSearchBtn')) byId('clearSearchBtn').addEventListener('click', function () {
      state.searchStats = { total: 0, items: [] };
      writeStore('ss_tv_searchstats', state.searchStats);
      showToast('已清空搜索记录');
      renderSearch();
    });
    // 清理可重新加载的浏览/译文缓存（保留收藏、偏好、最近、搜索历史）
    if (byId('clearCacheBtn')) byId('clearCacheBtn').addEventListener('click', function () {
      state.readmeCache = {}; state.releasesCache = {}; state.trCache = {}; state.tags = { seen: {}, latest: {} };
      writeStore('ss_tv_readme', state.readmeCache);
      writeStore('ss_tv_releases', state.releasesCache);
      writeStore('ss_tv_trcache', state.trCache);
      writeStore('ss_tv_tags', state.tags);
      showToast('已清理浏览缓存与译文缓存');
    });

    // 代理
    byId('proxyRow').addEventListener('click', openProxy);
    byId('proxyCancel').addEventListener('click', closeProxy);
    byId('proxySave').addEventListener('click', saveProxy);
    byId('proxyClear').addEventListener('click', clearProxy);

    // 初始化外观
    var savedTheme = readStore('ss_tv_theme', '');
    if (savedTheme) state.theme = savedTheme;
    var savedAccent = readStore('ss_tv_accent', '');
    if (savedAccent) state.accent = savedAccent;
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.dataset.accent = state.accent;
    syncThemeSwitch();
    var grpF = byId('fontGroup');
    if (grpF) grpF.querySelectorAll('.st-font-btn').forEach(function (b) { b.classList.toggle('is-on', b.dataset.size === state.font); });
    var grpA = byId('swatchGroup');
    if (grpA) grpA.querySelectorAll('.st-swatch').forEach(function (b) {
      var on = b.dataset.accent === state.accent;
      b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
    });
    renderProxySub();
  }

  /* ── 遥控器 D-pad 焦点层 ─────────────────────────────────────────────── */
  var FOCUS_SEL = 'button, a[href], .tv-card, input, [role="switch"], [tabindex="0"]';
  var INPUT_SEL = 'input, textarea, select, [contenteditable="true"]';

  var focus = (function () {
    var current = null;
    var stack = [];
    var wasOpen = false;
    var onBoundary = null;
    var onFocusChange = null;
    var zone = 'nav'; // nav=侧栏导航, content=列表/内容区, layer=弹窗

    function visible(el) {
      if (!el || el.disabled) return false;
      if (el.closest('[hidden]')) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function openLayer() {
      var layers = ['searchLayer', 'proxyLayer', 'detailLayer', 'ghLayer'].filter(function (id) {
        var l = byId(id); return l && !l.classList.contains('hidden');
      });
      return layers.length ? byId(layers[layers.length - 1]) : null;
    }

    function collect() {
      var layer = openLayer();
      var nodes;
      if (layer) {
        var sheet = layer.querySelector('.tv-sheet') || layer;
        nodes = Array.prototype.slice.call(sheet.querySelectorAll(FOCUS_SEL));
        nodes = nodes.filter(function (el) { return layer.contains(el) && visible(el); });
      } else {
        nodes = Array.prototype.slice.call(document.querySelectorAll(FOCUS_SEL));
        nodes = nodes.filter(function (el) {
          if (!visible(el)) return false;
          if (el.closest('.tv-overlay')) return false;
          var view = el.closest('.st-view');
          if (view && !view.classList.contains('is-on')) return false;
          return true;
        });
      }
      // 卡片整体作为焦点单元，剔除其内部按钮
      nodes = nodes.filter(function (el) {
        var card = el.closest('.tv-card');
        return card ? card === el : true;
      });
      return nodes;
    }

    function clearFocus() {
      if (current) current.classList.remove('tv-focus');
      current = null;
    }

    function apply(el) {
      if (!el) return;
      clearFocus();
      current = el;
      if (el.closest('.tv-overlay')) zone = 'layer';
      else if (el.closest('.st-side-nav')) zone = 'nav';
      else zone = 'content';
      el.classList.add('tv-focus');
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      var isInput = !!(el.matches && el.matches(INPUT_SEL));
      // 输入框仅做视觉聚焦，方向键移上去不抢占原生焦点、不弹系统键盘；确认键再聚焦
      if (!isInput) {
        try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
      }
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (onFocusChange) onFocusChange();
    }

    function center(el) {
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r };
    }

    function move(dir) {
      var items = collect();
      if (!items.length) return;
      var live = document.activeElement;
      // 仅当当前焦点元素已失效（被卸载/不可见）时，才用原生焦点元素补上；
      // 输入框不抢原生焦点，不能被旧的 activeElement 带偏
      if ((!current || items.indexOf(current) === -1) && live && items.indexOf(live) !== -1) current = live;
      if (!current || items.indexOf(current) === -1) { apply(items[0]); return; }

      // 网格边界：卡片位于当前页首/尾行或首/尾列，继续推方向键则翻页
      if (current.classList.contains('tv-card') && onBoundary) {
        var feed = current.closest('.st-feed');
        if (feed) {
          var cards = Array.prototype.slice.call(feed.querySelectorAll('.tv-card'));
          var idx = cards.indexOf(current);
          var cols = 3, row = Math.floor(idx / cols), col = idx % cols;
          var info = pgMap[feed.id];
          var lastRow = Math.floor((cards.length - 1) / cols);
          var hit = false;
          if (dir === 'down' && row === lastRow && info && info.page + 1 < info.pages) hit = true;
          else if (dir === 'right' && col === cols - 1 && info && info.page + 1 < info.pages) hit = true;
          else if (dir === 'up' && row === 0 && info && info.page > 0) hit = true;
          else if (dir === 'left' && col === 0 && info && info.page > 0) hit = true;
          if (hit) { onBoundary(dir); return; }
        }
      }

      // 仅设置页：上下按行相邻，左右在同组内相邻；其余界面（侧栏/筛选/卡片）走下方几何匹配
      if (current.closest('#viewSettings')) {
        var sIdx = items.indexOf(current);
        var sRowOf = function (el) {
          return el.closest('.st-setting-row, .st-font-group, .st-swatches') || el.parentElement;
        };
        if (dir === 'up' || dir === 'down') {
          var sRow = sRowOf(current);
          for (var k = 1; k <= items.length; k++) {
            var ni = dir === 'down' ? sIdx + k : sIdx - k;
            if (ni < 0 || ni >= items.length) break;
            var el = items[ni];
            if (sRowOf(el) !== sRow) { apply(el); return; }
          }
          return;
        }
        var sNext = items[sIdx + ((dir === 'left') ? -1 : 1)];
        if (sNext && sRowOf(sNext) === sRow) apply(sNext);
        return;
      }

      // 筛选区（搜索框 / 分类·语言·排序·平台 rail / 榜单分段）：水平同行内相邻，垂直在相邻行之间移动
      var filterRow = current.closest('#searchForm, .st-rail, .st-segment');
      if (filterRow) {
        var fView = current.closest('.st-view');
        var rows = [];
        if (fView) rows = rows.concat(Array.prototype.slice.call(fView.querySelectorAll('#searchForm, .st-rail, .st-segment')));
        var frIdx = rows.indexOf(filterRow);
        var handled = false;
        if (dir === 'up' || dir === 'down') {
          var fnIdx = frIdx + (dir === 'down' ? 1 : -1);
          if (fnIdx >= 0 && fnIdx < rows.length) {
            var rowItems = items.filter(function (el) { return rows[fnIdx].contains(el); });
            if (rowItems.length) {
              var fc = center(current), fBest = null, fBs = Infinity;
              rowItems.forEach(function (el) {
                var ft = center(el), d = Math.abs(ft.x - fc.x);
                if (d < fBs) { fBs = d; fBest = el; }
              });
              apply(fBest);
              handled = true;
            }
          }
        } else {
          var sameRow = items.filter(function (el) { return filterRow.contains(el); });
          var si = sameRow.indexOf(current);
          var fNext = sameRow[si + (dir === 'left' ? -1 : 1)];
          if (fNext) { apply(fNext); handled = true; }
        }
        // 组内无相邻候选（筛选边界外）：放行到下方几何最近邻，落到卡片网格或相邻工具钮
        if (handled) return;
      }

      var c = center(current), best = null, bestScore = Infinity;
      var curNav = !!current.closest('.st-side-nav');
      items.forEach(function (el) {
        if (el === current) return;
        // 垂直方向只在同侧（侧栏 / 主内容区）内比较，避免侧栏按钮干扰主区上下导航
        var elNav = !!el.closest('.st-side-nav');
        if ((dir === 'up' || dir === 'down') && curNav !== elNav) return;
        var t = center(el), dx = t.x - c.x, dy = t.y - c.y;
        var vertical = dir === 'up' || dir === 'down';
        var overlap, forward, score;
        if (vertical) {
          overlap = !(t.r.right < c.r.left || t.r.left > c.r.right);
          forward = dir === 'up' ? c.y - t.y : t.y - c.y;
          if (forward <= 0) return;
          score = overlap ? forward : forward + 2000 + Math.abs(dx);
        } else {
          overlap = !(t.r.bottom < c.r.top || t.r.top > c.r.bottom);
          forward = dir === 'left' ? c.x - t.x : t.x - c.x;
          if (forward <= 0) return;
          score = overlap ? forward : forward + 2000 + Math.abs(dy);
        }
        if (score < bestScore) { bestScore = score; best = el; }
      });
      if (best) apply(best);
    }

    function activate(el) {
      if (!el) return;
      var card = el.closest('.tv-card');
      if (card && card === el) { card.click(); return; }
      if (el.matches && el.matches(INPUT_SEL)) {
        // 确认键才真正聚焦输入框，弹出系统键盘
        try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
        el.click();
        return;
      }
      el.click();
    }

    function onKey(ev) {
      var target = ev.target;
      if (target && target.closest && target.closest(INPUT_SEL)) return; // 输入框交系统输入法
      switch (ev.key) {
        case 'ArrowUp': case 'ArrowDown': case 'ArrowLeft': case 'ArrowRight':
          ev.preventDefault(); move(ev.key.replace('Arrow', '').toLowerCase()); break;
        case 'Enter': case 'NumpadEnter': case ' ':
          if (!current) return;
          ev.preventDefault(); activate(current); break;
        case 'Escape':
          // 返回栈：代理 → 详情 → 列表（由全局事件统一处理，这里仅交还焦点）
          break;
      }
    }

    function onClickSync(ev) {
      var el = ev.target && ev.target.closest && ev.target.closest(FOCUS_SEL);
      if (el && visible(el)) {
        var card = el.closest('.tv-card');
        apply(card || el);
      }
    }

    function refresh() {
      var layer = openLayer();
      if (layer && !wasOpen) {
        if (current) stack.push(current);
        var items = collect();
        // 搜索浮层打开时焦点先落搜索框（与手机版一致），其余浮层落第一个可操作项
        var first = (layer.id === 'searchLayer' && byId('qInput')) ? byId('qInput') : null;
        if (first && items.indexOf(first) !== -1) apply(first);
        else if (items.length) apply(items[0]);
      } else if (!layer && wasOpen) {
        var back = stack.pop();
        if (back && document.body.contains(back)) apply(back);
        else { var home = collect(); if (home.length) apply(home[0]); }
      } else {
        var items = collect();
        if (current && items.indexOf(current) === -1) clearFocus();
        if (!current && items.length) apply(items[0]);
      }
      wasOpen = !!layer;
    }

    var timer = null;
    function schedule() { if (timer) clearTimeout(timer); timer = setTimeout(refresh, 30); }

    function boot() {
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('click', onClickSync, true);
      var mo = new MutationObserver(schedule);
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      var items = collect(); if (items.length) apply(items[0]);
      setTimeout(function () { try { probeMyMemory(); } catch (ignored) {} }, 1500);
    }

    return {
      boot: boot,
      refresh: refresh,
      apply: apply,
      setBoundaryHook: function (fn) { onBoundary = fn; },
      setFocusChangeHook: function (fn) { onFocusChange = fn; },
      pushBeforeOpen: function () { if (current) stack.push(current); },
      currentEl: function () { return current; },
      getZone: function () { return zone; },
      resetToFirst: function () { clearFocus(); var items = collect(); if (items.length) apply(items[0]); }
    };
  })();

  /* ── 边界翻页：在当前页边缘继续推方向键时换页 ──────────────────────────── */
  function pageNav(dir) {
    var viewEl = document.querySelector('.st-view.is-on');
    if (!viewEl) return;
    var slot = viewEl.querySelector('.st-feed');
    if (!slot) return;
    var info = pgMap[slot.id];
    if (!info || info.pages <= 1) return;
    var page = pageMap[slot.id] || 0;
    var next = page;
    if ((dir === 'right' || dir === 'down') && page + 1 < info.pages) next = page + 1;
    else if ((dir === 'left' || dir === 'up') && page > 0) next = page - 1;
    else return;
    pageMap[slot.id] = next;
    var renderKey = SLOT_RENDER[slot.id];
    if (renderKey === 'discover') renderDiscover();
    else if (renderKey === 'search') renderSearch();
    else if (renderKey === 'favs') renderFavs();
    else if (renderKey === 'recent') renderRecent();
    focus.refresh();
    var cards = slot.querySelectorAll('.tv-card');
    if (cards.length) focus.apply(dir === 'left' || dir === 'up' ? cards[cards.length - 1] : cards[0]);
  }

  /* ── 逐层返回：弹窗优先关闭，二级页回发现，发现页才退出 ─────────────────── */
  function closeOpenLayer() {
    if (searchOpen()) { closeSearch(); return true; }
    if (byId('ghLayer') && !byId('ghLayer').classList.contains('hidden')) { closeGh(); return true; }
    if (!byId('proxyLayer').classList.contains('hidden')) { closeProxy(); return true; }
    if (!byId('detailLayer').classList.contains('hidden')) { closeDetail(); return true; }
    return false;
  }
  function hasOpenLayer() {
    return searchOpen() || (!!byId('ghLayer') && !byId('ghLayer').classList.contains('hidden')) ||
      !byId('proxyLayer').classList.contains('hidden') || !byId('detailLayer').classList.contains('hidden');
  }
  // 焦点是否落在侧栏底部工具按钮（主题/配色）上：这类是操作按钮，不属于导航层级
  function focusInTools() {
    var el = focus.currentEl ? focus.currentEl() : null;
    return !!(el && el.closest('.st-side-nav-tools'));
  }
  // 是否处于最顶层初始态（发现页、无弹窗、无筛选、列表在第一页顶部）：此时返回才可退出 App
  function canExit() {
    if (state.view !== 'discover') return false;
    if (hasOpenLayer()) return false;
    var zone = focus.getZone();
    if (zone === 'content' || zone === 'layer') return false;
    if (focusInTools()) return false;
    if (discoverDirty()) return false;
    if (feedOffTop()) return false;
    return true;
  }
  // 把当前视图、弹窗状态与是否可退出同步给原生壳（供返回键同步判断）
  function syncState() {
    try { if (window.StarBridge && StarBridge.notify) StarBridge.notify(state.view, hasOpenLayer(), canExit()); } catch (e) {}
  }
  // 搜索页是否偏离默认初始态（关键词 / 分类 / 语言 / 排序 / 平台）
  function searchDirty() {
    return !!(state.query.trim() || state.category !== 'all' || state.lang !== 'all' || state.sort !== 'stars' || state.flag !== 'all');
  }
  // 重置搜索页筛选回默认：清空关键词、全部分类、所有语言、星标排序、全部平台，并同步 UI
  function resetSearchFilters() {
    state.query = ''; state.category = 'all'; state.lang = 'all'; state.sort = 'stars'; state.flag = 'all';
    state.searchSource = 'local'; state.onlineList = []; state.searchLoading = false; state.searchError = '';
    var qi = byId('qInput'); if (qi) qi.value = '';
    renderCategoryRail(byId('searchCategories'), 'category', 'all');
    renderCategoryRail(byId('discoverCategories'), 'category', 'all');
    renderLanguageRail(byId('searchLanguages'), 'all');
    var srt = byId('searchSorts');
    if (srt) srt.querySelectorAll('[data-sort]').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.sort === 'stars');
    });
    var flagRail = byId('searchFlags');
    if (flagRail) flagRail.querySelectorAll('[data-flag]').forEach(function (b) { b.classList.remove('is-on'); });
    resetPage('searchResults');
    renderSearch();
  }
  // 发现页是否偏离默认初始态（分类 / 榜单分段）
  function discoverDirty() {
    return state.category !== 'all' || state.feedKind !== 'hot';
  }
  // 重置发现页筛选回默认：全部分类、热门分段，并同步 UI
  function resetDiscoverFilters() {
    state.category = 'all'; state.feedKind = 'hot';
    renderCategoryRail(byId('discoverCategories'), 'category', 'all');
    renderCategoryRail(byId('searchCategories'), 'category', 'all');
    var seg = byId('feedSegment');
    if (seg) seg.querySelectorAll('[data-kind]').forEach(function (b) {
      var on = b.dataset.kind === 'hot';
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    resetPage('feedSlot');
    renderDiscover();
  }
  // 当前列表是否偏离顶部初始位置：翻到后续页，或焦点/滚动已下移到非首项
  function feedOffTop() {
    var viewEl = document.querySelector('.st-view.is-on');
    if (!viewEl) return null;
    var slot = viewEl.querySelector('.st-feed');
    if (!slot) return null;
    var offPage = (pageMap[slot.id] || 0) > 0;
    var firstItem = slot.querySelector('.tv-card');
    var currentEl = focus.currentEl ? focus.currentEl() : null;
    // 仅当焦点位于当前列表内部、且不是首项时才算下移；焦点在侧栏等其他控件不计入
    var offFocus = !!(firstItem && currentEl && slot.contains(currentEl) && currentEl !== firstItem);
    if (!offPage && !offFocus) return null;
    return { slot: slot, offPage: offPage };
  }
  // 当前列表回到第一页、滚动归顶（不判断状态，直接执行归顶动作）
  function resetListTop() {
    var viewEl = document.querySelector('.st-view.is-on');
    if (!viewEl) return;
    var slot = viewEl.querySelector('.st-feed');
    if (!slot) return;
    if ((pageMap[slot.id] || 0) > 0) {
      pageMap[slot.id] = 0;
      var k = SLOT_RENDER[slot.id];
      if (k === 'discover') renderDiscover();
      else if (k === 'search') renderSearch();
      else if (k === 'favs') renderFavs();
      else if (k === 'recent') renderRecent();
    }
    var sc = slot;
    while (sc && sc !== document.body) {
      if (sc.scrollTop > 0) sc.scrollTop = 0;
      sc = sc.parentElement;
    }
  }
  // 焦点回到当前主页的侧栏入口（导航层），留在本页
  function focusBackToNav() {
    var navBtn = document.querySelector('.st-side-nav-btn[data-nav="' + state.view + '"]');
    if (navBtn) focus.apply(navBtn);
    else focus.resetToFirst();
  }
  function goBack() {
    // 1. 弹窗优先关闭，回到弹窗所属主页（保留当前列表结果）
    if (closeOpenLayer()) { syncState(); return true; }
    // 1b. 侧栏底部工具按钮（主题/配色）：焦点回到当前页侧栏入口，留在本页，不退出
    if (focusInTools()) { focusBackToNav(); syncState(); return true; }
    // 2. 列表型二级页（搜索/发现/收藏/最近）：归顶 + 重置偏离筛选 + 焦点回本页侧栏，一步完成
    if (focus.getZone() === 'content' && state.view !== 'settings') {
      resetListTop();
      if (state.view === 'discover' && discoverDirty()) resetDiscoverFilters();
      focusBackToNav();
      syncState();
      return true;
    }
    // 3. 导航层：兜底清掉本页残留的筛选条件（理论上第 2 步已清）
    if (state.view === 'discover' && discoverDirty()) { resetDiscoverFilters(); focusBackToNav(); syncState(); return true; }
    // 4. 其余二级主页（含设置页）回到发现首页；发现首页再返回才退出
    if (state.view !== 'discover') { showView('discover', { noPush: true }); return true; }
    return false;
  }
  function onEscape() { goBack(); }
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    var t = ev.target;
    if (t && t.closest && t.closest(INPUT_SEL)) return;
    onEscape();
  });
  window.StarScoutTV = {
    get currentView() { return state.view; },
    hasLayer: function () { return hasOpenLayer(); },
    isTopLevel: function () { return canExit(); },
    back: function () { return goBack(); }
  };

  /* ── 1920×1080 整屏等比缩放 ──────────────────────────────────────────── */
  function fit() {
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    byId('tvStage').style.transform = 'scale(' + s + ')';
  }
  window.addEventListener('resize', fit);

  /* ── 版本显示：与 data.js 的 RELEASE 同源，三端版本号统一 ───────────────── */
  function fillVersion() {
    var rel = D.RELEASE || {};
    var label = rel.version ? ('v' + rel.version) : 'v1.0.8';
    var a = byId('appVersion'); if (a) a.textContent = label;
    var b = byId('appVersionFooter'); if (b) b.textContent = label;
  }

  /* ── 启动 ─────────────────────────────────────────────────────────────── */
  function init() {
    fillVersion();
    renderCategoryRail(byId('discoverCategories'), 'category', state.category);
    renderCategoryRail(byId('searchCategories'), 'category', state.category);
    renderLanguageRail(byId('searchLanguages'), state.lang);
    bindEvents();
    renderGhRow();
    renderStarSegment();
    restoreIndex();
    renderDiscover();
    renderSearch();
    renderFavs();
    renderRecent();
    applyLayout();
    fit();
    loadDiscovery('hot');
    focus.setBoundaryHook(pageNav);
    focus.setFocusChangeHook(syncState);
    focus.boot();
    syncState();
    // 平台可用性索引：一份缓存先垫上，再异步刷新一次；到了就重算平台并重绘
    if (applyIndexPlatforms()) { renderDiscover(); renderFavs(); renderRecent(); }
    loadIndex().then(function (ok) {
      if (!ok) return;
      if (applyIndexPlatforms()) { renderDiscover(); renderFavs(); renderRecent(); renderSearch(); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
