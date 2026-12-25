#!/usr/bin/env node
/*
 * StarScout 1.0.1 clean-room regression suite.
 * Runs the real data.js + app.js inside a Node vm sandbox with mocked fetch/DOM-less runtime.
 * No third-party packages. Usage: node tests/run-tests.mjs
 */
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodeAssert from 'node:assert/strict';
// Values created inside the vm realm have different prototypes, so compare their JSON form.
const plainValue = value => JSON.parse(JSON.stringify(value));
const assert = {
  equal: (a, b, msg) => nodeAssert.equal(a, b, msg),
  notEqual: (a, b, msg) => nodeAssert.notEqual(a, b, msg),
  ok: (v, msg) => nodeAssert.ok(v, msg),
  match: (v, re, msg) => nodeAssert.match(v, re, msg),
  rejects: (fn, check) => nodeAssert.rejects(fn, check),
  deepEqual: (actual, expected, msg) => nodeAssert.deepStrictEqual(plainValue(actual), plainValue(expected), msg)
};

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, '..', 'StarScout', 'Web');
const dataSource = fs.readFileSync(path.join(web, 'data.js'), 'utf8');
const appSource = fs.readFileSync(path.join(web, 'app.js'), 'utf8');

const sandbox = { console, setTimeout, clearTimeout, AbortController, Date, Math, JSON, Map, Set, RegExp, Object, Array, Number, String, Promise };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(dataSource, sandbox, { filename: 'data.js' });
vm.runInContext(appSource, sandbox, { filename: 'app.js' });
const Data = sandbox.StarScoutData;
const Core = sandbox.StarScoutCore;

const results = [];
let currentGroup = '';
function group(name) { currentGroup = name; }
async function test(name, fn) {
  try { await fn(); results.push({ group: currentGroup, name, ok: true }); console.log('  PASS', name); }
  catch (err) { results.push({ group: currentGroup, name, ok: false, error: err && err.stack || String(err) }); console.log('  FAIL', name, '-', err && err.message || err); }
}
function resetNetwork() {
  Core.net.fetchImpl = null;
  Core.net.githubMs = 9000; Core.net.readmeMs = 9000; Core.net.probeMs = 3000;
  Core.net.now = () => Date.now();
  Core.ghMemo.clear();
  Core.resetMirror();
  Core.mirrorOverride = '';
  Core.mirrorHealth = Object.create(null);
  Core.net.directFails = 0; Core.net.directCost = 0;
  Core.resetTranslation();
}
function jsonResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload, text: async () => typeof payload === 'string' ? payload : JSON.stringify(payload) };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A small but realistic pool for pure search tests.
const POOL = [
  { id: 'alpha/notes', owner: 'alpha', repo: 'notes', name: 'notes', desc: 'AI powered notebook and research assistant', topics: ['ai', 'notes', 'llm'], stars: 100, forks: 3, updatedHours: 5, lang: 'TypeScript', category: 'ai', releases: 2 },
  { id: 'beta/notes-pro', owner: 'beta', repo: 'notes-pro', name: 'notes-pro', desc: 'A fast Rust note taking tool', topics: ['notes', 'rust'], stars: 500, forks: 9, updatedHours: 50, lang: 'Rust', category: 'efficiency', releases: 0 },
  { id: 'gamma/notes', owner: 'gamma', repo: 'notes', name: 'notes', desc: 'Notes utility for the command line', topics: ['cli', 'notes', 'grep'], stars: 50, forks: 1, updatedHours: 1, lang: 'Rust', category: 'tools', releases: 1 }
];

