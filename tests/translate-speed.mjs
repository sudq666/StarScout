#!/usr/bin/env node
/*
 * StarScout 1.0.11 翻译提速回归（MyMemory 通道 + 有界并发）。
 * 自带零依赖：node:vm 里加载真实 data.js / app.js，fetch 全量替身。
 * 用法：node tests/translate-speed.mjs
 */
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import nodeAssert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, '..', 'StarScout', 'Web');

const store = () => {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
    get length() { return map.size; },
    key: index => Array.from(map.keys())[index] ?? null,
    dump: () => Object.fromEntries(map)
  };
};

const sandbox = { console, setTimeout, clearTimeout, AbortController, Date, Math, JSON, Map, Set, RegExp, Object, Array, Number, String, Promise };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.localStorage = store();
sandbox.sessionStorage = store();
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(web, 'data.js'), 'utf8'), sandbox, { filename: 'data.js' });
vm.runInContext(fs.readFileSync(path.join(web, 'app.js'), 'utf8'), sandbox, { filename: 'app.js' });
const Core = sandbox.StarScoutCore;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('  PASS', name); }
  catch (err) { results.push({ name, ok: false, error: err && err.message || String(err) }); console.log('  FAIL', name, '-', err && err.message || err); }
}
function resetNetwork() {
  Core.net.fetchImpl = null;
  Core.net.now = () => Date.now();
  Core.resetTranslation();
}
const jsonResponse = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });

console.log('translate speed (1.0.11)');
console.log('  ' + JSON.stringify({ concurrency: Core.TRANSLATE_CONCURRENCY, chunk: Core.TRANSLATE_CHUNK }));

await test('MyMemory 是首选通道，URL 带 en|zh-CN', async () => {
  resetNetwork();
  const urls = [];
  Core.net.fetchImpl = async url => {
    urls.push(String(url));
    if (String(url).includes('mymemory')) return jsonResponse({ responseData: { translatedText: '你好' } });
    throw new Error('不该走到这里');
  };
  assertEqual(await Core.translatePlain('Hello'), '你好');
  nodeAssert.ok(urls[0].includes('api.mymemory.translated.net'), '首个请求必须打 MyMemory: ' + urls[0]);
  nodeAssert.ok(urls[0].includes('langpair=en%7Czh-CN'), '语言对写死 en|zh-CN');
});

await test('429 后 MyMemory 整段冷却，不再逐片白撞', async () => {
  resetNetwork();
  let mm = 0;
  Core.net.fetchImpl = async url => {
    if (String(url).includes('mymemory')) { mm += 1; return jsonResponse({}, 429); }
    return jsonResponse([[['fallback']]]);
  };
  await Core.translatePlain('First sentence');
  nodeAssert.equal(Core.mmLiving(), false, '碰到 429 后 MyMemory 应处于冷却');
  nodeAssert.ok(Core.translation.mmDownUntil > Date.now(), '冷却截止时间应该在未来');
  const afterFirst = mm;
  await Core.translatePlain('Second sentence');
  await Core.translatePlain('Third sentence');
  nodeAssert.equal(mm, afterFirst, '冷却期内不应再请求 MyMemory');
});

