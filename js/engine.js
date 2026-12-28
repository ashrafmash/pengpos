/* Pengpos 1.4.0 — phone build engine.
   Runs the desktop build's own server logic inside the browser, over IndexedDB. */
(function () {
'use strict';
var __mods = {
"server/entry.js": function(module, exports, require){
'use strict';
// Phone build: the desktop app's own server logic, running inside the browser.
// Nothing here talks to a network; every /api and /print request is answered
// locally from IndexedDB.

const Store = require('./lib/store');
const { Router, ApiError } = require('./lib/router');
const authLib = require('./lib/auth');
const print = require('./print');
const logic = require('./lib/logic');
const shoptypes = require('./shoptypes');

const store = new Store();
const KEY = authLib.loadInstallKey();

const router = new Router();
require('./routes/auth').register(router);
require('./routes/catalog').register(router);
require('./routes/partners').register(router);
require('./routes/sales').register(router);
require('./routes/reports').register(router);
require('./routes/admin').register(router);
require('./routes/stocktake').register(router);
require('./routes/dayclose').register(router);

const SESSION_LS = 'pp_sess';

const PERM_RULES = [
  [/^\/api\/sales\/[^/]+\/return/, 'returns'],
  [/^\/api\/(sales|holds|cash|jobs)/, 'sales'],
  [/^\/api\/(products|categories|production)/, 'products'],
  [/^\/api\/(stocktakes|stock)/, 'stock'],
  [/^\/api\/day/, 'sales'],
  [/^\/api\/purchases/, 'purchases'],
  [/^\/api\/suppliers/, 'suppliers'],
  [/^\/api\/customers/, 'customers'],
  [/^\/api\/expenses/, 'expenses'],
  [/^\/api\/reports/, 'reports'],
  [/^\/api\/(settings|audit|backup)/, 'settings'],
  [/^\/api\/users/, 'users'],
];

const loginFails = new Map();
function loginKey(req, id) {
  return (req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'local') + '|' + (id || '');
}

function getSession() {
  try {
    return localStorage.getItem(SESSION_LS);
  } catch (e) {
    return null;
  }
}
function setStoredSession(token) {
  try {
    if (token) localStorage.setItem(SESSION_LS, token);
    else localStorage.removeItem(SESSION_LS);
  } catch (e) {}
}

function jsonResponse(status, obj) {
  return new Response(JSON.stringify(obj), {
    status: status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function handleApi(method, pathname, searchParams, headers, bodyObj) {
  const matched = router.match(method, pathname);
  if (!matched) return jsonResponse(404, { error: 'المسار غير موجود' });

  const session = authLib.readSession(getSession(), KEY);
  const db = store.data;
  let user = null;
  if (session && db) user = db.users.find((u) => u.id === session.u && u.active !== false) || null;

  const publicPaths = ['/api/status', '/api/setup', '/api/login', '/api/recover'];
  const openToAll = ['/api/me', '/api/logout', '/api/print-mode', '/api/me/password'];
  if (!publicPaths.includes(pathname)) {
    if (!db) return jsonResponse(400, { error: 'البرنامج لسه متسطبش' });
    if (!user) return jsonResponse(401, { error: 'لازم تسجل الدخول' });
    if (method !== 'GET') {
      const token = headers['x-csrf-token'];
      if (!token || token !== session.c) return jsonResponse(403, { error: 'رمز الحماية غير صحيح. أعد تحميل الصفحة.' });
    }
    const posReads = [/^\/api\/products/, /^\/api\/categories/, /^\/api\/customers/, /^\/api\/holds/];
    const salesRead = method === 'GET' && user.perms && user.perms.sales && posReads.some((rx) => rx.test(pathname));
    if (user.role !== 'owner' && !openToAll.includes(pathname) && !salesRead) {
      for (const [rx, key] of PERM_RULES) {
        if (rx.test(pathname)) {
          if (!user.perms || !user.perms[key]) return jsonResponse(403, { error: 'مالكش صلاحية للجزء ده' });
          break;
        }
      }
    }
  }

  const fakeReq = { method: method, headers: headers, socket: {} };
  const ctx = {
    req: fakeReq,
    res: {},
    url: { searchParams: searchParams },
    query: searchParams,
    params: matched.params,
    body: bodyObj || {},
    user: user,
    session: session,
    db: db,
    store: store,
    key: KEY,
    setSession(token) {
      setStoredSession(token);
    },
    clearSession() {
      setStoredSession(null);
    },
    failLogin() {
      const k = loginKey(fakeReq, (ctx.body && (ctx.body.username || 'pin')) || '');
      const rec = loginFails.get(k) || { n: 0, until: 0 };
      rec.n += 1;
      if (rec.n >= 5) {
        rec.until = Date.now() + 5 * 60 * 1000;
        rec.n = 0;
      }
      loginFails.set(k, rec);
    },
    resetLogin() {
      loginFails.delete(loginKey(fakeReq, (ctx.body && (ctx.body.username || 'pin')) || ''));
    },
  };

  if (method !== 'GET' && (pathname === '/api/login' || pathname === '/api/recover')) {
    const k = loginKey(fakeReq, (user && user.id) || '');
    const rec = loginFails.get(k);
    if (rec && rec.until && rec.until > Date.now()) {
      return jsonResponse(429, { error: 'محاولات كثيرة. استنى 5 دقايق وحاول تاني.' });
    }
  }

  try {
    const result = await matched.handler(ctx);
    if (result && result.raw) {
      return new Response(result.raw, {
        status: 200,
        headers: Object.assign({ 'Cache-Control': 'no-store' }, result.headers || {}),
      });
    }
    return jsonResponse(200, result || { ok: true });
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 500;
    if (!(e instanceof ApiError)) console.error('API error', pathname, e);
    return jsonResponse(status, { error: e.message || 'حصل خطأ غير متوقع' });
  }
}

function htmlResponse(status, html) {
  return new Response(fixPrintPaths(html), { status: status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// The print pages are written for a server at the site root. On the phone they
// are opened as blob documents, so root-absolute asset paths must be made
// absolute against where the app actually lives.
function fixPrintPaths(html) {
  if (typeof html !== 'string' || html.indexOf("'/") < 0) return html;
  const base = new URL('.', location.href).href;
  return html.replace(/(["'(])\/(?!\/)/g, (m, pre) => pre + base);
}

async function handlePrint(pathname, searchParams) {
  const session = authLib.readSession(getSession(), KEY);
  const db = store.data;
  const user = session && db ? db.users.find((u) => u.id === session.u) : null;
  if (!user) {
    return htmlResponse(401, '<meta charset="utf-8"><div dir="rtl" style="font-family:sans-serif;padding:20px">سجل الدخول الأول من البرنامج.</div>');
  }
  const settings = db.settings;
  try {
    if (pathname.startsWith('/print/receipt/')) {
      const idp = pathname.split('/')[3];
      const sale = db.sales.find((s) => s.id === idp);
      if (!sale) throw new ApiError(404, 'الفاتورة غير موجودة');
      return htmlResponse(200, print.receiptHTML(sale, settings, searchParams.get('mode')));
    }
    if (pathname.startsWith('/print/sample')) {
      const sample = {
        no: 'S00000',
        type: 'sale',
        status: 'completed',
        at: new Date().toISOString(),
        userName: user.name,
        customerName: 'عميل تجريبي',
        lines: [
          { name: 'لبن جهينة 1 لتر', unit: 'قطعة', qty: 2, price: 35, total: 70 },
          { name: 'أرز مصري', unit: 'كيلو', qty: 1.5, price: 27, total: 40.5 },
          { name: 'عيش فينو', unit: 'قطعة', qty: 6, price: 5, total: 30 },
        ],
        subtotal: 140.5,
        discount: 5,
        tax: 0,
        total: 135.5,
        paid: 150,
        due: 0,
        method: 'cash',
      };
      return htmlResponse(200, print.receiptHTML(sample, settings, searchParams.get('mode')));
    }
    if (pathname.startsWith('/print/report')) {
      const from = searchParams.get('from') || new Date().toISOString().slice(0, 10);
      const to = searchParams.get('to') || from;
      const reports = require('./routes/reports');
      const rg = reports.range(new URLSearchParams({ from: from, to: to }));
      return htmlResponse(200, print.reportHTML(reports.summary(db, rg), settings));
    }
    if (pathname.startsWith('/print/quote/')) {
      const jid = pathname.split('/')[3];
      const job = db.jobs.find((j) => j.id === jid);
      if (!job) throw new ApiError(404, 'العرض غير موجود');
      return htmlResponse(200, print.quoteHTML(job, settings));
    }
    if (pathname.startsWith('/print/stocktake/')) {
      const sid = pathname.split('/')[3];
      const st = db.stocktakes.find((x) => x.id === sid);
      if (!st) throw new ApiError(404, 'الجرد غير موجود');
      const stt = require('./routes/stocktake');
      return htmlResponse(200, print.stocktakeHTML(Object.assign({}, st, { totals: st.totals || stt.totals(st) }), settings));
    }
    if (pathname.startsWith('/print/statement/')) {
      const bits = pathname.split('/');
      const kind = bits[3];
      const pid = bits[4];
      const statement = require('./lib/statement');
      const opts = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' };
      const st = kind === 'supplier' ? statement.supplierStatement(db, pid, opts) : statement.customerStatement(db, pid, opts);
      if (!st) throw new ApiError(404, 'الحساب غير موجود');
      return htmlResponse(200, print.statementHTML(st, settings));
    }
    if (pathname.startsWith('/print/cash/')) {
      const cid = pathname.split('/')[3];
      const sess = db.cashSessions.find((s) => s.id === cid);
      if (!sess) throw new ApiError(404, 'الوردية غير موجودة');
      if (!sess.summary) sess.summary = logic.sessionSummary(db, sess);
      return htmlResponse(200, print.cashHTML(sess, settings, { mode: searchParams.get('mode') || '' }));
    }
    if (pathname.startsWith('/print/day/')) {
      const did = pathname.split('/')[3];
      const doc = (db.dayCloses || []).find((d) => d.id === did);
      if (!doc) throw new ApiError(404, 'إغلاق اليوم غير موجود');
      const closing = require('./lib/closing');
      const full = Object.assign({}, doc, { totals: doc.totals || closing.dayTotals(db, doc.day) });
      return htmlResponse(200, print.dayHTML(full, settings, { mode: searchParams.get('mode') || '' }));
    }
    return htmlResponse(404, 'not found');
  } catch (e) {
    return htmlResponse(e.status || 500, `<meta charset="utf-8"><div dir="rtl" style="font-family:sans-serif;padding:20px">${e.message}</div>`);
  }
}

function installFetch() {
  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    let pathname = raw;
    let search = '';
    try {
      const u = new URL(raw, location.href);
      if (u.origin !== location.origin) return realFetch ? realFetch(input, init) : Promise.reject(new Error('offline'));
      pathname = u.pathname;
      search = u.search;
    } catch (e) {
      pathname = String(raw).split('?')[0];
      search = String(raw).includes('?') ? '?' + String(raw).split('?')[1] : '';
    }
    const method = ((init && init.method) || 'GET').toUpperCase();
    const headers = {};
    if (init && init.headers) {
      if (typeof init.headers.forEach === 'function' && !Array.isArray(init.headers)) {
        init.headers.forEach((v, k) => (headers[String(k).toLowerCase()] = v));
      } else {
        Object.keys(init.headers).forEach((k) => (headers[k.toLowerCase()] = init.headers[k]));
      }
    }
    const isApi = pathname.startsWith('/api/');
    const isPrint = pathname.startsWith('/print/');
    if (!isApi && !isPrint) return realFetch ? realFetch(input, init) : Promise.reject(new Error('offline'));

    return engineReady.then(async () => {
      if (isPrint) return handlePrint(pathname, new URLSearchParams(search));
      let body = {};
      if (init && init.body) {
        try {
          body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
        } catch (e) {
          return jsonResponse(400, { error: 'صيغة الطلب غير صحيحة' });
        }
      }
      return handleApi(method, pathname, new URLSearchParams(search), headers, body);
    });
  };
}

let resolveReady;
const engineReady = new Promise((r) => (resolveReady = r));

async function start() {
  installFetch();
  try {
    await store.load();
  } catch (e) {
    console.error('store load failed', e);
  }
  resolveReady();
  const leaving = () => {
    store.snapshotSync();
    store.flush();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leaving();
  });
  window.addEventListener('pagehide', leaving);
  window.addEventListener('beforeunload', leaving);
  // Ask the browser to keep the shop's data instead of evicting it when the
  // phone runs low on space.
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) {}

  if ('serviceWorker' in navigator) {
    const reg = () =>
      navigator.serviceWorker.register('sw.js', { scope: './' }).catch((e) => console.warn('sw failed: ' + ((e && e.message) || e)));
    reg();
    window.addEventListener('load', reg);
  }
}

module.exports = {
  store: store,
  start: start,
  ready: engineReady,
  flush: () => store.flushNow(),
};

start();

},
"server/lib/store.js": function(module, exports, require){
'use strict';
// Phone-side replacement for the server's file store: the whole database lives
// in memory and is written to IndexedDB, with 14 daily internal backups.

const { dayKey } = require('./util');
const idb = require('./idb');
const fsShim = require('fs');

const SAVE_DEBOUNCE = 200;
const EMERGENCY_KEY = 'pp_last_snapshot';
const EMERGENCY_MAX = 3.5 * 1024 * 1024;

class BrowserStore {
  constructor() {
    this.dir = '/data';
    this.backupDir = '/data/backups';
    this.data = null;
    this.lastBackupDay = null;
    this._timer = null;
    this._dirty = false;
    this._writing = false;
    this._again = false;
    this._forceBackup = false;
  }

  async load() {
    let raw = await idb.get('db');
    if (!raw) {
      // a reload or crash can land between a change and its IndexedDB write;
      // the synchronous snapshot taken on pagehide covers that gap.
      try {
        const last = localStorage.getItem(EMERGENCY_KEY);
        if (last) {
          raw = last;
          this._recovered = true;
        }
      } catch (e) {}
    }
    if (raw) {
      this.data = typeof raw === 'string' ? JSON.parse(raw) : raw;
      this.hydrate();
    }
    const backups = await idb.get('fsfiles');
    if (backups) fsShim.restore(backups);
    fsShim.setFlusher(() => this._flushFs());
    this.lastBackupDay = await idb.get('lastBackupDay');
    if (this._recovered) {
      this._recovered = false;
      this.save();
      try {
        localStorage.removeItem(EMERGENCY_KEY);
      } catch (e) {}
    }
    return this.data;
  }

  installed() {
    return !!this.data;
  }

  init(data) {
    this.data = data;
    this.hydrate();
    this.save(true);
  }

  hydrate() {
    const db = this.data;
    if (!db) return db;
    // A database saved by an earlier build may be missing a collection the
    // current one expects; add the empty ones instead of failing on them.
    for (const k of ['categories', 'products', 'customers', 'suppliers', 'sales', 'purchases', 'expenses', 'incomes', 'payments', 'supplierPayments', 'cashSessions', 'dayCloses', 'stockMoves', 'jobs', 'productions', 'stocktakes', 'batches', 'audit', 'users', 'purchaseReturns']) {
      if (!Array.isArray(db[k])) db[k] = [];
    }
    if (!db.settings) db.settings = {};
    if (!db.counters) db.counters = {};
    if (db.settings.expiryAlertDays == null) db.settings.expiryAlertDays = 30;
    if (!Object.prototype.hasOwnProperty.call(db, 'noSeq')) {
      Object.defineProperty(db, 'noSeq', { value: (k, p) => this.nextNo(k, p), enumerable: false, configurable: true });
      Object.defineProperty(db, 'logAudit', { value: (u, a, d) => this.audit(u, a, d), enumerable: false, configurable: true });
    }
    return db;
  }

  save(forceBackup) {
    if (!this.data) return;
    this._dirty = true;
    if (forceBackup) this._forceBackup = true;
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, SAVE_DEBOUNCE);
  }

  async flush() {
    if (!this.data || !this._dirty) return;
    if (this._writing) {
      this._again = true;
      return;
    }
    this._writing = true;
    this._dirty = false;
    const json = JSON.stringify(this.data);
    try {
      const prev = await idb.get('db');
      if (prev) await idb.put('db_prev', prev);
      await idb.put('db', json);
      try {
        localStorage.removeItem(EMERGENCY_KEY);
      } catch (e) {}
      await this.maybeBackup(json);
    } catch (e) {
      this._dirty = true;
      console.error('save failed', e);
    } finally {
      this._writing = false;
      if (this._again || this._dirty) {
        this._again = false;
        this.save();
      }
    }
  }

  // Synchronous safety net for the moment the page goes away.
  snapshotSync() {
    if (!this.data || !this._dirty) return;
    try {
      const json = JSON.stringify(this.data);
      if (json.length < EMERGENCY_MAX) localStorage.setItem(EMERGENCY_KEY, json);
    } catch (e) {}
  }

  async flushNow() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    await this.flush();
  }

  async maybeBackup(json) {
    const d = dayKey();
    const force = this._forceBackup;
    this._forceBackup = false;
    if (!force && this.lastBackupDay === d) return;
    this.lastBackupDay = d;
    try {
      await idb.bPut('db-' + d, json);
      await idb.put('lastBackupDay', d);
      const keys = (await idb.bKeys()).filter((k) => /^db-\d{4}-\d{2}-\d{2}$/.test(k)).sort();
      while (keys.length > 14) await idb.bDel(keys.shift());
    } catch (e) {
      console.error('daily backup failed', e);
    }
  }

  _flushFs() {
    try {
      idb.put('fsfiles', fsShim.snapshot());
    } catch (e) {}
  }

  nextNo(kind, prefix) {
    const c = this.data.counters;
    c[kind] = (c[kind] || 0) + 1;
    return prefix + String(c[kind]).padStart(5, '0');
  }

  audit(user, action, detail) {
    this.data.audit.unshift({
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: new Date().toISOString(),
      userId: user ? user.id : null,
      userName: user ? user.name : '',
      action,
      detail: detail || '',
    });
    if (this.data.audit.length > 2000) this.data.audit.length = 2000;
  }
}

module.exports = BrowserStore;

},
"server/lib/util.js": function(module, exports, require){
'use strict';

const crypto = require('crypto');

function r2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

function num(v, d = 0) {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function id(prefix = '') {
  return prefix + crypto.randomBytes(9).toString('hex');
}

function nowISO() {
  return new Date().toISOString();
}

function dayKey(d = new Date()) {
  const x = new Date(d);
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Local start/end of a calendar day given a YYYY-MM-DD string.
function dayStart(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function dayEnd(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
}

function money(n) {
  return r2(n).toFixed(2);
}

function qty(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '0';
  return Number.isInteger(x) ? String(x) : String(Math.round(x * 1000) / 1000);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function str(v, max = 200) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

// local calendar day as YYYY-MM-DD (the shop's own date, not UTC)
function localDay(d) {
  const x = d ? new Date(d) : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

// days left until an expiry date; negative means it has already passed
function daysToExpiry(expiry) {
  if (!expiry) return null;
  const [y, m, d] = String(expiry).split('-').map(Number);
  if (!y || !m || !d) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const exp = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  return Math.round((exp - today) / 86400000);
}

function categorySubtree(categories, id) {
  const ids = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of categories) {
      if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) {
        ids.add(c.id);
        changed = true;
      }
    }
  }
  return ids;
}

module.exports = { categorySubtree, r2, num, id, nowISO, dayKey, dayStart, dayEnd, money, qty, clamp, str, localDay, daysToExpiry };

},
"shims/crypto.js": function(module, exports, require){
'use strict';
// Browser crypto: SHA-256/HMAC (sync, for sessions) + PBKDF2 via WebCrypto (async).

const Buffer = require('./buffer');
const { hexToBytes, bytesToHex } = Buffer;

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256(bytes) {
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = bytes.length;
  const withPad = new Uint8Array((((len + 8) >> 6) + 1) << 6);
  withPad.set(bytes);
  withPad[len] = 0x80;
  const bitLen = len * 8;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 4, bitLen >>> 0, false);
  dv.setUint32(withPad.length - 8, Math.floor(bitLen / 4294967296), false);
  const w = new Uint32Array(64);
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
  return out;
}

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function hmacSha256(keyBytes, msgBytes) {
  let k = keyBytes.length > 64 ? sha256(keyBytes) : keyBytes;
  const block = new Uint8Array(64);
  block.set(k);
  const ipad = new Uint8Array(64 + msgBytes.length);
  const opad = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    ipad[i] = block[i] ^ 0x36;
    opad[i] = block[i] ^ 0x5c;
  }
  ipad.set(msgBytes, 64);
  opad.set(sha256(ipad), 64);
  return sha256(opad);
}

function randomBytes(n) {
  const b = new Uint8Array(n);
  (self.crypto || self.msCrypto).getRandomValues(b);
  return new Buffer.Buffer(b);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a[i] ^ b[i];
  return out === 0;
}

async function pbkdf2(secret, saltBytes, iterations, keyLen, digest) {
  const subtle = self.crypto.subtle;
  const key = await subtle.importKey('raw', new TextEncoder().encode(String(secret)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: iterations, hash: 'SHA-' + String(digest || 'sha512').replace('sha', '') },
    key,
    keyLen * 8
  );
  return new Uint8Array(bits);
}

function createHmac(alg, key) {
  if (String(alg).toLowerCase() !== 'sha256') throw new Error('unsupported hmac');
  const keyBytes = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  let chunks = [];
  return {
    update(d) {
      chunks.push(typeof d === 'string' ? new TextEncoder().encode(d) : d);
      return this;
    },
    digest() {
      const total = chunks.reduce((s, c) => s + c.length, 0);
      const msg = new Uint8Array(total);
      let o = 0;
      for (const c of chunks) { msg.set(c, o); o += c.length; }
      return new Buffer.Buffer(hmacSha256(keyBytes, msg));
    },
  };
}

function randomUUID() {
  if (self.crypto.randomUUID) return self.crypto.randomUUID();
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

module.exports = { randomBytes, pbkdf2, createHmac, timingSafeEqual, randomUUID, sha256, hexToBytes, bytesToHex };

},
"shims/buffer.js": function(module, exports, require){
'use strict';
// Minimal Buffer for the browser: only what the Pengpos server code touches
// (utf8/hex/base64 conversions, concat, alloc, length, byte access).

const enc = new TextEncoder();
const dec = new TextDecoder();

function hexToBytes(h) {
  h = String(h).replace(/[^0-9a-fA-F]/g, '');
  if (h.length % 2) h = '0' + h;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

function bytesToHex(b) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

function b64ToBytes(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(b) {
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin);
}

class Buf extends Uint8Array {
  toString(encoding) {
    const e = (encoding || 'utf8').toLowerCase();
    if (e === 'hex') return bytesToHex(this);
    if (e === 'base64') return bytesToB64(this);
    if (e === 'binary' || e === 'latin1') {
      let s = '';
      for (let i = 0; i < this.length; i++) s += String.fromCharCode(this[i]);
      return s;
    }
    return dec.decode(this);
  }
  toJSON() {
    return { type: 'Buffer', data: Array.from(this) };
  }
}

function from(v, encoding) {
  if (v instanceof Buf) return new Buf(v);
  if (typeof v === 'string') {
    const e = (encoding || 'utf8').toLowerCase();
    if (e === 'hex') return new Buf(hexToBytes(v));
    if (e === 'base64') return new Buf(b64ToBytes(v));
    return new Buf(enc.encode(v));
  }
  if (v instanceof ArrayBuffer) return new Buf(new Uint8Array(v));
  if (v && v.buffer instanceof ArrayBuffer && typeof v.byteLength === 'number') return new Buf(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  if (Array.isArray(v)) return new Buf(Uint8Array.from(v));
  return new Buf(0);
}

function alloc(n, fill) {
  const b = new Buf(n);
  if (fill) b.fill(fill);
  return b;
}

function concat(list, total) {
  const n = total != null ? total : list.reduce((s, x) => s + x.length, 0);
  const out = new Buf(n);
  let o = 0;
  for (const x of list) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

function byteLength(s) {
  return enc.encode(String(s)).length;
}

const Buffer = { from, alloc, concat, byteLength, isBuffer: (x) => x instanceof Buf, Buf };
Buffer.prototype = Buf.prototype;

module.exports = Buffer;
module.exports.Buffer = Buf;
module.exports.hexToBytes = hexToBytes;
module.exports.bytesToHex = bytesToHex;
module.exports.bytesToB64 = bytesToB64;
module.exports.b64ToBytes = b64ToBytes;

// The server code uses the global Buffer (Node provides it); expose it here too.
if (typeof globalThis !== 'undefined' && !globalThis.Buffer) globalThis.Buffer = Buffer;

},
"server/lib/idb.js": function(module, exports, require){
'use strict';
// Tiny IndexedDB wrapper. Two stores: kv (documents) and backups (daily copies).
const DB_NAME = 'pengpos';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        let req;
        try {
          req = fn(s);
        } catch (e) {
          reject(e);
          return;
        }
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

const get = (k) => tx('kv', 'readonly', (s) => s.get(k));
const put = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const del = (k) => tx('kv', 'readwrite', (s) => s.delete(k));

const bGet = (k) => tx('backups', 'readonly', (s) => s.get(k));
const bPut = (k, v) => tx('backups', 'readwrite', (s) => s.put(v, k));
const bDel = (k) => tx('backups', 'readwrite', (s) => s.delete(k));
const bKeys = () => tx('backups', 'readonly', (s) => s.getAllKeys());

module.exports = { open, get, put, del, bGet, bPut, bDel, bKeys };

},
"shims/fs.js": function(module, exports, require){
'use strict';
// Virtual filesystem: only used for the "safety copy before restore" path in
// the admin routes. Contents live in memory and are mirrored into IndexedDB.
const path = require('./path');

const files = new Map();
let onChange = null;

function setFlusher(fn) { onChange = fn; }
function snapshot() { return Array.from(files.entries()); }
function restore(entries) {
  files.clear();
  (entries || []).forEach(([k, v]) => files.set(k, v));
}
function touch() { if (onChange) onChange(); }

function mkdirSync(p) { files.set(path.normalize(p) + '/.keep', ''); touch(); }
function existsSync(p) { return files.has(path.normalize(p)); }
function readFileSync(p) {
  const k = path.normalize(p);
  if (!files.has(k)) throw new Error('ENOENT: ' + k);
  return files.get(k);
}
function writeFileSync(p, data) { files.set(path.normalize(p), String(data)); touch(); }
function renameSync(a, b) {
  const k = path.normalize(a);
  files.set(path.normalize(b), files.get(k));
  files.delete(k);
  touch();
}
function copyFileSync(a, b) { files.set(path.normalize(b), files.get(path.normalize(a))); touch(); }
function unlinkSync(p) { files.delete(path.normalize(p)); touch(); }
function readdirSync(p) {
  const d = path.normalize(p).replace(/\/$/, '') + '/';
  return Array.from(files.keys()).filter((k) => k.startsWith(d)).map((k) => k.slice(d.length)).filter((n) => n && !n.includes('/'));
}
function statSync(p) {
  return { isFile: () => files.has(path.normalize(p)), size: String(files.get(path.normalize(p)) || '').length };
}

module.exports = { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, copyFileSync, unlinkSync, readdirSync, statSync, setFlusher, snapshot, restore };

},
"shims/path.js": function(module, exports, require){
'use strict';
function norm(p) {
  const abs = p.startsWith('/');
  const parts = [];
  for (const seg of String(p).split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  return (abs ? '/' : '') + parts.join('/');
}
function join(...args) {
  return norm(args.filter((x) => x != null && x !== '').join('/'));
}
function dirname(p) {
  const s = norm(p);
  const i = s.lastIndexOf('/');
  return i <= 0 ? (i === 0 ? '/' : '.') : s.slice(0, i);
}
function basename(p, ext) {
  const s = String(p).split('/').pop();
  return ext && s.endsWith(ext) ? s.slice(0, -ext.length) : s;
}
function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
}
function resolve(...args) {
  let out = '';
  for (const a of args) {
    if (!a) continue;
    out = a.startsWith('/') ? a : out + '/' + a;
  }
  return norm(out || '/');
}
module.exports = { join, dirname, basename, extname, resolve, normalize: norm };

},
"server/lib/router.js": function(module, exports, require){
'use strict';

class ApiError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || null;
  }
}

function route(pattern) {
  // '/api/products/:id' -> regex + param names
  const names = [];
  const rx = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        names.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { rx: new RegExp('^' + rx + '$'), names };
}

class Router {
  constructor() {
    this.routes = [];
  }
  add(method, pattern, handler, opts = {}) {
    const { rx, names } = route(pattern);
    this.routes.push({ method, rx, names, handler, opts });
  }
  get(p, h, o) {
    this.add('GET', p, h, o);
  }
  post(p, h, o) {
    this.add('POST', p, h, o);
  }
  put(p, h, o) {
    this.add('PUT', p, h, o);
  }
  del(p, h, o) {
    this.add('DELETE', p, h, o);
  }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.rx.exec(pathname);
      if (m) {
        const params = {};
        r.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])));
        return { handler: r.handler, params, opts: r.opts };
      }
    }
    return null;
  }
}

function requirePerm(ctx, key) {
  const u = ctx.user;
  if (!u) throw new ApiError(401, 'لازم تسجل الدخول');
  if (u.role === 'owner') return true;
  if (!u.perms || !u.perms[key]) throw new ApiError(403, 'مالكش صلاحية للجزء ده');
  return true;
}

module.exports = { Router, ApiError, requirePerm };

},
"server/lib/auth.js": function(module, exports, require){
'use strict';
// Same API and the same stored hash format as the desktop build
// (pbkdf2-sha512, 600k rounds), computed with WebCrypto so it is native-speed.
// hashSecret/verifySecret are async here; the route module awaits them.

const Buffer = require('buffer');
const nodeCrypto = require('crypto');
const { hexToBytes, bytesToHex } = Buffer;

const ITER = 600000;
const KEYLEN = 64;
const DIGEST = 'sha512';
const SESSION_HOURS = 12;

function requireSecure() {
  if (!self.crypto || !self.crypto.subtle) {
    throw new Error('المتصفح مش بيسمح بتشفير كلمة السر على العنوان ده. افتح البرنامج من لينك https.');
  }
}

async function hashSecret(secret, salt) {
  requireSecure();
  const s = salt || bytesToHex(nodeCrypto.randomBytes(32));
  const h = await nodeCrypto.pbkdf2(String(secret), hexToBytes(s), ITER, KEYLEN, DIGEST);
  return { algo: 'pbkdf2-sha512', iter: ITER, salt: s, hash: bytesToHex(h) };
}

async function verifySecret(secret, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  requireSecure();
  try {
    const iter = Number(rec.iter) || ITER;
    const h = await nodeCrypto.pbkdf2(String(secret), hexToBytes(rec.salt), iter, KEYLEN, DIGEST);
    const a = h;
    const b = hexToBytes(String(rec.hash));
    if (a.length !== b.length) return false;
    let out = 0;
    for (let i = 0; i < a.length; i++) out |= a[i] ^ b[i];
    return out === 0;
  } catch (e) {
    return false;
  }
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

// One key per install, kept in local storage, never shipped in the code.
function loadInstallKey() {
  const LS = 'pp_install_key';
  try {
    const k = localStorage.getItem(LS);
    if (k && k.length >= 64) return k;
  } catch (e) {}
  const key = bytesToHex(nodeCrypto.randomBytes(48));
  try {
    localStorage.setItem(LS, key);
  } catch (e) {}
  return key;
}

function sign(payloadB64, key) {
  return b64url(nodeCrypto.createHmac('sha256', key).update(payloadB64).digest());
}

function createSession(user, key) {
  const csrf = bytesToHex(nodeCrypto.randomBytes(18));
  const payload = {
    u: user.id,
    n: user.name,
    r: user.role,
    c: csrf,
    iat: Date.now(),
    exp: Date.now() + SESSION_HOURS * 3600 * 1000,
  };
  const p = b64url(JSON.stringify(payload));
  return { token: p + '.' + sign(p, key), csrf, expiresAt: payload.exp };
}

function readSession(token, key) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [p, sig] = parts;
  const expect = sign(p, key);
  if (sig.length !== expect.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expect.charCodeAt(i);
  if (diff !== 0) return null;
  let payload;
  try {
    payload = JSON.parse(unb64url(p).toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!payload || !payload.exp || payload.exp < Date.now()) return null;
  return payload;
}

module.exports = { hashSecret, verifySecret, loadInstallKey, createSession, readSession, SESSION_HOURS };

},
"server/print.js": function(module, exports, require){
'use strict';

const { money, qty, r2, num } = require('./lib/util');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString('ar-EG', { year: 'numeric', month: '2-digit', day: '2-digit' }) + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function baseCss(settings) {
  return `
  @font-face{font-family:'PengArabic';src:url('/fonts/NotoSansArabic-Regular.ttf') format('truetype');font-weight:400}
  @font-face{font-family:'PengArabic';src:url('/fonts/NotoSansArabic-Bold.ttf') format('truetype');font-weight:700}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;font-family:'PengArabic',sans-serif;direction:rtl;color:#111}
  .sheet{margin:0 auto;background:#fff}
  table{width:100%;border-collapse:collapse}
  .muted{color:#555}
  .center{text-align:center}
  .row{display:flex;justify-content:space-between;gap:8px}
  .totals div{padding:2px 0}
  .big{font-size:1.25em;font-weight:700}
  .toolbar{position:fixed;top:10px;left:10px;display:flex;gap:8px;z-index:9}
  .toolbar button{font-family:inherit;font-size:14px;padding:8px 14px;border:1px solid #ccc;border-radius:8px;background:#fff;cursor:pointer}
  @media print{.toolbar{display:none!important}body{background:#fff}}
  `;
}

function resolveMode(settings, override) {
  const m = override || (settings && settings.printMode) || ((settings && settings.receiptWidth === 58) ? 'thermal58' : 'screen');
  return ['screen', 'thermal80', 'thermal58', 'a4'].indexOf(m) >= 0 ? m : 'screen';
}

function receiptHTML(sale, settings, overrideMode) {
  const mode = resolveMode(settings, overrideMode);
  const thermal = mode === 'thermal80' || mode === 'thermal58';
  const widthMm = mode === 'thermal58' ? 58 : mode === 'thermal80' ? 80 : (settings.receiptWidth === 58 ? 58 : 80);
  const currency = settings.currency || 'ج.م';
  const autoPrint = thermal || mode === 'a4' ? !!settings.printReceiptAutomatically : false;

  // which delivery the item came from, so a batch can be traced on paper too
  const batchNote = (l) => {
    const b = Array.isArray(l.batches) && l.batches.length ? l.batches[0] : null;
    if (!b) return '';
    const bits = [];
    if (b.batchNo) bits.push('تشغيلة ' + esc(b.batchNo));
    if (b.expiry) bits.push('صلاحية ' + esc(b.expiry));
    return bits.length ? `<div class="muted" style="font-size:.82em;line-height:1.25">${bits.join(' · ')}</div>` : '';
  };

  const lines = sale.lines
    .map(
      (l) => `<tr>
      <td class="nm">${esc(l.name)}${l.unit ? ` <span class="muted">(${esc(l.unit)})</span>` : ''}${batchNote(l)}</td>
      <td class="c">${qty(l.qty)}</td>
      <td class="c">${money(l.price)}</td>
      <td class="l">${money(l.total)}</td>
    </tr>`
    )
    .join('');

  const change = sale.method === 'cash' ? r2(num(sale.paid) - num(sale.total)) : 0;

  const css =
    mode === 'a4'
      ? `@page{size:A4;margin:14mm}
         body{font-size:13px;background:#f3f4f6}
         .sheet{width:180mm;margin:0 auto;padding:10mm;background:#fff;border-radius:6px}
         .shop{font-size:22px}
         table.items td,table.items th{border-bottom:1px solid #e2e8f0;padding:6px 4px}
         thead td{border-bottom:2px solid #334155}
         .totals{font-size:14px;max-width:80mm;margin-right:auto}
         @media print{body{background:#fff}.sheet{width:auto;padding:0;box-shadow:none}}`
      : mode === 'screen'
      ? `body{font-size:12.5px;background:#fff}
         .sheet{width:100%;max-width:340px;padding:10px;margin:0 auto}`
      : `@page{size:${widthMm}mm auto;margin:3mm}
         body{width:${widthMm}mm;font-size:${widthMm === 58 ? 10.5 : 12}px}
         .sheet{width:${widthMm}mm;padding:2mm}`;

  const tableCss = thermal || mode === 'screen'
    ? `table.items{width:100%;border-collapse:collapse}
       table.items td{padding:2px 0}
       thead td{font-weight:700;border-bottom:1px solid #333;padding-bottom:2px}
       td.c{text-align:center;width:38px}
       td.l{text-align:left;width:64px}
       td.nm{padding-left:2px}`
    : `table.items{width:100%;border-collapse:collapse;margin-top:6px}
       table.items td{padding:6px 4px}
       thead td{font-weight:700}
       td.c{text-align:center;width:60px}
       td.l{text-align:left;width:90px}`;

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <title>${esc(sale.no)}</title>
  <style>${baseCss(settings)}
  ${css}
  ${tableCss}
  .shop{font-weight:700;text-align:center;margin-bottom:2px}
  .meta{font-size:.92em;margin:4px 0}
  hr{border:0;border-top:1px dashed #333;margin:5px 0}
  .totals{margin-top:4px}
  .totals div{padding:2px 0}
  .totals .big{font-size:1.2em;font-weight:700;border-top:1px dashed #333;margin-top:4px;padding-top:4px}
  .footer{text-align:center;margin-top:6px;font-size:.9em}
  .printbar{text-align:center;margin-bottom:8px}
  @media print{.toolbar,.printbar{display:none!important}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="shop">${esc(settings.receiptHeader || settings.shopName)}</div>
    ${settings.address ? `<div class="center" style="font-size:.85em">${esc(settings.address)}</div>` : ''}
    ${settings.phone ? `<div class="center" style="font-size:.85em">ت: ${esc(settings.phone)}</div>` : ''}
    <hr>
    <div class="meta row"><span>${sale.type === 'return' ? 'مرتجع' : 'فاتورة'} ${esc(sale.no)}</span><span>${fmtDate(sale.at)}</span></div>
    ${sale.customerName ? `<div class="meta">العميل: ${esc(sale.customerName)}</div>` : ''}
    <div class="meta">الكاشير: ${esc(sale.userName || '')}</div>
    <hr>
    <table class="items"><thead><tr><td>الصنف</td><td class="c">كمية</td><td class="c">سعر</td><td class="l">إجمالي</td></tr></thead>
    <tbody>${lines}</tbody></table>
    <hr>
    <div class="totals">
      <div class="row"><span>الإجمالي قبل الخصم</span><span>${money(sale.subtotal)} ${esc(currency)}</span></div>
      ${sale.discount ? `<div class="row"><span>خصم</span><span>-${money(sale.discount)}</span></div>` : ''}
      ${sale.tax ? `<div class="row"><span>ض.ق.م (مشمولة)</span><span>${money(sale.tax)}</span></div>` : ''}
      <div class="row big"><span>الإجمالي</span><span>${money(sale.total)} ${esc(currency)}</span></div>
      <div class="row"><span>${sale.method === 'credit' ? 'مدفوع من الآجل' : 'المدفوع'}</span><span>${money(sale.paid)}</span></div>
      ${change > 0 ? `<div class="row"><span>الباقي</span><span>${money(change)}</span></div>` : ''}
      ${sale.due ? `<div class="row"><span>المتبقي (آجل)</span><span>${money(sale.due)}</span></div>` : ''}
    </div>
    <hr>
    <div class="footer">${esc(settings.receiptFooter || '')}</div>
    <div class="footer" style="font-size:.75em;margin-top:4px">Pengpos</div>
  </div>
  <script>${autoPrint ? 'window.onload=function(){setTimeout(function(){window.print()},300)}' : ''}</script>
  </body></html>`;
}

function reportHTML(s, settings) {
  const currency = settings.currency || 'ج.م';
  const dayRows = s.byDay
    .map(
      (d) => `<tr><td>${esc(d.date)}</td><td>${d.count}</td><td>${money(d.sales)}</td><td>${money(d.returns)}</td><td>${money(d.profit)}</td><td>${money(d.expenses)}</td></tr>`
    )
    .join('');
  const prodRows = s.topProducts
    .map((p) => `<tr><td>${esc(p.name)}</td><td>${qty(p.qty)} ${esc(p.unit || '')}</td><td>${money(p.total)}</td><td>${money(p.profit)}</td></tr>`)
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير ${esc(s.from)} - ${esc(s.to)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:14mm}
  body{font-size:13px;background:#f3f4f6}
  .sheet{width:182mm;padding:0}
  h1{font-size:20px;margin:0 0 4px}
  h2{font-size:15px;margin:18px 0 6px;border-bottom:2px solid #1f6feb;padding-bottom:4px}
  table.data{border:1px solid #d0d7de}
  table.data td,table.data th{border:1px solid #d0d7de;padding:5px 7px;text-align:right}
  table.data th{background:#eef2f7}
  .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px}
  .kpi{border:1px solid #d0d7de;border-radius:8px;padding:8px;background:#fafbfc}
  .kpi b{display:block;font-size:16px;margin-top:2px}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1f6feb;padding-bottom:8px}
  @media print{body{background:#fff}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="head">
      <div><h1>${esc(settings.shopName)}</h1><div class="muted">تقرير أعمال من ${esc(s.from)} إلى ${esc(s.to)}</div></div>
      <div class="muted">طُبع: ${fmtDate(new Date().toISOString())}</div>
    </div>
    <div class="kpis">
      <div class="kpi">إجمالي المبيعات<b>${money(s.salesTotal)} ${esc(currency)}</b></div>
      <div class="kpi">المرتجعات<b>${money(s.returnsTotal)}</b></div>
      <div class="kpi">صافي المبيعات<b>${money(s.netSales)}</b></div>
      <div class="kpi">عدد الفواتير<b>${s.invoiceCount}</b></div>
      <div class="kpi">مبيعات نقدية<b>${money(s.cashSales)}</b></div>
      <div class="kpi">مبيعات آجلة<b>${money(s.creditSales)}</b></div>
      <div class="kpi">ربح إجمالي<b>${money(s.grossProfit)}</b></div>
      <div class="kpi">مصروفات<b>${money(s.expensesTotal)}</b></div>
      <div class="kpi">صافي الربح<b>${money(s.netProfit)}</b></div>
      <div class="kpi">تحصيلات آجلة<b>${money(s.collections)}</b></div>
      <div class="kpi">مديونية العملاء<b>${money(s.creditOutstanding)}</b></div>
      <div class="kpi">قيمة المخزون<b>${money(s.stockValue)}</b></div>
    </div>
    <h2>اليوميات</h2>
    <table class="data"><thead><tr><th>التاريخ</th><th>فواتير</th><th>مبيعات</th><th>مرتجعات</th><th>ربح</th><th>مصروفات</th></tr></thead><tbody>${dayRows || '<tr><td colspan="6">مفيش حركة في الفترة دي</td></tr>'}</tbody></table>
    <h2>أعلى الأصناف</h2>
    <table class="data"><thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th></tr></thead><tbody>${prodRows || '<tr><td colspan="4">مفيش مبيعات</td></tr>'}</tbody></table>
  </div>
  </body></html>`;
}

function quoteHTML(job, settings) {
  const currency = settings.currency || 'ج.م';
  const rows = job.lines
    .map((l) => `<tr><td>${esc(l.name)}</td><td>${qty(l.qty)}</td><td>${money(l.price)}</td><td>${money(l.total)}</td></tr>`)
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(job.no)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:16mm}
  body{font-size:14px}
  .sheet{width:170mm}
  h1{font-size:22px;margin:0}
  table.items{margin-top:14px;border:1px solid #ccc}
  table.items td,table.items th{border:1px solid #ccc;padding:7px;text-align:right}
  table.items th{background:#f1f5f9}
  .tot{width:60%;margin-right:auto;margin-top:10px}
  .tot td{padding:5px;border-bottom:1px solid #eee}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="head" style="display:flex;justify-content:space-between;border-bottom:3px solid #1f6feb;padding-bottom:8px">
      <div><h1>${esc(settings.shopName)}</h1><div class="muted">${esc(settings.phone || '')}</div></div>
      <div style="text-align:left"><div><b>${job.kind === 'job' ? 'أمر شغل' : 'عرض سعر'} ${esc(job.no)}</b></div><div class="muted">${fmtDate(job.at)}</div></div>
    </div>
    <div style="margin-top:12px">السيد/ ${esc(job.customerName || 'عميل')} ${job.phone ? ' - ' + esc(job.phone) : ''}</div>
    ${job.description ? `<div class="muted" style="margin-top:6px">${esc(job.description)}</div>` : ''}
    <table class="items"><thead><tr><th>البند</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
    <table class="tot">
      <tr><td>الإجمالي</td><td>${money(job.total + (job.discount || 0))} ${esc(currency)}</td></tr>
      ${job.discount ? `<tr><td>خصم</td><td>-${money(job.discount)}</td></tr>` : ''}
      <tr><td><b>الصافي</b></td><td><b>${money(job.total)} ${esc(currency)}</b></td></tr>
    </table>
    ${job.note ? `<div class="muted" style="margin-top:14px">${esc(job.note)}</div>` : ''}
  </div>
  </body></html>`;
}

const METHOD_LABEL = { cash: 'نقدي', card: 'كارت / فيزا', wallet: 'محفظة إلكترونية', credit: 'آجل' };

function money2(n) {
  return money(r2(num(n)));
}

// إيصال الوردية: X للوردية اللي لسه مفتوحة، وZ بعد التقفيل.
// على 80/58 مم بيطلع كالمعتاد، وعلى A4 بيطلع ورقة فيها جدولين واضحين.
function cashHTML(sess, settings, opts) {
  const o = opts || {};
  const mode = resolveMode(settings, o.mode);
  const thermal = mode === 'thermal80' || mode === 'thermal58';
  const widthMm = mode === 'thermal58' ? 58 : 80;
  const currency = settings.currency || 'ج.م';
  const s = sess.summary || {};
  const isZ = !!sess.closedAt;
  const title = isZ ? 'إيصال تقفيل وردية (Z)' : 'تقرير وردية مفتوحة (X)';
  const by = (k) => (s.byMethod && s.byMethod[k]) || { sales: 0, returns: 0, count: 0 };
  const diff = sess.difference == null ? null : r2(sess.difference);
  const diffLabel = diff == null ? '' : Math.abs(diff) < 0.01 ? 'مطابق' : diff < 0 ? 'عجز' : 'زيادة';
  const expenses = (s.expenses || []).map((e) => `<div class="row"><span>${esc(e.category)}${e.note ? ' — ' + esc(e.note) : ''}</span><span>${money2(e.amount)}</span></div>`).join('');

  const cashRows = [
    ['رصيد البداية', money2(s.openingFloat)],
    ['نقدي داخل الدرج', money2(s.cashIn)],
    ['نقدي خارج الدرج', '- ' + money2(s.cashOut)],
  ]
    .map(([k, v]) => `<div class="row"><span>${k}</span><span>${v}</span></div>`)
    .join('');

  const methodRows = ['cash', 'card', 'wallet', 'credit']
    .map((k) => {
      const m = by(k);
      if (!m.sales && !m.returns) return '';
      return `<div class="row"><span>${METHOD_LABEL[k]}</span><span>${money2(m.sales)}${m.returns ? ' — مرتجع ' + money2(m.returns) : ''}</span></div>`;
    })
    .join('');

  const denoms = (sess.denoms || [])
    .map((d) => `<div class="row"><span>${qty(d.value)} × ${d.qty}</span><span>${money2(d.amount)}</span></div>`)
    .join('');

  const body = `
    <div class="center big">${esc(settings.shopName)}</div>
    ${settings.phone ? `<div class="center muted">ت: ${esc(settings.phone)}</div>` : ''}
    <div class="center">${title}</div>
    <hr>
    <div class="row"><span>الوردية</span><span>${esc(sess.no || '')}</span></div>
    <div class="row"><span>الكاشير</span><span>${esc(sess.openedByName || '')}</span></div>
    <div class="row"><span>من</span><span>${fmtDate(sess.openedAt)}</span></div>
    <div class="row"><span>إلى</span><span>${sess.closedAt ? fmtDate(sess.closedAt) : 'لسه مفتوحة'}</span></div>
    <hr>
    <div class="row"><span>عدد الفواتير</span><span>${num(s.salesCount)}</span></div>
    <div class="row"><span>إجمالي المبيعات</span><span>${money2(s.salesTotal)} ${esc(currency)}</span></div>
    <div class="row"><span>خصومات</span><span>${money2(s.discountsTotal)}</span></div>
    <div class="row"><span>مرتجعات (${num(s.returnsCount)})</span><span>- ${money2(s.returnsTotal)}</span></div>
    <hr>
    <div class="muted">حسب طريقة الدفع</div>
    ${methodRows || '<div class="row"><span>مفيش مبيعات</span><span>0.00</span></div>'}
    ${by('credit').sales ? `<div class="row muted"><span>مدفوع من الآجل</span><span>${money2(s.creditPaid)}</span></div>` : ''}
    <hr>
    <div class="muted">حركة الدرج</div>
    ${cashRows}
    ${expenses ? `<div class="muted">مصروفات من الدرج</div>${expenses}` : ''}
    <div class="row"><span>تحصيلات من العملاء</span><span>${money2(s.collectionsTotal)}</span></div>
    <hr>
    <div class="row big"><span>المتوقع</span><span>${money2(sess.expected != null ? sess.expected : s.expected)} ${esc(currency)}</span></div>
    ${isZ ? `<div class="row big"><span>المعدود</span><span>${money2(sess.counted)}</span></div>
    <div class="row big"><span>الفرق${diffLabel ? ' (' + diffLabel + ')' : ''}</span><span>${diff > 0 ? '+' : ''}${money2(diff)}</span></div>` : ''}
    ${isZ && denoms ? `<hr><div class="muted">الفكة المعدودة</div>${denoms}` : ''}
    ${sess.reason ? `<div class="muted">السبب: ${esc(sess.reason)}</div>` : ''}
    ${isZ && sess.variance ? `<div class="muted">اتسجل ${sess.variance.kind === 'shortage' ? 'مصروف عجز' : 'إيراد زيادة'} ${esc(sess.variance.no || '')}</div>` : ''}
    ${!isZ ? `<div class="muted">دي معاينة قبل التقفيل — الأرقام بتتغير لحد ما تقفل الوردية.</div>` : ''}
    <hr>
    <div class="row" style="margin-top:14px"><span>توقيع الكاشير</span><span>توقيع المسؤول</span></div>
    <div class="row muted" style="margin-top:18px"><span>____________</span><span>____________</span></div>`;

  if (thermal) {
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title} ${esc(sess.no || '')}</title>
  <style>${baseCss(settings)}
  @page{size:${widthMm}mm auto;margin:3mm}
  body{width:${widthMm}mm;font-size:12px}
  .sheet{padding:2mm}
  hr{border:0;border-top:1px dashed #333;margin:5px 0}
  .row{display:flex;justify-content:space-between;gap:6px;padding:1px 0}
  .big{font-size:1.12em;font-weight:700}
  .muted{color:#444;font-size:.92em;margin-top:3px}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${body}</div></body></html>`;
  }

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title} ${esc(sess.no || '')}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:14mm}
  body{font-size:13px;background:#f3f4f6}
  .sheet{width:180mm;background:#fff;padding:10mm;border-radius:6px}
  hr{border:0;border-top:1px solid #d0d7de;margin:10px 0}
  .row{display:flex;justify-content:space-between;gap:10px;padding:3px 0}
  .big{font-size:1.15em;font-weight:700}
  .muted{color:#555;margin-top:6px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0;border-radius:0}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${body}</div></body></html>`;
}

// تقرير إغلاق اليوم (Z) — ورقة A4 أو 80 مم.
function dayHTML(doc, settings, opts) {
  const o = opts || {};
  const mode = resolveMode(settings, o.mode);
  const thermal = mode === 'thermal80' || mode === 'thermal58';
  const widthMm = mode === 'thermal58' ? 58 : 80;
  const currency = settings.currency || 'ج.م';
  const t = doc.totals || {};
  const by = (k) => (t.byMethod && t.byMethod[k]) || { sales: 0, returns: 0, count: 0 };
  const shiftRows = (t.shifts || [])
    .map(
      (s) => `<tr><td>${esc(s.no || '')}</td><td>${esc(s.cashier || '')}</td><td>${fmtDate(s.openedAt)}</td><td>${s.closedAt ? fmtDate(s.closedAt) : 'مفتوحة'}</td>
      <td class="n">${money2(s.openingFloat)}</td><td class="n">${money2(s.expected)}</td><td class="n">${s.counted == null ? '—' : money2(s.counted)}</td>
      <td class="n">${s.difference == null ? '—' : money2(s.difference)}</td></tr>`
    )
    .join('');
  const methodRows = ['cash', 'card', 'wallet', 'credit']
    .map((k) => `<tr><td>${METHOD_LABEL[k]}</td><td class="n">${money2(by(k).sales)}</td><td class="n">${money2(by(k).returns)}</td><td class="n">${by(k).count}</td></tr>`)
    .join('');
  const expenseRows = (t.expenses || []).map((e) => `<tr><td>${esc(e.category)}</td><td>${esc(e.note || '')}</td><td class="n">${money2(e.amount)}</td></tr>`).join('');

  const lines = [
    ['عدد الفواتير', num(t.salesCount)],
    ['إجمالي المبيعات', money2(t.salesTotal) + ' ' + currency],
    ['خصومات', money2(t.discountsTotal)],
    ['مرتجعات (' + num(t.returnsCount) + ')', '- ' + money2(t.returnsTotal)],
    ['صافي المبيعات', money2(t.netSales)],
    ['تحصيلات من العملاء', money2(t.collectionsTotal)],
    ['مصروفات', '- ' + money2(t.expensesTotal)],
    ['مدفوعات موردين', '- ' + money2(t.supplierPaid)],
    ['مشتريات نقدية', '- ' + money2(t.purchasesPaid)],
    ['عجز ورديات', '- ' + money2(t.varianceShortage)],
    ['زيادة ورديات', money2(t.varianceOverage)],
    ['رصيد بداية اليوم', money2(t.openingCash)],
    ['الكاش داخل', money2(t.cashIn)],
    ['الكاش خارج', '- ' + money2(t.cashOut)],
    ['المعدود في آخر وردية', t.closingCash == null ? '—' : money2(t.closingCash)],
  ]
    .map(([k, v]) => `<div class="row"><span>${k}</span><span>${v}</span></div>`)
    .join('');

  const head = `
    <div class="center big">${esc(settings.shopName)}</div>
    ${settings.phone ? `<div class="center muted">ت: ${esc(settings.phone)}</div>` : ''}
    <div class="center">تقرير إغلاق يوم — Z</div>
    <hr>
    <div class="row"><span>اليوم</span><span>${esc(doc.day)}</span></div>
    <div class="row"><span>رقم المستند</span><span>${esc(doc.no || '')}</span></div>
    <div class="row"><span>اتقفل</span><span>${fmtDate(doc.closedAt)}</span></div>
    <div class="row"><span>بواسطة</span><span>${esc(doc.closedByName || '')}</span></div>
    <hr>`;

  const tail = `
    <hr>
    <div class="row" style="margin-top:14px"><span>توقيع المسؤول</span><span>توقيع المالك</span></div>
    <div class="row muted" style="margin-top:18px"><span>____________</span><span>____________</span></div>`;

  if (thermal) {
    const shiftLines = (t.shifts || [])
      .map((s) => `<div class="row"><span>${esc(s.no || '')} ${esc(s.cashier || '')}</span><span>${money2(s.counted == null ? s.expected : s.counted)}</span></div>`)
      .join('');
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إغلاق ${esc(doc.day)}</title>
  <style>${baseCss(settings)}
  @page{size:${widthMm}mm auto;margin:3mm}
  body{width:${widthMm}mm;font-size:12px}
  .sheet{padding:2mm}
  hr{border:0;border-top:1px dashed #333;margin:5px 0}
  .row{display:flex;justify-content:space-between;gap:6px;padding:1px 0}
  .big{font-size:1.12em;font-weight:700}
  .muted{color:#444;font-size:.92em;margin-top:3px}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${head}
    <div class="muted">الورديات</div>${shiftLines || '<div>مفيش ورديات</div>'}
    <hr>${lines}${tail}</div></body></html>`;
  }

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إغلاق ${esc(doc.day)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:12mm}
  body{font-size:12.5px;background:#f3f4f6}
  .sheet{width:186mm;background:#fff;padding:9mm;border-radius:6px}
  h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #1f6feb;padding-bottom:4px}
  table.data{width:100%;border-collapse:collapse}
  table.data th,table.data td{border:1px solid #d0d7de;padding:4px 6px;text-align:right}
  table.data th{background:#eef2f7}
  td.n{text-align:left;white-space:nowrap}
  hr{border:0;border-top:1px solid #d0d7de;margin:8px 0}
  .row{display:flex;justify-content:space-between;gap:10px;padding:2px 0}
  .big{font-size:1.15em;font-weight:700}
  .muted{color:#555;margin-top:4px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0;border-radius:0}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${head}
    <h2>الورديات</h2>
    <table class="data"><thead><tr><th>الوردية</th><th>الكاشير</th><th>من</th><th>إلى</th><th>بداية</th><th>متوقع</th><th>معدود</th><th>الفرق</th></tr></thead>
    <tbody>${shiftRows || '<tr><td colspan="8">مفيش ورديات في اليوم ده</td></tr>'}</tbody></table>
    <h2>حسب طريقة الدفع</h2>
    <table class="data"><thead><tr><th>الطريقة</th><th>مبيعات</th><th>مرتجعات</th><th>عدد الفواتير</th></tr></thead><tbody>${methodRows}</tbody></table>
    <h2>ملخص اليوم</h2>
    ${lines}
    <h2>المصروفات</h2>
    <table class="data"><thead><tr><th>البند</th><th>ملاحظة</th><th>المبلغ</th></tr></thead><tbody>${expenseRows || '<tr><td colspan="3">مفيش مصروفات</td></tr>'}</tbody></table>
    ${(doc.reopenings || []).length ? `<h2>إعادة فتح</h2>${doc.reopenings.map((x) => `<div class="row"><span>${fmtDate(x.at)} — ${esc(x.name || '')}</span><span>${esc(x.reason || '')}</span></div>`).join('')}` : ''}
    ${tail}</div></body></html>`;
}

function stocktakeHTML(st, settings) {
  const rows = st.lines
    .map((l) => {
      const diff = l.counted == null ? null : r2(num(l.counted) - num(l.systemQty));
      return `<tr>
      <td>${esc(l.name)}</td><td>${esc(l.baseUnit)}</td>
      <td class="c">${qty(l.systemQty)}</td>
      <td class="c">${l.counted == null ? '—' : qty(l.counted)}</td>
      <td class="c" style="color:${diff ? (diff < 0 ? '#b91c1c' : '#166534') : '#111'}">${diff == null ? '—' : (diff > 0 ? '+' : '') + qty(diff)}</td>
      <td class="c">${money(l.cost || 0)}</td>
      <td class="c">${diff == null ? '—' : money(diff * num(l.cost))}</td>
    </tr>`;
    })
    .join('');
  const t = st.totals || {};
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>جرد ${esc(st.no)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:12mm}
  body{font-size:12px;background:#f3f4f6}
  .sheet{width:186mm;margin:0 auto;background:#fff;padding:8mm;border-radius:6px}
  h1{font-size:19px;margin:0}
  table{width:100%;border-collapse:collapse;margin-top:8px}
  th,td{border:1px solid #d7dee8;padding:4px 6px;text-align:right}
  th{background:#eef4fb}
  td.c{text-align:center}
  .kpi{display:flex;gap:10px;margin-top:10px;font-size:12px}
  .kpi div{border:1px solid #d7dee8;border-radius:6px;padding:5px 9px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div style="display:flex;justify-content:space-between;border-bottom:3px solid #1f6feb;padding-bottom:6px">
      <div><h1>${esc(settings.shopName)} — جرد ${esc(st.no)}</h1>
      <div class="muted">${esc(st.scopeLabel || '')} · ${fmtDate(st.at)} · ${esc(st.userName || '')}</div></div>
      <div class="muted">${st.status === 'approved' ? 'معتمد ' + fmtDate(st.approvedAt) : 'لسه مش معتمد'}</div>
    </div>
    <div class="kpi">
      <div>أصناف معدودة: <b>${t.counted || 0}</b> من ${t.total || st.lines.length}</div>
      <div style="color:${(t.uncounted || 0) ? '#b91c1c' : '#111'}">لم يُجرَد: <b>${t.uncounted || 0}</b></div>
      <div>زيادة: <b>${money(t.gain || 0)}</b></div>
      <div>عجز: <b>${money(t.loss || 0)}</b></div>
      <div>صافي الفرق: <b>${money(t.net || 0)} ${esc(settings.currency || '')}</b></div>
    </div>
    <table><thead><tr><th>الصنف</th><th>الوحدة</th><th>النظام</th><th>المعدود</th><th>الفرق</th><th>التكلفة</th><th>قيمة الفرق</th></tr></thead>
    <tbody>${rows}</tbody></table>
    ${(st.lines || []).some((l) => l.counted == null) ? `<div style="margin-top:10px"><b>أصناف لم تُجرَد (${st.lines.filter((l) => l.counted == null).length}):</b><div class="muted">${st.lines.filter((l) => l.counted == null).map((l) => esc(l.name)).join(' · ')}</div></div>` : ''}
    ${st.reason ? `<div class="muted" style="margin-top:8px">السبب: ${esc(st.reason)}</div>` : ''}
  </div>
  </body></html>`;
}

function statementHTML(st, settings) {
  const currency = settings.currency || 'ج.م';
  const isCust = st.kind === 'customer';
  const p = st.partner || {};
  const period = st.from || st.to ? 'من ' + esc(st.from || 'البداية') + ' إلى ' + esc(st.to || 'النهارده') : 'كل الحركات';
  const rows = st.rows
    .map(
      (r) => `<tr>
      <td>${esc(String(r.at).slice(0, 10))}</td>
      <td>${esc(r.label)}</td>
      <td class="l">${r.debit ? money(r.debit) : ''}</td>
      <td class="l">${r.credit ? money(r.credit) : ''}</td>
      <td class="l">${money(r.balance)}</td>
    </tr>`
    )
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف حساب ${esc(p.name || '')}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:14mm}
  body{font-size:12.5px;background:#f3f4f6}
  .sheet{width:182mm;margin:0 auto;background:#fff;padding:9mm;border-radius:6px}
  h1{font-size:20px;margin:0}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1f6feb;padding-bottom:8px}
  .who{margin:12px 0;font-size:14px}
  table.st{width:100%;border-collapse:collapse;margin-top:6px}
  table.st th,table.st td{border:1px solid #d7dee8;padding:5px 7px;text-align:right}
  table.st th{background:#eef4fb}
  table.st td.l{text-align:left;font-variant-numeric:tabular-nums;white-space:nowrap}
  table.st tr.opening td{background:#fafbfc;color:#555}
  table.st tr.total td{font-weight:700;background:#eef4fb}
  table.st tr.closing td{font-weight:700;font-size:14px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0}}
  /* على التليفون الصفحة بتتصغّر تدخل الشاشة بدل ما تتقص */
  @media screen and (max-width:640px){
    body{font-size:10.5px;background:#fff}
    .sheet{width:100%;padding:6px}
    .head{flex-direction:column;gap:4px}
    h1{font-size:16px}
    table.st th,table.st td{padding:4px 3px}
    table.st th{font-size:9.5px}
  }
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="head">
      <div><h1>${esc(settings.shopName)}</h1>
      <div class="muted">${esc(settings.address || '')}${settings.phone ? ' · ت: ' + esc(settings.phone) : ''}</div></div>
      <div style="text-align:left"><div><b>كشف حساب ${isCust ? 'عميل' : 'مورد'}</b></div><div class="muted">${period}</div>
      <div class="muted">طُبع: ${fmtDate(new Date().toISOString())}</div></div>
    </div>
    <div class="who">
      <div><b>${esc(p.name || '')}</b></div>
      ${p.phone ? `<div class="muted">ت: ${esc(p.phone)}</div>` : ''}
      ${p.address ? `<div class="muted">${esc(p.address)}</div>` : ''}
    </div>
    <table class="st">
      <thead><tr><th style="width:22%">التاريخ</th><th>البيان</th><th style="width:16%">${isCust ? 'عليه' : 'دفعنا'}</th><th style="width:16%">${isCust ? 'دفع / مرتجع' : 'علينا'}</th><th style="width:18%">الرصيد</th></tr></thead>
      <tbody>
        <tr class="opening"><td colspan="4">رصيد أول المدة${st.manual ? ' (منهم ' + money(st.manual) + ' رصيد افتتاحي مسجل)' : ''}</td><td class="l">${money(st.opening)}</td></tr>
        ${rows || '<tr><td colspan="5" class="center muted">مفيش حركات في الفترة دي</td></tr>'}
        <tr class="total"><td colspan="2">الإجمالي</td><td class="l">${money(st.totals.debit)}</td><td class="l">${money(st.totals.credit)}</td><td class="l"></td></tr>
        <tr class="closing"><td colspan="4">${isCust ? 'الرصيد آخر المدة (عليه)' : 'المستحق للمورد آخر المدة'}</td><td class="l">${money(st.closing)} ${esc(currency)}</td></tr>
      </tbody>
    </table>
    <div class="muted" style="margin-top:14px;font-size:11px">كشف حساب من دفتر البرنامج، مبني على المستندات المسجلة.${isCust ? ' الرصيد بالموجب يعني على العميل.' : ' الرصيد بالموجب يعني مستحق للمورد.'}</div>
  </div>
  </body></html>`;
}

module.exports = { receiptHTML, reportHTML, quoteHTML, cashHTML, dayHTML, stocktakeHTML, statementHTML, resolveMode };

},
"server/lib/logic.js": function(module, exports, require){
'use strict';

const { ApiError } = require('./router');
const { r2, num, id, nowISO, daysToExpiry, localDay } = require('./util');
const shoptypes = require('../shoptypes');
const closing = require('./closing');

function modulesOf(db) {
  const t = shoptypes.get(db.settings.shopType);
  return t ? t.modules : {};
}

// ---------- lookups ----------

function byId(list, pid) {
  return list.find((x) => x.id === pid) || null;
}

function productOr404(db, pid) {
  const p = byId(db.products, pid);
  if (!p) throw new ApiError(404, 'الصنف غير موجود');
  return p;
}

function unitOf(product, unitName) {
  const units = product.units && product.units.length ? product.units : [{ name: product.baseUnit || 'قطعة', factor: 1, price: product.price || 0 }];
  const u = units.find((x) => x.name === unitName) || units[0];
  const f = num(u.factor);
  return { name: u.name, factor: f > 0 ? f : 1, price: r2(u.price) };
}

function listPrice(product, listId) {
  const prices = product.prices || {};
  const retail = num(prices.retail != null ? prices.retail : product.price);
  if (listId && listId !== 'retail' && prices[listId] != null && num(prices[listId]) > 0) return num(prices[listId]);
  return retail;
}

function priceFor(product, unitName, listId) {
  const u = unitOf(product, unitName);
  const base = listPrice(product, listId || 'retail');
  const retail = listPrice(product, 'retail');
  if (!retail || retail <= 0 || base === retail) return r2(u.price);
  return r2((u.price * base) / retail);
}

function listOf(db, listId) {
  const lists = db.settings.priceLists || [];
  return lists.find((l) => l.id === listId) || lists[0] || { id: 'retail', name: 'قطاعي' };
}

function currentSession(db) {
  return closing.currentSession(db);
}


// ---------- composite products ----------

function unitFactorOf(product, unitName) {
  const u = unitOf(product, unitName);
  return num(u.factor, 1) || 1;
}

// Expands a composite product into its raw components (one nesting level allowed).
function expandComponents(db, product, qty, depth) {
  depth = depth || 0;
  if (depth > 3) throw new ApiError(400, 'الوصفة فيها تداخل زيادة: ' + product.name);
  const out = [];
  const recipe = Array.isArray(product.recipe) ? product.recipe : [];
  if (!recipe.length) throw new ApiError(400, 'الصنف المركّب ملوش وصفة: ' + product.name);
  for (const r of recipe) {
    const c = byId(db.products, r.productId);
    if (!c) continue;
    const baseQty = r2(num(r.qty) * unitFactorOf(c, r.unit) * qty);
    if (c.isComposite) {
      for (const sub of expandComponents(db, c, baseQty, depth + 1)) {
        const ex = out.find((x) => x.productId === sub.productId);
        if (ex) ex.baseQty = r2(ex.baseQty + sub.baseQty);
        else out.push(sub);
      }
    } else {
      const ex = out.find((x) => x.productId === c.id);
      if (ex) ex.baseQty = r2(ex.baseQty + baseQty);
      else out.push({ productId: c.id, name: c.name, baseQty });
    }
  }
  return out;
}

function compositeCost(db, product) {
  try {
    const comps = expandComponents(db, product, 1, 0);
    return r2(comps.reduce((sum, c) => {
      const p = byId(db.products, c.productId);
      return sum + num(p && p.cost) * c.baseQty;
    }, 0));
  } catch (e) {
    return 0;
  }
}

function assertComponents(db, product, qty) {
  const comps = expandComponents(db, product, qty, 0);
  for (const c of comps) {
    const p = byId(db.products, c.productId);
    if (!p) continue;
    if (db.settings.allowNegativeStock) continue;
    if (r2(num(p.stock) - c.baseQty) < 0) {
      throw new ApiError(400, 'المكوّن غير كافي: ' + p.name + ' (المتاح ' + num(p.stock) + ' ' + p.baseUnit + ' — محتاج ' + c.baseQty + ')');
    }
  }
  return comps;
}

// ---------- stock ----------

// ---------- batches / expiry ----------
// A batch is one delivery of one product with its own expiry date and its own
// remaining quantity. The product's own stock stays the single truth for how
// much is on the shelf; batches are the sub-ledger that says which of it goes
// off first. Sum(batches) can be less than stock only for products that do not
// track expiry, and the expiry screen shows any difference as "without a date".

function batchList(db, productId) {
  return (db.batches || []).filter((b) => b.productId === productId && num(b.qty) > 0);
}

// nearest expiry first; a batch with no date goes last
function fefoSort(a, b) {
  const ea = a.expiry || '9999-12-31';
  const eb = b.expiry || '9999-12-31';
  if (ea !== eb) return ea < eb ? -1 : 1;
  return String(a.receivedAt || '') < String(b.receivedAt || '') ? -1 : 1;
}

function addBatch(db, product, b, user) {
  if (!Array.isArray(db.batches)) db.batches = [];
  if (!(num(b.qty) > 0)) return null;
  const rec = {
    id: id('b'),
    productId: product.id,
    productName: product.name,
    batchNo: String(b.batchNo == null ? '' : b.batchNo).trim().slice(0, 40),
    expiry: b.expiry || null,
    qty: r2(num(b.qty)),
    cost: r2(num(b.cost, product.cost)),
    receivedAt: nowISO(),
    ref: b.ref || '',
    note: String(b.note || '').slice(0, 200),
    userId: user ? user.id : null,
  };
  db.batches.unshift(rec);
  return rec;
}

// takes qtyBase out of the batches, nearest expiry first; returns what it took
function consumeBatches(db, product, qtyBase, filter) {
  let need = r2(num(qtyBase));
  const taken = [];
  if (!(need > 0)) return taken;
  let list = batchList(db, product.id).sort(fefoSort);
  if (typeof filter === 'function') {
    const first = list.filter(filter);
    const rest = list.filter((b) => !filter(b));
    list = first.concat(rest);
  }
  for (const b of list) {
    if (need <= 0) break;
    const take = Math.min(num(b.qty), need);
    if (!(take > 0)) continue;
    b.qty = r2(num(b.qty) - take);
    need = r2(need - take);
    taken.push({ batchId: b.id, batchNo: b.batchNo, expiry: b.expiry, qty: r2(take), cost: r2(num(b.cost)) });
  }
  return taken;
}

function restoreBatch(db, product, alloc, ref, user) {
  const b = (db.batches || []).find((x) => x.id === alloc.batchId);
  if (b) {
    b.qty = r2(num(b.qty) + num(alloc.qty));
    return b;
  }
  return addBatch(db, product, { qty: alloc.qty, cost: alloc.cost, batchNo: alloc.batchNo, expiry: alloc.expiry, ref: ref, note: 'مرتجع' }, user);
}

function batchTotal(db, productId) {
  return r2(batchList(db, productId).reduce((s, b) => s + num(b.qty), 0));
}

function nearestBatch(db, productId) {
  return batchList(db, productId).sort(fefoSort)[0] || null;
}

function tracksExpiry(db, product) {
  return !!product.tracksExpiry || batchList(db, product.id).length > 0;
}

// Every stock change goes through here, so the batch ledger can never drift
// away from the stock: a sale takes the nearest expiry first, a delivery adds
// its own batch, and anything that arrives without a date is kept as a batch
// with no date instead of being quietly lost.
function stockMove(db, product, qtyBase, type, ref, note, user, opts) {
  const before = num(product.stock);
  const after = r2(before + qtyBase);
  product.stock = after;
  const o = opts || {};
  const move = {
    id: id('m'),
    at: nowISO(),
    productId: product.id,
    productName: product.name,
    qty: r2(qtyBase),
    before: r2(before),
    after,
    type,
    ref: ref || '',
    note: note || '',
    userId: user ? user.id : null,
  };
  const q = r2(num(qtyBase));
  if (q < 0 && tracksExpiry(db, product)) {
    move.batches = consumeBatches(db, product, -q, o.batchFilter);
    if (move.batches.length) {
      move.batchNo = move.batches[0].batchNo;
      move.expiry = move.batches[0].expiry;
    }
  } else if (q > 0 && o.batch) {
    const b = addBatch(db, product, Object.assign({ ref: ref || '', cost: product.cost }, o.batch), user);
    if (b) {
      move.batchId = b.id;
      move.batchNo = b.batchNo;
      move.expiry = b.expiry;
    }
  } else if (q > 0 && o.restore) {
    for (const a of o.restore) restoreBatch(db, product, a, ref, user);
    if (o.restore.length) {
      move.batchNo = o.restore[0].batchNo;
      move.expiry = o.restore[0].expiry;
    }
  } else if (q > 0 && product.tracksExpiry) {
    // opening stock, production output, a stocktake increase: it is real stock
    // but nobody said when it expires, so it sits in a batch with no date
    const b = addBatch(db, product, { qty: q, cost: product.cost, batchNo: '', expiry: null, ref: ref || '', note: o.note || 'بدون تاريخ صلاحية' }, user);
    if (b) move.batchId = b.id;
  }
  db.stockMoves.unshift(move);
  if (db.stockMoves.length > 20000) db.stockMoves.length = 20000;
  return move;
}

function assertStock(db, product, qtyBase) {
  if (product.isService) return;
  if (db.settings.allowNegativeStock) return;
  if (r2(num(product.stock) + qtyBase) < 0) {
    throw new ApiError(400, `الكمية غير متاحة في المخزون: ${product.name} (المتاح ${product.stock})`);
  }
}

// ---------- sales ----------

function normalizeLines(db, rawLines, tier, user) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw new ApiError(400, 'الفاتورة فاضية');
  const lines = [];
  for (const raw of rawLines) {
    const p = productOr404(db, raw.productId);
    const u = unitOf(p, raw.unit);
    const q = num(raw.qty);
    if (q <= 0) throw new ApiError(400, `الكمية لازم تكون أكبر من صفر: ${p.name}`);
    let price = raw.price != null && raw.price !== '' ? r2(num(raw.price)) : priceFor(p, u.name, tier);
    if (price < 0) throw new ApiError(400, 'السعر لا يكون سالب');
    const lineDiscount = Math.max(0, r2(num(raw.discount)));
    const gross = r2(q * price);
    if (lineDiscount > gross) throw new ApiError(400, `الخصم أكبر من قيمة الصنف: ${p.name}`);
    const isComposite = !!p.isComposite;
    const comps = isComposite ? assertComponents(db, p, q) : null;
    lines.push({
      productId: p.id,
      name: p.name,
      unit: u.name,
      factor: u.factor,
      qty: q,
      baseQty: r2(q * u.factor),
      price,
      listPrice: priceFor(p, u.name, tier),
      discount: lineDiscount,
      cost: isComposite ? compositeCost(db, p) : r2(p.cost || 0),
      total: r2(gross - lineDiscount),
      isService: !!p.isService,
      isComposite,
      components: comps,
    });
  }
  return lines;
}

function saleTotals(db, lines, discountType, discountValue, taxEnabled) {
  const subtotal = r2(lines.reduce((s, l) => s + l.total, 0));
  let discount = 0;
  const dv = Math.max(0, num(discountValue));
  if (discountType === 'percent') discount = r2((subtotal * Math.min(dv, 100)) / 100);
  else discount = Math.min(r2(dv), subtotal);
  const net = r2(subtotal - discount);
  const useTax = taxEnabled != null ? !!taxEnabled : !!db.settings.taxEnabled;
  const tax = useTax ? r2((net * num(db.settings.taxRate)) / (100 + num(db.settings.taxRate))) : 0;
  return { subtotal, discount, tax, total: net };
}

// dir = -1 when goods leave the shop (sale), +1 when they come back (return).
function applySaleStock(db, sale, dir, user) {
  for (const l of sale.lines) {
    if (l.isService) continue;
    if (l.isComposite) {
      // a composite product has no stock of its own: the components move instead
      const comps = l.components && l.components.length ? l.components : expandComponents(db, byId(db.products, l.productId) || { recipe: [], name: l.name }, l.qty, 0);
      for (const c of comps) {
        const cp = byId(db.products, c.productId);
        if (!cp) continue;
        const delta = r2(dir * c.baseQty);
        if (delta < 0) assertStock(db, cp, delta);
        stockMove(db, cp, delta, dir < 0 ? 'sale-component' : 'return-component', sale.no, l.name, user);
      }
      continue;
    }
    const p = byId(db.products, l.productId);
    if (!p) continue;
    const delta = r2(dir * l.baseQty);
    if (delta < 0) assertStock(db, p, delta);
    const back = dir > 0 && Array.isArray(l.batches) && l.batches.length ? { restore: l.batches } : null;
    const mv = stockMove(db, p, delta, dir < 0 ? 'sale' : 'return', sale.no, '', user, back);
    // what went out, batch by batch, stays on the invoice line so the receipt
    // and a later return both know which delivery it came from
    if (mv && mv.batches && mv.batches.length) l.batches = mv.batches;
  }
}

function createSale(db, user, payload) {
  closing.assertDayOpen(db);
  const list = listOf(db, payload.priceList || payload.tier || 'retail');
  const tier = list.id;
  const lines = normalizeLines(db, payload.lines, tier, user);
  const { subtotal, discount, tax, total } = saleTotals(db, lines, payload.discountType, payload.discountValue, payload.taxEnabled);

  let method = closing.normMethod(payload.method);
  let customer = null;
  if (payload.customerId) {
    customer = byId(db.customers, payload.customerId);
    if (!customer) throw new ApiError(404, 'العميل غير موجود');
  }
  if (method === 'credit') {
    if (!modulesOf(db).credit) throw new ApiError(400, 'البيع بالأجل غير مفعّل لهذا النوع من المحلات');
    if (!customer) throw new ApiError(400, 'لازم تختار عميل للبيع بالأجل');
  }

  // A cashier may not discount beyond the shop limit.
  const hasDiscount = discount > 0 || lines.some((l) => l.discount > 0);
  if (hasDiscount && user.role !== 'owner' && !(user.perms && user.perms.discounts)) {
    throw new ApiError(403, 'مالكش صلاحية الخصم');
  }
  if (hasDiscount && user.role !== 'owner' && db.settings.cashierCanDiscount === false) {
    throw new ApiError(403, 'الخصم غير مسموح للكاشير');
  }
  if (user.role !== 'owner') {
    const pct = subtotal > 0 ? (discount / subtotal) * 100 : 0;
    if (pct > num(db.settings.maxDiscountPercent, 100)) throw new ApiError(403, `أقصى خصم مسموح ${db.settings.maxDiscountPercent}%`);
  }

  let paid = payload.paid != null && payload.paid !== '' ? r2(num(payload.paid)) : total;
  if (method === 'credit') paid = Math.min(Math.max(paid, 0), total);
  else paid = total;
  const due = method === 'credit' ? r2(total - paid) : 0;

  const sess = currentSession(db);
  const sale = {
    id: id('s'),
    no: db.noSeq('sale', 'S'),
    type: 'sale',
    status: 'completed',
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : '',
    tier,
    priceList: tier,
    priceListName: list.name,
    lines,
    subtotal,
    discount,
    discountType: payload.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: num(payload.discountValue),
    tax,
    total,
    paid,
    due,
    method,
    note: String(payload.note || '').slice(0, 300),
    sessionId: sess ? sess.id : null,
    returnOf: null,
  };
  applySaleStock(db, sale, -1, user);
  db.sales.unshift(sale);

  if (method === 'credit' && customer) customer.balance = r2(num(customer.balance) + due);
  db.logAudit(user, 'sale', `${sale.no} - ${sale.total}`);
  return sale;
}

function holdSale(db, user, payload) {
  closing.assertDayOpen(db);
  const list = listOf(db, payload.priceList || payload.tier || 'retail');
  const lines = normalizeLines(db, payload.lines, list.id, user);
  const { subtotal, discount, tax, total } = saleTotals(db, lines, payload.discountType, payload.discountValue, payload.taxEnabled);
  const customer = payload.customerId ? byId(db.customers, payload.customerId) : null;
  const sale = {
    id: id('s'),
    no: db.noSeq('sale', 'S'),
    type: 'sale',
    status: 'held',
    at: nowISO(),
    heldAt: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : '',
    tier: list.id,
    priceList: list.id,
    priceListName: list.name,
    lines,
    subtotal,
    discount,
    discountType: payload.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: num(payload.discountValue),
    tax,
    total,
    paid: 0,
    due: 0,
    method: null,
    note: String(payload.note || '').slice(0, 300),
    sessionId: null,
    returnOf: null,
  };
  db.sales.unshift(sale);
  return sale;
}

function completeHeld(db, user, saleId, payload) {
  closing.assertDayOpen(db);
  const sale = byId(db.sales, saleId);
  if (!sale || sale.status !== 'held') throw new ApiError(404, 'الفاتورة المعلّقة غير موجودة');
  const lines = normalizeLines(db, payload.lines || sale.lines.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, price: l.price, discount: l.discount })), sale.priceList || sale.tier, user);
  const { subtotal, discount, tax, total } = saleTotals(db, lines, payload.discountType, payload.discountValue, payload.taxEnabled);
  const method = closing.normMethod(payload.method);
  let customer = payload.customerId ? byId(db.customers, payload.customerId) : sale.customerId ? byId(db.customers, sale.customerId) : null;
  if (method === 'credit' && !customer) throw new ApiError(400, 'لازم تختار عميل للبيع بالأجل');
  const paid = method === 'credit' ? r2(Math.min(num(payload.paid, total), total)) : total;
  const due = method === 'credit' ? r2(total - paid) : 0;

  sale.lines = lines;
  sale.subtotal = subtotal;
  sale.discount = discount;
  sale.tax = tax;
  sale.total = total;
  sale.method = method;
  sale.paid = paid;
  sale.due = due;
  sale.status = 'completed';
  sale.at = nowISO();
  sale.customerId = customer ? customer.id : null;
  sale.customerName = customer ? customer.name : '';
  sale.sessionId = currentSession(db) ? currentSession(db).id : null;
  sale.userId = user.id;
  sale.userName = user.name;
  applySaleStock(db, sale, -1, user);
  if (method === 'credit' && customer) customer.balance = r2(num(customer.balance) + due);
  db.logAudit(user, 'sale-resume', `${sale.no} - ${sale.total}`);
  return sale;
}

// كم اتارجع قبل كده من نفس سطر الفاتورة: المرتجع ميزيدش عن الأصل
function returnedQty(db, saleId, index, line) {
  let n = 0;
  for (const r of db.sales) {
    if (r.returnOf !== saleId || r.type !== 'return' || r.status !== 'completed') continue;
    for (const l of r.lines || []) {
      const idx = l.lineIndex != null ? l.lineIndex : l.productId === line.productId ? index : -1;
      if (idx === index) n += num(l.qty);
    }
  }
  return r2(n);
}

function remainingQty(db, sale, index) {
  const line = sale.lines[index];
  if (!line) return 0;
  return r2(num(line.qty) - returnedQty(db, sale.id, index, line));
}

function returnSale(db, user, saleId, payload) {
  closing.assertDayOpen(db);
  const orig = byId(db.sales, saleId);
  if (!orig || orig.status !== 'completed' || orig.type !== 'sale') throw new ApiError(404, 'الفاتورة غير موجودة');
  const wanted = Array.isArray(payload.lines) && payload.lines.length
    ? payload.lines
    : orig.lines.map((l, i) => ({ index: i, qty: remainingQty(db, orig, i) }));
  const lines = [];
  for (const w of wanted) {
    const i = Number(w.index);
    const src = orig.lines[i];
    if (!src) continue;
    const remaining = remainingQty(db, orig, i);
    if (remaining <= 0) continue;
    const q = Math.min(num(w.qty), remaining);
    if (q <= 0) continue;
    const unitPrice = src.qty > 0 ? src.total / src.qty : 0;
    const srcProduct = byId(db.products, src.productId);
    const share = src.qty > 0 ? q / src.qty : 0;
    let left = q;
    const backBatches = [];
    for (const a of src.batches || []) {
      if (left <= 0) break;
      const take = r2(Math.min(left, num(a.qty) * share));
      if (!(take > 0)) continue;
      backBatches.push({ batchId: a.batchId, batchNo: a.batchNo, expiry: a.expiry, qty: take, cost: a.cost });
      left = r2(left - take);
    }
    if (left > 0 && backBatches.length) backBatches[backBatches.length - 1].qty = r2(backBatches[backBatches.length - 1].qty + left);
    lines.push({
      lineIndex: i,
      productId: src.productId,
      name: src.name,
      unit: src.unit,
      factor: src.factor,
      qty: q,
      baseQty: r2(q * src.factor),
      price: src.price,
      listPrice: src.price,
      discount: r2(src.discount * (q / src.qty)),
      cost: src.cost,
      total: r2(unitPrice * q),
      isService: src.isService,
      isComposite: !!src.isComposite,
      components: src.isComposite && srcProduct ? expandComponents(db, srcProduct, q, 0) : null,
      batches: backBatches,
    });
  }
  if (!lines.length) throw new ApiError(400, 'مفيش كميات للاسترجاع — الكميات دي اتارجعت قبل كده');
  const subtotal = r2(lines.reduce((s, l) => s + l.total, 0));
  const total = subtotal;
  const ret = {
    id: id('s'),
    no: db.noSeq('sale', 'S'),
    type: 'return',
    status: 'completed',
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: orig.customerId,
    customerName: orig.customerName,
    tier: orig.tier,
    lines,
    subtotal,
    discount: 0,
    discountType: 'amount',
    discountValue: 0,
    tax: 0,
    total,
    paid: total,
    due: 0,
    method: closing.normMethod(orig.method),
    note: String(payload.note || 'استرجاع').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
    returnOf: orig.id,
    returnOfNo: orig.no,
  };
  applySaleStock(db, ret, +1, user);
  for (const l of ret.lines) {
    const p = byId(db.products, l.productId);
    if (!p || p.isService || p.isComposite) continue;
    const qty = num(p.stock);
    const backQty = num(l.baseQty);
    if (backQty > 0 && qty > 0) {
      const oldCost = num(p.cost);
      const restCost = r2((qty * oldCost - backQty * oldCost + backQty * num(l.cost)) / qty);
      p.cost = Number.isFinite(restCost) && restCost >= 0 ? restCost : oldCost;
    }
  }
  db.sales.unshift(ret);
  if (orig.method === 'credit' && orig.customerId) {
    const c = byId(db.customers, orig.customerId);
    if (c) c.balance = r2(num(c.balance) - total);
  }
  db.logAudit(user, 'return', `${orig.no} → ${ret.no} - ${total}`);
  return ret;
}

function voidSale(db, user, saleId) {
  const sale = byId(db.sales, saleId);
  if (!sale) throw new ApiError(404, 'الفاتورة غير موجودة');
  closing.assertDayOpen(db, sale.at);
  if (sale.status === 'voided') throw new ApiError(400, 'الفاتورة ملغية بالفعل');
  if (sale.status === 'held') {
    sale.status = 'voided';
    db.logAudit(user, 'hold-cancel', sale.no);
    return sale;
  }
  applySaleStock(db, sale, +1, user);
  if (sale.method === 'credit' && sale.customerId) {
    const c = byId(db.customers, sale.customerId);
    if (c) c.balance = r2(num(c.balance) - num(sale.due));
  }
  sale.status = 'voided';
  sale.voidedAt = nowISO();
  db.logAudit(user, 'sale-void', sale.no);
  return sale;
}

// ---------- purchases ----------

function createPurchase(db, user, payload) {
  closing.assertDayOpen(db);
  const supplier = payload.supplierId ? byId(db.suppliers, payload.supplierId) : null;
  if (!Array.isArray(payload.lines) || !payload.lines.length) throw new ApiError(400, 'أمر الشراء فاضي');
  const lines = payload.lines.map((raw) => {
    const p = productOr404(db, raw.productId);
    const u = unitOf(p, raw.unit);
    const q = num(raw.qty);
    if (q <= 0) throw new ApiError(400, `الكمية غلط: ${p.name}`);
    const cost = r2(num(raw.cost));
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.expiry || '')) ? String(raw.expiry) : null;
    return {
      productId: p.id,
      name: p.name,
      unit: u.name,
      factor: u.factor,
      qty: q,
      baseQty: r2(q * u.factor),
      cost,
      total: r2(q * cost),
      batchNo: String(raw.batchNo == null ? '' : raw.batchNo).trim().slice(0, 40),
      expiry,
    };
  });
  const total = r2(lines.reduce((s, l) => s + l.total, 0));
  const paid = Math.min(r2(num(payload.paid, total)), total);
  const due = r2(total - paid);
  const purchase = {
    id: id('p'),
    no: db.noSeq('purchase', 'P'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    supplierId: supplier ? supplier.id : null,
    supplierName: supplier ? supplier.name : String(payload.supplierName || ''),
    lines,
    total,
    paid,
    due,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  for (const l of lines) {
    const p = byId(db.products, l.productId);
    if (!p) continue;
    const batch = p.tracksExpiry || l.expiry || l.batchNo ? { qty: l.baseQty, cost: l.cost, batchNo: l.batchNo, expiry: l.expiry } : null;
    stockMove(db, p, l.baseQty, 'purchase', purchase.no, '', user, batch ? { batch } : null);
    // moving average cost per base unit
    if (!p.isService && l.baseQty > 0) {
      const oldQty = Math.max(0, num(p.stock) - l.baseQty);
      const oldCost = num(p.cost);
      const newCost = (oldQty * oldCost + l.total) / Math.max(1e-9, oldQty + l.baseQty);
      p.cost = r2(newCost);
    }
  }
  if (supplier && due > 0) supplier.balance = r2(num(supplier.balance) + due);
  db.purchases.unshift(purchase);
  db.logAudit(user, 'purchase', `${purchase.no} - ${total}`);
  return purchase;
}

// ---------- purchase returns ----------
// كم اتارجع قبل كده من سطر أمر الشراء
function returnedPurchaseQty(db, purchaseId, index) {
  let n = 0;
  for (const r of db.purchaseReturns || []) {
    if (r.purchaseId !== purchaseId) continue;
    for (const l of r.lines || []) {
      const idx = l.lineIndex != null ? l.lineIndex : index;
      if (idx === index) n += num(l.qty);
    }
  }
  return r2(n);
}

function remainingPurchaseQty(db, purchase, index) {
  const line = purchase.lines[index];
  if (!line) return 0;
  return r2(num(line.qty) - returnedPurchaseQty(db, purchase.id, index));
}

// مرتجع مشتريات: البضاعة تخرج من المخزون، ومتوسط التكلفة يرجع زي ما كان،
// ورصيد المورد يقل بقيمة المرتجع.
function returnPurchase(db, user, purchaseId, payload) {
  closing.assertDayOpen(db);
  const orig = byId(db.purchases, purchaseId);
  if (!orig) throw new ApiError(404, 'أمر الشراء غير موجود');
  if (!Array.isArray(orig.lines) || !orig.lines.length) throw new ApiError(400, 'أمر الشراء فاضي');
  if (!Array.isArray(db.purchaseReturns)) db.purchaseReturns = [];
  const wanted = Array.isArray(payload.lines) && payload.lines.length
    ? payload.lines
    : orig.lines.map((l, i) => ({ index: i, qty: remainingPurchaseQty(db, orig, i) }));
  const lines = [];
  for (const w of wanted) {
    const i = Number(w.index);
    const src = orig.lines[i];
    if (!src) continue;
    const left = remainingPurchaseQty(db, orig, i);
    if (left <= 0) continue;
    const q = num(w.qty);
    if (q <= 0) continue;
    if (q > left + 0.0001) throw new ApiError(400, `الكمية أكبر من المتبقي من ${src.name}: المتاح ${left}`);
    const p = byId(db.products, src.productId);
    if (!p) throw new ApiError(404, 'الصنف مش موجود: ' + src.name);
    const factor = num(src.factor) > 0 ? num(src.factor) : 1;
    const cost = r2(num(src.cost));
    lines.push({
      lineIndex: i,
      productId: p.id,
      name: p.name,
      unit: src.unit,
      factor,
      qty: r2(q),
      baseQty: r2(q * factor),
      cost,
      total: r2(q * cost),
    });
  }
  if (!lines.length) throw new ApiError(400, 'مفيش كميات للاسترجاع — الكميات دي اتارجعت قبل كده');
  const total = r2(lines.reduce((s, l) => s + l.total, 0));
  const ret = {
    id: id('prt'),
    no: db.noSeq('purchaseReturn', 'PR'),
    type: 'purchase-return',
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    supplierId: orig.supplierId || null,
    supplierName: orig.supplierName || '',
    purchaseId: orig.id,
    purchaseNo: orig.no,
    lines,
    total,
    note: String(payload.note || 'مرتجع مشتريات').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };

  for (const l of lines) {
    const p = byId(db.products, l.productId);
    if (!p) continue;
    if (!p.isService) {
      if (!db.settings.allowNegativeStock && r2(num(p.stock) - l.baseQty) < 0) {
        throw new ApiError(400, `مش ممكن ترجّع ${l.name} أكتر من اللي في المخزون (المتاح ${p.stock})`);
      }
      // نرجّع من نفس تشغيلة أمر الشراء الأول، وبعدين الأقرب انتهاءً
      const fromPurchase = (b) => b.ref === orig.no && (!l.batchNo || b.batchNo === l.batchNo);
      const stockBefore = r2(num(p.stock));
      const costBefore = num(p.cost);
      stockMove(db, p, -l.baseQty, 'purchase-return', ret.no, orig.no, user, { batchFilter: fromPurchase });
      // متوسط التكلفة: نشيل قيمة المرتجع بتكلفته، والباقي على الكمية الباقية
      const after = num(p.stock);
      if (after > 0 && stockBefore > 0) {
        const value = stockBefore * costBefore - l.baseQty * l.cost;
        const newCost = value / after;
        p.cost = Number.isFinite(newCost) && newCost >= 0 ? r2(newCost) : r2(costBefore);
      }
    }
  }

  if (orig.supplierId) {
    const sup = byId(db.suppliers, orig.supplierId);
    if (sup) sup.balance = r2(num(sup.balance) - total);
  }
  orig.returnedTotal = r2(num(orig.returnedTotal) + total);
  orig.returns = Array.isArray(orig.returns) ? orig.returns : [];
  orig.returns.push(ret.id);
  db.purchaseReturns.unshift(ret);
  db.logAudit(user, 'purchase-return', `${orig.no} → ${ret.no} - ${total}`);
  return ret;
}

// ---------- production ----------

function produce(db, user, payload) {
  closing.assertDayOpen(db);
  const out = productOr404(db, payload.productId);
  const qtyOut = num(payload.qty);
  if (qtyOut <= 0) throw new ApiError(400, 'الكمية لازم تكون أكبر من صفر');
  const kind = payload.kind === 'roast' ? 'roast' : 'recipe';
  const consumes = [];

  if (kind === 'roast') {
    const rawP = productOr404(db, payload.rawProductId);
    const yieldPct = Math.min(100, Math.max(1, num(payload.yieldPct, 80)));
    const rawQty = num(payload.rawQty) > 0 ? num(payload.rawQty) : r2((qtyOut * 100) / yieldPct);
    consumes.push({ product: rawP, qty: rawQty });
    payload._yieldPct = yieldPct;
    payload._rawQty = rawQty;
  } else {
    const recipe = Array.isArray(out.recipe) ? out.recipe : [];
    if (!recipe.length) throw new ApiError(400, 'الصنف ملوش وصفة. ضيف مكونات الوصفة الأول.');
    for (const r of recipe) {
      const c = productOr404(db, r.productId);
      consumes.push({ product: c, qty: r2(num(r.qty) * qtyOut) });
    }
  }

  for (const c of consumes) assertStock(db, c.product, -c.qty);

  const prod = {
    id: id('pr'),
    no: db.noSeq('production', 'PR'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    kind,
    productId: out.id,
    productName: out.name,
    qty: qtyOut,
    rawProductId: kind === 'roast' ? payload.rawProductId : null,
    rawQty: kind === 'roast' ? payload._rawQty : null,
    yieldPct: kind === 'roast' ? payload._yieldPct : null,
    consumes: consumes.map((c) => ({ productId: c.product.id, name: c.product.name, qty: c.qty })),
    note: String(payload.note || '').slice(0, 300),
  };

  for (const c of consumes) stockMove(db, c.product, -c.qty, 'production-out', prod.no, '', user);
  stockMove(db, out, qtyOut, 'production-in', prod.no, '', user);

  // cost of produced batch = cost of consumed materials
  const matCost = consumes.reduce((s, c) => s + num(c.product.cost) * c.qty, 0);
  if (qtyOut > 0) {
    const unitCost = matCost / qtyOut;
    if (unitCost > 0) out.cost = r2(unitCost);
  }
  db.productions.unshift(prod);
  db.logAudit(user, 'production', `${prod.no} - ${out.name} × ${qtyOut}`);
  return prod;
}

// ---------- money ----------

function collectFromCustomer(db, user, customerId, payload) {
  closing.assertDayOpen(db);
  const c = byId(db.customers, customerId);
  if (!c) throw new ApiError(404, 'العميل غير موجود');
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  if (amount > num(c.balance) + 0.009) throw new ApiError(400, `المبلغ أكبر من المديونية (${c.balance})`);
  const pay = {
    id: id('pay'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: c.id,
    customerName: c.name,
    amount,
    method: 'cash',
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  c.balance = r2(num(c.balance) - amount);
  db.payments.unshift(pay);
  db.logAudit(user, 'collect', `${c.name} - ${amount}`);
  return pay;
}

function paySupplier(db, user, supplierId, payload) {
  closing.assertDayOpen(db);
  const s = byId(db.suppliers, supplierId);
  if (!s) throw new ApiError(404, 'المورد غير موجود');
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  if (amount > num(s.balance) + 0.009) throw new ApiError(400, `المبلغ أكبر من المستحق (${s.balance})`);
  const pay = {
    id: id('spay'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    supplierId: s.id,
    supplierName: s.name,
    amount,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  s.balance = r2(num(s.balance) - amount);
  db.supplierPayments.unshift(pay);
  db.logAudit(user, 'supplier-pay', `${s.name} - ${amount}`);
  return pay;
}

function addExpense(db, user, payload) {
  closing.assertDayOpen(db);
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  const ex = {
    id: id('e'),
    no: db.noSeq('expense', 'E'),
    at: payload.at ? new Date(payload.at).toISOString() : nowISO(),
    userId: user.id,
    userName: user.name,
    category: String(payload.category || 'مصروفات عامة').slice(0, 80),
    amount,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  db.expenses.unshift(ex);
  db.logAudit(user, 'expense', `${ex.category} - ${amount}`);
  return ex;
}

// الوردية وإغلاق اليوم انتقلوا لـ closing.js — هنا بس الاختصارات عشان باقي
// الكود القديم يفضل شغال زي ما هو.
function addIncome(db, user, payload) {
  closing.assertDayOpen(db);
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  const inc = {
    id: id('i'),
    no: db.noSeq('income', 'I'),
    at: payload.at ? new Date(payload.at).toISOString() : nowISO(),
    userId: user.id,
    userName: user.name,
    category: String(payload.category || 'إيرادات أخرى').slice(0, 80),
    amount,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
    refType: '',
    refId: null,
  };
  db.incomes.unshift(inc);
  db.logAudit(user, 'income', `${inc.category} - ${amount}`);
  return inc;
}

function sessionSummary(db, sess) {
  return closing.sessionSummary(db, sess);
}

function openSession(db, user, payload) {
  return closing.openSession(db, user, payload);
}

function closeSession(db, user, payload) {
  return closing.closeSession(db, user, payload);
}

module.exports = {
  byId,
  batchList,
  batchTotal,
  nearestBatch,
  addBatch,
  consumeBatches,
  daysToExpiry,
  localDay,
  expandComponents,
  compositeCost,
  assertComponents,
  priceFor,
  listPrice,
  listOf,
  productOr404,
  unitOf,
  priceFor,
  currentSession,
  stockMove,
  assertStock,
  createSale,
  holdSale,
  completeHeld,
  returnSale,
  remainingQty,
  voidSale,
  createPurchase,
  returnPurchase,
  remainingPurchaseQty,
  produce,
  collectFromCustomer,
  paySupplier,
  addExpense,
  addIncome,
  openSession,
  closeSession,
  sessionSummary,
  assertDayOpen: closing.assertDayOpen,
  saleTotals,
  normalizeLines,
};

},
"server/shoptypes.js": function(module, exports, require){
'use strict';

/**
 * كل نوع محل بيظبط الوحدات والشاشات والتصنيفات الافتراضية.
 * modules: weight وزن، barcode باركود، credit بيع بالأجل، recipes وصفات،
 * production إنتاج، jobs أوامر شغل، quotes عروض أسعار، tiers أسعار جملة، roast تحميص/تصفية.
 */
const TYPES = {
  grocery: {
    key: 'grocery',
    name: 'بقالة',
    icon: '🛒',
    desc: 'مواد غذائية ومشروبات ومنظفات',
    baseUnit: 'قطعة',
    units: ['قطعة', 'كيلو', 'علبة', 'كرتونة'],
    modules: { weight: true, barcode: true, credit: true, recipes: false, production: false, jobs: false, quotes: false, tiers: false, roast: false },
    categories: ['بقالة جافة', 'مشروبات', 'منظفات', 'ألبان وأجبان', 'مخبوزات', 'سجائر'],
  },
  plumbing: {
    key: 'plumbing',
    name: 'سباكة وكهرباء',
    icon: '🔧',
    desc: 'مواسير وخلاطات وأسلاك ولمبات',
    baseUnit: 'قطعة',
    units: ['قطعة', 'متر', 'لفة', 'علبة', 'كرتونة'],
    modules: { weight: false, barcode: true, credit: true, recipes: false, production: false, jobs: true, quotes: true, tiers: true, roast: false },
    categories: ['مواسير', 'خلاطات', 'أسلاك', 'مفاتيح ومقابس', 'لمبات', 'عدد يدوية'],
  },
  ful: {
    key: 'ful',
    name: 'فول وطعمية',
    icon: '🍽️',
    desc: 'وجبات فول وطعمية وطواجن',
    baseUnit: 'وجبة',
    units: ['وجبة', 'طبق', 'كيلو', 'علبة'],
    modules: { weight: true, barcode: false, credit: false, recipes: true, production: true, jobs: false, quotes: false, tiers: false, roast: false },
    categories: ['وجبات', 'فطار', 'مشروبات', 'حلويات'],
  },
  bakery: {
    key: 'bakery',
    name: 'فرن بلدي وفينو',
    icon: '🥖',
    desc: 'عيش بلدي وفينو ومخبوزات',
    baseUnit: 'رغيف',
    units: ['رغيف', 'ربطة', 'كيلو', 'كرتونة'],
    modules: { weight: true, barcode: false, credit: false, recipes: true, production: true, jobs: false, quotes: false, tiers: false, roast: false },
    categories: ['عيش بلدي', 'فينو', 'فطير', 'كحك وبسكويت'],
  },
  hardware: {
    key: 'hardware',
    name: 'أدوات وخردوات',
    icon: '🔨',
    desc: 'خردوات ودهانات وأدوات',
    baseUnit: 'قطعة',
    units: ['قطعة', 'متر', 'كيلو', 'لفة', 'علبة'],
    modules: { weight: true, barcode: true, credit: true, recipes: false, production: false, jobs: true, quotes: true, tiers: true, roast: false },
    categories: ['خردوات', 'دهانات', 'مسامير', 'أدوات كهرباء', 'لواصق'],
  },
  muqalla: {
    key: 'muqalla',
    name: 'مقلة (تسالي ومكسرات)',
    icon: '🥜',
    desc: 'مكسرات وتحميص وتسالي بالوزن',
    baseUnit: 'كيلو',
    units: ['كيلو', 'نصف كيلو', 'ربع كيلو', 'جرام'],
    modules: { weight: true, barcode: false, credit: true, recipes: false, production: true, jobs: false, quotes: false, tiers: true, roast: true },
    categories: ['مكسرات', 'تسالي', 'تحميص', 'فواكه مجففة'],
  },
};

const MODULE_LABELS = {
  weight: 'البيع بالوزن',
  barcode: 'الباركود',
  credit: 'البيع بالأجل',
  recipes: 'الوصفات',
  production: 'الإنتاج',
  jobs: 'أوامر الشغل',
  quotes: 'عروض الأسعار',
  tiers: 'أسعار الجملة',
  roast: 'التحميص والتصفية',
};

function list() {
  return Object.values(TYPES).map((t) => ({ key: t.key, name: t.name, icon: t.icon, desc: t.desc, units: t.units, modules: t.modules }));
}

function get(key) {
  return TYPES[key] || null;
}

module.exports = { TYPES, MODULE_LABELS, list, get };

},
"server/lib/closing.js": function(module, exports, require){
'use strict';
// الورديات وإغلاق اليوم — كل اللي بيخص درج الكاشير وقفل اليوم نفسه.
//
// قاعدة الدرج: المتوقع = رصيد البداية + الكاش الداخل - الكاش الخارج. الكارت
// والمحفظة ما بيدخلوش الدرج، فمش بيتحسبوا في المتوقع، وبيظهروا في الإيصال
// كأرقام لوحدها عشان ما يبقاش فيه فرق وهمي.

const { ApiError } = require('./router');
const { r2, num, id, nowISO, localDay, dayStart, dayEnd } = require('./util');

// الفكة المصرية: أوراق ومعدن، والقروش.
const DENOMS = [200, 100, 50, 20, 10, 5, 1, 0.5, 0.25];
const PAY_METHODS = [
  { key: 'cash', label: 'نقدي', drawer: true },
  { key: 'card', label: 'كارت / فيزا', drawer: false },
  { key: 'wallet', label: 'محفظة إلكترونية', drawer: false },
  { key: 'credit', label: 'آجل (على الحساب)', drawer: false },
];
const METHOD_KEYS = PAY_METHODS.map((m) => m.key);

function methodLabel(k) {
  const m = PAY_METHODS.find((x) => x.key === k);
  return m ? m.label : String(k || '');
}

function normMethod(v) {
  return METHOD_KEYS.indexOf(v) >= 0 ? v : 'cash';
}

function currentSession(db) {
  return (db.cashSessions || []).find((s) => !s.closedAt) || null;
}

function sessionById(db, sid) {
  return (db.cashSessions || []).find((s) => s.id === sid) || null;
}

// ---------- قفل اليوم ----------

function dayCloseFor(db, day) {
  const k = day || localDay();
  return (db.dayCloses || []).find((d) => d.day === k) || null;
}

function isDayLocked(db, when) {
  const d = dayCloseFor(db, localDay(when ? new Date(when) : new Date()));
  return !!(d && d.status === 'closed');
}

// بيتنادى قبل أي مستند جديد أو تعديل: لو اليوم مقفول مايتعملش أي حاجة فيه.
function assertDayOpen(db, when) {
  const k = localDay(when ? new Date(when) : new Date());
  const d = dayCloseFor(db, k);
  if (d && d.status === 'closed') {
    throw new ApiError(400, `يوم ${k} مقفول — مفيش فواتير أو مصروفات أو تعديلات تتسجل فيه. المالك يفتحه من «إغلاق اليوم» لو لازم.`);
  }
}

// ---------- ملخص الوردية ----------

function inWindow(sess, at) {
  const t = new Date(at).getTime();
  const from = new Date(sess.openedAt).getTime();
  const to = sess.closedAt ? new Date(sess.closedAt).getTime() : Date.now();
  return t >= from && t <= to;
}

// مستند بيخص الوردية لو اتعمل وهو مفتوح. لو عليه وردية تانية مايتحسبش.
function ownedBy(sess, doc) {
  return !doc.sessionId || doc.sessionId === sess.id;
}

function isVarianceDoc(doc) {
  return doc && doc.refType === 'shift-variance';
}

function sessionSummary(db, sess) {
  // الورديات الجديدة بتربط المستند بنفسها (sessionId) — أدق من الوقت، وما
  // بتخليش فاتورة اتعملت في نفس اللحظة قبل فتح الوردية تتحسب عليها.
  // الورديات القديمة اللي اتفتحت قبل التحديث لسه بتتحسب بالوقت.
  const mine = sess.v === 2 ? (d) => d.sessionId === sess.id : (d) => inWindow(sess, d.at) && ownedBy(sess, d);

  const completed = (db.sales || []).filter((s) => s.status === 'completed' && mine(s));
  const sales = completed.filter((s) => s.type === 'sale');
  const returns = completed.filter((s) => s.type === 'return');
  const expenses = (db.expenses || []).filter((e) => mine(e) && !isVarianceDoc(e));
  const incomes = (db.incomes || []).filter((e) => mine(e) && !isVarianceDoc(e));
  const collections = (db.payments || []).filter((p) => mine(p));
  const supplierPays = (db.supplierPayments || []).filter((p) => mine(p));
  const purchases = (db.purchases || []).filter((p) => mine(p));

  const sum = (arr, f) => r2(arr.reduce((s, x) => s + num(f(x)), 0));
  const byMethod = {};
  for (const k of METHOD_KEYS) byMethod[k] = { sales: 0, returns: 0, count: 0 };
  for (const s of sales) {
    const m = normMethod(s.method);
    byMethod[m].sales = r2(byMethod[m].sales + num(s.total));
    byMethod[m].count += 1;
  }
  for (const r of returns) {
    const m = normMethod(r.method);
    byMethod[m].returns = r2(byMethod[m].returns + num(r.total));
  }

  // الكاش اللي دخل الدرج فعلًا: النقدي + المدفوع من الآجل + التحصيلات.
  const cashIn = r2(
    byMethod.cash.sales + sum(sales.filter((s) => normMethod(s.method) === 'credit'), (s) => s.paid) + sum(collections, (p) => p.amount) + sum(incomes, (i) => i.amount)
  );
  const cashOut = r2(
    byMethod.cash.returns + sum(expenses, (e) => e.amount) + sum(supplierPays, (p) => p.amount) + sum(purchases, (p) => p.paid)
  );
  const openingFloat = r2(sess.openingFloat);
  const expected = r2(openingFloat + cashIn - cashOut);

  return {
    openingFloat,
    salesCount: sales.length,
    salesTotal: sum(sales, (s) => s.total),
    subtotal: sum(sales, (s) => s.subtotal),
    discountsTotal: sum(sales, (s) => s.discount),
    taxTotal: sum(sales, (s) => s.tax),
    cashSales: byMethod.cash.sales,
    cardSales: byMethod.card.sales,
    walletSales: byMethod.wallet.sales,
    creditSales: byMethod.credit.sales,
    creditPaid: sum(sales.filter((s) => normMethod(s.method) === 'credit'), (s) => s.paid),
    creditDue: sum(sales.filter((s) => normMethod(s.method) === 'credit'), (s) => s.due),
    returnsCount: returns.length,
    returnsTotal: sum(returns, (r) => r.total),
    returnsCash: byMethod.cash.returns,
    returnsCard: byMethod.card.returns,
    returnsWallet: byMethod.wallet.returns,
    returnsCredit: byMethod.credit.returns,
    byMethod,
    expensesTotal: sum(expenses, (e) => e.amount),
    expensesCount: expenses.length,
    expenses: expenses.map((e) => ({ id: e.id, category: e.category, amount: r2(e.amount), note: e.note || '' })),
    incomesTotal: sum(incomes, (i) => i.amount),
    incomes: incomes.map((i) => ({ id: i.id, category: i.category, amount: r2(i.amount), note: i.note || '' })),
    collectionsTotal: sum(collections, (p) => p.amount),
    supplierPaid: sum(supplierPays, (p) => p.amount),
    purchasesTotal: sum(purchases, (p) => p.total),
    purchasesPaid: sum(purchases, (p) => p.paid),
    cashIn,
    cashOut,
    expected,
  };
}

// ---------- فتح وقفل الوردية ----------

function openSession(db, user, payload) {
  const open = currentSession(db);
  if (open) {
    const when = new Date(open.openedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    if (open.openedBy === user.id) {
      throw new ApiError(400, `عندك وردية مفتوحة من ${when} (${open.no || ''}) — اقفلها الأول. مفيش ورديتين مفتوحتين في نفس الوقت.`);
    }
    throw new ApiError(400, `الدرج مفتوح على وردية ${open.openedByName || 'كاشير تاني'} من ${when}. لازم تقفلها قبل ما تفتح وردية جديدة.`);
  }
  assertDayOpen(db, null);
  const openingFloat = r2(num(payload.openingFloat));
  if (openingFloat < 0) throw new ApiError(400, 'رصيد البداية مايكونش سالب');
  const sess = {
    id: id('cs'),
    no: db.noSeq('shift', 'W'),
    day: localDay(),
    openedAt: nowISO(),
    openedBy: user.id,
    openedByName: user.name,
    openingFloat,
    v: 2,
    closedAt: null,
    closedBy: null,
    closedByName: '',
    counted: null,
    expected: null,
    difference: null,
    denoms: null,
    reason: '',
    note: '',
    variance: null,
    summary: null,
  };
  db.cashSessions.unshift(sess);
  db.logAudit(user, 'cash-open', `${sess.no} - ${openingFloat}`);
  return sess;
}

function normalizeDenoms(input) {
  const out = [];
  for (const d of Array.isArray(input) ? input : []) {
    const value = r2(num(d && d.value));
    const qty = Math.max(0, Math.floor(num(d && d.qty)));
    if (!(value > 0) || qty <= 0) continue;
    out.push({ value, qty, amount: r2(value * qty) });
  }
  return out.sort((a, b) => b.value - a.value);
}

// العجز مصروف، والزيادة إيراد. الفرق ماينسحبش من الدرج ويسكت، بيتسجل في
// اليومية بمستند مربوط بالوردية عشان يبان في التقارير وفي سجل التدقيق.
function postVariance(db, user, sess, difference, reason) {
  if (Math.abs(difference) < 0.01) return null;
  const amount = r2(Math.abs(difference));
  const label = sess.no || sess.id;
  const note = `وردية ${label} — ${reason}`.slice(0, 300);
  if (difference < 0) {
    const ex = {
      id: id('e'),
      no: db.noSeq('expense', 'E'),
      at: nowISO(),
      userId: user.id,
      userName: user.name,
      category: 'عجز وردية',
      amount,
      note,
      sessionId: sess.id,
      refType: 'shift-variance',
      refId: sess.id,
    };
    db.expenses.unshift(ex);
    db.logAudit(user, 'shift-shortage', `${label} - ${amount}`);
    return { kind: 'shortage', docType: 'expense', docId: ex.id, no: ex.no, amount };
  }
  const inc = {
    id: id('i'),
    no: db.noSeq('income', 'I'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    category: 'زيادة وردية',
    amount,
    note,
    sessionId: sess.id,
    refType: 'shift-variance',
    refId: sess.id,
  };
  db.incomes.unshift(inc);
  db.logAudit(user, 'shift-overage', `${label} - ${amount}`);
  return { kind: 'overage', docType: 'income', docId: inc.id, no: inc.no, amount };
}

function closeSession(db, user, payload) {
  const sess = currentSession(db);
  if (!sess) throw new ApiError(400, 'مفيش وردية مفتوحة');
  const denoms = normalizeDenoms(payload.denoms);
  const denomTotal = r2(denoms.reduce((s, d) => s + d.amount, 0));
  let counted;
  if (denoms.length) {
    counted = denomTotal;
    if (payload.counted != null && payload.counted !== '' && Math.abs(num(payload.counted) - denomTotal) > 0.009) {
      throw new ApiError(400, `مجموع الفكة (${denomTotal}) مش مطابق للمبلغ المعدود (${r2(num(payload.counted))})`);
    }
  } else {
    if (payload.counted == null || payload.counted === '') throw new ApiError(400, 'عدّ الفلوس الأول: اكتب الفكة أو المبلغ الموجود في الدرج');
    counted = r2(num(payload.counted));
  }
  if (!(counted >= 0)) throw new ApiError(400, 'المبلغ المعدود مايكونش سالب');

  const summary = sessionSummary(db, sess);
  const expected = summary.expected;
  const difference = r2(counted - expected);
  const reason = String(payload.note || payload.reason || '').trim().slice(0, 300);
  if (Math.abs(difference) >= 0.01 && reason.length < 3) {
    throw new ApiError(400, `فيه فرق ${difference} — اكتب سببه قبل التقفيل (الفرق بيتسجل عجز أو زيادة، مش بيتشال).`);
  }

  sess.closedAt = nowISO();
  sess.closedBy = user.id;
  sess.closedByName = user.name;
  sess.expected = expected;
  sess.counted = counted;
  sess.difference = difference;
  sess.denoms = denoms.length ? denoms : null;
  sess.denomTotal = denoms.length ? denomTotal : null;
  sess.reason = reason;
  sess.note = reason;
  sess.summary = summary;
  sess.variance = postVariance(db, user, sess, difference, reason);
  db.logAudit(user, 'cash-close', `${sess.no || sess.id} - متوقع ${expected} - موجود ${counted} - فرق ${difference}`);
  return sess;
}

// ---------- إغلاق اليوم ----------

function shiftsOfDay(db, day) {
  return (db.cashSessions || [])
    .filter((s) => localDay(s.openedAt) === day)
    .slice()
    .sort((a, b) => new Date(a.openedAt).getTime() - new Date(b.openedAt).getTime());
}

function openShiftsUpTo(db, day) {
  const end = dayEnd(day).getTime();
  return (db.cashSessions || []).filter((s) => !s.closedAt && new Date(s.openedAt).getTime() <= end);
}

function dayTotals(db, day) {
  const a = dayStart(day).getTime();
  const b = dayEnd(day).getTime();
  const win = (d) => {
    const t = new Date(d.at).getTime();
    return t >= a && t <= b;
  };
  const completed = (db.sales || []).filter((s) => s.status === 'completed' && win(s));
  const sales = completed.filter((s) => s.type === 'sale');
  const returns = completed.filter((s) => s.type === 'return');
  const expenses = (db.expenses || []).filter((e) => win(e) && !isVarianceDoc(e));
  const incomes = (db.incomes || []).filter((e) => win(e) && !isVarianceDoc(e));
  const varianceExpenses = (db.expenses || []).filter((e) => win(e) && isVarianceDoc(e));
  const varianceIncomes = (db.incomes || []).filter((e) => win(e) && isVarianceDoc(e));
  const collections = (db.payments || []).filter((p) => win(p));
  const supplierPays = (db.supplierPayments || []).filter((p) => win(p));
  const purchases = (db.purchases || []).filter((p) => win(p));
  const sum = (arr, f) => r2(arr.reduce((s, x) => s + num(f(x)), 0));

  const byMethod = {};
  for (const k of METHOD_KEYS) byMethod[k] = { sales: 0, returns: 0, count: 0 };
  for (const s of sales) {
    const m = normMethod(s.method);
    byMethod[m].sales = r2(byMethod[m].sales + num(s.total));
    byMethod[m].count += 1;
  }
  for (const r of returns) {
    const m = normMethod(r.method);
    byMethod[m].returns = r2(byMethod[m].returns + num(r.total));
  }

  const shifts = shiftsOfDay(db, day).map((s) => {
    const sum2 = s.summary || sessionSummary(db, s);
    return {
      id: s.id,
      no: s.no || '',
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      cashier: s.openedByName || '',
      openingFloat: r2(s.openingFloat),
      expected: s.expected != null ? r2(s.expected) : sum2.expected,
      counted: s.counted != null ? r2(s.counted) : null,
      difference: s.difference != null ? r2(s.difference) : null,
      closed: !!s.closedAt,
    };
  });
  const closedShifts = shifts.filter((s) => s.closed);
  const openingCash = shifts.length ? r2(shifts[0].openingFloat) : 0;
  const closingCash = closedShifts.length ? r2(closedShifts[closedShifts.length - 1].counted || 0) : null;
  const cashIn = r2(byMethod.cash.sales + sum(sales.filter((s) => normMethod(s.method) === 'credit'), (s) => s.paid) + sum(collections, (p) => p.amount) + sum(incomes, (i) => i.amount));
  const cashOut = r2(byMethod.cash.returns + sum(expenses, (e) => e.amount) + sum(supplierPays, (p) => p.amount) + sum(purchases, (p) => p.paid));

  return {
    day,
    salesCount: sales.length,
    salesTotal: sum(sales, (s) => s.total),
    subtotal: sum(sales, (s) => s.subtotal),
    discountsTotal: sum(sales, (s) => s.discount),
    taxTotal: sum(sales, (s) => s.tax),
    returnsCount: returns.length,
    returnsTotal: sum(returns, (r) => r.total),
    netSales: r2(sum(sales, (s) => s.total) - sum(returns, (r) => r.total)),
    byMethod,
    cashSales: byMethod.cash.sales,
    cardSales: byMethod.card.sales,
    walletSales: byMethod.wallet.sales,
    creditSales: byMethod.credit.sales,
    creditPaid: sum(sales.filter((s) => normMethod(s.method) === 'credit'), (s) => s.paid),
    creditDue: sum(sales.filter((s) => normMethod(s.method) === 'credit'), (s) => s.due),
    collectionsTotal: sum(collections, (p) => p.amount),
    expensesTotal: sum(expenses, (e) => e.amount),
    expensesCount: expenses.length,
    expenses: expenses.map((e) => ({ id: e.id, category: e.category, amount: r2(e.amount), note: e.note || '' })),
    incomesTotal: sum(incomes, (i) => i.amount),
    varianceShortage: sum(varianceExpenses, (e) => e.amount),
    varianceOverage: sum(varianceIncomes, (i) => i.amount),
    varianceNet: r2(sum(varianceIncomes, (i) => i.amount) - sum(varianceExpenses, (e) => e.amount)),
    supplierPaid: sum(supplierPays, (p) => p.amount),
    purchasesTotal: sum(purchases, (p) => p.total),
    purchasesPaid: sum(purchases, (p) => p.paid),
    cashIn,
    cashOut,
    openingCash,
    closingCash,
    shifts,
    openShifts: shifts.filter((s) => !s.closed),
  };
}

function requireOwner(user) {
  if (!user || user.role !== 'owner') throw new ApiError(403, 'إغلاق اليوم وفتحه للمالك فقط');
}

function checkDayKey(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new ApiError(400, 'تاريخ اليوم غير صحيح');
  return day;
}

function closeDay(db, user, payload) {
  requireOwner(user);
  const day = checkDayKey((payload && payload.day) || localDay());
  if (day > localDay()) throw new ApiError(400, 'مش بنقفل يوم لسه ما جاش');
  const existing = dayCloseFor(db, day);
  if (existing && existing.status === 'closed') {
    throw new ApiError(400, `يوم ${day} مقفول بالفعل (${existing.no}). لو محتاج تعدّل فيه، افتحه الأول بسبب مكتوب.`);
  }
  const open = openShiftsUpTo(db, day);
  if (open.length) {
    const names = open.map((s) => `${s.openedByName || 'كاشير'} (${s.no || ''} من ${new Date(s.openedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })})`);
    throw new ApiError(400, `فيه وردية مفتوحة: ${names.join('، ')}. اقفل كل ورديات اليوم الأول وبعدين اقفل اليوم.`);
  }
  const totals = dayTotals(db, day);
  const at = nowISO();
  let doc = existing;
  if (doc) {
    doc.status = 'closed';
    doc.closedAt = at;
    doc.closedBy = user.id;
    doc.closedByName = user.name;
    doc.totals = totals;
  } else {
    doc = {
      id: id('dc'),
      no: db.noSeq('day', 'D'),
      day,
      status: 'closed',
      closedAt: at,
      closedBy: user.id,
      closedByName: user.name,
      totals,
      reopenings: [],
    };
    db.dayCloses.unshift(doc);
  }
  db.logAudit(user, 'day-close', `${doc.no} - ${day} - مبيعات ${totals.salesTotal} - مصروفات ${totals.expensesTotal}`);
  return doc;
}

function reopenDay(db, user, dayCloseId, payload) {
  requireOwner(user);
  const doc = (db.dayCloses || []).find((d) => d.id === dayCloseId);
  if (!doc) throw new ApiError(404, 'إغلاق اليوم غير موجود');
  if (doc.status !== 'closed') throw new ApiError(400, 'اليوم ده مش مقفول');
  const reason = String((payload && (payload.reason || payload.note)) || '').trim().slice(0, 300);
  if (reason.length < 3) throw new ApiError(400, 'اكتب سبب فتح اليوم — بيتسجل في سجل التدقيق');
  doc.status = 'reopened';
  doc.reopenedAt = nowISO();
  doc.reopenedBy = user.id;
  doc.reopenedByName = user.name;
  doc.reopenReason = reason;
  doc.reopenings = (doc.reopenings || []).concat([{ at: doc.reopenedAt, by: user.id, name: user.name, reason }]);
  db.logAudit(user, 'day-reopen', `${doc.no} - ${doc.day} - ${reason}`);
  return doc;
}

function dayCloseList(db, limit) {
  return (db.dayCloses || []).slice(0, Math.min(180, Math.max(1, num(limit, 90))));
}

module.exports = {
  DENOMS,
  PAY_METHODS,
  METHOD_KEYS,
  methodLabel,
  normMethod,
  currentSession,
  sessionById,
  sessionSummary,
  openSession,
  closeSession,
  normalizeDenoms,
  dayCloseFor,
  isDayLocked,
  assertDayOpen,
  dayTotals,
  shiftsOfDay,
  openShiftsUpTo,
  closeDay,
  reopenDay,
  dayCloseList,
};

},
"server/routes/auth.js": function(module, exports, require){
'use strict';

const { ApiError } = require('../lib/router');
const { hashSecret, verifySecret, createSession } = require('../lib/auth');
const { seed, ALL_PERMS, CASHIER_PERMS } = require('../lib/seed');
const shoptypes = require('../shoptypes');
const recovery = require('../lib/recovery');
const { id, str, num, r2, nowISO, daysToExpiry, localDay } = require('../lib/util');

function publicUser(u) {
  const perms = u.role === 'owner' ? Object.assign({}, ALL_PERMS) : Object.assign({}, CASHIER_PERMS, u.perms || {});
  return { id: u.id, name: u.name, username: u.username, role: u.role, active: u.active !== false, hasPin: !!u.pin, perms };
}

function cleanPerms(raw) {
  const out = {};
  for (const k of Object.keys(ALL_PERMS)) out[k] = !!(raw && raw[k]);
  return out;
}

function modulesOf(db) {
  const t = shoptypes.get(db.settings.shopType);
  return t ? t.modules : {};
}

async function pinTaken(users, pin, exceptId) {
  for (const x of users) {
    if (exceptId && x.id === exceptId) continue;
    if (x.pin && (await verifySecret(pin, x.pin))) return true;
  }
  return false;
}

function register(r) {
  // ---- public ----
  r.get('/api/status', async (ctx) => {
    const db = ctx.db;
    return {
      installed: !!db,
      version: require('../../package.json').version,
      shopName: db ? db.settings.shopName : '',
      shopType: db ? db.settings.shopType : '',
      types: shoptypes.list(),
    };
  });

  r.post('/api/setup', async (ctx) => {
    if (ctx.db) throw new ApiError(400, 'البرنامج متسطب بالفعل');
    const b = ctx.body || {};
    const shopName = str(b.shopName, 80);
    const shopType = str(b.shopType, 30);
    const ownerName = str(b.ownerName, 80);
    const username = str(b.username, 40).toLowerCase();
    const password = String(b.password || '');
    const pin = String(b.pin || '');
    if (!shopName) throw new ApiError(400, 'اكتب اسم المحل');
    if (!shoptypes.get(shopType)) throw new ApiError(400, 'اختار نوع المحل');
    if (!ownerName) throw new ApiError(400, 'اكتب اسم صاحب المحل');
    if (!/^[a-z0-9_.-]{3,40}$/.test(username)) throw new ApiError(400, 'اسم المستخدم 3 حروف على الأقل وبحروف إنجليزية وأرقام');
    if (password.length < 8) throw new ApiError(400, 'كلمة السر 8 حروف على الأقل');
    if (pin && !/^\d{4,6}$/.test(pin)) throw new ApiError(400, 'الرقم السري للكاشير من 4 لـ 6 أرقام');

    const data = await seed({ shopName, shopType, ownerName, username, password, pin });
    // كود استرجاع بيتعرض مرة واحدة وقت التسطيب وبنسخته المشفرة بس بتتحفظ
    const recoveryCode = recovery.makeCode();
    data.users[0].recovery = await hashSecret(recovery.normalize(recoveryCode));
    data.users[0].recoveryAt = nowISO();
    if (['screen', 'thermal80', 'thermal58', 'a4'].includes(b.printMode)) {
      data.settings.printMode = b.printMode;
      data.settings.receiptWidth = b.printMode === 'thermal58' ? 58 : 80;
    }
    ctx.store.init(data);
    ctx.db = ctx.store.data;
    const user = ctx.db.users[0];
    const session = createSession(user, ctx.key);
    ctx.setSession(session.token);
    ctx.store.audit(user, 'setup', shopName);
    ctx.store.save();
    return { ok: true, user: publicUser(user), csrf: session.csrf, recoveryCode: recoveryCode };
  });

  r.post('/api/login', async (ctx) => {
    if (!ctx.db) throw new ApiError(400, 'البرنامج لسه متسطبش');
    const b = ctx.body || {};
    let user = null;
    if (b.pin != null && String(b.pin).length) {
      const pin = String(b.pin);
      const matches = [];
      for (const cand of ctx.db.users) {
        if (cand.active !== false && cand.pin && (await verifySecret(pin, cand.pin))) matches.push(cand);
      }
      if (matches.length === 1) user = matches[0];
      else if (matches.length > 1) throw new ApiError(400, 'الرقم السري مستخدم لأكتر من مستخدم. ادخل باسم المستخدم وكلمة السر.');
    } else {
      const username = str(b.username, 40).toLowerCase();
      const password = String(b.password || '');
      const u = ctx.db.users.find((x) => x.username === username && x.active !== false);
      if (u && (await verifySecret(password, u.pass))) user = u;
    }
    if (!user) {
      ctx.failLogin();
      throw new ApiError(401, 'بيانات الدخول غلط');
    }
    ctx.resetLogin();
    const session = createSession(user, ctx.key);
    ctx.setSession(session.token);
    ctx.store.audit(user, 'login', '');
    ctx.store.save();
    return { ok: true, user: publicUser(user), csrf: session.csrf };
  });

  // استرجاع كلمة سر المالك بكود الاسترجاع (من غير إنترنت ومن غير جلسة)
  r.post('/api/recover', async (ctx) => {
    if (!ctx.db) throw new ApiError(400, 'البرنامج لسه متسطبش');
    const b = ctx.body || {};
    const code = recovery.normalize(b.code);
    const password = String(b.password || '');
    if (!code) throw new ApiError(400, 'اكتب كود الاسترجاع');
    if (password.length < 8) throw new ApiError(400, 'كلمة السر الجديدة 8 حروف على الأقل');
    const owners = ctx.db.users.filter((u) => u.role === 'owner' && u.active !== false && u.recovery);
    if (!owners.length) throw new ApiError(400, 'مفيش كود استرجاع محفوظ على الجهاز ده');
    let target = null;
    for (const u of owners) {
      if (await verifySecret(code, u.recovery)) {
        target = u;
        break;
      }
    }
    if (!target) {
      ctx.failLogin();
      throw new ApiError(401, 'كود الاسترجاع غلط');
    }
    ctx.resetLogin();
    target.pass = await hashSecret(password);
    const fresh = recovery.makeCode();
    target.recovery = await hashSecret(recovery.normalize(fresh));
    target.recoveryAt = nowISO();
    ctx.store.audit({ id: target.id, name: target.name }, 'password-recover', target.username);
    ctx.store.save();
    return { ok: true, username: target.username, recoveryCode: fresh };
  });

  // كود استرجاع جديد للمالك المسجل دخوله
  r.post('/api/me/recovery', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const u = ctx.db.users.find((x) => x.id === ctx.user.id);
    const fresh = recovery.makeCode();
    u.recovery = await hashSecret(recovery.normalize(fresh));
    u.recoveryAt = nowISO();
    ctx.store.audit(ctx.user, 'recovery-code-new', u.username);
    ctx.store.save();
    return { ok: true, recoveryCode: fresh };
  });

  r.post('/api/print-mode', async (ctx) => {
    const mode = String((ctx.body || {}).mode || '');
    if (!['screen', 'thermal80', 'thermal58', 'a4'].includes(mode)) throw new ApiError(400, 'وضع طباعة غير معروف');
    ctx.db.settings.printMode = mode;
    if (mode === 'thermal58') ctx.db.settings.receiptWidth = 58;
    if (mode === 'thermal80') ctx.db.settings.receiptWidth = 80;
    ctx.store.audit(ctx.user, 'print-mode', mode);
    ctx.store.save();
    return { printMode: mode, receiptWidth: ctx.db.settings.receiptWidth };
  });

  r.post('/api/logout', async (ctx) => {
    ctx.clearSession();
    return { ok: true };
  });

  // ---- authenticated ----
  r.get('/api/me', async (ctx) => {
    const db = ctx.db;
    return {
      user: publicUser(ctx.user),
      csrf: ctx.session.c,
      settings: db.settings,
      modules: modulesOf(db),
      shopType: shoptypes.get(db.settings.shopType),
      openSession: db.cashSessions.find((s) => !s.closedAt) || null,
      dayLocked: !!(db.dayCloses || []).find((d) => d.day === localDay() && d.status === 'closed'),
      dayClose: (db.dayCloses || []).find((d) => d.day === localDay()) || null,
      backupAge: backupAge(db),
      expiry: expiryCounts(db),
      attachments: attachmentTotals(db),
    };
  });

  r.put('/api/me/password', async (ctx) => {
    const b = ctx.body || {};
    const u = ctx.db.users.find((x) => x.id === ctx.user.id);
    if (!(await verifySecret(String(b.current || ''), u.pass))) throw new ApiError(400, 'كلمة السر الحالية غلط');
    if (String(b.next || '').length < 8) throw new ApiError(400, 'كلمة السر الجديدة 8 حروف على الأقل');
    u.pass = await hashSecret(String(b.next));
    ctx.store.audit(ctx.user, 'password-change', u.username);
    ctx.store.save();
    return { ok: true };
  });

  // ---- users (owner only) ----
  r.get('/api/users', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    return { users: ctx.db.users.map(publicUser) };
  });

  r.post('/api/users', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const b = ctx.body || {};
    const name = str(b.name, 80);
    const username = str(b.username, 40).toLowerCase();
    const role = b.role === 'owner' ? 'owner' : 'cashier';
    const password = String(b.password || '');
    const pin = String(b.pin || '');
    if (!name) throw new ApiError(400, 'اكتب الاسم');
    if (!/^[a-z0-9_.-]{3,40}$/.test(username)) throw new ApiError(400, 'اسم المستخدم 3 حروف على الأقل وبحروف إنجليزية وأرقام');
    if (ctx.db.users.some((u) => u.username === username)) throw new ApiError(400, 'اسم المستخدم موجود بالفعل');
    if (password.length < 8) throw new ApiError(400, 'كلمة السر 8 حروف على الأقل');
    if (pin && !/^\d{4,6}$/.test(pin)) throw new ApiError(400, 'الرقم السري من 4 لـ 6 أرقام');
    if (pin && (await pinTaken(ctx.db.users, pin, null))) {
      throw new ApiError(400, 'الرقم السري مستخدم بالفعل');
    }
    const u = {
      id: id('u'),
      name,
      username,
      role,
      active: true,
      createdAt: nowISO(),
      pass: await hashSecret(password),
      pin: pin ? await hashSecret(pin) : null,
      perms: role === 'owner' ? Object.assign({}, ALL_PERMS) : cleanPerms(b.perms || CASHIER_PERMS),
    };
    ctx.db.users.push(u);
    ctx.store.audit(ctx.user, 'user-add', `${name} (${username})`);
    ctx.store.save();
    return { user: publicUser(u) };
  });

  r.put('/api/users/:id', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const u = ctx.db.users.find((x) => x.id === ctx.params.id);
    if (!u) throw new ApiError(404, 'المستخدم غير موجود');
    const b = ctx.body || {};
    if (b.name != null) u.name = str(b.name, 80) || u.name;
    if (b.perms != null && u.role !== 'owner') u.perms = cleanPerms(b.perms);
    if (b.active != null) {
      if (u.id === ctx.user.id && b.active === false) throw new ApiError(400, 'مش ممكن توقف حسابك');
      u.active = !!b.active;
    }
    if (b.password) {
      if (String(b.password).length < 8) throw new ApiError(400, 'كلمة السر 8 حروف على الأقل');
      u.pass = await hashSecret(String(b.password));
    }
    if (b.pin != null) {
      const pin = String(b.pin);
      if (pin && !/^\d{4,6}$/.test(pin)) throw new ApiError(400, 'الرقم السري من 4 لـ 6 أرقام');
      if (pin && (await pinTaken(ctx.db.users, pin, u.id))) {
        throw new ApiError(400, 'الرقم السري مستخدم بالفعل');
      }
      u.pin = pin ? await hashSecret(pin) : null;
    }
    ctx.store.audit(ctx.user, 'user-edit', u.username);
    ctx.store.save();
    return { user: publicUser(u) };
  });

  r.del('/api/users/:id', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const u = ctx.db.users.find((x) => x.id === ctx.params.id);
    if (!u) throw new ApiError(404, 'المستخدم غير موجود');
    if (u.id === ctx.user.id) throw new ApiError(400, 'مش ممكن تحذف حسابك');
    if (u.role === 'owner' && ctx.db.users.filter((x) => x.role === 'owner').length <= 1) {
      throw new ApiError(400, 'لازم يفضل مالك واحد على الأقل');
    }
    u.active = false;
    ctx.store.audit(ctx.user, 'user-disable', u.username);
    ctx.store.save();
    return { ok: true };
  });
}

// how many batches are past their date, and how many are close to it
function expiryCounts(db) {
  const days = num((db.settings && db.settings.expiryAlertDays), 30);
  let expired = 0;
  let soon = 0;
  for (const b of db.batches || []) {
    if (!(num(b.qty) > 0) || !b.expiry) continue;
    const left = daysToExpiry(b.expiry);
    if (left == null) continue;
    if (left < 0) expired++;
    else if (left <= days) soon++;
  }
  return { expired: expired, soon: soon, days: days };
}

function attachmentTotals(db) {
  let count = 0;
  let bytes = 0;
  for (const key of ['purchases', 'expenses', 'supplierPayments', 'stocktakes']) {
    for (const doc of db[key] || []) {
      for (const a of doc.attachments || []) {
        count++;
        bytes += num(a.size);
      }
    }
  }
  return { count: count, bytes: bytes };
}

function backupAge(db) {
  const last = db.audit.find((a) => a.action === 'backup-download');
  if (!last) return null;
  return { at: last.at, days: Math.floor((Date.now() - new Date(last.at).getTime()) / 86400000) };
}

module.exports = { register, modulesOf, publicUser };

},
"server/lib/seed.js": function(module, exports, require){
'use strict';

const { hashSecret } = require('./auth');
const shoptypes = require('../shoptypes');
const { id, nowISO } = require('./util');

const VERSION = 3;

const ALL_PERMS = {
  sales: true, returns: true, discounts: true, products: true, stock: true,
  purchases: true, suppliers: true, customers: true, expenses: true,
  reports: true, settings: true, users: true,
};

const CASHIER_PERMS = {
  sales: true, returns: false, discounts: false, products: false, stock: false,
  purchases: false, suppliers: false, customers: true, expenses: false,
  reports: false, settings: false, users: false,
};

const DEFAULT_PRICE_LISTS = [
  { id: 'retail', name: 'قطاعي' },
  { id: 'wholesale', name: 'جملة' },
  { id: 'special', name: 'خاص' },
];

async function seed({ shopName, shopType, ownerName, username, password, pin }) {
  const type = shoptypes.get(shopType);
  if (!type) throw new Error('نوع المحل غير معروف');
  const now = nowISO();
  const ownerId = id('u');
  const cats = type.categories.map((name, i) => ({ id: id('c'), name, sort: i + 1, active: true }));
  return {
    version: VERSION,
    createdAt: now,
    settings: {
      shopName,
      shopType: type.key,
      phone: '',
      address: '',
      currency: 'ج.م',
      taxEnabled: false,
      taxRate: 14,
      printMode: 'screen',
      priceLists: DEFAULT_PRICE_LISTS.map((x) => ({ id: x.id, name: x.name })),
      receiptWidth: 80,
      receiptHeader: shopName,
      receiptFooter: 'شكرًا لتعاملكم معنا',
      printReceiptAutomatically: true,
      lowStockDefault: 5,
      allowNegativeStock: false,
      wholesaleDiscountLabel: 'سعر الجملة',
      cashierCanDiscount: true,
      maxDiscountPercent: 20,
      barcodeBeep: true,
      scaleBarcodePrefix: '2',
      backupReminderDays: 7,
      expiryAlertDays: 30,
    },
    users: [
      {
        id: ownerId,
        name: ownerName,
        username,
        role: 'owner',
        active: true,
        createdAt: now,
        pass: await hashSecret(password),
        pin: pin ? await hashSecret(pin) : null,
        perms: Object.assign({}, ALL_PERMS),
      },
    ],
    categories: cats,
    products: [],
    customers: [],
    suppliers: [],
    sales: [],
    purchases: [],
    purchaseReturns: [],
    expenses: [],
    payments: [],
    supplierPayments: [],
    cashSessions: [],
    stockMoves: [],
    jobs: [],
    productions: [],
    stocktakes: [],
    batches: [],
    audit: [],
    counters: { sale: 0, purchase: 0, purchaseReturn: 0, job: 0, production: 0, expense: 0, stocktake: 0 },
  };
}

function blankDataFor(type) {
  return type;
}

module.exports = { seed, VERSION, blankDataFor, ALL_PERMS, CASHIER_PERMS, DEFAULT_PRICE_LISTS };

},
"server/lib/recovery.js": function(module, exports, require){
'use strict';
// كود استرجاع كلمة السر: بيتولد وقت التسطيب، بيتعرض مرة واحدة، وبيتحفظ
// بصمته (hash) على حساب المالك. من غيره مفيش طريق للداتا لو كلمة السر ضاعت،
// والبرنامج شغال أوفلاين فمفيش إيميل يبعت كود.

const crypto = require('crypto');

// بدون الحروف والأرقام اللي بتتلخبط في الكتابة (0/O، 1/I/L)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function makeCode(groups) {
  const n = (groups || 4) * 4;
  const bytes = crypto.randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out.match(/.{4}/g).join('-');
}

function normalize(code) {
  return String(code == null ? '' : code)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

module.exports = { makeCode, normalize, ALPHABET };

},
"package.json": function(module){ module.exports = {
  "name": "pengpos",
  "version": "1.4.0",
  "private": true,
  "description": "Pengpos - برنامج نقاط بيع عربي للمحلات الصغيرة (Penglake)",
  "main": "server/server.js",
  "scripts": {
    "start": "node server/server.js",
    "test": "node ../../test/e2e.js"
  },
  "engines": {
    "node": ">=18"
  },
  "license": "MIT"
}; },
"server/routes/catalog.js": function(module, exports, require){
'use strict';

const { ApiError, requirePerm } = require('../lib/router');
const { id, str, num, r2, categorySubtree, daysToExpiry } = require('../lib/util');
const logic = require('../lib/logic');

function cleanUnits(raw, fallbackName) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const u of list) {
    const name = str(u && u.name, 30);
    if (!name) continue;
    // keep small conversion factors (grams = 0.001) instead of rounding them to zero
    const factor = Math.round(Math.max(0.0001, num(u.factor, 1)) * 10000) / 10000;
    const price = Math.max(0, r2(num(u.price)));
    out.push({ name, factor, price });
  }
  if (!out.length) out.push({ name: fallbackName || 'قطعة', factor: 1, price: 0 });
  return out;
}

function cleanProduct(b, existing) {
  const name = str(b.name, 120);
  if (!name) throw new ApiError(400, 'اكتب اسم الصنف');
  const units = cleanUnits(b.units, str(b.baseUnit, 30) || 'قطعة');
  const baseUnit = units[0].name;
  const p = {
    id: existing ? existing.id : id('p'),
    name,
    sku: str(b.sku, 40),
    barcode: str(b.barcode, 60),
    categoryId: str(b.categoryId, 40) || null,
    baseUnit,
    units,
    price: units[0].price,
    prices: cleanPrices(b.prices, units[0].price, existing),
    cost: r2(num(b.cost)),
    stock: existing ? num(existing.stock) : 0,
    minStock: b.minStock != null && b.minStock !== '' ? r2(num(b.minStock)) : null,
    isService: !!b.isService,
    tracksExpiry: !!b.tracksExpiry,
    active: b.active !== false,
    notes: str(b.notes, 300),
    isComposite: !!b.isComposite,
    recipe: Array.isArray(b.recipe)
      ? b.recipe
          .filter((x) => x && x.productId)
          .map((x) => ({ productId: str(x.productId, 40), qty: Math.max(0, num(x.qty)), unit: str(x.unit, 30) || '' }))
          .filter((x) => x.qty > 0)
      : existing
      ? existing.recipe || []
      : [],
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (p.isComposite) {
    if (!p.recipe.length) throw new ApiError(400, 'الصنف المركّب لازم يكون له وصفة بمكوّن واحد على الأقل');
    if (p.recipe.some((r) => r.productId === p.id)) throw new ApiError(400, 'الصنف مش ممكن يكون مكوّن لنفسه');
  }
  return p;
}

// cost of a composite product = sum(component cost × quantity in base units)
function computeCompositeCost(db, p) {
  let total = 0;
  for (const r of p.recipe || []) {
    const c = db.products.find((x) => x.id === r.productId);
    if (!c) continue;
    const units = c.units && c.units.length ? c.units : [{ name: c.baseUnit, factor: 1 }];
    const u = units.find((x) => x.name === r.unit) || units[0];
    total += num(c.cost) * num(r.qty) * (num(u.factor, 1) || 1);
  }
  return r2(total);
}

function cleanPrices(raw, retailDefault, existing) {
  const prev = (existing && existing.prices) || {};
  const retail = raw && raw.retail != null && raw.retail !== '' ? r2(num(raw.retail)) : r2(num(retailDefault));
  const pick = (id) => {
    if (raw && raw[id] != null && raw[id] !== '') return r2(num(raw[id]));
    if (prev[id] != null) return r2(num(prev[id]));
    return retail;
  };
  return { retail, wholesale: pick('wholesale'), special: pick('special') };
}

function register(r) {
  r.get('/api/products', (ctx) => {
    const q = (ctx.query.get('q') || '').trim().toLowerCase();
    const cat = ctx.query.get('category') || '';
    const includeInactive = ctx.query.get('all') === '1';
    let list = ctx.db.products.filter((p) => includeInactive || p.active !== false);
    if (cat) {
      const ids = categorySubtree(ctx.db.categories, cat);
      list = list.filter((p) => ids.has(p.categoryId));
    }
    if (q) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.barcode || '').includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          p.units.some((u) => (u.barcode || '').includes(q))
      );
    }
    list = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    // the POS warns before selling the last of a batch that has already gone off
    const withExpiry = list.map((p) => {
      if (!p.tracksExpiry) return p;
      const nb = logic.nearestBatch(ctx.db, p.id);
      if (!nb) return p;
      return Object.assign({}, p, { expiryHint: { expiry: nb.expiry, days: daysToExpiry(nb.expiry), batchNo: nb.batchNo } });
    });
    return { products: withExpiry, count: list.length };
  });

  r.get('/api/products/barcode/:code', (ctx) => {
    const code = ctx.params.code;
    const p = ctx.db.products.find((x) => x.barcode === code || x.sku === code || x.units.some((u) => u.barcode === code));
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    return { product: p };
  });

  r.get('/api/products/:id', (ctx) => {
    const p = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    const moves = ctx.db.stockMoves.filter((m) => m.productId === p.id).slice(0, 100);
    return { product: p, moves };
  });

  r.post('/api/products', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const p = cleanProduct(ctx.body || {});
    if (p.barcode && ctx.db.products.some((x) => x.barcode === p.barcode)) throw new ApiError(400, 'الباركود مستخدم في صنف تاني');
    if (p.isComposite) p.cost = computeCompositeCost(ctx.db, p);
    ctx.db.products.push(p);
    if (num(p.stock) !== 0) logic.stockMove(ctx.db, p, 0, 'create', '', 'رصيد افتتاحي', ctx.user);
    ctx.store.audit(ctx.user, 'product-add', p.name);
    ctx.store.save();
    return { product: p };
  });

  r.put('/api/products/:id', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const existing = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!existing) throw new ApiError(404, 'الصنف غير موجود');
    const p = cleanProduct(ctx.body || {}, existing);
    if (p.barcode && ctx.db.products.some((x) => x.id !== p.id && x.barcode === p.barcode)) {
      throw new ApiError(400, 'الباركود مستخدم في صنف تاني');
    }
    Object.assign(existing, p);
    if (existing.isComposite) existing.cost = computeCompositeCost(ctx.db, existing);
    ctx.store.audit(ctx.user, 'product-edit', existing.name);
    ctx.store.save();
    return { product: existing };
  });

  r.del('/api/products/:id', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const p = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    p.active = false;
    ctx.store.audit(ctx.user, 'product-disable', p.name);
    ctx.store.save();
    return { ok: true };
  });

  r.post('/api/products/:id/adjust', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const p = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    const b = ctx.body || {};
    const q = r2(num(b.qty));
    if (!q) throw new ApiError(400, 'اكتب كمية');
    const mode = b.mode === 'set' ? 'set' : 'add';
    const delta = mode === 'set' ? r2(q - num(p.stock)) : q;
    if (delta === 0) return { product: p };
    if (delta < 0) logic.assertStock(ctx.db, p, delta);
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expiry || '')) ? String(b.expiry) : null;
    const batch = delta > 0 && (b.batchNo || expiry) ? { batch: { qty: delta, cost: p.cost, batchNo: str(b.batchNo, 40), expiry } } : null;
    logic.stockMove(ctx.db, p, delta, 'adjust', '', str(b.note, 200) || 'تسوية مخزون', ctx.user, batch);
    ctx.store.audit(ctx.user, 'stock-adjust', `${p.name}: ${delta}`);
    ctx.store.save();
    return { product: p };
  });

  // categories
  r.get('/api/categories', (ctx) => ({ categories: ctx.db.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)) }));

  r.post('/api/categories', (ctx) => {
    requirePerm(ctx, 'products');
    const name = str((ctx.body || {}).name, 60);
    if (!name) throw new ApiError(400, 'اكتب اسم التصنيف');
    const parentId = str((ctx.body || {}).parentId, 40) || null;
    if (parentId) {
      const parent = ctx.db.categories.find((x) => x.id === parentId);
      if (!parent) throw new ApiError(404, 'التصنيف الأب غير موجود');
      if (parent.parentId) throw new ApiError(400, 'أقصى مستوى فرعي واحد تحت التصنيف الرئيسي');
    }
    const c = { id: id('c'), name, parentId, sort: ctx.db.categories.length + 1, active: true };
    ctx.db.categories.push(c);
    ctx.store.save();
    return { category: c };
  });

  r.put('/api/categories/:id', (ctx) => {
    requirePerm(ctx, 'products');
    const c = ctx.db.categories.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'التصنيف غير موجود');
    const name = str((ctx.body || {}).name, 60);
    if (name) c.name = name;
    const b = ctx.body || {};
    if (b.parentId !== undefined) {
      const parentId = str(b.parentId, 40) || null;
      if (parentId === c.id) throw new ApiError(400, 'التصنيف مش ممكن يكون تحت نفسه');
      if (parentId) {
        const parent = ctx.db.categories.find((x) => x.id === parentId);
        if (!parent) throw new ApiError(404, 'التصنيف الأب غير موجود');
        if (parent.parentId) throw new ApiError(400, 'أقصى مستوى فرعي واحد');
        if (ctx.db.categories.some((x) => x.parentId === c.id)) throw new ApiError(400, 'التصنيف ده عليه تصنيفات فرعية، انقلها الأول');
      }
      c.parentId = parentId;
    }
    ctx.store.save();
    return { category: c };
  });

  r.del('/api/categories/:id', (ctx) => {
    requirePerm(ctx, 'products');
    const c = ctx.db.categories.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'التصنيف غير موجود');
    if (ctx.db.products.some((p) => p.categoryId === c.id)) throw new ApiError(400, 'فيه أصناف في التصنيف ده');
    if (ctx.db.categories.some((x) => x.parentId === c.id)) throw new ApiError(400, 'فيه تصنيفات فرعية تحته. انقلها أو امسحها الأول');
    ctx.db.categories = ctx.db.categories.filter((x) => x.id !== c.id);
    ctx.store.save();
    return { ok: true };
  });
}

module.exports = { register };

},
"server/routes/partners.js": function(module, exports, require){
'use strict';

const { ApiError } = require('../lib/router');
const { id, str, num, r2, nowISO } = require('../lib/util');
const logic = require('../lib/logic');
const statement = require('../lib/statement');

function register(r) {
  // ---------- customers ----------
  r.get('/api/customers', (ctx) => {
    const q = (ctx.query.get('q') || '').trim().toLowerCase();
    let list = ctx.db.customers.slice();
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.phone || '').includes(q));
    if (ctx.query.get('debt') === '1') list = list.filter((c) => num(c.balance) > 0);
    list.sort((a, b) => num(b.balance) - num(a.balance) || a.name.localeCompare(b.name, 'ar'));
    const totalDebt = r2(ctx.db.customers.reduce((s, c) => s + Math.max(0, num(c.balance)), 0));
    return { customers: list, totalDebt };
  });

  r.get('/api/customers/:id', (ctx) => {
    const c = ctx.db.customers.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'العميل غير موجود');
    const sales = ctx.db.sales.filter((s) => s.customerId === c.id && s.status === 'completed').slice(0, 100);
    const payments = ctx.db.payments.filter((p) => p.customerId === c.id).slice(0, 100);
    return { customer: c, sales, payments };
  });

  r.post('/api/customers', (ctx) => {
    const b = ctx.body || {};
    const name = str(b.name, 100);
    if (!name) throw new ApiError(400, 'اكتب اسم العميل');
    const c = {
      id: id('cu'),
      name,
      phone: str(b.phone, 30),
      address: str(b.address, 200),
      notes: str(b.notes, 300),
      balance: r2(num(b.balance)),
      priceList: ['retail', 'wholesale', 'special'].includes(b.priceList) ? b.priceList : 'retail',
      tier: ['retail', 'wholesale', 'special'].includes(b.priceList) ? b.priceList : 'retail',
      createdAt: nowISO(),
    };
    ctx.db.customers.push(c);
    ctx.store.audit(ctx.user, 'customer-add', name);
    ctx.store.save();
    return { customer: c };
  });

  r.put('/api/customers/:id', (ctx) => {
    const c = ctx.db.customers.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'العميل غير موجود');
    const b = ctx.body || {};
    if (b.name != null) c.name = str(b.name, 100) || c.name;
    if (b.phone != null) c.phone = str(b.phone, 30);
    if (b.address != null) c.address = str(b.address, 200);
    if (b.notes != null) c.notes = str(b.notes, 300);
    if (b.priceList != null) {
      c.priceList = ['retail', 'wholesale', 'special'].includes(b.priceList) ? b.priceList : 'retail';
      c.tier = c.priceList;
    }
    if (b.balance != null && ctx.user.role === 'owner') c.balance = r2(num(b.balance));
    ctx.store.save();
    return { customer: c };
  });

  r.del('/api/customers/:id', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const c = ctx.db.customers.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'العميل غير موجود');
    if (num(c.balance) > 0) throw new ApiError(400, 'العميل عليه مديونية. سددها الأول.');
    ctx.db.customers = ctx.db.customers.filter((x) => x.id !== c.id);
    ctx.store.save();
    return { ok: true };
  });

  r.get('/api/customers/:id/statement', (ctx) => {
    const st = statement.customerStatement(ctx.db, ctx.params.id, {
      from: ctx.query.get('from') || '',
      to: ctx.query.get('to') || '',
    });
    if (!st) throw new ApiError(404, 'العميل غير موجود');
    return st;
  });

  r.post('/api/customers/:id/pay', (ctx) => {
    const pay = logic.collectFromCustomer(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { payment: pay, customer: ctx.db.customers.find((c) => c.id === ctx.params.id) };
  });

  // ---------- suppliers ----------
  r.get('/api/suppliers', (ctx) => {
    const list = ctx.db.suppliers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const totalDue = r2(ctx.db.suppliers.reduce((s, x) => s + Math.max(0, num(x.balance)), 0));
    return { suppliers: list, totalDue };
  });

  r.get('/api/suppliers/:id', (ctx) => {
    const s = ctx.db.suppliers.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'المورد غير موجود');
    return {
      supplier: s,
      purchases: ctx.db.purchases.filter((p) => p.supplierId === s.id).slice(0, 100),
      payments: ctx.db.supplierPayments.filter((p) => p.supplierId === s.id).slice(0, 100),
    };
  });

  r.post('/api/suppliers', (ctx) => {
    const b = ctx.body || {};
    const name = str(b.name, 100);
    if (!name) throw new ApiError(400, 'اكتب اسم المورد');
    const s = {
      id: id('su'),
      name,
      phone: str(b.phone, 30),
      address: str(b.address, 200),
      notes: str(b.notes, 300),
      balance: r2(num(b.balance)),
      createdAt: nowISO(),
    };
    ctx.db.suppliers.push(s);
    ctx.store.save();
    return { supplier: s };
  });

  r.put('/api/suppliers/:id', (ctx) => {
    const s = ctx.db.suppliers.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'المورد غير موجود');
    const b = ctx.body || {};
    if (b.name != null) s.name = str(b.name, 100) || s.name;
    if (b.phone != null) s.phone = str(b.phone, 30);
    if (b.address != null) s.address = str(b.address, 200);
    if (b.notes != null) s.notes = str(b.notes, 300);
    if (b.balance != null && ctx.user.role === 'owner') s.balance = r2(num(b.balance));
    ctx.store.save();
    return { supplier: s };
  });

  r.get('/api/suppliers/:id/statement', (ctx) => {
    const st = statement.supplierStatement(ctx.db, ctx.params.id, {
      from: ctx.query.get('from') || '',
      to: ctx.query.get('to') || '',
    });
    if (!st) throw new ApiError(404, 'المورد غير موجود');
    return st;
  });

  r.post('/api/suppliers/:id/pay', (ctx) => {
    const pay = logic.paySupplier(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { payment: pay, supplier: ctx.db.suppliers.find((s) => s.id === ctx.params.id) };
  });
}

