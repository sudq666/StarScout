/* StarScout TV 1.0.1 — 大屏商店前端
 * 焦点模型：行链式导航（同区域按行左右、行间上下、到边界停住，跨区域只走显式规则）
 * 覆盖层：模态锁定焦点，返回键逐级退出
 */
(function () {
  'use strict';

  var INDEX_DIRECT = 'https://raw.githubusercontent.com/sudq666/starscout-index/main/data/index.json';
  var MIRRORS = ['https://gh-proxy.com/', 'https://ghproxy.net/'];
  var INDEX_CACHE = 'ss_tv_index_v1';
  var SETTINGS_KEY = 'ss_tv_settings_v1';
  var PKG_MAP_KEY = 'ss_tv_pkgmap_v1';
  var FAV_KEY = 'ss_tv_fav_v1';
  var FAV_DATA_KEY = 'ss_tv_favdata_v1';   // 收藏条目的快照：在线搜到的收藏也能在收藏页看到
  var TR_KEY = 'ss_tv_tr_v1';
  var PAGE = 120;

  // TV 判定：名字/标签里的强信号 + 已知大屏应用名，宁可漏也不乱标
  var TV_WORDS = /(^|[^a-z])(tv|atv)([^a-z]|$)|android ?tv|androidtv|leanback|smart ?tv|google ?tv|tv ?box|tvbox|iptv|television|hometheater|media ?center|电视|大屏|机顶盒|遥控/i;
  var TV_KNOWN = /smarttube|tivimate|tvbro|atvlauncher|jellyfin|emby|plex|kodi|stremio|vlc|otter|s0undtv|tubio|newpipe|tvirl|perfect ?player|mx ?player|juice|aurora|fantasy|cloudstream|ott|live ?tv|livetv|tivimate|mytv/i;
  // 明确离不开手机的：必须触屏/只能竖屏/手机专用。只把这类挡在分类列表外，搜索仍可命中
  var MOBILE_ONLY = /touch ?screen|touchscreen|触屏|触摸屏|竖屏|portrait only|phone only|手机版|手机专用|指纹解锁|手写笔|gyroscope|陀螺仪|摇一摇/i;

  // 首页落地分类：左栏已去掉「推荐/全部」，落到剩下的第一项「影音」
  var HOME_VIEW = 'video';

  var CATS = [
    { id: 'video', label: '影音', re: /video|movie|film|stream|player|media|影视|播放|直播|iptv|live|youtube|netflix|bilibili|emby|jellyfin|kodi|subtitle|字幕|vlc|m3u|tv|电视台/i },
    { id: 'music', label: '音乐', re: /music|audio|音乐|播客|podcast|radio|电台|sound|lyric|歌词/i },
    { id: 'game', label: '游戏', re: /game|游戏|emulator|模拟器|retro|arcade|mame|dosbox|nes|snes|psp|n64|gba|手柄|joypad/i },
    // 网络单列一类：代理/翻墙/组网在电视上是独立需求，混在「工具」里翻不到
    { id: 'net', label: '网络', re: /vpn|proxy|代理|clash|v2ray|xray|shadowsocks|trojan|sing-?box|hysteria|wireguard|openvpn|tun2socks|adguard|frp|内网穿透|加速器|节点|订阅|dns|hosts|网络/i },
    { id: 'tool', label: '工具', re: /tool|util|file|文件|download|下载|browser|浏览|clean|清理|backup|备份|clipboard|剪贴板|adb|terminal|ssh|manager|管理器|apk|remote|遥控|launcher|桌面|input|keyboard|输入法/i },
    { id: 'other', label: '其他', re: /weather|天气|note|笔记|health|健康|read|阅读|calendar|日历|photo|相册|wallpaper|壁纸|translate|翻译|dictionary|词典/i }
  ];

  var state = {
    ready: false, loading: false, error: '',
    items: [], byFull: {},
    view: 'video', plat: 'all', sort: 'star', limit: PAGE,
    query: '', caret: 0, focusKey: '',
    oq: null,
    installed: [], pkgMap: {},
    indexAt: '', indexFrom: '',
    qr: null, qrTimer: null, qrUrl: '', qrError: '',
    ghTimer: null, ghUrl: '', ghQr: null, ghErr: '', ghBusy: false,
    job: null, upd: null, probe: null, probing: false,
    pickList: null, pickFull: '', moved: false,
    fav: {}, favData: {}, detailFull: '', trView: 'zh', trBusy: '', trErr: '', trErrFor: '',
    bgUrl: '', bgBusy: false,
    setGroup: ''   // 设置页当前点开的那一组（弹层里改完即时重画用）
  };

  var settings = { theme: 'dark', list: false, accent: 'teal', bgOp: 1 };

  // 主题色：每个色系给深色/浅色两套（浅色底上原色太淡，换成同色系深一档）
  var ACCENTS = [
    { id: 'teal', label: '青', dark: ['#5eead4', '#7c8cff'], light: ['#0f9e8a', '#4457d6'] },
    { id: 'blue', label: '蓝', dark: ['#7c8cff', '#5eead4'], light: ['#3d55cf', '#0f9e8a'] },
    { id: 'pink', label: '粉', dark: ['#f472b6', '#a78bfa'], light: ['#d6338a', '#7c3aed'] },
    { id: 'orange', label: '橙', dark: ['#fb923c', '#f472b6'], light: ['#c2660a', '#d6338a'] },
    { id: 'green', label: '绿', dark: ['#34d399', '#5eead4'], light: ['#0b8f6b', '#0f9e8a'] },
    { id: 'purple', label: '紫', dark: ['#a78bfa', '#7c8cff'], light: ['#7c3aed', '#4457d6'] }
  ];
  var BG_KEY = 'ss_tv_bg_v1';       // 自定义背景图（缩到 1600px 的 jpeg dataURL）或内置图路径
  var BG_OP = [0.15, 0.3, 0.45, 0.6, 0.8];
  // 电视上多数系统没有文件选择器，内置几张随包的底图，遥控器直接选
  var BG_PRESETS = [
    { id: 'aurora', label: '极光', src: 'bg/aurora.jpg' },
    { id: 'stars', label: '星空', src: 'bg/stars.jpg' },
    { id: 'city', label: '城市夜', src: 'bg/city.jpg' },
    { id: 'hills', label: '山峦', src: 'bg/hills.jpg' }
  ];
  var BG_SRC = {};
  BG_PRESETS.forEach(function (p) { BG_SRC[p.src] = p.id; });

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function readJson(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { }
  }
  function fmtStars(n) {
    n = Number(n) || 0;
    return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
  }

  // ── GitHub 登录：与手机版同一套（个人访问令牌），电视上借手机扫码通道录入 ──────
  var GH_KEY = 'ss_tv_gh_v1';
  var GH_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=read%3Auser%2Cpublic_repo&description=StarScout';
  var ghCache = null, ghLoaded = false;
  function ghProfile() {
    if (!ghLoaded) {
      ghLoaded = true;
      var raw = readJson(GH_KEY, null);
      ghCache = (raw && typeof raw.token === 'string' && raw.token) ? raw : null;
    }
    return ghCache;
  }
  function ghToken() { var cur = ghProfile(); return cur ? String(cur.token) : ''; }
  function ghWrite(next) {
    ghCache = next; ghLoaded = true;
    if (next) writeJson(GH_KEY, next);
    else { try { localStorage.removeItem(GH_KEY); } catch (e) { } }
    return ghCache;
  }
  function ghLogin(raw) {
    var clean = String(raw || '').trim();
    if (!/^[A-Za-z0-9_]{20,}$/.test(clean)) return Promise.reject(new Error('令牌格式不对，应形如 ghp_ 开头的长串'));
    return ghRaw('https://api.github.com/user', clean).then(function (user) {
      return ghWrite({
        token: clean,
        login: String((user && user.login) || ''),
        name: String((user && (user.name || user.login)) || ''),
        avatar: String((user && user.avatar_url) || ''),
        at: new Date().toISOString().slice(0, 10)
      });
    });
  }
  // 带令牌只走直连 api.github.com：镜像域名是第三方中转，令牌不能外泄
  function ghRaw(url, tokenOverride) {
    var token = tokenOverride || ghToken();
    var headers = { Accept: 'application/vnd.github+json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (proxyOn()) {
      return nativeGet(url, 14000).then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { throw new Error('返回不是 JSON'); }
        if (data && data.message && /bad credentials/i.test(String(data.message))) throw new Error('令牌无效或已被撤销');
        return data;
      });
    }
    return new Promise(function (resolve, reject) {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('timeout')); }, 12000);
      fetch(url, ctl ? { signal: ctl.signal, cache: 'no-store', headers: headers } : { cache: 'no-store', headers: headers })
        .then(function (r) {
          clearTimeout(timer);
          if (r.status === 401) throw new Error('令牌无效或已被撤销');
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(resolve)
        .catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }
  // 已登录就直接带认证打 api.github.com，不再下沉镜像（镜像会把 5000 次/小时降成匿名额度）
  function ghRequest(url, ms) {
    return ghToken() ? ghRaw(url) : fetchWithTimeout(url, ms || 9000);
  }

  // ── 应用内代理（照手机版同一个思路：一个地址栏，默认关）────────────────────
  // WebView 的 fetch 没法指定代理，所以开了代理之后，页面侧的重要请求改由原生发（http_get），
  // 原生那一侧统一读 NetProxy：取包、下载、索引、接口都走同一个出口。
  var netCache = null;
  var netWait = {};
  var netSeq = 0;

  function net() {
    if (!netCache) {
      var r = shell('proxy_get');
      netCache = (r && r.ok) ? { on: !!r.on, url: String(r.url || '') } : { on: false, url: '' };
    }
    return netCache;
  }
  function netSet(on, url) {
    var r = shell('proxy_set', { on: !!on, url: String(url || '') });
    if (r && r.ok) netCache = { on: !!r.on, url: String(r.url || '') };
    return r;
  }
  function proxyOn() { var n = net(); return !!(n.on && n.url); }

  /** 用原生那条腿取文本（能带代理）。 */
  function nativeGet(url, ms) {
    return new Promise(function (resolve, reject) {
      if (!proxyOn()) { reject(new Error('未开代理')); return; }
      var id = 'n' + (++netSeq);
      var timer = setTimeout(function () {
        if (netWait[id]) { delete netWait[id]; reject(new Error('timeout')); }
      }, ms || 12000);
      netWait[id] = { resolve: resolve, reject: reject, timer: timer };
      var r = shell('http_get', { id: id, url: url });
      if (!r || !r.ok) {
        clearTimeout(timer);
        delete netWait[id];
        reject(new Error((r && r.error) || '原生取数失败'));
      }
    });
  }
  function fmtDate(v) { return v ? String(v).slice(0, 10) : ''; }
  function toast(text, ms) {
    var el = $('#toast');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.add('hidden'); }, ms || 2600);
  }
  // 顶栏那行细状态字已经去掉了（贴右边界，永远被裁成半句）：
  // 下载有下载面板的进度条、安装/卸载系统自己有确认框，这里只在真需要时弹底部短提示
  function status(html) {
    var text = String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    toast(text, 2200);
  }

  // ── 下载面板：取包 → 下载 → 校验 → 安装，每一步都看得见 ─────────────────
  // 电视离人 3 米，顶栏那行 12px 小字根本看不见，所以单独做一块大面板。
  var dl = { on: false, title: '', stage: '', done: 0, total: 0, speed: 0, lastDone: 0, lastAt: 0, speedAt: 0, hideT: null, cancel: false };

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n <= 0) return '';
    var u = ['B', 'KB', 'MB', 'GB'], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 ? Math.round(n) : n.toFixed(n < 10 ? 1 : 0)) + ' ' + u[i];
  }
  function dlNode(id) { return $('#' + id); }
  function dlShow(title) {
    dl.on = true; dl.cancel = false;
    dl.title = title || '安装包';
    dl.stage = '正在准备…'; dl.done = 0; dl.total = 0; dl.speed = 0;
    dl.lastDone = 0; dl.lastAt = 0; dl.speedAt = 0;
    clearTimeout(dl.hideT);
    var box = dlNode('dl');
    if (!box) return;
    box.className = 'dl';
    box.setAttribute('data-indet', '1');
    var n = dlNode('dlName'); if (n) n.textContent = dl.title;
    var p = dlNode('dlPct'); if (p) p.textContent = '0%';
    var f = dlNode('dlFill'); if (f) f.style.width = '0%';
    var s = dlNode('dlStage'); if (s) s.textContent = dl.stage;
    var t = dlNode('dlStat'); if (t) t.textContent = '';
  }
  function dlStage(text) {
    if (!dl.on || !text) return;
    text = String(text);
    if (text.length > 78) text = text.slice(0, 77) + '…';
    dl.stage = text;
    var s = dlNode('dlStage');
    if (s) s.textContent = text;
  }
  function dlProgress(done, total) {
    if (!dl.on) return;
    done = Number(done) || 0;
    total = Number(total) || 0;
    if (total > 0) dl.total = total;
    var now = Date.now();
    if (dl.lastAt && done >= dl.lastDone && (now - dl.lastAt) >= 220) {
      var inst = (done - dl.lastDone) * 1000 / (now - dl.lastAt);
      dl.speed = dl.speed > 0 ? dl.speed * 0.55 + inst * 0.45 : inst;
      dl.lastDone = done; dl.lastAt = now;
    } else if (!dl.lastAt) {
      dl.lastDone = done; dl.lastAt = now;
    }
    dl.done = done;
    var known = dl.total > 0;
    var pct = known ? Math.min(100, done * 100 / dl.total) : 0;
    var box = dlNode('dl');
    if (box) box.setAttribute('data-indet', known ? '0' : '1');
    var p = dlNode('dlPct');
    if (p) p.textContent = known ? ((pct > 0 && pct < 1) ? pct.toFixed(1) : Math.round(pct)) + '%' : fmtSize(done);
    var f = dlNode('dlFill');
    if (f && known) f.style.width = pct.toFixed(1) + '%';
    var t = dlNode('dlStat');
    if (t) {
      var bits = [];
      bits.push(known ? (fmtSize(done) + ' / ' + fmtSize(dl.total)) : ('已下载 ' + (fmtSize(done) || '0')));
      if (dl.speed > 0) bits.push(fmtSize(dl.speed) + '/s');
      if (known && dl.speed > 0 && dl.total > done) {
        var left = (dl.total - done) / dl.speed;
        if (left < 7200) bits.push('还剩 ' + (left < 60 ? Math.max(1, Math.ceil(left)) + ' 秒' : Math.ceil(left / 60) + ' 分'));
      }
      t.textContent = bits.join(' · ');
    }
  }
  function dlFail(msg, tip) {
    msg = msg || '下载失败';
    if (!dl.on) { toast(msg, 7000); return; }
    dl.stage = msg;
    var box = dlNode('dl');
    if (box) box.className = 'dl bad';
    var s = dlNode('dlStage'); if (s) s.textContent = msg;
    var p = dlNode('dlPct'); if (p) p.textContent = '失败';
    var t = dlNode('dlStat'); if (t) t.textContent = tip || '';
    clearTimeout(dl.hideT);
    dl.hideT = setTimeout(dlHide, 16000);
    toast(msg, 7000);
  }
  // 失败原因常常又长又技术，电视上一行放不下：留个能读懂的开头，剩下的交给网络体检。
  function shortReason(e) {
    var m = ((e && e.message) || '网络不通').replace(/\s+/g, ' ');
    if (m.length > 88) m = m.slice(0, 87) + '…';
    return m;
  }
  function dlHide() {
    dl.on = false;
    clearTimeout(dl.hideT);
    var box = dlNode('dl');
    if (box) box.className = 'dl hidden';
  }
  function dlDone(text) {
    if (!dl.on) return;
    dlStage(text || '完成');
    var box = dlNode('dl');
    if (box) box.className = 'dl ok';
    clearTimeout(dl.hideT);
    dl.hideT = setTimeout(dlHide, 2400);
  }
  function cancelDl() {
    if (!dl.on) return;
    dl.cancel = true;
    shell('cancel');
    state.job = null;
    dlHide();
    toast('已取消下载');
  }


  // ── 原生桥 ──────────────────────────────────────────────────────────────
  function shell(action, payload) {
    try {
      if (!window.StarScoutShell || !window.StarScoutShell.call) return null;
      var raw = window.StarScoutShell.call(action, JSON.stringify(payload || {}));
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function hostState(open, view) {
    try { if (window.StarScoutHost && window.StarScoutHost.onState) window.StarScoutHost.onState(open ? 1 : 0, view || ''); } catch (e) { }
  }

  window.__ssNativeEvent = function (payload) {
    var ev;
    try { ev = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch (e) { return; }
    if (!ev || !ev.type) return;
    if (ev.type === 'progress') {
      if (dl.on && !dl.cancel) dlProgress(ev.done, ev.total);
      return;
    }
    if (ev.type === 'stage') {
      // 原生报的是「第几跳、卡在哪」：取包 1/6、下载通道 2/3、已连上开始接收…
      if (dl.on) dlStage(ev.message || '');
      return;
    }
    if (ev.type === 'downloaded') {
      var f1 = dlNode('dlFill'); if (f1) f1.style.width = '100%';
      var p1 = dlNode('dlPct'); if (p1) p1.textContent = '100%';
      dlStage('下载完成，正在调起系统安装器…');
      var res = shell('install', { path: ev.path || ev.file || '', repo: ev.repo || '' });
      if (res && res.ok === false) {
        dlFail('安装没起来：' + (res.error || ''));
      } else {
        toast('已交给系统安装器，按提示确认安装');
        state.job = null;
        dlDone('已交给系统安装器，按提示确认安装');
      }
      if (ev.pkg && ev.repo) rememberPkg(ev.repo, ev.pkg);
      return;
    }
    if (ev.type === 'installed') { if (ev.pkg && ev.repo) rememberPkg(ev.repo, ev.pkg); return; }
    if (ev.type === 'resolved') {
      settleResolve(ev.repo || '', { name: ev.name, url: ev.url, size: ev.size, tag: ev.tag, via: ev.via, assets: ev.assets || [] });
      return;
    }
    if (ev.type === 'resolve_failed') {
      failResolve(ev.repo || '', ev.message || '');
      return;
    }
    if (ev.type === 'probed') {
      var rows = [];
      try { rows = JSON.parse(ev.message || '[]'); } catch (e) { rows = []; }
      state.probe = rows;
      state.probing = false;
      render();
      openProbeSheet();
      toast(rows.some(function (r) { return !r.ok; }) ? '有通路不通，明细见体检结果' : '所有通路都通');
      return;
    }
    if (ev.type === 'error') { status(''); state.job = null; if (dl.cancel) { dlHide(); return; } dlFail(ev.message || '下载失败'); return; }
    if (ev.type === 'uninstall_req') {
      // 系统确认框已经弹出来了，先把话说明白，别让人对着屏幕等
      toast('请在系统弹窗里选「确定」，卸完这里会自动消失');
      return;
    }
    if (ev.type === 'uninstalled') {
      status('');
      refreshInstalled();
      // 详情弹层里正好在卸这个应用，卸完就退回列表，别停在已卸掉的详情上
      if (overlayOpen() && state.detailPkg && ev.pkg && state.detailPkg === ev.pkg) { state.detailPkg = ''; closeOverlay(); }
      render();
      toast('已卸载' + (ev.pkg ? '：' + ev.pkg : ''));
      return;
    }
    if (ev.type === 'uninstall_fail') {
      status('');
      toast('系统没完成卸载（' + (ev.via || '被系统拒绝') + '），可到系统设置里卸载');
      return;
    }
    if (ev.type === 'installed_ok') { refreshInstalled(); render(); return; }
    // 离线翻译：下载进度 / 装好 / 失败，都回推到这里
    if (ev.type === 'mt-state') {
      MT_STATE.state = ev.state || MT_STATE.state;
      MT_STATE.pct = Number(ev.pct) || 0;
      MT_STATE.done = Number(ev.done) || 0;
      MT_STATE.total = Number(ev.total) || 0;
      MT_STATE.error = ev.error || '';
      MT_STATE.downloading = MT_STATE.state !== 'installed' && !ev.error && MT_STATE.done < MT_STATE.total;
      if (MT_STATE.state === 'installed') { MT_STATE.downloading = false; MT_STATE.pct = 100; }
      if (state.view === 'settings') render();
      if (MT_STATE.state === 'installed' && !ev.error) toast('离线翻译包已装好，之后翻译走设备端');
      else if (ev.error && ev.error.indexOf('已取消') < 0) toast('离线包没下成：' + ev.error, 4600);
      return;
    }
    if (ev.type === 'bg-result') { onBgResult(ev); return; }
    // 带代理的取数（原生发的请求）：按 id 交回等待中的 Promise
    if (ev.type === 'http-result') {
      var nx = netWait[ev.id];
      if (nx) {
        delete netWait[ev.id];
        clearTimeout(nx.timer);
        if (ev.ok) nx.resolve(String(ev.body || ''));
        else nx.reject(new Error(ev.error || '取数失败'));
      }
      return;
    }
    if (ev.type === 'mt-result') {
      var cb = mtWait[ev.id];
      if (cb) cb(ev);
      return;
    }
  };

  function rememberPkg(repo, pkg) {
    if (!repo || !pkg) return;
    state.pkgMap[repo] = pkg;
    writeJson(PKG_MAP_KEY, state.pkgMap);
  }

  // ── 设置 ────────────────────────────────────────────────────────────────
  function loadSettings() {
    var saved = readJson(SETTINGS_KEY, null);
    if (saved) {
      if (saved.theme) settings.theme = saved.theme;
      if (typeof saved.list === 'boolean') settings.list = saved.list;
      if (saved.accent) settings.accent = saved.accent;
      if (typeof saved.bgOp === 'number') settings.bgOp = saved.bgOp;
    }
    state.pkgMap = readJson(PKG_MAP_KEY, {}) || {};
    state.fav = readJson(FAV_KEY, {}) || {};
    state.favData = readJson(FAV_DATA_KEY, {}) || {};
    state.bgUrl = readJson(BG_KEY, '') || '';
    applyTheme();
    applyBg();
  }
  function saveSettings() { writeJson(SETTINGS_KEY, settings); }

  // ── 收藏 ────────────────────────────────────────────────────────────────
  function isFav(full) { return !!(full && state.fav[full]); }
  function favCount() {
    var n = 0;
    for (var k in state.fav) { if (Object.prototype.hasOwnProperty.call(state.fav, k) && state.fav[k]) n += 1; }
    return n;
  }
  // 收藏存两份：状态位 + 条目快照（在线搜到的仓库不在本地索引里，只存状态位收藏页就会空）
  function favSnapshot(i) {
    var hay = String((i.full || '') + ' ' + (i.desc || '') + ' ' + ((i.topics || []).join(' ')));
    return {
      full: i.full, owner: i.owner, name: i.name, desc: i.desc || '', stars: i.stars || 0,
      updated: i.updated || '', created: i.created || '', topics: i.topics || [],
      version: i.version || '', tv: !!i.tv, tvGuess: !!i.tvGuess, cat: i.cat || categoryOf(hay), pkg: i.pkg || ''
    };
  }
  function toggleFav(full, item) {
    if (!full) return false;
    if (state.fav[full]) {
      delete state.fav[full];
      delete state.favData[full];
    } else {
      state.fav[full] = 1;
      var it = item || state.byFull[full];
      if (it) state.favData[full] = favSnapshot(it);
    }
    writeJson(FAV_KEY, state.fav);
    writeJson(FAV_DATA_KEY, state.favData);
    return !!state.fav[full];
  }
  function resolvedTheme() {
    if (settings.theme === 'light') return 'light';
    if (settings.theme === 'dark') return 'dark';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  function applyTheme() {
    var theme = resolvedTheme();
    document.documentElement.setAttribute('data-theme', theme);
    var a = ACCENTS.filter(function (x) { return x.id === settings.accent; })[0] || ACCENTS[0];
    var pair = theme === 'light' ? a.light : a.dark;
    var root = document.documentElement.style;
    root.setProperty('--accent', pair[0]);
    root.setProperty('--accent2', pair[1]);
  }
  // 背景图单独一层放在最底下，透明度只作用这一层，不影响文字和卡片
  function bgLayer() {
    var el = document.getElementById('bglayer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'bglayer';
      document.body.insertBefore(el, document.body.firstChild);
    }
    return el;
  }
  function applyBg() {
    var el = bgLayer();
    var url = state.bgUrl || '';
    if (!url) { el.style.backgroundImage = 'none'; el.style.opacity = '0'; return; }
    el.style.backgroundImage = 'url("' + url + '")';
    el.style.opacity = String(settings.bgOp == null ? 1 : settings.bgOp);
  }

  // ── 索引 ────────────────────────────────────────────────────────────────
  function fetchWithTimeout(url, ms) {
    // 开了应用内代理：WebView 无法指定代理，改由原生发这条请求
    if (proxyOn()) {
      return nativeGet(url, (ms || 8000) + 3000).then(function (text) {
        try { return JSON.parse(text); } catch (e) { throw new Error('返回不是 JSON'); }
      });
    }
    return new Promise(function (resolve, reject) {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('timeout')); }, ms || 8000);
      fetch(url, ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' })
        .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(resolve)
        .catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function loadIndex() {
    var cached = readJson(INDEX_CACHE, null);
    if (cached && cached.r) applyIndex(cached, '缓存');
    state.loading = true;
    render();
    var urls = [INDEX_DIRECT].concat(MIRRORS.map(function (m) { return m + INDEX_DIRECT; }));
    var i = 0;
    (function next() {
      if (i >= urls.length) {
        state.loading = false;
        if (!state.ready) state.error = '索引没取到，请检查盒子的网络（有线优先），或点设置里的「重新同步索引」';
        render();
        return;
      }
      var url = urls[i++];
      fetchWithTimeout(url, 9000).then(function (data) {
        applyIndex(data, i === 1 ? '直连' : '镜像');
        state.loading = false; state.error = '';
        writeJson(INDEX_CACHE, { v: data.v || '', r: data.r || {} });
        render();
      }).catch(next);
    })();
  }

  function categoryOf(hay) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].re.test(hay)) return CATS[i].id;
    return 'tool';
  }

  function applyIndex(payload, from) {
    var repos = (payload && (payload.r || payload.repos)) || {};
    var items = [], byFull = {};
    for (var full in repos) {
      if (!Object.prototype.hasOwnProperty.call(repos, full)) continue;
      var e = repos[full] || {};
      var p = Array.isArray(e.p) ? e.p : [];
      var hasAndroid = p.some(function (x) { return String(x).toLowerCase().indexOf('android') >= 0; });
      if (!hasAndroid) continue;
      // 云端核验判为不可装（没发版 / 没 apk / 包读不出来）的条目直接不进列表
      if (e.x === 1) continue;
      var parts = full.split('/');
      var topics = Array.isArray(e.k) ? e.k : [];
      var desc = e.d || '';
      var hay = (full + ' ' + desc + ' ' + topics.join(' ')).toLowerCase();
      // TV 判定只认 manifest 证据：只有核验为 true 才算「TV 可装」；
      // 没核验过、只是名字/简介像 TV 的，单独标「TV 待核验」，不再混进 TV 可装计数。
      var tv = (e.tv === true);
      var tvGuess = !tv && !e.v && (TV_WORDS.test(hay) || TV_KNOWN.test(hay));
      // 硬证据分级：A=manifest 核验过 TV，B=解析出安卓包名，C=两样都没有。
      // 分类列表只放 A/B 档，C 档（几千条只有名字的）留给搜索和在线结果。
      var pkName = String(e.pk || '');
      var grade = tv ? 'A' : (pkName ? 'B' : 'C');
      // 明显离不开手机的词：触屏/竖屏/手机专用。只用来把条目挡在分类列表外，搜索照样能搜到
      var mobileOnly = !tv && MOBILE_ONLY.test(hay);
      var item = {
        full: full, owner: parts[0], name: parts[1] || full,
        desc: desc, stars: Number(e.s) || 0,
        updated: e.u || '', created: e.c || '', topics: topics,
        version: e.t || '', tv: tv, tvGuess: tvGuess, cat: categoryOf(hay),
        checked: e.v || '', pkgName: pkName, size: Number(e.sz) || 0,
        grade: grade, mob: mobileOnly
      };
      items.push(item);
      byFull[full] = item;
    }
    items.forEach(function (it) { it.pkg = state.pkgMap[it.full] || ''; });
    state.items = items;
    state.byFull = byFull;
    state.ready = true;
    state.indexAt = (payload && (payload.v || payload.at)) || '';
    state.indexFrom = from || '';
  }

  function refreshInstalled() {
    var res = shell('installed');
    state.installed = (res && Array.isArray(res.apps)) ? res.apps : [];
    return state.installed;
  }
  function installedPkgs() {
    var set = {};
    state.installed.forEach(function (a) { set[a.pkg] = a; });
    return set;
  }

  // ── 过滤 ────────────────────────────────────────────────────────────────
  function counts() {
    var tv = 0;
    var guess = 0;
    state.items.forEach(function (i) { if (i.tv) tv += 1; else if (i.tvGuess) guess += 1; });
    return { all: state.items.length, tv: tv, guess: guess, android: state.items.length - tv, fav: favCount() };
  }
  function categoryScoped() {
    return CATS.some(function (c) { return c.id === state.view; });
  }
  function listFor(plat) {
    var list = state.items.slice();
    if (plat === 'tv') list = list.filter(function (i) { return i.tv; });
    if (plat === 'android') list = list.filter(function (i) { return !i.tv; });
    if (plat === 'fav') {
      var have = {};
      list = list.filter(function (i) { if (!isFav(i.full)) return false; have[i.full] = 1; return true; });
      // 本地索引里没有的（在线搜到后收藏的）用快照补进来
      Object.keys(state.favData).forEach(function (k) {
        if (!isFav(k) || have[k]) return;
        var d = state.favData[k];
        if (!d || !d.full) return;
        list.push(d);
        if (!state.byFull[k]) state.byFull[k] = d;
      });
    }
    // 收藏不分分类：当前停在「影音」也能看到「工具」里收藏的，否则在线收藏会像丢了
    if (categoryScoped() && plat !== 'fav') list = list.filter(function (i) { return i.cat === state.view; });
    // 分类列表只留有硬证据的（A/B 档），外加把只认触屏/竖屏的手机专属挡在外面；
    // C 档和手机专属都不删，进搜索还能搜到、在线也能补
    if (categoryScoped() && plat !== 'fav') list = list.filter(function (i) { return i.grade !== 'C' && !i.mob; });
    return list;
  }
  // 不做星数门槛：列表就按星数从高到低排，看不看低星由用户自己决定
  function sortList(list) {
    if (state.sort === 'new') {
      list.sort(function (a, b) { return String(b.updated).localeCompare(String(a.updated)); });
    } else if (state.sort === 'rec') {
      // 推荐：星数加权，TV 可装的往前抬，免得大屏用户翻半天全是装不上的包
      list.sort(function (a, b) { return b.stars * (b.tv ? 1.35 : 1) - a.stars * (a.tv ? 1.35 : 1); });
    } else {
      list.sort(function (a, b) { return b.stars - a.stars; });
    }
    return list;
  }
  function visibleItems() {
    return sortList(listFor(state.plat));
  }

  function iconUrl(owner) { return 'https://github.com/' + owner + '.png?size=200'; }
  function letterOf(name) { return (name || '?').slice(0, 1).toUpperCase(); }
  // 没有图标时不留白块：按名字算一个固定色相，画成渐变字母块，一眼能认出是哪个应用
  function hueOf(text) {
    var s = String(text || ''), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }
  function toneOf(text) { return Math.abs(hueOf(text)) % 8; }
  // 渐变写成 CSS 类（t0..t7），不用内联 hsla：老 WebView 上内联有时会被其它规则的背景色盖掉，
  // 表现出来就是一张白块卡片。
  function thumbHtml(owner, label, big) {
    return '<div class="thumb t' + toneOf(owner + label) + (big ? ' big' : '') + '">' +
      '<span class="letter">' + esc(letterOf(label)) + '</span>' +
      '<img loading="lazy" data-step="1" data-owner="' + esc(owner) + '" src="' + esc(iconUrl(owner)) +
      '" onload="this.classList.add(\'on\')" onerror="ssImgFail(this)"></div>';
  }
  function toneCls(owner, label) { return 't' + toneOf(owner + label); }

  window.ssImgFail = function (img) {
    if (img.dataset.step === '1') {
      img.dataset.step = '2';
      img.src = 'https://wsrv.nl/?url=github.com/' + encodeURIComponent(img.dataset.owner || '') + '.png&w=200';
    } else {
      img.style.display = 'none';
    }
  };

  function badgeHtml(item) {
    if (item.tv) return '<span class="badge tv">TV 可装</span>';
    if (item.tvGuess) return '<span class="badge guess">TV 待核验</span>';
    return '<span class="badge android">安卓包</span>';
  }

  function cardHtml(item) {
    var pkg = state.pkgMap[item.full];
    var installed = pkg && installedPkgs()[pkg];
    return '' +
      '<button class="card" data-f data-fkey="' + esc(item.full) + '" data-act="open" data-full="' + esc(item.full) + '">' +
      thumbHtml(item.owner, item.name) +
      (isFav(item.full) ? '<span class="fav-mark">★</span>' : '') +
      '<div class="meta"><div class="name">' + esc(item.name) + '</div>' +
      '<div class="sub">' + esc(item.desc || (item.topics || []).slice(0, 3).join(' · ') || '暂无简介') + '</div>' +
      '<div class="badges">' + badgeHtml(item) + (item.online ? '<span class="badge on">在线</span>' : '') + (installed ? '<span class="badge ghost">已装</span>' : '') +
      '<span class="badge ghost">★ ' + fmtStars(item.stars) + '</span></div></div></button>';
  }

  function rowHtml(item) {
    return '' +
      '<button class="row" data-f data-fkey="' + esc(item.full) + '" data-act="open" data-full="' + esc(item.full) + '">' +
      '<span class="ico ' + toneCls(item.owner, item.name) + '"><span class="letter">' + esc(letterOf(item.name)) + '</span>' +
      '<img loading="lazy" data-step="1" data-owner="' + esc(item.owner) + '" src="' + esc(iconUrl(item.owner)) + '" onload="this.classList.add(\'on\')" onerror="ssImgFail(this)"></span>' +
      '<span class="grow"><span class="t">' + esc(item.name) + '</span>' +
      '<span class="d">' + esc(item.desc || '暂无简介') + '</span></span>' +
      '<span class="tail">' + badgeHtml(item) + '<span>★ ' + fmtStars(item.stars) + '</span><span>' + esc(fmtDate(item.updated)) + '</span></span></button>';
  }

  // ── 渲染 ────────────────────────────────────────────────────────────────
  function render() {
    renderTopbar();
    // 搜索页是独立一屏：不套外面的左栏
    document.body.classList.toggle('no-rail', state.view === 'search');
    document.body.classList.toggle('setting-fit', state.view === 'settings' && state.ready);
    var box = $('#content');
    if (!state.ready) {
      box.innerHTML = '<div class="empty">' + (state.loading ? '正在加载索引…' : esc(state.error || '暂无数据')) + '</div>';
      return;
    }
    if (state.view === 'installed') { renderInstalled(box); return; }
    if (state.view === 'settings') { renderSettings(box); return; }
    if (state.view === 'search') { renderSearch(box); return; }

    var list = visibleItems();
    var shown = list.slice(0, state.limit);
    var html;
    if (!list.length) {
      if (state.plat === 'fav') {
        html = '<div class="empty">还没有收藏。<br>进任意项目详情，点「☆ 收藏」就把这颗星加上了。' +
          (categoryScoped() ? '<br>收藏不分分类，切到别的分类也能看到。' : '') + '</div>';
      } else {
        html = '<div class="empty">这里现在没有条目。' +
          (state.plat !== 'all' ? '<br>当前只看「' + (state.plat === 'tv' ? 'TV 可装' : '安卓包') + '」，点顶栏「收藏」或回全部能看到更多。' : '') +
          '</div><div class="more">' +
          (state.plat !== 'all' ? '<button class="btn" data-f data-act="plat" data-plat="all" data-fkey="empty:all">看全部 ' + counts().all + ' 个</button>' : '') +
          '</div>';
      }
    } else {
      html = '<div class="grid">' + shown.map(settings.list ? rowHtml : cardHtml).join('') + '</div>';
      if (list.length > shown.length) {
        html += '<div class="more"><button class="btn" data-f data-act="more" data-fkey="more">显示更多（共 ' + list.length + ' 个）</button></div>';
      }
    }
    box.innerHTML = html;
    restoreFocus();
    // 刚进 App 还没动过：焦点停在左栏当前项（最初的左上位置），别一上来就落在卡片里
    if (!state.moved && !overlayOpen()) {
      var navA = $('#nav .nav-item.active') || $('#nav .nav-item');
      if (navA && isVisible(navA)) focusEl(navA);
    }
  }

  function renderTopbar() {
    var browsing = state.view !== 'settings' && state.view !== 'installed' && state.view !== 'search';
    $('#platformChips').style.display = browsing ? '' : 'none';
    $('#sortChips').style.display = browsing ? '' : 'none';
    var c = counts();
    $$('#platformChips .chip').forEach(function (b) {
      var key = b.dataset.plat;
      var n = key === 'fav' ? c.fav : (key === 'tv' ? c.tv : c.android);
      b.innerHTML = (key === 'fav' ? '收藏' : (key === 'tv' ? 'TV 可装' : '安卓包')) + '<span class="n">' + n + '</span>';
      b.classList.toggle('on', key === state.plat);
    });
    $$('#sortChips .chip').forEach(function (b) { b.classList.toggle('on', b.dataset.sort === state.sort); });
    $$('#nav .nav-item').forEach(function (b) { b.classList.toggle('active', b.dataset.view === state.view); });
    // 右上角不再显示「索引：直连/本地缓存」这类半截文字，索引信息只留在左栏底部和设置页
  }

  function renderInstalled(box) {
    refreshInstalled();
    var rows = state.installed.map(function (a) {
      var repo = '';
      for (var k in state.pkgMap) { if (state.pkgMap[k] === a.pkg) { repo = k; break; } }
      return '' +
        '<div class="row" data-f data-fkey="inst:' + esc(a.pkg) + '">' +
        '<span class="ico"><span class="letter" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%">' + esc(letterOf(a.label || a.pkg)) + '</span></span>' +
        '<span class="grow"><span class="t">' + esc(a.label || a.pkg) + '</span>' +
        '<span class="d">' + esc(a.pkg) + ' · v' + esc(a.vn || a.vcode || '') + (repo ? ' · ' + esc(repo) : '') + '</span></span>' +
        '<span class="tail"><button class="btn" data-f data-act="launch" data-pkg="' + esc(a.pkg) + '" data-fkey="inst:open:' + esc(a.pkg) + '">打开</button>' +
        '<button class="btn danger" data-f data-act="uninstall" data-pkg="' + esc(a.pkg) + '" data-fkey="inst:del:' + esc(a.pkg) + '">卸载</button></span></div>';
    }).join('');
    box.innerHTML = '<div class="sectlabel">已安装 / 可卸载 ' + state.installed.length + ' 个（系统应用不计）</div>' +
      (rows ? '<div class="rows">' + rows + '</div>' : '<div class="empty">还没有装过别的应用</div>');
    restoreFocus();
  }

  function updBtnHtml() {
    var u = updState();
    if (u.state === 'checking') return '<button class="chip" data-f data-act="checkupd" data-fkey="upd">正在检查…</button>';
    if (u.state === 'new') return '<button class="chip on" data-f data-act="selfupdate" data-fkey="upd">下载并安装 ' + esc(u.ver) + '</button>';
    if (u.state === 'latest') return '<button class="chip" data-f data-act="checkupd" data-fkey="upd">已是最新 ' + esc(u.ver) + '</button>';
    if (u.state === 'error') return '<button class="chip" data-f data-act="checkupd" data-fkey="upd">重试检查更新</button>';
    return '<button class="chip" data-f data-act="checkupd" data-fkey="upd">检查更新</button>';
  }

  // 主题色：色点选择器（只出 chips，外框由卡片给）
  function accentHtmlInner() {
    var theme = resolvedTheme();
    return ACCENTS.map(function (a) {
      var c = theme === 'light' ? a.light[0] : a.dark[0];
      return '<button class="chip dot' + (settings.accent === a.id ? ' on' : '') + '" data-f data-act="accent" data-value="' + a.id +
        '" data-fkey="accent:' + a.id + '"><i class="sw" style="background:' + c + '"></i>' + a.label + '</button>';
    }).join('');
  }

  // 背景图：内置几张随包底图 + 本地图片（系统有选择器时可用）
  function bgChipsHtml() {
    var curId = BG_SRC[state.bgUrl] || '';
    var presets = BG_PRESETS.map(function (p) {
      return '<button class="chip' + (curId === p.id ? ' on' : '') + '" data-f data-act="bgpreset" data-value="' + p.src +
        '" data-fkey="bgp:' + p.id + '">' + p.label + '</button>';
    }).join('');
    return presets +
      '<button class="chip" data-f data-act="pickbg" data-fkey="pickbg">' + (state.bgBusy ? '选择中…' : '本地图片') + '</button>' +
      (state.bgUrl ? '<button class="chip" data-f data-act="clearbg" data-fkey="clearbg">不用背景图</button>' : '');
  }

  // 透明度档位：只作用最底下那层底图
  function bgOpHtml() {
    return BG_OP.map(function (v) {
      var pct = Math.round(v * 100);
      var on = Math.abs((settings.bgOp || 0) - v) < 0.01;
      return '<button class="chip' + (on ? ' on' : '') + '" data-f data-act="bgop" data-value="' + v + '" data-fkey="bgop:' + v + '">' + pct + '%</button>';
    }).join('');
  }

  // ── 背景图 ──────────────────────────────────────────────────────────────
  // 交给原生打开系统图片选择器；原生读图后缩到 1600px 再回推 dataURL，页面不做文件权限
  function pickBg() {
    if (state.bgBusy) return;
    var r = shell('pick_image', { id: 'bg' });
    if (!r || r.ok === false) {
      toast('打不开图片选择器：' + ((r && r.error) || '原生没响应'), 3600);
      return;
    }
    state.bgBusy = true;
    render();
  }
  function onBgResult(ev) {
    state.bgBusy = false;
    if (!ev.ok) {
      if (ev.error && ev.error !== 'cancel') toast('背景图没取到：' + ev.error, 3600);
      render();
      return;
    }
    state.bgUrl = ev.dataUrl || '';
    try { writeJson(BG_KEY, state.bgUrl); } catch (e) { toast('图太大存不下，换张小一点的', 3200); }
    applyBg();
    render();
    toast('背景图已更换，可以在下面调透明度');
  }

  // ── 设置页：两列四行卡片 ────────────────────────────────────────────────
  // 每张卡是一组，卡内上下一行一行走、左右走到头就交给另一列；
  // 焦点永远落在有实心边框的控件上，左列最左再按左键直接回左栏。
  // 每张卡左上角一枚线性图标，让「这一块是干什么的」不用读字就看得出来
  var CARD_ICONS = {
    '外观': '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>',
    '主题色与背景': '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18h1.6a2 2 0 0 0 0-4H13a2 2 0 0 1 0-4h3.8A3.9 3.9 0 0 0 20.7 9 6 6 0 0 0 12 3z"/><circle cx="8.2" cy="9.4" r="1"/><circle cx="8.2" cy="14" r="1"/></svg>',
    '网络与代理': '<svg viewBox="0 0 24 24"><path d="M4 9.2a12 12 0 0 1 16 0"/><path d="M7.2 12.6a8 8 0 0 1 9.6 0"/><path d="M10.2 16a4.2 4.2 0 0 1 3.6 0"/><circle cx="12" cy="19.4" r="1"/></svg>',
    'GitHub 账号': '<svg viewBox="0 0 24 24"><path d="M9 20.5c-4 1.4-4-2.4-5.8-2.9m11.6 5V19c0-1 .1-1.4-.5-2 2.7-.3 4.4-1.4 4.4-5a3.9 3.9 0 0 0-1.1-2.7 3.6 3.6 0 0 0-.1-2.7s-1.2-.4-3.7 1.4a9.3 9.3 0 0 0-4.9 0C7.4 3.2 6.2 3.6 6.2 3.6a3.6 3.6 0 0 0-.1 2.7A3.9 3.9 0 0 0 5 9c0 3.6 1.7 4.7 4.4 5-.6.6-.6 1.1-.5 2v3.5"/></svg>',
    '离线翻译': '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2"/><path d="M12 3.4a16 16 0 0 1 0 17.2 16 16 0 0 1 0-17.2z"/></svg>',
    '索引': '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="7.2" ry="2.9"/><path d="M4.8 6v6c0 1.6 3.2 2.9 7.2 2.9s7.2-1.3 7.2-2.9V6"/><path d="M4.8 12v6c0 1.6 3.2 2.9 7.2 2.9s7.2-1.3 7.2-2.9v-6"/></svg>',
    '关于': '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.6M12 7.6v.6"/></svg>',
    '存储与清理': '<svg viewBox="0 0 24 24"><rect x="3" y="4.6" width="18" height="6" rx="2"/><rect x="3" y="13.4" width="18" height="6" rx="2"/><path d="M7 7.6v.01M7 16.4v.01"/></svg>',
    '关于与诊断': '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.6M12 7.6v.6"/></svg>',
    '排障': '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.1"/><path d="M12 2.6v2.6M12 18.8v2.6M2.6 12h2.6M18.8 12h2.6M5.2 5.2l1.9 1.9M16.9 16.9l1.9 1.9M18.8 5.2l-1.9 1.9M7.1 16.9l-1.9 1.9"/></svg>'
  };

  function setCard(row, col, title, sub, body) {
    return '<section class="setcard" data-srow="' + row + '" data-scol="' + col + '">' +
      '<div class="sc-head"><span class="sc-ico">' + (CARD_ICONS[title] || '') + '</span><b>' + title + '</b>' +
      (sub ? '<span class="sc-sub">' + sub + '</span>' : '') + '</div>' +
      '<div class="sc-body">' + body + '</div></section>';
  }

  function chipRow(items) { return '<div class="sc-row">' + items + '</div>'; }

  function proxyText() {
    var n = net();
    if (!n.url) return '未配置（直连 GitHub 与镜像源）';
    if (!n.on) return '已填入但没开启：' + n.url;
    return '已开启：' + n.url;
  }

  // ── 设置页：单列菜单（一行一条，行右侧显示当前值）────────────────────────
  // 8 组设置全部展开塞不进 540px 视口，所以主界面只列组名，
  // 按「确认」进该组的编辑面板，改完按返回（或「完成」）回到这一列。
  var SET_GROUPS = [
    { k: 'look', t: '外观', sub: '主题与布局' },
    { k: 'theme', t: '主题色与背景', sub: '主题色 · 背景图 · 透明度' },
    { k: 'proxy', t: '网络与代理', sub: '应用内代理 · 只对本应用生效' },
    { k: 'gh', t: 'GitHub 账号', sub: '在线搜索额度' },
    { k: 'mt', t: '离线翻译', sub: '设备端英译中' },
    { k: 'idx', t: '索引', sub: '条目来源与同步' },
    { k: 'store', t: '存储与清理', sub: '缓存 · 安装包 · 自动清理' },
    { k: 'about', t: '关于与诊断', sub: '版本 · 更新 · 网络诊断' }
  ];

  function themeLabel() {
    return settings.theme === 'light' ? '浅色' : (settings.theme === 'dark' ? '深色' : '跟随系统');
  }
  function accentLabelNow() {
    var id = settings.accent || 'teal';
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].id === id) return ACCENTS[i].label + '色';
    return '青色';
  }
  function bgLabelNow() {
    if (!state.bgUrl) return '不用背景图';
    var id = BG_SRC[state.bgUrl] || '';
    for (var i = 0; i < BG_PRESETS.length; i++) if (BG_PRESETS[i].id === id) return BG_PRESETS[i].label;
    return '本地图片';
  }
  function setCacheData() {
    var nowMs = Date.now();
    if (!state.cache || !state.cacheAt || nowMs - state.cacheAt > 3000) {
      state.cache = shell('cache_stat') || state.cache || {};
      state.cacheAt = nowMs;
    }
    return state.cache || {};
  }

  // 菜单行右侧的当前值：一眼能看出这一组现在是什么状态
  function setGroupValue(key) {
    var n = net();
    var cc = state.cache || {};
    if (key === 'look') return themeLabel() + ' · ' + (settings.list ? '列表' : '九宫格');
    if (key === 'theme') return accentLabelNow() + ' · ' + bgLabelNow();
    if (key === 'proxy') return !n.url ? '未配置' : (n.on ? '已开启' : '未开启');
    if (key === 'gh') return ghToken() ? '@' + String((ghProfile() || {}).login || 'GitHub') : '未登录';
    if (key === 'mt') return mtReady() ? '已就绪' : '未安装';
    if (key === 'idx') return (state.items.length || 0) + ' 个条目';
    if (key === 'store') return (cc.cacheText || '0 B') + (Number(cc.apkCount || 0) > 0 ? ' · 包 ' + cc.apkCount : '');
    if (key === 'about') return 'v' + curVersion();
    return '';
  }

  // 各组的控件内容（原两列卡片的 body 原样搬过来，一行一条排）
  function setGroupBody(key) {
    var n = net();
    if (key === 'look') {
      var themes = [['system', '跟随系统'], ['dark', '深色'], ['light', '浅色']];
      var themeChips = themes.map(function (t) {
        return '<button class="chip' + (settings.theme === t[0] ? ' on' : '') + '" data-f data-act="theme" data-value="' + t[0] + '" data-fkey="theme:' + t[0] + '">' + t[1] + '</button>';
      }).join('');
      var layoutChips =
        '<button class="chip' + (!settings.list ? ' on' : '') + '" data-f data-act="layout" data-value="grid" data-fkey="layout:grid">九宫格</button>' +
        '<button class="chip' + (settings.list ? ' on' : '') + '" data-f data-act="layout" data-value="list" data-fkey="layout:list">列表</button>';
      return '<div class="sc-row"><span class="k">主题</span>' + themeChips + '</div>' +
        '<div class="sc-row"><span class="k">布局</span>' + layoutChips + '</div>' +
        '<div class="sc-hint">「跟随系统」跟着电视的系统深色/浅色走；首页与列表的卡片排布用「布局」切换。</div>';
    }
    if (key === 'theme') {
      return '<div class="sc-row"><span class="k">主题色</span>' + accentHtmlInner() + '</div>' +
        '<div class="sc-row"><span class="k">背景图</span>' + bgChipsHtml() + '</div>' +
        (state.bgUrl
          ? '<div class="sc-row"><span class="k">透明度</span>' + bgOpHtml() + '</div>'
          : '<div class="sc-hint">选一张背景图后可以再调它的透明度。</div>');
    }
    if (key === 'proxy') {
      return '<div class="sc-line"><span class="k">代理</span><span class="v' + (n.on && n.url ? ' on' : '') + '">' + esc(proxyText()) + '</span></div>' +
        '<div class="sc-hint">支持 HTTP 与 SOCKS5。启用后下载、索引与搜索请求都经它转发，不修改系统代理设置。</div>' +
        '<div class="sc-row">' +
        '<button class="chip' + (n.on && n.url ? ' on' : '') + '" data-f data-act="proxy-toggle" data-fkey="proxy:on">' +
        (n.on && n.url ? '停用代理' : '启用代理') + '</button>' +
        '<button class="chip" data-f data-act="proxy-edit" data-fkey="proxy:edit">' + (n.url ? '修改地址' : '设置地址') + '</button>' +
        '<button class="chip" data-f data-act="proxy-test" data-fkey="proxy:test">连通性测试</button>' +
        '</div>';
    }
    if (key === 'gh') {
      return ghToken()
        ? '<div class="sc-line"><span class="k">账号</span><span class="v on">@' + esc((ghProfile() || {}).login || 'GitHub') + '</span></div>' +
          '<div class="sc-hint">令牌只存这台电视本地，只发往 api.github.com。</div>' +
          '<div class="sc-row"><button class="chip" data-f data-act="gh-logout" data-fkey="gh:logout">退出登录</button></div>'
        : '<div class="sc-line"><span class="k">状态</span><span class="v">未登录（匿名模式额度较低）</span></div>' +
          '<div class="sc-hint">登录后在线搜索走你自己的账号额度，界面不显示剩余次数。</div>' +
          '<div class="sc-row">' +
          '<button class="chip on" data-f data-act="gh-login" data-fkey="gh:login">使用手机录入令牌</button>' +
          '<button class="chip" data-f data-act="gh-token-page" data-fkey="gh:tpage">打开令牌页面</button>' +
          '</div>';
    }
    if (key === 'mt') {
      return '<div class="sc-line"><span class="k">状态</span><span class="v' + (mtReady() ? ' on' : '') + '">' + esc(mtShortText()) + '</span></div>' +
        '<div class="sc-hint">约 154 MB。装好后应用简介优先在本地翻译，不走网络也不占在线额度；建议在 Wi-Fi 或以太网下下载。</div>' +
        '<div class="sc-row">' + mtBtnHtml() + '</div>';
    }
    if (key === 'idx') {
      return '<div class="sc-line"><span class="k">可装</span><span class="v"><b>' + state.items.length + '</b> 个 · TV 可装 ' + counts().tv + ' · 待核验 ' + counts().guess + ' · 安卓包 ' + counts().android + '</span></div>' +
        '<div class="sc-line"><span class="k">来源</span><span class="v">' + esc(state.indexFrom || '—') + '　' + esc(state.indexAt || '—') + '</span></div>' +
        '<div class="sc-hint">启动先用本地缓存，再自动拉云端最新；条目都过过 APK 核验。</div>' +
        '<div class="sc-row"><button class="chip" data-f data-act="reload" data-fkey="reload">重新同步索引</button></div>';
    }
    if (key === 'store') {
      var cc = setCacheData();
      var cacheBytesN = Number(cc.cache || 0);
      var apkBytesN = Number(cc.apk || 0);
      var autoDays = Number(cc.autoDays || 0);
      var lastCleanText = function (ms) {
        if (!ms) return '尚未清理';
        var d = new Date(ms);
        var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
        return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
      };
      var autoChip = function (d, label) {
        return '<button class="chip' + (autoDays === d ? ' on' : '') + '" data-f data-act="auto-days" data-value="' + d +
          '" data-fkey="auto:' + d + '">' + label + '</button>';
      };
      return '<div class="sc-line"><span class="k">缓存占用</span><span class="v"><b>' + esc(cc.cacheText || '0 B') + '</b>' +
        '<span class="sc-hint" style="display:block">临时文件 ' + esc(cc.tempText || '0 B') + ' · 网页缓存 ' + esc(cc.webText || '0 B') + '</span></span></div>' +
        '<div class="sc-line"><span class="k">安装包残留</span><span class="v"><b>' +
        (Number(cc.apkCount || 0) > 0 ? esc(String(cc.apkCount)) + ' 个 · ' + esc(cc.apkText || '0 B') : '无残留文件') + '</b>' +
        '<span class="sc-hint" style="display:block">包含应用升级包与其他安装包文件。</span></span></div>' +
        '<div class="sc-row"><span class="k">自动清理</span>' + autoChip(0, '关闭') + autoChip(7, '每 7 天') + autoChip(30, '每 30 天') + '</div>' +
        '<div class="sc-row"><span class="k">安装后</span>' +
        '<button class="chip' + (cc.delApk ? ' on' : '') + '" data-f data-act="apk-autodel" data-fkey="apk:autodel">' +
        '自动删包' + (cc.delApk ? ' · 开' : ' · 关') + '</button></div>' +
        '<div class="sc-hint">开启后只在装成功时删掉这次下载的安装包；装失败或取消都留着。</div>' +
        '<div class="sc-hint">清理缓存不会删离线语言包（' + esc(cc.modelText || '0 B') + '），也不影响设置与收藏；删除安装包不影响已装应用。</div>' +
        '<div class="sc-hint">上次清理：' + esc(lastCleanText(Number(cc.lastClean || 0))) + '（网页缓存会随浏览重新生成，属正常现象）</div>' +
        '<div class="sc-row">' +
        '<button class="chip' + (cacheBytesN > 0 ? ' on' : '') + '" data-f data-act="cache-clean" data-fkey="cache:clean">清理缓存</button>' +
        '<button class="chip' + (apkBytesN > 0 ? ' on' : '') + '" data-f data-act="apk-clean" data-fkey="apk:clean">删除安装包</button>' +
        '</div>';
    }
    if (key === 'about') {
      var u = updState();
      return '<div class="sc-line"><span class="k">版本</span><span class="v"><b>StarScout TV ' + esc(curVersion()) + '</b> · 可与手机版共存</span></div>' +
        '<div class="sc-hint">安装走系统安装器，首次要在系统里允许本应用安装未知应用。' +
        (u.state === 'error' ? '<br><span class="err">上次检查失败：' + esc(u.msg || '网络不通') + '</span>' : '') +
        '<br>网络：' + (state.probe && state.probe.length
          ? (state.probe.filter(function (r) { return r && r.ok; }).length + ' 通 · ' +
            (state.probe.length - state.probe.filter(function (r) { return r && r.ok; }).length) + ' 不通')
          : '没测过，装不上、索引拉不动时先测一遍') + '</div>' +
        '<div class="sc-row">' + updBtnHtml() +
        '<button class="chip" data-f data-act="gh" data-full="sudq666/StarScout" data-fkey="gh">项目主页</button></div>' +
        '<div class="sc-row">' +
        '<button class="chip' + (state.probing ? '' : ' on') + '" data-f data-act="probe" data-fkey="probe">' +
        (state.probing ? '检测中…' : '网络诊断') + '</button>' +
        (state.probe && state.probe.length
          ? '<button class="chip" data-f data-act="probe-view" data-fkey="probe:view">查看结果</button>' : '') +
        '<button class="chip" data-f data-act="crashlog" data-fkey="crash">崩溃日志</button>' +
        '</div>';
    }
    return '';
  }

  function setSheetHtml(key) {
    var g = null;
    for (var i = 0; i < SET_GROUPS.length; i++) if (SET_GROUPS[i].k === key) g = SET_GROUPS[i];
    if (!g) return '';
    return '<div class="sheet set-sheet" data-domain="overlay">' +
      '<h2>' + g.t + '</h2>' +
      '<div class="owner">' + g.sub + '</div>' +
      '<div class="sc-body">' + setGroupBody(key) + '</div>' +
      '<div class="set-foot"><button class="btn" data-f data-act="close" data-fkey="set:close">完成</button></div>' +
      '</div>';
  }

  function openSetGroup(key) {
    openOverlay(setSheetHtml(key), '#overlay .set-sheet [data-f]', key);
    // 进来先把焦点放在这一组当前选中的那一项上，按方向键就是换选项
    var on = $('#overlay .set-sheet .chip.on');
    if (on && isVisible(on)) focusEl(on);
  }

  // 面板里改了选项（主题、代理、清理…）后，把面板内容按最新状态重画，焦点留在刚按的控件上
  function refreshSetSheet() {
    if (!state.setGroup) return;
    var ov = $('#overlay');
    if (!ov || !overlayOpen() || !$('.set-sheet')) return;
    var fk = state.focusKey || '';
    ov.innerHTML = setSheetHtml(state.setGroup);
    var t = fk ? $('[data-fkey="' + fk.replace(/"/g, '\\"') + '"]') : null;
    if (t && isVisible(t)) { focusEl(t); return; }
    var f0 = $('#overlay .set-sheet [data-f]');
    if (f0) focusEl(f0);
  }

  function renderSettings(box) {
    setCacheData();
    var html = SET_GROUPS.map(function (g) {
      return '<button class="setrow" data-f data-act="set-open" data-group="' + g.k + '" data-fkey="set:' + g.k + '">' +
        '<span class="sc-ico">' + (CARD_ICONS[g.t] || '') + '</span>' +
        '<span class="sr-name">' + g.t + '</span>' +
        '<span class="sr-val">' + esc(setGroupValue(g.k)) + '</span>' +
        '<span class="sr-arrow">›</span></button>';
    }).join('');
    box.innerHTML = '<div class="settings-fit"><div class="setlist">' + html + '</div></div>';
    restoreFocus();
    fitSettings();
    if (state.setGroup) refreshSetSheet();
  }

  // 设置页一屏放完：内容比可用高度高就整体等比缩一点（文字仍是可读字号），
  // 缩到 0.8 还放不下才让内容区自己滚，绝不出现「半张卡被切掉还看不到底」的情况
  function fitSettings() {
    var box = $('#content');
    if (!box) return;
    var wrap = box.querySelector('.settings-fit');
    if (!wrap) return;
    wrap.style.transform = 'none';
    wrap.style.width = '100%';
    wrap.style.marginBottom = '0px';
    var avail = box.clientHeight - 8;
    var h = wrap.scrollHeight;
    if (h > avail && h > 0) {
      var k = Math.max(0.8, avail / h);
      wrap.style.transformOrigin = 'top left';
      wrap.style.transform = 'scale(' + k.toFixed(3) + ')';
      wrap.style.width = (100 / k).toFixed(2) + '%';
      // 缩放不改变布局高度，用负 margin 把多占的空白收掉，否则内容区还留着一条滚不动的滚动条
      wrap.style.marginBottom = Math.round((k - 1) * h) + 'px';
    }
  }

  var HIST_KEY = 'ss_hist_v1';

  function readHist() {
    var h = readJson(HIST_KEY, []);
    return Array.isArray(h) ? h.slice(0, 8) : [];
  }
  function pushHist(q) {
    q = (q || '').trim();
    if (!q) return;
    var h = readHist().filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); });
    h.unshift(q);
    writeJson(HIST_KEY, h.slice(0, 8));
  }

  /** 热门榜：只留一个综合榜，不堆一堆没用的分类榜 */
  function hotGroups() {
    var score = function (i) { return (i.stars || 0) * (i.tv ? 1.6 : 1); };
    var top = state.items.slice()
      .filter(function (i) { return (i.stars || 0) >= 100; })
      .sort(function (a, b) { return score(b) - score(a); })
      .slice(0, 16);
    return top.length ? [{ label: '热门搜索', items: top }] : [];
  }

  function searchMatches() {
    var q = state.query.trim().toLowerCase();
    if (!q) return [];
    return state.items.filter(function (i) {
      return (i.full + ' ' + i.desc + ' ' + i.topics.join(' ')).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return b.stars - a.stars; }).slice(0, 60);
  }

  // ── 输入框光标：左/右键移动，字母插在光标处，退格删光标前一个字 ──────────
  function caretAt() {
    var q = state.query || '';
    var c = Number(state.caret);
    if (!isFinite(c)) c = q.length;
    return Math.max(0, Math.min(q.length, c));
  }
  function insertText(text) {
    text = String(text == null ? '' : text);
    if (!text) return;
    var q = state.query || '', c = caretAt();
    state.query = (q.slice(0, c) + text + q.slice(c)).slice(0, 40);
    state.caret = Math.min(state.query.length, c + text.length);
  }
  function delBack() {
    var q = state.query || '', c = caretAt();
    if (!c) return;
    state.query = q.slice(0, c - 1) + q.slice(c);
    state.caret = c - 1;
  }
  function boxHtml() {
    var q = state.query || '', c = caretAt();
    if (!q) return '<span class="ph">输入应用名 / 作者名</span><span class="caret"></span>';
    return '<span class="btxt">' + esc(q.slice(0, c)) + '</span><span class="caret"></span>' +
      '<span class="btxt">' + esc(q.slice(c)) + '</span>';
  }

  // ── 在线搜索：本地索引之外，再问一次 GitHub，按仓库全名去重合并 ──────────
  var SEARCH_API = 'https://api.github.com/search/repositories?q=';
  function onlineItem(r) {
    if (!r || !r.full_name) return null;
    var parts = String(r.full_name).split('/');
    var topics = Array.isArray(r.topics) ? r.topics : [];
    var desc = r.description || '';
    var hay = (r.full_name + ' ' + desc + ' ' + topics.join(' ')).toLowerCase();
    var it = {
      full: r.full_name, owner: (r.owner && r.owner.login) || parts[0], name: r.name || parts[1] || r.full_name,
      desc: desc, stars: Number(r.stargazers_count) || 0,
      updated: r.pushed_at || '', created: r.created_at || '', topics: topics,
      version: '', tv: TV_WORDS.test(hay) || TV_KNOWN.test(hay), cat: categoryOf(hay),
      pkg: state.pkgMap[r.full_name] || '', online: true
    };
    // 在线查到的仓库也要能点开详情、能装，先登记进索引表
    if (!state.byFull[it.full]) state.byFull[it.full] = it;
    return it;
  }
  function onlineSearch(q) {
    q = (q || '').trim();
    if (!q) return;
    var had = state.oq && state.oq.q === q ? state.oq : null;
    state.oq = { q: q, busy: true, done: false, err: (had ? '' : ''), list: had ? had.list : [] };
    var tail = '&sort=stars&order=desc&per_page=30';
    var enc = encodeURIComponent(q + ' in:name,description,topics');
    var direct = SEARCH_API + enc + tail;
    // 登录后只打直连（带令牌），镜像不透传 Authorization
    var urls = ghToken() ? [direct] : [direct].concat(MIRRORS.map(function (m) { return m + direct; }));
    var i = 0;
    (function next() {
      var oq = state.oq;
      if (!oq || oq.q !== q) return;
      if (i >= urls.length) {
        oq.busy = false; oq.done = true;
        if (!oq.err) oq.err = '接口都不通';
        if (state.view === 'search') render();
        return;
      }
      var u = urls[i++];
      ghRequest(u, 9000).then(function (data) {
        var cur = state.oq;
        if (!cur || cur.q !== q) return;
        var rows = (data && Array.isArray(data.items)) ? data.items : [];
        cur.list = rows.map(onlineItem).filter(Boolean);
        cur.busy = false; cur.done = true; cur.err = '';
        if (state.view === 'search') render();
      }).catch(function (e) {
        var cur = state.oq;
        if (!cur || cur.q !== q) return;
        var msg = (e && e.message) || '不通';
        cur.err = /40[13]|rate|limit/i.test(msg)
          ? (ghToken() ? 'GitHub 暂时拒绝了这个请求（稍等再试）' : 'GitHub 限流了：未登录每分钟只有 10 次，可在设置里登录 GitHub 账号')
          : ('网络不通（' + msg + '）');
        next();
      });
    })();
  }

  function resultsHtml() {
    var local = searchMatches();
    var oq = state.oq && state.oq.q === (state.query || '').trim() ? state.oq : null;
    var online = oq ? (oq.list || []) : [];
    var seen = {}, merged = [];
    local.concat(online).forEach(function (it) {
      if (seen[it.full]) return;
      seen[it.full] = 1;
      merged.push(it);
    });
    merged.sort(function (a, b) { return (b.stars || 0) - (a.stars || 0); });
    var head = '<div class="sr-t">搜索结果 ' + merged.length + ' 个' +
      (oq && oq.busy ? '<span class="sr-busy">· 正在在线搜 GitHub…</span>' : '') + '</div>';
    var note = '';
    if (oq && oq.err) note = '<div class="sr-warn">在线搜索没成：' + esc(oq.err) + '（本地结果照常显示，再按一次「搜索」可重试）</div>';
    else if (oq && oq.done && !online.length) note = '<div class="sr-warn">在线没搜到更多，下面是本地索引的结果。</div>';
    var body = merged.length
      ? '<div class="grid sr-grid">' + merged.map(cardHtml).join('') + '</div>'
      : '<div class="empty">没找到「' + esc(state.query) + '」' + (oq && oq.busy ? '，正在在线搜…' : '，换个词试试') + '</div>';
    return head + note + body;
  }

  function hotHtml() {
    var groups = hotGroups();
    if (!groups.length) return '<div class="empty">索引还没拉下来</div>';
    return groups.map(function (g) {
      return '<div class="hot-wrap"><div class="hot-label">' + esc(g.label) + '</div>' +
        '<div class="hot-chips">' + g.items.map(function (i, idx) {
          var cls = idx < 3 ? ' lg' : (idx < 8 ? ' md' : '');
          return '<button class="hot-chip' + cls + '" data-f data-act="open" data-full="' + esc(i.full) + '" data-fkey="hot:' + esc(i.full) + '">' +
            esc(i.name) + '<span class="st">★' + fmtStars(i.stars) + '</span></button>';
        }).join('') + '</div></div>';
    }).join('');
  }

  function histRowsHtml() {
    var h = readHist();
    if (!h.length) return '<div class="hist-empty">还没有搜索记录</div>';
    return h.map(function (x, i) {
      return '<div class="hist-row">' +
        '<button class="hist-chip" data-f data-act="hist" data-idx="' + i + '" data-k="' + esc(x) + '" data-fkey="h:' + i + '">' + esc(x) + '</button>' +
        '<button class="btn tiny del" data-f data-act="histdel" data-idx="' + i + '" data-fkey="hx:' + i + '">✕</button>' +
        '</div>';
    }).join('');
  }

  function renderSearch(box) {
    var keys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
    var kb = keys.map(function (k) {
      return '<button class="key" data-f data-act="key" data-k="' + k + '" data-fkey="k:' + k + '">' + k + '</button>';
    }).join('');
    var hist = readHist();

    box.innerHTML = '<div class="search-wrap">' +
      // 第 1 栏：搜索历史，可删单条、可整体清空
      '<div class="search-hist" data-domain="hist">' +
      '<div class="sl-head"><span class="sl-t">搜索历史</span>' +
      (hist.length ? '<button class="btn tiny" data-f data-act="histclear" data-fkey="h:clear">清空</button>' : '') +
      '</div>' +
      '<div class="hist-list">' + histRowsHtml() + '</div>' +
      '</div>' +
      // 第 2 栏：输入框 + 功能键 + 键盘（整栏右移，一屏内不滚动）
      '<div class="search-left" data-domain="pad">' +
      '<div class="search-box" data-f data-fkey="s:box">' + boxHtml() + '</div>' +
      '<div class="sl-actions">' +
      '<button class="btn" data-f data-act="dosearch" data-fkey="s:go">搜索</button>' +
      '<button class="btn" data-f data-act="back" data-fkey="k:back">退格</button>' +
      '<button class="btn" data-f data-act="qr" data-fkey="k:qr">扫码输入</button>' +
      '<button class="btn" data-f data-act="clear" data-fkey="k:clear">清空</button>' +
      '</div>' +
      '<div class="keyboard">' + kb + '</div>' +
      '</div>' +
      // 第 3 栏：有输入是结果，没输入是热门（小字号、靠右）
      '<div class="search-right" data-domain="list">' +
      (state.query ? resultsHtml() : hotHtml()) +
      '</div>' +
      '</div>';

    // 保持当前焦点所在的控件（按字母不要跳回输入框）；实在找不到才回输入框
    var fk = state.focusKey;
    var t = fk ? $('[data-fkey="' + fk.replace(/"/g, '\\"') + '"]') : null;
    if (t && isVisible(t)) focusEl(t);
    else focusEl($('[data-fkey="s:box"]'));
  }

  // ── 覆盖层 ──────────────────────────────────────────────────────────────
  function overlayOpen() {
    var ov = $('#overlay');
    return ov && !ov.classList.contains('hidden');
  }
  function openOverlay(html, focusSelector, group) {
    var ov = $('#overlay');
    state.setGroup = group || '';
    ov.innerHTML = html;
    ov.classList.remove('hidden');
    hostState(true, 'layer');
    var target = focusSelector ? $(focusSelector) : $('#overlay .btn');
    focusEl(target || $('#overlay [data-f]'));
  }
  function closeOverlay() {
    var ov = $('#overlay');
    ov.classList.add('hidden');
    ov.innerHTML = '';
    state.detailPkg = '';
    state.setGroup = '';
    hostState(false, state.view);
    // 回到进来之前那张卡片，并把列表滚回原位置（焦点滚动会带动容器，最后再校一次）
    var snap = state.retSnap;
    state.retSnap = null;
    if (snap && snap.view === state.view) {
      var cont = $('#content');
      if (cont) cont.scrollTop = snap.scroll;
      var key = snap.key;
      var t = key ? $('[data-fkey="' + key.replace(/"/g, '\\"') + '"]') : null;
      if (t && isVisible(t)) {
        focusEl(t);
        if (cont) cont.scrollTop = snap.scroll;
        return;
      }
      restoreFocus(true);
      if (cont) cont.scrollTop = snap.scroll;
      return;
    }
    restoreFocus(true);
  }

  // ── 简介翻译：先看缓存，再走免密钥接口（Google 翻译 → MyMemory 兜底） ────
  var trCache = null;
  function trAll() { if (!trCache) trCache = readJson(TR_KEY, {}) || {}; return trCache; }
  function trHash(s) {
    var h = 5381, t = String(s || '');
    for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
    return String(h);
  }
  function trGet(full, src) {
    var e = trAll()[full];
    return (e && e.h === trHash(src) && e.zh) ? e.zh : '';
  }
  function trPut(full, src, zh) {
    var c = trAll();
    c[full] = { h: trHash(src), zh: zh };
    writeJson(TR_KEY, c);
  }
  // 只有「英文为主、没有中文」的简介才需要翻译，中文简介不显示这个按钮
  function needTr(text) {
    text = String(text || '');
    return /[A-Za-z]{3}/.test(text) && !/[\u4e00-\u9fff]/.test(text);
  }
  function fetchText(url, ms) {
    return new Promise(function (resolve, reject) {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('超时')); }, ms || 8000);
      fetch(url, ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' })
        .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
        .then(resolve)
        .catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }
  // POST 版：微软 Edge 翻译网关只收 POST + application/json（GET 会 400）
  function fetchPostText(url, bodyText, ms) {
    return new Promise(function (resolve, reject) {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('超时')); }, ms || 8000);
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyText,
        cache: 'no-store',
        signal: ctl ? ctl.signal : undefined
      }).then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
        .then(resolve)
        .catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }
  function parseTr(txt) {
    try {
      var j = JSON.parse(txt);
      if (Array.isArray(j) && Array.isArray(j[0])) {
        var out = j[0].map(function (seg) { return (seg && seg[0]) ? seg[0] : ''; }).join('');
        if (out) return out;
      }
      if (j && j.responseData && j.responseData.translatedText) return j.responseData.translatedText;
    } catch (e) { }
    return '';
  }
  // 免密钥在线翻译，四个源按顺序试：
  // ① 微软 Edge 翻译网关 —— 国内直连可达、没有每日额度、CORS 开放（返回 text/plain 但内容是 JSON），
  //    只收 POST + application/json，body 是 ["待翻文本"] 数组；
  // ② MyMemory —— 额度很小（约 500 字/天），撞 429/403 就冷却 30 分钟，别每点一次又白等一趟；
  // ③④ Google GTX —— 国内基本直连不通，给短超时放最后。
  var EDGE_TR_URL = 'https://edge.microsoft.com/translate/translatetext?fromLang=en&to=zh-Hans';
  var MM_COOL_KEY = 'ss_tv_mm_cool';
  function mmOpen() {
    var until = 0;
    try { until = Number(sessionStorage.getItem(MM_COOL_KEY) || 0); } catch (e) { until = 0; }
    return Date.now() >= until;
  }
  function mmCool(ms) {
    try { sessionStorage.setItem(MM_COOL_KEY, String(Date.now() + (ms || 30 * 60 * 1000))); } catch (e) { }
  }
  function normTr(raw) {
    var t = String(raw || '').trim();
    if (!t) return '';
    // MyMemory 额度用完/超长会回一段英文警告，不能当译文
    if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(t)) return '';
    return t;
  }
  // ── 离线（设备端）翻译：跟手机版同一套 —— 词表随包、模型首次按需下载 ────────
  var MT_STATE = { state: 'unknown', pct: 0, downloading: false, error: '', done: 0, total: 0, arch32: false };
  function mtRefresh() {
    var r = shell('mt_status');
    if (!r || r.ok === false) {
      MT_STATE.state = 'unknown';
      MT_STATE.error = (r && r.error) || '';
      return MT_STATE;
    }
    MT_STATE.state = r.state || 'unknown';
    MT_STATE.error = r.error || '';
    MT_STATE.arch32 = !!r.arch32;
    MT_STATE.done = Number(r.bytes) || 0;
    MT_STATE.total = Number(r.total) || 0;
    return MT_STATE;
  }
  function mtReady() { return MT_STATE.state === 'installed'; }
  var mtSeq = 0, mtWait = {};
  function nativeTranslate(text) {
    return new Promise(function (resolve, reject) {
      if (!window.StarScoutShell || !window.StarScoutShell.call) { reject(new Error('没有原生桥')); return; }
      var id = 'mt' + (++mtSeq) + '_' + Date.now();
      var timer = setTimeout(function () { delete mtWait[id]; reject(new Error('设备端翻译超时')); }, 45000);
      mtWait[id] = function (ev) {
        clearTimeout(timer);
        delete mtWait[id];
        if (ev && ev.ok && ev.text) resolve(ev.text);
        else reject(new Error('设备端没译出来'));
      };
      var r = shell('mt_translate', { id: id, text: text });
      if (!r || r.ok === false) {
        clearTimeout(timer);
        delete mtWait[id];
        reject(new Error((r && r.error) || '设备端翻译没起来'));
      }
    });
  }
  function mtPrepare() {
    if (MT_STATE.downloading) return;
    MT_STATE.downloading = true;
    MT_STATE.pct = 0;
    var r = shell('mt_prepare');
    if (!r || r.ok === false) {
      MT_STATE.downloading = false;
      toast('离线包没起来：' + ((r && r.error) || '原生没响应'), 4200);
      return;
    }
    toast('开始下载离线翻译包（约 154MB），进度在设置页', 4600);
  }
  function mtCancel() {
    shell('mt_cancel');
    MT_STATE.downloading = false;
    toast('已取消下载离线语言包');
  }
  function mtText() {
    if (MT_STATE.state === 'installed') return '设备端离线翻译已就绪：简介先在本机翻，译不出来再走在线。';
    if (MT_STATE.downloading) {
      var pct = Math.round(MT_STATE.pct || 0);
      return '离线翻译包下载中 ' + pct + '%（约 154MB，首次要下三个模型，之后不用再下）。';
    }
    // 32 位电视：模型放不进 32 位地址空间，硬加载就是闪退，这里说清楚别再让人白等下载
    if (MT_STATE.arch32) return '这台电视是 32 位系统，设备端翻译跑不起来（模型约 154MB，32 位进程装不下，之前就是这里闪退）。简介翻译走在线源，已经换成国内能直连的微软翻译。';
    if (MT_STATE.state === 'unsupported') return '这台设备的 CPU 不支持设备端翻译（缺 NEON），只能走在线。';
    return '装一次离线包（约 154MB），以后断网也能把英文简介译成中文；不装就只能走在线接口，国内经常连不上。';
  }
  /** 设置卡片里的一行短状态：卡片窄，长句放不下 */
  function mtShortText() {
    // 32 位电视：模型放不下，硬加载就是闪退，这里直接说清楚
    if (MT_STATE.arch32) return '32 位系统跑不了离线包，简介只走在线翻译';
    if (MT_STATE.state === 'installed') return '已就绪（设备端）';
    if (MT_STATE.downloading) {
      var pct = Math.round(MT_STATE.pct || 0);
      var done = MT_STATE.done > 0 ? ' · ' + fmtSize(MT_STATE.done) : '';
      return '下载中 ' + pct + '%' + done;
    }
    if (MT_STATE.state === 'unsupported') return '本机 CPU 不支持，只能走在线';
    return '未安装（约 154MB）';
  }
  function mtBtnHtml() {
    if (MT_STATE.arch32) return '<button class="chip" data-f data-act="mtcheck" data-fkey="mt">32 位：只用在线</button>';
    if (MT_STATE.state === 'installed') return '<button class="chip" data-f data-act="mtcheck" data-fkey="mt">已启用（设备端）</button>';
    if (MT_STATE.downloading) return '<button class="chip" data-f data-act="mtcancel" data-fkey="mt">取消下载</button>';
    if (MT_STATE.state === 'unsupported') return '<button class="chip" data-f data-act="mtcheck" data-fkey="mt">不支持</button>';
    return '<button class="chip on" data-f data-act="mtprepare" data-fkey="mt">下载离线语言包</button>';
  }

  function translateText(text) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('没有简介可翻'));
    mtRefresh();
    // 顺序与手机版一致：离线包在 → 设备端先行、在线兜底；不在 → 在线先行、离线兜底
    if (mtReady()) {
      return nativeTranslate(q).then(function (zh) {
        if (!zh) throw new Error('空译文');
        return zh;
      }).catch(function () { return onlineTranslate(q); });
    }
    return onlineTranslate(q).catch(function (e) {
      return nativeTranslate(q).catch(function () { throw e; });
    });
  }

  // ① 微软 Edge：返回 [{"detectedLanguage":…,"translations":[{"text":"…"}]}]
  function edgeTranslate(q) {
    return fetchPostText(EDGE_TR_URL, JSON.stringify([q.slice(0, 1800)]), 6000).then(function (txt) {
      var j = null;
      try { j = JSON.parse(txt); } catch (e) { j = null; }
      var zh = '';
      if (Array.isArray(j) && j[0] && j[0].translations && j[0].translations[0]) zh = j[0].translations[0].text || '';
      else if (Array.isArray(j)) zh = String(j[0] || '');   // 兼容直接回 ["译文"] 的情形
      zh = normTr(zh);
      if (!zh) throw new Error('没给译文');
      return zh;
    });
  }
  // ② MyMemory：单次 500 字符，额度用完会回一段英文警告
  function myMemoryTranslate(q) {
    var u = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q.slice(0, 480)) + '&langpair=en%7Czh-CN';
    return fetchText(u, 3000).then(function (txt) {
      if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(txt)) throw new Error('当天额度用完');
      var zh = normTr(parseTr(txt));
      if (!zh) throw new Error('没给译文');
      return zh;
    });
  }
  // ③④ Google GTX
  function googleTranslate(base, q) {
    return fetchText(base + encodeURIComponent(q), 3500).then(function (txt) {
      var zh = normTr(parseTr(txt));
      if (!zh) throw new Error('没给译文');
      return zh;
    });
  }

  function onlineTranslate(text) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('没有简介可翻'));
    var g1 = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=';
    var g2 = 'https://translate.google.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=';
    var jobs = [
      { n: '微软翻译', f: function () { return edgeTranslate(q); } },
      { n: 'MyMemory', f: function () { return myMemoryTranslate(q); }, cool: true },
      { n: 'Google 谷歌', f: function () { return googleTranslate(g1, q); } },
      { n: 'Google 谷歌', f: function () { return googleTranslate(g2, q); } }
    ];
    var i = 0, why = [];
    function step() {
      while (i < jobs.length) {
        var job = jobs[i++];
        if (job.cool && !mmOpen()) { why.push(job.n + ' 当天额度用完'); continue; }
        return (function (jb) {
          return jb.f().catch(function (e) {
            var m = (e && e.message) || '不通';
            if (jb.cool && /429|403|额度/.test(m)) mmCool();
            why.push(jb.n + ' ' + m);
            return step();
          });
        })(job);
      }
      return Promise.reject(new Error('在线翻译没连上（' + (why.join('；') || '网络不通') + '）'));
    }
    return step();
  }
  function doTranslate(full) {
    var item = state.byFull[full];
    if (!item || !item.desc) { toast('这个项目没有简介'); return; }
    if (state.trBusy) { toast('上一段还在翻'); return; }
    state.trBusy = full;
    state.trErr = ''; state.trErrFor = '';
    state.trView = 'zh';
    openDetail(full, true);
    focusEl($('[data-fkey="d:tr"]'));
    translateText(item.desc).then(function (zh) {
      state.trBusy = '';
      trPut(full, item.desc, zh);
      if (overlayOpen() && state.detailFull === full) {
        openDetail(full, true);
        focusEl($('[data-fkey="d:tr"]'));
      }
      toast('已译为中文，按「显示原文」可切回去');
    }).catch(function (e) {
      state.trBusy = '';
      // 给电视用户看的话，别甩接口地址和状态码
      var raw = ((e && e.message) || '');
      state.trErr = mtReady() ? '设备端和在线都没译出来，先看原文吧'
        : /在线翻译没连上/.test(raw)
          ? (MT_STATE.arch32
            ? '在线翻译没连上。这台电视是 32 位系统，离线包跑不了，只能靠在线源，换个网络或稍后再试'
            : '在线翻译没连上。设置 → 离线翻译 里装个包（约 154MB），以后断网也能翻')
          : '翻译没成，先看原文吧';
      state.trErrFor = full;
      if (overlayOpen() && state.detailFull === full) {
        openDetail(full, true);
        focusEl($('[data-fkey="d:tr"]'));
      }
      toast('翻译没成，原因写在简介下方', 3600);
    });
  }

  function openDetail(full, keep) {
    var item = state.byFull[full];
    if (!item) return;
    if (!keep) {
      state.trView = 'zh'; state.trErr = ''; state.trErrFor = '';
      // 记下进来之前停在哪张卡片、列表滚到哪：返回时原样还原，别弹回左上角
      var c0 = $('#content');
      var curEl = $('.focused');
      var curKey = (curEl && curEl.dataset) ? (curEl.dataset.fkey || '') : '';
      if (!curKey || curKey.indexOf('d:') === 0) curKey = full;   // 鼠标/触屏直接点进来的，就按这个条目还原
      state.retSnap = {
        key: curKey,
        scroll: c0 ? c0.scrollTop : 0,
        view: state.view,
        plat: state.plat,
        query: state.query,
        limit: state.limit
      };
    }
    state.detailFull = full;
    var pkg = state.pkgMap[full];
    state.detailPkg = pkg || '';
    var inst = pkg ? installedPkgs()[pkg] : null;
    state.focusKey = 'd:only';
    var actions = [];
    if (inst) {
      actions.push('<button class="btn primary" data-f data-act="launch" data-pkg="' + esc(pkg) + '" data-fkey="d:launch">打开应用</button>');
      actions.push('<button class="btn danger" data-f data-act="uninstall" data-pkg="' + esc(pkg) + '" data-fkey="d:uninstall">卸载</button>');
    } else {
      actions.push('<button class="btn primary" data-f data-act="install" data-full="' + esc(full) + '" data-fkey="d:install">下载并安装</button>');
    }
    actions.push('<button class="btn favbtn' + (isFav(full) ? ' on' : '') + '" data-f data-act="fav" data-full="' + esc(full) + '" data-fkey="d:fav">' +
      (isFav(full) ? '★ 已收藏' : '☆ 收藏') + '</button>');
    var raw = item.desc || '';
    var zh = raw ? trGet(full, raw) : '';
    var showing = !!zh && state.trView !== 'raw';
    if (zh) {
      actions.push('<button class="btn" data-f data-act="tr" data-full="' + esc(full) + '" data-fkey="d:tr">' +
        (showing ? '显示原文' : '显示中文') + '</button>');
    } else if (raw && needTr(raw)) {
      actions.push('<button class="btn" data-f data-act="tr" data-full="' + esc(full) + '" data-fkey="d:tr">' +
        (state.trBusy === full ? '翻译中…' : '译为中文') + '</button>');
    }
    actions.push('<button class="btn" data-f data-act="gh" data-full="' + esc(full) + '" data-fkey="d:gh">GitHub 页面</button>');
    actions.push('<button class="btn" data-f data-act="close" data-fkey="d:close">返回</button>');

    var descHtml = '<div class="detail-desc">' + esc(raw ? (showing ? zh : raw) : '这个项目没有写简介，直接去 GitHub 看吧。') + '</div>';
    if (state.trErr && state.trErrFor === full) {
      descHtml += '<div class="owner" style="color:#ffb4b4">翻译没成：' + esc(state.trErr) + '</div>';
    }

    openOverlay('<div class="sheet" data-domain="overlay">' +
      '<div class="detail-top"><div class="bigico ' + toneCls(item.owner, item.name) + '"><span class="letter">' + esc(letterOf(item.name)) + '</span><img data-step="1" data-owner="' + esc(item.owner) + '" src="' + esc(iconUrl(item.owner)) + '" onload="this.classList.add(\'on\')" onerror="ssImgFail(this)"></div>' +
      '<div><h2>' + esc(item.name) + '</h2><div class="owner">' + esc(item.full) + '</div>' +
      '<div class="badges" style="margin-top:10px">' + badgeHtml(item) +
      (isFav(full) ? '<span class="badge ghost" style="color:#ffe08a">★ 已收藏</span>' : '') +
      '<span class="badge ghost">★ ' + fmtStars(item.stars) + '</span>' +
      (item.version ? '<span class="badge ghost">' + esc(item.version) + '</span>' : '') +
      (item.updated ? '<span class="badge ghost">更新 ' + fmtDate(item.updated) + '</span>' : '') +
      (inst ? '<span class="badge ghost">已装 v' + esc(inst.vn || '') + '</span>' : '') +
      '</div></div></div>' +
      descHtml +
      ((item.topics || []).length ? '<div class="badges">' + item.topics.slice(0, 10).map(function (t) { return '<span class="badge ghost">' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="actions">' + actions.join('') + '</div></div>', '#overlay .btn.primary');
  }

  // 扫码面板：真弹层，失败原因写在面板里
  function openQrPanel() {
    state.qrError = '';
    var res = shell('input_start');
    if (!res || !res.ok) {
      state.qrError = (res && res.error) || '局域网服务没能启动（可能是盒子还没连上路由器）';
      renderQrPanel(null);
      return;
    }
    state.qrUrl = res.url;
    var qr = shell('qr', { text: res.url, size: 480 });
    if (!qr || !qr.ok) {
      state.qrError = (qr && qr.error) || '二维码生成失败';
      renderQrPanel(null);
      return;
    }
    state.qr = qr.data;
    renderQrPanel(qr.data);
    stopQrPoll();
    state.qrTimer = setInterval(function () {
      var got = shell('input_poll');
      if (got && got.ok && got.text) {
        insertText(got.text.trim());
        stopQr();
        setView('search');
      }
    }, 1200);
  }

  function renderQrPanel(dataUrl) {
    var body = dataUrl
      ? '<img src="' + esc(dataUrl) + '" alt="扫码输入">' +
        '<div class="qtx"><b>手机扫码，在手机上打字</b>' +
        '① 用手机相机或微信扫码<br>② 打开页面后在输入框里敲应用名<br>③ 点「发送到电视」，这里会自动填好' +
        '<div class="url">' + esc(state.qrUrl) + '</div>' +
        '手机和电视连同一台路由器即可，不走公网。' +
        '<div style="margin-top:14px"><button class="btn" data-f data-act="qrstop" data-fkey="qr:stop">关闭扫码</button></div></div>'
      : '<div class="qtx"><b>扫码输入暂时用不了</b><div class="err">' + esc(state.qrError) + '</div>' +
        '可以先用下面的字母键盘搜，或者检查盒子是否已连上路由器。' +
        '<div style="margin-top:14px"><button class="btn" data-f data-act="qrstop" data-fkey="qr:stop">知道了</button></div></div>';
    openOverlay('<div class="sheet qr-panel" data-domain="overlay">' + body + '</div>', '#overlay .btn');
  }

  function stopQrPoll() {
    if (state.qrTimer) { clearInterval(state.qrTimer); state.qrTimer = null; }
  }
  function stopQr() {
    stopQrPoll();
    state.qr = null;
    state.qrUrl = '';
    state.qrError = '';
    shell('input_stop');
    if (overlayOpen()) closeOverlay();
  }

  // 令牌页：电视没开代理时 github.com 打不开（gh-proxy 这类镜像只代理 release/raw 文件，
  // 转网页只会转出镜像自己的首页，实测不可用），所以给两条路：
  // ① 手机扫二维码，直接在手机上打开令牌页，生成后回来贴令牌（手机一般能上 GitHub）
  // ② 电视浏览器直连打开（电视自己的代理开了才通）
  function openGhTokenPanel() {
    var qr = shell('qr', { text: GH_TOKEN_URL, size: 460 });
    var ok = !!(qr && qr.ok && qr.data);
    var body = (ok ? '<img src="' + esc(qr.data) + '" alt="令牌页二维码">' : '') +
      '<div class="qtx"><b>打开 GitHub 令牌页</b>' +
      '① 手机相机或微信扫' + (ok ? '左边的二维码' : '下方地址') + '，直接在手机上打开令牌页<br>' +
      '② 在手机上新建令牌，勾上 read:user 与 public_repo<br>' +
      '③ 回来点「使用手机录入令牌」，把令牌贴到电视上' +
      (ok ? '' : '<div class="err">' + esc((qr && qr.error) || '二维码生成失败') + '</div>') +
      '<div class="url">' + esc(GH_TOKEN_URL) + '</div>' +
      '电视没开代理时自带浏览器打不开 github.com，别在这里等它转圈。' +
      '<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="btn primary" data-f data-act="gh-login" data-fkey="ghtk:login">用手机录入令牌</button>' +
      '<button class="btn" data-f data-act="ghtoken-open" data-fkey="ghtk:open">电视浏览器直连打开</button>' +
      '<button class="btn" data-f data-act="close" data-fkey="ghtk:close">关闭</button>' +
      '</div></div>';
    openOverlay('<div class="sheet qr-panel" data-domain="overlay">' + body + '</div>', '#overlay .btn.primary');
  }

  // ── GitHub 登录（手机扫码贴令牌，与手机版同一套 PAT 链路）────────────────────
  function openGhLogin() {
    state.ghErr = ''; state.ghBusy = false;
    var res = shell('input_start', { mode: 'gh' });
    if (!res || !res.ok) {
      state.ghErr = (res && res.error) || '局域网服务没能启动（可能是盒子还没连上路由器）';
      renderGhPanel(null);
      return;
    }
    state.ghUrl = res.url;
    var qr = shell('qr', { text: res.url, size: 480 });
    if (!qr || !qr.ok) {
      state.ghErr = (qr && qr.error) || '二维码生成失败';
      renderGhPanel(null);
      return;
    }
    renderGhPanel(qr.data);
    stopGhPoll();
    state.ghTimer = setInterval(function () {
      if (state.ghBusy) return;
      var got = shell('input_poll');
      if (!got || !got.ok || !got.text) return;
      var tok = String(got.text).trim();
      if (!tok) return;
      state.ghBusy = true;
      renderGhPanel(state.ghQr);
      ghLogin(tok).then(function (me) {
        state.ghBusy = false;
        stopGh();
        toast('已登录 @' + String((me && me.login) || 'GitHub'));
        render();
      }, function (err) {
        state.ghBusy = false;
        state.ghErr = String((err && err.message) || '登录失败，请检查令牌');
        renderGhPanel(state.ghQr);
      });
    }, 1500);
  }

  function renderGhPanel(dataUrl) {
    state.ghQr = dataUrl || null;
    var body;
    if (state.ghBusy) {
      body = '<div class="qtx"><b>正在校验令牌…</b>请稍等，马上出结果。</div>';
    } else if (dataUrl) {
      body = '<img src="' + esc(dataUrl) + '" alt="手机输入令牌">' +
        '<div class="qtx"><b>用手机扫码，粘贴 GitHub 令牌</b>' +
        '① 手机扫这个码<br>② 在页面上粘贴令牌，点「发送到电视」<br>③ 电视自动登录，搜索改用你的账号额度' +
        (state.ghErr ? '<div class="err">' + esc(state.ghErr) + '</div>' : '') +
        '<div class="url">' + esc(state.ghUrl) + '</div>' +
        '令牌只存这台电视本地，只发往 api.github.com。' +
        '<div style="margin-top:14px"><button class="btn" data-f data-act="gh-stop" data-fkey="gh:stop">关闭</button></div></div>';
    } else {
      body = '<div class="qtx"><b>扫码登录暂时用不了</b><div class="err">' + esc(state.ghErr || '局域网不通') + '</div>' +
        '可以先在手机浏览器里生成令牌，等电视连上路由器再登。' +
        '<div style="margin-top:14px"><button class="btn" data-f data-act="gh-stop" data-fkey="gh:stop">知道了</button></div></div>';
    }
    openOverlay('<div class="sheet qr-panel" data-domain="overlay">' + body + '</div>', '#overlay .btn');
  }

  function stopGhPoll() { if (state.ghTimer) { clearInterval(state.ghTimer); state.ghTimer = null; } }
  function stopGh() {
    stopGhPoll();
    state.ghUrl = ''; state.ghBusy = false;
    shell('input_stop');
    if (overlayOpen()) closeOverlay();
  }

  // ── 代理地址：借手机扫码输入（电视上没有好用的键盘）──────────────────────────
  function openProxyInput() {
    state.ghErr = ''; state.ghBusy = false;
    var res = shell('input_start', { mode: 'proxy' });
    if (!res || !res.ok) {
      state.ghErr = (res && res.error) || '局域网服务没能启动（可能是盒子还没连上路由器）';
      renderProxyPanel(null);
      return;
    }
    state.ghUrl = res.url;
    var qr = shell('qr', { text: res.url, size: 480 });
    if (!qr || !qr.ok) {
      state.ghErr = (qr && qr.error) || '二维码生成失败';
      renderProxyPanel(null);
      return;
    }
    renderProxyPanel(qr.data);
    stopGhPoll();
    state.ghTimer = setInterval(function () {
      var got = shell('input_poll');
      if (!got || !got.ok || !got.text) return;
      var addr = String(got.text).trim();
      if (!addr) return;
      var r = netSet(true, addr);
      if (!r || !r.ok) {
        state.ghErr = (r && r.error) || '地址不对，示例 http://192.168.1.2:7890';
        renderProxyPanel(state.ghQr);
        return;
      }
      stopGh();
      state.focusKey = 'proxy:on';
      render();
      toast('代理已开：' + net().url, 4200);
    }, 1500);
  }

  function renderProxyPanel(dataUrl) {
    state.ghQr = dataUrl || null;
    var body;
    if (dataUrl) {
      body = '<img src="' + esc(dataUrl) + '" alt="手机输入代理地址">' +
        '<div class="qtx"><b>用手机扫码，填代理地址</b>' +
        '① 手机扫这个码<br>② 输入形如 <b>http://192.168.1.2:7890</b> 或 <b>socks5://192.168.1.2:7891</b><br>③ 点「发送到电视」后自动开启' +
        (state.ghErr ? '<div class="err">' + esc(state.ghErr) + '</div>' : '') +
        '<div class="url">' + esc(state.ghUrl) + '</div>' +
        '只影响本应用取包/搜索走哪条路，不改系统代理。' +
        '<div style="margin-top:14px"><button class="chip" data-f data-act="gh-stop" data-fkey="gh:stop">关闭</button></div></div>';
    } else {
      body = '<div class="qtx"><b>扫码输入暂时用不了</b><div class="err">' + esc(state.ghErr || '局域网不通') + '</div>' +
        '等电视连上路由器再试。' +
        '<div style="margin-top:14px"><button class="chip" data-f data-act="gh-stop" data-fkey="gh:stop">知道了</button></div></div>';
    }
    openOverlay('<div class="sheet qr-panel" data-domain="overlay">' + body + '</div>', '#overlay .chip');
  }

  // ── 安装 ────────────────────────────────────────────────────────────────
  // 和手机版同一条路子：页面里 fetch 直连接口 → 官方镜像依次重试（索引就是这条路，实测能通）；
  // 都不行再交给原生（Java）走网页解析兜底，两条腿任何一条通就能装上。
  var pendingResolve = {};

  function apkScore(name) {
    var n = String(name || '').toLowerCase(), s = 0;
    if (/arm64|aarch64/.test(n)) s += 40;
    if (/armeabi|armv7/.test(n)) s += 30;
    if (/universal/.test(n)) s += 25;
    if (/x86/.test(n)) s -= 25;
    if (/debug/.test(n)) s -= 30;
    if (/tv/.test(n)) s += 3;
    return s;
  }
  function bestApk(assets) {
    var best = null, bs = -1e9;
    (assets || []).forEach(function (a) {
      var n = a && (a.name || '');
      if (!/\.apk$/i.test(n)) return;
      var s = apkScore(n);
      if (s > bs) { bs = s; best = a; }
    });
    return best ? { name: best.name, url: best.browser_download_url || best.url || '', size: Number(best.size) || 0 } : null;
  }
  function apkList(assets) {
    var out = [];
    (assets || []).forEach(function (a) {
      var n = a && (a.name || '');
      if (!/\.apk$/i.test(n)) return;
      out.push({ name: n, url: a.browser_download_url || a.url || '', size: Number(a.size) || 0 });
    });
    return out;
  }
  function apiUrls(full, opts) {
    var path = '/releases/latest';
    if (opts && opts.tag) path = '/releases/tags/' + encodeURIComponent(opts.tag);
    else if (opts && opts.tagPrefix) path = '/releases?per_page=40';
    var api = 'https://api.github.com/repos/' + full + path;
    // 带令牌时不走镜像：镜像域名是第三方中转，令牌不能发过去
    if (ghToken()) return [api];
    var urls = [api];
    MIRRORS.forEach(function (m) { urls.push(m + api); });
    return urls;
  }
  function jsResolve(full, opts) {
    var urls = apiUrls(full, opts), i = 0, why = [];
    function step() {
      if (i >= urls.length) return Promise.reject(new Error(why.join('；') || '接口都不通'));
      var u = urls[i++];
      var host = u.replace(/^https?:\/\//, '').split('/')[0];
      if (opts && opts.onStage) opts.onStage('找包 ' + i + '/' + urls.length + '：问 ' + host + ' 要最新版本…');
      return ghRequest(u, 7000).then(function (data) {
        var rel = null, asset = null;
        if (Array.isArray(data)) {
          data.some(function (r) {
            if (opts && opts.tagPrefix && String(r.tag_name || '').indexOf(opts.tagPrefix) !== 0) return false;
            var a = bestApk(r.assets);
            if (a) { rel = r; asset = a; return true; }
            return false;
          });
        } else if (data && typeof data === 'object') {
          rel = data;
          asset = bestApk(data.assets);
        }
        if (!asset) throw new Error(host + '：没有 APK');
        return {
          name: asset.name, url: asset.url, size: asset.size,
          tag: (rel && rel.tag_name) || (opts && opts.tag) || '',
          via: '接口/' + host,
          assets: apkList(rel && rel.assets)
        };
      }).catch(function (e) {
        var msg = (e && e.message) || '不通';
        why.push(host + '：' + msg);
        if (opts && opts.onStage) opts.onStage('找包 ' + i + '/' + urls.length + ' 没成（' + host + '：' + msg + '），换下一个…');
        return step();
      });
    }
    return step();
  }

  function nativeResolve(full, opts) {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      var hb = setInterval(function () {
        var p = pendingResolve[full];
        if (!p) { clearInterval(hb); return; }
        var s = Math.round((Date.now() - started) / 1000);
        if (opts && opts.onStage) opts.onStage('备份通道还在解析（已 ' + s + ' 秒，最多等 150 秒）…');
      }, 4000);
      pendingResolve[full] = {
        resolve: function (v) { clearInterval(hb); resolve(v); },
        reject: function (e) { clearInterval(hb); reject(e); }
      };
      var r = shell('resolve', { repo: full, tag: (opts && opts.tag) || '', tagPrefix: (opts && opts.tagPrefix) || '' });
      if (!r || r.ok === false) {
        delete pendingResolve[full];
        clearInterval(hb);
        reject(new Error('原生桥不可用'));
        return;
      }
      setTimeout(function () {
        var p = pendingResolve[full];
        if (!p) return;
        delete pendingResolve[full];
        clearInterval(hb);
        p.reject(new Error('150 秒还没拿到安装包地址，可能是网络太慢或被拦'));
      }, 150000);
    });
  }
  function settleResolve(full, asset) {
    var p = pendingResolve[full];
    if (!p) return false;
    delete pendingResolve[full];
    p.resolve(asset);
    return true;
  }
  function failResolve(full, why) {
    var p = pendingResolve[full];
    if (!p) return false;
    delete pendingResolve[full];
    p.reject(new Error(why || '没找到安装包'));
    return true;
  }

  function resolveAsset(full, opts) {
    opts = opts || {};
    return jsResolve(full, opts).catch(function (ejs) {
      if (opts.onStage) opts.onStage('接口都不通，改用备份通道（原生网页解析）…');
      return nativeResolve(full, opts).catch(function (enat) {
        throw new Error(((ejs && ejs.message) || '接口不通') + '｜备份通道：' + ((enat && enat.message) || '失败'));
      });
    });
  }

  // 同一版本常有好几个 APK（arm64 / armeabi / universal…）：默认给一个推荐，其余让用户自己挑。
  function devAbi() {
    var d = shell('device') || {};
    return String(d.abi || '').toLowerCase();
  }
  function abiScore(name, abi) {
    var n = String(name || '').toLowerCase(), s = 0;
    if (abi.indexOf('arm64') >= 0 && /arm64|aarch64/.test(n)) s += 40;
    if (abi.indexOf('armeabi') >= 0 && /armeabi|armv7/.test(n)) s += 36;
    if (abi.indexOf('x86_64') >= 0 && /x86_64|x64/.test(n)) s += 40;
    if (abi.indexOf('x86') >= 0 && /x86/.test(n)) s += 30;
    if (/universal/.test(n)) s += 20;
    if (/debug/.test(n)) s -= 30;
    return s;
  }
  // 这个包在当前盒子上到底能不能装：架构对得上、或本身就是通用包。
  function abiFit(name, abi) {
    var n = String(name || '').toLowerCase();
    if (/universal|noarch|all/.test(n)) return true;
    var tagged = /arm64|aarch64|armeabi|armv7|x86_64|x64|x86|mips/.test(n);
    if (!tagged) return true;
    abi = abi || '';
    if (abi.indexOf('arm64') >= 0 && /arm64|aarch64/.test(n)) return true;
    if (abi.indexOf('armeabi') >= 0 && /armeabi|armv7/.test(n)) return true;
    if (abi.indexOf('x86_64') >= 0 && /x86_64|x64|x86/.test(n)) return true;
    if (abi.indexOf('x86') >= 0 && /x86/.test(n)) return true;
    return false;
  }
  function rankApks(list) {
    var abi = devAbi();
    return list.slice().sort(function (a, b) { return abiScore(b.name, abi) - abiScore(a.name, abi); });
  }
  function openApkPicker(full, list) {
    var abi = devAbi();
    var rows = rankApks(list);
    var item = state.byFull[full];
    state.pickList = rows;
    state.pickFull = full;
    openOverlay(
      '<div class="sheet apk-panel" data-domain="overlay">' +
        '<h2>选择安装包</h2>' +
        '<div class="owner">' + esc((item && item.name) || full) + ' · 共 ' + rows.length + ' 个 APK · 本机架构 ' + esc(abi || '未知') + '</div>' +
        '<div class="apk-list">' + rows.map(function (a, i) {
          var fit = abiFit(a.name, abi);
          var tag = i === 0 ? '<span class="apk-rec">推荐</span>'
            : (fit ? '<span class="apk-rec">盒子适配</span>' : '<span class="apk-warn">架构可能不符</span>');
          return '<button class="apk-row' + (fit ? ' fit' : '') + '" data-f data-act="pickdl" data-idx="' + i + '" data-fkey="apk:' + esc(a.name) + '">' +
            '<span class="apk-name">' + esc(a.name) + '</span>' +
            '<span class="apk-size">' + esc(fmtSize(a.size) || '大小未知') + '</span>' +
            tag +
            '</button>';
        }).join('') + '</div>' +
        '<div class="owner">绿色 = 适配这台盒子；其他包也能选，只是可能装不上。</div>' +
        '<div class="actions"><button class="btn" data-f data-act="close" data-fkey="apk:cancel">取消</button></div>' +
      '</div>',
      '.apk-row'
    );
  }

  function startDownload(full, a) {
    if (!a || !a.url) { dlFail('这个安装包没有下载地址'); return; }
    state.job = { full: full, phase: 'download' };
    var item = state.byFull[full];
    if (!dl.on) dlShow((item && item.name) || full);
    dlStage('开始下载 ' + a.name + (a.size ? '（' + fmtSize(a.size) + '）' : '') + '…');
    var res = shell('download', { url: a.url, name: a.name, repo: full, size: a.size || 0 });
    if (!res || res.ok === false) {
      state.job = null;
      dlFail('下载没起来：' + ((res && res.error) || '未知原因'));
    }
  }

  function installItem(full) {
    if (state.job) { toast('已有下载在进行'); return; }
    state.job = { full: full, phase: 'resolve' };
    var item = state.byFull[full];
    dlShow((item && item.name) || full);
    dlStage('开始找安装包：先问 GitHub 接口，再试镜像…');
    status('');
    resolveAsset(full, { onStage: dlStage }).then(function (asset) {
      if (!asset || !asset.url) { state.job = null; dlFail('没找到可下载的 APK 地址'); return; }
      var list = (asset.assets && asset.assets.length) ? asset.assets : [{ name: asset.name, url: asset.url, size: asset.size }];
      if (list.length > 1) {
        state.job = null;
        dlHide();
        status('');
        openApkPicker(full, list);
        return;
      }
      startDownload(full, list[0]);
    }).catch(function (e) {
      state.job = null;
      console.warn('[starscout] 取包失败', e && e.message);
      dlFail('取安装包失败：' + shortReason(e), '去「设置 → 网络诊断」查看具体通路');
    });
  }

  // ── 自身版本更新 ────────────────────────────────────────────────────────
  function versionOf(text) {
    var m = String(text || '').match(/(\d+)\.(\d+)\.(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  function curVersion() {
    var d = shell('device');
    return (d && d.vn) || '1.0.9';
  }
  function cmpVer(a, b) {
    for (var i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
    return 0;
  }
  function updState() { return state.upd || { state: 'idle' }; }

  // ── 网络体检 ────────────────────────────────────────────────────────────
  function probeRowsHtml() {
    if (!state.probe || !state.probe.length) return '';
    return state.probe.map(function (r) {
      var ok = r && r.ok;
      var right = ok ? ('通 ' + r.code + ' · ' + Math.round((r.ms || 0) / 100) / 10 + 's')
        : (r && r.code ? ('失败 ' + r.code) : ('不通' + (r && r.note ? '：' + r.note : '')));
      return '<div class="probe-row' + (ok ? ' ok' : ' bad') + '"><span class="pn">' + esc(r.name) + '</span>' +
        '<span class="pv">' + esc(right) + '</span></div>';
    }).join('');
  }
  function probeHtml() {
    return '<div class="probe">' + probeRowsHtml() + '</div>';
  }
  // 体检结果单独开层看：通路多、行会长，塞回卡片里会把整页顶出屏幕
  function openProbeSheet() {
    if (!state.probe || !state.probe.length) return;
    var okN = state.probe.filter(function (r) { return r && r.ok; }).length;
    var badN = state.probe.length - okN;
    openOverlay('<div class="sheet crash-panel" data-domain="overlay">' +
      '<div class="probe-sum">' + okN + ' 通 · ' + badN + ' 不通</div>' +
      probeHtml() +
      '<div class="crash-foot"><button class="chip" data-f data-act="close" data-fkey="probe:close">关闭</button></div></div>',
      '#overlay .chip');
  }
  function runProbe() {
    state.probing = true;
    state.probe = null;
    render();
    var r = shell('probe');
    if (!r || r.ok === false) {
      state.probing = false;
      toast('原生桥不可用，没法测');
      render();
      return;
    }
    setTimeout(function () {
      if (!state.probing) return;
      state.probing = false;
      toast('体检超时，可能网络很慢');
      render();
    }, 45000);
  }

  function checkSelfUpdate() {
    state.upd = { state: 'checking', ver: '', url: '', name: '', msg: '' };
    status('正在检查新版本…');
    render();
    resolveAsset('sudq666/StarScout', {
      tagPrefix: 'tv-v',
      onStage: function (t) { status('<span>' + esc(t) + '</span>'); }
    }).then(function (a) {
      status('');
      var v = versionOf(a.tag) || versionOf(a.name);
      var cur = versionOf(curVersion()) || [0, 0, 0];
      if (v && cmpVer(v, cur) > 0) {
        state.upd = { state: 'new', ver: v.join('.'), url: a.url, name: a.name, msg: '' };
        toast('有新版本 ' + v.join('.') + '，可以覆盖安装');
      } else {
        state.upd = { state: 'latest', ver: (v ? v.join('.') : curVersion()), url: '', name: '', msg: '' };
        toast('已经是最新版 ' + curVersion());
      }
      render();
    }).catch(function (e) {
      status('');
      state.upd = { state: 'error', ver: '', url: '', name: '', msg: (e && e.message) || '检查失败' };
      render();
    });
  }

  function installSelfUpdate() {
    var u = updState();
    if (!u.url) { toast('没有可安装的新版本'); return; }
    if (state.job) { toast('已有下载在进行'); return; }
    state.job = { full: 'sudq666/StarScout' };
    dlShow('StarScout TV ' + (u.ver || ''));
    dlStage('开始下载 ' + (u.name || 'StarScout-TV.apk') + '…');
    status('');
    var res = shell('download', { url: u.url, name: u.name || 'StarScout-TV.apk', repo: 'sudq666/StarScout', size: 0 });
    if (!res || res.ok === false) {
      state.job = null;
      dlFail('下载没起来：' + ((res && res.error) || '未知原因'));
    }
  }

  // ── 焦点引擎（行链式） ───────────────────────────────────────────────────
  function isVisible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) return false;
    var st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.1;
  }
  function domainKey(el) {
    var d = el.closest('[data-domain]');
    return d ? d.dataset.domain : 'body';
  }
  function focusPool() {
    if (overlayOpen()) return $$('#overlay [data-f]').filter(isVisible);
    return $$('[data-f]').filter(isVisible);
  }
  function focusEl(el) {
    if (!el) return;
    $$('.focused').forEach(function (x) { if (x !== el) x.classList.remove('focused'); });
    el.classList.add('focused');
    // 已装列表是「整行 + 行内按钮」结构：焦点可能落在整行、也可能落在「打开/卸载」上，
    // 两种情况都要把整行点亮（否则电视上只有一枚小按钮亮，看着像没焦点）
    var row = el.closest ? el.closest('.row') : null;
    $$('.row.focused').forEach(function (r) { if (r !== row) r.classList.remove('focused'); });
    if (row) row.classList.add('focused');
    if (el.dataset.fkey) state.focusKey = el.dataset.fkey;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } catch (e) { }
  }
  function restoreFocus(force) {
    var key = state.focusKey;
    var target = key ? $('[data-fkey="' + key.replace(/"/g, '\\"') + '"]') : null;
    if (target && isVisible(target)) { focusEl(target); return; }
    if (force || !$('.focused')) {
      var pool = focusPool();
      var first = pool.filter(function (el) { return domainKey(el) === 'body'; })[0] || pool[0];
      if (first) focusEl(first);
    }
  }
  function rowsOf(list) {
    var rows = [];
    list.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var cy = r.top + r.height / 2;
      var tol = Math.max(16, Math.min(r.height, 90) * 0.45);
      var row = null;
      for (var i = 0; i < rows.length; i++) { if (Math.abs(rows[i].cy - cy) <= tol) { row = rows[i]; break; } }
      if (!row) { row = { cy: cy, items: [] }; rows.push(row); }
      row.items.push(el);
    });
    rows.sort(function (a, b) { return a.cy - b.cy; });
    rows.forEach(function (r) {
      r.items.sort(function (a, b) { return a.getBoundingClientRect().left - b.getBoundingClientRect().left; });
    });
    return rows;
  }
  function nearestByX(items, ref) {
    var rr = ref.getBoundingClientRect();
    var cx = rr.left + rr.width / 2;
    var best = null, bestD = Infinity;
    items.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var d = Math.abs(r.left + r.width / 2 - cx);
      if (d < bestD) { bestD = d; best = el; }
    });
    return best;
  }
  function nearestByY(items, ref) {
    var rr = ref.getBoundingClientRect();
    var cy = rr.top + rr.height / 2;
    var best = null, bestD = Infinity;
    items.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var d = Math.abs(r.top + r.height / 2 - cy);
      if (d < bestD) { bestD = d; best = el; }
    });
    return best;
  }
  function inDomain(pool, name) { return pool.filter(function (el) { return domainKey(el) === name; }); }

  // 按当前焦点的高度找目标区域内对应那一行，并取横向最近的一个
  function rowAtY(list, ref) {
    var rows = rowsOf(list);
    if (!rows.length) return null;
    var rr = ref.getBoundingClientRect();
    var cy = rr.top + rr.height / 2;
    var row = null;
    for (var i = 0; i < rows.length; i++) { if (rows[i].cy >= cy - 40) { row = rows[i]; break; } }
    if (!row) row = rows[rows.length - 1];
    return nearestByX(row.items, ref) || list[0];
  }

  // 键盘是严格网格：6 列，左右不出行、上下同一列，绝不按坐标乱跳
  var KB_COLS = 6;
  function keyboardMove(cur, dir) {
    var keys = $$('.keyboard .key').filter(isVisible);
    var i = keys.indexOf(cur);
    if (i < 0) return false;
    var col = i % KB_COLS, row = Math.floor(i / KB_COLS);
    var j = -1;
    if (dir === 'left' && col > 0) j = i - 1;
    else if (dir === 'right' && col < KB_COLS - 1 && i + 1 < keys.length) j = i + 1;
    else if (dir === 'up' && row > 0) j = i - KB_COLS;
    else if (dir === 'down' && i + KB_COLS < keys.length) j = i + KB_COLS;
    if (j >= 0 && keys[j]) { focusEl(keys[j]); return true; }
    // 最左列按左进「搜索历史」，最右列按右进「搜索结果/热门」；中间列左右只在键盘内走
    if (dir === 'left' && col === 0) {
      var histOut = inDomain(focusPool(), 'hist');
      if (histOut.length) { focusEl(nearestByY(histOut, cur)); return true; }
    }
    if (dir === 'right' && (col === KB_COLS - 1 || i === keys.length - 1)) {
      var listOut = inDomain(focusPool(), 'list');
      if (listOut.length) { focusEl(nearestByY(listOut, cur)); return true; }
    }
    // 上到第一行之外：先回功能键那行，再上去是输入框；其余到边就停住
    if (dir === 'up' && row === 0) {
      var acts = $$('.sl-actions .btn').filter(isVisible);
      if (acts.length) { focusEl(nearestByX(acts, cur)); return true; }
      var sb0 = $('[data-fkey="s:box"]');
      if (sb0 && isVisible(sb0)) { focusEl(sb0); return true; }
    }
    return true;
  }

  function move(dir) {
    state.moved = true;
    var pool = focusPool();
    if (!pool.length) return;
    var cur = $('.focused');
    if (!cur || pool.indexOf(cur) < 0) { focusEl(pool[0]); return; }
    if (cur.classList && cur.classList.contains('key')) { if (keyboardMove(cur, dir)) return; }
    // 输入框里：左右键移动文字光标，方便改中间的字（不是挪焦点）
    if (cur.dataset && cur.dataset.fkey === 's:box' && (dir === 'left' || dir === 'right')) {
      var q0 = state.query || '', c0 = caretAt();
      var c1 = Math.max(0, Math.min(q0.length, c0 + (dir === 'left' ? -1 : 1)));
      if (c1 !== c0) { state.caret = c1; render(); return; }
      // 光标已到最左：再按左就进最左侧的搜索历史栏（优先落历史条目，没有条目才落「清空」）
      if (dir === 'left') {
        var histGo = inDomain(pool, 'hist');
        var histItems = histGo.filter(function (h) { return /^h:\d/.test(h.dataset.fkey || ''); });
        if (histItems.length) { focusEl(nearestByY(histItems, cur)); return; }
        if (histGo.length) { focusEl(nearestByY(histGo, cur)); return; }
      }
      return;
    }
    // 输入框往下：直接到「搜索」，不按坐标乱挑
    if (cur.dataset && cur.dataset.fkey === 's:box' && dir === 'down') {
      var go = $('[data-fkey="s:go"]');
      if (go && isVisible(go)) { focusEl(go); return; }
    }
    // 功能键那行：上下都按固定对应走（上→输入框，下→键盘同一列）
    if (cur.closest && cur.closest('.sl-actions')) {
      var acts = $$('.sl-actions .btn').filter(isVisible);
      var ai = acts.indexOf(cur);
      if (dir === 'up') {
        var sbx = $('[data-fkey="s:box"]');
        if (sbx && isVisible(sbx)) { focusEl(sbx); return; }
      }
      if (dir === 'down' && ai >= 0) {
        var keysArr = $$('.keyboard .key').filter(isVisible);
        var t = keysArr[ai];
        if (t) { focusEl(t); return; }
      }
    }
    var dom = domainKey(cur);
    var rows = rowsOf(inDomain(pool, dom));
    var rowIdx = -1, colIdx = -1;
    rows.forEach(function (r, i) {
      var j = r.items.indexOf(cur);
      if (j >= 0) { rowIdx = i; colIdx = j; }
    });
    if (rowIdx < 0) { focusEl(pool[0]); return; }

    if (dir === 'left' || dir === 'right') {
      var ni = colIdx + (dir === 'left' ? -1 : 1);
      if (ni >= 0 && ni < rows[rowIdx].items.length) { focusEl(rows[rowIdx].items[ni]); return; }
      // 行内到边界：内容区向左直接回左栏当前那一项（推荐/影音/…），不经过顶栏
      if (dir === 'left' && dom === 'body') {
        var railCur = $('#nav .nav-item.active') || $('#nav .nav-item');
        if (railCur && isVisible(railCur)) { focusEl(railCur); return; }
        var rail0 = inDomain(pool, 'rail');
        if (rail0.length) { focusEl(nearestByY(rail0, cur)); return; }
      }
      // 顶栏向左到边才进左栏
      if (dir === 'left' && dom === 'top') {
        var rail = inDomain(pool, 'rail');
        if (rail.length) { focusEl(nearestByY(rail, cur)); return; }
      }
      if (dir === 'right' && dom === 'rail') {
        var bodyR = inDomain(pool, 'body');
        if (bodyR.length) { focusEl(rowAtY(bodyR, cur)); return; }
      }
      // 搜索页三栏各成一体：历史 ↔ 键盘区 ↔ 结果/热门，按列横着走
      if (dir === 'right' && dom === 'hist') {
        var padR1 = inDomain(pool, 'pad');
        if (padR1.length) { focusEl(rowAtY(padR1, cur)); return; }
      }
      if (dir === 'left' && dom === 'pad') {
        var histL = inDomain(pool, 'hist');
        if (histL.length) { focusEl(rowAtY(histL, cur)); return; }
      }
      if (dir === 'right' && dom === 'pad') {
        var listR = inDomain(pool, 'list');
        if (listR.length) { focusEl(rowAtY(listR, cur)); return; }
      }
      if (dir === 'left' && dom === 'list') {
        var padL = inDomain(pool, 'pad');
        if (padL.length) { focusEl(rowAtY(padL, cur)); return; }
      }
      return;
    }

    var targetRow = rows[rowIdx + (dir === 'up' ? -1 : 1)];
    if (targetRow) { focusEl(nearestByX(targetRow.items, cur)); return; }

    // 区域边界：只有上下越界时才跨区域，且只允许这几种
    if (dom === 'body' && dir === 'up') {
      var top = inDomain(pool, 'top');
      if (top.length) focusEl(nearestByX(top, cur));
      return;
    }
    if (dom === 'top' && dir === 'down') {
      var body = inDomain(pool, 'body');
      if (body.length) {
        var firstRow = rowsOf(body)[0];
        if (firstRow) focusEl(nearestByX(firstRow.items, cur));
      }
      return;
    }
    if (dom === 'rail' && dir === 'right') {
      var body2 = inDomain(pool, 'body');
      if (body2.length) focusEl(rowAtY(body2, cur));
      return;
    }
    // 其余方向到边界就停住
  }

  // ── 交互 ────────────────────────────────────────────────────────────────
  // 回到首页就回到最初的左上位置：菜单滚回顶部、内容滚回顶部
  function resetHome() {
    var nav = $('#nav');
    if (nav) nav.scrollTop = 0;
    var c = $('#content');
    if (c) c.scrollTop = 0;
  }

  function setView(view) {
    state.view = view;
    state.limit = PAGE;
    state.plat = 'all';   // 换页面就回到「不带平台筛选」，收藏只看当前这一屏的顶栏
    if (view !== 'search') { stopQrPoll(); if (overlayOpen() && state.qr) closeOverlay(); state.qr = null; state.qrUrl = ''; }
    if (view === 'installed') refreshInstalled();
    state.focusKey = '';
    if (view === HOME_VIEW) resetHome();
    hostState(false, view);
    render();
    // 搜索页：焦点直接落在输入框，方向键再往键盘/结果走
    if (view === 'search') {
      var sb = $('[data-fkey="s:box"]');
      if (sb) { focusEl(sb); return; }
    }
    // 设置页：焦点直接落在菜单第一行（单列菜单），方向键再一条一条走；
    // 这样进设置页不会出现「焦点停在顶栏、按左键不知道去哪」的情况
    if (view === 'settings') {
      var firstRow = $('#content .setrow') || $('#content .setcard [data-f]');
      if (firstRow && isVisible(firstRow)) { focusEl(firstRow); return; }
      var topFirst = inDomain(focusPool(), 'top')[0];
      if (topFirst) { focusEl(topFirst); return; }
    }
    focusEl($('#nav .nav-item.active') || $('#nav .nav-item'));
  }

  function onClick(e) {
    state.moved = true;
    var el = e.target.closest ? e.target.closest('[data-act],[data-view],[data-plat],[data-sort],[data-fkey]') : null;
    if (!el) return;
    // 点输入框：焦点回到框内，保留当前光标位置
    if (el.dataset.fkey === 's:box') {
      if (state.view === 'search') { state.focusKey = 's:box'; focusEl(el); }
      return;
    }
    if (el.dataset.view) { setView(el.dataset.view); return; }
    if (el.dataset.plat) { state.plat = el.dataset.plat; state.limit = PAGE; render(); restoreFocus(true); return; }
    if (el.dataset.sort) { state.sort = el.dataset.sort; state.limit = PAGE; render(); restoreFocus(true); return; }
    var act = el.dataset.act;
    if (act === 'search') { setView('search'); return; }
    if (act === 'open') {
      // 从热门榜点进去的，也算一条搜索记录，下次直接能点回来
      if (state.view === 'search' && !state.query) {
        var it = state.byFull[el.dataset.full];
        if (it) pushHist(it.name);
      }
      openDetail(el.dataset.full);
      return;
    }
    if (act === 'close') { closeOverlay(); return; }
    if (act === 'set-open') { openSetGroup(el.dataset.group || ''); return; }
    if (act === 'fav') {
      var favFull = el.dataset.full || state.detailFull;
      var on = toggleFav(favFull, state.byFull[favFull]);
      render();
      openDetail(favFull, true);
      focusEl($('[data-fkey="d:fav"]'));
      toast(on ? '已收藏，顶栏「收藏」里能找到' : '已取消收藏');
      return;
    }
    if (act === 'tr') {
      var trFull = el.dataset.full || state.detailFull;
      var tItem = state.byFull[trFull];
      var tRaw = (tItem && tItem.desc) || '';
      if (trGet(trFull, tRaw)) {
        // 已经有译文：在中文和原文之间来回切，不再请求接口
        state.trView = state.trView === 'raw' ? 'zh' : 'raw';
        openDetail(trFull, true);
        focusEl($('[data-fkey="d:tr"]'));
        return;
      }
      doTranslate(trFull);
      return;
    }
    if (act === 'more') { state.limit += PAGE; render(); return; }
    if (act === 'install') { installItem(el.dataset.full); return; }
    if (act === 'pickdl') {
      var i = Number(el.dataset.idx) || 0;
      var pick = state.pickList && state.pickList[i];
      var pickFull = state.pickFull;
      state.pickList = null;
      closeOverlay();
      if (pick) startDownload(pickFull, pick);
      return;
    }
    if (act === 'launch') {
      var r1 = shell('launch', { pkg: el.dataset.pkg || '' });
      if (!r1 || r1.ok === false) toast((r1 && r1.error) || '启动失败');
      return;
    }
    if (act === 'uninstall') {
      var upkg = el.dataset.pkg || '';
      var r2 = shell('uninstall', { pkg: upkg });
      if (!r2 || r2.ok === false) { toast((r2 && r2.error) || '卸载失败'); return; }
      toast('已请求卸载，系统弹窗里按「确定」');
      // 有的盒子不回 PackageInstaller 的结果，这里兜两次底：真卸掉了列表自己会少一行
      [2500, 7000].forEach(function (ms) {
        setTimeout(function () {
          var before = state.installed.length;
          refreshInstalled();
          if (state.installed.length !== before) {
            if (overlayOpen() && state.detailPkg === upkg) { state.detailPkg = ''; closeOverlay(); }
            render();
            toast('已卸载' + (upkg ? '：' + upkg : ''));
          }
        }, ms);
      });
      // 12 秒还没动静就明说到底卡在哪，别让人继续干等
      setTimeout(function () {
        refreshInstalled();
        var still = state.installed.some(function (a) { return a.pkg === upkg; });
        if (still) { render(); toast('系统没完成卸载，可到 系统设置 → 应用 里卸掉它'); }
      }, 12000);
      return;
    }
    if (act === 'gh') { shell('openurl', { url: 'https://github.com/' + el.dataset.full }); return; }
    if (act === 'theme') { settings.theme = el.dataset.value; saveSettings(); applyTheme(); render(); return; }
    if (act === 'accent') { settings.accent = el.dataset.value; saveSettings(); applyTheme(); render(); return; }
    if (act === 'bgop') { settings.bgOp = parseFloat(el.dataset.value) || 0; saveSettings(); applyBg(); render(); return; }
    if (act === 'bgpreset') {
      state.bgUrl = el.dataset.value || '';
      writeJson(BG_KEY, state.bgUrl);
      applyBg(); render(); return;
    }
    if (act === 'pickbg') { pickBg(); return; }
    if (act === 'clearbg') { state.bgUrl = ''; writeJson(BG_KEY, ''); applyBg(); render(); toast('已清除背景图'); return; }
    if (act === 'layout') { settings.list = el.dataset.value === 'list'; saveSettings(); render(); return; }
    if (act === 'reload') { state.ready = false; state.loading = true; state.error = ''; render(); loadIndex(); return; }
    if (act === 'cache-clean') {
      var rc = shell('cache_clean');
      if (rc && rc.ok !== false) {
        state.cache = rc;
        render();
        var _b1 = document.getElementById('content'); if (_b1) _b1.scrollTop = 0;
        toast('缓存已清理，释放 ' + (rc.freedText || '0 B'), 3200);
      } else {
        toast('清理失败：' + ((rc && rc.error) || '原生没响应'), 3400);
      }
      return;
    }
    if (act === 'apk-clean') {
      var ra = shell('apk_clean');
      if (ra && ra.ok !== false) {
        state.cache = ra;
        render();
        var _b2 = document.getElementById('content'); if (_b2) _b2.scrollTop = 0;
        toast('已删除 ' + (ra.removed || 0) + ' 个安装包，释放 ' + (ra.freedText || '0 B'), 3200);
      } else {
        toast('删除失败：' + ((ra && ra.error) || '原生没响应'), 3400);
      }
      return;
    }
    if (act === 'auto-days') {
      var d = Number(el.dataset.value) || 0;
      var rz = shell('clean_set', { days: d });
      if (rz && rz.ok !== false) state.cache = rz;
      render();
      toast(d === 0 ? '已关闭自动清理' : ('打开后每 ' + d + ' 天自动清一次缓存'), 2800);
      return;
    }
    if (act === 'apk-autodel') {
      var want = !(state.cache && state.cache.delApk);
      var rd = shell('apk_del_set', { on: want });
      if (rd && rd.ok !== false) { state.cache = rd; state.cacheAt = Date.now(); }
      render();
      toast(want ? '安装成功后会删掉安装包' : '安装包一律保留', 2600);
      return;
    }
    if (act === 'checkupd') { checkSelfUpdate(); return; }
    if (act === 'probe') { runProbe(); return; }
    if (act === 'probe-view') { openProbeSheet(); return; }
    // 代理：开关、改地址（手机扫码输入）、测一下（复用网络诊断）
    if (act === 'proxy-toggle') {
      var curNet = net();
      if (!curNet.url) { toast('先点「填地址」把代理地址输进来'); openProxyInput(); return; }
      var r0 = netSet(!curNet.on, curNet.url);
      if (!r0 || !r0.ok) { toast('代理没生效：' + ((r0 && r0.error) || '地址不合法'), 4200); return; }
      render();
      toast(net().on ? '代理已开，取包/索引/搜索都走它' : '代理已关，回到直连');
      return;
    }
    if (act === 'proxy-edit') { openProxyInput(); return; }
    if (act === 'proxy-test') {
      if (!proxyOn()) { toast('代理没开，测的是直连'); }
      runProbe();
      return;
    }
    if (act === 'crashlog') {
      var logText = shell('crash_tail', { max: 4000 });
      var body = (logText && logText.ok && logText.text)
        ? '<pre class="crashlog">' + esc(String(logText.text)) + '</pre>'
        : '<div class="qtx">还没有崩溃记录。真崩过的话这里会有现场（机型、内存、堆栈）。</div>';
      openOverlay('<div class="sheet crash-panel" data-domain="overlay">' + body +
        '<div class="crash-foot"><button class="chip" data-f data-act="close" data-fkey="crash:close">关闭</button></div></div>',
        '#overlay .chip');
      return;
    }
    if (act === 'mtprepare') { mtPrepare(); render(); return; }
    if (act === 'mtcancel') { mtCancel(); render(); return; }
    if (act === 'mtcheck') { mtRefresh(); render(); toast(mtText(), 4200); return; }
    if (act === 'selfupdate') { installSelfUpdate(); return; }
    // 按完字母焦点留在原键上，可以接着拼；拼完自己挪到「搜索」
    if (act === 'key') { insertText(el.dataset.k); state.focusKey = 'k:' + el.dataset.k; render(); return; }
    if (act === 'back') { delBack(); state.focusKey = 'k:back'; render(); return; }
    if (act === 'clear') { state.query = ''; state.caret = 0; state.oq = null; state.focusKey = 'k:clear'; render(); return; }
    if (act === 'dosearch') {
      var qq = (state.query || '').trim();
      if (!qq) { toast('先输入要搜的词'); return; }
      state.caret = caretAt();
      pushHist(qq);
      state.focusKey = 's:go';
      render();
      onlineSearch(qq);
      return;
    }
    if (act === 'hist') {
      var hq = el.dataset.k || '';
      state.query = hq; state.caret = hq.length; state.oq = null;
      state.focusKey = el.dataset.fkey || '';
      render();
      return;
    }
    if (act === 'histdel') {
      var hi = Number(el.dataset.idx) || 0;
      var hList = readHist();
      hList.splice(hi, 1);
      writeJson(HIST_KEY, hList);
      state.focusKey = '';
      render();
      var hNext = $$('.hist-chip')[Math.min(hi, $$('.hist-chip').length - 1)] || $('[data-fkey="h:clear"]') || $('[data-fkey="s:box"]');
      if (hNext && isVisible(hNext)) focusEl(hNext);
      return;
    }
    if (act === 'histclear') {
      writeJson(HIST_KEY, []);
      state.focusKey = '';
      render();
      focusEl($('[data-fkey="s:box"]'));
      return;
    }
    if (act === 'preset') { state.query = el.dataset.k; state.caret = (state.query || '').length; state.oq = null; state.focusKey = 's:box'; render(); return; }
    if (act === 'qr') { openQrPanel(); return; }
    if (act === 'gh-login') { openGhLogin(); return; }
    if (act === 'gh-stop') { stopGh(); return; }
    if (act === 'gh-token-page') { openGhTokenPanel(); return; }
    if (act === 'ghtoken-open') {
      shell('openurl', { url: GH_TOKEN_URL });
      toast('已在电视浏览器打开，打不开就回上一层用手机扫码', 3000);
      return;
    }
    if (act === 'gh-logout') { ghWrite(null); toast('已退出 GitHub，搜索回到匿名额度'); render(); return; }
    if (act === 'qrstop') { stopQr(); return; }
  }

  function onKey(e) {
    var k = e.key, code = e.keyCode;
    if (k === 'ArrowLeft' || code === 37) { e.preventDefault(); move('left'); return; }
    if (k === 'ArrowRight' || code === 39) { e.preventDefault(); move('right'); return; }
    if (k === 'ArrowUp' || code === 38) { e.preventDefault(); move('up'); return; }
    if (k === 'ArrowDown' || code === 40) { e.preventDefault(); move('down'); return; }
    if (k === 'Enter' || k === ' ' || code === 13 || code === 23 || code === 66) {
      var cur = $('.focused');
      if (cur) { e.preventDefault(); cur.click(); }
      return;
    }
    if (k === 'Escape') { if (goBack()) e.preventDefault(); return; }
    // 外接键盘退格：删光标前一个字，焦点留在原处
    if ((k === 'Backspace' || code === 8) && state.view === 'search') { e.preventDefault(); delBack(); render(); return; }
  }

  // 回首页左上角：内容滚回顶部，焦点落到左栏当前这一项
  function toHomeCorner() {
    var c = $('#content');
    if (c) c.scrollTop = 0;
    state.focusKey = '';
    var navA = $('#nav .nav-item.active') || $('#nav .nav-item');
    if (navA && isVisible(navA)) { focusEl(navA); return; }
    var rail0 = $('#nav .nav-item');
    if (rail0) focusEl(rail0);
  }

  // 返回键：弹层 → 列表原位 → 首页左上角 → 再按一次才退
  function goBack() {
    if (overlayOpen()) {
      // 扫码面板自己收尾（停轮询 + 停服务 + 关层），其余弹层直接关
      if (state.qr || state.qrError || state.qrTimer) stopQr();
      else closeOverlay();
      return true;
    }    // 下载面板开着：返回键先取消下载，不要悄悄带着下载退到首页
    if (dl.on) { cancelDl(); return true; }
    if (state.view !== HOME_VIEW) { setView(HOME_VIEW); return true; }
    // 已经在首页：先归位到左上角，再按才提示退出
    var cont = $('#content');
    var cur = $('.focused');
    var onRail = !!(cur && cur.closest && cur.closest('#rail'));
    if ((!cont || cont.scrollTop <= 2) && onRail) {
      var now = Date.now();
      if (now - (goBack._t || 0) < 2000) return false;   // 2 秒内第二次：真退出，交给原生
      goBack._t = now;
      toast('再按一次返回键退出应用', 2000);
      return true;
    }
    toHomeCorner();
    return true;
  }

  function boot() {
    loadSettings();
    window.__ss = { state: state, settings: settings, CATS: CATS };   // 排查用：控制台里能直接看状态
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('ss-back', function (e) {
      // 只有真的处理了才阻止默认，否则交给原生兜底（退到桌面）
      if (goBack() && e && e.preventDefault) e.preventDefault();
    });
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: light)');
      if (mq.addEventListener) mq.addEventListener('change', function () { if (settings.theme === 'system') applyTheme(); });
    }
    refreshInstalled();
    mtRefresh();
    render();
    loadIndex();
    setTimeout(function () {
      resetHome();
      var first = $('#nav .nav-item.active') || $('#nav .nav-item');
      if (first) focusEl(first);
    }, 400);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

