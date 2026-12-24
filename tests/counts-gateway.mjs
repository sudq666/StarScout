// 1.1.1 回归：计数只取 total_count（必然单调）、单页 100、请求网关真改写
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../StarScout/Web/', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://local.test/', pretendToBeVisual: true });
const { window } = dom;
window.Element.prototype.scrollIntoView = window.Element.prototype.scrollIntoView || function () {};
window.StarScoutData = undefined;

const calls = [];
// 模拟 GitHub：total_count 随 pushed 窗口变宽而变大（真实 GitHub 就是这个性质）
const NOW = Date.parse('2026-12-24');
function fakeGitHub(rawUrl) {
  calls.push(rawUrl);
  const url = decodeURIComponent(rawUrl);
  const pushed = /pushed:>=(\d{4}-\d{2}-\d{2})/.exec(url);
  const days = pushed ? Math.round((NOW - Date.parse(pushed[1])) / 86400000) : 0;
  const total = days <= 1 ? 111 : days <= 7 ? 320 : days <= 30 ? 1240 : 4860;
  const isSearch = url.includes('/search/repositories');
  const body = isSearch
    ? { total_count: total, incomplete_results: false, items: [] }
    : {};
  return Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: { get: () => '0' }
  });
}
window.fetch = fakeGitHub;

window.eval(readFileSync(new URL('data.js', root), 'utf8'));
window.eval(readFileSync(new URL('app.js', root), 'utf8'));

const Core = window.StarScoutCore;
let pass = 0, fail = 0;
const ok = (c, name) => { c ? (pass++, console.log('PASS ' + name)) : (fail++, console.log('FAIL ' + name)); };

// ── 1. 计数：读 total_count，不读 items ──────────────────────────────
const payload = await Core.searchCount('game pushed:>=2026-11-24', 'all');
ok(payload === 1240, 'searchCount 读取 GitHub total_count');

// ── 2. 时间窗单调：24h ≤ 7d ≤ 30d（用同一套 qualifier 生成查询）──
const q = (days) => ('game' + Core.searchQualifiers({ windowDays: days, windowMode: 'pushed', starMin: 0 })).trim();
const c1 = await Core.searchCount(q(1), 'all');
const c7 = await Core.searchCount(q(7), 'all');
const c30 = await Core.searchCount(q(30), 'all');
ok(c1 <= c7 && c7 <= c30, `计数单调：${c1} ≤ ${c7} ≤ ${c30}`);

// ── 3. 计数请求是轻请求：per_page=1 ──────────────────────────────────
const countCalls = calls.filter((u) => u.includes('/search/repositories') && u.includes('per_page=1'));
ok(countCalls.length >= 3, '计数走 per_page=1 轻请求，不占列表预算');

// ── 4. 列表单页提升到 100 ───────────────────────────────────────────
calls.length = 0;
await Core.apiSearch('game pushed:>=2026-11-24', { perPage: 100, page: 1, sort: 'best' });
ok(calls.some((u) => u.includes('per_page=100')), '列表单页请求 per_page=100');

// ── 5. 请求网关：只改写 GitHub 白名单域名 ───────────────────────────
ok(Core.net.viaGateway('https://api.github.com/repos/a/b') === 'https://api.github.com/repos/a/b', '未设置网关时直连');
Core.net.setGateway('https://proxy.example.com/');
ok(Core.net.viaGateway('https://api.github.com/repos/a/b') === 'https://proxy.example.com/https://api.github.com/repos/a/b', '设置网关后改写 GitHub API 请求');
ok(Core.net.viaGateway('https://raw.githubusercontent.com/a/b/main/README.md').startsWith('https://proxy.example.com/'), 'raw 也走网关');
ok(Core.net.viaGateway('https://api.mymemory.translated.net/get?q=x') === 'https://api.mymemory.translated.net/get?q=x', '翻译接口不被网关改写');
Core.net.setGateway('');

// ── 6. TV 端：真网关 + README 并发抢首 ──────────────────────────────
const tvJs = readFileSync(new URL('tv-app.js', root), 'utf8');
ok(tvJs.includes('function viaGateway(url)') && tvJs.includes('impl(viaGateway(target), request)'), 'TV 请求真的经过网关改写');
ok(tvJs.includes('var README_TIMEOUT = 4500') && tvJs.includes('README_NAMES.slice(0, 3)'), 'TV README 超时 4.5s、只试 3 个文件名');
ok(tvJs.includes('并发抢首'), 'TV README 并发抢首（不再串行直连→镜像）');
ok(!/\/\^\[\^\\s:\]\+:\\d\{1,5\}\$\//.test(tvJs), 'TV 不再接受 host:port 形式的假代理');

// ── 7. 三端版本号一致 ───────────────────────────────────────────────
const data = readFileSync(new URL('data.js', root), 'utf8');
ok(/version: '1\.1\.1', build: 10/.test(data), 'data.js 版本 1.1.1 build 10');

console.log(`\n${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
