#!/usr/bin/env node
/*
 * StarScout 1.0.11 iOS 设备端翻译路由回归：
 * 语言包是 en → zh-Hans，只有拉丁文原文才让设备端先行，日/韩/俄等交给在线 auto 检测。
 * 用法：node tests/translate-ios.mjs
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
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); },
    clear: () => map.clear(),
    get length() { return map.size; },
    key: i => Array.from(map.keys())[i] ?? null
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

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('  PASS', name); }
  catch (err) { results.push({ name, ok: false, error: err && err.message || String(err) }); console.log('  FAIL', name, '-', err && err.message || err); }
}
const jsonResponse = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });

function installBridge(reply) {
  const sent = [];
  sandbox.__STAR_BRIDGE__ = true;
  sandbox.webkit = { messageHandlers: { starTranslate: { postMessage: msg => {
    sent.push(msg);
    if (msg.action === 'translate') {
      setTimeout(() => reply(msg), 5);
    }
  } } } };
  return sent;
}
function dropBridge() {
  delete sandbox.__STAR_BRIDGE__;
  delete sandbox.webkit;
}
function reset() {
  Core.net.fetchImpl = null;
  Core.net.now = () => Date.now();
  Core.resetTranslation();
  Core.translation.offline = 'unknown';
  Core.translation.engine = 'none';
  Core.translation.onPrepared = null;
  dropBridge();
}

console.log('ios device-engine routing (1.0.11)');

await test('脚本判定：拉丁文才算「设备端适用」', async () => {
  nodeAssert.equal(Core.offlineScriptFits('Hello world'), true);
  nodeAssert.equal(Core.offlineScriptFits('Bonjour le monde'), true);
  nodeAssert.equal(Core.offlineScriptFits('こんにちは世界'), false);
  nodeAssert.equal(Core.offlineScriptFits('안녕하세요'), false);
  nodeAssert.equal(Core.offlineScriptFits('Привет мир'), false);
  nodeAssert.equal(Core.offlineScriptFits('مرحبا بالعالم'), false);
  nodeAssert.equal(Core.offlineScriptFits('สวัสดีชาวโลก'), false);
  nodeAssert.equal(Core.offlineScriptFits('123 456'), false);
});

await test('语言包就绪 + 英文：设备端先行，不碰网络', async () => {
  reset();
  Core.translation.offline = 'installed';
  const sent = installBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: true, text: '设备译:' + msg.text, engine: 'apple' }));
  let net = 0;
  Core.net.fetchImpl = async () => { net += 1; return jsonResponse([[['在线译']]]); };
  const out = await Core.translatePlain('Hello there');
  nodeAssert.equal(out, '设备译:Hello there');
  nodeAssert.equal(net, 0, '英文不应先走网络');
  nodeAssert.equal(sent.filter(m => m.action === 'translate').length, 1);
  dropBridge();
});

await test('语言包就绪 + 日文：先走在线 auto 检测，不让设备端硬翻', async () => {
  reset();
  Core.translation.offline = 'installed';
  const sent = installBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: true, text: '设备译(错)', engine: 'apple' }));
  const urls = [];
  Core.net.fetchImpl = async url => {
    urls.push(String(url));
    if (String(url).includes('mymemory')) return jsonResponse({ responseData: { translatedText: '在线译' } });
    return jsonResponse([[['在线译']]]);
  };
  const out = await Core.translatePlain('こんにちは世界');
  nodeAssert.equal(out, '在线译');
  nodeAssert.equal(sent.filter(m => m.action === 'translate').length, 0, '日文不该先发设备端请求');
  nodeAssert.ok(urls.length >= 1, '应当请求在线通道');
  dropBridge();
});

await test('语言包就绪 + 日文 + 在线全挂：仍回落设备端兜底', async () => {
  reset();
  Core.translation.offline = 'installed';
  installBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: true, text: '兜底译', engine: 'apple' }));
  Core.net.fetchImpl = async () => { throw new Error('offline'); };
  const out = await Core.translatePlain('Привет мир');
  nodeAssert.equal(out, '兜底译');
  dropBridge();
});

const failed = results.filter(r => !r.ok);
console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed, ' + results.length + ' total');
if (failed.length) { failed.forEach(f => console.error('FAIL ' + f.name + ': ' + f.error)); process.exit(1); }