// ── Catalog layer ────────────────────────────────────────────────────────────────────────────────
group('catalog');
await test('release constant is 1.1.6 build 15', () => {
  assert.equal(Data.RELEASE.version, '1.1.6'); assert.equal(Data.RELEASE.build, 15);
  assert.match(Data.RELEASE.label, /1\.1\.6/);
});
await test('14 taxonomy chips: 全部 + 13 categories', () => {
  assert.equal(Data.TAXONOMY.length, 14);
  assert.deepEqual(Data.TAXONOMY.map(x => x.key), ['all','network','media','tools','dev','ai','security','system','reading','efficiency','games','education','privacy','design']);
});
await test('every category has an online fallback query', () => {
  for (const key of Data.TAXONOMY.filter(x => x.key !== 'all').map(x => x.key)) {
    assert.ok(Data.CATEGORY_QUERIES[key], 'missing query for ' + key);
  }
});
await test('built-in catalogue is fresh and covers every category', () => {
  assert.equal(Data.SEED_CATALOG.length, 18);
  const covered = new Set(Data.SEED_CATALOG.map(a => a.category));
  for (const key of Data.TAXONOMY.filter(x => x.key !== 'all').map(x => x.key)) assert.ok(covered.has(key), 'missing category ' + key);
  assert.ok(Data.SEED_CATALOG.every(a => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(a.id) && a.stars > 0 && a.desc && a.langColor));
  assert.notEqual(Data.SEED_CATALOG[0].id, 'morluto/rea'); // independent selection, not copied from 1.0.3 data
});
await test('mapRepository produces the compatible app object', () => {
  const rec = Data.toApplicationRecord({ full_name: 'acme/widget', owner: { login: 'acme' }, name: 'widget', description: 'An AI widget with <tags>', topics: ['llm'], stargazers_count: 1200, forks_count: 34, open_issues_count: 5, language: 'Rust', license: { spdx_id: 'MIT' }, default_branch: 'trunk', pushed_at: new Date(Date.now() - 7200000).toISOString() }, Date.now());
  assert.equal(rec.id, 'acme/widget'); assert.equal(rec.owner, 'acme'); assert.equal(rec.repo, 'widget');
  assert.equal(rec.category, 'ai'); assert.equal(rec.lang, 'Rust'); assert.equal(rec.langColor, '#dea584');
  assert.equal(rec.stars, 1200); assert.equal(rec.forks, 34); assert.equal(rec.issues, 5); assert.equal(rec.license, 'MIT');
  assert.equal(rec.version, 'trunk'); assert.equal(rec.updatedHours, 2); assert.equal(rec.desc, 'An AI widget with <tags>');
  assert.ok(Array.isArray(rec.topics)); assert.equal(rec.size, '—');
});
await test('repository reference parsing', () => {
  assert.deepEqual(Data.parseRepositoryReference('owner/repo'), { owner: 'owner', repo: 'repo' });
  assert.deepEqual(Data.parseRepositoryReference('https://github.com/acme/demo.git'), { owner: 'acme', repo: 'demo' });
  assert.equal(Data.parseRepositoryReference('not a repo'), null);
});
await test('compact numbers / bytes / relative time', () => {
  assert.equal(Data.compactNumber(505330), '505.3k'); assert.equal(Data.compactNumber(203000), '203k'); assert.equal(Data.compactNumber(120741), '120.7k'); assert.equal(Data.compactNumber(999), '999');
  assert.equal(Data.readableBytes(0), '—'); assert.equal(Data.readableBytes(1024), '1.0 KB'); assert.equal(Data.readableBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(Data.relativeUpdate(0), '刚刚更新'); assert.equal(Data.relativeUpdate(34), '1 天前更新'); assert.equal(Data.relativeUpdate(24 * 65), '2 个月前更新');
});

group('classifier');
await test('games: playable titles and dedicated console emulators stay games', () => {
  const cases = [
    { name: 'OpenEmu', topics: ['emulation', 'emulator', 'macos', 'retrogaming'], description: 'Retro video game emulation for macOS', language: 'Swift' },
    { name: 'shadPS4', topics: ['cpp', 'emulation', 'emulator', 'playstation4'], description: 'PS4 emulator', language: 'C++' },
    { name: 'Unciv', topics: ['4x-strategy-game', 'game', 'android'], description: 'turn-based strategy', language: 'Java' }
  ];
  cases.forEach(c => assert.equal(Data.classifyRepository(c), 'games'));
});
await test('games: generic emulators, porting kits, tools and terminals are not games', () => {
  const cases = [
    { name: 'apkstart', topics: ['android', 'apk', 'electron', 'emulator', 'qemu', 'windows'], description: 'Windows 上的安卓应用运行器', language: 'JavaScript' },
    { name: 'AnyPS5', topics: ['game-porting', 'ps5', 'ps5-tools', 'vulkan'], description: 'Tool for automatic PS5 executables porting', language: 'C++' },
    { name: 'CompactGUI', topics: ['compression', 'csharp', 'dotnet', 'game', 'vbnet'], description: 'Reduce the space taken up by games', language: 'Visual Basic .NET' },
    { name: 'cool-retro-term', topics: ['linux', 'macos', 'qml', 'qt', 'retro', 'terminal'], description: 'A good looking terminal emulator', language: 'QML' },
    { name: 'keepassxc', topics: ['password', 'password-manager', 'keepass'], description: 'community-driven password safe', language: 'C++' }
  ];
  cases.forEach(c => assert.notEqual(Data.classifyRepository(c), 'games'));
});
await test('classifier matches word boundaries, not substrings', () => {
  // "unity" inside "community" must not read as the Unity game engine.
  assert.notEqual(Data.classifyRepository({ name: 'keepassxc', topics: ['password-manager'], description: 'community-driven password safe', language: 'C++' }), 'games');
});

// ── Search logic ─────────────────────────────────────────────────────────────────────────────────
group('search');
await test('category multi-select is OR', () => {
  const ids = Core.filterSearchPool(POOL, { categories: new Set(['ai', 'tools']) }).map(a => a.id);
  assert.deepEqual(ids, ['alpha/notes', 'gamma/notes']);
  assert.deepEqual(Core.filterSearchPool(POOL, { categories: ['efficiency'] }).map(a => a.id), ['beta/notes-pro']);
});
await test('release / IPA / hide-seen flags stack with AND', () => {
  const ipaMap = { 'alpha/notes': false, 'gamma/notes': true };
  const both = Core.filterSearchPool(POOL, { requireRelease: true, requireIpa: true, ipaMap }).map(a => a.id);
  assert.deepEqual(both, ['gamma/notes']);
  const hidden = Core.filterSearchPool(POOL, { categories: ['ai', 'tools'], requireRelease: true, hideSeen: true, seenMap: { 'gamma/notes': 1 } }).map(a => a.id);
  assert.deepEqual(hidden, ['alpha/notes']);
  const none = Core.filterSearchPool(POOL, { requireRelease: true, requireIpa: true, hideSeen: true, seenMap: { 'gamma/notes': 1 }, ipaMap }).length;
  assert.equal(none, 0);
});
await test('sort: stars default, updated ascending, name alphabetical', () => {
  assert.deepEqual(Core.filterSearchPool(POOL, {}).map(a => a.id), ['beta/notes-pro', 'alpha/notes', 'gamma/notes']);
  assert.deepEqual(Core.filterSearchPool(POOL, { sortKey: 'updated' }).map(a => a.id), ['gamma/notes', 'alpha/notes', 'beta/notes-pro']);
  assert.deepEqual(Core.filterSearchPool(POOL, { sortKey: 'name' }).map(a => a.id), ['alpha/notes', 'gamma/notes', 'beta/notes-pro']);
});
await test('updated sort: records without a date sink to the bottom', () => {
  const pool = [
    { id: 'x/a', name: 'a', category: 'tools', stars: 100, updatedHours: 5 },
    { id: 'y/b', name: 'b', category: 'tools', stars: 90 },
    { id: 'z/c', name: 'c', category: 'tools', stars: 80, updatedHours: 2 }
  ];
  assert.deepEqual(Core.filterSearchPool(pool, { sortKey: 'updated' }).map(a => a.id), ['z/c', 'x/a', 'y/b']);
});
await test('exact name match has priority over larger non-exact star counts', () => {
  const ids = Core.filterSearchPool(POOL, { text: 'notes', sortKey: 'stars' }).map(a => a.id);
  assert.deepEqual(ids.slice(0, 2), ['alpha/notes', 'gamma/notes']);
  assert.equal(ids[2], 'beta/notes-pro');
  assert.deepEqual(Core.filterSearchPool(POOL, { text: 'RUST notes-pro', sortKey: 'stars' }).map(a => a.id), ['beta/notes-pro']);
});
await test('sort chip toggles off back to default stars', () => {
  assert.equal(Core.nextSortKey('stars', 'updated'), 'updated');
  assert.equal(Core.nextSortKey('updated', 'updated'), 'stars');
  assert.equal(Core.nextSortKey('stars', 'name'), 'name');
  assert.equal(Core.nextSortKey('name', 'name'), 'stars');
  assert.equal(Core.nextSortKey('updated', 'stars'), 'stars');
});
await test('platform filter: only a verified release report keeps a row', () => {
  const pool = [
    { id: 'a/one', name: 'one', desc: 'Android launcher', category: 'tools' },
    { id: 'b/two', name: 'two', desc: 'Linux shell', category: 'tools' }
  ];
  const platformMap = { 'a/one': { ios: 1, android: 0, macos: 0, windows: 0, linux: 0 } };
  assert.deepEqual(Core.filterSearchPool(pool, { platform: 'ios', platformMap }).map(x => x.id), ['a/one']);
  // No verified linux package: a "Linux shell" description is not a package and must not pass.
  assert.deepEqual(Core.filterSearchPool(pool, { platform: 'linux', platformMap }).map(x => x.id), []);
});
await test('platform filter: keyword guesses never qualify, multi-select is OR', () => {
  const pool = [
    { id: 'c/three', name: 'three', desc: 'A Windows desktop client', category: 'tools' },
    { id: 'd/four', name: 'four', desc: 'Cross-platform toolkit', category: 'tools' },
    { id: 'e/five', name: 'five', desc: 'An iOS reader', category: 'reading' }
  ];
  // Descriptions mentioning a platform are not installers.
  assert.deepEqual(Core.filterSearchPool(pool, { platform: 'windows' }).map(x => x.id), []);
  assert.deepEqual(Core.filterSearchPool(pool, { platforms: ['windows', 'ios'] }).map(x => x.id), []);
  // Verified rows only, and picking two platforms keeps anything that ships for either.
  const platformMap = { 'c/three': { windows: 1 }, 'e/five': { ios: 1 }, 'd/four': { windows: 1, ios: 1 } };
  assert.deepEqual(Core.filterSearchPool(pool, { platforms: ['ios'], platformMap }).map(x => x.id).sort(), ['d/four', 'e/five']);
  assert.deepEqual(Core.filterSearchPool(pool, { platforms: ['windows', 'ios'], platformMap }).map(x => x.id).sort(), ['c/three', 'd/four', 'e/five']);
  // Unchecked rows drop out instead of showing up as a maybe.
  assert.deepEqual(Core.filterSearchPool(pool, { platforms: ['windows'], platformMode: 'verified' }).map(x => x.id), []);
});
await test('star velocity is stars per day since the repo was created', () => {
  const created = new Date(Date.now() - 100 * 86400000).toISOString();
  const fast = Data.toApplicationRecord({ full_name: 'a/fast', name: 'fast', stargazers_count: 1000, created_at: created, pushed_at: new Date().toISOString() }, Date.now());
  const slow = Data.toApplicationRecord({ full_name: 'b/slow', name: 'slow', stargazers_count: 100, created_at: created, pushed_at: new Date().toISOString() }, Date.now());
  assert.ok(fast.starVelocity > slow.starVelocity);
  assert.ok(Math.abs(fast.starVelocity - 10) < 0.2);
  assert.equal(Core.filterSearchPool([slow, fast], { sortKey: 'velocity' })[0].id, 'a/fast');
});
await test('every 最近发版 window asks for pushed: and a wider window is a superset', () => {
  // The chips read 今天 / 近 7 天 / 近 30 天 “有发版”, so all of them must filter on
  // pushed:*, never created:* — otherwise 近 7 天 could return fewer repos than 24 小时.
  const edges = [];
  for (const days of [1, 7, 30, 365]) {
    const built = Core.buildSearchRequests('玩家', { windowDays: days, windowMode: 'pushed', starMin: 0 });
    built.requests.forEach(expression => assert.match(expression, /pushed:>=\d{4}-\d{2}-\d{2}/));
    assert.ok(!/created:/.test(built.requests.join(' ')), 'no created:* qualifier for window ' + days);
    edges.push(built.requests[0].match(/pushed:>=(\d{4}-\d{2}-\d{2})/)[1]);
  }
  for (let i = 1; i < edges.length; i += 1) {
    assert.ok(edges[i] < edges[i - 1], 'window edge must move earlier as the window widens: ' + edges.join(' > '));
  }
});
await test('time alone is a real query: every window builds a qualifier-only request', () => {
  const windows = [1, 7, 30, 365].map(days => [days, 'pushed']);
  for (const [days, mode] of windows) {
    const built = Core.buildSearchRequests('', { windowDays: days, windowMode: mode });
    assert.equal(built.requests.length, 1, 'window ' + days + ' must still ask GitHub');
    assert.match(built.requests[0], new RegExp(mode + ':\\>=\\d{4}-\\d{2}-\\d{2}'));
  }
  const starred = Core.buildSearchRequests('', { starMin: 1000 });
  assert.deepEqual(starred.requests, ['stars:>=1000']);
});
await test('qualifier-only results are never dropped for lacking a keyword hit', () => {
  // rankSearchRecords used to return [] for an empty term list, which is exactly the
  // "时间/星标 单选没有任何结果" bug.
  const rows = POOL.slice();
  assert.equal(Core.rankSearchRecords(rows, [], '').length, rows.length);
  assert.equal(Core.rankSearchRecords(rows, [''], '').length, rows.length);
  // A keyword search still drops rows with no name / description / topic hit at all.
  assert.deepEqual(Core.rankSearchRecords(rows, ['rust'], 'rust').map(a => a.id), ['beta/notes-pro']);
});
await test('platform alone gets candidates from the most-starred repos', () => {
  assert.equal(Core.platformCandidateFloor({ platformCount: 1 }), 500);
  assert.equal(Core.platformCandidateFloor({ platformCount: 2, starMin: 2000 }), 2000);
  assert.equal(Core.platformCandidateFloor({ platformCount: 1, query: 'yt-dlp' }), 0);
  assert.equal(Core.platformCandidateFloor({ platformCount: 1, typeCount: 1 }), 0);
  assert.equal(Core.platformCandidateFloor({}), 0);
  const built = Core.buildSearchRequests('', { starMin: Core.platformCandidateFloor({ platformCount: 1 }) });
  assert.deepEqual(built.requests, ['stars:>=500']);
});
await test('platform seed index is real, dated and covers every platform', () => {
  const seed = Data.PLATFORM_SEED;
  assert.ok(seed && Array.isArray(seed.items), 'seed index must exist');
  assert.match(seed.verifiedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(seed.items.length >= 20, 'seed needs enough rows to answer a platform tap');
  const valid = ['ios', 'android', 'macos', 'windows', 'linux'];
  const counts = { ios: 0, android: 0, macos: 0, windows: 0, linux: 0 };
  for (const item of seed.items) {
    assert.ok(item.full && item.full.includes('/'), 'seed row needs owner/name');
    assert.ok(Array.isArray(item.platforms) && item.platforms.length, item.full + ' has no platform');
    for (const p of item.platforms) {
      assert.ok(valid.includes(p), item.full + ' has an unknown platform ' + p);
      counts[p] += 1;
    }
  }
  // Every chip must lead somewhere: a platform with zero rows is a dead button.
  for (const p of valid) assert.ok(counts[p] >= 1, 'no verified seed for ' + p);
  assert.ok(counts.windows >= 5 && counts.linux >= 5 && counts.macos >= 5);
});
await test('platform filter keeps only asset-verified rows, so a plain repo never sneaks in', () => {
  const seed = Data.PLATFORM_SEED.items;
  const win = seed.filter((x) => x.platforms.includes('windows')).slice(0, 2);
  const iosOnly = seed.filter((x) => x.platforms.includes('ios') && !x.platforms.includes('windows')).slice(0, 1);
  const toApp = (item) => {
    const app = Data.toApplicationRecord({
      full_name: item.full, name: item.name, owner: { login: item.owner }, description: item.desc,
      stargazers_count: item.stars, forks_count: item.forks, language: item.lang,
      pushed_at: item.pushed, created_at: item.created, topics: item.topics
    }, Date.now());
    app.verifiedPlatforms = item.platforms.slice();
    return app;
  };
  const plain = Data.toApplicationRecord({ full_name: 'nobody/plain', owner: { login: 'nobody' }, name: 'plain', description: 'a library, no installers', stargazers_count: 9000 }, Date.now());
  const pool = win.map(toApp).concat(iosOnly.map(toApp)).concat([plain]);
  const wins = Core.filterSearchPool(pool, { platforms: ['windows'], platformMap: {} });
  assert.equal(wins.length, win.length, 'only the verified Windows repos survive');
  assert.ok(wins.every((a) => a.id !== plain.id));
  const ios = Core.filterSearchPool(pool, { platforms: ['ios'], platformMap: {} });
  assert.equal(ios.length, iosOnly.length);
  // No platform chip selected: nothing is filtered by platform at all.
  assert.equal(Core.filterSearchPool(pool, { platforms: [] }).length, pool.length);
});
await test('selected types spend their own concept queries within the request budget', () => {
  const built = Core.buildSearchRequests('', { typeWords: Data.categoryTerms('media') });
  assert.ok(built.requests.length >= 1 && built.requests.length <= 5);
  assert.match(built.requests[0], /video|audio|music|player|streaming|ffmpeg/);
  const mixed = Core.buildSearchRequests('影音', { typeWords: Data.categoryTerms('ai') });
  assert.ok(mixed.requests.length <= 5);
});
await test('reset visibility condition only for non-default filters', () => {
  assert.equal(Core.searchFiltersAreDefault({ categories: new Set(), sortKey: 'stars', requireRelease: false, requireIpa: false, hideSeen: false }), true);
  assert.equal(Core.searchFiltersAreDefault({ categories: new Set(['ai']), sortKey: 'stars' }), false);
  assert.equal(Core.searchFiltersAreDefault({ categories: new Set(), sortKey: 'updated' }), false);
  assert.equal(Core.searchFiltersAreDefault({ categories: new Set(), sortKey: 'stars', hideSeen: true }), false);
  assert.equal(Core.searchFiltersAreDefault({ categories: new Set(), sortKey: 'stars', platform: 'android' }), false);
});
await test('online result pool is reused for local recomputation', async () => {
  // One online fetch feeds a pool; filters and sorting afterwards never touch the transport.
  let calls = 0;
  Core.net.fetchImpl = async (url) => { calls += 1; assert.match(url, /search\/repositories\?q=clash/); return jsonResponse({ items: [
    { full_name: 'one/clash', owner: { login: 'one' }, name: 'clash', description: 'proxy tool', topics: ['proxy'], stargazers_count: 20, language: 'Go', pushed_at: new Date().toISOString() },
    { full_name: 'two/clash-ng', owner: { login: 'two' }, name: 'clash-ng', description: 'proxy gui', topics: ['gui'], stargazers_count: 80, language: 'Rust', default_branch: 'dev', pushed_at: new Date().toISOString() }
  ] }); };
  // searchRepositories maps to app records; then feed the pool to several local filter passes.
  const raw = await Core.apiSearch('clash', {});
  const pool = raw.items.map(r => Data.toApplicationRecord(r, Date.now()));
  calls = 0; // from here on only local operations
  assert.equal(Core.filterSearchPool(pool, {}).length, 2);
  assert.equal(Core.filterSearchPool(pool, { categories: [pool[0].category] }).length >= 1, true);
  assert.equal(Core.filterSearchPool(pool, { sortKey: 'name' }).length, 2);
  assert.equal(Core.filterSearchPool(pool, { text: 'clash', sortKey: 'updated' })[0].id, 'one/clash');
  assert.equal(Core.filterSearchPool(pool, { hideSeen: true, seenMap: { 'one/clash': 1 } }).length, 1);
  assert.equal(calls, 0);
});
await test('a Chinese scope word fans out into English concept words', () => {
  const plan = Data.searchPlan('影音');
  assert.equal(plan.matched, true);
  assert.ok(plan.terms.indexOf('video') > -1);
  assert.ok(plan.terms.indexOf('audio') > -1);
  assert.ok(plan.terms.indexOf('player') > -1);
  assert.ok(plan.queries.length >= 2 && plan.queries.length <= 4);
  // Plain English input is not rewritten into something else.
  assert.equal(Data.searchPlan('ffmpeg').matched, false);
});
await test('concept search turns into several real GitHub requests with qualifiers', () => {
  const built = Core.buildSearchRequests('影音', { windowDays: 7, starMin: 100 });
  assert.ok(built.requests.length >= 2 && built.requests.length <= 3);
  assert.match(built.requests[0], /^影音/);
  built.requests.forEach(expression => {
    assert.match(expression, /pushed:>=\d{4}-\d{2}-\d{2}/);
    assert.match(expression, /stars:>=100/);
  });
  assert.ok(built.terms.indexOf('media') > -1);
});
await test('live concept search merges requests, drops archived, ranks by relevance', async () => {
  const urls = [];
  Core.net.fetchImpl = async (url) => {
    urls.push(decodeURIComponent(url));
    const now = new Date().toISOString();
    return jsonResponse({ items: [
      { full_name: 'acme/video-player', owner: { login: 'acme' }, name: 'video-player', description: 'A media player for video and audio', topics: ['video', 'player'], stargazers_count: 500, language: 'C++', pushed_at: now },
      { full_name: 'acme/video-old', owner: { login: 'acme' }, name: 'video-old', description: 'archived video thing', stargazers_count: 90000, language: 'Go', archived: true, pushed_at: now },
      { full_name: 'acme/unrelated', owner: { login: 'acme' }, name: 'unrelated', description: 'an ORM for databases', stargazers_count: 30000, language: 'Go', pushed_at: now }
    ] });
  };
  const list = await Core.searchRepositoriesSmart('影音', 'all', { perPage: 30 });
  assert.ok(urls.length >= 2);
  urls.forEach(url => assert.match(url, /search\/repositories\?q=/));
  const ids = list.map(a => a.id);
  assert.equal(ids.indexOf('acme/video-old'), -1);          // archived never surfaces
  assert.equal(ids.indexOf('acme/unrelated'), -1);          // no concept hit, no noise
  assert.equal(ids[0], 'acme/video-player');               // the real media project wins
});
await test('owner/repo shorthand performs a direct repository lookup', async () => {
  const urls = [];
  Core.net.fetchImpl = async (url) => { urls.push(url); return jsonResponse({ full_name: 'acme/demo', owner: { login: 'acme' }, name: 'demo', description: 'demo', stargazers_count: 1 }); };
  const list = await Core.searchRepositories('acme/demo');
  assert.equal(urls.length, 1); assert.match(urls[0], /\/repos\/acme\/demo$/); assert.equal(list[0].id, 'acme/demo');
});
await test('search statistics accumulate total/count/timestamp', () => {
  let stats = Core.registerSearchQuery({ total: 0, items: [] }, 'clash', 1000);
  stats = Core.registerSearchQuery(stats, 'Flutter', 2000);
  stats = Core.registerSearchQuery(stats, 'clash', 3000);
  assert.equal(stats.total, 3);
  assert.deepEqual(stats.items.find(x => x.q === 'clash'), { q: 'clash', count: 2, ts: 3000 });
  assert.equal(stats.items.find(x => x.q === 'Flutter').count, 1);
});
await test('language registry deduplicates and orders by frequency', () => {
  assert.deepEqual(Core.languagesAcross([[{ lang: 'Rust' }, { lang: 'Go' }, { lang: '—' }], [{ lang: 'Rust' }], [{ lang: 'Rust' }, { lang: 'Go' }]]), ['Rust', 'Go']);
});

// ── GitHub transport ─────────────────────────────────────────────────────────────────────────────
group('github transport');
await test('404 is deterministic: notfound, no mirror retry', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); return jsonResponse({ message: 'Not Found' }, 404); };
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/repos/x/y'), err => err.kind === 'notfound' && err.status === 404 && err.noRetry === true);
  assert.equal(calls.length, 1);
});
await test('403 is classified as rate limit and does not hit the mirror', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); return jsonResponse({ message: 'rate limit' }, 403); };
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/repos/x/y/releases'), err => err.kind === 'ratelimit' && err.status === 403);
  assert.equal(calls.length, 1);
});
await test('other 4xx are deterministic as well', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); return jsonResponse({}, 422); };
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/x'), err => err.noRetry === true);
  assert.equal(calls.length, 1);
});
await test('429 direct falls back to gh-proxy mirror and succeeds', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); if (url.startsWith('https://gh-proxy.com/')) return jsonResponse({ ok: true }, 200); return jsonResponse({ message: 'too many' }, 429); };
  const payload = await Core.requestGitHub('https://api.github.com/search/repositories?q=x');
  assert.deepEqual(payload, { ok: true }); assert.equal(calls.length, 2);
  assert.equal(calls[1], 'https://gh-proxy.com/https://api.github.com/search/repositories?q=x');
});
await test('429 on both routes remains ratelimit', async () => {
  resetNetwork();
  Core.net.fetchImpl = async () => jsonResponse({ message: 'limited' }, 429);
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/x'), err => err.kind === 'ratelimit' && err.status === 429);
});
await test('500 direct then 200 mirror succeeds', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); if (url.startsWith('https://gh-proxy.com/')) return jsonResponse([{ tag_name: 'v1' }], 200); return jsonResponse({}, 500); };
  assert.deepEqual(await Core.requestGitHub('https://api.github.com/repos/a/b/releases'), [{ tag_name: 'v1' }]); assert.equal(calls.length, 2);
});
await test('500 on all routes normalises to network', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); return jsonResponse({}, 500); };
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/x'), err => err.kind === 'network'); assert.equal(calls.length, 3);
});
await test('network rejection falls back to mirror', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); if (url.startsWith('https://gh-proxy.com/')) return jsonResponse({ via: 'mirror' }); throw new Error('ECONNRESET'); };
  assert.deepEqual(await Core.requestGitHub('https://api.github.com/repos/a/b'), { via: 'mirror' }); assert.equal(calls.length, 2);
});
await test('network failure on all routes is network kind', async () => {
  resetNetwork(); const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); throw new Error('offline'); };
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/x'), err => err.kind === 'network'); assert.equal(calls.length, 3);
});
await test('9s github timeout is enforced and also falls back', async () => {
  resetNetwork(); const calls = [];
  Core.net.githubMs = 30;
  Core.net.fetchImpl = (url, opts) => { calls.push(url); return new Promise((resolve, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted'))); }); };
  const started = Date.now();
  await assert.rejects(() => Core.requestGitHub('https://api.github.com/slow'), err => err.kind === 'network');
  assert.equal(calls.length, 3); assert.ok(Date.now() - started >= 75, 'should wait for all timeouts');
});
await test('successful JSON is memoised for the session', async () => {
  resetNetwork(); let calls = 0;
  Core.net.fetchImpl = async () => { calls += 1; return jsonResponse({ value: 7 }); };
  assert.deepEqual(await Core.requestGitHub('https://api.github.com/repos/cache/me'), { value: 7 });
  assert.deepEqual(await Core.requestGitHub('https://api.github.com/repos/cache/me'), { value: 7 });
  assert.equal(calls, 1);
});
await test('release failure descriptions split 404 / rate limit / network', () => {
  assert.equal(Core.describeReleaseFailure({ kind: 'notfound' }).kind, 'notfound');
  assert.equal(Core.describeReleaseFailure({ kind: 'notfound' }).retry, false);
  assert.equal(Core.describeReleaseFailure({ kind: 'ratelimit' }).kind, 'ratelimit');
  assert.equal(Core.describeReleaseFailure({ kind: 'ratelimit' }).retry, true);
  assert.equal(Core.describeReleaseFailure({ kind: 'network' }).kind, 'network');
  assert.match(Core.describeReleaseFailure({ kind: 'ratelimit' }).title, /403 \/ 429/);
});
await test('README filename candidates are tried in the specified order', async () => {
  resetNetwork(); const urls = [];
  Core.net.fetchImpl = async (url) => { urls.push(url); return jsonResponse('', 404); };
  const none = await Core.fetchReadmeDocument({ owner: 'acme', repo: 'demo', version: 'main' });
  assert.equal(none, null);
  assert.equal(urls.length, 7);
  const names = urls.map(u => u.split('/').pop());
  assert.deepEqual(names, ['README.md', 'readme.md', 'Readme.md', 'README.MD', 'README.markdown', 'README.rst', 'README.txt']);
  urls.length = 0;
  Core.net.fetchImpl = async (url) => { urls.push(url); return url.endsWith('/README.MD') ? jsonResponse('# Hi', 200) : jsonResponse('', 404); };
  const text = await Core.fetchReadmeDocument({ owner: 'acme', repo: 'demo', version: 'dev' });
  assert.equal(text, '# Hi'); assert.equal(urls.length, 4);
  assert.match(urls[3], /^https:\/\/raw\.githubusercontent\.com\/acme\/demo\/dev\/README\.MD$/);
});
await test('README: direct network failure falls back to mirror', async () => {
  resetNetwork(); const urls = [];
  Core.net.fetchImpl = async (url) => { urls.push(url); if (url.startsWith('https://gh-proxy.com/')) return jsonResponse('# via mirror', 200); throw new Error('ECONNRESET'); };
  const text = await Core.fetchReadmeDocument({ owner: 'acme', repo: 'demo', version: 'main' });
  assert.equal(text, '# via mirror');
  assert.equal(urls.length, 2);
  assert.match(urls[0], /^https:\/\/raw\.githubusercontent\.com\/acme\/demo\/main\/README\.md/);
  assert.match(urls[1], /^https:\/\/gh-proxy\.com\/https:\/\/raw\.githubusercontent\.com\//);
});
await test('release metadata request shape', async () => {
  resetNetwork(); const urls = [];
  Core.net.fetchImpl = async (url) => { urls.push(url); return jsonResponse([{ tag_name: 'v1.0.0', assets: [] }]); };
  const rel = await Core.apiReleases('acme/demo');
  assert.equal(rel[0].tag_name, 'v1.0.0'); assert.equal(urls[0], 'https://api.github.com/repos/acme/demo/releases?per_page=20');
});

// ── Mirrors ──────────────────────────────────────────────────────────────────────────────────────
group('mirrors');
await test('preset candidates and override normalisation', () => {
  resetNetwork();
  assert.deepEqual(Core.mirrorOptions(), ['https://gh-proxy.com/', 'https://ghproxy.net/']);
  Core.setMirrorOverride('https://mirror.example');
  assert.deepEqual(Core.mirrorOptions(), ['https://mirror.example/']);
  assert.equal(Core.mirrorLink('https://mirror.example', 'https://github.com/a/b/releases/download/v1/x.ipa'), 'https://mirror.example/https://github.com/a/b/releases/download/v1/x.ipa');
  Core.setMirrorOverride('not-a-url'); assert.deepEqual(Core.mirrorOptions(), ['https://gh-proxy.com/', 'https://ghproxy.net/']);
});
await test('serial probe picks first reachable preset in order and caches for 5 minutes', async () => {
  resetNetwork(); let clock = 1000000; Core.net.now = () => clock;
  const probed = [];
  Core.net.fetchImpl = (url, opts) => {
    probed.push(url);
    assert.equal(opts.mode, 'no-cors'); assert.equal(opts.cache, 'no-store');
    return Promise.resolve({ type: 'opaque', status: 0 });
  };
  const winner = await Core.pickMirror();
  assert.equal(winner, 'https://gh-proxy.com/');
  assert.deepEqual(probed, ['https://gh-proxy.com/'], 'second preset must not be probed once the first works');
  clock += 4 * 60 * 1000 + 59000;
  assert.equal(await Core.pickMirror(), 'https://gh-proxy.com/');
  assert.equal(probed.length, 1, 'cache hit must not re-probe');
  clock += 2000;
  await Core.pickMirror();
  assert.equal(probed.length, 2, 'expired cache re-probes');
});
await test('first mirror rejects, second reachable mirror wins', async () => {
  resetNetwork(); const probed = [];
  Core.net.fetchImpl = (url) => {
    probed.push(url);
    return url.includes('gh-proxy.com') ? Promise.reject(new Error('blocked')) : Promise.resolve({ type: 'opaque', status: 0 });
  };
  assert.equal(await Core.pickMirror(), 'https://ghproxy.net/');
  assert.deepEqual(probed, ['https://gh-proxy.com/', 'https://ghproxy.net/']);
});
await test('all probes failing falls back to primary preset', async () => {
  resetNetwork(); const probed = [];
  Core.net.fetchImpl = async (url) => { probed.push(url); throw new Error('blocked'); };
  const chosen = await Core.pickMirror();
  assert.equal(chosen, 'https://gh-proxy.com/'); assert.equal(probed.length, 2);
});
await test('a hanging probe times out (3s setting) and the next mirror still wins', async () => {
  resetNetwork(); Core.net.probeMs = 35;
  Core.net.fetchImpl = (url, opts) => url.includes('gh-proxy') ? new Promise((resolve, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted'))); }) : Promise.resolve({ type: 'opaque', status: 0 });
  assert.equal(await Core.pickMirror(), 'https://ghproxy.net/');
});
await test('ss-mirror override forces that mirror without probing', async () => {
  resetNetwork(); let calls = 0; Core.net.fetchImpl = async () => { calls += 1; return { type: 'opaque', status: 0 }; };
  Core.setMirrorOverride('https://my.mirror/');
  assert.equal(await Core.pickMirror(), 'https://my.mirror/'); assert.equal(calls, 0);
  assert.equal(Core.mirrorLink(await Core.pickMirror(), 'https://github.com/x/y.zip'), 'https://my.mirror/https://github.com/x/y.zip');
});


// ── 1.1.6 双网络自适应 ──────────────────────────────────────────────────────────────────────────
await test('two direct failures shrink the direct timeout to 1.2s, one success restores it', () => {
  resetNetwork();
  assert.equal(Core.directTimeout(), 2500);
  Core.noteDirect(false, 0); Core.noteDirect(false, 0);
  assert.equal(Core.directTimeout(), 1200);
  Core.noteDirect(true, 180);
  assert.equal(Core.directTimeout(), 2500, 'proxy back on ⇒ direct is trusted again immediately');
});
await test('mirror only leads after two direct failures plus a proven mirror', () => {
  resetNetwork();
  assert.equal(Core.preferMirror(), false);
  Core.noteDirect(false, 0); Core.noteDirect(false, 0);
  assert.equal(Core.preferMirror(), false, 'no mirror has succeeded yet');
  Core.noteMirror('https://gh-proxy.com/', true, 800);
  assert.equal(Core.preferMirror(), true);
  Core.noteMirror('https://gh-proxy.com/', false, 4000);
  assert.equal(Core.preferMirror(), false, 'a mirror that just failed must not lead');
});
await test('a mirror that failed cools down and drops behind a healthy one', () => {
  resetNetwork(); let clock = 5000000; Core.net.now = () => clock;
  Core.noteMirror('https://gh-proxy.com/', true, 700);
  Core.noteMirror('https://ghproxy.net/', false, 5000);
  assert.equal(Core.healthyMirrors()[0], 'https://gh-proxy.com/');
  clock += 11 * 60 * 1000;
  assert.equal(Core.mirrorCooling('https://ghproxy.net/'), false, 'cooldown expires after 10 minutes');
});
await test('a logged-in api request never falls back to the mirror', async () => {
  resetNetwork(); const calls = [];
  const original = Core.ghAuth.token;
  Core.ghAuth.token = () => 'ghp_' + 'a'.repeat(36);
  try {
    Core.net.fetchImpl = async (url) => { calls.push(url); return jsonResponse({}, 500); };
    await assert.rejects(() => Core.requestGitHub('https://api.github.com/user'), err => err.kind === 'network');
    assert.equal(calls.length, 1, 'mirror would drop the Authorization header and fall back to 60/h');
  } finally { Core.ghAuth.token = original; }
});
await test('auto mirror off means direct only, no mirror round-trip', async () => {
  resetNetwork(); const calls = [];
  const store = {};
  sandbox.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  try {
    Core.setAutoMirror(false);
    assert.deepEqual(Core.mirrorOptions(), []);
    Core.net.fetchImpl = async (url) => { calls.push(url); throw new Error('offline'); };
    await assert.rejects(() => Core.requestGitHub('https://api.github.com/x'), err => err.kind === 'network');
    assert.equal(calls.length, 1);
    Core.setAutoMirror(true);
  } finally { delete sandbox.localStorage; }
});
await test('avatar tries direct first, then the image mirror, and remembers the winner', () => {
  resetNetwork();
  const store = {};
  sandbox.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  try {
    const chain = Core.avatarChain('sindresorhus');
    assert.match(chain[0], /^https:\/\/github\.com\/sindresorhus\.png/);
    assert.match(chain[1], /^https:\/\/wsrv\.nl\/\?url=github\.com\/sindresorhus\.png/);
    Core.noteAvatarSource('mirror');
    assert.match(Core.avatarChain('sindresorhus')[0], /wsrv\.nl/, 'remembered image mirror goes first next time');
    Core.noteAvatarSource('direct');
    assert.match(Core.avatarChain('sindresorhus')[0], /github\.com/, 'and a direct hit switches back');
  } finally { delete sandbox.localStorage; }
});

// ── Translation ──────────────────────────────────────────────────────────────────────────────────
group('translation');
// No online provider exists: every fetch during translation must be an unexpected call.
function networkCalls() {
  const calls = [];
  Core.net.fetchImpl = async (url) => { calls.push(url); throw new Error('translation must not reach the network: ' + url); };
  return calls;
}
function googleResponse(text) {
  return { ok: true, status: 200, json: async () => [[[text, 'en']]] };
}
await test('plain translation with no bridge returns null after online attempt', async () => {
  resetNetwork(); const calls = networkCalls();
  assert.equal(await Core.translatePlain('Fast open-source browser'), null);
  assert.ok(calls.length >= 1, 'online channel is attempted first');
});
await test('chunker keeps every piece <= 1000 and preserves exact text', () => {
  const source = ('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda. '.repeat(42)).trim();
  const chunks = Core.sliceIntoChunks(source, 1000);
  assert.ok(chunks.length >= 2); assert.ok(chunks.every(c => c.length > 0 && c.length <= 1000));
  assert.equal(chunks.join(''), source);
});
await test('README translation: larger chunks, code blocks untouched, progress reported', async () => {
  resetNetwork(); const calls = networkCalls();
  const code = '```js\nconst secret = "CODE_MUST_NOT_BE_SENT";\nconsole.log(secret);\n```';
  const para = ('Clean room software should be understandable and easy to maintain. '.repeat(10)).trim();
  const md = '# Project title\n\n' + para + '\n\n' + code + '\n\n' + para + '\n\n[Homepage](https://example.com)';
  const progress = [];
  const translated = await Core.translateMarkdown(md, (done, total) => progress.push([done, total]));
  // No bridge: online channel is attempted for prose chunks, then kept verbatim; code block restored verbatim.
  assert.ok(calls.length > 0, 'online channel attempted for prose chunks');
  assert.ok(calls.every(u => !String(u).includes('CODE_MUST_NOT_BE_SENT')), 'code block is never sent');
  assert.ok(translated.includes(code), 'fenced code block restored verbatim');
  // Chunks are re-joined with their own whitespace; the markdown structure and every token survive.
  assert.ok(translated.includes('# Project title'));
  assert.ok(translated.includes('CODE_MUST_NOT_BE_SENT'));
  assert.ok(translated.includes('[Homepage](https://example.com)'));
  assert.equal(translated.length, md.length, 'no characters dropped or reordered');
  // No bridge: every prose chunk keeps its original text, so progress counts chunks that were kept.
  assert.ok(progress.length > 0, 'chunk progress is reported for each prose chunk');
  assert.equal(progress[progress.length - 1][0], progress[0][1], 'final progress equals total');
});

// ── Progressive README translation (issues 1-4 of the localisation rework) ─────────────────────────
group('readme localisation');
function echoTranslation() {
  const seen = [];
  Core.net.fetchImpl = async (url) => {
    const raw = String(url);
    if (raw.indexOf('translate.googleapis.com') >= 0) {
      const q = decodeURIComponent(raw.slice(raw.indexOf('&q=') + 3));
      seen.push(q);
      return { ok: true, status: 200, json: async () => [[[q, 'en']]] };
    }
    throw new Error('unexpected request: ' + raw);
  };
  return seen;
}
await test('block splitter: rejoining blocks reproduces the source byte for byte', () => {
  const md = 'a\n\n```js\nx\n\ny\n```\n\nb\n';
  const blocks = Core.splitReadmeBlocks(md);
  assert.equal(blocks.join(''), md);
  assert.equal(blocks.length, 3, 'blank line inside a code fence must not split the block');
});
await test('glossary lock: GitHub terms collapse into one fixed Chinese form', () => {
  const locked = Core.glossaryLock('Pull requests and issues, forks, stars, releases are here.');
  assert.equal(/pull requests|issues|forks|stars|releases/i.test(locked.text), false, 'terms are hidden from the engine');
  assert.equal(Core.glossaryUnlock(locked.text, locked.terms), '拉取请求 and 议题, 复刻, 星标, 发行版 are here.');
});
await test('glossary unlock tolerates engine-added spaces and unknown tokens', () => {
  assert.equal(Core.glossaryUnlock('[[ T0 ]] 和 [[T9]]', ['拉取请求']), '拉取请求 和 [[T9]]');
});
await test('block cache key is content addressed per repository', () => {
  assert.equal(Core.readmeBlockCacheKey('a/b', 'hello'), Core.readmeBlockCacheKey('a/b', 'hello'));
  assert.notEqual(Core.readmeBlockCacheKey('a/b', 'hello'), Core.readmeBlockCacheKey('a/b', 'hello!'));
  assert.notEqual(Core.readmeBlockCacheKey('a/b', 'hello'), Core.readmeBlockCacheKey('c/d', 'hello'));
  assert.match(Core.readmeBlockCacheKey('a/b', 'x'), /^blk:a\/b:/);
});
await test('progressive translation: first screen first, code untouched, partials reported', async () => {
  resetNetwork(); Core.resetTranslation();
  const sent = echoTranslation();
  const md = '# Project title\n\nFirst paragraph about a notebook app.\n\n```js\nconsole.log(1);\n```\n\nSecond paragraph about a music player.';
  const seen = [];
  const out = await Core.translateBlocks(md, {
    repoId: 'acme/demo',
    onBlock: (i, text, done, total, partial) => seen.push({ i, done, total, partial })
  });
  assert.ok(sent.every(q => q.indexOf('console.log') < 0), 'fenced code is never sent to the engine');
  assert.equal(seen.length, 3, 'three prose blocks translated');
  assert.equal(seen[0].total, 3);
  assert.equal(seen[seen.length - 1].done, 3, 'progress reaches the total');
  assert.equal(out, md, 'echo engine plus block split keeps every character');
  const firstPartial = seen[0].partial;
  assert.ok(firstPartial.indexOf('console.log(1)') >= 0, 'code returns verbatim even in the first partial');

  const before = sent.length;
  const again = await Core.translateBlocks(md, { repoId: 'acme/demo' });
  assert.equal(again, out);
  assert.equal(sent.length, before, 'second pass is served from the block cache');
});
await test('repository Chinese README wins without machine translation', async () => {
  resetNetwork(); Core.resetTranslation();
  const urls = [];
  Core.net.fetchImpl = async (url) => {
    const raw = String(url);
    urls.push(raw);
    if (raw.endsWith('/README.zh-CN.md')) return { ok: true, status: 200, text: async () => '# 中文说明', json: async () => ({}) };
    return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
  };
  const zh = await Core.fetchChineseReadme({ owner: 'acme', repo: 'demo', version: 'main' });
  assert.equal(zh, '# 中文说明');
  // 4 个最可能的文件名并行探；国家标准写法 README_CN.md 排在最前（实测命中率最高）。
  assert.equal(urls.length, 6, 'probes the six most likely filenames');
  assert.match(urls[0], /\/README_CN\.md$/, 'README_CN.md is tried first');
  assert.ok(urls.some((u) => /\/README\.zh-CN\.md$/.test(u)), 'the canonical zh-CN filename is probed too');
});
await test('no Chinese README: probe settles as null and stays cache-friendly', async () => {
  resetNetwork();
  Core.net.fetchImpl = async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) });
  assert.equal(await Core.fetchChineseReadme({ owner: 'acme', repo: 'demo', version: 'main' }), null);
});
await test('blocked raw host is hedged by a mirror instead of costing a full timeout', async () => {
  resetNetwork(); Core.resetTranslation();
  const urls = [];
  Core.net.readmeMs = 6000;
  Core.net.fetchImpl = async (url) => {
    const raw = String(url);
    urls.push(raw);
    if (raw.indexOf('https://raw.githubusercontent.com/') === 0) {
      // 模拟被墙：主源要 5 秒才失败
      await sleep(5000);
      throw new Error('blocked');
    }
    return { ok: true, status: 200, text: async () => '# Mirrored readme' };
  };
  const started = Date.now();
  const text = await Core.fetchReadmeDocument({ owner: 'acme', repo: 'demo', version: 'main' });
  const spent = Date.now() - started;
  assert.equal(text, '# Mirrored readme');
  assert.ok(spent < 3000, 'mirror answers while the raw source is still hanging, took ' + spent + 'ms');
  assert.ok(urls.length >= 2, 'a mirror was actually used');
});
await test('Chinese README probe gives up within its own budget', async () => {
  resetNetwork();
  Core.net.chineseReadmeMs = 250;
  Core.net.fetchImpl = async () => { await sleep(4000); return { ok: true, status: 200, text: async () => '# 晚到的中文' }; };
  const started = Date.now();
  assert.equal(await Core.fetchChineseReadme({ owner: 'acme', repo: 'demo', version: 'main' }), null);
  assert.ok(Date.now() - started < 1500, 'probe returns null instead of hanging the detail page');
  Core.net.chineseReadmeMs = 3000;
});
await test('one online failure trips the channel instead of timing out on every block', async () => {  resetNetwork(); Core.resetTranslation();
  let calls = 0;
  Core.net.fetchImpl = async () => { calls += 1; throw new Error('endpoint blocked'); };
  const md = '# A\n\nOne para.\n\nTwo para.\n\nThree para.\n\nFour para.\n\nFive para.';
  await Core.translateBlocks(md, { repoId: 'x/y' });
  assert.ok(calls > 0, 'online channel is tried once');
  assert.ok(calls <= Core.TRANSLATE_CONCURRENCY * 2, 'at most one round of lanes pays the timeout, got ' + calls);
  assert.ok(Core.translation.onlineDownUntil > 0, 'channel is marked down for a while');
});

// ── Native bridge: on-device offline engine only, no remote fallback ────────────────────────────────
group('native bridge');
function fakeBridge(reply) {
  const delivered = [];
  sandbox.__STAR_BRIDGE__ = true;
  sandbox.webkit = { messageHandlers: { starTranslate: { postMessage: (msg) => {
    delivered.push(msg);
    setTimeout(() => reply(msg), 5);
  } } } };
  return delivered;
}
function dropBridge() { delete sandbox.__STAR_BRIDGE__; delete sandbox.webkit; }
function resetBridgeState() {
  dropBridge();
  Core.translation.offline = 'unknown';
  Core.translation.engine = 'none';
  Core.translation.onPrepared = null;
}

await test('online unreachable falls back to the offline engine', async () => {
  resetNetwork(); resetBridgeState();
  const calls = networkCalls();
  const sent = fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: true, text: '离线:' + msg.text, engine: 'apple' }));
  assert.equal(await Core.translatePlain('Hello world'), '离线:Hello world');
  assert.ok(calls.length >= 1, 'online channel attempted before falling back');
  assert.equal(sent[0].action, 'translate');
  assert.equal(Core.translation.engine, 'apple');
  dropBridge();
});