await test('额度告警文案也触发冷却', async () => {
  resetNetwork();
  Core.net.fetchImpl = async url => {
    if (String(url).includes('mymemory')) return jsonResponse({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' } });
    return jsonResponse([[['fallback']]]);
  };
  await Core.translatePlain('Quota probe');
  nodeAssert.ok(Core.translation.mmDownUntil > 0, '告警文案应把通道标记为冷却');
});

await test('runPool 保序且并发不超过上限', async () => {
  resetNetwork();
  let live = 0;
  let peak = 0;
  const items = Array.from({ length: 12 }, (_, i) => i);
  const out = await Core.runPool(items, 4, async item => {
    live += 1; peak = Math.max(peak, live);
    await sleep(5 + (item % 3) * 7);
    live -= 1;
    return 'v' + item;
  });
  nodeAssert.deepEqual(out, items.map(i => 'v' + i), '结果必须按输入顺序回填');
  nodeAssert.ok(peak <= 4, '并发峰值不得超过上限，实得 ' + peak);
  nodeAssert.ok(peak >= 2, '必须真的并发，实得 ' + peak);
});

await test('切块上限换成 480（贴近 MyMemory 500 字硬上限）', async () => {
  nodeAssert.equal(Core.TRANSLATE_CHUNK, 480);
  const text = 'a'.repeat(1550);
  const chunks = Core.sliceIntoChunks(text, Core.TRANSLATE_CHUNK);
  nodeAssert.equal(chunks.length, 4, '1550 字应切成 4 块，实得 ' + chunks.length);
  nodeAssert.equal(chunks.join(''), text, '切块不得丢字');
  nodeAssert.ok(chunks.every(c => c.length <= 480), '单块不得超过 480 字');
});

await test('片缓存走内容哈希，同句跨仓库复用', async () => {
  resetNetwork();
  let calls = 0;
  Core.net.fetchImpl = async url => {
    if (String(url).includes('mymemory')) { calls += 1; return jsonResponse({ responseData: { translatedText: '缓存译' } }); }
    return jsonResponse([[['x']]]);
  };
  const first = await Core.translateChunk('Shared sentence');
  const second = await Core.translateChunk('Shared sentence');
  nodeAssert.equal(first, '缓存译');
  nodeAssert.equal(second, '缓存译');
  nodeAssert.equal(calls, 1, '第二次应命中缓存，实得请求数 ' + calls);
  const keys = Object.keys(Core.translation.cache).filter(k => k.indexOf('chunk:') === 0);
  nodeAssert.ok(keys.length === 1, '应只有一条片缓存，实得 ' + keys.length);
  nodeAssert.ok(keys[0] !== 'chunk:Shared sentence', '缓存 key 不应是原文：' + keys[0]);
  nodeAssert.ok(/^chunk:[0-9a-z]{6,}$/.test(keys[0]), '缓存 key 应是内容哈希：' + keys[0]);
});

await test('通道探测结果写进 sessionStorage，30 分钟内复用', async () => {
  resetNetwork();
  sandbox.sessionStorage.clear();
  Core.translation.mmDownUntil = 0;
  let probes = 0;
  Core.net.fetchImpl = async url => {
    if (String(url).includes('mymemory')) { probes += 1; return jsonResponse({ responseData: { translatedText: 'ok' } }); }
    return jsonResponse([[['x']]]);
  };
  const ok = await Core.probeTranslationChannel({ force: true });
  nodeAssert.equal(ok, true);
  nodeAssert.equal(probes, 1);
  const cached = JSON.parse(sandbox.sessionStorage.getItem('ss_tr_probe'));
  nodeAssert.equal(cached.ok, true, '探测结论要落 sessionStorage');
  const again = await Core.probeTranslationChannel();
  nodeAssert.equal(again, true);
  nodeAssert.equal(probes, 1, '30 分钟内不应重复探测');
});

await test('探测到 429 会把 MyMemory 直接标成冷却', async () => {
  resetNetwork();
  sandbox.sessionStorage.clear();
  Core.translation.mmDownUntil = 0;
  Core.net.fetchImpl = async url => {
    if (String(url).includes('mymemory')) return jsonResponse({}, 429);
    return jsonResponse([[['x']]]);
  };
  const ok = await Core.probeTranslationChannel({ force: true });
  nodeAssert.equal(ok, false);
  nodeAssert.equal(Core.mmLiving(), false, '探测到 429 应立刻冷却');
});

await test('500 字的长串直接绕过 MyMemory 打 Google', async () => {
  resetNetwork();
  const urls = [];
  Core.net.fetchImpl = async url => {
    urls.push(String(url));
    return String(url).includes('googleapis') ? jsonResponse([[['谷歌']]]) : jsonResponse({ responseData: { translatedText: '不该用' } });
  };
  const out = await Core.translatePlain('word '.repeat(100));
  nodeAssert.equal(out, '谷歌');
  nodeAssert.ok(urls[0].includes('googleapis'), '>480 字应直接走 Google，实得 ' + urls[0]);
});

function assertEqual(actual, expected) { nodeAssert.equal(actual, expected); }

const failed = results.filter(r => !r.ok);
console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed, ' + results.length + ' total');
if (failed.length) { failed.forEach(f => console.error('FAIL ' + f.name + ': ' + f.error)); process.exit(1); }
