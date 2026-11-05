/* 环一把 · 纯静态单机版(无后端,双击 index.html 即玩)
 * ---------------------------------------------------------------
 * 判定规则(《异环》角色数据库版):
 * - 属性 / 弧盘适配 / 性别:与答案相同 = 绿
 * - 所属:完全相同 = 绿;不同但同属「异象管理局」(E.T.D四队 / E.T.D六队 / 收容二组)= 黄;否则灰
 * - 生日:一年内相差 ≤15 天(环形) = 黄 + 更早/更晚箭头
 * - 未知属性(空值)一律灰 "-"
 * - 5 次机会内猜中角色名即胜
 *
 * 输入联想:
 * - 支持 中文名 / 异能别名 / 官方英文名 / 全拼 / 首字母缩写 模糊搜索(xun -> 浔、zero -> 异能者·零);
 * - 联想只提供候选项,**不参与提交判定**:按回车不会把拼音当成有效猜测,
 *   必须点选候选项(或输入完整角色名/别名/英文名)后手动提交。
 *
 * 头像:数据库 avatar 字段为空、或头像图加载失败时,用「属性色首字徽章」代替图片;放入图片后自动切换。
 *
 * 数据库: window.YIHUANYIBA_CHARACTERS (见 characters.js)
 */
(function () {
  'use strict';

  var YIBA = {};

  // ---------- 纯逻辑(可被 node 测试) ----------
  var MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  var MAX_GUESSES = 5;
  var BIRTHDAY_CLOSE_DAYS = 15;
  // 生日环形比较绕一圈的天数 = MONTH_DAYS 之和(非闰年 365)。
  // 必须是 365:写成 366 会让「跨年恰好相差 15 天」的组合被算成 16 天,漏掉应有的黄色。
  var DAYS_IN_YEAR = MONTH_DAYS.reduce(function (sum, days) { return sum + days; }, 0);

  // 参与「精确匹配」的属性列(值相同即绿)
  var EXACT_FIELDS = ['属性', '弧盘适配', '性别'];

  // 棋盘列顺序:必须与 index.html 的 <th> 以及 characters.js 字段一致
  // (compare() 会用到,故必须在使用前声明,不能放到下面的 UI 段)
  var COLUMN_ORDER = ['属性', '所属', '弧盘适配', '性别', 'birthday'];

  // 异象管理局下属组织:同局不同队互猜算「接近」(黄),跨管理局才算「不匹配」
  var ORG_PARENT = {
    'E.T.D四队': '异象管理局',
    'E.T.D六队': '异象管理局',
    '收容二组': '异象管理局',
  };

  /** 解析生日。数据格式:四位字符串 "MMDD"(如 "0105"=1月5日;""=未录入)。
   *  非法日期(2月30日、4月31日等)返回 null,按未知处理;2月29日单独放行。 */
  function parseMonthDay(value) {
    if (typeof value === 'string') {
      if (value === '0' || value === '') return null;
      if (!/^\d{4}$/.test(value)) return null;
      value = Number(value);
    }
    if (!Number.isInteger(value) || value <= 0) return null;
    var month = Math.floor(value / 100);
    var day = value % 100;
    if (month < 1 || month > 12 || day < 1) return null;
    if (month === 2 && day === 29) return { month: month, day: day };
    if (day > MONTH_DAYS[month - 1]) return null;
    return { month: month, day: day };
  }

  function dayOfYear(value) {
    var md = parseMonthDay(value);
    if (!md) return null;
    var result = md.day;
    for (var i = 0; i < md.month - 1; i++) result += MONTH_DAYS[i];
    return result;
  }

  function birthdayLabel(value) {
    var md = parseMonthDay(value);
    return md ? md.month + '月' + md.day + '日' : '';
  }

  /** 精确匹配:两边都有值且一致 = 绿,否则灰(空值视为未知) */
  function exactAttr(guessValue, targetValue) {
    var g = String(guessValue == null ? '' : guessValue).trim();
    var t = String(targetValue == null ? '' : targetValue).trim();
    if (!g || !t) return { value: g, level: 'wrong' };
    return { value: g, level: g === t ? 'correct' : 'wrong' };
  }

  /** 所属匹配:完全相同 = 绿;不同但同属一个上级组织 = 黄;否则灰。
   *  例:猜「E.T.D四队」而答案是「收容二组」→ 黄(同属异象管理局)。 */
  function orgAttr(guessValue, targetValue) {
    var g = String(guessValue == null ? '' : guessValue).trim();
    var t = String(targetValue == null ? '' : targetValue).trim();
    if (!g || !t) return { value: g, level: 'wrong' };
    if (g === t) return { value: g, level: 'correct' };
    if (ORG_PARENT[g] && ORG_PARENT[g] === ORG_PARENT[t]) return { value: g, level: 'close' };
    return { value: g, level: 'wrong' };
  }

  function birthdayAttr(guessValue, targetValue) {
    var g = parseMonthDay(guessValue);
    var t = parseMonthDay(targetValue);
    if (!g || !t) return { value: typeof guessValue === 'string' ? guessValue : '', level: 'wrong' };
    if (g.month === t.month && g.day === t.day) {
      return { value: guessValue, level: 'correct' };
    }
    var gDay = dayOfYear(guessValue);
    var tDay = dayOfYear(targetValue);
    // 黄色(接近):一年内相差 ≤15 天(环形,跨年也算)
    var raw = Math.abs(gDay - tDay);
    var diff = Math.min(raw, DAYS_IN_YEAR - raw);
    var level = diff <= BIRTHDAY_CLOSE_DAYS ? 'close' : 'wrong';
    // 箭头:按自然年内排名(非环形)——目标在自然年里更晚(排名更靠后)= ▲,更早 = ▼
    var hint = tDay > gDay ? 'higher' : 'lower';
    return { value: guessValue, level: level, hint: hint };
  }

  /** 逐属性对比:返回 { nickname, correct, attrs, cells } */
  function compare(guess, target) {
    var attrs = {
      属性: exactAttr(guess['属性'], target['属性']),
      所属: orgAttr(guess['所属'], target['所属']),
      弧盘适配: exactAttr(guess['弧盘适配'], target['弧盘适配']),
      性别: exactAttr(guess['性别'], target['性别']),
      birthday: birthdayAttr(guess.birthday, target.birthday),
    };
    return {
      nickname: guess.nickname,
      correct: guess.nickname === target.nickname,
      attrs: attrs,
      // 与 COLUMN_ORDER 顺序一致的取值序列,渲染时直接消费
      cells: COLUMN_ORDER.map(function (key) { return attrs[key]; }),
    };
  }

  // ---------- 属性色徽章(无图时的头像替代) ----------
  var ATTR_COLORS = {
    '光': '#ffd75e',
    '灵': '#58e6ff',
    '咒': '#b48cff',
    '暗': '#ff6b8f',
    '魂': '#7bffb0',
    '相': '#ffa14a',
  };

  function attrColor(value) {
    return ATTR_COLORS[value] || '#9a97ad';
  }

  /** 归一化联想串:小写、去掉空格/中点/连字符等分隔符,ü 统一写成 u(v) */
  function normalizeSearch(text) {
    return String(text == null ? '' : text)
      .toLowerCase()
      .replace(/[\s\u00b7\-_'’.,，。、]/g, '')
      .replace(/v/g, 'u');
  }

  /** 单个角色的联想优先级(越小越靠前);null = 不匹配。
   *  顺序:角色名精确 > 别名精确 > 英文名精确 > 角色名前缀 > 全拼精确 > 首字母精确
   *       > 角色名包含 > 别名包含 > 英文名包含 > 全拼包含 > 首字母包含 */
  function matchRank(character, query) {
    if (!query) return null;
    var nickname = normalizeSearch(character.nickname);
    var alias = normalizeSearch(character.alias);
    var english = normalizeSearch(character.english);
    var pinyin = normalizeSearch(character.pinyin);
    var abbr = normalizeSearch(character.pinyinAbbr);
    if (nickname === query) return 0;
    if (alias && alias === query) return 1;
    if (english && english === query) return 2;
    if (nickname.indexOf(query) === 0) return 3;
    if (pinyin && pinyin === query) return 4;
    if (abbr && abbr === query) return 5;
    if (nickname.indexOf(query) !== -1) return 6;
    if (alias && alias.indexOf(query) !== -1) return 7;
    if (english && english.indexOf(query) !== -1) return 8;
    if (pinyin && pinyin.indexOf(query) !== -1) return 9;
    if (abbr && abbr.indexOf(query) !== -1) return 10;
    return null;
  }

  /** 联想搜索:支持中文名 / 异能别名 / 英文名 / 全拼 / 首字母缩写;同分保持原数据顺序。
   *  仅用于候选联想,不参与提交判定(见 findCharacter)。 */
  function searchCharacters(list, input, limit) {
    var query = normalizeSearch(input);
    if (!query) return [];
    var hits = [];
    list.forEach(function (c, index) {
      var rank = matchRank(c, query);
      if (rank !== null) hits.push({ c: c, rank: rank, index: index });
    });
    hits.sort(function (a, b) { return a.rank - b.rank || a.index - b.index; });
    return hits.slice(0, limit || 8).map(function (h) { return h.c; });
  }

  YIBA.MAX_GUESSES = MAX_GUESSES;
  YIBA.compare = compare;
  YIBA.dayOfYear = dayOfYear;
  YIBA.birthdayLabel = birthdayLabel;
  YIBA.normalizeSearch = normalizeSearch;
  YIBA.matchRank = matchRank;
  YIBA.searchCharacters = searchCharacters;
  YIBA.findCharacter = findCharacter; // 函数声明会提升,这里能安全引用
  YIBA.attrColor = attrColor;
  YIBA.EXACT_FIELDS = EXACT_FIELDS;
  YIBA.ORG_PARENT = ORG_PARENT;

  var CHARACTERS = (typeof window !== 'undefined' && window.YIHUANYIBA_CHARACTERS) || [];

  /** 可猜池:数据库里 可用 === false 的角色只做存档,不参与对局(当前 26 名全部可猜)。 */
  var PLAYABLE = CHARACTERS.filter(function (c) { return c['可用'] !== false; });
  if (!PLAYABLE.length) PLAYABLE = CHARACTERS; // 兜底:字段缺失时不影响可玩性

  YIBA.characters = CHARACTERS;
  YIBA.playable = PLAYABLE;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = YIBA;
  }

  // ---------- 浏览器 UI ----------
  if (typeof document === 'undefined') return;

  var RECENT_KEY = 'yihuanyiba:recent';
  var STATS_KEY = 'yihuanyiba:stats';
  var RECENT_WINDOW_MS = 60 * 60 * 1000;

  var state = { target: null, guesses: [], status: 'ready', portrait: '' };
  var $ = function (id) { return document.getElementById(id); };

  function storageGet(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* 忽略 */ }
  }

  function loadRecent() {
    var list = storageGet(RECENT_KEY) || [];
    var cutoff = Date.now() - RECENT_WINDOW_MS;
    return list.filter(function (item) { return item && item.t >= cutoff; });
  }
  function rememberRecent(nickname) {
    var list = loadRecent().filter(function (item) { return item.n !== nickname; });
    list.push({ n: nickname, t: Date.now() });
    storageSet(RECENT_KEY, list.slice(-20));
  }
  function loadStats() {
    return storageGet(STATS_KEY) || { wins: 0, losses: 0, streak: 0, bestStreak: 0 };
  }
  function saveStats(stats) { storageSet(STATS_KEY, stats); }

  function pickTarget() {
    var pool = PLAYABLE;
    var recent = new Set(loadRecent().map(function (item) { return item.n; }));
    var candidates = pool.filter(function (c) { return !recent.has(c.nickname); });
    if (!candidates.length) candidates = pool;
    var target = candidates[Math.floor(Math.random() * candidates.length)];
    rememberRecent(target.nickname);
    return target;
  }

  /** 提交判定:只认角色名 / 异能别名 / 英文名的完全一致。
   *  归一化口径与联想完全一致(normalizeSearch:去空格 / 中点 / 连字符、v→u),
   *  所以英文名「AKANE RIN」写成 akanerin、别名「杜伊诺·哀歌」写成杜伊诺哀歌都能提交,
   *  不会再出现「候选条里有、按回车却被拒」的情况。
   *  拼音(全拼、首字母)仍只参与联想,不能直接提交。
   *  未实装的角色(可用=false)不可提交。 */
  function findCharacter(input) {
    var q = normalizeSearch(input);
    if (!q) return null;
    return PLAYABLE.find(function (c) {
      return normalizeSearch(c.nickname) === q
        || (c.alias && normalizeSearch(c.alias) === q)
        || (c.english && normalizeSearch(c.english) === q);
    }) || null;
  }

  function toast(message) {
    var el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { el.classList.remove('show'); }, 2000);
  }

  // ---------- 头像渲染:优先角色头像图,缺失 / 加载失败时用属性色首字徽章兜底 ----------
  /** 属性色首字徽章标记(字符串,与棋盘其它单元格一样走 innerHTML) */
  function chipMarkup(cls, color, glyph) {
    return '<span class="' + cls + '" style="--chip:' + escapeHtml(color) + '">' + escapeHtml(glyph) + '</span>';
  }

  /** 单字名(浔 / 翳)不放首字,否则徽章会和名字重复,留一个纯色块 */
  function chipGlyph(character) {
    return character.nickname.length > 1 ? character.nickname.charAt(0) : '';
  }

  function avatarHtml(character, cls) {
    var color = attrColor(character['属性']);
    if (character.avatar) {
      // 图片 404 / 加载失败时由 onAvatarError 原地换成徽章(不再只是把 img 删掉留个空位)
      return '<img class="' + cls + '" src="' + escapeHtml(character.avatar) + '" alt="" loading="lazy"'
        + ' data-chip="' + escapeHtml(color) + '" data-glyph="' + escapeHtml(chipGlyph(character)) + '" />';
    }
    return chipMarkup(cls, color, chipGlyph(character));
  }

  /** 头像图加载失败 → 原地换成属性色首字徽章(样式与无图分支一致)。
   *  资源类 error 事件不冒泡,所以 bind() 里以捕获阶段挂在 document 上。 */
  function onAvatarError(event) {
    var img = event.target;
    if (!img || img.tagName !== 'IMG') return;
    if (!img.classList.contains('row-avatar') && !img.classList.contains('sug-avatar')) return;
    var span = document.createElement('span');
    span.className = img.className;
    span.style.setProperty('--chip', img.getAttribute('data-chip') || '#9a97ad');
    span.textContent = img.getAttribute('data-glyph') || '';
    img.replaceWith(span);
  }

  /** 随机挑一张立绘(对局开始时确定并固定,避免重渲染时换图);无立绘返回 '' */
  function pickPortrait(character) {
    var list = (character && character.images) || [];
    if (!list.length) return '';
    return list[Math.floor(Math.random() * list.length)];
  }

  /** 结算卡的徽章兜底:大号属性色首字 + 属性/稀有度标签(立绘与头像都缺失时才走这里) */
  function renderChipPortrait(container, character) {
    var color = attrColor(character['属性']);
    container.innerHTML = '<div class="portrait-chip" style="--chip:' + color + '">' + escapeHtml(character.nickname.charAt(0)) + '</div>'
      + '<div class="portrait-tags"><span class="ptag" style="--chip:' + color + '">' + escapeHtml(character['属性']) + '属性</span>'
      + '<span class="ptag ptag-rare">' + escapeHtml(character['稀有度']) + '级</span></div>';
  }

  // ---------- 棋盘渲染 ----------
  function cellHtml(attr, key) {
    if (!attr) return '<td class="wrong">-</td>';
    var arrow = attr.hint && attr.level !== 'correct'
      ? '<span class="dir">' + (attr.hint === 'higher' ? '&#9650;' : '&#9660;') + '</span>'
      : '';
    var raw = String(attr.value === undefined || attr.value === null ? '' : attr.value);
    var display = (raw === '' || raw === '0') ? '-' : raw;
    var dot = '';
    if (key === '属性' && ATTR_COLORS[raw]) {
      dot = '<span class="attr-dot" style="background:' + ATTR_COLORS[raw] + '"></span>';
    }
    return '<td class="' + attr.level + '">' + dot + escapeHtml(display) + arrow + '</td>';
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function renderBoard() {
    var tbody = $('board-body');
    tbody.innerHTML = '';
    state.guesses.forEach(function (row, index) {
      var tr = document.createElement('tr');
      if (index === state.guesses.length - 1) tr.className = 'row-latest';
      if (row.correct) tr.className = (tr.className ? tr.className + ' ' : '') + 'row-correct';
      var avatar = row.avatarHtml || '';
      tr.innerHTML = '<td class="name' + (row.correct ? ' correct' : '') + '">' + avatar + escapeHtml(row.nickname) + '</td>'
        + row.cells.map(function (attr, i) { return cellHtml(attr, COLUMN_ORDER[i]); }).join('');
      tbody.appendChild(tr);
    });
    renderProgress();
  }

  function renderProgress() {
    var dots = '';
    for (var i = 0; i < MAX_GUESSES; i++) {
      dots += '<i' + (i < state.guesses.length ? ' class="used"' : '') + '></i>';
    }
    $('progress').innerHTML = dots;
  }

  // ---------- 对局流程 ----------
  function startGame() {
    state.target = pickTarget();
    state.guesses = [];
    state.status = 'playing';
    state.portrait = pickPortrait(state.target);
    $('guess-input').value = '';
    closeSuggestions();
    renderBoard();
    $('status-text').textContent = '输入角色名开始猜测,共 ' + MAX_GUESSES + ' 次机会';
    $('guess-input').disabled = false;
    $('guess-submit').disabled = false;
    $('guess-input').focus();
  }

  function submitGuess(character) {
    if (!character || state.status !== 'playing') return;
    if (state.guesses.some(function (g) { return g.nickname === character.nickname; })) {
      toast('已经猜过这个角色了');
      return;
    }
    var row = compare(character, state.target);
    row.avatarHtml = avatarHtml(character, 'row-avatar');
    row.guessedAt = Date.now();
    state.guesses.push(row);
    renderBoard();

    if (row.correct) {
      finish('won');
    } else if (state.guesses.length >= MAX_GUESSES) {
      finish('lost');
    } else {
      $('guess-input').value = '';
      closeSuggestions();
      $('guess-input').focus();
    }
  }

  function finish(result) {
    state.status = 'finished';
    $('guess-input').disabled = true;
    $('guess-submit').disabled = true;
    var stats = loadStats();
    if (result === 'won') {
      stats.wins += 1;
      stats.streak += 1;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
    } else {
      stats.losses += 1;
      stats.streak = 0;
    }
    saveStats(stats);
    showResult(result, stats);
  }

  function showResult(result, stats) {
    var t = state.target;
    $('result-title').textContent = result === 'won' ? '恭喜,猜对了!' : '很遗憾,未能猜中';
    $('result-tone').className = result === 'won' ? 'overlay-card win' : 'overlay-card lose';
    $('result-name').textContent = t.nickname;
    $('result-stats').textContent = '共 ' + state.guesses.length + ' 次 · 总场次 ' + (stats.wins + stats.losses)
      + ' · 胜 ' + stats.wins + ' · 负 ' + stats.losses
      + ' · 当前连胜 ' + stats.streak;
    // 结算卡:优先立绘,其次头像,最后属性色首字徽章
    var portrait = $('result-portrait');
    var artSrc = state.portrait || t.avatar || '';
    if (artSrc) {
      portrait.innerHTML = '<img class="portrait-img" src="' + escapeHtml(artSrc) + '" alt="' + escapeHtml(t.nickname) + '" />';
      var img = portrait.querySelector('img');
      img.addEventListener('error', function () { renderChipPortrait(portrait, t); }, { once: true });
    } else {
      renderChipPortrait(portrait, t);
    }
    portrait.classList.remove('hidden');
    $('result-info').innerHTML =
      row2('属性', t['属性'])
      + row2('稀有度', t['稀有度'] + '级')
      + row2('所属', t['所属'])
      + row2('弧盘适配', t['弧盘适配'])
      + row2('定位', t['定位'])
      + row2('获取', t['获取'])
      + row2('版本', t['版本'])
      + row2('生日', birthdayLabel(t.birthday))
      + row2('异能', t.alias);
    $('result-overlay').classList.add('show');
  }

  function row2(label, value) {
    return '<tr><td class="label">' + escapeHtml(label) + '</td><td>' + escapeHtml(value || '-') + '</td></tr>';
  }

  function hideResult() { $('result-overlay').classList.remove('show'); }

  // ---------- 输入补全 ----------
  var suggestions = [];

  function closeSuggestions() { suggestions = []; $('suggestions').innerHTML = ''; $('suggestions').classList.remove('open'); }

  function updateSuggestions() {
    var q = $('guess-input').value.trim();
    if (!q) { closeSuggestions(); return; }
    // 中文名 / 异能别名 / 英文名 / 全拼 / 首字母都能联想;只给候选,不自动提交
    suggestions = searchCharacters(PLAYABLE, q, 8);
    var list = $('suggestions');
    list.innerHTML = '';
    if (!suggestions.length) { list.classList.remove('open'); return; }
    suggestions.forEach(function (c, index) {
      var li = document.createElement('li');
      li.innerHTML = avatarHtml(c, 'sug-avatar');
      li.appendChild(document.createTextNode(c.nickname));
      li.className = index === 0 ? 'active' : '';
      li.onmousedown = function (event) {
        // 只把候选填入输入框,提交由玩家手动点击"提交猜测"
        event.preventDefault();
        $('guess-input').value = c.nickname;
        closeSuggestions();
      };
      list.appendChild(li);
    });
    list.classList.add('open');
  }

  // ---------- 规则弹窗 ----------
  function toggleRules(show) {
    $('rules-overlay').classList.toggle('show', show);
  }

  // ---------- 事件绑定 ----------
  function bind() {
    $('start-btn').addEventListener('click', function () {
      $('start-screen').classList.add('hidden');
      $('game-screen').classList.remove('hidden');
      startGame();
    });
    $('back-btn').addEventListener('click', function () {
      if (state.status === 'playing') {
        if (!confirm('返回首页将结束本局,确定吗?')) return;
      }
      $('game-screen').classList.add('hidden');
      $('start-screen').classList.remove('hidden');
    });
    $('restart-btn').addEventListener('click', function () {
      if (state.status === 'playing' && !confirm('重新开始将清除本局进度,确定吗?')) return;
      startGame();
    });
    $('again-btn').addEventListener('click', function () { hideResult(); startGame(); });
    $('view-btn').addEventListener('click', hideResult);
    $('giveup-btn').addEventListener('click', function () {
      if (state.status !== 'playing') return;
      if (!confirm('查看答案将按失败结束本局,确定吗?')) return;
      finish('lost');
    });
    $('rules-trigger').addEventListener('click', function () { toggleRules(true); });
    $('rules-close').addEventListener('click', function () { toggleRules(false); });
    $('rules-overlay').addEventListener('mousedown', function (event) {
      if (event.target === $('rules-overlay')) toggleRules(false);
    });
    $('result-overlay').addEventListener('mousedown', function (event) {
      if (event.target === $('result-overlay')) hideResult();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        if ($('rules-overlay').classList.contains('show')) toggleRules(false);
        else if ($('result-overlay').classList.contains('show')) hideResult();
      }
    });
    // 头像图是动态插入的,统一在捕获阶段兜住资源加载失败(等价于每张图的 onerror,且不依赖内联属性)
    document.addEventListener('error', onAvatarError, true);

    var input = $('guess-input');
    // 手动提交:输入必须与某个角色名/别名/英文名完全一致
    function submitFromInput() {
      if (state.status !== 'playing') return;
      var q = input.value.trim();
      if (!q) { toast('请输入角色名'); return; }
      var character = findCharacter(q);
      if (!character) {
        toast('没有完全匹配的角色(拼音仅用于联想),请点选候选项后提交');
        return;
      }
      input.value = character.nickname;
      closeSuggestions();
      submitGuess(character);
    }
    $('guess-submit').addEventListener('click', submitFromInput);
    input.addEventListener('input', updateSuggestions);
    input.addEventListener('focus', updateSuggestions);
    input.addEventListener('blur', function () { setTimeout(closeSuggestions, 150); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitFromInput();
      } else if (event.key === 'ArrowDown' && suggestions.length) {
        event.preventDefault();
        moveActive(1);
      } else if (event.key === 'ArrowUp' && suggestions.length) {
        event.preventDefault();
        moveActive(-1);
      } else if (event.key === 'Tab' && suggestions.length) {
        event.preventDefault();
        $('guess-input').value = suggestions[0].nickname;
        updateSuggestions();
      }
    });
  }

  function moveActive(direction) {
    var items = $('suggestions').children;
    var current = 0;
    for (var i = 0; i < items.length; i++) {
      if (items[i].classList.contains('active')) { current = i; break; }
    }
    var next = (current + direction + items.length) % items.length;
    for (var j = 0; j < items.length; j++) items[j].classList.toggle('active', j === next);
    $('guess-input').value = suggestions[next].nickname;
  }

  bind();

  // ---------- 手机端优化:输入框聚焦 = 键盘弹起 ----------
  var gameScreenEl = $('game-screen');
  var guessInputEl = $('guess-input');
  function syncKeyboardActive() {
    if (gameScreenEl) {
      gameScreenEl.classList.toggle('keyboard-active', document.activeElement === guessInputEl);
    }
  }
  if (guessInputEl) {
    guessInputEl.addEventListener('focus', syncKeyboardActive);
    guessInputEl.addEventListener('blur', syncKeyboardActive);
  }
  // 视觉视口高度(移动端键盘弹起时输入坞贴底)
  function syncViewportHeight() {
    var vh = window.visualViewport && window.visualViewport.height;
    if (vh) document.documentElement.style.setProperty('--visual-viewport-height', Math.round(vh) + 'px');
  }
  syncViewportHeight();
  if (window.visualViewport) window.visualViewport.addEventListener('resize', syncViewportHeight);
})();
