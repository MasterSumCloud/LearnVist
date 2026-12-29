/*
 * GuessAuth —— 本机多账号与按账号隔离的学习数据
 * 账号列表：localStorage 'guess-auth-v1'
 * 当前标签页使用的账号：sessionStorage 'guess-active-account'（每个标签页独立，可同时开不同账号）
 * 学习数据：游客 'guess-vocab-v1'；账号 'guess-vocab-v1@u:<id>'
 */
(function () {
  'use strict';

  var GUEST_KEY = 'guess-vocab-v1';
  var DATA_PREFIX = 'guess-vocab-v1@u:';
  var AUTH_KEY = 'guess-auth-v1';
  var TAB_KEY = 'guess-active-account';
  var CUSTOM_PREFIX = 'guess-custom-v1';
  var HASH_ROUNDS = 1000;

  function read(area, key) {
    try { return window[area].getItem(key); } catch (e) { return null; }
  }
  function write(area, key, val) {
    try { window[area].setItem(key, val); return true; } catch (e) { return false; }
  }

  /* ---------------- 学习数据（按账号分 key） ---------------- */
  function defaultStore() {
    return { progress: {}, daily: {}, settings: { level: 'all' }, sessions: {}, session: null };
  }
  function normalizeStore(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (!obj.progress || typeof obj.progress !== 'object') obj.progress = {};
    if (!obj.daily || typeof obj.daily !== 'object') obj.daily = {};
    if (!obj.settings || typeof obj.settings !== 'object') obj.settings = { level: 'all' };
    if (typeof obj.settings.level !== 'string') obj.settings.level = 'all';
    var bank = obj.settings.level || 'all';
    if (!obj.sessions || typeof obj.sessions !== 'object') obj.sessions = {};
    // 旧版只有单个 session：迁移成“当前词库”的那一组
    if (obj.session && obj.session.queue && obj.session.queue.length && !obj.sessions[bank]) {
      if (!obj.session.bank) obj.session.bank = bank;
      obj.sessions[bank] = obj.session;
    }
    for (var k in obj.sessions) {
      var s = obj.sessions[k];
      if (!s || !s.queue || !s.queue.length) { delete obj.sessions[k]; continue; }
      if (!s.bank) s.bank = k;
    }
    // store.session 始终指向当前词库的分组（兼容旧数据与外部读取）
    obj.session = obj.sessions[bank] || null;
    // 每日统计：旧数据没有 newByBank 时，把已用的新词数归到当前词库
    for (var dk in obj.daily) {
      var day = obj.daily[dk];
      if (!day || typeof day !== 'object') { delete obj.daily[dk]; continue; }
      if (!day.newByBank || typeof day.newByBank !== 'object') {
        day.newByBank = {};
        if (day.newWords > 0) day.newByBank[bank] = day.newWords;
      }
    }
    return obj;
  }
  function dataKeyFor(id) {
    return id ? DATA_PREFIX + id : GUEST_KEY;
  }
  function customKeyFor(id) {
    return id ? CUSTOM_PREFIX + '@u:' + id : CUSTOM_PREFIX;
  }
  function loadData(id) {
    var raw = read('localStorage', dataKeyFor(id));
    if (!raw) return defaultStore();
    try { return normalizeStore(JSON.parse(raw)) || defaultStore(); } catch (e) { return defaultStore(); }
  }
  function saveData(id, data) {
    return write('localStorage', dataKeyFor(id), JSON.stringify(data));
  }

  /* ---------------- SHA-256 + 加盐迭代哈希 ---------------- */
  function sha256(input) {
    var enc = unescape(encodeURIComponent(String(input)));
    var bytes = [];
    var i;
    for (i = 0; i < enc.length; i++) bytes.push(enc.charCodeAt(i));
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var l = bytes.length;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(l / 0x20000000) >>> 0;
    var lo = (l << 3) >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
      (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    var w = new Array(64);
    var off, t, a, b, c, d, e, f, g, h, s0, s1, S0, S1, ch, maj, t1, t2;
    for (off = 0; off < bytes.length; off += 64) {
      for (t = 0; t < 16; t++) {
        w[t] = ((bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) | (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3]) | 0;
      }
      for (t = 16; t < 64; t++) {
        s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      a = H[0]; b = H[1]; c = H[2]; d = H[3]; e = H[4]; f = H[5]; g = H[6]; h = H[7];
      for (t = 0; t < 64; t++) {
        S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        ch = (e & f) ^ (~e & g);
        t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        maj = (a & b) ^ (a & c) ^ (b & c);
        t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '';
    for (i = 0; i < 8; i++) out += ('00000000' + (H[i] >>> 0).toString(16)).slice(-8);
    return out;
  }

  function randomHex(bytes) {
    var arr = new Uint8Array(bytes);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
    else for (var i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
    var out = '';
    for (var j = 0; j < bytes; j++) out += ('0' + arr[j].toString(16)).slice(-2);
    return out;
  }
  function hashPassword(password, salt) {
    var h = sha256(String(salt) + ':' + String(password));
    for (var i = 0; i < HASH_ROUNDS; i++) h = sha256(h + ':' + salt);
    return h;
  }

  /* ---------------- 账号表 ---------------- */
  function loadAuth() {
    try {
      var obj = JSON.parse(read('localStorage', AUTH_KEY) || 'null');
      if (!obj || typeof obj !== 'object' || !Array.isArray(obj.accounts)) return { version: 1, accounts: [], lastId: null };
      obj.accounts = obj.accounts.filter(function (a) {
        return a && typeof a.id === 'string' && typeof a.name === 'string' && typeof a.hash === 'string' && typeof a.salt === 'string';
      });
      if (typeof obj.lastId !== 'string') obj.lastId = null;
      return obj;
    } catch (e) {
      return { version: 1, accounts: [], lastId: null };
    }
  }
  function saveAuth(auth) {
    return write('localStorage', AUTH_KEY, JSON.stringify({ version: 1, accounts: auth.accounts, lastId: auth.lastId || null }));
  }
  function findById(auth, id) {
    if (!id) return null;
    for (var i = 0; i < auth.accounts.length; i++) if (auth.accounts[i].id === id) return auth.accounts[i];
    return null;
  }
  function findByName(auth, name) {
    var k = String(name || '').trim().toLowerCase();
    for (var i = 0; i < auth.accounts.length; i++) {
      if (auth.accounts[i].name.trim().toLowerCase() === k) return auth.accounts[i];
    }
    return null;
  }

  // 当前标签页的账号：sessionStorage 优先；首次打开的新标签页沿用“上次使用的账号”
  function resolveTabAccount(auth) {
    var tab = read('sessionStorage', TAB_KEY);
    if (tab === 'guest') return null;
    if (tab && findById(auth, tab)) return tab;
    if (tab === null) {
      if (auth.lastId && findById(auth, auth.lastId)) return auth.lastId;
      return null;
    }
    return null;
  }
  function setTabAccount(id) {
    write('sessionStorage', TAB_KEY, id || 'guest');
  }

  function createAccount(auth, name, password) {
    name = String(name == null ? '' : name).trim();
    password = String(password == null ? '' : password);
    if (!/^[\w\u4e00-\u9fa5]{2,20}$/.test(name)) return { error: '用户名需为 2–20 位的中文、字母、数字或下划线' };
    if (password.length < 6) return { error: '密码至少需要 6 位' };
    if (password.length > 64) return { error: '密码太长了，最多 64 位' };
    if (findByName(auth, name)) return { error: '这个用户名已经被注册了，换一个试试' };
    var salt = randomHex(16);
    var acc = {
      id: 'u' + Date.now().toString(36) + randomHex(4),
      name: name,
      salt: salt,
      hash: hashPassword(password, salt),
      createdAt: Date.now(),
      lastLoginAt: Date.now()
    };
    auth.accounts.push(acc);
    return { account: acc };
  }

  function verifyPassword(acc, password) {
    if (!acc) return false;
    return hashPassword(password, acc.salt) === acc.hash;
  }

  function authenticate(auth, name, password) {
    var acc = findByName(auth, name);
    if (!acc || !verifyPassword(acc, password)) return { error: '用户名或密码不正确' };
    acc.lastLoginAt = Date.now();
    return { account: acc };
  }

  window.GuessAuth = {
    GUEST_KEY: GUEST_KEY,
    DATA_PREFIX: DATA_PREFIX,
    AUTH_KEY: AUTH_KEY,
    TAB_KEY: TAB_KEY,
    defaultStore: defaultStore,
    normalizeStore: normalizeStore,
    dataKeyFor: dataKeyFor,
    customKeyFor: customKeyFor,
    loadData: loadData,
    saveData: saveData,
    loadAuth: loadAuth,
    saveAuth: saveAuth,
    findById: findById,
    findByName: findByName,
    resolveTabAccount: resolveTabAccount,
    setTabAccount: setTabAccount,
    createAccount: createAccount,
    verifyPassword: verifyPassword,
    authenticate: authenticate,
    _sha256: sha256
  };
})();