await test('online answers directly without touching the offline bridge', async () => {
  resetNetwork(); resetBridgeState();
  Core.net.fetchImpl = async () => googleResponse('你好，世界');
  const sent = fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: true, text: '离线:' + msg.text, engine: 'apple' }));
  assert.equal(await Core.translatePlain('Hello world'), '你好，世界');
  assert.equal(sent.length, 0, 'offline bridge not contacted when online answers');
  assert.equal(Core.translation.engine, 'google');
  dropBridge();
});

await test('both channels fail keeps the original text', async () => {
  resetNetwork(); resetBridgeState();
  const calls = networkCalls();
  fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: false, text: '', engine: 'none' }));
  assert.equal(await Core.translatePlain('Fallback text'), null);
  assert.ok(calls.length >= 1, 'online channel attempted first');
  dropBridge();
});

await test('chunk failure keeps the original chunk', async () => {
  resetNetwork(); resetBridgeState();
  networkCalls();
  fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: false, text: '', engine: 'none' }));
  const chunk = 'Some English chunk that the offline pack cannot handle.';
  assert.equal(await Core.translateChunk(chunk), chunk);
  dropBridge();
});

await test('language-pack download posts a prepare command and reports the state', async () => {
  resetNetwork(); resetBridgeState();
  const sent = fakeBridge(() => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'prepared', ok: true, state: 'installed' }));
  assert.equal(await Core.prepareOfflinePack(), true);
  assert.equal(sent[0].action, 'prepare');
  assert.equal(Core.translation.offline, 'installed');
  dropBridge();
});