module.exports = { register };

},
"server/lib/statement.js": function(module, exports, require){
'use strict';
// كشف حساب عميل أو مورد: الحركات من المستندات نفسها (فواتير، مرتجعات،
// تحصيلات، مشتريات، سدادات)، ورصيد أول المدة وآخر المدة محسوبين من نفس الحركات.
// أي رصيد مكتوب على الكارت من غير مستند (رصيد افتتاحي مثلًا) بيتحسب «رصيد افتتاحي».

const { num, r2, dayStart, dayEnd } = require('./util');

function t(at) {
  const x = new Date(at).getTime();
  return Number.isFinite(x) ? x : 0;
}

function inWindow(at, from, to) {
  const x = t(at);
  if (from && x < dayStart(from).getTime()) return false;
  if (to && x > dayEnd(to).getTime()) return false;
  return true;
}

function beforeWindow(at, from) {
  if (!from) return false;
  return t(at) < dayStart(from).getTime();
}

function customerDocs(db, customerId) {
  const docs = [];
  for (const s of db.sales || []) {
    if (s.customerId !== customerId) continue;
    if (s.status !== 'completed') continue;
    if (s.type === 'return') {
      docs.push({ at: s.at, kind: 'return', no: s.no, label: 'مرتجع ' + s.no, debit: 0, credit: r2(num(s.total)), ref: s.id });
    } else {
      docs.push({
        at: s.at,
        kind: 'sale',
        no: s.no,
        label: 'فاتورة ' + s.no,
        debit: r2(num(s.total)),
        credit: r2(num(s.paid)),
        due: r2(num(s.due)),
        ref: s.id,
      });
    }
  }
  for (const p of db.payments || []) {
    if (p.customerId !== customerId) continue;
    docs.push({ at: p.at, kind: 'payment', no: '', label: 'تحصيل' + (p.note ? ' — ' + p.note : ''), debit: 0, credit: r2(num(p.amount)), ref: p.id });
  }
  return docs;
}

function supplierDocs(db, supplierId) {
  const docs = [];
  for (const p of db.purchases || []) {
    if (p.supplierId !== supplierId) continue;
    docs.push({
      at: p.at,
      kind: 'purchase',
      no: p.no,
      label: 'شراء ' + p.no,
      debit: r2(num(p.paid)),
      credit: r2(num(p.total)),
      due: r2(num(p.due)),
      ref: p.id,
    });
  }
  for (const r of db.purchaseReturns || []) {
    if (r.supplierId !== supplierId) continue;
    docs.push({ at: r.at, kind: 'purchase-return', no: r.no, label: 'مرتجع شراء ' + r.no, debit: r2(num(r.total)), credit: 0, ref: r.id });
  }
  for (const p of db.supplierPayments || []) {
    if (p.supplierId !== supplierId) continue;
    docs.push({ at: p.at, kind: 'payment', no: '', label: 'سداد' + (p.note ? ' — ' + p.note : ''), debit: r2(num(p.amount)), credit: 0, ref: p.id });
  }
  return docs;
}

function build(kind, partner, docs, balance, opts) {
  const from = (opts && opts.from) || '';
  const to = (opts && opts.to) || '';
  // للعميل: الرصيد = مدين - دائن. للمورد: الرصيد = دائن - مدين (اللي علينا له)
  const net = kind === 'customer' ? (d) => r2(num(d.debit) - num(d.credit)) : (d) => r2(num(d.credit) - num(d.debit));
  const all = docs.slice().sort((a, b) => t(a.at) - t(b.at));
  const totalAll = r2(all.reduce((s, d) => s + net(d), 0));
  // الجزء اللي في الرصيد ومالوش مستند وراه
  const manual = r2(num(partner.balance) - totalAll);
  const before = r2(all.filter((d) => beforeWindow(d.at, from)).reduce((s, d) => s + net(d), 0));
  const opening = r2(manual + before);
  const rows = all.filter((d) => inWindow(d.at, from, to));
  let running = opening;
  const out = rows.map((d) => {
    running = r2(running + net(d));
    return {
      at: d.at,
      kind: d.kind,
      no: d.no,
      label: d.label,
      debit: r2(num(d.debit)),
      credit: r2(num(d.credit)),
      balance: running,
    };
  });
  const totals = out.reduce(
    (a, r) => ({ debit: r2(a.debit + r.debit), credit: r2(a.credit + r.credit) }),
    { debit: 0, credit: 0 }
  );
  return {
    kind: kind,
    partner: partner,
    from: from,
    to: to,
    opening: opening,
    rows: out,
    totals: totals,
    closing: running,
    currentBalance: r2(num(partner.balance)),
    manual: manual,
  };
}

function customerStatement(db, customerId, opts) {
  const c = (db.customers || []).find((x) => x.id === customerId);
  if (!c) return null;
  return build('customer', c, customerDocs(db, customerId), c.balance, opts);
}

function supplierStatement(db, supplierId, opts) {
  const s = (db.suppliers || []).find((x) => x.id === supplierId);
  if (!s) return null;
  return build('supplier', s, supplierDocs(db, supplierId), s.balance, opts);
}

module.exports = { customerStatement, supplierStatement };

},
"server/routes/sales.js": function(module, exports, require){
'use strict';

const { ApiError } = require('../lib/router');
const { id, str, num, r2, nowISO, dayStart, dayEnd, dayKey, categorySubtree } = require('../lib/util');
const logic = require('../lib/logic');

function inRange(docs, from, to) {
  const a = from ? dayStart(from).getTime() : 0;
  const b = to ? dayEnd(to).getTime() : Date.now() + 86400000;
  return docs.filter((d) => {
    const t = new Date(d.at).getTime();
    return t >= a && t <= b;
  });
}

function register(r) {
  r.get('/api/sales', (ctx) => {
    const from = ctx.query.get('from') || '';
    const to = ctx.query.get('to') || '';
    const status = ctx.query.get('status') || '';
    const type = ctx.query.get('type') || '';
    const customerId = ctx.query.get('customer') || '';
    const q = (ctx.query.get('q') || '').trim().toLowerCase();
    const limit = Math.min(1000, Math.max(1, num(ctx.query.get('limit'), 200)));
    let list = ctx.db.sales.slice();
    if (from || to) list = inRange(list, from, to);
    if (status) list = list.filter((s) => s.status === status);
    if (type) list = list.filter((s) => s.type === type);
    if (customerId) list = list.filter((s) => s.customerId === customerId);
    if (q) {
      list = list.filter(
        (s) =>
          (s.no || '').toLowerCase().includes(q) ||
          (s.customerName || '').toLowerCase().includes(q) ||
          s.lines.some((l) => l.name.toLowerCase().includes(q))
      );
    }
    const total = r2(list.filter((s) => s.status === 'completed').reduce((acc, s) => acc + (s.type === 'return' ? -s.total : s.total), 0));
    return { sales: list.slice(0, limit), count: list.length, total };
  });

  r.get('/api/sales/:id', (ctx) => {
    const s = ctx.db.sales.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'الفاتورة غير موجودة');
    const returns = ctx.db.sales.filter((x) => x.returnOf === s.id);
    return { sale: s, returns };
  });

  r.get('/api/holds', (ctx) => {
    const holds = ctx.db.sales.filter((s) => s.status === 'held');
    return { holds };
  });

  r.post('/api/sales', (ctx) => {
    const sale = logic.createSale(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { sale };
  });

  r.post('/api/sales/hold', (ctx) => {
    const sale = logic.holdSale(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { sale };
  });

  r.put('/api/sales/:id/complete', (ctx) => {
    const sale = logic.completeHeld(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { sale };
  });

  r.post('/api/sales/:id/return', (ctx) => {
    const ret = logic.returnSale(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { sale: ret };
  });

  r.post('/api/sales/:id/void', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'إلغاء الفواتير للمالك فقط');
    const sale = logic.voidSale(ctx.db, ctx.user, ctx.params.id);
    ctx.store.save();
    return { sale };
  });

  // ---------- jobs / quotes (سباكة، أدوات) ----------
  r.get('/api/jobs', (ctx) => {
    const status = ctx.query.get('status') || '';
    let list = ctx.db.jobs.slice();
    if (status) list = list.filter((j) => j.status === status);
    return { jobs: list.slice(0, 300) };
  });

  r.post('/api/jobs', (ctx) => {
    const b = ctx.body || {};
    const lines = (Array.isArray(b.lines) ? b.lines : []).map((l) => {
      const productId = str(l.productId, 40) || null;
      const p = productId ? ctx.db.products.find((x) => x.id === productId) : null;
      const q = Math.max(0, num(l.qty, 1));
      const price = r2(num(l.price, p ? p.price : 0));
      return { productId, name: str(l.name, 120) || (p ? p.name : 'بند'), qty: q, price, total: r2(q * price) };
    });
    if (!lines.length) throw new ApiError(400, 'ضيف بنود للعرض');
    const total = r2(lines.reduce((s, l) => s + l.total, 0));
    const discount = Math.min(r2(num(b.discount)), total);
    const job = {
      id: id('j'),
      no: ctx.db.noSeq('job', 'Q'),
      at: nowISO(),
      userId: ctx.user.id,
      userName: ctx.user.name,
      kind: b.kind === 'job' ? 'job' : 'quote',
      status: b.kind === 'job' ? 'approved' : 'draft',
      customerId: str(b.customerId, 40) || null,
      customerName: str(b.customerName, 100),
      phone: str(b.phone, 30),
      description: str(b.description, 500),
      lines,
      discount,
      total: r2(total - discount),
      note: str(b.note, 300),
      invoicedSaleId: null,
    };
    ctx.db.jobs.unshift(job);
    ctx.store.save();
    return { job };
  });

  r.put('/api/jobs/:id', (ctx) => {
    const j = ctx.db.jobs.find((x) => x.id === ctx.params.id);
    if (!j) throw new ApiError(404, 'العرض غير موجود');
    const b = ctx.body || {};
    if (b.status && ['draft', 'approved', 'done', 'canceled'].includes(b.status)) j.status = b.status;
    if (b.note != null) j.note = str(b.note, 300);
    if (b.description != null) j.description = str(b.description, 500);
    if (b.customerName != null) j.customerName = str(b.customerName, 100);
    ctx.store.save();
    return { job: j };
  });

  r.post('/api/jobs/:id/invoice', (ctx) => {
    const j = ctx.db.jobs.find((x) => x.id === ctx.params.id);
    if (!j) throw new ApiError(404, 'العرض غير موجود');
    if (j.invoicedSaleId) throw new ApiError(400, 'اتعملت فاتورة للعرض ده بالفعل');
    const lines = j.lines
      .filter((l) => l.productId)
      .map((l) => ({ productId: l.productId, unit: (ctx.db.products.find((p) => p.id === l.productId) || {}).baseUnit, qty: l.qty, price: l.price }));
    if (!lines.length) throw new ApiError(400, 'بنود العرض مش مرتبطة بأصناف. عدّل العرض أو اعمل الفاتورة يدوي.');
    const sale = logic.createSale(ctx.db, ctx.user, {
      lines,
      customerId: j.customerId,
      method: (ctx.body || {}).method === 'credit' ? 'credit' : 'cash',
      note: `عرض سعر ${j.no}`,
    });
    j.invoicedSaleId = sale.id;
    j.status = 'done';
    ctx.store.save();
    return { sale, job: j };
  });

  r.del('/api/jobs/:id', (ctx) => {
    const j = ctx.db.jobs.find((x) => x.id === ctx.params.id);
    if (!j) throw new ApiError(404, 'العرض غير موجود');
    if (j.invoicedSaleId) throw new ApiError(400, 'مش ممكن تحذف عرض اتعملت منه فاتورة');
    ctx.db.jobs = ctx.db.jobs.filter((x) => x.id !== j.id);
    ctx.store.save();
    return { ok: true };
  });

  // ---------- production ----------
  r.get('/api/production', (ctx) => ({ productions: ctx.db.productions.slice(0, 200) }));

  r.post('/api/production', (ctx) => {
    const prod = logic.produce(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { production: prod };
  });

  // ---------- expenses ----------
  r.get('/api/expenses', (ctx) => {
    const from = ctx.query.get('from') || '';
    const to = ctx.query.get('to') || '';
    let list = ctx.db.expenses.slice();
    if (from || to) list = inRange(list, from, to);
    const total = r2(list.reduce((s, e) => s + num(e.amount), 0));
    const byCategory = {};
    for (const e of list) byCategory[e.category] = r2((byCategory[e.category] || 0) + num(e.amount));
    return { expenses: list.slice(0, 500), total, byCategory };
  });

  r.post('/api/expenses', (ctx) => {
    const ex = logic.addExpense(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { expense: ex };
  });

  r.del('/api/expenses/:id', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const ex = ctx.db.expenses.find((x) => x.id === ctx.params.id);
    if (!ex) throw new ApiError(404, 'المصروف غير موجود');
    ctx.db.expenses = ctx.db.expenses.filter((x) => x.id !== ex.id);
    ctx.store.audit(ctx.user, 'expense-delete', `${ex.category} - ${ex.amount}`);
    ctx.store.save();
    return { ok: true };
  });

  // ---------- other income ----------
  r.get('/api/incomes', (ctx) => {
    const from = ctx.query.get('from') || '';
    const to = ctx.query.get('to') || '';
    let list = ctx.db.incomes.slice();
    if (from || to) list = inRange(list, from, to);
    const total = r2(list.reduce((s, i) => s + num(i.amount), 0));
    return { incomes: list.slice(0, 500), total };
  });

  r.post('/api/incomes', (ctx) => {
    if (ctx.user.role !== 'owner' && !(ctx.user.perms && ctx.user.perms.expenses)) {
      throw new ApiError(403, 'مالكش صلاحية تسجيل الإيرادات');
    }
    const inc = logic.addIncome(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { income: inc };
  });

  // ---------- purchases ----------
  r.get('/api/purchases', (ctx) => {
    const from = ctx.query.get('from') || '';
    const to = ctx.query.get('to') || '';
    let list = ctx.db.purchases.slice();
    if (from || to) list = inRange(list, from, to);
    const total = r2(list.reduce((s, p) => s + num(p.total), 0));
    return { purchases: list.slice(0, 300), total };
  });

  r.post('/api/purchases', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'أوامر الشراء للمالك فقط');
    const p = logic.createPurchase(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { purchase: p };
  });

  r.get('/api/purchases/:id', (ctx) => {
    const purchase = ctx.db.purchases.find((x) => x.id === ctx.params.id);
    if (!purchase) throw new ApiError(404, 'أمر الشراء غير موجود');
    const returns = (ctx.db.purchaseReturns || []).filter((r) => r.purchaseId === purchase.id);
    const remaining = purchase.lines.map((l, i) => ({ index: i, qty: logic.remainingPurchaseQty(ctx.db, purchase, i) }));
    return { purchase, returns, remaining };
  });

  r.post('/api/purchases/:id/return', (ctx) => {
    if (ctx.user.role !== 'owner' && !(ctx.user.perms && ctx.user.perms.purchases)) {
      throw new ApiError(403, 'مالكش صلاحية المشتريات');
    }
    const ret = logic.returnPurchase(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { purchaseReturn: ret, purchase: ctx.db.purchases.find((x) => x.id === ctx.params.id) };
  });

  r.get('/api/purchase-returns', (ctx) => {
    const list = (ctx.db.purchaseReturns || []).slice(0, 200);
    return { purchaseReturns: list, count: list.length };
  });

  // ---------- cash sessions ----------
  r.get('/api/cash/current', (ctx) => {
    const s = logic.currentSession(ctx.db);
    if (!s) return { session: null, summary: null };
    return { session: s, summary: logic.sessionSummary(ctx.db, s) };
  });

  r.get('/api/cash/sessions', (ctx) => {
    const list = ctx.db.cashSessions.slice(0, 60);
    return { sessions: list };
  });

  r.post('/api/cash/open', (ctx) => {
    const s = logic.openSession(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { session: s };
  });

  r.post('/api/cash/close', (ctx) => {
    const s = logic.closeSession(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { session: s };
  });

  // ---------- stock ----------
  r.get('/api/stock', (ctx) => {
    const onlyLow = ctx.query.get('low') === '1';
    const cat = ctx.query.get('category') || '';
    const catIds = cat ? categorySubtree(ctx.db.categories, cat) : null;
    const rows = ctx.db.products
      .filter((p) => p.active !== false && !p.isService && !p.isComposite)
      .filter((p) => !catIds || catIds.has(p.categoryId))
      .map((p) => ({
        id: p.id,
        name: p.name,
        baseUnit: p.baseUnit,
        stock: r2(num(p.stock)),
        minStock: p.minStock != null ? num(p.minStock) : num(ctx.db.settings.lowStockDefault),
        cost: r2(num(p.cost)),
        value: r2(num(p.stock) * num(p.cost)),
        low: num(p.stock) <= (p.minStock != null ? num(p.minStock) : num(ctx.db.settings.lowStockDefault)),
        tracksExpiry: !!p.tracksExpiry,
      }))
      .filter((x) => !onlyLow || x.low);
    const totalValue = r2(rows.reduce((s, x) => s + x.value, 0));
    return { stock: rows, totalValue };
  });

  r.get('/api/stock/moves', (ctx) => {
    const pid = ctx.query.get('product') || '';
    let list = ctx.db.stockMoves;
    if (pid) list = list.filter((m) => m.productId === pid);
    return { moves: list.slice(0, 300) };
  });
}

module.exports = { register, inRange };

},
"server/routes/reports.js": function(module, exports, require){
'use strict';

const { ApiError } = require('../lib/router');
const { num, r2, dayKey, dayStart, dayEnd, money, categorySubtree, daysToExpiry, localDay } = require('../lib/util');
const xlsx = require('../lib/xlsx');

function range(query) {
  const from = query.get('from') || dayKey();
  const to = query.get('to') || from;
  return { from, to, a: dayStart(from).getTime(), b: dayEnd(to).getTime() };
}

function docsIn(db, rg) {
  const win = (d) => {
    const t = new Date(d.at).getTime();
    return t >= rg.a && t <= rg.b;
  };
  const sales = db.sales.filter((s) => s.status === 'completed' && win(s));
  return {
    sales: sales.filter((s) => s.type === 'sale'),
    returns: sales.filter((s) => s.type === 'return'),
    expenses: db.expenses.filter(win),
    payments: db.payments.filter(win),
    purchases: db.purchases.filter(win),
  };
}

function lineProfit(sale) {
  // distribute the invoice-level discount across lines by value
  const sub = sale.subtotal || 0;
  const factor = sub > 0 ? (sub - (sale.discount || 0)) / sub : 0;
  return sale.lines.map((l) => {
    const net = l.total * factor;
    const cost = num(l.cost) * num(l.qty);
    return { line: l, net: r2(net), cost: r2(cost), profit: r2(net - cost) };
  });
}

function summary(db, rg, categoryId) {
  const d = docsIn(db, rg);
  const sum = (arr, f) => r2(arr.reduce((s, x) => s + num(f(x)), 0));
  const salesTotal = sum(d.sales, (s) => s.total);
  const returnsTotal = sum(d.returns, (s) => s.total);
  const cashSales = sum(d.sales.filter((s) => s.method === 'cash'), (s) => s.total);
  const creditSales = sum(d.sales.filter((s) => s.method === 'credit'), (s) => s.total);
  const taxTotal = sum(d.sales, (s) => s.tax);
  const expensesTotal = sum(d.expenses, (e) => e.amount);
  const collections = sum(d.payments, (p) => p.amount);
  const purchasesTotal = sum(d.purchases, (p) => p.total);

  let grossProfit = 0;
  for (const s of d.sales) grossProfit += lineProfit(s).reduce((x, y) => x + y.profit, 0);
  for (const s of d.returns) grossProfit -= lineProfit(s).reduce((x, y) => x + y.profit, 0);
  grossProfit = r2(grossProfit);

  // by day
  const days = {};
  const touch = (k) => {
    if (!days[k]) days[k] = { date: k, sales: 0, returns: 0, count: 0, expenses: 0, profit: 0 };
    return days[k];
  };
  for (const s of d.sales) {
    const row = touch(dayKey(new Date(s.at)));
    row.sales = r2(row.sales + num(s.total));
    row.count += 1;
    row.profit = r2(row.profit + lineProfit(s).reduce((x, y) => x + y.profit, 0));
  }
  for (const s of d.returns) {
    const row = touch(dayKey(new Date(s.at)));
    row.returns = r2(row.returns + num(s.total));
    row.profit = r2(row.profit - lineProfit(s).reduce((x, y) => x + y.profit, 0));
  }
  for (const e of d.expenses) {
    const row = touch(dayKey(new Date(e.at)));
    row.expenses = r2(row.expenses + num(e.amount));
  }
  const byDay = Object.values(days).sort((a, b) => a.date.localeCompare(b.date));

  // top products
  const prod = {};
  const addProd = (sale, sign) => {
    for (const x of lineProfit(sale)) {
      const k = x.line.name;
      if (!prod[k]) prod[k] = { name: k, qty: 0, total: 0, profit: 0, unit: x.line.unit };
      prod[k].qty = r2(prod[k].qty + sign * num(x.line.qty));
      prod[k].total = r2(prod[k].total + sign * x.net);
      prod[k].profit = r2(prod[k].profit + sign * x.profit);
    }
  };
  d.sales.forEach((s) => addProd(s, 1));
  d.returns.forEach((s) => addProd(s, -1));
  let topList = Object.values(prod).sort((a, b) => b.total - a.total);
  let catLabel = '';
  if (categoryId) {
    const ids = categorySubtree(db.categories, categoryId);
    const names = new Set(db.products.filter((p) => ids.has(p.categoryId)).map((p) => p.name));
    topList = topList.filter((p) => names.has(p.name));
    const cat = db.categories.find((c) => c.id === categoryId);
    catLabel = cat ? cat.name : '';
  }
  const topProducts = topList.slice(0, 30);

  const creditOutstanding = r2(db.customers.reduce((s, c) => s + Math.max(0, num(c.balance)), 0));
  const supplierDue = r2(db.suppliers.reduce((s, c) => s + Math.max(0, num(c.balance)), 0));
  const stockValue = r2(db.products.filter((p) => !p.isService && p.active !== false).reduce((s, p) => s + num(p.stock) * num(p.cost), 0));
  const lowStock = db.products.filter(
    (p) => !p.isService && p.active !== false && num(p.stock) <= (p.minStock != null ? num(p.minStock) : num(db.settings.lowStockDefault))
  ).length;

  return {
    from: rg.from,
    to: rg.to,
    salesTotal,
    returnsTotal,
    netSales: r2(salesTotal - returnsTotal),
    cashSales,
    creditSales,
    taxTotal,
    expensesTotal,
    collections,
    purchasesTotal,
    grossProfit,
    netProfit: r2(grossProfit - expensesTotal),
    invoiceCount: d.sales.length,
    avgInvoice: d.sales.length ? r2(salesTotal / d.sales.length) : 0,
    byDay,
    topProducts,
    creditOutstanding,
    supplierDue,
    stockValue,
    lowStock,
    category: catLabel,
  };
}

function salesRows(db, rg) {
  const d = docsIn(db, rg);
  const rows = [];
  for (const s of d.sales.concat(d.returns).sort((a, b) => new Date(a.at) - new Date(b.at))) {
    rows.push([
      s.no,
      new Date(s.at).toLocaleString('ar-EG'),
      s.type === 'return' ? 'مرتجع' : 'فاتورة',
      s.customerName || 'عميل نقدي',
      s.method === 'credit' ? 'آجل' : 'نقدي',
      s.lines.length,
      s.type === 'return' ? -s.total : s.total,
      s.paid,
      s.due || 0,
      s.userName || '',
    ]);
  }
  return {
    sheetName: 'المبيعات',
    title: `تقرير المبيعات من ${rg.from} إلى ${rg.to}`,
    headers: ['رقم الفاتورة', 'التاريخ', 'النوع', 'العميل', 'الدفع', 'عدد الأصناف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الكاشير'],
    widths: [14, 22, 10, 22, 10, 12, 12, 12, 12, 14],
    rows,
  };
}

function productsRows(db, rg) {
  const s = summary(db, rg);
  return {
    sheetName: 'الأصناف',
    title: `أداء الأصناف من ${rg.from} إلى ${rg.to}`,
    headers: ['الصنف', 'الوحدة', 'الكمية', 'الإيراد', 'الربح'],
    widths: [30, 10, 12, 14, 14],
    rows: s.topProducts.map((p) => [p.name, p.unit, p.qty, p.total, p.profit]),
  };
}

function stockRows(db) {
  return {
    sheetName: 'المخزون',
    title: 'جرد المخزون',
    headers: ['الصنف', 'الوحدة', 'الرصيد', 'حد الطلب', 'التكلفة', 'قيمة المخزون', 'تحت الحد'],
    widths: [30, 10, 12, 12, 12, 14, 10],
    rows: db.products
      .filter((p) => p.active !== false && !p.isService)
      .map((p) => {
        const min = p.minStock != null ? num(p.minStock) : num(db.settings.lowStockDefault);
        return [p.name, p.baseUnit, r2(num(p.stock)), min, r2(num(p.cost)), r2(num(p.stock) * num(p.cost)), num(p.stock) <= min ? 'نعم' : 'لا'];
      }),
  };
}

function expensesRows(db, rg) {
  const d = docsIn(db, rg);
  return {
    sheetName: 'المصروفات',
    title: `المصروفات من ${rg.from} إلى ${rg.to}`,
    headers: ['التاريخ', 'البند', 'المبلغ', 'ملاحظات', 'المستخدم'],
    widths: [22, 20, 12, 30, 14],
    rows: d.expenses.map((e) => [new Date(e.at).toLocaleString('ar-EG'), e.category, e.amount, e.note, e.userName]),
  };
}

function creditRows(db) {
  return {
    sheetName: 'الأجل',
    title: 'أرصدة العملاء (الأجل)',
    headers: ['العميل', 'الهاتف', 'الرصيد', 'النوع'],
    widths: [28, 16, 14, 12],
    rows: db.customers.map((c) => [c.name, c.phone || '', r2(num(c.balance)), c.tier === 'wholesale' ? 'جملة' : 'تجزئة']),
  };
}

function register(r) {
  r.get('/api/reports/summary', (ctx) => {
    const rg = range(ctx.query);
    return summary(ctx.db, rg, ctx.query.get('category') || '');
  });

  r.get('/api/reports/xlsx', (ctx) => {
    const rg = range(ctx.query);
    const report = ctx.query.get('report') || 'sales';
    let spec;
    if (report === 'products') spec = productsRows(ctx.db, rg);
    else if (report === 'stock') spec = stockRows(ctx.db);
    else if (report === 'expenses') spec = expensesRows(ctx.db, rg);
    else if (report === 'credit') spec = creditRows(ctx.db);
    else spec = salesRows(ctx.db, rg);
    const buf = xlsx.build(spec);
    const fname = encodeURIComponent(`pengpos-${report}-${rg.from}_${rg.to}.xlsx`);
    ctx.store.audit(ctx.user, 'export-xlsx', `${report} ${rg.from}..${rg.to}`);
    ctx.store.save();
    return {
      raw: buf,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${fname}`,
      },
    };
  });

  // What is going off, what is close, and what has stock but no date at all.
  r.get('/api/expiry', (ctx) => {
    const db = ctx.db;
    const days = Math.max(0, num(ctx.query.get('days'), num(db.settings.expiryAlertDays, 30)));
    const today = localDay();
    const byProduct = {};
    for (const p of db.products) byProduct[p.id] = p;
    const expired = [];
    const soon = [];
    const noDate = [];
    for (const b of db.batches || []) {
      const qtyLeft = num(b.qty);
      if (!(qtyLeft > 0)) continue;
      const p = byProduct[b.productId];
      if (!p) continue;
      const left = b.expiry ? daysToExpiry(b.expiry) : null;
      const row = {
        productId: b.productId,
        productName: p.name,
        baseUnit: p.baseUnit,
        batchId: b.id,
        batchNo: b.batchNo || '',
        expiry: b.expiry || null,
        qty: r2(qtyLeft),
        cost: r2(num(b.cost)),
        value: r2(qtyLeft * num(b.cost)),
        days: left,
        receivedAt: b.receivedAt || null,
        ref: b.ref || '',
      };
      if (left == null) noDate.push(row);
      else if (left < 0) expired.push(row);
      else if (left <= days) soon.push(row);
    }
    const byExpiry = (a, b) => String(a.expiry || '9999').localeCompare(String(b.expiry || '9999'));
    expired.sort(byExpiry);
    soon.sort(byExpiry);
    noDate.sort((a, b) => a.productName.localeCompare(b.productName, 'ar'));
    // products that track expiry but whose stock is not covered by batches
    const loose = [];
    for (const p of db.products) {
      if (!p.tracksExpiry || p.isService || p.active === false) continue;
      const covered = (db.batches || []).filter((b) => b.productId === p.id && num(b.qty) > 0).reduce((s, b) => s + num(b.qty), 0);
      const gap = r2(num(p.stock) - covered);
      if (gap > 0.0009) loose.push({ productId: p.id, productName: p.name, baseUnit: p.baseUnit, stock: r2(num(p.stock)), covered: r2(covered), gap });
    }
    const sum = (rows) => r2(rows.reduce((s, x) => s + x.value, 0));
    return {
      today: today,
      days: days,
      expired: expired,
      soon: soon,
      noDate: noDate,
      loose: loose,
      totals: {
        expiredCount: expired.length,
        soonCount: soon.length,
        noDateCount: noDate.length,
        looseCount: loose.length,
        expiredValue: sum(expired),
        soonValue: sum(soon),
        noDateValue: sum(noDate),
      },
    };
  });

  r.get('/api/reports/print', (ctx) => {
    const rg = range(ctx.query);
    const s = summary(ctx.db, rg);
    return { summary: s, settings: ctx.db.settings };
  });
}

module.exports = { register, summary, range, docsIn, lineProfit };

},
"server/lib/xlsx.js": function(module, exports, require){
'use strict';

// Browser build of the .xlsx writer: same sheet/XML output, zip entries stored
// uncompressed (the browser has no zlib), which every spreadsheet app reads.

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[n] = c;
  }
  return CRC_TABLE;
}

function crc32(buf) {
  const t = crcTable();
  let c = 0 ^ -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ t[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}

const TE = new TextEncoder();

function zip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = TE.encode(f.name);
    const data = typeof f.data === 'string' ? TE.encode(f.data) : f.data;
    const crc = crc32(data);

    const lh = new Uint8Array(30);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    chunks.push(lh, name, data);

    const cd = new Uint8Array(46);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.push(cd, name);

    offset += lh.length + name.length + data.length;
  }
  let cdLen = 0;
  for (const c of central) cdLen += c.length;
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const all = chunks.concat(central, [end]);
  let total = 0;
  for (const c of all) total += c.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of all) { out.set(c, o); o += c.length; }
  return out;
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // strip control chars that are illegal in XML
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function colName(n) {
  let s = '';
  n += 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * build({ sheetName, title, headers, rows, widths, rightToLeft })
 * headers: array of strings
 * rows: array of arrays (string | number | null)
 * The first row is a merged title row when `title` is given.
 */
function build(opts) {
  const sheetName = esc((opts.sheetName || 'ورقة1').slice(0, 31));
  const headers = opts.headers || [];
  const rows = opts.rows || [];
  const widths = opts.widths || headers.map((h) => Math.max(12, String(h).length + 4));
  const rtl = opts.rightToLeft !== false;

  const xml = [];
  xml.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  xml.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');
  const freezeAt = opts.title ? 2 : 1;
  xml.push(
    '<sheetViews><sheetView workbookViewId="0"' +
      (rtl ? ' rightToLeft="1"' : '') +
      '><pane ySplit="' +
      freezeAt +
      '" topLeftCell="A' +
      (freezeAt + 1) +
      '" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
  );
  xml.push('<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>');
  xml.push('<sheetData>');

  let rowNum = 1;
  if (opts.title) {
    xml.push(`<row r="${rowNum}" ht="22" customHeight="1">`);
    xml.push(`<c r="A${rowNum}" s="1" t="inlineStr"><is><t>${esc(opts.title)}</t></is></c>`);
    xml.push('</row>');
    rowNum++;
  }

  xml.push(`<row r="${rowNum}">`);
  headers.forEach((h, i) => {
    xml.push(`<c r="${colName(i)}${rowNum}" s="2" t="inlineStr"><is><t>${esc(h)}</t></is></c>`);
  });
  xml.push('</row>');
  const headerRow = rowNum;
  rowNum++;

  for (const r of rows) {
    xml.push(`<row r="${rowNum}">`);
    r.forEach((v, i) => {
      const ref = `${colName(i)}${rowNum}`;
      if (v === null || v === undefined || v === '') {
        xml.push(`<c r="${ref}"/>`);
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        xml.push(`<c r="${ref}"><v>${v}</v></c>`);
      } else {
        xml.push(`<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`);
      }
    });
    xml.push('</row>');
    rowNum++;
  }
  xml.push('</sheetData>');
  if (opts.title) {
    xml.push(`<mergeCells count="1"><mergeCell ref="A1:${colName(Math.max(0, headers.length - 1))}1"/></mergeCells>`);
  }
  xml.push('<autoFilter ref="A' + headerRow + ':' + colName(Math.max(0, headers.length - 1)) + (rowNum - 1) + '"/>');
  xml.push('</worksheet>');

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="3">' +
    '<font><sz val="11"/><name val="Arial"/></font>' +
    '<font><b/><sz val="14"/><name val="Arial"/></font>' +
    '<font><b/><sz val="11"/><name val="Arial"/></font>' +
    '</fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '</cellXfs>' +
    '</styleSheet>';

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="' + sheetName + '" sheetId="1" r:id="rId1"/></sheets></workbook>';

  const wbRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  return zip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: xml.join('') },
  ]);
}

module.exports = { build, zip };

},
"server/routes/admin.js": function(module, exports, require){
'use strict';

const { ApiError } = require('../lib/router');
const { str, num, r2, id, nowISO } = require('../lib/util');
const shoptypes = require('../shoptypes');
const { modulesOf } = require('./auth');
const idb = require('../../idb');

// Documents a paper can be attached to. The bytes live in IndexedDB under
// "att-<id>" and only their description sits on the document itself, so the
// database stays small and the daily internal copies stay cheap.
const ATT_DOCS = {
  purchase: { list: 'purchases', label: 'أمر شراء' },
  expense: { list: 'expenses', label: 'مصروف' },
  supplierPayment: { list: 'supplierPayments', label: 'سداد مورد' },
  stocktake: { list: 'stocktakes', label: 'جرد' },
};
const ATT_MAX_BYTES = 4 * 1024 * 1024;

function normName(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

// فحص النسخة قبل ما نلمس البيانات: كل مستند لازم يشاور على صنف موجود
function restoreProblems(data) {
  const problems = [];
  const productIds = new Set((data.products || []).map((p) => p.id));
  const checkDoc = (doc, label) => {
    for (const l of doc.lines || []) {
      if (!l || !l.productId) continue;
      if (!productIds.has(l.productId)) {
        problems.push(label + ' فيها صنف مش موجود في النسخة (' + (l.name || l.productId) + ')');
        return;
      }
    }
  };
  for (const s of data.sales || []) checkDoc(s, (s.type === 'return' ? 'مرتجع ' : 'فاتورة ') + (s.no || s.id));
  for (const p of data.purchases || []) checkDoc(p, 'أمر شراء ' + (p.no || p.id));
  for (const r of data.purchaseReturns || []) checkDoc(r, 'مرتجع شراء ' + (r.no || r.id));
  for (const b of data.batches || []) {
    if (b && b.productId && !productIds.has(b.productId)) {
      problems.push('تشغيلة ' + (b.batchNo || b.id) + ' مرتبطة بصنف مش موجود');
      break;
    }
  }
  const saleIds = new Set((data.sales || []).map((s) => s.id));
  for (const s of data.sales || []) {
    if (s.returnOf && !saleIds.has(s.returnOf)) {
      problems.push('مرتجع ' + (s.no || s.id) + ' مرتبط بفاتورة مش موجودة في النسخة');
      break;
    }
  }
  if (!(data.users || []).some((u) => u && u.role === 'owner')) problems.push('النسخة مفيهاش حساب مالك');
  return problems;
}

function attDoc(ctx, docType, docId) {
  const meta = ATT_DOCS[docType];
  if (!meta) throw new ApiError(400, 'نوع المستند غير معروف');
  const doc = (ctx.db[meta.list] || []).find((x) => x.id === docId);
  if (!doc) throw new ApiError(404, 'المستند غير موجود');
  return doc;
}

function attMeta(rec) {
  return { id: rec.id, name: rec.name, mime: rec.mime, size: rec.size, thumb: rec.thumb || '', createdAt: rec.createdAt };
}

// every stored attachment, for the backup file
async function allAttachments(db) {
  const out = [];
  for (const key of Object.keys(ATT_DOCS)) {
    for (const doc of db[ATT_DOCS[key].list] || []) {
      for (const a of doc.attachments || []) {
        const rec = await idb.get('att-' + a.id);
        if (rec && typeof rec.data === 'string') out.push(rec);
      }
    }
  }
  return out;
}

const EDITABLE = [
  'shopName',
  'phone',
  'address',
  'currency',
  'taxEnabled',
  'taxRate',
  'printMode',
  'receiptWidth',
  'receiptHeader',
  'receiptFooter',
  'printReceiptAutomatically',
  'lowStockDefault',
  'allowNegativeStock',
  'cashierCanDiscount',
  'maxDiscountPercent',
  'barcodeBeep',
  'backupReminderDays',
  'expiryAlertDays',
];

function register(r) {
  r.put('/api/settings', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'الإعدادات للمالك فقط');
    const b = ctx.body || {};
    const s = ctx.db.settings;

    if (b.shopType && b.shopType !== s.shopType) {
      const t = shoptypes.get(b.shopType);
      if (!t) throw new ApiError(400, 'نوع المحل غير معروف');
      if (!b.confirmTypeChange) throw new ApiError(400, 'تغيير نوع المحل بيغيّر شاشات البرنامج. أكّد التغيير.');
      s.shopType = t.key;
      // add any missing default categories for the new type
      for (const name of t.categories) {
        if (!ctx.db.categories.some((c) => c.name === name)) {
          ctx.db.categories.push({ id: 'c' + Math.random().toString(16).slice(2, 12), name, sort: ctx.db.categories.length + 1, active: true });
        }
      }
      ctx.store.audit(ctx.user, 'shop-type', t.name);
    }

    for (const k of EDITABLE) {
      if (b[k] === undefined) continue;
      if (typeof s[k] === 'boolean') s[k] = !!b[k];
      else if (typeof s[k] === 'number') s[k] = num(b[k], s[k]);
      else s[k] = str(b[k], 200);
    }
    if (Array.isArray(b.priceLists)) {
      const ids = ['retail', 'wholesale', 'special'];
      s.priceLists = ids.map((pid, i) => {
        const given = b.priceLists.find((x) => x && x.id === pid) || b.priceLists[i] || {};
        return { id: pid, name: str(given.name, 30) || (s.priceLists && s.priceLists[i] ? s.priceLists[i].name : pid) };
      });
    }
    if (!['screen', 'thermal80', 'thermal58', 'a4'].includes(s.printMode)) s.printMode = 'screen';
    if (s.receiptWidth !== 58 && s.receiptWidth !== 80) s.receiptWidth = 80;
    s.maxDiscountPercent = Math.min(100, Math.max(0, num(s.maxDiscountPercent, 20)));
    s.taxRate = Math.min(100, Math.max(0, num(s.taxRate, 14)));
    ctx.store.audit(ctx.user, 'settings', '');
    ctx.store.save();
    return { settings: s, modules: modulesOf(ctx.db), shopType: shoptypes.get(s.shopType) };
  });

  r.get('/api/audit', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    return { audit: ctx.db.audit.slice(0, 300) };
  });

  // ---------- attachments ----------
  r.get('/api/attachments', (ctx) => {
    const doc = attDoc(ctx, ctx.query.get('docType'), ctx.query.get('docId'));
    return { attachments: (doc.attachments || []).slice() };
  });

  r.get('/api/attachments/:id', async (ctx) => {
    const rec = await idb.get('att-' + ctx.params.id);
    if (!rec) throw new ApiError(404, 'المرفق غير موجود');
    return { attachment: rec };
  });

  r.post('/api/attachments', async (ctx) => {
    const b = ctx.body || {};
    const doc = attDoc(ctx, b.docType, b.docId);
    const data = String(b.data || '');
    if (!/^data:[^;,]+;base64,/.test(data)) throw new ApiError(400, 'الملف مش صالح');
    const bytes = Math.round((data.length - data.indexOf(',') - 1) * 0.75);
    if (!bytes) throw new ApiError(400, 'الملف فاضي');
    if (bytes > ATT_MAX_BYTES) throw new ApiError(400, 'الملف كبير جدًا — الحد 4 ميجا بعد الضغط');
    const rec = {
      id: id('att'),
      docType: b.docType,
      docId: b.docId,
      name: str(b.name, 120) || 'مرفق',
      mime: str(b.mime, 80) || 'application/octet-stream',
      size: bytes,
      data,
      thumb: typeof b.thumb === 'string' && b.thumb.indexOf('data:') === 0 ? b.thumb : '',
      createdAt: nowISO(),
      userId: ctx.user.id,
      userName: ctx.user.name,
    };
    await idb.put('att-' + rec.id, rec);
    if (!Array.isArray(doc.attachments)) doc.attachments = [];
    doc.attachments.push(attMeta(rec));
    ctx.store.audit(ctx.user, 'attachment-add', `${ATT_DOCS[b.docType].label} — ${rec.name}`);
    ctx.store.save();
    return { attachment: attMeta(rec) };
  });

  r.del('/api/attachments/:id', async (ctx) => {
    const rec = await idb.get('att-' + ctx.params.id);
    for (const key of Object.keys(ATT_DOCS)) {
      for (const doc of ctx.db[ATT_DOCS[key].list] || []) {
        if (!Array.isArray(doc.attachments)) continue;
        const i = doc.attachments.findIndex((a) => a.id === ctx.params.id);
        if (i >= 0) doc.attachments.splice(i, 1);
      }
    }
    await idb.del('att-' + ctx.params.id);
    ctx.store.audit(ctx.user, 'attachment-delete', rec ? rec.name : ctx.params.id);
    ctx.store.save();
    return { ok: true };
  });

  // ---------- backup / restore ----------
  // The attachments travel inside the same file: a backup that left them
  // behind would be a backup of the numbers without the paper behind them.
  r.get('/api/backup/download', async (ctx) => {
    const attachments = await allAttachments(ctx.db);
    const payload = {
      app: 'pengpos',
      version: require('../../package.json').version,
      exportedAt: new Date().toISOString(),
      shopName: ctx.db.settings.shopName,
      attachmentCount: attachments.length,
      attachments: attachments,
      data: ctx.db,
    };
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    ctx.store.audit(ctx.user, 'backup-download', `${buf.length} bytes — ${attachments.length} مرفق`);
    ctx.store.save();
    const fname = encodeURIComponent(`pengpos-backup-${new Date().toISOString().slice(0, 10)}.json`);
    return {
      raw: buf,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="pengpos-backup.json"; filename*=UTF-8''${fname}`,
      },
    };
  });

  r.post('/api/backup/restore', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'الاستعادة للمالك فقط');
    const b = ctx.body || {};
    let payload = b.data || b;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch (e) {
        throw new ApiError(400, 'الملف مش نسخة احتياطية صحيحة');
      }
    }
    const data = payload && payload.data ? payload.data : payload;
    if (!data || typeof data !== 'object') throw new ApiError(400, 'الملف مش نسخة احتياطية صحيحة');
    for (const key of ['settings', 'users', 'products', 'sales', 'customers', 'suppliers']) {
      if (!(key in data)) throw new ApiError(400, `النسخة الاحتياطية ناقصة: ${key}`);
    }
    if (!Array.isArray(data.users) || !data.users.length) throw new ApiError(400, 'النسخة الاحتياطية مفيهاش مستخدمين');
    if (!data.settings || !shoptypes.get(data.settings.shopType)) throw new ApiError(400, 'نوع المحل في النسخة غير معروف');
    if (!Array.isArray(data.audit)) data.audit = [];
    if (!Array.isArray(data.purchaseReturns)) data.purchaseReturns = [];
    if (!data.counters) data.counters = { sale: 0, purchase: 0, purchaseReturn: 0, job: 0, production: 0, expense: 0, stocktake: 0 };

    // 1) تأكيد بالكتابة: اسم المحل اللي في النسخة نفسه
    const backupShop = normName((data.settings && data.settings.shopName) || '');
    const typed = normName(b.confirmShopName);
    if (!typed) throw new ApiError(400, 'لازم تكتب اسم المحل اللي في النسخة للتأكيد: "' + backupShop + '"');
    if (typed !== backupShop) throw new ApiError(400, 'الاسم اللي كتبته مش مطابق لاسم المحل في النسخة. الصح: "' + backupShop + '"');

    // 2) فحص إن كل مستند بيشاور على صنف موجود
    const problems = restoreProblems(data);
    if (problems.length) {
      throw new ApiError(400, problems[0] + (problems.length > 1 ? ' (وكمان ' + (problems.length - 1) + ' مشكلة تانية)' : ''));
    }

    // 3) المستخدمين الحاليين ما بيتستبدلوش: حساباته تفضل زي ما هي،
    //    وأي مستخدم في النسخة مش موجود عندنا بيتضاف
    const currentUsers = Array.isArray(ctx.store.data && ctx.store.data.users) ? ctx.store.data.users.slice() : [];
    const currentNames = new Set(currentUsers.map((u) => u.username));
    const added = (data.users || []).filter((u) => u && u.username && !currentNames.has(u.username));
    data.users = currentUsers.concat(added);

    // safety copy of the current database before overwriting it
    const fs = require('fs');
    const path = require('path');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safety = path.join(ctx.store.backupDir, `before-restore-${stamp}.json`);
    fs.writeFileSync(safety, JSON.stringify(ctx.db, null, 1), 'utf8');

    // attachments ride in the same file; put them back before anything reads them
    const atts = Array.isArray(payload.attachments) ? payload.attachments : [];
    let attsRestored = 0;
    for (const a of atts) {
      if (!a || !a.id || typeof a.data !== 'string' || a.data.indexOf('data:') !== 0) continue;
      await idb.put('att-' + a.id, a);
      attsRestored++;
    }

    const owner = data.users.find((u) => u.role === 'owner') || data.users[0];
    ctx.store.data = data;
    ctx.store.hydrate();
    ctx.store.data.restoredAt = new Date().toISOString();
    ctx.store.audit({ id: owner.id, name: owner.name }, 'restore', path.basename(safety));
    ctx.store.save(true);
    ctx.db = ctx.store.data;

    // جلسة المستخدم الحالي بتفضل شغالة، لأن حساباته ما اتلمستش
    const me = ctx.db.users.find((u) => u.id === ctx.user.id);
    if (!me) {
      const s = require('../lib/auth').createSession(owner, ctx.key);
      ctx.setSession(s.token);
      return {
        ok: true,
        keptSession: false,
        csrf: s.csrf,
        user: { id: owner.id, name: owner.name, role: owner.role },
        attachments: attsRestored,
        usersKept: currentUsers.length,
        usersAdded: added.length,
      };
    }
    return { ok: true, keptSession: true, attachments: attsRestored, usersKept: currentUsers.length, usersAdded: added.length };
  });
}

module.exports = { register };

},
"idb.js": function(module, exports, require){
'use strict';
// Tiny IndexedDB wrapper. Two stores: kv (documents) and backups (daily copies).
const DB_NAME = 'pengpos';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        let req;
        try {
          req = fn(s);
        } catch (e) {
          reject(e);
          return;
        }
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

const get = (k) => tx('kv', 'readonly', (s) => s.get(k));
const put = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const del = (k) => tx('kv', 'readwrite', (s) => s.delete(k));

const bGet = (k) => tx('backups', 'readonly', (s) => s.get(k));
const bPut = (k, v) => tx('backups', 'readwrite', (s) => s.put(v, k));
const bDel = (k) => tx('backups', 'readwrite', (s) => s.delete(k));
const bKeys = () => tx('backups', 'readonly', (s) => s.getAllKeys());

module.exports = { open, get, put, del, bGet, bPut, bDel, bKeys };

},
"server/routes/stocktake.js": function(module, exports, require){
'use strict';

const { ApiError } = require('../lib/router');
const { id, str, num, r2, nowISO, dayKey, categorySubtree } = require('../lib/util');
const xlsx = require('../lib/xlsx');
const logic = require('../lib/logic');

function label(scope, db) {
  if (scope.type === 'all') return 'كل المحل';
  if (scope.type === 'categories') {
    const names = (scope.categoryIds || []).map((cid) => (db.categories.find((c) => c.id === cid) || {}).name).filter(Boolean);
    return 'تصنيفات: ' + names.join('، ');
  }
  return 'أصناف مختارة';
}

function pickProducts(db, scope) {
  let list = db.products.filter((p) => p.active !== false && !p.isService && !p.isComposite);
  if (scope.type === 'categories') {
    const ids = new Set();
    for (const cid of scope.categoryIds || []) {
      for (const x of categorySubtree(db.categories, cid)) ids.add(x);
    }
    list = list.filter((p) => ids.has(p.categoryId));
  } else if (scope.type === 'products') {
    const ids = new Set(scope.productIds || []);
    list = list.filter((p) => ids.has(p.id));
  }
  return list;
}

function current(db) {
  return db.stocktakes.find((s) => s.status === 'open') || null;
}

function totals(session) {
  let gain = 0;
  let loss = 0;
  let counted = 0;
  let diffItems = 0;
  for (const l of session.lines) {
    if (l.counted == null) continue;
    counted++;
    const diff = r2(num(l.counted) - num(l.systemQty));
    if (Math.abs(diff) < 1e-9) continue;
    diffItems++;
    const v = r2(diff * num(l.cost));
    if (v >= 0) gain = r2(gain + v);
    else loss = r2(loss + v);
  }
  return { gain, loss, net: r2(gain + loss), counted, total: session.lines.length, diffItems, uncounted: session.lines.length - counted };
}

function publicSession(s, user) {
  const blind = s.blind && s.status === 'open' && user.role !== 'owner';
  const lines = blind ? s.lines.map((l) => Object.assign({}, l, { systemQty: null, cost: null })) : s.lines;
  const uncounted = s.lines.filter((l) => l.counted == null).map((l) => ({ productId: l.productId, name: l.name, baseUnit: l.baseUnit }));
  return Object.assign({}, s, { lines, totals: totals(s), uncounted });
}

function register(r) {
  r.get('/api/stocktakes', (ctx) => {
    const list = ctx.db.stocktakes.slice(0, 100).map((s) => ({
      id: s.id,
      no: s.no,
      at: s.at,
      status: s.status,
      scopeLabel: s.scopeLabel,
      blind: s.blind,
      userName: s.userName,
      approvedAt: s.approvedAt,
      totals: s.status === 'approved' ? s.totals : totals(s),
    }));
    return { stocktakes: list, open: current(ctx.db) ? current(ctx.db).id : null };
  });

  r.get('/api/stocktakes/:id', (ctx) => {
    const s = ctx.db.stocktakes.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'الجرد غير موجود');
    return { stocktake: publicSession(s, ctx.user) };
  });

  r.post('/api/stocktakes', (ctx) => {
    if (current(ctx.db)) throw new ApiError(400, 'فيه جرد مفتوح بالفعل. كمّله أو ألغيه الأول.');
    const b = ctx.body || {};
    const scope = {
      type: ['all', 'categories', 'products'].includes(b.scopeType) ? b.scopeType : 'all',
      categoryIds: Array.isArray(b.categoryIds) ? b.categoryIds : [],
      productIds: Array.isArray(b.productIds) ? b.productIds : [],
    };
    const products = pickProducts(ctx.db, scope);
    if (!products.length) throw new ApiError(400, 'مفيش أصناف في النطاق ده');
    const session = {
      id: id('st'),
      no: ctx.db.noSeq('stocktake', 'ST'),
      at: nowISO(),
      userId: ctx.user.id,
      userName: ctx.user.name,
      scope,
      scopeLabel: label(scope, ctx.db),
      blind: !!b.blind,
      status: 'open',
      lines: products.map((p) => ({
        productId: p.id,
        name: p.name,
        baseUnit: p.baseUnit,
        systemQty: r2(num(p.stock)),
        cost: r2(num(p.cost)),
        counted: null,
        countedAt: null,
      })),
      approvedAt: null,
      approvedByName: '',
      reason: '',
      totals: null,
    };
    ctx.db.stocktakes.unshift(session);
    ctx.store.audit(ctx.user, 'stocktake-start', session.no + ' — ' + session.scopeLabel);
    ctx.store.save();
    return { stocktake: publicSession(session, ctx.user) };
  });

  r.put('/api/stocktakes/:id/count', (ctx) => {
    const s = ctx.db.stocktakes.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'الجرد غير موجود');
    if (s.status !== 'open') throw new ApiError(400, 'الجرد مقفول');
    const b = ctx.body || {};
    const line = s.lines.find((l) => l.productId === b.productId);
    if (!line) throw new ApiError(404, 'الصنف مش في الجرد');
    if (b.counted === null || b.counted === '') {
      line.counted = null;
      line.countedAt = null;
    } else {
      const v = num(b.counted);
      if (v < 0) throw new ApiError(400, 'الكمية لا تكون سالبة');
      line.counted = r2(v);
      line.countedAt = nowISO();
    }
    ctx.store.save();
    return { line, totals: totals(s) };
  });

  r.post('/api/stocktakes/:id/approve', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'اعتماد الجرد للمالك فقط');
    const s = ctx.db.stocktakes.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'الجرد غير موجود');
    if (s.status !== 'open') throw new ApiError(400, 'الجرد مش مفتوح');
    logic.assertDayOpen(ctx.db);
    const reason = str((ctx.body || {}).reason, 200) || 'تسوية جرد';
    let posted = 0;
    for (const l of s.lines) {
      if (l.counted == null) continue;
      const p = ctx.db.products.find((x) => x.id === l.productId);
      if (!p) continue;
      const diff = r2(num(l.counted) - num(p.stock));
      if (Math.abs(diff) < 1e-9) continue;
      // quantity changes at the current average cost, so the average stays correct
      logic.stockMove(ctx.db, p, diff, 'stocktake', s.no, reason, ctx.user);
      l.postedQty = diff;
      posted++;
    }
    s.status = 'approved';
    s.approvedAt = nowISO();
    s.approvedBy = ctx.user.id;
    s.approvedByName = ctx.user.name;
    s.reason = reason;
    s.postedLines = posted;
    s.totals = totals(s);
    ctx.store.audit(ctx.user, 'stocktake-approve', `${s.no} — ${posted} صنف — صافي ${s.totals.net}`);
    ctx.store.save();
    return { stocktake: s };
  });

  r.post('/api/stocktakes/:id/cancel', (ctx) => {
    const s = ctx.db.stocktakes.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'الجرد غير موجود');
    if (s.status !== 'open') throw new ApiError(400, 'الجرد مش مفتوح');
    if (ctx.user.role !== 'owner' && s.userId !== ctx.user.id) throw new ApiError(403, 'مش من حقك تلغي الجرد ده');
    s.status = 'canceled';
    s.canceledAt = nowISO();
    ctx.store.save();
    return { stocktake: s };
  });

  r.get('/api/stocktakes/:id/xlsx', (ctx) => {
    const s = ctx.db.stocktakes.find((x) => x.id === ctx.params.id);
    if (!s) throw new ApiError(404, 'الجرد غير موجود');
    const rows = s.lines.map((l) => [
      l.name,
      l.baseUnit,
      l.systemQty == null ? '' : r2(l.systemQty),
      l.counted == null ? '' : r2(l.counted),
      l.counted == null ? '' : r2(num(l.counted) - num(l.systemQty)),
      r2(l.cost || 0),
      l.counted == null ? '' : r2((num(l.counted) - num(l.systemQty)) * num(l.cost)),
    ]);
    rows.push([]);
    rows.push(['لم يُجرَد', s.lines.filter((l) => l.counted == null).length + ' صنف']);
    for (const l of s.lines.filter((x) => x.counted == null)) rows.push([l.name, l.baseUnit, r2(l.systemQty), '', '', r2(l.cost || 0), '']);
    const buf = xlsx.build({
      sheetName: 'جرد',
      title: `جرد ${s.no} — ${s.scopeLabel} — ${dayKey(new Date(s.at))}`,
      headers: ['الصنف', 'الوحدة', 'كمية النظام', 'الكمية المعدودة', 'الفرق', 'التكلفة', 'قيمة الفرق'],
      widths: [30, 10, 14, 14, 12, 12, 14],
      rows,
    });
    ctx.store.audit(ctx.user, 'export-xlsx', 'stocktake ' + s.no);
    ctx.store.save();
    return {
      raw: buf,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="stocktake.xlsx"; filename*=UTF-8''${encodeURIComponent('stocktake-' + s.no + '.xlsx')}`,
      },
    };
  });
}

module.exports = { register, totals, publicSession, current };

},
"server/routes/dayclose.js": function(module, exports, require){
'use strict';
// إغلاق اليوم: مستند واحد لكل يوم عمل، وأقفال تمنع أي تعديل بعده.

const { ApiError } = require('../lib/router');
const closing = require('../lib/closing');
const { localDay, num } = require('../lib/util');

function register(r) {
  // الشاشة بتقرا منه: إجماليات اليوم لحظة بلحظة، وإغلاق اليوم لو موجود
  r.get('/api/day/current', (ctx) => {
    const day = ctx.query.get('day') || localDay();
    return {
      day,
      today: localDay(),
      close: closing.dayCloseFor(ctx.db, day),
      totals: closing.dayTotals(ctx.db, day),
      locked: closing.isDayLocked(ctx.db, day + 'T12:00:00'),
    };
  });

  r.get('/api/day/closes', (ctx) => {
    const list = closing.dayCloseList(ctx.db, num(ctx.query.get('limit'), 90));
    return { dayCloses: list, count: list.length };
  });

  r.post('/api/day/close', (ctx) => {
    const doc = closing.closeDay(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { dayClose: doc };
  });

  r.post('/api/day/:id/reopen', (ctx) => {
    const doc = closing.reopenDay(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { dayClose: doc };
  });

  r.get('/api/day/:id', (ctx) => {
    const doc = (ctx.db.dayCloses || []).find((d) => d.id === ctx.params.id);
    if (!doc) throw new ApiError(404, 'إغلاق اليوم غير موجود');
    return { dayClose: doc, totals: doc.totals || closing.dayTotals(ctx.db, doc.day) };
  });
}

module.exports = { register };

}
};
var __cache = {};
var __NODE = {"crypto":"shims/crypto.js","buffer":"shims/buffer.js","fs":"shims/fs.js","path":"shims/path.js"};
function __resolve(fromId, spec) {
  if (__NODE[spec]) return __NODE[spec];
  if (spec.charAt(0) !== '.') return spec;
  var base = fromId.split('/').slice(0, -1);
  spec.split('/').forEach(function (seg) {
    if (!seg || seg === '.') return;
    if (seg === '..') base.pop(); else base.push(seg);
  });
  var id = base.join('/');
  if (__mods[id]) return id;
  if (__mods[id + '.js']) return id + '.js';
  if (__mods[id + '.json']) return id + '.json';
  return id;
}
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  if (!__mods[id]) throw new Error('module not found: ' + id);
  var m = { exports: {} };
  __cache[id] = m;
  __mods[id](m, m.exports, function (spec) { return __require(__resolve(id, spec)); });
  return m.exports;
}
window.__ppRequire = __require;
window.PPEngine = __require('server/entry.js');
})();
