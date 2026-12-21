# StarScout 版本历史

> 更新时间：2026-12-21（Asia/Shanghai）

## 1.0.1（build 1）· 首发正式版

- **禁用页面缩放**：内嵌壳页面不再响应双击放大与双指捏合，viewport 锁定 1:1，原生 WebView 缩放比例锁为 1、禁用捏合手势，避免浏览中误触把排版撑开。
- **新增「清理浏览缓存」**：设置 → 数据里一键清除可重新加载的 README、版本信息、标签与资产识别缓存；不影响收藏、偏好、最近查看、搜索记录与已存译文。
- **收敛下载入口**：详情页安装包条目上不再重复放直链「下载 ↗」，下载统一走「版本与下载」底弹里的原链接 / 镜像，页面更清爽。
- 回归：`node tests/run-tests.mjs` 62/62、`node tests/static-checks.mjs` 19/19；静态钩子清单含 `clear-browse-cache / clear-recent / clear-search-history`。
