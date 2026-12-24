/*
 * StarScout 1.1.4 — native shell adapter.
 *
 * 这一层只做三件网页层做不到的事：
 *   1) 应用内下载 + 边下边算 SHA-256 + 校验大小（手机下载器只管下，不管对不对）；
 *   2) 交给系统安装器并回报结果（网页层只能把用户踢到浏览器）；
 *   3) 读已装应用列表，和目录比对给出「已安装 / 可更新」。
 *
 * 契约：安卓壳注册一个 StarScoutShell 对象，暴露 call(action, json) -> json；
 * 异步事件通过 window.__ssNativeEvent(json) 回推。iOS 壳没有下载安装能力，
 * 这一层在 iOS 上自动退化成「打开原链接」，不留死按钮。
 *
 * 页面不需要改自己的渲染逻辑：按钮由 installButtonHtml() 生成，点击由本文件
 * 自己的事件委托处理；进度条和提示也由本文件创建，不依赖两边各自的 CSS。
 */
(function (globalScope) {
  'use strict';

  var doc = globalScope.document;
  var KEY_MAP = 'ss-pkg-map';       // repo id -> { pkg, vn, vc, at }
  var KEY_UPDATES = 'ss-updates';   // repo id -> { version, at, url }
  var UPDATE_TTL_MS = 12 * 60 * 60 * 1000;
  var MAX_UPDATE_CHECKS = 24;
  var ABI_TOKENS = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
  // 设备 ABI → 包名里可能出现的写法（按优先级，长串在前避免 x86 误吞 x86_64）
  var ABI_SYNONYMS = {
    'arm64-v8a': ['arm64-v8a', 'arm64_v8a', 'arm64', 'aarch64'],
    'armeabi-v7a': ['armeabi-v7a', 'armeabi_v7a', 'armeabi', 'armv7', 'v7a'],
    'x86_64': ['x86_64', 'x86-64', 'x64'],
    'x86': ['x86']
  };

  var state = {
    device: null,
    installed: null,
    installedAt: 0,
    map: null,
    updates: null,
    checks: null,
    bound: null,
    eventSinkReady: false
  };

  // ── storage ──────────────────────────────────────────────────────────────────────────────────
  function readJson(key, fallback) {
    try {
      var raw = globalScope.localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try { globalScope.localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* 存不下就算了 */ }
  }

  // ── shell detection ──────────────────────────────────────────────────────────────────────────
  function shell() {
    return globalScope.StarScoutShell || null;
  }

  function page() {
    if (shell()) return 'android';
    var kit = globalScope.webkit;
    if (globalScope.__STAR_NATIVE__ === true) return 'ios';
    if (kit && kit.messageHandlers && kit.messageHandlers.starTranslate) return 'ios';
    return 'web';
  }

  function callNative(action, payload) {
    var api = shell();
    if (!api) return null;
    try {
      var raw = api.call(action, JSON.stringify(payload || {}));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (err) {
      return null;
    }
  }

  function device() {
    if (state.device) return state.device;
    var info = callNative('device', {}) || {};
    state.device = {
      abi: String(info.abi || ''),
      sdk: Number(info.sdk || 0),
      model: String(info.model || '')
    };
    return state.device;
  }

  function canInstall() {
    return page() === 'android';
  }

  // ── light-weight UI (independent of both pages' CSS) ─────────────────────────────────────────
  function ensureBar() {
    if (!doc || !doc.body) return null;
    var bar = doc.getElementById('ssNativeBar');
    if (bar) return bar;
    bar = doc.createElement('div');
    bar.id = 'ssNativeBar';
    bar.setAttribute('role', 'status');
    bar.style.cssText = [
      'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
      'max-width:min(560px,88vw)', 'padding:10px 16px', 'border-radius:14px',
      'background:rgba(18,18,22,0.92)', 'color:#fff', 'font-size:13px', 'line-height:1.4',
      'box-shadow:0 10px 30px rgba(0,0,0,0.35)', 'z-index:9999', 'display:none',
      'backdrop-filter:blur(10px)', 'pointer-events:none', 'text-align:center'
    ].join(';');
    bar.innerHTML = '<div id="ssNativeText" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>' +
      '<div id="ssNativeTrack" style="margin-top:8px;height:4px;border-radius:2px;background:rgba(255,255,255,0.22);overflow:hidden;display:none">' +
      '<div id="ssNativeFill" style="height:100%;width:0%;background:#b9a8ff;transition:width .18s ease"></div></div>';
    doc.body.appendChild(bar);
    return bar;
  }

  var barTimer = 0;

  function toast(text) {
    var bar = ensureBar();
    if (!bar) return;
    doc.getElementById('ssNativeText').textContent = String(text || '');
    doc.getElementById('ssNativeTrack').style.display = 'none';
    bar.style.display = 'block';
    if (barTimer) globalScope.clearTimeout(barTimer);
    barTimer = globalScope.setTimeout(function () { bar.style.display = 'none'; }, 2600);
  }

  function progress(text, pct) {
    var bar = ensureBar();
    if (!bar) return;
    doc.getElementById('ssNativeText').textContent = String(text || '');
    var track = doc.getElementById('ssNativeTrack');
    track.style.display = 'block';
    var fill = doc.getElementById('ssNativeFill');
    var value = Math.max(0, Math.min(100, Number(pct) || 0));
    fill.style.width = value + '%';
    bar.style.display = 'block';
    if (barTimer) globalScope.clearTimeout(barTimer);
    barTimer = 0;
  }

  function hideBar() {
    var bar = doc.getElementById('ssNativeBar');
    if (bar) bar.style.display = 'none';
  }

  // ── installed packages ───────────────────────────────────────────────────────────────────────
  function installed(force) {
    if (!canInstall()) return Promise.resolve([]);
    if (!force && state.installed && (Date.now() - state.installedAt) < 60 * 1000) {
      return Promise.resolve(state.installed);
    }
    var payload = callNative('installed', {});
    var list = payload && Array.isArray(payload.apps) ? payload.apps : [];
    state.installed = list;
    state.installedAt = Date.now();
    return Promise.resolve(list);
  }

  function packageMap() {
    if (state.map) return state.map;
    state.map = readJson(KEY_MAP, {});
    if (!state.map || typeof state.map !== 'object') state.map = {};
    return state.map;
  }

  /** 装完之后由原生回报的包名写入映射，下次就能精确比对版本。 */
  function rememberPackage(repoId, info) {
    if (!repoId || !info || !info.pkg) return;
    var map = packageMap();
    map[String(repoId)] = {
      pkg: String(info.pkg),
      vn: String(info.vn || ''),
      vc: Number(info.vc || 0),
      at: new Date().toISOString().slice(0, 10)
    };
    writeJson(KEY_MAP, map);
    state.updates = null;
  }

  function installedFor(repoId) {
    var list = state.installed || [];
    if (!repoId || !list.length) return null;
    var mapped = packageMap()[String(repoId)];
    if (mapped && mapped.pkg) {
      for (var i = 0; i < list.length; i += 1) {
        if (list[i] && String(list[i].pkg) === mapped.pkg) return list[i];
      }
    }
    // 没装过（或映射丢了）时按名称兜底：仓库名和桌面标签去掉分隔符后相等就算命中。
    var tail = String(repoId).split('/')[1] || String(repoId);
    var wanted = tail.replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (!wanted) return null;
    for (var j = 0; j < list.length; j += 1) {
      var row = list[j];
      if (!row) continue;
      var label = String(row.label || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
      if (label && (label === wanted || label.indexOf(wanted) === 0)) {
        return Object.assign({ guess: true }, row);
      }
    }
    return null;
  }

  // ── versions ────────────────────────────────────────────────────────────────────────────────
  function versionParts(text) {
    return String(text || '').replace(/^v/i, '').split(/[.\-+_]/).map(function (piece) {
      var n = parseInt(piece, 10);
      return isFinite(n) ? n : 0;
    });
  }

  function versionNewer(candidate, current) {
    var a = versionParts(candidate);
    var b = versionParts(current);
    var len = Math.max(a.length, b.length);
    for (var i = 0; i < len; i += 1) {
      var x = a[i] || 0;
      var y = b[i] || 0;
      if (x !== y) return x > y;
    }
    return false;
  }

  function updatesStore() {
    if (state.updates) return state.updates;
    state.updates = readJson(KEY_UPDATES, {});
    if (!state.updates || typeof state.updates !== 'object') state.updates = {};
    return state.updates;
  }

  /** 已装应用的更新结论：{ repoId: { version, at, url } }，只保留 12 小时内抓到的。 */
  function updateFor(repoId, installedRow) {
    var row = installedRow || installedFor(repoId);
    if (!row) return null;
    var cached = updatesStore()[String(repoId)];
    if (!cached || !cached.version) return null;
    if (versionNewer(cached.version, row.vn)) return cached;
    return null;
  }

  /**
   * 检查更新：只查已装且能匹配上的仓库，最多 24 个，12 小时内复用上次结果。
   * 走页面注入的 releases 查询（沿用它的镜像、令牌与缓存），不额外新增请求通道。
   */
  function checkUpdates(options) {
    var opt = options || {};
    if (!canInstall()) return Promise.resolve(0);
    if (state.checks) return state.checks;
    var releases = opt.releases || (state.bound && state.bound.releases);
    if (typeof releases !== 'function') return Promise.resolve(0);
    var store = updatesStore();
    var now = Date.now();
    var pending = [];
    Object.keys(packageMap()).forEach(function (repoId) {
      var cached = store[repoId];
      if (!opt.force && cached && cached.at && (now - Date.parse(cached.at)) < UPDATE_TTL_MS) return;
      pending.push(repoId);
    });
    pending = pending.sort(function (a, b) {
      var ta = Date.parse((store[a] && store[a].at) || '') || 0;
      var tb = Date.parse((store[b] && store[b].at) || '') || 0;
      return ta - tb;
    }).slice(0, MAX_UPDATE_CHECKS);
    if (!pending.length) return Promise.resolve(0);

    var done = 0;
    var hit = 0;
    state.checks = new Promise(function (resolve) {
      var step = function () {
        if (!pending.length) {
          state.checks = null;
          writeJson(KEY_UPDATES, store);
          state.updates = store;
          resolve(hit);
          return;
        }
        var repoId = pending.shift();
        releases(repoId).then(function (list) {
          var latest = Array.isArray(list) && list.length ? list[0] : null;
          var tag = latest ? String(latest.tag_name || latest.name || '') : '';
          if (tag) {
            store[repoId] = {
              version: tag,
              at: new Date().toISOString(),
              url: latest.html_url || ''
            };
            hit += 1;
          }
        }, function () { /* 单个仓库失败不影响整轮 */ }).then(function () {
          done += 1;
          step();
        });
      };
      step();
    });
    return state.checks;
  }

  // ── download + install ──────────────────────────────────────────────────────────────────────
  // 设备可用的 ABI 写法集合，按优先级排好；壳给了全部 ABI 就用全部，否则用首个。
  function abiCandidates() {
    var d = device();
    var raw = String(d.abis || d.abi || '');
    var list = raw.split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
    if (!list.length) return [];
    if (!d.abis && d.abi) list = [String(d.abi).toLowerCase()];
    var out = [];
    list.forEach(function (one) {
      (ABI_SYNONYMS[one] || [one]).forEach(function (syn) {
        if (out.indexOf(syn) < 0) out.push(syn);
      });
    });
    return out;
  }

  function pickAssetForDevice(assets) {
    var list = Array.isArray(assets) ? assets : [];
    var apks = list.filter(function (asset) {
      return asset && /\.apk$/i.test(String(asset.name || ''));
    });
    if (!apks.length) return null;
    var wanted = abiCandidates();
    for (var i = 0; i < wanted.length; i += 1) {
      var token = wanted[i];
      var hit = apks.filter(function (asset) {
        return String(asset.name || '').toLowerCase().indexOf(token) >= 0;
      })[0];
      if (hit) return hit;
    }
    var universal = apks.filter(function (asset) {
      return /universal/i.test(String(asset.name || ''));
    })[0];
    if (universal) return universal;
    // 没有 ABI 标记也没有 universal：优先不带其他 ABI 字样的包，否则退回第一个。
    var plain = apks.filter(function (asset) {
      var name = String(asset.name || '').toLowerCase();
      return !ABI_TOKENS.some(function (token) { return name.indexOf(token) >= 0; });
    })[0];
    return plain || apks[0];
  }

  function startDownload(asset, repoId, sha256) {
    var api = shell();
    if (!api || !asset || !asset.url) return false;
    var payload = {
      url: String(asset.url),
      name: String(asset.name || 'app.apk'),
      size: Number(asset.size) || 0,
      sha256: String(sha256 || ''),
      repo: String(repoId || '')
    };
    var reply = callNative('download', payload);
    if (!reply || reply.ok !== true) {
      toast('无法开始下载：' + ((reply && reply.error) || '原生下载器不可用'));
      return false;
    }
    progress('准备下载 ' + payload.name, 0);
    return true;
  }

  function installPath(path, repoId) {
    var reply = callNative('install', { path: String(path || ''), repo: String(repoId || '') });
    if (!reply || reply.ok !== true) {
      toast('无法调起安装：' + ((reply && reply.error) || '未知原因'));
      return false;
    }
    return true;
  }

  // ── native -> page events ──────────────────────────────────────────────────────────────────
  function handleEvent(raw) {
    var event = raw;
    if (typeof raw === 'string') {
      try { event = JSON.parse(raw); } catch (err) { return; }
    }
    if (!event || !event.type) return;
    var repo = String(event.repo || '');
    switch (event.type) {
      case 'progress':
        progress('下载 ' + (event.name || '安装包') + ' ' + Math.round(Number(event.pct) || 0) + '%' +
          (event.total ? ' · ' + formatMb(event.done) + '/' + formatMb(event.total) : ''), event.pct);
        break;
      case 'downloaded':
        if (event.pkg || event.vn) rememberPackage(repo, event);
        progress('校验通过，正在调起安装', 100);
        if (event.path) installPath(event.path, repo);
        break;
      case 'installed':
        if (event.pkg || event.vn) rememberPackage(repo, event);
        hideBar();
        toast('已安装 ' + (event.label || event.name || '应用') + (event.vn ? ' ' + event.vn : ''));
        installed(true).then(function () {
          if (state.bound && typeof state.bound.onInstalled === 'function') state.bound.onInstalled(repo, event);
        });
        break;
      case 'error':
        hideBar();
        toast('安装失败：' + (event.message || '未知原因'));
        break;
      case 'cancel':
        hideBar();
        toast('已取消下载');
        break;
      default:
        break;
    }
  }

  function formatMb(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function ensureSink() {
    if (state.eventSinkReady) return;
    state.eventSinkReady = true;
    globalScope.__ssNativeEvent = handleEvent;
    doc.addEventListener('click', function (ev) {
      var node = ev.target;
      while (node && node !== doc.body) {
        if (node.getAttribute && node.hasAttribute('data-ss-install')) {
          ev.preventDefault();
          ev.stopPropagation();
          var url = node.getAttribute('data-ss-url') || '';
          var repo = node.getAttribute('data-ss-repo') || '';
          var name = node.getAttribute('data-ss-name') || '';
          var size = Number(node.getAttribute('data-ss-size') || 0);
          var sha = node.getAttribute('data-ss-sha') || '';
          if (!url) return;
          startDownload({ url: url, name: name, size: size }, repo, sha);
          return;
        }
        node = node.parentNode;
      }
    }, true);
  }

  // ── markup helper ───────────────────────────────────────────────────────────────────────────
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /**
   * 「应用内安装」按钮：只有安卓壳、且这一行确实是 APK 时才出现。
   * 返回空字符串，调用方直接拼进模板即可，不需要任何判断。
   */
  function installButtonHtml(asset, repoId) {
    if (!canInstall() || !asset) return '';
    ensureSink();
    var name = String(asset.name || '');
    if (!/\.apk$/i.test(name)) return '';
    var url = String(asset.url || '');
    if (!url) return '';
    return '<button type="button" class="st-outline st-outline-accent" ' +
      'data-ss-install="1" data-ss-repo="' + esc(repoId) + '" data-ss-name="' + esc(name) + '" ' +
      'data-ss-size="' + esc(Number(asset.size) || 0) + '" data-ss-url="' + esc(url) + '">下载并安装</button>';
  }

  /** 卡片/详情上的「已安装 · 可更新」小标；没有已装信息时返回空字符串。 */
  function badgeHtml(repoId) {
    var row = installedFor(repoId);
    if (!row) return '';
    var update = updateFor(repoId, row);
    if (update) {
      return '<span class="st-native-badge" style="display:inline-block;padding:2px 8px;border-radius:999px;' +
        'font-size:11px;background:rgba(185,168,255,0.22);color:#b9a8ff;margin-left:6px">可更新 ' + esc(update.version) + '</span>';
    }
    return '<span class="st-native-badge" style="display:inline-block;padding:2px 8px;border-radius:999px;' +
      'font-size:11px;background:rgba(120,220,170,0.16);color:#78dcaa;margin-left:6px">已安装' +
      (row.vn ? ' ' + esc(row.vn) : '') + '</span>';
  }

  function summary() {
    var list = state.installed || [];
    var mapped = Object.keys(packageMap()).length;
    var updatable = 0;
    Object.keys(packageMap()).forEach(function (repoId) {
      if (updateFor(repoId)) updatable += 1;
    });
    return { installed: list.length, mapped: mapped, updatable: updatable };
  }

  function bind(handlers) {
    state.bound = handlers || null;
    ensureSink();
  }

  function syncInstalled() {
    if (!canInstall()) return Promise.resolve([]);
    return installed(true).then(function (list) {
      if (state.bound && typeof state.bound.onInstalled === 'function') state.bound.onInstalled('', null);
      return list;
    });
  }

  globalScope.StarScoutNative = {
    page: page,
    canInstall: canInstall,
    device: device,
    installed: installed,
    installedFor: installedFor,
    rememberPackage: rememberPackage,
    updateFor: updateFor,
    checkUpdates: checkUpdates,
    updates: updatesStore,
    packageMap: packageMap,
    pickAssetForDevice: pickAssetForDevice,
    installButtonHtml: installButtonHtml,
    badgeHtml: badgeHtml,
    summary: summary,
    bind: bind,
    syncInstalled: syncInstalled,
    toast: toast,
    handleEvent: handleEvent,
    installPath: installPath,
    startDownload: startDownload,
    _state: state
  };
})(typeof window !== 'undefined' ? window : globalThis);