await test('result reply carries the offline pack state into the page', async () => {
  resetNetwork(); resetBridgeState();
  fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: false, text: '', engine: 'none', state: 'needs-download' }));
  const out = await Core.translatePlain('State sync text');
  assert.equal(out, null);
  assert.equal(Core.translation.offline, 'needs-download');
  dropBridge();
});

await test('needs-download failure flags the pack as missing instead of spinning', async () => {
  resetNetwork(); resetBridgeState();
  fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: false, text: '', engine: 'none', state: 'needs-download' }));
  const out = await Core.translatePlain('Missing pack flag text');
  assert.equal(out, null);
  assert.equal(Core.translation.packMissing, true);
  assert.equal(Core.translation.lastState, 'needs-download');
  dropBridge();
});

await test('README translation stops and keeps original text when the pack is missing', async () => {
  resetNetwork(); resetBridgeState();
  const sent = fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: false, text: '', engine: 'none', state: 'needs-download' }));
  const md = '# Title\n\nA short prose paragraph that the offline pack cannot handle.\n';
  const translated = await Core.translateMarkdown(md, () => {});
  assert.equal(translated, md, 'original markdown preserved on pack-missing');
  assert.equal(Core.translation.packMissing, true);
  // A pack-missing result must not be cached: retrying after download should hit the engine again.
  assert.equal(Core.translation.cache['markdown:' + md], undefined);
  dropBridge();
});

