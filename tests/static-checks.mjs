#!/usr/bin/env node
/*
 * Static sanity checks for the clean-room web bundle:
 * syntax is checked separately with `node --check`; here we verify ID references, brace balance,
 * local-only assets, required feature hooks and version strings. No dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, '..', 'StarScout', 'Web');
const index = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(web, 'app.js'), 'utf8');
const data = fs.readFileSync(path.join(web, 'data.js'), 'utf8');
const css = fs.readFileSync(path.join(web, 'styles.css'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(web, 'manifest.json'), 'utf8'));

const checks = [];
function check(name, condition, detail = '') { checks.push({ name, ok: !!condition, detail }); console.log((condition ? 'PASS ' : 'FAIL ') + name + (condition || !detail ? '' : ' — ' + detail)); }
function uniq(list) { return Array.from(new Set(list)); }

// 1. IDs: every id consumed by app.js must be either in index.html or created by a template in app.js.
const htmlIds = uniq(Array.from(index.matchAll(/\bid="([^"]+)"/g), m => m[1]));
const dynamicIds = uniq(Array.from(js.matchAll(/\bid="([A-Za-z][A-Za-z0-9_-]*)"/g), m => m[1]));
const referencedIds = uniq(Array.from(js.matchAll(/\bbyId\('([^']+)'\)/g), m => m[1]));
const knownIds = new Set([...htmlIds, ...dynamicIds]);
const missingIds = referencedIds.filter(id => !knownIds.has(id));
check('every byId() reference resolves to an HTML or template id', missingIds.length === 0, missingIds.join(', '));
check('dynamic template ids are unique where expected', dynamicIds.includes('ipaCheck') && dynamicIds.includes('detailHeart') && dynamicIds.includes('detailReleasesBtn'));
check('search input exists', htmlIds.includes('qInput') && htmlIds.includes('qSubmit') && htmlIds.includes('qClear'));
check('required layers exist', ['detailLayer', 'releaseLayer', 'devLayer', 'importLayer', 'updateLayer'].every(id => htmlIds.includes(id)));

// 2. Ensure legacy element IDs observed in the running 1.0.3 UI are not carried over.
const legacyIds = ['themeBtn', 'accentBtn', 'searchTopBtn', 'viewToggleBtn', 'sheetClose', 'translateBtn', 'releasesBtn', 'doubaoBtn', 'copyLinkBtn', 'shareBtn', 'relClose', 'favCheckBtn', 'searchInput', 'searchGo', 'clearSearch', 'fltRelease', 'fltIpa', 'fltSeen', 'onboardClose', 'onboardOk'];
// favCheckBtn is an intentionally specified visible-header concept? It was an observed old id; our new header deliberately uses a new id.
const collision = legacyIds.filter(id => htmlIds.includes(id) || dynamicIds.includes(id));
check('no legacy runtime element IDs were reused', collision.length === 0, collision.join(', '));

// 3. CSS brace/paren balance (after removing comments and strings).
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''");
let curly = 0, paren = 0, bracket = 0;
for (const ch of stripped) { if (ch === '{') curly++; else if (ch === '}') curly--; else if (ch === '(') paren++; else if (ch === ')') paren--; else if (ch === '[') bracket++; else if (ch === ']') bracket--; if (curly < 0 || paren < 0 || bracket < 0) break; }
check('CSS curly braces are balanced', curly === 0, 'delta ' + curly);
check('CSS parentheses are balanced', paren === 0, 'delta ' + paren);
check('CSS brackets are balanced', bracket === 0, 'delta ' + bracket);
check('CSS declares --font-scale scaling', /--font-scale\s*:/.test(css) && /calc\(16px\s*\*\s*var\(--font-scale\)\)/.test(css));
check('CSS covers dark/light and four accents', ['dark', 'light', 'blue', 'teal', 'purple', 'orange'].every(token => css.includes('data-' + (token === 'dark' || token === 'light' ? 'theme' : 'accent') + '="' + token + '"')));

// 4. Only local assets are referenced: no third-party scripts/styles/CDNs.
const scriptSrcs = Array.from(index.matchAll(/<script[^>]+src="([^"]+)"/g), m => m[1]);
const styleHrefs = Array.from(index.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g), m => m[1]);
check('only local scripts are loaded', scriptSrcs.length === 3 && /^data\.js(\?v=\d+)?$/.test(scriptSrcs[0]) && /^native\.js(\?v=\d+)?$/.test(scriptSrcs[1]) && /^app\.js(\?v=\d+)?$/.test(scriptSrcs[2]), scriptSrcs.join(', '));
check('only local stylesheet is loaded', styleHrefs.length === 1 && /^styles\.css(\?v=\d+)?$/.test(styleHrefs[0]), styleHrefs.join(', '));
check('no remote CDN or @import in CSS', !/@import|https?:\/\/[^)\s]*\.(js|css)/i.test(css));
for (const relative of ['index.html', 'styles.css', 'data.js', 'app.js', 'manifest.json', 'icons/icon-152.png', 'icons/icon-167.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png']) {
  if (!fs.existsSync(path.join(web, relative))) check('asset exists: ' + relative, false);
}
check('all manifest icons exist on disk', manifest.icons.every(icon => fs.existsSync(path.join(web, icon.src))));

// 5. Version + feature hooks required by the brief.
check('release label is 版本 1.1.5', data.includes("label: '版本 1.1.5'"));
check('no old 1.1.7 version string remains in web code', !['index.html', 'styles.css', 'data.js', 'app.js', 'manifest.json'].some(file => fs.readFileSync(path.join(web, file), 'utf8').includes('1.1.7')));
const featureHooks = ['ipaCheck', 'translate-detail', 'open-releases', 'mirror-url', 'toggle-fav', 'fav-export', 'fav-import-open', 'recentList', 'settingsMount', 'readme-load', 'toggle-readme', 'raw.githubusercontent.com', 'gh-proxy.com', 'gh.llkk.cc', 'x-safari-https://', 'doubao://', '__STAR_NATIVE__', '__STAR_BRIDGE__', 'starTranslate', 'tr-prepare', 'tr-pack-download', 'tr-pack-dismiss', 'descPackPrompt', '__STAR_NATIVE_TRANSLATION__', 'ss-tr-cache', 'clear-browse-cache', 'clear-recent', 'clear-search-history', 'check-update', 'update-open', 'update-mirror', 'update-dismiss', 'updateSheet'];
const missingHooks = featureHooks.filter(token => !(js.includes(token) || index.includes(token)));
check('all feature hooks are present', missingHooks.length === 0, missingHooks.join(', '));
check('storage contract includes all ss-* keys', ['ss-theme', 'ss-accent', 'ss-favs', 'ss-font', 'ss-layout', 'ss-autoreadme', 'ss-autocheckfav', 'ss-seen', 'ss-recent', 'ss-tags', 'ss-ipa-res', 'ss-rel-count', 'ss-platform-res', 'ss-search-stats', 'ss-releases-cache', 'ss-readme-cache', 'ss-onboarded', 'ss-mirror', 'ss-fav-lastcheck', 'ss-searched', 'ss-update-cache', 'ss-update-dismissed'].every(k => data.includes("'" + k + "'") || js.includes("'" + k + "'")));
check('browser layer contains no old-brand mention in source comments', !/komi/i.test(js + data + css + index));
// Filters are levels: the platform chips may only narrow the current pool, never inject a
// separate seed board (that is what made the old build look like a different result list).
check('platform chips narrow the pool instead of owning a board',
  !/platformOnlyBoard|seededRowsForBoard/.test(js) &&
  js.includes('var results = s.pool !== null ? currentSearchResults() : [];') &&
  js.includes('上一级 '));
check('platform verification only accepts installer files', /function installerPlatformOfAsset/.test(js) &&
  js.includes('installerPlatformOfAsset(asset &&'));

// The discover page now opens with a short greeting instead of a permanent hero block, so the
// category rail sits at the very top of the screen from the second the greeting folds away.
const discoverSection = (index.match(/<section class="st-view is-on" id="viewDiscover"[\s\S]*?<\/section>/) || [''])[0];
check('discover page drops the permanent hero heading', discoverSection.length > 0 && !/st-hero/.test(discoverSection) && !/真能装/.test(index));
check('launch greeting carries the 1.0.1 tagline', js.includes('st-launch-welcome') && js.includes('发现 <em>GitHub</em> 上的优质开源应用'));
check('launch greeting folds away on its own after 3s', js.includes('WELCOME_HOLD_MS = 3000') && js.includes('setTimeout(dismissWelcome, WELCOME_HOLD_MS)'));
check('launch greeting shows on every cold start', js.includes("welcome: 'pending'") && js.includes('mountWelcome();') && !/onboardSlot\.innerHTML = runtime\.onboarded/.test(js));

check('github login is optional and never blocks browsing', js.includes("ghAuth: 'ss-gh-auth'") &&
  js.includes('Core.ghAuth = (function ()') && js.includes("if (kind === 'starred') return loadStarredDiscovery(force);"));
check('token is only attached to api.github.com, never to mirrors', js.includes("String(target).indexOf('https://api.github.com/') === 0") &&
  js.includes("headers.Authorization = 'Bearer ' + token"));
check('settings exposes login, token page and logout', js.includes('data-act="gh-login-open"') &&
  js.includes('data-act="gh-login-submit"') && js.includes('data-act="gh-logout"') && js.includes('GH_TOKEN_URL'));
check('my-star board is logged-in only', index.includes('data-kind="starred"') && index.includes('hidden>我的 Star') &&
  js.includes('btn.hidden = !signedIn'));
check('detail star action exists for signed-in users', js.includes('detailStarRowHtml') && js.includes('data-act="toggle-star"') &&
  js.includes('Core.ghAuth.setStar'));
check('time chips all mean "still shipping", never created:*', !js.includes(">= 7 ? 'created'") &&
  js.includes("return 'pushed';") && js.includes("'近 24 小时有发版'"));
check('single-search cap is spelled out in the meta line', js.includes('SEARCH_RESULT_CAP') && js.includes('已达单次上限'));
const failed = checks.filter(c => !c.ok).length;
const report = { generatedAt: new Date().toISOString(), total: checks.length, passed: checks.length - failed, failed, checks };
fs.writeFileSync(path.join(here, 'static-results.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(`\n${checks.length - failed} passed, ${failed} failed, ${checks.length} total`);
process.exitCode = failed ? 1 : 0;
