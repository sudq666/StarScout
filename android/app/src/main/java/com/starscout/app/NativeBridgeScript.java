package com.starscout.app;

/**
 * 注入到 Web 页面的原生桥脚本。
 * 必须在 app.js 之前执行：由 MainActivity 读取 index.html 后插入到 &lt;/head&gt; 之前。
 * 目的：用同一套消息协议替换 iOS 的 WKScriptMessageHandler，使 Web 层零改动。
 */
final class NativeBridgeScript {

    private NativeBridgeScript() {
    }

    static final String SCRIPT = """
(function(){
  // 平板竖屏（768–1023px）原设计把正文压在 560px 窄条里居中，安卓平板上两侧留白过大。
  // 这里只在安卓侧注入一条更宽的容器规则，不改动共用 Web 资产，iOS 观感不受影响。
  try {
    var st = document.createElement('style');
    st.id = 'star-android-layout';
    st.textContent = '@media (min-width:700px) and (max-width:1023.98px) and (orientation:portrait){.st-frame{max-width:680px}}'
      // 安卓中文字体（鸿蒙/思源）比 iOS 苹方宽：原设计只在 ≤360pt 做的「小屏降级」，
      // 在 361–419pt 区间会溢出（标题被裁、顶栏搜索按钮出界、Markdown 折行）。
      // 这里把同一套降级规则在安卓侧延伸到 420pt。
      + '@media (max-width:419.98px){'
      + '.st-hero-title{font-size:2.25rem}'
      + '.st-brand-name{font-size:1.12rem}'
      + '.st-source{font-size:.66rem;padding:4px 7px}'
      + '.st-topbar{gap:6px;padding-left:12px;padding-right:10px}'
      + '.st-view{padding-left:14px;padding-right:14px}'
      + '.st-orb-btn{width:30px;height:30px}'
      + '.st-detail-stats{gap:6px}'
      + '.st-metric{padding-left:2px;padding-right:2px}'
      + '.st-metric strong{font-size:1.05rem;word-break:keep-all}'
      + '}';
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}

  if (window.__STAR_BRIDGE__) { return; }
  window.__STAR_NATIVE__ = true;
  window.__STAR_SHELL_PLATFORM__ = 'android';
  var host = window.StarScoutHost;
  if (!host) { return; }

  var handler = {
    postMessage: function(payload){
      var msg;
      try { msg = JSON.stringify(payload); } catch (e) { msg = String(payload); }
      try { host.postMessage(msg); } catch (e) {}
    }
  };

  window.__STAR_BRIDGE__ = { messageHandlers: { starTranslate: handler } };
  window.webkit = window.webkit || {};
  window.webkit.messageHandlers = window.webkit.messageHandlers || {};
  window.webkit.messageHandlers.starTranslate = handler;

  // 安卓 WebView 关闭了多窗口（setSupportMultipleWindows(false)），target=_blank 的
  // 程序化点击会被直接丢弃，导致外链/豆包按钮点了没反应。这里把 _blank 改写成 _self，
  // 让跳转落到 shouldOverrideUrlLoading 里交给系统浏览器。
  try {
    var targetDesc = Object.getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'target');
    if (targetDesc && targetDesc.set) {
      Object.defineProperty(HTMLAnchorElement.prototype, 'target', {
        configurable: true,
        enumerable: targetDesc.enumerable,
        get: targetDesc.get,
        set: function (v) {
          targetDesc.set.call(this, (v === '_blank' || v === '_new') ? '_self' : v);
        }
      });
    }
  } catch (e) {}

  // WebView 不实现 Web Share API，页面会退化成「复制链接」。补一个走原生的实现。
  try {
    if (!navigator.share && host.share) {
      navigator.share = function (data) {
        var d = data || {};
        try { host.share(String(d.title || ''), String(d.text || ''), String(d.url || '')); } catch (e) {}
        return Promise.resolve();
      };
    }
  } catch (e) {}

  // 下载弹层的提示文案写死为 iOS 的「Safari 中打开」，安卓上应说「系统浏览器」。
  // 共用 Web 资产不动，这里只做一次文本替换。
  function patchText(){
    try {
      var note = document.querySelector('.st-download-note');
      if (note && note.textContent.indexOf('Safari') >= 0) {
        note.textContent = '\u26A0\uFE0F 点击下载将在系统浏览器中打开；IPA / APK / PC 安装包需在对应系统上安装。';
      }
    } catch (e) {}
    // 版本标识同样来自共用资产（RELEASE.label 写的是「iOS 浏览版」），安卓上就地改写。
    try {
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
      var hits = [], n;
      while ((n = walker.nextNode())) {
        var v = n.nodeValue;
        if (v && v.indexOf('iOS ') >= 0) hits.push(n);
      }
      for (var i = 0; i < hits.length; i++) {
        hits[i].nodeValue = hits[i].nodeValue
          .replace(/iOS 浏览版/g, '安卓浏览版')
          .replace(/iOS 版/g, '安卓版');
      }
    } catch (e) {}
  }

  // 更新检测：共用资产以 __STAR_NATIVE__ 判定平台为 ios，安卓上应匹配 .apk 资产。
  // Core 是页面全局对象，这里包一层把 platform 固定成 android，不改动共用资产。
  function patchCore(){
    try {
      var c = window.StarScoutCore;
      if (!c || c.__starAndroid) return;
      c.__starAndroid = true;
      var orig = c.checkForUpdate;
      if (typeof orig === 'function') {
        c.checkForUpdate = function (opt) {
          var o = {}, k;
          for (k in (opt || {})) {
            if (Object.prototype.hasOwnProperty.call(opt, k)) o[k] = opt[k];
          }
          o.platform = 'android';
          var p = orig.call(c, o);
          if (!p || typeof p.then !== 'function') return p;
          // 最新 Release 里没有安卓安装包时不要提示更新，否则会把 .ipa 推给安卓用户
          return p.then(function (r) {
            if (r && r.hasUpdate && !r.asset) {
              return { hasUpdate: false, reason: 'no-asset', platform: 'android', latestVersion: r.latestVersion };
            }
            return r;
          });
        };
      }
    } catch (e) {}
  }

  function report(){
    patchText();
    patchCore();
    try {
      var open = document.querySelectorAll('.st-layer.is-open').length > 0;
      var on = document.querySelector('.st-view.is-on');
      var view = on ? (on.getAttribute('data-view') || '') : '';
      host.onState(open ? 1 : 0, view);
    } catch (e) {}
  }

  try {
    var mo = new MutationObserver(report);
    mo.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('DOMContentLoaded', report);
    window.addEventListener('load', report);
    report();
  } catch (e) {}
})();
""";
}