await test('state probe resolves immediately without a bridge', async () => {
  resetNetwork(); resetBridgeState();
  Core.translation.offline = 'unsupported';
  assert.equal(await Core.refreshTranslationState(), 'unsupported');
});

await test('translations persist to ss-tr-cache for the next launch', async () => {
  resetNetwork(); resetBridgeState();
  const store = new Map();
  sandbox.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); },
    clear: () => store.clear()
  };
  fakeBridge(msg => sandbox.__STAR_NATIVE_TRANSLATION__({ type: 'result', id: msg.id, ok: true, text: '离线:Persist me', engine: 'apple' }));
  await Core.translatePlain('Persist me');
  await sleep(520);
  const raw = store.get('ss-tr-cache');
  assert.ok(raw, 'cache key written');
  assert.ok(String(raw).includes('Persist me'));
  delete sandbox.localStorage;
});

// ── Markdown ─────────────────────────────────────────────────────────────────────────────────────
group('markdown');
await test('headings, lists, bold, links, inline code, fenced code and tables render', () => {
  const md = '# Title\n\nIntro **bold** and `x = 1` plus [site](https://example.com/a?b=1&c=2).\n\n- first\n- second\n\n1. one\n2. two\n\n```js\nconst tag = "<div>";\n```\n\n| Name | Value |\n| --- | --- |\n| A | 1 |\n\n> quoted\n\n[relative](docs/guide.md)';
  const html = Core.renderMarkdown(md, { base: 'https://github.com/acme/demo/blob/main/' });
  assert.ok(html.includes('<h1>Title</h1>'));
  assert.ok(html.includes('<strong>bold</strong>'));
  assert.ok(html.includes('<code>x = 1</code>'));
  assert.ok(html.includes('href="https://example.com/a?b=1&amp;c=2"'));
  assert.ok(html.includes('<ul><li>first</li><li>second</li></ul>'));
  assert.ok(html.includes('<ol><li>one</li><li>two</li></ol>'));
  assert.ok(html.includes('<pre class="st-code"><code class="lang-js">const tag = &quot;&lt;div&gt;&quot;;</code></pre>'));
  assert.ok(html.includes('<table>') && html.includes('<th>Name</th>') && html.includes('<td>1</td>'));
  assert.ok(html.includes('<blockquote>quoted</blockquote>'));
  assert.ok(html.includes('href="https://github.com/acme/demo/blob/main/docs/guide.md"'));
});
await test('raw HTML cannot inject script and common README HTML is softened', () => {
  const malicious = '<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>\n\n<iframe src="https://evil.example"></iframe>';
  const html = Core.renderMarkdown(malicious, {});
  assert.ok(!html.includes('<script>') && !html.includes('<iframe') && !html.includes('onerror'));
  const readme = '<div align="center">\n<img src="./src-tauri/icons/icon.png" alt="Clash" width="128" />\n<br>Continuation of <a href="https://github.com/zzzgydi/clash-verge">Clash Verge</a>\n</div>\n\n## Install\n\nUse it.';
  const out = Core.renderMarkdown(readme, { base: 'https://github.com/a/b/blob/main/' });
  assert.ok(!out.includes('&lt;div') && !out.includes('&lt;img') && !out.includes('&lt;a'));
  assert.ok(out.includes('Clash') && out.includes('<a href="https://github.com/zzzgydi/clash-verge"'));
  assert.ok(out.includes('<h2>Install</h2>') && out.includes('<p>Use it.</p>'));
});
await test('javascript: and data: links are neutralised', () => {
  const html = Core.renderMarkdown('[bad](javascript:alert(1)) and [also](data:text/html,evil) and ![x](data:image/png;base64,AAAA)', { base: 'https://github.com/a/b/blob/main/' });
  assert.ok(!/href="\s*javascript:/i.test(html)); assert.ok(!/href="data:/i.test(html)); assert.ok(!/<img[^>]+src="data:/i.test(html));
});

// ── Install detection / reports ──────────────────────────────────────────────────────────────────
group('install detection');
await test('platformOfAsset recognises extensions and keyword names', () => {
  const cases = {
    'App.ipa': 'ios', 'APP.TIPA': 'ios', 'app-release.apk': 'android', 'bundle.aab': 'android',
    'Tool.dmg': 'macos', 'Tool.pkg': 'macos', 'setup.exe': 'windows', 'setup.msix': 'windows', 'data.msi': 'windows',
    'Tool.AppImage': 'linux', 'tool_amd64.deb': 'linux', 'tool.rpm': 'linux', 'tool.flatpak': 'linux', 'tool.snap': 'linux',
    'myapp-ios-1.2.zip': 'ios', 'App-Android-universal.zip': 'android', 'MyTool-macos-arm64.zip': 'macos',
    'tool-win64.zip': 'windows', 'tool-linux-x64.tar.gz': 'linux', 'random-source.tar.gz': null, 'notes.txt': null,
    'MyApp-iPhone-release.ipa': 'ios'
  };
  for (const [name, expected] of Object.entries(cases)) assert.equal(Core.platformOfAsset(name), expected, name);
});
await test('asset grouping keeps platform order, caps handled by UI, and archives separate', () => {
  const assets = [
    ['App.ipa', 10, 'ios'], ['App.tipa', 11, 'ios'], ['App.apk', 20, 'android'], ['App.aab', 21, 'android'],
    ['App.dmg', 30, 'macos'], ['App.pkg', 31, 'macos'], ['App.exe', 40, 'windows'], ['App.msi', 41, 'windows'], ['App.msix', 42, 'windows'],
    ['App.AppImage', 50, 'linux'], ['App.deb', 51, 'linux'], ['App.rpm', 52, 'linux'], ['App.flatpak', 53, 'linux'], ['App.snap', 54, 'linux'],
    ['App-iOS.zip', 60, 'archive'], ['random.zip', 61, 'none']
  ].map(([name, size]) => ({ name, size, browser_download_url: 'https://github.com/acme/app/releases/download/v1/' + name }));
  const grouped = Core.groupReleaseAssets(assets);
  assert.deepEqual(Object.keys(grouped.groups), ['ios', 'android', 'macos', 'windows', 'linux']);
  assert.equal(grouped.groups.ios.length, 2); assert.equal(grouped.groups.android.length, 2);
  assert.equal(grouped.groups.macos.length, 2); assert.equal(grouped.groups.windows.length, 3); assert.equal(grouped.groups.linux.length, 5);
  assert.equal(grouped.groups.linux[0].sizeLabel, '50 B');
  assert.deepEqual(grouped.archives.map(a => a.name), ['App-iOS.zip']);
});

// ── In-app update detection ─────────────────────────────────────────────────────
group('update detection');
await test('SemVer parses tags and compares higher/equal/lower', () => {
  const parsed = Core.parseSemVer('v1.1.0');
  assert.equal(parsed.valid, true);
  assert.equal(parsed.major, 1); assert.equal(parsed.minor, 1); assert.equal(parsed.patch, 0);
  assert.equal(parsed.version, '1.1.0');
  assert.equal(Core.compareVersion(Core.parseSemVer('1.1.0'), Core.parseSemVer('1.0.3')), 1);
  assert.equal(Core.compareVersion(Core.parseSemVer('1.0.3'), Core.parseSemVer('1.1.0')), -1);
  assert.equal(Core.compareVersion(Core.parseSemVer('1.0.3'), Core.parseSemVer('1.0.3')), 0);
});
await test('higher iOS release with IPA is detected and iOS asset matched', () => {
  const release = {
    tag_name: 'v1.1.0', name: '1.1.0', prerelease: false, draft: false,
    html_url: 'https://github.com/sudq666/StarScout/releases/tag/v1.1.0',
    body: '### 新功能\n- 应用内更新提醒',
    assets: [
      { name: 'StarScout-iOS.ipa', size: 2600000, browser_download_url: 'https://github.com/sudq666/StarScout/releases/download/v1.1.0/StarScout-iOS.ipa' },
      { name: 'StarScout-Android.apk', size: 3000000, browser_download_url: 'https://github.com/sudq666/StarScout/releases/download/v1.1.0/StarScout-Android.apk' }
    ]
  };
  const res = Core.buildUpdateResult(release, { version: '1.0.3', build: 3 }, 'ios');
  assert.equal(res.hasUpdate, true);
  assert.equal(res.latestVersion, '1.1.0');
  assert.equal(res.asset.name, 'StarScout-iOS.ipa');
  assert.match(res.asset.url, /StarScout-iOS\.ipa$/);
  assert.equal(res.releaseUrl, release.html_url);
  assert.ok(res.body.includes('应用内更新提醒'));
});
await test('draft and prerelease releases are skipped', () => {
  const base = { tag_name: 'v9.9.0', prerelease: false, draft: false, assets: [] };
  assert.equal(Core.buildUpdateResult(Object.assign({}, base, { draft: true }), { version: '1.0.3' }, 'ios').hasUpdate, false);
  assert.equal(Core.buildUpdateResult(Object.assign({}, base, { prerelease: true }), { version: '1.0.3' }, 'ios').hasUpdate, false);
});
await test('same or older version is not reported as an update', () => {
  const same = { tag_name: 'v1.0.3', prerelease: false, draft: false, assets: [] };
  assert.equal(Core.buildUpdateResult(same, { version: '1.0.3', build: 3 }, 'ios').reason, 'latest');
  const older = { tag_name: 'v1.0.2', prerelease: false, draft: false, assets: [] };
  assert.equal(Core.buildUpdateResult(older, { version: '1.0.3', build: 3 }, 'ios').hasUpdate, false);
});
await test('android TV asset wins for androidtv and generic apk for android', () => {
  const assets = [
    { name: 'StarScout-AndroidTV.apk', browser_download_url: 'https://x/tv.apk' },
    { name: 'StarScout-Android.apk', browser_download_url: 'https://x/phone.apk' }
  ];
  assert.equal(Core.matchAssetForPlatform(assets, 'androidtv').name, 'StarScout-AndroidTV.apk');
  assert.equal(Core.matchAssetForPlatform(assets, 'android').name, 'StarScout-Android.apk');
  assert.equal(Core.matchAssetForPlatform([{ name: 'StarScout-iOS.ipa', browser_download_url: 'https://x/i.ipa' }], 'android'), null);
});
await test('runtimePlatform prefers explicit shell marker, then native flag, then UA', () => {
  sandbox.__STAR_SHELL_PLATFORM__ = 'android';
  sandbox.__STAR_NATIVE__ = true;
  assert.equal(Core.runtimePlatform(), 'android');
  sandbox.__STAR_SHELL_PLATFORM__ = 'ios';
  assert.equal(Core.runtimePlatform(), 'ios');
  sandbox.__STAR_SHELL_PLATFORM__ = undefined;
  assert.equal(Core.runtimePlatform(), 'ios'); // native shell flag defaults to ios
  sandbox.__STAR_NATIVE__ = false;
  sandbox.navigator = { userAgent: 'Mozilla/5.0 (Linux; Android 14; HONOR)' };
  assert.equal(Core.runtimePlatform(), 'android');
  delete sandbox.navigator;
  sandbox.__STAR_NATIVE__ = undefined;
  sandbox.__STAR_SHELL_PLATFORM__ = undefined;
});
await test('versioned asset names (platform first) still match by extension and keyword', () => {
  const assets = [
    { name: 'StarScout-iOS-1.1.2.ipa', size: 2654552, browser_download_url: 'https://github.com/sudq666/StarScout/releases/download/v1.1.2/StarScout-iOS-1.1.2.ipa' },
    { name: 'StarScout-Android-1.1.2.apk', size: 3000000, browser_download_url: 'https://github.com/sudq666/StarScout/releases/download/v1.1.2/StarScout-Android-1.1.2.apk' },
    { name: 'StarScout-AndroidTV-1.1.2.apk', size: 3100000, browser_download_url: 'https://github.com/sudq666/StarScout/releases/download/v1.1.2/StarScout-AndroidTV-1.1.2.apk' }
  ];
  const ios = Core.matchAssetForPlatform(assets, 'ios');
  assert.equal(ios.name, 'StarScout-iOS-1.1.2.ipa');
  assert.match(ios.url, /StarScout-iOS-1\.1\.2\.ipa$/);
  assert.equal(Core.matchAssetForPlatform(assets, 'android').name, 'StarScout-Android-1.1.2.apk');
  assert.equal(Core.matchAssetForPlatform(assets, 'androidtv').name, 'StarScout-AndroidTV-1.1.2.apk');
});
await test('checkForUpdate fetches the latest self release and reports the update', async () => {
  resetNetwork();
  Core.net.fetchImpl = async () => jsonResponse({
    tag_name: 'v1.1.0', prerelease: false, draft: false,
    html_url: 'https://github.com/sudq666/StarScout/releases/tag/v1.1.0', body: '修复',
    assets: [{ name: 'StarScout-iOS.ipa', browser_download_url: 'https://x/i.ipa' }]
  });
  const res = await Core.checkForUpdate({ installed: { version: '1.0.3', build: 3 }, platform: 'ios' });
  assert.equal(res.hasUpdate, true);
  assert.equal(res.asset.name, 'StarScout-iOS.ipa');
});
await test('install hints detect all listed channels', () => {
  const cases = [
    ['Get it on TestFlight', 'testflight'], ['Download on the App Store', 'appstore'], ['Use AltStore for sideloading', 'altstore'], ['Install through TrollStore', 'trollstore'],
    ['越狱源 Cydia / Sileo repo', 'jailbreak'], ['Available on Google Play', 'googleplay'], ['Get it on F-Droid', 'fdroid'], ['Available in Microsoft Store', 'msstore'],
    ['brew install demo (Homebrew)', 'homebrew'], ['Install from Flathub', 'flathub']
  ];
  for (const [text, expected] of cases) assert.ok(Core.collectInstallSignals(text).some(h => h.id === expected), expected);
});
await test('full report: platforms, archive, hints and filtered links', () => {
  const releases = [{ tag_name: 'v2.0', assets: [
    { name: 'Demo.ipa', size: 2048, browser_download_url: 'https://github.com/acme/demo/releases/download/v2.0/Demo.ipa' },
    { name: 'Demo-Android.apk', size: 4096, browser_download_url: 'https://github.com/acme/demo/releases/download/v2.0/Demo-Android.apk' },
    { name: 'Demo-iOS.zip', size: 1024, browser_download_url: 'https://github.com/acme/demo/releases/download/v2.0/Demo-iOS.zip' }
  ], body: 'Also on TestFlight.' }];
  const readme = 'Get it on [App Store](https://apps.apple.com/us/app/demo/id123) or [Google Play](https://play.google.com/store/apps/details?id=x). Source: https://github.com/other/repo and https://example.com';
  const report = Core.buildInstallReport(releases, readme, '');
  assert.deepEqual(report.platforms.ios.map(x => x.name), ['Demo.ipa']);
  assert.deepEqual(report.platforms.android.map(x => x.name), ['Demo-Android.apk']);
  assert.deepEqual(report.archives.map(x => x.name), ['Demo-iOS.zip']);
  assert.equal(report.hasIpa, true); assert.equal(report.packageCount, 2);
  assert.deepEqual(report.hints.map(h => h.id), ['testflight', 'appstore', 'googleplay']);
  assert.deepEqual(report.links.map(l => l.url), ['https://apps.apple.com/us/app/demo/id123', 'https://play.google.com/store/apps/details?id=x']);
  assert.equal(report.links[0].display, 'apps.apple.com/us/app/demo/id123');
});
await test('no packages and no hints yields empty report', () => {
  const report = Core.buildInstallReport([{ tag_name: 'v1', assets: [{ name: 'source.tar.gz', size: 10, browser_download_url: 'https://x/y' }], body: 'Bug fixes only' }], '# Readme\n\nJust text.', 'desc');
  assert.equal(report.packageCount, 0); assert.equal(report.archives.length, 0); assert.equal(report.hints.length, 0); assert.equal(report.hasIpa, false);
});
await test('iOS archive alone is not counted as an installable IPA', () => {
  const report = Core.buildInstallReport([{ tag_name: 'v1', assets: [{ name: 'Demo-iOS.zip', size: 100, browser_download_url: 'https://x/ios.zip' }] }], '', '');
  assert.equal(report.hasIpa, false); assert.equal(report.packageCount, 0); assert.equal(report.archives.length, 1);
});

// ── Favorites, recent, storage restoration ───────────────────────────────────────────────────────
group('persistence');
await test('favorites export → import round trip', () => {
  const exported = Core.serializeFavorites(['acme/demo', 'acme/demo', 'owner/repo', 'invalid', { id: 'x/y' }]);
  assert.equal(exported, '["acme/demo","owner/repo","x/y"]');
  const parsed = Core.parseFavorites(exported);
  assert.equal(parsed.ok, true); assert.deepEqual(parsed.ids, ['acme/demo', 'owner/repo', 'x/y']);
});
await test('favorites import rejects junk and accepts wrapped objects', () => {
  assert.equal(Core.parseFavorites('').ok, false);
  assert.equal(Core.parseFavorites('{broken').error, 'JSON 格式无效');
  assert.equal(Core.parseFavorites('[1,2,3]').ok, false);
  assert.equal(Core.parseFavorites('{"not":"a list"}').ok, false);
  assert.deepEqual(Core.parseFavorites('{"favorites":["a/b",{"id":"c/d"},"c/d","bad"]}').ids, ['a/b', 'c/d']);
});
await test('recent list moves duplicates to front and caps length', () => {
  const a = { id: 'a/one' }, b = { id: 'b/two' }, c = { id: 'c/three' };
  let list = Core.pushRecent([], a); assert.deepEqual(list.map(x => x.id), ['a/one']);
  list = Core.pushRecent(list, b); assert.deepEqual(list.map(x => x.id), ['b/two', 'a/one']);
  list = Core.pushRecent(list, a); assert.deepEqual(list.map(x => x.id), ['a/one', 'b/two']);
  list = Core.pushRecent(list, a); assert.equal(list.length, 2, 'no duplicate');
  list = Core.pushRecent(list, c, 2); assert.deepEqual(list.map(x => x.id), ['c/three', 'a/one']);
});
await test('restoreMemory reads a complete legacy 1.0.3 localStorage snapshot', () => {
  const legacy = {
    'ss-theme': 'light', 'ss-accent': 'purple', 'ss-font': 'large', 'ss-layout': 'grid', 'ss-autoreadme': '0', 'ss-autocheckfav': '1', 'ss-onboarded': '1',
    'ss-favs': JSON.stringify(['clashbk/clash', 'morluto/rea', 'clashbk/clash', 'bad entry']),
    'ss-seen': JSON.stringify({ 'morluto/rea': 1797778085174 }),
    'ss-recent': JSON.stringify([{ id: 'morluto/rea', owner: 'morluto', repo: 'rea', name: 'rea', stars: 505330, category: 'ai', desc: 'Reverse engineer anything' }]),
    'ss-tags': JSON.stringify({ seen: { 'morluto/rea': 'rea-agents-7.2.0' }, latest: { 'morluto/rea': 'rea-agents-7.3.0' } }),
    'ss-ipa-res': JSON.stringify({ 'morluto/rea': false }), 'ss-rel-count': JSON.stringify({ 'morluto/rea': 20 }),
    'ss-releases-cache': JSON.stringify({ 'morluto/rea': [{ tag_name: 'rea-agents-7.2.0', assets: [] }] }),
    'ss-readme-cache': JSON.stringify({ 'morluto/rea': '# REA\n\nREADME text' }),
    'ss-search-stats': JSON.stringify({ total: 1, items: [{ q: 'clash', count: 1, ts: 1797777934867 }] }),
    'ss-searched': JSON.stringify(['clash']), 'ss-mirror': JSON.stringify('https://mirror.example/')
  };
  const mem = Core.restoreMemory(legacy);
  assert.equal(mem.theme, 'light'); assert.equal(mem.accent, 'purple'); assert.equal(mem.font, 'large'); assert.equal(mem.layout, 'grid');
  assert.equal(mem.autoReadme, false); assert.equal(mem.autoCheckFavorites, true); assert.equal(mem.onboarded, true);
  assert.deepEqual(mem.favorites, ['clashbk/clash', 'morluto/rea']);
  assert.equal(mem.recent[0].id, 'morluto/rea'); assert.equal(mem.recent[0].stars, 505330);
  assert.equal(mem.seen['morluto/rea'], 1797778085174);
  assert.equal(mem.tags.seen['morluto/rea'], 'rea-agents-7.2.0'); assert.equal(mem.tags.latest['morluto/rea'], 'rea-agents-7.3.0');
  assert.equal(mem.ipaResults['morluto/rea'], false); assert.equal(mem.releaseCounts['morluto/rea'], 20);
  assert.equal(mem.releasesCache['morluto/rea'][0].tag_name, 'rea-agents-7.2.0');
  assert.equal(mem.readmeCache['morluto/rea'], '# REA\n\nREADME text');
  assert.equal(mem.searchStats.total, 1); assert.equal(mem.searchStats.items[0].q, 'clash'); assert.deepEqual(mem.searched, ['clash']);
  assert.equal(mem.mirror, 'https://mirror.example/');
});
await test('restoreMemory defaults and corrupt values are safe', () => {
  const mem = Core.restoreMemory({ 'ss-favs': '{not json', 'ss-recent': 'oops', 'ss-tags': '[]', 'ss-releases-cache': 'null', 'ss-search-stats': '{"total":"x","items":"bad"}', 'ss-accent': 'lime', 'ss-font': 'huge', 'ss-mirror': '' });
  assert.equal(mem.theme, 'dark'); assert.equal(mem.accent, 'blue'); assert.equal(mem.font, 'normal'); assert.equal(mem.layout, 'list');
  assert.equal(mem.autoReadme, true); assert.equal(mem.autoCheckFavorites, false); assert.equal(mem.onboarded, false);
  assert.deepEqual(mem.favorites, []); assert.deepEqual(mem.recent, []); assert.deepEqual(mem.tags, { seen: {}, latest: {} });
  assert.deepEqual(mem.releasesCache, {}); assert.equal(mem.searchStats.total, 0); assert.deepEqual(mem.searchStats.items, []);
  assert.equal(mem.mirror, '');
});

// ── Discover feed paging ─────────────────────────────────────────────────────────────────────────
group('discover feed');
await test('launch greeting holds three seconds and the feed page is 30', () => {
  assert.equal(Core.WELCOME_HOLD_MS, 3000);
  assert.equal(Core.FEED_PAGE_SIZE, 30);
});
const gameRow = (id, stars, pushedHours, createdHours) => ({ id, name: id.split('/')[1], category: 'games', stars, updatedHours: pushedHours, createdHours });
// The 1.0.5 report: the chip counted 16 games but paging could only ever reach 7 of them.
const GAME_POOL = [];
for (let i = 0; i < 7; i += 1) GAME_POOL.push(gameRow('game/playable-' + i, 1000 - i, 10 + i, 100 + i));
for (let i = 0; i < 9; i += 1) GAME_POOL.push(gameRow('game/tool-' + i, 49 - i, 20 + i, 200 + i));

await test('counter and cards come from the same pool: 16 rows in, 7 reachable, no phantom "共 16"', () => {
  assert.equal(GAME_POOL.length, 16);
  const reachable = Core.feedSelect(GAME_POOL, 'hot', { starFloor: 50, category: 'games' });
  assert.equal(reachable.length, 7, 'rows under 50 stars are not part of the feed');
  const view = Core.feedWindow(reachable, Core.FEED_PAGE_SIZE);
  assert.equal(view.total, 7);
  assert.equal(view.apps.length, 7);
  assert.equal(view.shown, 7);
  assert.equal(view.hasMore, false, 'a 7-card category is one screenful, not a dead "load more"');
});
await test('category chip narrows the counted universe, not just the painted cards', () => {
  const mixed = GAME_POOL.concat([
    { id: 'tool/rsync', name: 'rsync', category: 'tools', stars: 5000, updatedHours: 3, createdHours: 50 },
    { id: 'tool/ripgrep', name: 'ripgrep', category: 'tools', stars: 4000, updatedHours: 4, createdHours: 60 }
  ]);
  const gamesOnly = Core.feedWindow(Core.feedSelect(mixed, 'hot', { starFloor: 50, category: 'games' }), 30);
  const allCats = Core.feedWindow(Core.feedSelect(mixed, 'hot', { starFloor: 50, category: 'all' }), 30);
  assert.equal(gamesOnly.total, 7);
  assert.equal(allCats.total, 9);
  assert.ok(gamesOnly.total < allCats.total);
});
await test('every counted card is reachable: paging ends exactly at total with hasMore=false', () => {
  const big = [];
  for (let i = 0; i < 337; i += 1) big.push(gameRow('repo/app-' + i, 5000 - i, i, i + 1));
  let view = Core.feedWindow(big, 0);
  assert.equal(view.total, 337);
  assert.equal(view.shown, Core.FEED_PAGE_SIZE);
  assert.equal(view.hasMore, true);
  let guard = 0;
  const seen = new Set(view.apps.map(a => a.id));
  while (view.hasMore && guard < 500) {
    view = Core.feedWindow(big, view.shown + Core.FEED_PAGE_SIZE);
    view.apps.forEach(a => seen.add(a.id));
    guard += 1;
  }
  assert.equal(view.shown, 337);
  assert.equal(view.hasMore, false, 'the button disappears the moment the last card is out');
  assert.equal(seen.size, 337, 'no card is skipped or repeated on the way down');
  assert.ok(guard > 1 && guard < 20, 'paging takes a sane number of taps, got ' + guard);
});
await test('a second tap after the end changes nothing (no button ⇒ no dead click)', () => {
  const view = Core.feedWindow(GAME_POOL.slice(0, 7), Core.FEED_PAGE_SIZE);
  assert.equal(view.hasMore, false);
  const again = Core.feedWindow(GAME_POOL.slice(0, 7), view.shown + Core.FEED_PAGE_SIZE);
  assert.equal(again.shown, view.shown);
  assert.equal(again.hasMore, false);
});
await test('duplicate ids differing only in case are counted once', () => {
  const dupes = [
    { id: 'Acme/App', name: 'app', category: 'games', stars: 900, updatedHours: 1, createdHours: 1 },
    { id: 'acme/app', name: 'app', category: 'games', stars: 900, updatedHours: 1, createdHours: 1 }
  ];
  assert.equal(Core.feedWindow(dupes, 30).total, 1);
});
await test('fresh sorts by creation date with undated rows sunk to the bottom', () => {
  const rows = [
    { id: 'a/old', name: 'old', stars: 9000, createdHours: 900, updatedHours: 1 },
    { id: 'a/new', name: 'new', stars: 60, createdHours: 2, updatedHours: 800 },
    { id: 'a/nodate', name: 'nodate', stars: 5000, updatedHours: 2 }
  ];
  const order = Core.feedSelect(rows, 'fresh').map(a => a.id);
  assert.deepEqual(order, ['a/new', 'a/old', 'a/nodate']);
});
await test('updated sorts by push time and differs from fresh', () => {
  const rows = [
    { id: 'a/old', name: 'old', stars: 9000, createdHours: 900, updatedHours: 1 },
    { id: 'a/new', name: 'new', stars: 60, createdHours: 2, updatedHours: 800 }
  ];
  assert.deepEqual(Core.feedSelect(rows, 'updated').map(a => a.id), ['a/old', 'a/new']);
  assert.deepEqual(Core.feedSelect(rows, 'fresh').map(a => a.id), ['a/new', 'a/old']);
});
await test('starMin and windowDays narrow the same list the counter reads', () => {
  const rows = [
    { id: 'a/fresh-hi', name: 'a', stars: 900, updatedHours: 5, createdHours: 5 },
    { id: 'a/fresh-lo', name: 'b', stars: 80, updatedHours: 6, createdHours: 6 },
    { id: 'a/stale-hi', name: 'c', stars: 900, updatedHours: 2400, createdHours: 2400 }
  ];
  assert.equal(Core.feedWindow(Core.feedSelect(rows, 'hot', { starMin: 500 }), 30).total, 2);
  assert.equal(Core.feedWindow(Core.feedSelect(rows, 'hot', { windowDays: 30 }), 30).total, 2);
  assert.equal(Core.feedWindow(Core.feedSelect(rows, 'hot', { starMin: 500, windowDays: 30 }), 30).total, 1);
});

// ── GitHub 账号（可选登录）────────────────────────────────────────────────────────────────────────
group('github auth');
await test('anonymous browsing has no token and no Authorization header', () => {
  assert.equal(typeof Core.ghAuth, 'object');
  assert.equal(Core.ghAuth.token(), '');
  assert.equal(Core.ghAuth.profile(), null);
  assert.match(Core.ghAuth.tokenUrl, /settings\/tokens\/new\?scopes=read%3Auser%2Cpublic_repo/);
});
await test('login rejects a malformed token before any request', async () => {
  await assert.rejects(() => Core.ghAuth.login('short'), /令牌格式/);
  await assert.rejects(() => Core.ghAuth.login('   '), /令牌格式/);
});
await test('star helpers refuse to run while logged out', async () => {
  await assert.rejects(() => Core.ghAuth.setStar('a/b', true), /登录/);
  await assert.rejects(() => Core.ghAuth.myStarred(100), /登录/);
  assert.equal(await Core.ghAuth.starred('a/b'), false);
});
await test('logout clears the stored profile', () => {
  Core.ghAuth.logout();
  assert.equal(Core.ghAuth.profile(), null);
});

// ── Summary ──────────────────────────────────────────────────────────────────────────────────────
const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;
const report = { generatedAt: new Date().toISOString(), suite: 'StarScout 1.0.1 clean-room Node vm regression', total: results.length, passed, failed, results };
fs.writeFileSync(path.join(here, 'last-results.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('\n' + passed + ' passed, ' + failed + ' failed, ' + results.length + ' total');
process.exitCode = failed ? 1 : 0;
