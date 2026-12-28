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
