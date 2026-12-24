#!/usr/bin/env python3
"""把 TV 版前端口径对齐 1.0.8（不改动任何界面布局/交互）。
1) 恢复被误覆盖的 tv.html（取 aa18c15 的完好版本），并把两处写死的 v1.0.1 换成读取 RELEASE；
2) tv-app.js 的「最近更新」排序改成 updatedHours 升序（越小越新），榜单与搜索同口径；
3) 插入 fillVersion()，版本号由 data.js 的 RELEASE 统一驱动。
"""
import pathlib
import subprocess

CLEAN_HTML_SHA = "aa18c15ef27d2bee4665a5974cc9a08a8c0d9a99"

html = subprocess.run(
    ["git", "show", CLEAN_HTML_SHA + ":StarScout/Web/tv.html"],
    check=True, capture_output=True, text=True,
).stdout

old_ver = '<div class="st-setting-info"><strong>当前版本</strong><span>v1.0.1</span></div>'
new_ver = '<div class="st-setting-info"><strong>当前版本</strong><span id="appVersion">v1.0.8</span></div>'
assert html.count(old_ver) == 1, "settings version row not found"
html = html.replace(old_ver, new_ver)

old_foot = '<strong>StarScout · TV 版</strong><em>v1.0.1</em>'
new_foot = '<strong>StarScout · TV 版</strong><em id="appVersionFooter">v1.0.8</em>'
assert html.count(old_foot) == 1, "about footer version not found"
html = html.replace(old_foot, new_foot)

pathlib.Path("StarScout/Web/tv.html").write_text(html, encoding="utf-8")

js_path = pathlib.Path("StarScout/Web/tv-app.js")
js = js_path.read_text(encoding="utf-8")

old_feed = ("    else if (state.feedKind === 'updated') list.sort(function (x, y) "
            "{ return y.updatedHours - x.updatedHours; });")
new_feed = ("    // updatedHours 是「多少小时前更新」，越小越新：最近更新榜单按升序，刚刚发版的排最前\n"
            "    else if (state.feedKind === 'updated') list.sort(function (x, y) "
            "{ return x.updatedHours - y.updatedHours; });")
assert js.count(old_feed) == 1, "feed updated sort not found"
js = js.replace(old_feed, new_feed)

old_search = ("    if (state.sort === 'updated') out.sort(function (x, y) "
              "{ return y.updatedHours - x.updatedHours; });")
new_search = ("    if (state.sort === 'updated') out.sort(function (x, y) "
              "{ return x.updatedHours - y.updatedHours; });")
assert js.count(old_search) == 1, "search updated sort not found"
js = js.replace(old_search, new_search)

anchor = "  /* ── 启动 ─────────────────────────────────────────────────────────────── */\n  function init() {"
inject = (
    "  /* ── 版本显示：与 data.js 的 RELEASE 同源，三端版本号统一 ───────────────── */\n"
    "  function fillVersion() {\n"
    "    var rel = D.RELEASE || {};\n"
    "    var label = rel.version ? ('v' + rel.version) : 'v1.0.8';\n"
    "    var a = byId('appVersion'); if (a) a.textContent = label;\n"
    "    var b = byId('appVersionFooter'); if (b) b.textContent = label;\n"
    "  }\n"
    "\n"
    "  /* ── 启动 ─────────────────────────────────────────────────────────────── */\n"
    "  function init() {\n"
    "    fillVersion();"
)
assert js.count(anchor) == 1, "init anchor not found"
js = js.replace(anchor, inject)

js_path.write_text(js, encoding="utf-8")

print("tv.html chars:", len(html))
print("tv-app.js chars:", len(js))
print("fillVersion present:", "function fillVersion" in js)
