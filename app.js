/*
 * Guess · 语境记单词 —— 核心逻辑
 * 流程：读句意 → 拼单词 → 检查 / 看答案 → 按记忆曲线安排复习
 * 学习数据按账号隔离保存在本机 localStorage（账号与存储见 auth.js）。
 */
(function () {
  'use strict';

  var WORDS = window.GUESS_WORDS || [];
  var BASE_WORDS = WORDS.slice(); // 内置词库快照；自定义词库会动态追加到 WORDS
  var customBanks = [];           // 当前账号的自定义词库：[{ id, bankId, name, createdAt, words }]
  var MAX_CUSTOM_WORDS = 2000;    // 单个自定义词库最多词条数
  var MAX_CUSTOM_BANKS = 20;      // 每个账号最多保存的自定义词库数
  var GA = window.GuessAuth;
  var LEVELS = ['A2', 'B1', 'B2', 'C1'];
  var THEME_LABELS = { starter: '零基础', daily: '日常物品', cet4: '四级', cet6: '六级', life: '生活口语' };
  var DAILY_GOAL = 20;          // 每日目标卡片数
  var DAILY_NEW = 10;           // 每日新词上限
  var SESSION_MAX = 20;         // 每组最多卡片数（不含“再看一次”的追加）
  var INTERVALS = [0, 1, 3, 7, 14, 30, 60, 120]; // 各记忆盒子的复习间隔（天）
  var MAX_BOX = 7;
  var MASTER_BOX = MAX_BOX;     // 升到最高盒（120 天 / 5 星）才算“已掌握”
  var RETRY_DELAY = 10 * 60 * 1000; // 0 档（忘记后）约 10 分钟后到期
  var DAY = 24 * 60 * 60 * 1000;
  var RING_C = 2 * Math.PI * 52;
  // 熟练度 5 档：1/3 天=1★，7/14 天=2★，30 天=3★，60 天=4★，120 天=5★
  var STAR_TIERS = [
    { stars: 1, range: '1 / 3 天', note: '刚记住' },
    { stars: 2, range: '7 / 14 天', note: '开始稳定' },
    { stars: 3, range: '30 天', note: '比较牢固' },
    { stars: 4, range: '60 天', note: '长期记忆' },
    { stars: 5, range: '120 天', note: '完全掌握' }
  ];

  /* ------------------------------ 小工具 ------------------------------ */
  function $(sel) { return document.querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function dateKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function isFinePointer() {
    try { return window.matchMedia('(pointer: fine)').matches; } catch (e) { return true; }
  }
  function repeatChar(ch, n) { var out = ''; for (var i = 0; i < n; i++) out += ch; return out; }
  function starsForBox(box) {
    box = box || 0;
    if (box <= 0) return 0;
    if (box <= 2) return 1;   // 1 天 / 3 天
    if (box <= 4) return 2;   // 7 天 / 14 天
    if (box === 5) return 3;  // 30 天
    if (box === 6) return 4;  // 60 天
    return 5;                 // 120 天
  }
  function starsHtml(stars) {
    stars = Math.max(0, Math.min(5, stars || 0));
    return '<span class="stars" aria-label="熟练度 ' + stars + ' 星">' +
      '<span class="star-on">' + repeatChar('★', stars) + '</span>' +
      '<span class="star-off">' + repeatChar('☆', 5 - stars) + '</span></span>';
  }
  function starLabel(stars) { return stars > 0 ? stars + ' 星' : '待巩固'; }
  function bankLabel(bank) {
    if (bank === 'all') return '全部';
    if (bank && bank.indexOf('custom:') === 0) {
      var cb = findCustomBank(bank);
      return cb ? cb.name : '自定义词库';
    }
    return THEME_LABELS[bank] || bank;
  }
  function wordInBank(w, bank) {
    if (!w) return false;
    if (bank === 'all') return !w.theme;
    if (LEVELS.indexOf(bank) !== -1) return !w.theme && w.level === bank;
    return w.theme === bank;
  }
  function currentBank() { return (store && store.settings && store.settings.level) || 'all'; }

  /* ------------------------------ 词库目录与独立进度键 ------------------------------ */
  // 分级词库（全部 / A2 / B1 / B2 / C1）共用一份进度；
  // 每个专项词库（零基础 / 日常物品 / 四级 / 六级 / 生活口语）各自独立记进度。
  // 同一个单词出现在多个词库里时：它首次出现的词库用原 key（兼容旧数据），
  // 其它词库用 "<bank>::<word>" 作为独立 key，所以各库互不影响。
  var BANK_IDS = ['all', 'A2', 'B1', 'B2', 'C1', 'starter', 'daily', 'cet4', 'cet6', 'life'];
  var _bankCatalog = null;
  var _ownerBucket = null;
  function bucketFor(bank) {
    bank = bank || currentBank();
    return (bank === 'all' || LEVELS.indexOf(bank) !== -1) ? 'graded' : bank;
  }
  function ownerBucketOf(word) {
    if (!_ownerBucket) {
      _ownerBucket = {};
      BASE_WORDS.forEach(function (w) {
        if (!Object.prototype.hasOwnProperty.call(_ownerBucket, w.word)) {
          _ownerBucket[w.word] = w.theme ? w.theme : 'graded';
        }
      });
    }
    var o = _ownerBucket[word];
    return o || bucketFor(currentBank());
  }
  function progKey(bank, word) {
    var bucket = bucketFor(bank);
    // 自定义词库始终用 "<bank>::<word>" 作为独立进度 key，不与内置词库共用
    if (bucket.indexOf('custom:') === 0) return bucket + '::' + word;
    var owner = ownerBucketOf(word);
    return owner === bucket ? word : bucket + '::' + word;
  }
  function allBankIds() {
    var ids = BANK_IDS.slice();
    customBanks.forEach(function (b) {
      if (ids.indexOf(b.bankId) === -1) ids.push(b.bankId);
    });
    return ids;
  }
  function getBankCatalog() {
    if (!_bankCatalog) {
      _bankCatalog = {};
      allBankIds().forEach(function (b) { _bankCatalog[b] = { list: [], map: {} }; });
      WORDS.forEach(function (w) {
        if (!w.theme) {
          _bankCatalog.all.list.push(w); _bankCatalog.all.map[w.word] = w;
          if (_bankCatalog[w.level]) { _bankCatalog[w.level].list.push(w); _bankCatalog[w.level].map[w.word] = w; }
        } else if (_bankCatalog[w.theme]) {
          _bankCatalog[w.theme].list.push(w); _bankCatalog[w.theme].map[w.word] = w;
        }
      });
    }
    return _bankCatalog;
  }
  function bankWordList(bank) { var c = getBankCatalog()[bank]; return c ? c.list : []; }
  function lookupWord(bank, word) { var c = getBankCatalog()[bank]; return c ? c.map[word] : null; }
  function progressOf(bank, word) { return store.progress[progKey(bank, word)] || null; }

  /* ------------------------------ 本机存储（按账号分 key） ------------------------------ */
  function defaultStore() { return GA.defaultStore(); }
  function saveStore() {
    try { localStorage.setItem(storeKey, JSON.stringify(store)); } catch (e) { /* 忽略隐私模式等异常 */ }
  }
  var activeId = null;   // 当前标签页使用的账号 id；null = 游客
  var storeKey = '';
  var pendingSync = false;
  var store = null;

  function loadActive() {
    var auth = GA.loadAuth();
    activeId = GA.resolveTabAccount(auth);
    storeKey = GA.dataKeyFor(activeId);
    store = GA.loadData(activeId);
    loadCustomBanksForActive();
    pendingSync = false;
  }
  loadActive();

  function todayStats(ts) {
    var k = dateKey(new Date(ts || Date.now()));
    if (!store.daily[k]) store.daily[k] = { cards: 0, good: 0, newWords: 0, newByBank: {} };
    var d = store.daily[k];
    if (!d.newByBank || typeof d.newByBank !== 'object') d.newByBank = {};
    return d;
  }
  function peekToday() {
    return store.daily[dateKey()] || { cards: 0, good: 0, newWords: 0, newByBank: {} };
  }
  function todayNewInBank(t, bank) { return (t && t.newByBank && t.newByBank[bank]) || 0; }

  // 每个词库各自保存未完成的那一组（store.sessions[bank]）
  function getSession(bank) {
    bank = bank || currentBank();
    return (store.sessions && store.sessions[bank]) || null;
  }
  function setSession(bank, sess) {
    if (!store.sessions) store.sessions = {};
    if (sess) store.sessions[bank] = sess; else delete store.sessions[bank];
    // store.session 只作为“当前词库分组”的镜像，兼容旧读取方式
    if (bank === currentBank()) store.session = sess || null;
  }

  /* ------------------------------ 词库与进度 ------------------------------ */
  function learnedCount(bank) {
    if (bank === undefined) return Object.keys(store.progress).length;
    var n = 0;
    bankWordList(bank).forEach(function (w) {
      if (store.progress[progKey(bank, w.word)]) n++;
    });
    return n;
  }
  function masteredCount(bank) {
    var n = 0;
    if (bank === undefined) {
      for (var id in store.progress) {
        var gp = store.progress[id];
        if (gp && gp.box >= MASTER_BOX) n++;
      }
      return n;
    }
    bankWordList(bank).forEach(function (w) {
      var p = store.progress[progKey(bank, w.word)];
      if (p && p.box >= MASTER_BOX) n++;
    });
    return n;
  }
  function dueIds(now, bank) {
    if (bank === undefined) bank = currentBank();
    var list = [];
    bankWordList(bank).forEach(function (w) {
      var p = store.progress[progKey(bank, w.word)];
      if (p && typeof p.due === 'number' && p.due <= now) list.push({ id: w.word, due: p.due });
    });
    list.sort(function (a, b) { return a.due - b.due; });
    return list.map(function (x) { return x.id; });
  }
  function newPool(bank) {
    bank = bank || currentBank();
    var pool = bankWordList(bank).filter(function (w) {
      return !store.progress[progKey(bank, w.word)];
    });
    if (bank !== 'all') return shuffle(pool);
    // “全部”时由易到难：A2 → B1 → B2 → C1，同一级别内随机
    var out = [];
    LEVELS.forEach(function (lv) {
      out = out.concat(shuffle(pool.filter(function (w) { return w.level === lv; })));
    });
    return out;
  }
  function resumable(bank) {
    var s = getSession(bank);
    return !!(s && s.queue && s.idx < s.queue.length);
  }
  function availInfo(now) {
    now = now || Date.now();
    var bank = currentBank();
    var t = peekToday();
    var pool = newPool(bank);
    var used = todayNewInBank(t, bank); // 新词额度按词库独立计算
    var newLeft = Math.max(0, Math.min(DAILY_NEW - used, pool.length));
    return { bank: bank, due: dueIds(now, bank).length, newAvail: newLeft, poolLeft: pool.length, todayNew: used };
  }
  function calcStreak() {
    var day = new Date();
    var guard = 0;
    if ((peekToday().cards || 0) < DAILY_GOAL) day.setDate(day.getDate() - 1);
    var streak = 0;
    while (guard++ < 3650) {
      var k = dateKey(day);
      var d = store.daily[k];
      if (d && (d.cards || 0) >= DAILY_GOAL) {
        streak++;
        day.setDate(day.getDate() - 1);
      } else break;
    }
    return streak;
  }

  /* ------------------------------ 组卷 ------------------------------ */
  function buildSession(free) {
    var now = Date.now();
    var bank = currentBank();
    var queue = [];
    if (free) {
      var learned = bankWordList(bank).filter(function (w) { return !!store.progress[progKey(bank, w.word)]; });
      queue = shuffle(learned).slice(0, SESSION_MAX).map(function (w) {
        return { id: w.word, isNew: false, free: true };
      });
    } else {
      var due = dueIds(now, bank).slice(0, SESSION_MAX);
      var t = peekToday();
      var pool = newPool(bank);
      var used = todayNewInBank(t, bank);
      var takeNew = Math.max(0, Math.min(DAILY_NEW - used, pool.length, SESSION_MAX - due.length));
      var news = pool.slice(0, takeNew).map(function (w) { return w.word; });
      var dueSh = shuffle(due);
      var newSh = shuffle(news);
      var i = 0, j = 0;
      while (i < dueSh.length || j < newSh.length) {
        if (i < dueSh.length) queue.push({ id: dueSh[i++], isNew: false });
        if (j < newSh.length) queue.push({ id: newSh[j++], isNew: true });
      }
    }
    var sess = { bank: bank, queue: queue, idx: 0, results: [], startedAt: now, free: !!free };
    setSession(bank, sess);
    saveStore();
    return sess;
  }

  /* ------------------------------ 运行时状态 ------------------------------ */
  var el = {};
  var state = 'home';      // home | study | done
  var card = null;         // 当前词条
  var item = null;         // 当前队列项
  var phase = 'typing';    // typing | correct | revealed
  var attempts = 0;
  var hintStep = 0;
  var hintUsed = false;
  var lockUntil = 0;       // 防止一次 Enter 连跳两屏
  var judging = false;     // 答错后的 2 秒判错展示中：逐字母标色，随后自动清空
  var wrongMark = null;    // 当前输入逐字母对错：'ok'（淡绿）| 'bad'（淡红）
  var wrongTimer = null;   // 判错展示 → 自动清空的延时器
  var WRONG_MARK_MS = 2000; // 答错后标色保留时长（毫秒）
  var autoTimer = null;    // 答对后朗读例句，读完自动进入下一词的定时器
  var autoToken = 0;       // 朗读/自动跳转的“代次”，用来作废旧回调

  /* ------------------------------ 视图切换 ------------------------------ */
  function showView(name) {
    state = name;
    ['home', 'study', 'done'].forEach(function (n) {
      var v = document.getElementById('view-' + n);
      if (v) v.classList.toggle('active', n === name);
    });
    window.scrollTo(0, 0);
  }

  function goHome() {
    clearAuto();
    if (pendingSync) { pendingSync = false; store = GA.loadData(activeId); }
    renderHome();
    showView('home');
    updateAccountUI();
  }

  function goLearn() {
    if (state === 'study') return;
    var bank = currentBank();
    if (resumable(bank)) {
      showView('study');
      loadCard();
      return;
    }
    var info = availInfo();
    var free = !(info.due + info.newAvail > 0);
    if (!free) buildSession(false);
    else {
      if (learnedCount(bank) === 0) { goHome(); return; } // 无词可学
      buildSession(true);
    }
    var sess = getSession(bank);
    if (!sess || !sess.queue.length) { setSession(bank, null); saveStore(); goHome(); return; }
    showView('study');
    loadCard();
  }

  /* ------------------------------ 首页渲染 ------------------------------ */
  function renderProficiency(bank) {
    var counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    var learned = 0, mastered = 0;
    bankWordList(bank).forEach(function (w) {
      var p = store.progress[progKey(bank, w.word)];
      if (!p) return;
      learned += 1;
      var st = starsForBox(p.box);
      counts[st] += 1;
      if (p.box >= MASTER_BOX) mastered += 1;
    });
    if (el.profSub) {
      el.profSub.textContent = bankLabel(bank) + ' · 已学 ' + learned + ' 词' +
        (counts[0] ? ' · 待巩固 ' + counts[0] + ' 词' : '') + ' · 已掌握 ' + mastered + ' 词（5★）';
    }
    if (el.profTiers) {
      el.profTiers.innerHTML = STAR_TIERS.map(function (m) {
        return '<div class="prof-tier' + (counts[m.stars] ? '' : ' empty') + '" data-stars="' + m.stars + '">' +
          '<div class="prof-stars">' + starsHtml(m.stars) + '</div>' +
          '<b class="prof-count">' + counts[m.stars] + '</b>' +
          '<span class="prof-range">' + m.range + '</span>' +
          '<span class="prof-note">' + m.note + '</span>' +
          '</div>';
      }).join('');
    }
  }

  function renderHome() {
    var t = peekToday();
    var bank = currentBank();
    var info = availInfo();
    var goal = DAILY_GOAL;
    var pct = Math.max(0, Math.min(1, t.cards / goal));
    var bankLearned = learnedCount(bank);

    el.ringFg.style.strokeDasharray = RING_C.toFixed(2);
    el.ringFg.style.strokeDashoffset = (RING_C * (1 - pct)).toFixed(2);
    el.todayCards.textContent = String(t.cards);
    el.ringGoal.textContent = '/ ' + goal + ' 张';
    el.statLearned.textContent = String(bankLearned);
    el.statMastered.textContent = String(masteredCount(bank));
    el.statAcc.textContent = t.cards ? Math.round(t.good / t.cards * 100) + '%' : '—';
    el.homeStreak.textContent = '连续达标 ' + calcStreak() + ' 天';

    var d = new Date();
    el.todayDate.textContent = (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' +
      ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];

    var startLabel, startMeta, note;
    var hasWork = info.due + info.newAvail > 0;
    var sess = getSession(bank);
    var label = bankLabel(bank);
    if (resumable(bank)) {
      var left = sess.queue.length - sess.idx;
      startLabel = '继续上次学习';
      startMeta = '还剩 ' + left + ' 张卡片';
      note = '「' + label + '」上次还有 ' + left + ' 张卡片没做完，点按钮接着来。';
    } else if (hasWork) {
      startLabel = '开始学习';
      startMeta = '复习 ' + info.due + ' · 新词 ' + info.newAvail;
      if (bank === 'starter') {
        // 零基础词库：每个词都直接标中文意思
        if (info.due === 0) note = '今天先学 ' + info.newAvail + ' 个零基础新词：看中文意思，把英文单词拼出来。';
        else if (info.newAvail === 0) note = '来复习 ' + info.due + ' 个到期单词，每个词都会直接标出中文意思。';
        else note = '先复习 ' + info.due + ' 个到期单词，再学 ' + info.newAvail + ' 个新词，每个词都会标出中文意思。';
      } else if (info.due === 0) note = '今天先学 ' + info.newAvail + ' 个新词：读句意，把空格里的单词拼出来。';
      else if (info.newAvail === 0) note = '今天的新词已经学完，来复习 ' + info.due + ' 个到期单词。';
      else note = '先复习 ' + info.due + ' 个到期单词，再学 ' + info.newAvail + ' 个新词。';
    } else {
      startLabel = '自由复习';
      startMeta = '从已学单词里随机抽 ' + Math.min(SESSION_MAX, bankLearned) + ' 张';
      if (bankLearned === 0) {
        startLabel = '开始学习';
        startMeta = '暂无可用单词';
        note = '「' + label + '」里还没有可学的单词，换个词库试试。';
      } else if (info.todayNew >= DAILY_NEW && info.due === 0) {
        note = '「' + label + '」今天的 ' + DAILY_NEW + ' 个新词和到期复习都完成了，可以自由复习巩固。';
      } else {
        note = '「' + label + '」里没有更多新词了，可以自由复习已学单词。';
      }
    }
    el.startLabel.textContent = startLabel;
    el.startMeta.textContent = startMeta;
    el.tcNote.textContent = note;
    el.btnStart.disabled = !(resumable(bank) || hasWork || bankLearned > 0);

    var chips = document.querySelectorAll('.lv');
    Array.prototype.forEach.call(chips, function (b) {
      b.classList.toggle('active', b.getAttribute('data-level') === bank);
    });

    // 当前词库概况 + 熟练度分布
    var bankTotal = WORDS.filter(function (w) { return wordInBank(w, bank); }).length;
    if (el.bankSummary) {
      el.bankSummary.textContent = '当前词库：' + label + ' · 已学 ' + bankLearned + ' / ' + bankTotal +
        ' · 已掌握 ' + masteredCount(bank) + ' · 今日新词 ' + info.todayNew + ' / ' + DAILY_NEW;
    }
    renderProficiency(bank);
  }

  /* ------------------------------ 卡片渲染 ------------------------------ */
  function renderSentence(mode) {
    var parts = String(card.sentence).split('___');
    var before = esc(parts[0] || '');
    var after = esc(parts.slice(1).join('___') || '');
    var blank;
    if (mode === 'correct') blank = '<span class="blank correct">' + esc(card.answer) + '</span>';
    else if (mode === 'revealed') blank = '<span class="blank reveal">' + esc(card.answer) + '</span>';
    else {
      var w = Math.max(2, Math.min(String(card.answer).length, 14));
      blank = '<span class="blank" style="min-width:' + w + 'ch"></span>';
    }
    el.sentence.innerHTML = before + blank + after;
  }

  function renderSlots() {
    var ans = String(card.answer).toLowerCase();
    var maxLetters = norm(ans).length;
    var typed = norm(el.input.value).slice(0, maxLetters);
    var editable = (phase === 'typing' && !judging) || phase === 'copy';
    var li = 0, html = '';
    for (var i = 0; i < ans.length; i++) {
      var ch = ans.charAt(i);
      if (ch >= 'a' && ch <= 'z') {
        var shown = typed.charAt(li) || '';
        var cls = 'slot';
        if (!shown && phase === 'typing' && !judging) {
          if (hintStep >= 1 && li === 0) { shown = ch; cls += ' ghost'; }
          else if (card.theme === 'starter' && hintStep >= 2 && li === maxLetters - 1) { shown = ch; cls += ' ghost'; }
        }
        if (shown && judging && wrongMark) cls += wrongMark[li] === 'ok' ? ' ok' : ' bad';
        if (editable && li === typed.length) cls += ' active';
        html += '<span class="' + cls + '">' + esc(shown) + '</span>';
        li++;
      } else {
        html += '<span class="slot sep">' + esc(ch) + '</span>';
      }
    }
    el.slots.innerHTML = html;
  }

  function updateProgress() {
    var s = store.session;
    if (!s) return;
    var total = s.queue.length;
    var done = Math.min(s.idx, total);
    el.barFill.style.width = Math.round((done / Math.max(1, total)) * 100) + '%';
    el.studyCount.textContent = Math.min(done + 1, total) + ' / ' + total;
  }

  // 手机模式（触屏/窄屏）：软键盘会遮住下半屏，答错后主动收起并让它留在底部，不自动再弹出
  function isMobileMode() {
    try {
      if (window.matchMedia) {
        if (window.matchMedia('(pointer: coarse)').matches) return true;
        if (window.matchMedia('(max-width: 600px)').matches) return true;
      }
    } catch (e) {}
    return false;
  }

  function blurInput() {
    try { el.input.blur(); } catch (e) {}
  }

  // 手机端答错清空后重新唤起软键盘，方便直接照着拼；先 blur 再 focus，避免“已聚焦但键盘没弹”
  function reopenInputOnMobile() {
    if (!isMobileMode()) { focusInput(); return; }
    blurInput();
    setTimeout(function () {
      if (state === 'study' && (phase === 'copy' || phase === 'typing') && !judging) focusInput();
    }, 60);
  }

  function focusInput() {
    if ((phase !== 'typing' && phase !== 'copy') || state !== 'study' || judging) return;
    try { el.input.focus({ preventScroll: true }); } catch (e) { try { el.input.focus(); } catch (e2) {} }
  }

  function setActions(mode) {
    if (mode === 'typing') {
      el.actions.className = 'actions split';
      el.btnReveal.hidden = false;
      el.btnReveal.disabled = false;
      el.btnCheck.hidden = false;
      el.btnNext.hidden = true;
      el.copyTip.hidden = true;
      el.btnCheck.disabled = norm(el.input.value).length === 0;
    } else if (mode === 'copy') {
      el.actions.className = 'actions center';
      el.btnReveal.hidden = true;
      el.btnCheck.hidden = true;
      el.btnNext.hidden = true;
      el.copyTip.hidden = false;
    } else {
      el.actions.className = 'actions center';
      el.btnReveal.hidden = true;
      el.btnCheck.hidden = true;
      el.btnNext.hidden = false;
      el.copyTip.hidden = true;
      el.btnNext.disabled = false;
      el.btnNext.innerHTML = '继续 <kbd>Enter</kbd>';
    }
  }

  function loadCard() {
    clearAuto();
    var s = store.session;
    if (!s || s.idx >= s.queue.length) { finishSession(); return; }
    item = s.queue[s.idx];
    card = lookupWord(s.bank || currentBank(), item.id);
    if (!card) { // 词库缺词：跳过
      s.idx += 1; saveStore(); loadCard(); return;
    }
    phase = 'typing';
    attempts = 0; hintStep = 0; hintUsed = false; lockUntil = 0;
    judging = false; wrongMark = null;

    el.cardLevel.textContent = card.theme ? bankLabel(card.theme) : card.level;
    el.cardType.textContent = item.free ? '自由复习' : (item.isNew ? '新词' : '复习');
    el.cardType.className = 'chip ' + (item.isNew ? 'chip-new' : 'chip-review');
    el.cardPos.textContent = card.pos;

    renderSentence('blank');
    el.sentenceZh.innerHTML = '<span class="zh-mark" aria-hidden="true">译</span><span>' + esc(card.sentenceZh) + '</span>';

    // 零基础词库：一开始就标出中文意思；提示改为“首字母 + 尾字母”
    var isStarter = card.theme === 'starter';
    if (el.starterHint) {
      el.starterHint.hidden = !isStarter;
      el.starterHint.innerHTML = isStarter ? '中文意思 <b>' + esc(card.zh) + '</b>' : '';
    }
    el.btnHint.title = isStarter ? '提示：先给首字母，再给尾字母' : '提示：先给首字母，再给词义';

    el.slotsWrap.className = 'slots-wrap' + (norm(card.answer).length >= 12 ? ' long' : '');
    el.input.value = '';
    el.input.readOnly = false;
    el.input.maxLength = norm(card.answer).length;
    el.feedback.className = 'feedback';
    el.feedback.textContent = '';
    el.detail.hidden = true;
    el.hintChips.innerHTML = '';
    el.btnHint.disabled = false;
    el.hintCount.textContent = '2';

    setActions('typing');
    renderSlots();
    updateProgress();

    el.card.classList.remove('card-in');
    void el.card.offsetWidth; // 重新触发入场动画
    el.card.classList.add('card-in');

    focusInput();
  }

  /* ------------------------------ 记忆曲线 ------------------------------ */
  function applyResult(it, w, result, now, free) {
    var s = store.session;
    var sBank = (s && s.bank) || currentBank();
    var pKey = progKey(sBank, it.id);
    var p = store.progress[pKey];
    if (!p) {
      p = store.progress[pKey] = { box: 0, due: 0, seen: 0, good: 0, hard: 0, again: 0, first: now };
    }
    p.seen = (p.seen || 0) + 1;
    if (result === 'good') {
      p.good = (p.good || 0) + 1;
      if (free) p.box = Math.max(1, p.box || 0);       // 自由复习不额外升级
      else p.box = Math.min(MAX_BOX, (p.box || 0) + 1); // 答对升一档，最高 120 天
    } else if (result === 'hard') {
      p.hard = (p.hard || 0) + 1;
      p.box = Math.max(1, p.box || 0);                 // 用过提示：不升级也不降档
    } else {
      p.again = (p.again || 0) + 1;
      p.box = Math.max(0, (p.box || 0) - 1);           // 答错/看答案：降一档，最低 0 档
    }
    if (result === 'again' && p.box === 0) p.due = now + RETRY_DELAY; // 0 档约 10 分钟后重练
    else p.due = now + INTERVALS[p.box] * DAY;
    p.last = now;

    var d = todayStats(now);
    d.cards += 1;
    if (result === 'good') d.good += 1;
    if (it.isNew) {
      d.newWords += 1;
      d.newByBank[sBank] = (d.newByBank[sBank] || 0) + 1; // 新词额度按词库独立计数
    }

    s.results.push({
      id: it.id, isNew: !!it.isNew, free: !!it.free,
      result: result, hint: hintUsed, attempts: attempts
    });

    if (result === 'again') {
      // 没记住的词隔几张再考一次；同一个词一组内最多追加两次，避免无限循环
      var againTimes = 0;
      for (var k = 0; k < s.results.length; k++) {
        if (s.results[k].id === it.id && s.results[k].result === 'again') againTimes += 1;
      }
      if (againTimes <= 2) {
        var at = Math.min(s.queue.length, s.idx + 5);
        s.queue.splice(at, 0, { id: it.id, isNew: false, free: !!it.free });
      }
    }

    var label;
    if (result === 'again' && p.box === 0) label = '约 10 分钟后';
    else {
      var days = INTERVALS[p.box];
      label = days === 1 ? '明天' : days + ' 天后';
    }
    return { p: p, label: label, box: p.box, stars: starsForBox(p.box) };
  }

  /* ------------------------------ 作答 ------------------------------ */
  function onInput() {
    if (!card || (phase !== 'typing' && phase !== 'copy') || judging) return;
    var raw = el.input.value;
    var clean = raw.toLowerCase().replace(/[^a-z]/g, '');
    var max = norm(card.answer).length;
    if (clean.length > max) clean = clean.slice(0, max);
    if (clean !== raw) el.input.value = clean;
    renderSlots();
    if (phase === 'typing') {
      if (el.feedback.classList.contains('bad')) {
        el.feedback.className = 'feedback';
        el.feedback.textContent = '';
      }
      el.btnCheck.disabled = clean.length === 0;
    } else if (phase === 'copy') {
      if (clean.length === max) {
        evaluateCopy(false);
      } else if (el.feedback.classList.contains('bad')) {
        // 用户开始修改拼写，恢复提示语
        el.feedback.className = 'feedback info';
        el.feedback.textContent = '对照上面的答案，把单词完整拼写出来。';
      }
    }
  }

  function answerIsCorrect(guess) {
    var accepted = [card.answer].concat(card.alts || []);
    for (var i = 0; i < accepted.length; i++) {
      if (norm(accepted[i]) === guess) return true;
    }
    return false;
  }

  // typing 阶段提交：拼对直接通过；拼错先逐字母标对错 2 秒，再自动清空并进入“照着拼一遍”阶段
  function submitTyping() {
    if (state !== 'study' || phase !== 'typing' || !card || judging) return;
    if (Date.now() < lockUntil) return;
    var guess = norm(el.input.value);
    if (!guess) return;
    if (answerIsCorrect(guess)) {
      finishCard((!hintUsed && attempts === 0) ? 'good' : 'hard');
    } else {
      attempts += 1;
      markWrong(guess);
    }
  }

  // “不会，显示答案”
  function revealByUser() {
    if (state !== 'study' || phase !== 'typing' || !card || judging) return;
    if (Date.now() < lockUntil) return;
    startCopy('reveal');
  }

  // 答错时的反馈：立即把每个已输入字母标成淡绿（对）/ 淡红（错），2 秒后自动清空输入框。
  // typing 阶段清空后进入 copy 阶段（显示答案、照着拼一遍）；copy 阶段清空后留在原地重拼。
  function markWrong(guess) {
    var ans = norm(card.answer);
    var marks = [];
    for (var i = 0; i < guess.length; i++) {
      marks[i] = guess.charAt(i) === ans.charAt(i) ? 'ok' : 'bad';
    }
    wrongMark = marks;
    judging = true;
    el.input.readOnly = true;
    // 手机上答错立即收起软键盘（键盘收回底部），避免挡住下方内容；电脑端保持输入框焦点
    if (isMobileMode()) blurInput();
    el.btnReveal.disabled = true;
    el.btnCheck.disabled = true;
    renderSlots();
    el.slotsWrap.classList.remove('shake');
    void el.slotsWrap.offsetWidth;
    el.slotsWrap.classList.add('shake');
    // 标色停留期间不在输入框下方显示文字提示，只看字母颜色
    el.feedback.className = 'feedback';
    el.feedback.textContent = '';
    if (wrongTimer) clearTimeout(wrongTimer);
    var wasTyping = phase === 'typing';
    wrongTimer = setTimeout(function () {
      wrongTimer = null;
      judging = false;
      wrongMark = null;
      el.btnReveal.disabled = false;
      if (state !== 'study' || !card) return;
      if (wasTyping) {
        if (phase !== 'typing') return;
        startCopy('wrong');
      } else if (phase === 'copy') {
        el.input.value = '';
        el.input.readOnly = false;
        el.slotsWrap.classList.remove('shake');
        renderSlots();
        el.feedback.className = 'feedback info';
        el.feedback.textContent = '对照上面的答案，把单词完整拼写出来。';
        // 清空后重新弹出键盘，用户可以直接重输
        reopenInputOnMobile();
      }
    }, WRONG_MARK_MS);
  }

  // 显示答案，并进入 copy 阶段：必须把单词正确拼写一遍才能继续
  function startCopy(reason) {
    lockUntil = Date.now() + 180;
    phase = 'copy';
    var s = store.session;
    var info = applyResult(item, card, 'again', Date.now(), !!(s && s.free));
    var isLong = norm(card.answer).length >= 12;

    renderSentence('revealed');
    el.slotsWrap.className = 'slots-wrap copy' + (isLong ? ' long' : '');
    el.input.value = '';
    el.input.readOnly = false;
    el.input.maxLength = norm(card.answer).length;
    renderSlots();
    fillDetail(info);

    el.feedback.className = 'feedback ' + (reason === 'wrong' ? 'bad' : 'info');
    el.feedback.textContent = reason === 'wrong'
      ? '拼写不对，答案已经显示出来了。照上面的拼写打一遍，就能进入下一词。'
      : '答案已经显示出来了。把单词正确拼写一遍，就会进入下一词。';
    el.btnHint.disabled = true;
    setActions('copy');
    saveStore();
    // 答错清空后（含手机端）重新弹出键盘，直接照拼；点“显示答案”进入时手机端不自动弹，先看答案
    if (reason === 'wrong') reopenInputOnMobile();
    else if (!isMobileMode()) focusInput();
    manualSpeak(card.word);
  }

  // copy 阶段：检查是否照着答案拼对
  function evaluateCopy(fromEnter) {
    if (state !== 'study' || phase !== 'copy' || !card || judging) return;
    var guess = norm(el.input.value);
    if (!guess) {
      if (fromEnter) nudgeCopy('先把这个单词完整拼写出来。');
      return;
    }
    if (guess === norm(card.answer)) { copySuccess(); return; }
    markWrong(guess);
  }

  function nudgeCopy(msg) {
    el.feedback.className = 'feedback bad';
    el.feedback.textContent = msg;
    el.slotsWrap.classList.remove('shake');
    void el.slotsWrap.offsetWidth;
    el.slotsWrap.classList.add('shake');
    focusInput();
  }

  // copy 阶段拼对了：变绿，朗读整句，读完自动进入下一词
  function copySuccess() {
    if (phase !== 'copy') return;
    phase = 'correct';
    lockUntil = Date.now() + 300;
    var isLong = norm(card.answer).length >= 12;
    renderSentence('correct');
    el.slotsWrap.className = 'slots-wrap correct' + (isLong ? ' long' : '');
    el.input.readOnly = true;
    try { el.input.blur(); } catch (e) {}
    renderSlots();
    el.feedback.className = 'feedback good';
    el.feedback.textContent = '拼写正确。正在朗读例句，读完自动进入下一词。';
    setActions('answered');
    saveStore();
    readSentenceThenAdvance();
  }

  // typing 阶段一次拼对（或仅用过提示）
  function finishCard(result) {
    if (!card || !item) return;
    clearAuto();
    lockUntil = Date.now() + 260;
    var s = store.session;
    phase = 'correct';
    var info = applyResult(item, card, result, Date.now(), !!(s && s.free));
    var isLong = norm(card.answer).length >= 12;

    renderSentence('correct');
    el.input.value = card.answer;
    el.input.readOnly = true;
    try { el.input.blur(); } catch (e) {}
    el.slotsWrap.className = 'slots-wrap correct' + (isLong ? ' long' : '');
    renderSlots();
    fillDetail(info);

    el.feedback.className = 'feedback good';
    el.feedback.textContent = result === 'good'
      ? '一次写对，漂亮。正在朗读例句，读完自动进入下一词。'
      : '答对了。用过提示的词会安排得更早复习，正在朗读例句…';

    el.btnHint.disabled = true;
    setActions('answered');
    saveStore();
    readSentenceThenAdvance();
  }

  function fillDetail(info) {
    el.detailWord.textContent = card.word;
    var inflected = norm(card.answer) !== norm(card.word);
    el.detailForm.hidden = !inflected;
    el.detailForm.textContent = inflected ? '句中形式 · ' + card.answer : '';
    el.detailPhon.textContent = card.phonetic;
    el.detailPhon.hidden = !card.phonetic; // 短语可能没有词典音标，空着就隐藏
    el.detailPos.textContent = card.pos;
    el.detailZh.textContent = card.zh;
    if (el.detailStars) {
      el.detailStars.innerHTML = '<span class="detail-stars-label">熟练度</span>' + starsHtml(info.stars) +
        '<span class="detail-stars-text">' + starLabel(info.stars) + '</span>';
    }
    el.detailSched.textContent = '下次复习 · ' + info.label + (info.box >= MASTER_BOX ? ' · 已掌握' : '');
    el.detail.hidden = false;
  }

  function nextCard() {
    if (state !== 'study' || phase === 'typing' || phase === 'copy') return;
    if (Date.now() < lockUntil) return;
    clearAuto();
    lockUntil = Date.now() + 220;
    var s = store.session;
    if (!s) { goHome(); return; }
    s.idx += 1;
    saveStore();
    if (s.idx >= s.queue.length) { finishSession(); return; }
    loadCard();
  }

  /* ------------------------------ 结算 ------------------------------ */
  function finishSession() {
    var s = getSession(currentBank());
    if (!s) { goHome(); return; }
    var results = s.results || [];
    var good = 0, again = 0, total = results.length;
    var newIds = {}, firstOrder = [], marks = {};
    var rank = { again: 0, hard: 1, good: 2 };

    results.forEach(function (r) {
      if (r.result === 'good') good += 1;
      if (r.result === 'again') again += 1;
      if (r.isNew) newIds[r.id] = true;
      if (!(r.id in marks)) { firstOrder.push(r.id); marks[r.id] = r.result; }
      else if (rank[r.result] < rank[marks[r.id]]) marks[r.id] = r.result; // 取更保守的结果
    });

    var acc = total ? Math.round((good / total) * 100) : 0;
    var secs = Math.max(1, Math.round((Date.now() - s.startedAt) / 1000));
    var dur = secs < 60 ? secs + ' 秒' : Math.floor(secs / 60) + ' 分 ' + (secs % 60) + ' 秒';

    el.doneTitle.textContent = (total > 0 && good === total) ? '全对，漂亮！' : '这一组完成了';
    el.doneSub.textContent = total + ' 张卡片 · 用时 ' + dur + ' · ' + (s.free ? '自由复习' : '今日学习');
    el.doneGood.textContent = String(good);
    el.doneNew.textContent = String(Object.keys(newIds).length);
    el.doneAgain.textContent = String(again);
    el.doneAcc.textContent = acc + '%';

    var doneBank = s.bank || currentBank();
    el.doneWords.innerHTML = firstOrder.map(function (id) {
      var w = lookupWord(doneBank, id);
      if (!w) return '';
      var m = marks[id];
      var label = m === 'good' ? '记住了' : (m === 'hard' ? '有点卡' : '没记住');
      var pr = store.progress[progKey(doneBank, id)];
      var st = starsForBox(pr && pr.box);
      return '<div class="dw-row">' +
        '<span class="dw-word">' + esc(w.word) + '</span>' +
        '<span class="dw-pos">' + esc(w.pos) + '</span>' +
        '<span class="dw-zh">' + esc(w.zh) + '</span>' +
        '<span class="dw-stars" aria-label="熟练度 ' + st + ' 星">' + starsHtml(st) + '</span>' +
        '<span class="dw-mark ' + m + '">' + label + '</span>' +
        '</div>';
    }).join('');

    setSession(s.bank || currentBank(), null);
    saveStore();

    var info = availInfo();
    var more = info.due + info.newAvail > 0;
    el.btnAgain.innerHTML = (more ? '再来一组' : '自由复习一组') + ' <kbd>Enter</kbd>';
    el.btnAgain.hidden = !(more || learnedCount(currentBank()) > 0);

    showView('done');
  }

  /* ------------------------------ 提示 ------------------------------ */
  function onHint() {
    if (state !== 'study' || phase !== 'typing' || !card || hintStep >= 2 || judging) return;
    hintStep += 1;
    hintUsed = true;
    var chip = document.createElement('span');
    chip.className = 'hint-chip';
    if (hintStep === 1) chip.textContent = '首字母 · ' + String(card.answer).charAt(0).toUpperCase();
    else if (card.theme === 'starter') chip.textContent = '尾字母 · ' + String(card.answer).charAt(card.answer.length - 1).toUpperCase();
    else chip.textContent = '词义 · ' + card.zh;
    el.hintChips.appendChild(chip);
    el.hintCount.textContent = String(2 - hintStep);
    el.btnHint.disabled = hintStep >= 2;
    renderSlots();
    if (isFinePointer()) focusInput();
  }

  /* ------------------------------ 发音与整句朗读 ------------------------------ */
  // Android 原生壳（WebView 没有 Web Speech API）通过 window.GuessNative 调用系统 TextToSpeech：
  //   GuessNative.speak(text, id) → 读完/出错时回调 window.__guessNativeSpeechDone(id)；GuessNative.stop() 立即停止。
  var nativeSpeechCb = {};
  var nativeSpeechSeq = 0;
  window.__guessNativeSpeechDone = function (id) {
    var cb = nativeSpeechCb[id];
    if (cb) { delete nativeSpeechCb[id]; cb(); }
  };
  function hasNativeTTS() {
    return !!(window.GuessNative && typeof window.GuessNative.speak === 'function');
  }
  function stopNativeSpeech() {
    nativeSpeechCb = {};
    try { if (window.GuessNative && typeof window.GuessNative.stop === 'function') window.GuessNative.stop(); } catch (e) {}
  }

  function stopSpeech() {
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
  }

  // 作废待执行的自动跳转，并停止当前朗读
  function clearAuto() {
    autoToken += 1;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
    judging = false;
    wrongMark = null;
    if (Object.keys(nativeSpeechCb).length) stopNativeSpeech();
    stopSpeech();
  }

  // 朗读英文；onDone 只会回调一次（读完、出错、或引擎迟迟不开口都会回调）
  function speak(text, onDone) {
    var finished = false;
    var startGuard = null, endGuard = null;
    function finish() {
      if (finished) return;
      finished = true;
      if (startGuard) { clearTimeout(startGuard); startGuard = null; }
      if (endGuard) { clearTimeout(endGuard); endGuard = null; }
      if (onDone) { try { onDone(); } catch (e) {} }
    }
    if (!text) {
      finish();
      return;
    }
    if (hasNativeTTS()) {
      var nid = 'n' + (++nativeSpeechSeq);
      nativeSpeechCb[nid] = finish;
      var nWords = String(text).trim().split(/\s+/).length;
      setTimeout(function () { // 兜底：原生层迟迟不回调时也继续流程
        var cb = nativeSpeechCb[nid];
        if (cb) { delete nativeSpeechCb[nid]; cb(); }
      }, 6000 + nWords * 1000);
      try { window.GuessNative.speak(String(text), nid); }
      catch (e) { delete nativeSpeechCb[nid]; finish(); }
      return;
    }
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      finish();
      return;
    }
    try {
      var synth = window.speechSynthesis;
      synth.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.92;
      u.pitch = 1;
      var voices = synth.getVoices() || [];
      var pick = null, i;
      for (i = 0; i < voices.length; i++) {
        if (/^en[-_]US/i.test(voices[i].lang) && /Samantha|Alex|Google US English|Aria|Jenny|Natural/i.test(voices[i].name)) { pick = voices[i]; break; }
      }
      if (!pick) {
        for (i = 0; i < voices.length; i++) {
          if (/^en[-_]/i.test(voices[i].lang)) { pick = voices[i]; break; }
        }
      }
      if (pick) u.voice = pick;
      u.onstart = function () {
        if (finished) return;
        if (startGuard) { clearTimeout(startGuard); startGuard = null; }
        var words = String(text).trim().split(/\s+/).length;
        endGuard = setTimeout(finish, 1600 + words * 650); // 个别浏览器丢 onend 时的兜底
      };
      u.onend = finish;
      u.onerror = finish;
      startGuard = setTimeout(finish, 1800); // 引擎一直没开口（无语音包/被策略拦截）就继续流程
      synth.speak(u);
    } catch (e) {
      finish();
    }
  }

  // 手动播放（朗读按钮等），不触发自动跳转
  function manualSpeak(text) {
    clearAuto();
    speak(text);
  }

  // 答对后：完整朗读整句例句，读完自动进入下一词；按 Enter / 点按钮可跳过
  function readSentenceThenAdvance() {
    clearAuto();
    var token = autoToken;
    var sentence = String(card.sentence).replace('___', card.answer);
    el.btnNext.innerHTML = '跳过朗读 <kbd>Enter</kbd>';
    speak(sentence, function () {
      if (token !== autoToken || state !== 'study' || phase !== 'correct') return;
      autoTimer = setTimeout(function () {
        autoTimer = null;
        if (token !== autoToken || state !== 'study' || phase !== 'correct') return;
        lockUntil = 0;
        nextCard();
      }, 420);
    });
  }

  /* ------------------------------ 事件 ------------------------------ */
  function onInputKey(e) {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 中文输入法选词时的 Enter 不提交
    e.preventDefault();
    e.stopPropagation();
    if (state !== 'study' || Date.now() < lockUntil) return;
    if (phase === 'typing') {
      if (norm(el.input.value)) submitTyping();
      else revealByUser();
    } else if (phase === 'copy') {
      evaluateCopy(true);
    } else {
      nextCard();
    }
  }

  function onDocKey(e) {
    if (e.key !== 'Enter' || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (el.authModal && !el.authModal.hidden) return; // 账号弹窗打开时不触发学习页快捷键
    if (el.vocabModal && !el.vocabModal.hidden) return; // 词汇本弹窗打开时同样不触发
    if (el.bankModal && !el.bankModal.hidden) return; // 上传词库弹窗打开时同样不触发
    if (state === 'done') {
      e.preventDefault();
      if (Date.now() < lockUntil) return;
      lockUntil = Date.now() + 300;
      if (!el.btnAgain.hidden) goLearn();
      return;
    }
    if (state !== 'study') return;
    if (phase === 'typing' || phase === 'copy') {
      if (e.target === el.input) return; // 由输入框自己的 keydown 处理
      if (e.target && /^(BUTTON|A|INPUT|TEXTAREA)$/.test(e.target.tagName || '')) return;
      e.preventDefault();
      if (Date.now() < lockUntil) return;
      if (phase === 'copy') { evaluateCopy(true); return; }
      if (norm(el.input.value)) submitTyping();
      else revealByUser();
    } else {
      e.preventDefault();
      nextCard();
    }
  }

  /* ------------------------------ 账号（本机多账号，进度按账号隔离） ------------------------------ */
  var authView = 'login';       // login | register | account
  var authError = '';
  var switchTargetId = null;
  var switchError = '';
  var authDraft = { loginName: '', regName: '' };
  var toastTimer = null;

  function currentAccount() {
    if (!activeId) return null;
    return GA.findById(GA.loadAuth(), activeId);
  }
  function firstChar(name) {
    var s = String(name == null ? '' : name).trim();
    return s ? s.charAt(0).toUpperCase() : '?';
  }
  function avatarStyle(name) {
    var h = 0, s = String(name || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return 'background:hsl(' + h + ', 48%, 88%);color:hsl(' + h + ', 45%, 30%)';
  }
  function updateAccountUI() {
    if (!el.accountBtn) return;
    var acc = currentAccount();
    if (acc) {
      el.accountBtn.className = 'account-btn signed';
      el.accountBtn.innerHTML = '<span class="avatar" style="' + avatarStyle(acc.name) + '">' + esc(firstChar(acc.name)) + '</span>' +
        '<span class="acc-name">' + esc(acc.name) + '</span>' +
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
      el.accountBtn.setAttribute('aria-label', '当前账号：' + acc.name + '，点击管理或切换账号');
    } else {
      el.accountBtn.className = 'account-btn';
      el.accountBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-3.3 3.6-6 8-6s8 2.7 8 6"/></svg><span>登录 / 注册</span>';
      el.accountBtn.setAttribute('aria-label', '登录或注册账号');
    }
  }
  function toast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); toastTimer = null; }, 2400);
  }
  function guestLearnedCount() {
    var g = GA.loadData(null);
    return Object.keys(g.progress || {}).length;
  }

  // 切换当前标签页使用的账号：先保存当前账号进度，再载入目标账号的数据
  function applyActiveAccount(id) {
    saveStore();
    var auth = GA.loadAuth();
    var target = id ? GA.findById(auth, id) : null;
    activeId = target ? target.id : null;
    auth.lastId = activeId;
    GA.saveAuth(auth);
    GA.setTabAccount(activeId);
    storeKey = GA.dataKeyFor(activeId);
    store = GA.loadData(activeId);
    customBanks = readCustomBanks(activeId);
    rebuildRuntime();
    sanitizeCurrentBank();
    if (el.customChips) renderCustomChips();
    if (el.bankModal && !el.bankModal.hidden) renderBankList();
    saveStore(); // 确保该账号（或游客区）的数据 key 已落地
    pendingSync = false;
    clearAuto();
    renderHome();
    showView('home');
    updateAccountUI();
  }

  function errHtml(msg, id) {
    return '<p class="auth-error' + (msg ? ' show' : '') + '" id="' + id + '" role="alert">' + esc(msg || '') + '</p>';
  }

  function renderAuthModal() {
    if (!el.authBody) return;
    var html = '';
    if (authView === 'login') {
      html =
        '<p class="modal-eyebrow">账号登录</p>' +
        '<h2 class="modal-title" id="authTitle">欢迎回来</h2>' +
        '<p class="modal-sub">登录后继续自己的背单词进度。进度按账号独立保存在本机浏览器。</p>' +
        '<form class="auth-form" data-form="login" novalidate>' +
          '<label class="field"><span>用户名</span><input id="loginName" type="text" autocomplete="username" maxlength="20" placeholder="输入用户名" value="' + esc(authDraft.loginName || '') + '"></label>' +
          '<label class="field"><span>密码</span><input id="loginPass" type="password" autocomplete="current-password" maxlength="64" placeholder="输入密码"></label>' +
          errHtml(authError, 'authError') +
          '<button class="btn primary auth-submit" type="submit">登录</button>' +
        '</form>' +
        '<p class="auth-alt">还没有账号？<button type="button" class="link-inline" data-action="to-register">注册一个</button></p>' +
        '<p class="auth-hint">不登录也可以继续以游客身份学习，游客进度单独保存在本机。</p>';
    } else if (authView === 'register') {
      var carryHtml = '';
      if (activeId) {
        carryHtml = '<p class="auth-note">注册后将切换到新账号，当前账号的进度会原样保留。</p>';
      } else {
        var guestN = guestLearnedCount();
        if (guestN > 0) {
          carryHtml = '<label class="check"><input id="regCarry" type="checkbox" checked><span>把本机游客进度（已学 ' + guestN + ' 个单词）转入新账号</span></label>';
        }
      }
      html =
        '<p class="modal-eyebrow">注册账号</p>' +
        '<h2 class="modal-title" id="authTitle">创建本机账号</h2>' +
        '<p class="modal-sub">每个账号有自己独立的学习进度，可以在首页右上角随时切换。</p>' +
        '<form class="auth-form" data-form="register" novalidate>' +
          '<label class="field"><span>用户名</span><input id="regName" type="text" autocomplete="username" maxlength="20" placeholder="2–20 位中文、字母、数字或下划线" value="' + esc(authDraft.regName || '') + '"></label>' +
          '<label class="field"><span>密码</span><input id="regPass" type="password" autocomplete="new-password" maxlength="64" placeholder="至少 6 位"></label>' +
          '<label class="field"><span>确认密码</span><input id="regPass2" type="password" autocomplete="new-password" maxlength="64" placeholder="再输入一次密码"></label>' +
          carryHtml +
          errHtml(authError, 'authError') +
          '<button class="btn primary auth-submit" type="submit">注册并登录</button>' +
        '</form>' +
        '<p class="auth-alt">已经有账号了？<button type="button" class="link-inline" data-action="to-login">直接登录</button></p>';
    } else {
      var acc = currentAccount();
      if (!acc) { authView = 'login'; renderAuthModal(); return; }
      var auth = GA.loadAuth();
      var created = new Date(acc.createdAt || Date.now());
      var today = peekToday();
      var others = auth.accounts.filter(function (a) { return a.id !== acc.id; });
      var rows = others.map(function (a) {
        var d = GA.loadData(a.id);
        var learned = Object.keys(d.progress || {}).length;
        return '<div class="acct-row' + (switchTargetId === a.id ? ' picked' : '') + '">' +
          '<span class="avatar" style="' + avatarStyle(a.name) + '">' + esc(firstChar(a.name)) + '</span>' +
          '<div class="acct-row-main"><b>' + esc(a.name) + '</b><span>已学 ' + learned + ' 个单词</span></div>' +
          (switchTargetId === a.id ? '' : '<button class="btn small ghost" type="button" data-action="pick" data-id="' + esc(a.id) + '">切换</button>') +
          '</div>';
      }).join('');
      var picked = switchTargetId ? GA.findById(auth, switchTargetId) : null;
      var switchForm = '';
      if (picked) {
        switchForm =
          '<form class="switch-form" data-form="switch" novalidate>' +
            '<label class="field"><span>输入「' + esc(picked.name) + '」的密码以切换</span>' +
              '<input id="switchPass" type="password" autocomplete="off" maxlength="64" placeholder="密码"></label>' +
            errHtml(switchError, 'switchError') +
            '<div class="switch-actions">' +
              '<button class="btn ghost small" type="button" data-action="switch-cancel">取消</button>' +
              '<button class="btn primary small" type="submit">确认切换</button>' +
            '</div>' +
          '</form>';
      }
      html =
        '<p class="modal-eyebrow">账号管理</p>' +
        '<h2 class="modal-title" id="authTitle">' + esc(acc.name) + '</h2>' +
        '<div class="acct-card">' +
          '<span class="avatar lg" style="' + avatarStyle(acc.name) + '">' + esc(firstChar(acc.name)) + '</span>' +
          '<div class="acct-card-info"><b>' + esc(acc.name) + '</b><span>注册于 ' + created.getFullYear() + '年' + (created.getMonth() + 1) + '月' + created.getDate() + '日 · 进度保存在本机</span></div>' +
        '</div>' +
        '<div class="acct-stats">' +
          '<div><b>' + learnedCount() + '</b><span>已学单词</span></div>' +
          '<div><b>' + masteredCount() + '</b><span>已掌握</span></div>' +
          '<div><b>' + today.cards + '</b><span>今日卡片</span></div>' +
        '</div>' +
        '<div class="acct-section">' +
          '<h3>切换账号<small>本机共 ' + auth.accounts.length + ' 个账号</small></h3>' +
          (others.length ? '<div class="acct-list">' + rows + '</div>' : '<p class="acct-empty">本机还没有其他账号，可以再注册一个。</p>') +
          switchForm +
        '</div>' +
        '<div class="acct-actions">' +
          '<button class="btn ghost" type="button" data-action="to-register">注册新账号</button>' +
          '<button class="btn ghost danger" type="button" data-action="logout">退出登录（回到游客）</button>' +
        '</div>' +
        '<p class="auth-hint">每个账号的进度独立保存。想同时用两个账号，可以在另一个标签页里切换到另一个账号，两边互不影响。</p>';
    }
    el.authBody.innerHTML = html;
  }

  function openAuth(view) {
    if (!el.authModal) return;
    authView = view || (activeId ? 'account' : 'login');
    authError = ''; switchTargetId = null; switchError = '';
    renderAuthModal();
    el.authModal.hidden = false;
    document.body.classList.add('modal-open');
    focusFirstField(authView === 'register' ? 'regName' : (authView === 'login' ? 'loginName' : ''));
  }
  function closeAuth() {
    if (!el.authModal) return;
    el.authModal.hidden = true;
    document.body.classList.remove('modal-open');
    switchTargetId = null; switchError = ''; authError = '';
  }
  function focusFirstField(id) {
    if (!id) return;
    var n = el.authBody.querySelector('#' + id);
    if (n) { try { n.focus(); } catch (e) {} }
  }
  function showFormError(id, msg) {
    var node = el.authBody.querySelector('#' + id);
    if (node) {
      node.textContent = msg || '';
      if (msg) node.classList.add('show'); else node.classList.remove('show');
    } else {
      renderAuthModal();
    }
  }

  function doLogin() {
    var nameEl = el.authBody.querySelector('#loginName');
    var passEl = el.authBody.querySelector('#loginPass');
    var name = nameEl ? nameEl.value : '';
    var pass = passEl ? passEl.value : '';
    authDraft.loginName = name;
    var auth = GA.loadAuth();
    var res = GA.authenticate(auth, name, pass);
    if (res.error) {
      authError = res.error;
      showFormError('authError', res.error);
      if (passEl) { passEl.value = ''; try { passEl.focus(); } catch (e) {} }
      return;
    }
    authError = '';
    GA.saveAuth(auth);
    var displayName = res.account.name;
    applyActiveAccount(res.account.id);
    closeAuth();
    toast('已登录：' + displayName);
  }

  function doRegister() {
    var nameEl = el.authBody.querySelector('#regName');
    var p1 = el.authBody.querySelector('#regPass');
    var p2 = el.authBody.querySelector('#regPass2');
    var carryEl = el.authBody.querySelector('#regCarry');
    var name = nameEl ? nameEl.value : '';
    var pass = p1 ? p1.value : '';
    var pass2 = p2 ? p2.value : '';
    authDraft.regName = name;
    if (pass !== pass2) {
      authError = '两次输入的密码不一致';
      showFormError('authError', authError);
      if (p2) { p2.value = ''; try { p2.focus(); } catch (e) {} }
      return;
    }
    var auth = GA.loadAuth();
    var res = GA.createAccount(auth, name, pass);
    if (res.error) { authError = res.error; showFormError('authError', res.error); return; }
    authError = '';
    var id = res.account.id;
    if (carryEl && carryEl.checked && !activeId) {
      // 把游客进度转入新账号，并清空游客区
      var guest = GA.loadData(null);
      var carried = GA.defaultStore();
      carried.progress = guest.progress || {};
      carried.daily = guest.daily || {};
      carried.settings = guest.settings || { level: 'all' };
      carried.sessions = {};
      carried.session = null;
      GA.saveData(id, carried);
      GA.saveData(null, GA.defaultStore());
      // 自定义词库也一起转入新账号（取消勾选时留在游客区）
      var guestCustom = readCustomBanks(null);
      if (guestCustom.length) {
        try {
          writeCustomBanks(id, guestCustom);
          localStorage.removeItem(GA.customKeyFor(null));
        } catch (e) { /* 空间不足就保持原样 */ }
      }
      store = GA.loadData(null); // 内存里的游客数据同步清空，避免切号时把旧值写回游客区
    }
    var displayName = res.account.name;
    GA.saveAuth(auth);
    applyActiveAccount(id);
    closeAuth();
    toast('已注册并登录：' + displayName);
  }

  function doSwitch() {
    var target = switchTargetId ? GA.findById(GA.loadAuth(), switchTargetId) : null;
    if (!target) { switchTargetId = null; switchError = ''; renderAuthModal(); return; }
    var passEl = el.authBody.querySelector('#switchPass');
    var pass = passEl ? passEl.value : '';
    if (!GA.verifyPassword(target, pass)) {
      switchError = '密码不正确，再试一次';
      showFormError('switchError', switchError);
      if (passEl) { passEl.value = ''; try { passEl.focus(); } catch (e) {} }
      return;
    }
    var auth = GA.loadAuth();
    var acc = GA.findById(auth, target.id);
    if (acc) acc.lastLoginAt = Date.now();
    GA.saveAuth(auth);
    switchTargetId = null; switchError = '';
    applyActiveAccount(target.id);
    closeAuth();
    toast('已切换到：' + target.name);
  }

  function doLogout() {
    var acc = currentAccount();
    applyActiveAccount(null);
    closeAuth();
    toast(acc ? '已退出「' + acc.name + '」，当前为游客模式' : '已回到游客模式');
  }

  function onAuthSubmit(e) {
    e.preventDefault();
    var f = e.target && e.target.getAttribute ? e.target.getAttribute('data-form') : '';
    if (f === 'login') doLogin();
    else if (f === 'register') doRegister();
    else if (f === 'switch') doSwitch();
  }

  function onAuthClick(e) {
    if (e.target === el.authModal) { closeAuth(); return; }
    var t = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!t) return;
    var act = t.getAttribute('data-action');
    if (act === 'close') { closeAuth(); }
    else if (act === 'to-register') { authView = 'register'; authError = ''; switchTargetId = null; switchError = ''; renderAuthModal(); focusFirstField('regName'); }
    else if (act === 'to-login') { authView = 'login'; authError = ''; switchTargetId = null; switchError = ''; renderAuthModal(); focusFirstField('loginName'); }
    else if (act === 'pick') { switchTargetId = t.getAttribute('data-id'); switchError = ''; renderAuthModal(); focusFirstField('switchPass'); }
    else if (act === 'switch-cancel') { switchTargetId = null; switchError = ''; renderAuthModal(); }
    else if (act === 'logout') { doLogout(); }
  }

  function onModalKey(e) {
    if (e.key !== 'Escape') return;
    if (el.authModal && !el.authModal.hidden) { e.preventDefault(); closeAuth(); return; }
    if (el.vocabModal && !el.vocabModal.hidden) { e.preventDefault(); closeVocab(); return; }
    if (el.bankModal && !el.bankModal.hidden) { e.preventDefault(); closeBankModal(); }
  }

  // 其他标签页改动账号或当前账号的进度时同步（同一账号开在多个标签页时保持一致）
  function onStorage(e) {
    if (!e || !e.key) return;
    if (e.key === GA.AUTH_KEY) {
      var auth = GA.loadAuth();
      if (activeId && !GA.findById(auth, activeId)) { applyActiveAccount(null); return; }
      updateAccountUI();
      if (state === 'home') renderHome();
      if (el.authModal && !el.authModal.hidden && authView === 'account') renderAuthModal();
    } else if (e.key === storeKey) {
      if (state === 'study') { pendingSync = true; }
      else {
        store = GA.loadData(activeId);
        if (state === 'home') renderHome();
      }
    } else if (activeId !== undefined && e.key === GA.customKeyFor(activeId)) {
      // 其他标签页上传/删除了当前账号的自定义词库
      customBanks = readCustomBanks(activeId);
      rebuildRuntime();
      sanitizeCurrentBank();
      if (el.customChips) renderCustomChips();
      if (el.bankModal && !el.bankModal.hidden) renderBankList();
      if (state === 'home') renderHome();
    }
  }

  function onReset() {
    var acc = currentAccount();
    var who = acc ? '账号「' + acc.name + '」' : '游客区';
    var ok = window.confirm('确定要清空' + who + '的学习记录吗？只影响当前' + (acc ? '账号' : '游客进度') + '，其他账号不受影响，且无法恢复。');
    if (!ok) return;
    store = defaultStore();
    saveStore();
    goHome();
  }

  /* ------------------------------ 自定义词库（上传 CSV） ------------------------------ */
  var BANK_FIELDS = [
    { key: 'word', aliases: ['word', '单词', '词', '英文', '英文单词'] },
    { key: 'phonetic', aliases: ['phonetic', '音标', '读音', 'ipa'] },
    { key: 'pos', aliases: ['pos', '词性'] },
    { key: 'zh', aliases: ['zh', '释义', '中文', '中文释义', '中文意思', '意思', '翻译', 'meaning'] },
    { key: 'sentence', aliases: ['sentence', '例句', '英文例句'] },
    { key: 'answer', aliases: ['answer', '答案', '填空', '句中形式', '单词形式'] },
    { key: 'sentenceZh', aliases: ['sentencezh', '例句翻译', '例句中文', '例句释义', '例句意思', '句子翻译', '翻译例句'] },
    { key: 'alts', aliases: ['alts', '可接受拼写', '其他拼写', '备选拼写'] }
  ];

  function findCustomBank(bankId) {
    for (var i = 0; i < customBanks.length; i++) {
      if (customBanks[i].bankId === bankId) return customBanks[i];
    }
    return null;
  }

  function readCustomBanks(id) {
    var raw = null;
    try { raw = localStorage.getItem(GA.customKeyFor(id)); } catch (e) { return []; }
    if (!raw) return [];
    try {
      var obj = JSON.parse(raw);
      var arr = obj && Array.isArray(obj.banks) ? obj.banks : [];
      var out = [];
      arr.forEach(function (b) {
        if (!b || typeof b.id !== 'string' || typeof b.name !== 'string' || !Array.isArray(b.words)) return;
        var words = b.words.filter(function (w) {
          return w && typeof w.word === 'string' && typeof w.zh === 'string' &&
            typeof w.sentence === 'string' && typeof w.sentenceZh === 'string' && typeof w.answer === 'string';
        });
        if (!words.length) return;
        out.push({
          id: b.id, bankId: 'custom:' + b.id, name: b.name,
          createdAt: b.createdAt || Date.now(), words: words
        });
      });
      return out;
    } catch (e) { return []; }
  }

  function writeCustomBanks(id, list) {
    var payload = {
      banks: list.map(function (b) {
        return { id: b.id, name: b.name, createdAt: b.createdAt, words: b.words };
      })
    };
    localStorage.setItem(GA.customKeyFor(id), JSON.stringify(payload)); // 空间不足时会抛异常，由调用方处理
  }

  // 把内置词库与当前账号的自定义词库合成运行时 WORDS，并重建词库目录
  function rebuildRuntime() {
    WORDS.length = 0;
    Array.prototype.push.apply(WORDS, BASE_WORDS);
    customBanks.forEach(function (b) {
      b.words.forEach(function (w) {
        var e = {};
        for (var k in w) { if (Object.prototype.hasOwnProperty.call(w, k)) e[k] = w[k]; }
        e.theme = b.bankId;
        e.level = 'CUSTOM';
        e.group = e.group || b.name;
        WORDS.push(e);
      });
    });
    _bankCatalog = null;
  }

  function loadCustomBanksForActive() {
    customBanks = readCustomBanks(activeId);
    rebuildRuntime();
    sanitizeCurrentBank();
  }

  // 当前选中的自定义词库被删掉（或换了账号）时，回退到「全部」
  function sanitizeCurrentBank() {
    var b = currentBank();
    if (b && b.indexOf('custom:') === 0 && !findCustomBank(b)) {
      store.settings.level = 'all';
      store.session = getSession('all');
      saveStore();
    }
  }

  function renderCustomChips() {
    if (!el.customChips) return;
    if (!customBanks.length) {
      el.customChips.innerHTML = '<span class="custom-empty">还没有自定义词库，点右侧上传</span>';
      return;
    }
    el.customChips.innerHTML = customBanks.map(function (b) {
      return '<button class="lv custom-chip" type="button" data-level="' + esc(b.bankId) + '">' +
        esc(b.name) + '<span class="lv-n">' + b.words.length + '</span></button>';
    }).join('');
  }

  function renderBankList() {
    if (!el.customBankList) return;
    if (!customBanks.length) {
      el.customBankList.innerHTML = '<p class="acct-empty">还没有自定义词库，上传一个 CSV 就会出现在这里。</p>';
      return;
    }
    el.customBankList.innerHTML = customBanks.map(function (b) {
      return '<div class="bk-row">' +
        '<div class="bk-main"><b>' + esc(b.name) + '</b><span>' + b.words.length + ' 个词 · 独立进度</span></div>' +
        '<button class="btn ghost small danger" type="button" data-bank-del="' + esc(b.bankId) + '">删除</button>' +
        '</div>';
    }).join('');
  }

  function setBankMsg(msg, kind) {
    if (!el.bankMsg) return;
    el.bankMsg.className = 'bank-msg' + (msg ? ' show ' + (kind || 'bad') : '');
    el.bankMsg.innerHTML = msg || '';
  }

  function openBankModal() {
    if (!el.bankModal) return;
    setBankMsg('');
    if (el.bankNameInput) el.bankNameInput.value = '';
    if (el.bankFile) el.bankFile.value = '';
    renderBankList();
    el.bankModal.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeBankModal() {
    if (!el.bankModal) return;
    el.bankModal.hidden = true;
    if ((!el.authModal || el.authModal.hidden) && (!el.vocabModal || el.vocabModal.hidden)) {
      document.body.classList.remove('modal-open');
    }
  }

  function onBankModalClick(e) {
    if (e.target === el.bankModal) { closeBankModal(); return; }
    var t = e.target && e.target.closest ? e.target.closest('[data-bank-close],[data-bank-del]') : null;
    if (!t) return;
    if (t.hasAttribute('data-bank-close')) { closeBankModal(); return; }
    deleteCustomBank(t.getAttribute('data-bank-del'));
  }

  function deleteCustomBank(bankId) {
    var bank = findCustomBank(bankId);
    if (!bank) return;
    var okDel = window.confirm('确定删除自定义词库「' + bank.name + '」吗？这个词库的学习进度也会一起删除，且无法恢复。');
    if (!okDel) return;
    var next = customBanks.filter(function (b) { return b.bankId !== bankId; });
    try { writeCustomBanks(activeId, next); }
    catch (e) { setBankMsg(esc('删除失败：' + (e && e.message || e)), 'bad'); return; }
    customBanks = next;
    var prefix = bankId + '::';
    for (var k in store.progress) {
      if (k.indexOf(prefix) === 0) delete store.progress[k];
    }
    if (store.sessions && store.sessions[bankId]) delete store.sessions[bankId];
    if (store.settings.level === bankId) store.settings.level = 'all';
    rebuildRuntime();
    store.session = getSession(currentBank());
    saveStore();
    renderCustomChips();
    renderBankList();
    renderHome();
    toast('已删除自定义词库「' + bank.name + '」');
  }

  /* ---------- CSV 解析 / 校验 / 导入 ---------- */
  function parseCsvRows(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var firstLine = text.split(/\r?\n/)[0] || '';
    var delim = (firstLine.indexOf('\t') !== -1 && firstLine.indexOf(',') === -1) ? '\t' : ',';
    var rows = [], row = [], field = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
        } else field += ch;
      } else if (ch === '"' && field === '') {
        inQ = true;
      } else if (ch === delim) {
        row.push(field); field = '';
      } else if (ch === '\n') {
        row.push(field); rows.push(row); row = []; field = '';
      } else if (ch === '\r') {
        // skip CR
      } else field += ch;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) {
      return r.some(function (c) { return String(c).trim() !== ''; });
    });
  }

  function normalizeHeader(h) {
    return String(h == null ? '' : h).replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, '');
  }

  function decodeBankBuffer(buf) {
    if (!buf || buf.byteLength === 0) return '';
    var TD = window.TextDecoder || (typeof TextDecoder !== 'undefined' ? TextDecoder : null);
    if (TD) {
      try { return new TD('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, ''); }
      catch (e) {
        try { return new TD('gbk').decode(buf).replace(/^\uFEFF/, ''); }
        catch (e2) { try { return new TD('utf-8').decode(buf).replace(/^\uFEFF/, ''); } catch (e3) { return null; } }
      }
    }
    try {
      var bytes = new Uint8Array(buf), enc = '';
      for (var i = 0; i < bytes.length; i++) enc += '%' + ('0' + bytes[i].toString(16)).slice(-2);
      return decodeURIComponent(enc).replace(/^\uFEFF/, '');
    } catch (e4) { return null; }
  }

  function buildBankFromText(text, filename, nameInput) {
    var rows = parseCsvRows(text);
    if (!rows.length) return { error: '文件是空的。请下载模板，按固定格式填写后再上传。' };
    var header = rows[0].map(normalizeHeader);
    var col = {};
    header.forEach(function (h, idx) {
      for (var i = 0; i < BANK_FIELDS.length; i++) {
        var f = BANK_FIELDS[i];
        if (f.aliases.indexOf(h) !== -1 && col[f.key] === undefined) { col[f.key] = idx; break; }
      }
    });
    var required = ['word', 'zh', 'sentence', 'sentenceZh'];
    var missing = required.filter(function (k) { return col[k] === undefined; });
    if (missing.length) {
      return { error: '表头缺少必需的列：' + esc(missing.join('、')) + '。<br>请下载模板，第一行保持：<code>word,phonetic,pos,zh,sentence,answer,sentenceZh,alts</code>' };
    }
    var dataRows = [];
    for (var r = 1; r < rows.length; r++) dataRows.push({ line: r + 1, cells: rows[r] });
    if (!dataRows.length) return { error: '文件里没有单词数据，请至少填写一行。' };
    if (dataRows.length > MAX_CUSTOM_WORDS) {
      return { error: '一次最多上传 ' + MAX_CUSTOM_WORDS + ' 个词，当前有 ' + dataRows.length + ' 行，请拆分后上传。' };
    }
    if (customBanks.length >= MAX_CUSTOM_BANKS) {
      return { error: '最多保存 ' + MAX_CUSTOM_BANKS + ' 个自定义词库，请先在下方删除不用的词库。' };
    }
    var WORD_RE = /^[A-Za-z](?:[A-Za-z '&-]*[A-Za-z])?$/;
    var words = [], seen = {}, errors = [];
    function cellOf(cells, key) {
      var idx = col[key];
      if (idx === undefined) return '';
      return String(cells[idx] == null ? '' : cells[idx]).trim();
    }
    dataRows.forEach(function (dr) {
      if (errors.length >= 12) return;
      var line = dr.line, cells = dr.cells;
      var word = cellOf(cells, 'word').replace(/\s+/g, ' ');
      var zh = cellOf(cells, 'zh').replace(/\s+/g, ' ');
      var sentence = cellOf(cells, 'sentence').replace(/\s+/g, ' ').replace(/_{3,}/g, '___');
      var sentenceZh = cellOf(cells, 'sentenceZh').replace(/\s+/g, ' ');
      var phonetic = cellOf(cells, 'phonetic').replace(/\s+/g, ' ');
      var pos = cellOf(cells, 'pos').slice(0, 12) || (/[ ']/.test(word) ? 'phr.' : 'n.');
      var answer = cellOf(cells, 'answer').replace(/\s+/g, ' ') || word;
      var altsRaw = cellOf(cells, 'alts');
      if (!word) { errors.push('第 ' + line + ' 行：word 不能为空'); return; }
      if (!WORD_RE.test(word)) { errors.push('第 ' + line + ' 行：word 只能包含英文字母、空格、撇号或连字符（如 hang out、what\'s up）'); return; }
      if (!zh) { errors.push('第 ' + line + ' 行：zh 中文释义不能为空'); return; }
      if (!sentence) { errors.push('第 ' + line + ' 行：sentence 例句不能为空'); return; }
      var blanks = (sentence.match(/___/g) || []).length;
      if (blanks !== 1) { errors.push('第 ' + line + ' 行：sentence 里必须恰好有一个 ___ 作为空格（现在有 ' + blanks + ' 个）'); return; }
      if (!sentenceZh) { errors.push('第 ' + line + ' 行：sentenceZh 例句翻译不能为空'); return; }
      if (!WORD_RE.test(answer)) { errors.push('第 ' + line + ' 行：answer 只能包含英文字母、空格、撇号或连字符'); return; }
      var lettersW = word.replace(/[^a-z]/gi, '').length, lettersA = answer.replace(/[^a-z]/gi, '').length;
      if (lettersW > 24 || lettersA > 24) { errors.push('第 ' + line + ' 行：单词最多 24 个字母'); return; }
      if (sentence.length > 240 || sentenceZh.length > 240 || zh.length > 120) { errors.push('第 ' + line + ' 行：文字太长（例句/翻译最多 240 字符，释义最多 120 字符）'); return; }
      if (/[<>]/.test(word + zh + sentence + sentenceZh + answer + phonetic + pos)) { errors.push('第 ' + line + ' 行：不能包含 < 或 > 符号'); return; }
      // 例句其他位置不能已经出现答案（避免空格形同虚设）
      var rest = sentence.replace('___', ' ').toLowerCase();
      var ansLower = answer.toLowerCase();
      var escAns = ansLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp('(^|[^a-z])' + escAns + '([^a-z]|$)').test(rest)) {
        errors.push('第 ' + line + ' 行：例句其他位置已经出现了答案「' + answer + '」，请只保留空格处的一处');
        return;
      }
      var key = word.toLowerCase();
      if (seen[key]) { errors.push('第 ' + line + ' 行：单词「' + word + '」与第 ' + seen[key] + ' 行重复'); return; }
      seen[key] = line;
      if (phonetic) {
        if (!/^\/.+\/$/.test(phonetic)) phonetic = '/' + phonetic.replace(/^\/+|\/+$/g, '') + '/';
      }
      var alts = [];
      if (altsRaw) {
        altsRaw.split(/[|;；]/).forEach(function (a) {
          a = a.trim();
          if (!a || !WORD_RE.test(a)) return;
          if (a.replace(/[^a-z]/gi, '').toLowerCase() === answer.replace(/[^a-z]/gi, '').toLowerCase()) return;
          if (a.replace(/[^a-z]/gi, '').length > lettersA) return; // 比答案长会被输入框截断
          if (alts.indexOf(a) === -1) alts.push(a);
        });
      }
      var item = { word: word, phonetic: phonetic, pos: pos, zh: zh, sentence: sentence, answer: answer, sentenceZh: sentenceZh };
      if (alts.length) item.alts = alts;
      words.push(item);
    });
    if (errors.length) {
      return { error: '格式校验没通过，请修正后重新上传：<br>' + errors.map(esc).join('<br>') };
    }
    var fallback = String(filename || '').replace(/\.[^.]+$/, '').trim();
    var name = String(nameInput || '').trim().replace(/\s+/g, ' ') || fallback || '我的词库';
    name = name.slice(0, 20);
    var base = name, n = 2;
    while (customBanks.some(function (b) { return b.name === name; })) {
      name = base.slice(0, 15) + ' (' + n + ')';
      n++;
    }
    var id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return {
      bank: { id: id, bankId: 'custom:' + id, name: name, createdAt: Date.now(), words: words }
    };
  }

  function addCustomBank(text, filename, nameInput) {
    var res = buildBankFromText(text, filename, nameInput);
    if (res.error) return res;
    var bank = res.bank;
    var next = customBanks.concat([bank]);
    try { writeCustomBanks(activeId, next); }
    catch (e) {
      return { error: '保存失败：浏览器本地存储空间不足。请减少词条数量（建议单个词库不超过 2000 词）或删除旧的自定义词库后重试。' };
    }
    customBanks = next;
    rebuildRuntime();
    store.settings.level = bank.bankId;
    store.session = getSession(bank.bankId);
    saveStore();
    renderCustomChips();
    renderHome();
    if (el.bankFile) el.bankFile.value = '';
    if (el.bankNameInput) el.bankNameInput.value = '';
    closeBankModal();
    toast('已导入 ' + bank.words.length + ' 个词，并切换到「' + bank.name + '」');
    return { bank: bank };
  }

  function onBankFileChange() {
    var file = el.bankFile && el.bankFile.files && el.bankFile.files[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setBankMsg('文件太大（最大 3MB），请拆分后上传。', 'bad');
      el.bankFile.value = '';
      return;
    }
    var nameInput = el.bankNameInput ? el.bankNameInput.value : '';
    var reader = new FileReader();
    reader.onload = function () {
      var text = decodeBankBuffer(reader.result);
      if (text === null) {
        setBankMsg('文件读取失败：请确认是 UTF-8 或 GBK 编码的 CSV 文件。', 'bad');
        if (el.bankFile) el.bankFile.value = '';
        return;
      }
      var res = addCustomBank(text, file.name || '', nameInput);
      if (res.error) {
        setBankMsg(res.error, 'bad');
        if (el.bankFile) el.bankFile.value = '';
      }
    };
    reader.onerror = function () {
      setBankMsg('读取文件失败，请重试。', 'bad');
      if (el.bankFile) el.bankFile.value = '';
    };
    reader.readAsArrayBuffer(file);
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function templateCsvText() {
    var header = ['word', 'phonetic', 'pos', 'zh', 'sentence', 'answer', 'sentenceZh', 'alts'];
    var rows = [
      ['coffee', '/ˈkɒfi/', 'n.', '咖啡', "I'd like a cup of ___, please.", 'coffee', '请给我一杯咖啡。', ''],
      ['hang out', '/ˈhæŋ aʊt/', 'phr.', '一起玩；闲逛', 'Wanna ___ after work?', 'hang out', '下班后想一起出去玩吗？', ''],
      ['colour', '/ˈkʌlə(r)/', 'n.', '颜色', 'What ___ is your car?', 'colour', '你的车是什么颜色？', 'color']
    ];
    return '\uFEFF' + [header].concat(rows).map(function (r) {
      return r.map(csvCell).join(',');
    }).join('\r\n') + '\r\n';
  }

  function downloadTemplate() {
    try {
      var blob = new Blob([templateCsvText()], { type: 'text/csv;charset=utf-8' });
      var U = window.URL || window.webkitURL;
      if (!U || !U.createObjectURL) throw new Error('no blob url');
      var url = U.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'Guess自定义词库模板.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { U.revokeObjectURL(url); } catch (e) {} }, 1000);
    } catch (e) {
      setBankMsg('下载模板失败，请换一个浏览器试试，或按上面的表头手动新建 CSV。', 'bad');
    }
  }

  /* ------------------------------ 词库切换与词汇本 ------------------------------ */
  // 切换词库：已学单词的进度（store.progress）是所有词库共用的，不受切换影响；
  // 每个词库未学完的那一组各自保存在 store.sessions[bank] 里，切回来可以接着学。
  function switchBank(bank) {
    if (!bank || bank === currentBank()) return;
    store.settings.level = bank;
    store.session = getSession(bank);
    saveStore();
    renderHome();
  }

  function dueText(p, now) {
    now = now || Date.now();
    if (!p || !p.due) return '待学习';
    if (p.due <= now) return (p.box || 0) === 0 ? '待巩固，可重练' : '现在复习';
    var diff = p.due - now;
    if (diff < DAY) return '稍后复习';
    var days = Math.round(diff / DAY);
    if (days <= 1) return '明天复习';
    return days + ' 天后复习';
  }

  function renderVocabModal() {
    if (!el.vocabBody) return;
    var bank = currentBank();
    var list = [];
    bankWordList(bank).forEach(function (w) {
      var p = store.progress[progKey(bank, w.word)];
      if (p) list.push({ w: w, p: p });
    });
    list.sort(function (a, b) {
      var sa = starsForBox(a.p.box), sb = starsForBox(b.p.box);
      if (sb !== sa) return sb - sa;
      var ba = a.p.box || 0, bb = b.p.box || 0;
      if (bb !== ba) return bb - ba;
      return a.w.word < b.w.word ? -1 : (a.w.word > b.w.word ? 1 : 0);
    });
    var rows = list.map(function (x) {
      var st = starsForBox(x.p.box);
      return '<div class="vw-row" data-word="' + esc(x.w.word) + '" data-stars="' + st + '">' +
        '<div class="vw-main"><b>' + esc(x.w.word) + '</b><span>' + esc(x.w.pos) + ' · ' + esc(x.w.zh) + '</span></div>' +
        '<div class="vw-side">' + starsHtml(st) + '<small>' + starLabel(st) + ' · ' + dueText(x.p) + '</small></div>' +
        '</div>';
    }).join('');
    el.vocabBody.innerHTML =
      '<p class="modal-eyebrow">词汇本</p>' +
      '<h2 class="modal-title" id="vocabTitle">熟练度 · ' + esc(bankLabel(bank)) + '</h2>' +
      '<p class="modal-sub">当前词库已学 ' + learnedCount(bank) + ' 个单词，按熟练度从高到低排列。答对升一档，答错或看答案降一档。</p>' +
      (rows ? '<div class="vw-list">' + rows + '</div>' : '<p class="acct-empty">这个词库还没有学过的单词，先去学几个吧。</p>') +
      '<div class="vw-foot"><button class="btn ghost small" type="button" data-vocab-close>关闭</button></div>';
  }

  function openVocab() {
    if (!el.vocabModal) return;
    renderVocabModal();
    el.vocabModal.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeVocab() {
    if (!el.vocabModal) return;
    el.vocabModal.hidden = true;
    if (!el.authModal || el.authModal.hidden) document.body.classList.remove('modal-open');
  }

  function onVocabClick(e) {
    if (e.target === el.vocabModal) { closeVocab(); return; }
    var t = e.target && e.target.closest ? e.target.closest('[data-vocab-close]') : null;
    if (t) closeVocab();
  }

  function init() {
    el = {
      ringFg: $('#ringFg'),
      todayCards: $('#todayCards'),
      ringGoal: $('#ringGoal'),
      statLearned: $('#statLearned'),
      statMastered: $('#statMastered'),
      statAcc: $('#statAcc'),
      homeStreak: $('#homeStreak'),
      todayDate: $('#todayDate'),
      tcNote: $('#tcNote'),
      startLabel: $('#startLabel'),
      startMeta: $('#startMeta'),
      btnStart: $('#btnStart'),
      levelChips: $('#levelChips'),
      themeChips: $('#themeChips'),
      starterHint: $('#starterHint'),
      customChips: $('#customChips'),
      btnUploadBank: $('#btnUploadBank'),
      bankSummary: $('#bankSummary'),
      profSub: $('#profSub'),
      profTiers: $('#profTiers'),
      btnVocab: $('#btnVocab'),
      btnReset: $('#btnReset'),
      bankInfo: $('#bankInfo'),
      accountBtn: $('#accountBtn'),
      authModal: $('#authModal'),
      authBody: $('#authBody'),
      vocabModal: $('#vocabModal'),
      vocabBody: $('#vocabBody'),
      bankModal: $('#bankModal'),
      bankFile: $('#bankFile'),
      bankNameInput: $('#bankNameInput'),
      btnTemplate: $('#btnTemplate'),
      bankMsg: $('#bankMsg'),
      customBankList: $('#customBankList'),
      toast: $('#toast'),

      btnExit: $('#btnExit'),
      barFill: $('#studyBarFill'),
      studyCount: $('#studyCount'),
      card: $('#card'),
      cardLevel: $('#cardLevel'),
      cardType: $('#cardType'),
      cardPos: $('#cardPos'),
      sentence: $('#sentence'),
      sentenceZh: $('#sentenceZh'),
      btnHint: $('#hintBtn'),
      hintCount: $('#hintCount'),
      hintChips: $('#hintChips'),
      slotsWrap: $('#slotsWrap'),
      slots: $('#slots'),
      input: $('#answerInput'),
      feedback: $('#feedback'),
      actions: $('#actions'),
      btnReveal: $('#btnReveal'),
      btnCheck: $('#btnCheck'),
      btnNext: $('#btnNext'),
      copyTip: $('#copyTip'),
      detail: $('#detail'),
      detailWord: $('#detailWord'),
      detailForm: $('#detailForm'),
      detailPhon: $('#detailPhon'),
      detailPos: $('#detailPos'),
      detailZh: $('#detailZh'),
      detailStars: $('#detailStars'),
      detailSched: $('#detailSched'),
      btnSpeakWord: $('#btnSpeakWord'),
      btnSpeakSentence: $('#btnSpeakSentence'),

      doneTitle: $('#doneTitle'),
      doneSub: $('#doneSub'),
      doneGood: $('#doneGood'),
      doneNew: $('#doneNew'),
      doneAgain: $('#doneAgain'),
      doneAcc: $('#doneAcc'),
      doneWords: $('#doneWords'),
      btnDoneHome: $('#btnDoneHome'),
      btnAgain: $('#btnAgain')
    };

    // 词库统计：底部说明 + 按钮上的词数
    var counts = { all: 0, A2: 0, B1: 0, B2: 0, C1: 0, starter: 0, daily: 0, cet4: 0, cet6: 0, life: 0 };
    WORDS.forEach(function (w) {
      if (w.theme === 'starter') counts.starter += 1;
      else if (w.theme === 'daily') counts.daily += 1;
      else if (w.theme === 'cet4') counts.cet4 += 1;
      else if (w.theme === 'cet6') counts.cet6 += 1;
      else if (w.theme === 'life') counts.life += 1;
      else if (counts[w.level] != null) counts[w.level] += 1;
    });
    counts.all = counts.A2 + counts.B1 + counts.B2 + counts.C1;
    if (el.bankInfo) {
      el.bankInfo.textContent = '词库：零基础 ' + counts.starter + ' 词 · 四级 ' + counts.cet4 + ' 词 · 六级 ' + counts.cet6 + ' 词 · 生活口语 ' + counts.life + ' 词 · 分级 ' + counts.all + ' 词（A2 ' + counts.A2 + ' · B1 ' + counts.B1 +
        ' · B2 ' + counts.B2 + ' · C1 ' + counts.C1 + '）· 日常物品 ' + counts.daily + ' 词 · 学习进度按账号隔离保存在本机浏览器';
    }
    Array.prototype.forEach.call(document.querySelectorAll('#levelChips .lv, #themeChips .lv'), function (b) {
      var lv = b.getAttribute('data-level');
      var label = lv === 'all' ? '全部' : (THEME_LABELS[lv] || lv);
      b.innerHTML = esc(label) + '<span class="lv-n">' + (counts[lv] || 0) + '</span>';
    });
    renderCustomChips();

    el.btnStart.addEventListener('click', goLearn);
    el.btnReset.addEventListener('click', onReset);
    el.accountBtn.addEventListener('click', function () { openAuth(); });
    el.authModal.addEventListener('click', onAuthClick);
    el.authBody.addEventListener('submit', onAuthSubmit);
    document.addEventListener('keydown', onModalKey);
    window.addEventListener('storage', onStorage);
    function onChipClick(e) {
      var b = e.target.closest ? e.target.closest('.lv') : null;
      if (!b) return;
      switchBank(b.getAttribute('data-level') || 'all');
    }
    el.levelChips.addEventListener('click', onChipClick);
    if (el.themeChips) el.themeChips.addEventListener('click', onChipClick);
    if (el.customChips) el.customChips.addEventListener('click', onChipClick);
    if (el.btnVocab) el.btnVocab.addEventListener('click', openVocab);
    if (el.vocabModal) el.vocabModal.addEventListener('click', onVocabClick);
    if (el.btnUploadBank) el.btnUploadBank.addEventListener('click', openBankModal);
    if (el.bankModal) el.bankModal.addEventListener('click', onBankModalClick);
    if (el.btnTemplate) el.btnTemplate.addEventListener('click', downloadTemplate);
    if (el.bankFile) el.bankFile.addEventListener('change', onBankFileChange);

    el.btnExit.addEventListener('click', function () { saveStore(); goHome(); });
    el.btnHint.addEventListener('click', onHint);
    el.btnReveal.addEventListener('click', revealByUser);
    el.btnCheck.addEventListener('click', submitTyping);
    el.btnNext.addEventListener('click', nextCard);
    el.input.addEventListener('input', onInput);
    el.input.addEventListener('keydown', onInputKey);
    el.slotsWrap.addEventListener('click', function () {
      if (state === 'study' && phase === 'typing') focusInput();
    });
    // 答对后的朗读阶段再点发音按钮：重听一遍，听完仍会自动进入下一词
    el.btnSpeakWord.addEventListener('click', function () {
      if (!card) return;
      if (phase === 'correct') {
        clearAuto();
        var tk = autoToken;
        speak(card.word, function () {
          if (tk !== autoToken || phase !== 'correct') return;
          readSentenceThenAdvance();
        });
      } else {
        manualSpeak(card.word);
      }
    });
    el.btnSpeakSentence.addEventListener('click', function () {
      if (!card) return;
      if (phase === 'correct') readSentenceThenAdvance();
      else manualSpeak(String(card.sentence).replace('___', card.answer));
    });

    el.btnDoneHome.addEventListener('click', goHome);
    el.btnAgain.addEventListener('click', goLearn);
    document.addEventListener('keydown', onDocKey);

    // 语音列表通常异步加载，提前触发一次
    try { if ('speechSynthesis' in window) window.speechSynthesis.getVoices(); } catch (e) {}

    renderHome();
    showView('home');
    updateAccountUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
