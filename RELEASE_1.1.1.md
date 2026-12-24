## 1.1.1 —— 计数变真值、筛选不再倒挂；两端都有能用的请求网关

### 搜索与筛选
- **计数改成 GitHub 真值**：每档时间各发一次 `per_page=1` 的轻请求，只读 `total_count`。`pushed:>=` 三档本身嵌套，所以 24h ≤ 7d ≤ 30d 必然单调，之前「24 小时 111 / 7 天 109 / 30 天 108」的倒挂从结构上消失。
- **数字分两栏**：卡片上方写「GitHub 命中 N 个 · 已加载 M 个」，前者是总量、后者是本次拿到的，不再拿采样冒充总量。
- **时间档直接显示命中数**，切档即可看出差异，不用再数卡片。
- **单页 30 → 100**（GitHub 上限），单次搜索上限 150 → 500，同一批请求能装下更多真实结果。

### 网络
- **请求网关（真实现）**：手机端新增「设置 → 网络 → 请求网关」，把 `https://` 反代前缀真正接进 GitHub 请求。
- 只改写 `api.github.com` / `github.com` / `raw.githubusercontent.com` / `codeload.github.com` / `objects.githubusercontent.com`，翻译接口与镜像不受影响。

### 版本
- 双端统一 **1.1.1 / build 10**（手机 APK、iOS IPA）。

### 回归
- `run-tests` 114 项、`static-checks` 32 项、`translate-speed` 9 项、`translate-ios` 4 项、`counts-gateway` 13 项，全绿。
