/* StarScout TV 版 —— 独立前端。
 * 数据来自 data.js 的离线目录 StarScoutData；不依赖手机端 app.js。
 * 包含：五屏渲染、本地偏好（收藏/最近/布局/主题/配色/字号/代理）、遥控器 D-pad 焦点层。
 * 键位：↑↓←→ 方向，Enter/Space 为 OK，Escape 逐层返回；输入框聚焦时不拦截。 */
(function () {
  'use strict';

  var D = window.StarScoutData || {};
  var byId = function (id) { return document.getElementById(id); };

  /* ── 数据整理 ─────────────────────────────────────────────────────────── */
  function inferPlatforms(raw) {
    var set = { windows: 1, macos: 1, linux: 1, source: 1 };
    var cross = ['Dart', 'Kotlin', 'Swift', 'Java', 'C#'];
    if (cross.indexOf(raw.lang) >= 0) { set.android = 1; set.ios = 1; }
    if (['tools', 'media', 'network', 'efficiency'].indexOf(raw.category) >= 0 && (raw.downloads || 0) > 0) {
      set.tv = 1; set.android = 1;
    }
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

  var state = {
    view: 'discover',
    feedKind: 'hot',
    layout: readStore('ss_layout', 'grid') === 'list' ? 'list' : 'grid',
    category: 'all',
    lang: 'all',
    sort: 'stars',
    query: '',
    favs: readStore('ss_tv_favs', []),
    recent: readStore('ss_tv_recent', []),
    theme: document.documentElement.dataset.theme || 'dark',
    accent: document.documentElement.dataset.accent || 'blue',
    font: readStore('ss_tv_font', 'normal')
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
          '<span class="st-stat"><span class="st-star-glyph">★</span>' + fmtStars(a.stars) + '</span>' +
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

  function discoverList() {
    var list = APPS.slice();
    if (state.category !== 'all') list = list.filter(function (a) { return a.category === state.category; });
    if (state.feedKind === 'fresh') list.sort(function (x, y) { return x.updatedHours - y.updatedHours; });
    else if (state.feedKind === 'updated') list.sort(function (x, y) { return y.updatedHours - x.updatedHours; });
    else list.sort(function (x, y) { return y.stars - x.stars; });
    return list;
  }

  function searchList() {
    var q = state.query.trim().toLowerCase();
    var list = APPS.slice();
    if (state.category !== 'all') list = list.filter(function (a) { return a.category === state.category; });
    if (state.lang !== 'all') list = list.filter(function (a) { return a.lang === state.lang; });
    if (q) list = list.filter(function (a) {
      var hay = (a.name + ' ' + a.owner + ' ' + a.repo + ' ' + a.desc + ' ' + a.topics.join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    if (state.sort === 'updated') list.sort(function (x, y) { return y.updatedHours - x.updatedHours; });
    else if (state.sort === 'name') list.sort(function (x, y) { return x.name.localeCompare(y.name); });
    else list.sort(function (x, y) { return y.stars - x.stars; });
    return list;
  }

  function renderDiscover() {
    renderFeed('feedSlot', discoverList(), '这个分类下暂时没有应用。');
  }

  function renderSearch() {
    var list = searchList();
    renderFeed('searchResults', list, '没有匹配的应用，换个关键词试试。');
    var meta = byId('queryMeta');
    if (meta) meta.querySelector('.st-meta-text').textContent = '本地匹配 · 共 ' + list.length + ' 个结果';
  }

  function renderFavs() {
    var list = state.favs.map(function (id) { return byIdMap[id]; }).filter(Boolean);
    renderFeed('favList', list, '还没有收藏的应用，在发现页选中卡片即可收藏。');
  }

  function renderRecent() {
    var list = state.recent.map(function (id) { return byIdMap[id]; }).filter(Boolean);
    renderFeed('recentList', list, '暂无最近查看记录。');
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

  function showView(name) {
    state.view = name;
    ['discover', 'search', 'favorites', 'recent', 'settings'].forEach(function (n) {
      var sec = byId('view' + n[0].toUpperCase() + n.slice(1));
      if (sec) sec.classList.toggle('is-on', n === name);
    });
    document.querySelectorAll('.st-side-nav-btn').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.nav === name);
      b.setAttribute('aria-current', b.dataset.nav === name ? 'page' : 'false');
    });
    var slotByView = { discover: 'feedSlot', search: 'searchResults', favorites: 'favList', recent: 'recentList' };
    if (slotByView[name]) resetPage(slotByView[name]);
    if (name === 'favorites') renderFavs();
    if (name === 'recent') renderRecent();
    var navBtn = document.querySelector('.st-side-nav-btn[data-nav="' + name + '"]');
    if (navBtn) focus.apply(navBtn);
    else focus.resetToFirst();
  }

  /* ── 详情浮层 ───────────────────────────────────────────────────────────── */
  function statHtml(label, value) {
    return '<div class="st-metric"><strong>' + esc(value) + '</strong><span>' + esc(label) + '</span></div>';
  }

  function assetRows(a) {
    var plats = a.platforms.slice().sort(function (x, y) {
      return PLATFORM_ORDER.indexOf(x) - PLATFORM_ORDER.indexOf(y);
    });
    return plats.map(function (pk) {
      var c = PLATFORM_CONF[pk]; if (!c) return '';
      var files;
      if (pk === 'source') files = [['Source code (zip)', '—'], ['Source code (tar.gz)', '—']];
      else {
        var base = a.repo;
        files = [[base + '-' + a.version + '-' + pk + '.pkg', a.size]];
      }
      var rows = files.map(function (f) {
        return '<div class="st-asset-row">' +
          '<div class="st-asset-meta"><span class="st-asset-name">' + esc(f[0]) + '</span><span class="st-asset-size">' + esc(f[1]) + '</span></div>' +
          '<div class="st-asset-btns">' +
            '<button type="button" class="st-outline" data-url="' + esc(githubUrl(a)) + '">原链接</button>' +
            '<button type="button" class="st-outline st-outline-accent" data-url="' + esc(githubUrl(a)) + '">镜像</button>' +
          '</div></div>';
      }).join('');
      return '<div class="st-platform-tile">' +
        '<div class="st-tile-title"><span class="st-platform-ico">' + c.icon + '</span>' + esc(c.label) +
        '<span class="st-tile-count">' + files.length + ' 个安装包</span></div>' +
        '<div class="st-asset-list">' + rows + '</div></div>';
    }).join('');
  }

  function openDetail(a) {
    if (!a) return;
    var idx = APPS.indexOf(a);
    byId('detailInitial').textContent = initial(a);
    byId('detailAvatar').querySelector('.st-avatar-initial').style.background = toneOf(idx);
    byId('detailSlug').textContent = a.owner + ' / ' + a.repo;
    byId('detailTitle').textContent = a.name;
    byId('detailDev').textContent = '由 ' + a.owner + ' 开发 ›';
    byId('detailVersion').textContent = a.version;
    byId('detailDesc').textContent = a.desc;
    byId('detailAssets').innerHTML = assetRows(a);
    byId('detailStats').innerHTML =
      statHtml('Star', fmtStars(a.stars)) +
      statHtml('Fork', fmtStars(a.forks)) +
      statHtml('发布数', String(a.releases)) +
      statHtml('Issue', String(a.issues)) +
      statHtml('语言', a.lang) +
      statHtml('协议', a.license);
    var heart = byId('detailHeart');
    var loved = state.favs.indexOf(a.id) >= 0;
    heart.classList.toggle('is-loved', loved);
    heart.setAttribute('aria-pressed', String(loved));
    heart.setAttribute('aria-label', loved ? '取消收藏' : '收藏');
    setReadme(false);
    byId('detailLayer').classList.remove('hidden');
    byId('detailLayer').setAttribute('aria-hidden', 'false');

    // 记入最近查看
    state.recent = [a.id].concat(state.recent.filter(function (x) { return x !== a.id; })).slice(0, 30);
    writeStore('ss_tv_recent', state.recent);
    focus.pushBeforeOpen();
  }

  function closeDetail() {
    byId('detailLayer').classList.add('hidden');
    byId('detailLayer').setAttribute('aria-hidden', 'true');
  }

  function setReadme(open) {
    var wrap = byId('readmeWrap');
    var lbl = byId('readmeToggleLabel');
    wrap.classList.toggle('is-collapsed', !open);
    lbl.setAttribute('aria-expanded', String(open));
    lbl.textContent = open ? '收起 ▴' : '展开全文 ▾';
    if (!wrap.dataset.loaded) {
      wrap.innerHTML = '<p>' + esc(a_current ? a_current.about || a_current.desc : '') + '</p>';
      wrap.dataset.loaded = '1';
    }
  }

  var a_current = null;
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

  /* ── 代理浮层 ──────────────────────────────────────────────────────────── */
  var PROXY_KEY = 'ss_tv_proxy';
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
  }
  function closeProxy() { byId('proxyLayer').classList.add('hidden'); }
  function saveProxy() {
    var v = byId('proxyInput').value.trim();
    if (v && !/^[^\s:]+:\d{1,5}$/.test(v)) return;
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
    });

    // 布局切换
    byId('layoutToggle').addEventListener('click', function () {
      state.layout = state.layout === 'grid' ? 'list' : 'grid';
      writeStore('ss_layout', state.layout);
      applyLayout();
    });

    // 分类 / 语言 chips 单选
    document.querySelectorAll('.st-rail').forEach(function (rail) {
      rail.addEventListener('click', function (e) {
        var btn = e.target.closest('.st-chip[data-group]'); if (!btn) return;
        var group = btn.dataset.group, key = btn.dataset.key;
        rail.querySelectorAll('.st-chip[data-group="' + group + '"]').forEach(function (b) {
          b.classList.toggle('is-on', b === btn);
        });
        if (group === 'category') { state.category = key; resetPage('feedSlot'); renderDiscover(); }
        else if (group === 'lang') { state.lang = key; resetPage('searchResults'); renderSearch(); }
      });
    });

    // 排序 chips
    byId('searchSorts').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-sort]'); if (!btn) return;
      state.sort = btn.dataset.sort;
      this.querySelectorAll('[data-sort]').forEach(function (b) { b.classList.toggle('is-on', b === btn); });
      resetPage('searchResults');
      renderSearch();
    });

    // 搜索
    function doSearch() {
      state.query = byId('qInput').value;
      resetPage('searchResults');
      renderSearch();
    }
    byId('qSubmit').addEventListener('click', doSearch);
    byId('qClear').addEventListener('click', function () { byId('qInput').value = ''; state.query = ''; resetPage('searchResults'); renderSearch(); });
    byId('searchForm').addEventListener('submit', function (e) { e.preventDefault(); doSearch(); });
    byId('qInput').addEventListener('input', function () { state.query = this.value; resetPage('searchResults'); renderSearch(); });
    byId('sideSearchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { byId('qInput').value = this.value; state.query = this.value; showView('search'); renderSearch(); }
    });

    // 详情：卡片点击
    document.addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.tv-card') : null;
      if (card) {
        var app = byIdMap[card.dataset.cardId];
        a_current = app; openDetail(app); return;
      }
      var heart = e.target.closest ? e.target.closest('#detailHeart') : null;
      if (heart) { toggleFav(a_current.id); return; }
      var outline = e.target.closest ? e.target.closest('.st-outline[data-url]') : null;
      if (outline) { window.open(outline.dataset.url, '_blank'); return; }
      var tool = e.target.closest ? e.target.closest('.st-tool') : null;
      if (tool) {
        if (tool.dataset.tool === 'doubao' && a_current) {
          var doubaoMsg = composeDoubaoMessage(a_current);
          var openDoubaoWeb = function () { window.open('https://www.doubao.com/chat/', '_blank'); };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(doubaoMsg).then(function () { toast('已复制，正在打开豆包'); openDoubaoWeb(); }).catch(function () { toast('复制失败，仍打开豆包'); openDoubaoWeb(); });
          } else {
            openDoubaoWeb();
          }
        }
        if (tool.dataset.tool === 'copy' && a_current) {
          window.open(githubUrl(a_current), '_blank');
        }
        if (tool.dataset.tool === 'share' && a_current) {
          var shareUrl = githubUrl(a_current);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(shareUrl).then(function () { toast('已复制 GitHub 链接'); }).catch(function () { toast('复制失败'); });
          } else {
            toast('当前环境不支持复制');
          }
        }
        return;
      }
    });

    // README 折叠
    byId('readmeToggleLabel').addEventListener('click', function () {
      setReadme(byId('readmeWrap').classList.contains('is-collapsed'));
    });

    // 收藏/最近工具钮
    byId('recentClearBtn').addEventListener('click', function () { state.recent = []; writeStore('ss_tv_recent', state.recent); renderRecent(); toast('已清空最近查看'); });

    var toastTimer = null;
    function toast(msg) {
      var t = byId('toast');
      t.textContent = msg; t.hidden = false;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { t.hidden = true; }, 2000);
    }

    byId('favRefreshBtn').addEventListener('click', function () { renderFavs(); toast('已刷新收藏列表'); });

    byId('favExportBtn').addEventListener('click', function () {
      var ids = state.favs.slice();
      var blob = new Blob([JSON.stringify(ids, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'StarScout-favorites.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 500);
      toast('已导出 ' + ids.length + ' 个收藏');
    });

    byId('favImportBtn').addEventListener('click', function () { byId('favFileInput').click(); });
    byId('favFileInput').addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var parsed;
        try { parsed = JSON.parse(String(reader.result || '')); } catch (e) { toast('JSON 格式无效'); return; }
        var arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.favorites) ? parsed.favorites : null);
        if (!arr) { toast('需要 owner/repo 数组'); return; }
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
        toast(added ? ('已导入 ' + added + ' 个收藏') : '没有可导入的新收藏');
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

    document.querySelectorAll('[data-toggle-switch]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        var on = sw.classList.toggle('is-on');
        sw.setAttribute('aria-checked', String(on));
      });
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

    function visible(el) {
      if (!el || el.disabled) return false;
      if (el.closest('[hidden]')) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function openLayer() {
      var layers = ['proxyLayer', 'detailLayer'].filter(function (id) {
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
      el.classList.add('tv-focus');
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function center(el) {
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r };
    }

    function move(dir) {
      var items = collect();
      if (!items.length) return;
      var live = document.activeElement;
      if (live && live !== current && items.indexOf(live) !== -1) current = live;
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

      var c = center(current), best = null, bestScore = Infinity;
      items.forEach(function (el) {
        if (el === current) return;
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
        var items = collect(); if (items.length) apply(items[0]);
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
    }

    return {
      boot: boot,
      refresh: refresh,
      apply: apply,
      setBoundaryHook: function (fn) { onBoundary = fn; },
      pushBeforeOpen: function () { if (current) stack.push(current); },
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

  /* ── ESC 逐层返回 ──────────────────────────────────────────────────────── */
  function onEscape() {
    if (!byId('proxyLayer').classList.contains('hidden')) { closeProxy(); return; }
    if (!byId('detailLayer').classList.contains('hidden')) { closeDetail(); return; }
  }
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    var t = ev.target;
    if (t && t.closest && t.closest(INPUT_SEL)) return;
    onEscape();
  });

  /* ── 1920×1080 整屏等比缩放 ──────────────────────────────────────────── */
  function fit() {
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    byId('tvStage').style.transform = 'scale(' + s + ')';
  }
  window.addEventListener('resize', fit);

  /* ── 启动 ─────────────────────────────────────────────────────────────── */
  function init() {
    renderCategoryRail(byId('discoverCategories'), 'category', state.category);
    renderCategoryRail(byId('searchCategories'), 'category', state.category);
    renderLanguageRail(byId('searchLanguages'), state.lang);
    bindEvents();
    renderDiscover();
    renderSearch();
    renderFavs();
    renderRecent();
    applyLayout();
    fit();
    focus.setBoundaryHook(pageNav);
    focus.boot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
