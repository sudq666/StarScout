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
    st.textContent = '@media (min-width:768px) and (max-width:1023.98px) and (orientation:portrait){.st-frame{max-width:680px}}';
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}

  if (window.__STAR_BRIDGE__) { return; }
  window.__STAR_NATIVE__ = true;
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

  function report(){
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
