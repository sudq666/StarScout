// TV 搜索并入发现页 —— jsdom 冒烟测试（遥控器焦点 / 返回键）
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../StarScout/Web/', import.meta.url);
const html = readFileSync(new URL('tv.html', root), 'utf8');

const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://local.test/tv.html', pretendToBeVisual: true });
const { window } = dom;
window.fetch = () => Promise.reject(new Error('offline'));
window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
window.Element.prototype.scrollIntoView = window.Element.prototype.scrollIntoView || function () {};
window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const load = (f) => window.eval(readFileSync(new URL(f, root), 'utf8'));
load('data.js');
load('tv-app.js');

const $ = (s) => window.document.querySelector(s);
const $$ = (s) => [...window.document.querySelectorAll(s)];
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1. 侧栏只剩 4 项，且没有独立「搜索」页
const navs = $$('.st-side-nav-btn[data-nav]');
ok(navs.length === 4, '侧栏导航 4 项（发现/收藏/最近/设置）');
ok(navs.map((b) => b.dataset.nav).join(',') === 'discover,favorites,recent,settings', '侧栏顺序正确、无 search');
ok($$('.st-stage > .st-view').length === 4, '主舞台只剩 4 个视图（搜索已移出）');

// 2. 发现页有搜索入口，浮层初始隐藏
ok(!!$('#searchOpen'), '发现页工具栏存在搜索入口');
ok($('#searchLayer').classList.contains('hidden'), '搜索浮层初始隐藏');
ok($('#searchOpen').closest('.st-discover-bar') !== null, '搜索入口与榜单/布局切换同排');

// 3. 打开：浮层出现、仍在发现页、焦点落在搜索框
$('#searchOpen').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok(!$('#searchLayer').classList.contains('hidden'), '点击入口打开浮层');
ok(window.StarScoutTV.currentView === 'discover', '打开搜索时视图仍是发现页');
ok(window.StarScoutTV.hasLayer() === true, '原生壳感知到浮层已打开');
ok($('#searchLayer').getAttribute('aria-hidden') === 'false', '浮层 aria-hidden=false');
const fx = $('.tv-focus');
ok(!!fx && fx.id === 'qInput', '焦点初始落在搜索输入框');

// 4. 输入框内返回键不误关浮层，方向键可跳出输入框
$('#qInput').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
ok(!$('#searchLayer').classList.contains('hidden'), '输入框内 Escape 不关闭浮层');
$('#qInput').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
const after = $('.tv-focus');
ok(!!after && after.id !== 'qInput', '输入框按「下」焦点离开输入框');

// 5. 返回键（非输入态）关闭浮层，焦点回到发现页搜索入口
window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
ok($('#searchLayer').classList.contains('hidden'), '返回键关闭搜索浮层');
ok(($('.tv-focus') || {}).id === 'searchOpen', '关闭后焦点回到发现页搜索入口');
ok(window.StarScoutTV.hasLayer() === false, '关闭后原生壳层状态归零');
// 焦点落在发现页工具栏（content 层）：返回一次归顶并回侧栏，再返回才退 App
ok(window.StarScoutTV.back() === true, '关闭后再返回一次：归顶并回侧栏');
ok(($('.tv-focus') || {}).dataset.nav === 'discover', '焦点回到侧栏「发现」');
ok(window.StarScoutTV.isTopLevel() === true, '此时到达顶层（可退出 App）');

// 6. StarScoutTV.back() 同一条路径
$('#searchOpen').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok(!$('#searchLayer').classList.contains('hidden'), '再次打开浮层');
ok(window.StarScoutTV.back() === true, 'back() 消费一次返回');
ok($('#searchLayer').classList.contains('hidden'), 'back() 关闭搜索浮层');

// 7. 浮层关闭按钮
$('#searchOpen').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
$('#searchClose').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
ok($('#searchLayer').classList.contains('hidden'), '浮层内「关闭」按钮收起浮层');

console.log(`\n${pass} passed, ${fail} failed, ${pass + fail} total`);
process.exit(fail ? 1 : 0);
