/*
 * StarScout 1.0.4 — clean-room catalogue layer.
 * This file is an original implementation written from the product brief only.
 * It contains no code or data copied from the older web layer or any upstream project.
 */
(function (globalScope) {
  'use strict';

  var RELEASE = Object.freeze({ version: '1.0.4', build: 4, label: '版本 1.0.4' });

  // Time granularity filters shared by discover and search (based on the repo's last push).
  var TIME_WINDOWS = Object.freeze([
    { key: 'all', label: '不限', days: 0 },
    { key: 'day', label: '天', days: 1 },
    { key: 'week', label: '周', days: 7 },
    { key: 'month', label: '月', days: 30 },
    { key: 'year', label: '年', days: 365 }
  ]);

  // Star tiers instead of a hard-coded cut-off, so small projects stay reachable.
  var STAR_TIERS = Object.freeze([
    { key: 'all', label: '不限', min: 0 },
    { key: '100', label: '100+', min: 100 },
    { key: '1000', label: '1k+', min: 1000 }
  ]);

  // Plain Chinese -> English search aliases. The GitHub index is English-first, so a
  // colloquial Chinese keyword alone finds very little without this bridge.
  // Concept clusters: a Chinese scope word fans out into the English words that GitHub
  // projects actually use in their name / description / topics. Each entry is
  // [中文词, ...英文关键词]. Order inside a group matters: the earlier a word is,
  // the broader it tends to be, and only the first few are spent on live requests.
  var SYNONYM_GROUPS = Object.freeze([
    ['影音', 'video', 'audio', 'media', 'player', 'music', 'stream', 'ffmpeg', 'subtitle', 'podcast'],
    ['视频', 'video', 'movie', 'film', 'stream', 'ffmpeg', 'video-player'],
    ['音频', 'audio', 'sound', 'music', 'podcast', 'equalizer'],
    ['音乐', 'music', 'audio', 'player', 'song', 'spotify'],
    ['播放器', 'player', 'video-player', 'media-player', 'mpv', 'vlc'],
    ['字幕', 'subtitle', 'subtitles', 'srt', 'caption'],
    ['弹幕', 'danmaku', 'bullet-chat', 'barrage'],
    ['剪辑', 'video-editor', 'editor', 'clip', 'cut', 'timeline', 'premiere'],
    ['录屏', 'screen-recorder', 'recorder', 'capture', 'obs', 'screen-capture'],
    ['直播', 'live', 'livestream', 'stream', 'streaming'],
    ['播客', 'podcast', 'rss', 'radio'],
    ['下载', 'download', 'downloader', 'aria2', 'magnet', 'torrent'],
    ['网盘', 'cloud-drive', 'cloud-storage', 'netdisk', 'drive', 'onedrive', 'rclone'],
    ['种子', 'torrent', 'bittorrent', 'magnet', 'tracker'],
    ['代理', 'proxy', 'vpn', 'clash', 'v2ray', 'shadowsocks', 'tunnel'],
    ['翻墙', 'vpn', 'proxy', 'clash', 'shadowsocks', 'tunnel'],
    ['笔记', 'note', 'notes', 'notebook', 'markdown', 'obsidian', 'knowledge-base'],
    ['待办', 'todo', 'task', 'gtd', 'checklist'],
    ['番茄钟', 'pomodoro', 'timer', 'focus'],
    ['日历', 'calendar', 'schedule', 'ical'],
    ['邮件', 'mail', 'email', 'imap', 'smtp', 'mail-client'],
    ['聊天', 'chat', 'chatbot', 'messaging', 'im'],
    ['阅读', 'reader', 'ebook', 'epub', 'book', 'novel'],
    ['漫画', 'comic', 'manga', 'manhwa', 'anime'],
    ['词典', 'dictionary', 'dict', 'vocabulary'],
    ['翻译', 'translate', 'translation', 'translator', 'deepl'],
    ['图片', 'image', 'photo', 'picture', 'gallery', 'viewer'],
    ['修图', 'photo-editor', 'image-editor', 'editor', 'paint', 'pixel'],
    ['截图', 'screenshot', 'snip', 'capture', 'ocr'],
    ['壁纸', 'wallpaper', 'background', 'theme'],
    ['图标', 'icon', 'icons', 'icon-pack', 'theme'],
    ['主题', 'theme', 'skin', 'dark-mode', 'colorscheme'],
    ['字体', 'font', 'typeface', 'typography'],
    ['设计', 'design', 'figma', 'sketch', 'ui', 'ux', 'prototype'],
    ['动画', 'animation', 'motion', 'lottie', 'svg'],
    ['3D', '3d', 'blender', 'cad', 'modeling', 'render'],
    ['游戏', 'game', 'gaming', 'emulator', 'engine', 'pixel-art'],
    ['模拟器', 'emulator', 'retroarch', 'dosbox', 'console'],
    ['浏览器', 'browser', 'chromium', 'webkit', 'webview'],
    ['终端', 'terminal', 'shell', 'ssh', 'console', 'tty'],
    ['命令行', 'cli', 'command-line', 'shell', 'terminal'],
    ['文件', 'file', 'file-manager', 'explorer', 'finder', 'fs'],
    ['压缩', 'zip', 'archive', 'unzip', '7z', 'compression'],
    ['密码', 'password', 'password-manager', 'keychain', '2fa', 'otp', 'vault'],
    ['加密', 'encrypt', 'encryption', 'crypto', 'cipher', 'gpg'],
    ['同步', 'sync', 'rsync', 'backup', 'cloud-sync'],
    ['备份', 'backup', 'snapshot', 'restore'],
    ['清理', 'cleaner', 'cleanup', 'debloat', 'junk'],
    ['卸载', 'uninstall', 'uninstaller', 'remove', 'debloat'],
    ['输入法', 'input-method', 'ime', 'pinyin', 'keyboard'],
    ['键盘', 'keyboard', 'keymap', 'hotkey', 'shortcut'],
    ['快捷键', 'hotkey', 'shortcut', 'keybinding'],
    ['剪贴板', 'clipboard', 'paste', 'copy'],
    ['启动器', 'launcher', 'spotlight', 'alfred', 'raycast'],
    ['监控', 'monitor', 'monitoring', 'system-monitor', 'resources', 'htop'],
    ['安全', 'security', 'scanner', 'antivirus', 'privacy', 'pentest'],
    ['隐私', 'privacy', 'tracker', 'encryption', 'vpn', 'adblock'],
    ['开发', 'developer', 'ide', 'editor', 'code', 'programming', 'toolchain'],
    ['编辑器', 'editor', 'ide', 'code-editor', 'vim', 'neovim'],
    ['代码', 'code', 'source', 'editor', 'ide', 'syntax'],
    ['数据库', 'database', 'sql', 'sqlite', 'postgres', 'mysql', 'redis'],
    ['容器', 'docker', 'container', 'kubernetes', 'compose'],
    ['虚拟机', 'virtual-machine', 'vm', 'qemu', 'virtualbox', 'hypervisor'],
    ['远程', 'remote', 'rdp', 'vnc', 'ssh', 'remote-desktop'],
    ['桌面', 'desktop', 'window-manager', 'wm', 'shell', 'de'],
    ['办公', 'office', 'docx', 'xlsx', 'pptx', 'document', 'productivity'],
    ['表格', 'spreadsheet', 'excel', 'csv', 'table', 'sheet'],
    ['PDF', 'pdf', 'pdf-reader', 'annotate', 'pdf-editor'],
    ['导图', 'mindmap', 'mind-map', 'diagram', 'flowchart'],
    ['白板', 'whiteboard', 'canvas', 'draw', 'excalidraw'],
    ['记账', 'finance', 'ledger', 'bookkeeping', 'money', 'budget'],
    ['健康', 'health', 'fitness', 'workout', 'sleep', 'nutrition'],
    ['运动', 'fitness', 'workout', 'exercise', 'running', 'gps'],
    ['习惯', 'habit', 'tracker', 'streak', 'routine'],
    ['天气', 'weather', 'forecast', 'climate'],
    ['地图', 'map', 'maps', 'navigation', 'gps', 'geo'],
    ['导航', 'navigation', 'gps', 'route', 'navigation-app'],
    ['AI', 'ai', 'llm', 'gpt', 'chatgpt', 'agent', 'diffusion', 'transformer'],
    ['大模型', 'llm', 'gpt', 'transformer', 'inference', 'agent'],
    ['机器人', 'bot', 'robot', 'assistant', 'chatbot'],
    ['自动化', 'automation', 'workflow', 'script', 'cron', 'rpa'],
    ['脚本', 'script', 'automation', 'shell', 'python'],
    ['系统', 'system', 'utility', 'tweak', 'optimizer'],
    ['驱动', 'driver', 'firmware', 'kernel', 'hardware'],
    ['网络', 'network', 'proxy', 'dns', 'http', 'socket'],
    ['通知', 'notification', 'alert', 'push'],
    ['语音', 'speech', 'voice', 'tts', 'asr', 'whisper'],
    ['识别', 'ocr', 'recognition', 'detect', 'vision']
  ]);

  function timeWindowDays(key) {
    var found = null;
    for (var i = 0; i < TIME_WINDOWS.length; i += 1) if (TIME_WINDOWS[i].key === key) { found = TIME_WINDOWS[i]; break; }
    return found ? found.days : 0;
  }

  function starTierMin(key) {
    var found = null;
    for (var i = 0; i < STAR_TIERS.length; i += 1) if (STAR_TIERS[i].key === key) { found = STAR_TIERS[i]; break; }
    return found ? found.min : 0;
  }

  // Expand a Chinese keyword into up to three English aliases used to widen the query.
  function expandSearchTerms(input) {
    var text = String(input == null ? '' : input).trim();
    if (!text) return { text: '', aliases: [] };
    var lower = text.toLowerCase();
    var aliases = [];
    SYNONYM_GROUPS.forEach(function (group) {
      if (lower.indexOf(group[0]) === -1) return;
      for (var i = 1; i < group.length; i += 1) {
        if (aliases.indexOf(group[i]) === -1) aliases.push(group[i]);
      }
    });
    return { text: text, aliases: aliases.slice(0, 3) };
  }

  // A search plan for a Chinese scope word: which English words to query GitHub with,
  // and which words to score incoming results against. "影音" therefore reaches
  // video / audio / media / player / music projects instead of only the literal string.
  function searchPlan(input) {
    var text = String(input == null ? '' : input).trim();
    if (!text) return { text: '', matched: false, terms: [], queries: [] };
    var lower = text.toLowerCase();
    var terms = [];
    var matched = false;
    SYNONYM_GROUPS.forEach(function (group) {
      if (lower.indexOf(String(group[0]).toLowerCase()) === -1) return;
      matched = true;
      for (var i = 1; i < group.length; i += 1) {
        var word = String(group[i]);
        if (terms.indexOf(word) === -1) terms.push(word);
      }
    });
    var short = terms.filter(function (word) { return word.length <= 12 && word.indexOf(' ') === -1; });
    var queries = short.slice(0, 4);
    return { text: text, matched: matched, terms: terms.slice(0, 14), queries: queries };
  }

  // Ordered navigation taxonomy. Keys are the persisted category ids used in app records.
  var TAXONOMY = Object.freeze([
    { key: 'all', label: '全部' },
    { key: 'network', label: '网络' },
    { key: 'media', label: '影音' },
    { key: 'tools', label: '工具' },
    { key: 'dev', label: '开发' },
    { key: 'ai', label: 'AI' },
    { key: 'security', label: '安全' },
    { key: 'system', label: '系统' },
    { key: 'reading', label: '阅读' },
    { key: 'efficiency', label: '效率' },
    { key: 'games', label: '游戏' },
    { key: 'education', label: '教育' },
    { key: 'privacy', label: '隐私' },
    { key: 'design', label: '设计' }
  ]);

  // GitHub Linguist style language dots. Only plain colour values, no third-party code.
  var LANGUAGE_SWATCH = Object.freeze({
    'TypeScript': '#3178c6', 'JavaScript': '#f1e05a', 'Python': '#3572A5', 'Go': '#00ADD8',
    'Rust': '#dea584', 'Dart': '#00B4AB', 'Swift': '#F05138', 'Kotlin': '#A97BFF',
    'Java': '#b07219', 'C#': '#178600', 'C++': '#f34b7d', 'C': '#555555',
    'HTML': '#e34c26', 'CSS': '#663399', 'Shell': '#89e051', 'Vue': '#41b883', 'Svelte': '#ff3e00',
    'Ruby': '#701516', 'PHP': '#4F5D95', 'Lua': '#000080', 'Clojure': '#db5855',
    'Markdown': '#083fa1', 'Jupyter Notebook': '#DA5B0B', 'Objective-C': '#438eff',
    'Scala': '#c22d40', 'Zig': '#ec915c', 'Haskell': '#5e5086', 'Elixir': '#6e4a7e',
    'Nix': '#7e7eff', 'Unknown': '#8b93a7', '—': '#8b93a7'
  });

  // Built-in curated directory. It is an independent selection, used offline
  // and as a graceful fallback whenever live GitHub requests are unavailable.
  var SEED_CATALOG = [

    {"id":"ollama/ollama","owner":"ollama","repo":"ollama","name":"ollama","category":"ai","lang":"Go","langColor":"#00ADD8","stars":190837,"forks":19744,"issues":5269,"license":"MIT","updatedHours":18,"version":"main","desc":"Get up and running with Inkling, Kimi, GLM, MiniMax, DeepSeek, gpt-oss, Qwen, Gemma and other models.","about":"Get up and running with Inkling, Kimi, GLM, MiniMax, DeepSeek, gpt-oss, Qwen, Gemma and other models.","topics":["deepseek","gemma","glm","go","golang","gpt-oss","llama","llm"],"releases":1,"size":"11.6 GB","downloads":405192},
    {"id":"open-webui/open-webui","owner":"open-webui","repo":"open-webui","name":"open-webui","category":"ai","lang":"Svelte","langColor":"#ff3e00","stars":161577,"forks":23430,"issues":185,"license":"","updatedHours":27,"version":"main","desc":"User-friendly AI Interface (Supports Ollama, OpenAI API, ...)","about":"User-friendly AI Interface (Supports Ollama, OpenAI API, ...)","topics":["ai","llm","llm-ui","llm-webui","llms","mcp","ollama","ollama-webui"],"releases":1,"size":"—","downloads":0},
    {"id":"astral-sh/uv","owner":"astral-sh","repo":"uv","name":"uv","category":"dev","lang":"Rust","langColor":"#dea584","stars":93528,"forks":4005,"issues":3159,"license":"Apache-2.0","updatedHours":14,"version":"main","desc":"An extremely fast Python package and project manager, written in Rust.","about":"An extremely fast Python package and project manager, written in Rust.","topics":["packaging","python","resolver","uv"],"releases":1,"size":"311.7 MB","downloads":6809437},
    {"id":"BurntSushi/ripgrep","owner":"BurntSushi","repo":"ripgrep","name":"ripgrep","category":"tools","lang":"Rust","langColor":"#dea584","stars":71181,"forks":3157,"issues":111,"license":"Unlicense","updatedHours":624,"version":"master","desc":"ripgrep recursively searches directories for a regex pattern while respecting your gitignore","about":"ripgrep recursively searches directories for a regex pattern while respecting your gitignore","topics":["cli","command-line","command-line-tool","gitignore","grep","recursively-search","regex","ripgrep"],"releases":1,"size":"30.3 MB","downloads":2275903},
    {"id":"localsend/localsend","owner":"localsend","repo":"localsend","name":"localsend","category":"tools","lang":"Dart","langColor":"#00B4AB","stars":105084,"forks":6140,"issues":1123,"license":"Apache-2.0","updatedHours":142,"version":"main","desc":"An open-source cross-platform alternative to AirDrop","about":"An open-source cross-platform alternative to AirDrop","topics":["dart","file-sharing","flutter","flutter-apps"],"releases":1,"size":"599.0 MB","downloads":342769},
    {"id":"tailscale/tailscale","owner":"tailscale","repo":"tailscale","name":"tailscale","category":"network","lang":"Go","langColor":"#00ADD8","stars":41227,"forks":3708,"issues":4846,"license":"BSD-3-Clause","updatedHours":37,"version":"main","desc":"The easiest, most secure way to use WireGuard and 2FA.","about":"The easiest, most secure way to use WireGuard and 2FA.","topics":["2fa","oauth","sso","tailscale","vpn","wireguard"],"releases":1,"size":"—","downloads":0},
    {"id":"jellyfin/jellyfin","owner":"jellyfin","repo":"jellyfin","name":"jellyfin","category":"media","lang":"C#","langColor":"#178600","stars":60717,"forks":6024,"issues":1058,"license":"GPL-2.0","updatedHours":1,"version":"master","desc":"The Free Software Media System - Server Backend & API","about":"The Free Software Media System - Server Backend & API","topics":["csharp","dotnet","hacktoberfest","jellyfin"],"releases":1,"size":"—","downloads":0},
    {"id":"godotengine/godot","owner":"godotengine","repo":"godot","name":"godot","category":"games","lang":"C++","langColor":"#f34b7d","stars":122533,"forks":28057,"issues":19288,"license":"MIT","updatedHours":41,"version":"master","desc":"Godot Engine – Multi-platform 2D and 3D game engine","about":"Godot Engine – Multi-platform 2D and 3D game engine","topics":["game-development","game-engine","gamedev","godot","godotengine","multi-platform","open-source"],"releases":1,"size":"5.7 GB","downloads":477475},
    {"id":"laurent22/joplin","owner":"laurent22","repo":"joplin","name":"joplin","category":"efficiency","lang":"TypeScript","langColor":"#3178c6","stars":57722,"forks":6568,"issues":681,"license":"","updatedHours":1,"version":"dev","desc":"Joplin - the privacy-focused note taking app with sync capabilities for Windows, macOS, Linux, Android and iOS.","about":"Joplin - the privacy-focused note taking app with sync capabilities for Windows, macOS, Linux, Android and iOS.","topics":["android","dropbox","electron","enex-files","evernote","javascript","joplin","nextcloud"],"releases":1,"size":"2.2 GB","downloads":424675},
    {"id":"excalidraw/excalidraw","owner":"excalidraw","repo":"excalidraw","name":"excalidraw","category":"design","lang":"TypeScript","langColor":"#3178c6","stars":137717,"forks":16685,"issues":3908,"license":"MIT","updatedHours":2,"version":"master","desc":"Virtual whiteboard for sketching hand-drawn like diagrams","about":"Virtual whiteboard for sketching hand-drawn like diagrams","topics":["canvas","collaboration","diagrams","drawing","hacktoberfest","productivity","whiteboard"],"releases":1,"size":"—","downloads":0},
    {"id":"penpot/penpot","owner":"penpot","repo":"penpot","name":"penpot","category":"design","lang":"Clojure","langColor":"#db5855","stars":63646,"forks":4585,"issues":917,"license":"MPL-2.0","updatedHours":31,"version":"develop","desc":"Penpot: The open-source design platform for Product teams that need scalable collaboration.","about":"Penpot: The open-source design platform for Product teams that need scalable collaboration.","topics":["clojure","clojurescript","design","prototyping","ui","ux-design","ux-experience"],"releases":1,"size":"—","downloads":0},
    {"id":"keepassxreboot/keepassxc","owner":"keepassxreboot","repo":"keepassxc","name":"keepassxc","category":"security","lang":"C++","langColor":"#f34b7d","stars":30744,"forks":2162,"issues":1077,"license":"","updatedHours":2,"version":"develop","desc":"KeePassXC is a cross-platform community-driven port of the Windows application “KeePass Password Safe”.","about":"KeePassXC is a cross-platform community-driven port of the Windows application “KeePass Password Safe”.","topics":["cross-platform","hacktoberfest","keepass","keepassxc","linux","macos","password","password-manager"],"releases":1,"size":"639.7 MB","downloads":1718503},
    {"id":"bitwarden/clients","owner":"bitwarden","repo":"clients","name":"clients","category":"privacy","lang":"TypeScript","langColor":"#3178c6","stars":14479,"forks":2333,"issues":1726,"license":"","updatedHours":2,"version":"main","desc":"Bitwarden client apps (web, browser extension, desktop, and cli).","about":"Bitwarden client apps (web, browser extension, desktop, and cli).","topics":["angular","bitwarden","browser-extension","chrome","cli","desktop","electron","firefox"],"releases":1,"size":"6.6 GB","downloads":111677},
    {"id":"wallabag/wallabag","owner":"wallabag","repo":"wallabag","name":"wallabag","category":"reading","lang":"PHP","langColor":"#4F5D95","stars":13109,"forks":939,"issues":762,"license":"MIT","updatedHours":42,"version":"master","desc":"wallabag is a self hostable application for saving web pages: Save and classify articles. Read them later. Freely.","about":"wallabag is a self hostable application for saving web pages: Save and classify articles. Read them later. Freely.","topics":["hacktoberfest","php","read-it-later","self-hosted","symfony","symfony-application","wallabag"],"releases":1,"size":"63.5 MB","downloads":1335},
    {"id":"koreader/koreader","owner":"koreader","repo":"koreader","name":"koreader","category":"reading","lang":"Lua","langColor":"#000080","stars":31929,"forks":2117,"issues":1422,"license":"AGPL-3.0","updatedHours":0,"version":"master","desc":"An ebook reader application supporting PDF, DjVu, EPUB, FB2 and many more formats, running on Cervantes, Kindle, Kobo, PocketBook and Android devices","about":"An ebook reader application supporting PDF, DjVu, EPUB, FB2 and many more formats, running on Cervantes, Kindle, Kobo, PocketBook and Android devices","topics":["cbz","djvu","djvu-reflow","ebook","ebook-reader","eink","epub","ereader"],"releases":1,"size":"799.1 MB","downloads":492105},
    {"id":"freeCodeCamp/freeCodeCamp","owner":"freeCodeCamp","repo":"freeCodeCamp","name":"freeCodeCamp","category":"education","lang":"TypeScript","langColor":"#3178c6","stars":460421,"forks":46910,"issues":141,"license":"BSD-3-Clause","updatedHours":10,"version":"main","desc":"freeCodeCamp.org's open-source codebase and curriculum. Learn math, programming, and computer science for free.","about":"freeCodeCamp.org's open-source codebase and curriculum. Learn math, programming, and computer science for free.","topics":["careers","certification","community","curriculum","d3","education","freecodecamp","javascript"],"releases":0,"size":"—","downloads":0},
    {"id":"codecrafters-io/build-your-own-x","owner":"codecrafters-io","repo":"build-your-own-x","name":"build-your-own-x","category":"education","lang":"Markdown","langColor":"#083fa1","stars":570129,"forks":53173,"issues":667,"license":"","updatedHours":753,"version":"master","desc":"Master programming by recreating your favorite technologies from scratch.","about":"Master programming by recreating your favorite technologies from scratch.","topics":["awesome-list","free","programming","tutorial-code","tutorial-exercises","tutorials"],"releases":0,"size":"—","downloads":0},
    {"id":"ventoy/Ventoy","owner":"ventoy","repo":"Ventoy","name":"Ventoy","category":"system","lang":"C","langColor":"#555555","stars":82154,"forks":5153,"issues":1031,"license":"GPL-3.0","updatedHours":316,"version":"master","desc":"A new bootable USB solution.","about":"A new bootable USB solution.","topics":["arm64","auto-install","bootable-usb","bsd","chromeos","iso-files","legacy","linux"],"releases":1,"size":"222.1 MB","downloads":169092}
  
  ];

  function swatchFor(language) {
    if (!language) return LANGUAGE_SWATCH.Unknown;
    return LANGUAGE_SWATCH[language] || '#8b93a7';
  }

  function compactNumber(value) {
    var n = Number(value) || 0;
    var unit = null;
    var divider = 1;
    if (n >= 1e6) { unit = 'm'; divider = 1e6; }
    else if (n >= 1e3) { unit = 'k'; divider = 1e3; }
    if (unit === null) return String(n);
    var shown = (n / divider).toFixed(1);
    if (shown.slice(-2) === '.0') shown = shown.slice(0, -2);
    return shown + unit;
  }

  function readableBytes(input) {
    var bytes = Number(input) || 0;
    if (bytes <= 0) return '—';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var idx = 0;
    var size = bytes;
    while (size >= 1024 && idx < units.length - 1) { size /= 1024; idx += 1; }
    if (idx === 0) return Math.round(size) + ' B';
    return (size >= 100 ? size.toFixed(0) : size.toFixed(1)) + ' ' + units[idx];
  }

  function relativeUpdate(hours) {
    var h = Number(hours);
    if (!isFinite(h) || h < 1) return '刚刚更新';
    if (h < 24) return Math.floor(h) + ' 小时前更新';
    var days = Math.floor(h / 24);
    if (days < 30) return days + ' 天前更新';
    var months = Math.floor(days / 30);
    if (months < 12) return months + ' 个月前更新';
    return Math.floor(days / 365) + ' 年前更新';
  }

  function cleanText(value, limit) {
    var text = String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
    if (limit && text.length > limit) text = text.slice(0, limit - 1).trimEnd() + '…';
    return text;
  }

  var TOPIC_LEXICON = [
    ['ai', ['artificial-intelligence', 'machine-learning', 'deep-learning', 'llm', 'llms', 'ollama', 'openai', 'inference', 'transformer', 'diffusion', 'agent', 'agents', 'rag', 'chatbot', 'gpt', 'qwen', 'genai', 'ai', 'neural-network', 'embedding', 'copilot']],
    ['games', ['game-engine', 'gamedev', 'game-development', 'godot', 'unity3d', 'minecraft', 'emulator', 'retro-gaming', 'steam', 'games', 'game', 'gaming', 'game-hacking', 'game-mod']],
    ['education', ['education', 'learning', 'tutorial', 'tutorials', 'course', 'curriculum', 'algorithms', 'interview', 'programming-practice', 'freecodecamp', 'awesome-list', 'books', 'teaching', 'school', 'quiz', 'practice']],
    ['reading', ['ebook', 'ebooks', 'epub', 'reader', 'reading', 'rss', 'feed-reader', 'book', 'pdf-reader', 'wallabag', 'pocket', 'news-reader', 'article', 'read-it-later', 'manga', 'comic']],
    ['design', ['design', 'diagram', 'whiteboard', 'wireframe', 'ui-design', 'vector', 'figma', 'excalidraw', 'penpot', 'drawing', 'graphics', 'image-processing', 'photo', 'icon', 'svg', 'illustration']],
    ['efficiency', ['note-taking', 'notes', 'notes-app', 'todo', 'task-management', 'productivity', 'bookmark', 'calendar', 'knowledge-base', 'pkm', 'joplin', 'focus', 'habit', 'planner', 'organizer']],
    ['privacy', ['privacy', 'anonymous', 'anonymity', 'tor', 'adblock', 'tracker', 'gdpr', 'password-manager', 'bitwarden', 'encryption-privacy', 'anti-tracking', 'decentralized-identity']],
    ['security', ['security', 'encryption', 'cryptography', 'vulnerability', 'penetration-testing', 'pentest', 'firewall', '2fa', 'authenticator', 'keepass', 'malware', 'forensics', 'security-tools', 'auth']],
    ['network', ['network', 'proxy', 'vpn', 'wireguard', 'mesh', 'dns', 'tunnel', 'ssh', 'tcp', 'http-client', 'api-client', 'tailscale', 'networking', 'cdn', 'websocket', 'router']],
    ['media', ['media', 'music', 'video', 'media-player', 'streaming', 'photo', 'image-gallery', 'podcast', 'ffmpeg', 'mpv', 'vlc', 'jellyfin', 'audio', 'player', 'subtitles', 'streaming-server']],
    ['system', ['linux', 'kernel', 'bootloader', 'bootable', 'usb', 'operating-system', 'filesystem', 'driver', 'dotfiles', 'ventoy', 'system', 'shell', 'terminal-emulator', 'monitoring', 'system-monitor', 'backup', 'service-manager']],
    ['dev', ['developer-tools', 'programming', 'package-manager', 'build-tool', 'compiler', 'compiler-construction', 'framework', 'sdk', 'git', 'python', 'rust', 'golang', 'javascript', 'typescript', 'programming-language', 'debugger', 'linter', 'testing', 'devops', 'cli-development']],
    ['tools', ['command-line-tool', 'cli', 'tool', 'utility', 'terminal', 'search', 'regex', 'grep', 'file-transfer', 'airdrop', 'clipboard', 'screenshot', 'automation', 'localsend', 'ripgrep', 'converter', 'calculator', 'productivity-tool']]
  ];

  // Map each taxonomy key to GitHub search keywords used when the local pool has
  // no matching item for that category, so a filter can fall back to an online query.
  var CATEGORY_QUERIES = Object.freeze({
    network: 'proxy OR vpn OR dns OR tunnel OR wireguard',
    media: 'music OR video OR media-player OR streaming OR audio',
    tools: 'cli OR utility OR tool OR automation OR clipboard',
    dev: 'developer-tools OR package-manager OR framework OR sdk OR compiler',
    ai: 'llm OR artificial-intelligence OR machine-learning OR agent',
    security: 'security OR encryption OR password-manager OR authenticator',
    system: 'linux OR filesystem OR backup OR system-monitor OR dotfiles',
    reading: 'ebook OR reader OR rss OR pdf-reader OR read-it-later',
    efficiency: 'note-taking OR todo OR task-management OR productivity OR calendar',
    games: 'game-engine OR emulator OR games OR gaming',
    education: 'education OR learning OR tutorial OR course OR interview',
    privacy: 'privacy OR anonymity OR adblock OR password-manager',
    design: 'design OR whiteboard OR ui-design OR vector OR illustration'
  });

  // Concept words per taxonomy key. GitHub search has no OR operator, so a type
  // filter fans out into a few single-word queries instead of one combined string.
  var CATEGORY_TERMS = Object.freeze({
    network: ['vpn', 'proxy', 'dns', 'tunnel', 'wireguard', 'navigation'],
    media: ['video', 'audio', 'music', 'player', 'streaming', 'ffmpeg'],
    tools: ['cli', 'utility', 'automation', 'clipboard', 'screenshot', 'converter'],
    dev: ['developer-tools', 'package-manager', 'framework', 'sdk', 'compiler', 'ide'],
    ai: ['llm', 'machine-learning', 'agent', 'inference', 'chatbot', 'openai'],
    security: ['security', 'encryption', 'password-manager', 'authenticator', 'pentest'],
    system: ['linux', 'filesystem', 'backup', 'system-monitor', 'dotfiles', 'kernel'],
    reading: ['ebook', 'reader', 'rss', 'pdf-reader', 'read-it-later', 'epub'],
    efficiency: ['note-taking', 'todo', 'productivity', 'calendar', 'task-management', 'pkm'],
    games: ['game', 'game-engine', 'emulator', 'gamedev', 'emulation'],
    education: ['education', 'tutorial', 'course', 'learning', 'awesome-list'],
    privacy: ['privacy', 'anonymous', 'adblock', 'anti-tracking', 'tor', 'vault'],
    design: ['design', 'whiteboard', 'diagram', 'ui-design', 'vector', 'illustration']
  });

  function categoryTerms(key) {
    var words = CATEGORY_TERMS[String(key || '')];
    return Array.isArray(words) ? words.slice() : [];
  }

  function classifyRepository(raw) {
    if (!raw) return 'tools';
    var topics = Array.isArray(raw.topics) ? raw.topics : [];
    var haystack = (topics.join(' ') + ' ' + String(raw.description || '') + ' ' + String(raw.name || '') + ' ' + String(raw.language || '')).toLowerCase();
    for (var i = 0; i < TOPIC_LEXICON.length; i += 1) {
      var pair = TOPIC_LEXICON[i];
      var vocabulary = pair[1];
      for (var j = 0; j < vocabulary.length; j += 1) {
        var token = vocabulary[j];
        if (token.length <= 3) {
          var bordered = new RegExp('(^|[^a-z0-9])' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)');
          if (bordered.test(haystack)) return pair[0];
        } else if (haystack.indexOf(token) !== -1) {
          return pair[0];
        }
      }
    }
    if (raw.language === 'Shell') return 'system';
    return 'tools';
  }

  // Convert a raw GitHub REST repository object into the stable in-app application record.
  function toApplicationRecord(raw, nowMs) {
    var source = raw && typeof raw === 'object' ? raw : {};
    var full = String(source.full_name || source.id || '');
    if (!full && source.owner && source.name) full = String(source.owner) + '/' + String(source.name);
    var pieces = full.split('/');
    var owner = (source.owner && source.owner.login) ? String(source.owner.login) : (pieces[0] || 'unknown');
    var repo = source.name ? String(source.name) : (pieces[1] || 'unknown');
    var now = Number(nowMs) || Date.now();
    var pushed = Date.parse(source.pushed_at || source.updated_at || '');
    var hours = isFinite(pushed) ? Math.max(0, Math.floor((now - pushed) / 3600000)) : 0;
    // Star velocity is the only honest growth signal the public API can give us:
    // GitHub never exposes "stars gained this week", so we fall back to the average
    // daily gain since the repository was created.
    var created = Date.parse(source.created_at || '');
    var ageDays = isFinite(created) ? Math.max(1, Math.floor((now - created) / 86400000)) : 0;
    var stars = Number(source.stargazers_count || source.stars || 0);
    var velocity = ageDays > 0 ? stars / ageDays : 0;
    var description = cleanText(source.description || source.about || '', 260) || '暂无简介';
    var licence = '';
    if (source.license && typeof source.license === 'object') licence = String(source.license.spdx_id || '');
    else if (typeof source.license === 'string') licence = source.license;
    if (licence === 'NOASSERTION') licence = '';
    var language = source.language ? String(source.language) : '—';
    return {
      id: owner + '/' + repo,
      owner: owner,
      repo: repo,
      name: source.name ? String(source.name) : repo,
      category: source.category || classifyRepository(source),
      lang: language,
      langColor: swatchFor(language),
      stars: stars,
      forks: Number(source.forks_count || source.forks || 0),
      issues: Number(source.open_issues_count || source.issues || 0),
      license: licence,
      updatedHours: hours,
      createdAt: isFinite(created) ? created : 0,
      ageDays: ageDays,
      starVelocity: velocity,
      version: String(source.default_branch || source.version || 'main'),
      desc: description,
      about: description,
      topics: Array.isArray(source.topics) ? source.topics.slice(0, 12).map(String) : [],
      releases: Number(source.releases || 0),
      archived: source.archived === true,
      fork: source.fork === true,
      size: source.size && typeof source.size === 'string' ? source.size : '—',
      downloads: Number(source.downloads || 0)
    };
  }

  function parseRepositoryReference(input) {
    var text = String(input == null ? '' : input).trim();
    var githubUrl = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(text);
    if (githubUrl) return { owner: githubUrl[1], repo: githubUrl[2] };
    var shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);
    if (!shorthand) return null;
    if (/^\.+$/.test(shorthand[1]) || /^\.+$/.test(shorthand[2])) return null;
    return { owner: shorthand[1], repo: shorthand[2] };
  }

  var exported = Object.freeze({
    RELEASE: RELEASE,
    TAXONOMY: TAXONOMY,
    CATEGORY_QUERIES: CATEGORY_QUERIES,
    CATEGORY_TERMS: CATEGORY_TERMS,
    categoryTerms: categoryTerms,
    TIME_WINDOWS: TIME_WINDOWS,
    STAR_TIERS: STAR_TIERS,
    SYNONYM_GROUPS: SYNONYM_GROUPS,
    timeWindowDays: timeWindowDays,
    starTierMin: starTierMin,
    expandSearchTerms: expandSearchTerms,
    searchPlan: searchPlan,
    LANGUAGE_SWATCH: LANGUAGE_SWATCH,
    SEED_CATALOG: SEED_CATALOG,
    swatchFor: swatchFor,
    compactNumber: compactNumber,
    readableBytes: readableBytes,
    relativeUpdate: relativeUpdate,
    cleanText: cleanText,
    classifyRepository: classifyRepository,
    toApplicationRecord: toApplicationRecord,
    parseRepositoryReference: parseRepositoryReference
  });

  globalScope.StarScoutData = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
