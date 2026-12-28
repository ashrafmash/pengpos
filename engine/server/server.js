'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');

const Store = require('./lib/store');
const { Router, ApiError } = require('./lib/router');
const { loadInstallKey, readSession } = require('./lib/auth');
const print = require('./print');
const logic = require('./lib/logic');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.PENG_DATA ? path.resolve(process.env.PENG_DATA) : path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 7420);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY = 40 * 1024 * 1024;

const store = new Store(DATA);
store.load();
const KEY = loadInstallKey(DATA);

const router = new Router();
require('./routes/auth').register(router);
require('./routes/catalog').register(router);
require('./routes/partners').register(router);
require('./routes/sales').register(router);
require('./routes/reports').register(router);
require('./routes/admin').register(router);
require('./routes/stocktake').register(router);
require('./routes/dayclose').register(router);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

// login throttling (per client + identifier), in memory only
// Which permission each API area needs (owner bypasses all of them).
const PERM_RULES = [
  [/^\/api\/sales\/[^/]+\/return/, 'returns'],
  [/^\/api\/(sales|holds|cash|jobs)/, 'sales'],
  [/^\/api\/(products|categories|production)/, 'products'],
  [/^\/api\/(stocktakes|stock)/, 'stock'],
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
  return (req.socket.remoteAddress || '?') + '|' + (id || '');
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new ApiError(413, 'الملف أكبر من المسموح'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new ApiError(400, 'صيغة الطلب غير صحيحة'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendFile(res, file, cache) {
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': cache || 'no-cache',
    });
    res.end(buf);
  });
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'"
  );
}

function lanUrls() {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ni of ifaces[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) urls.push(`http://${ni.address}:${PORT}`);
    }
  }
  return urls;
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch (e) {
    res.writeHead(400);
    res.end('bad request');
    return;
  }
  const pathname = decodeURIComponent(url.pathname);

  // ---------- API ----------
  if (pathname.startsWith('/api/')) {
    const matched = router.match(req.method, pathname);
    if (!matched) return sendJson(res, 404, { error: 'المسار غير موجود' });
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (origin) {
        let oHost = '';
        try {
          oHost = new URL(origin).host;
        } catch (e) {
          oHost = '';
        }
        if (oHost && oHost !== req.headers.host) return sendJson(res, 403, { error: 'طلب من مصدر غير معروف' });
      }
    }

    const cookies = parseCookies(req);
    const session = readSession(cookies.pp_sess, KEY);
    const db = store.data;
    let user = null;
    if (session && db) {
      user = db.users.find((u) => u.id === session.u && u.active !== false) || null;
    }

    const publicPaths = ['/api/status', '/api/setup', '/api/login', '/api/recover'];
    const openToAll = ['/api/me', '/api/logout', '/api/print-mode', '/api/me/password'];
    if (!publicPaths.includes(pathname)) {
      if (!db) return sendJson(res, 400, { error: 'البرنامج لسه متسطبش' });
      if (!user) return sendJson(res, 401, { error: 'لازم تسجل الدخول' });
      if (req.method !== 'GET') {
        const token = req.headers['x-csrf-token'];
        if (!token || token !== session.c) return sendJson(res, 403, { error: 'رمز الحماية غير صحيح. أعد تحميل الصفحة.' });
      }
      const posReads = [/^\/api\/products/, /^\/api\/categories/, /^\/api\/customers/, /^\/api\/holds/];
      const salesRead = req.method === 'GET' && user.perms && user.perms.sales && posReads.some((rx) => rx.test(pathname));
      if (user.role !== 'owner' && !openToAll.includes(pathname) && !salesRead) {
        for (const [rx, key] of PERM_RULES) {
          if (rx.test(pathname)) {
            if (!user.perms || !user.perms[key]) return sendJson(res, 403, { error: 'مالكش صلاحية للجزء ده' });
            break;
          }
        }
      }
    }

    const ctx = {
      req,
      res,
      url,
      query: url.searchParams,
      params: matched.params,
      body: {},
      user,
      session,
      db,
      store,
      key: KEY,
      setSession(token) {
        const maxAge = 12 * 3600;
        res.setHeader('Set-Cookie', `pp_sess=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`);
      },
      clearSession() {
        res.setHeader('Set-Cookie', 'pp_sess=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
      },
      failLogin() {
        const k = loginKey(req, (ctx.body && (ctx.body.username || 'pin')) || '');
        const rec = loginFails.get(k) || { n: 0, until: 0 };
        rec.n += 1;
        if (rec.n >= 5) {
          rec.until = Date.now() + 5 * 60 * 1000;
          rec.n = 0;
        }
        loginFails.set(k, rec);
      },
      resetLogin() {
        loginFails.delete(loginKey(req, (ctx.body && (ctx.body.username || 'pin')) || ''));
      },
    };

    if (req.method !== 'GET') {
      const k = loginKey(req, (user && user.id) || '');
      const rec = loginFails.get(k);
      if (rec && rec.until && rec.until > Date.now() && (pathname === '/api/login' || pathname === '/api/recover')) {
        return sendJson(res, 429, { error: 'محاولات كثيرة. استنى 5 دقايق وحاول تاني.' });
      }
    }

    try {
      if (req.method !== 'GET') ctx.body = await readBody(req);
      const result = await matched.handler(ctx);
      if (result && result.raw) {
        res.writeHead(200, Object.assign({ 'Cache-Control': 'no-store' }, result.headers || {}));
        res.end(result.raw);
        return;
      }
      return sendJson(res, 200, result || { ok: true });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 500;
      if (!(e instanceof ApiError)) console.error('API error', pathname, e);
      return sendJson(res, status, { error: e.message || 'حصل خطأ غير متوقع' });
    }
  }

  // ---------- print pages ----------
  if (pathname.startsWith('/print/')) {
    const cookies = parseCookies(req);
    const session = readSession(cookies.pp_sess, KEY);
    const db = store.data;
    const user = session && db ? db.users.find((u) => u.id === session.u) : null;
    if (!user) {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<meta charset="utf-8"><div dir="rtl" style="font-family:sans-serif;padding:20px">سجل الدخول الأول من البرنامج.</div>');
      return;
    }
    const settings = db.settings;
    try {
      if (pathname.startsWith('/print/receipt/')) {
        const idp = pathname.split('/')[3];
        const sale = db.sales.find((s) => s.id === idp);
        if (!sale) throw new ApiError(404, 'الفاتورة غير موجودة');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.receiptHTML(sale, settings, url.searchParams.get('mode')));
        return;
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
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.receiptHTML(sample, settings, url.searchParams.get('mode')));
        return;
      }
      if (pathname.startsWith('/print/report')) {
        const from = url.searchParams.get('from') || new Date().toISOString().slice(0, 10);
        const to = url.searchParams.get('to') || from;
        const { summary, range } = require('./routes/reports');
        const rg = range(new URLSearchParams({ from, to }));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.reportHTML(summary(db, rg), settings));
        return;
      }
      if (pathname.startsWith('/print/quote/')) {
        const jid = pathname.split('/')[3];
        const job = db.jobs.find((j) => j.id === jid);
        if (!job) throw new ApiError(404, 'العرض غير موجود');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.quoteHTML(job, settings));
        return;
      }
      if (pathname.startsWith('/print/stocktake/')) {
        const sid = pathname.split('/')[3];
        const st = db.stocktakes.find((x) => x.id === sid);
        if (!st) throw new ApiError(404, 'الجرد غير موجود');
        const stt = require('./routes/stocktake');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.stocktakeHTML(Object.assign({}, st, { totals: st.totals || stt.totals(st) }), settings));
        return;
      }
      if (pathname.startsWith('/print/statement/')) {
        const bits = pathname.split('/');
        const kind = bits[3];
        const pid = bits[4];
        const statement = require('./lib/statement');
        const opts = { from: url.searchParams.get('from') || '', to: url.searchParams.get('to') || '' };
        const st = kind === 'supplier' ? statement.supplierStatement(db, pid, opts) : statement.customerStatement(db, pid, opts);
        if (!st) throw new ApiError(404, 'الحساب غير موجود');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.statementHTML(st, settings));
        return;
      }
      if (pathname.startsWith('/print/cash/')) {
        const cid = pathname.split('/')[3];
        const sess = db.cashSessions.find((s) => s.id === cid);
        if (!sess) throw new ApiError(404, 'الوردية غير موجودة');
        if (!sess.summary) sess.summary = logic.sessionSummary(db, sess);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.cashHTML(sess, settings, { mode: url.searchParams.get('mode') || '' }));
        return;
      }
      if (pathname.startsWith('/print/day/')) {
        const did = pathname.split('/')[3];
        const doc = (db.dayCloses || []).find((d) => d.id === did);
        if (!doc) throw new ApiError(404, 'إغلاق اليوم غير موجود');
        const closing = require('./lib/closing');
        const full = Object.assign({}, doc, { totals: doc.totals || closing.dayTotals(db, doc.day) });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(print.dayHTML(full, settings, { mode: url.searchParams.get('mode') || '' }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    } catch (e) {
      res.writeHead(e.status || 500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<meta charset="utf-8"><div dir="rtl" style="font-family:sans-serif;padding:20px">${e.message}</div>`);
    }
    return;
  }

  // ---------- static / SPA ----------
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const cache = /\.(ttf|woff2|png|svg|ico)$/.test(filePath) ? 'public, max-age=86400' : 'no-cache';
    return sendFile(res, filePath, cache);
  }
  // unknown path → app shell
  return sendFile(res, path.join(PUBLIC, 'index.html'), 'no-cache');
});

server.listen(PORT, HOST, () => {
  const urls = lanUrls();
  console.log('');
  console.log('  Pengpos — برنامج نقاط البيع');
  console.log('  ---------------------------------------------');
  console.log(`  على الجهاز ده:      http://localhost:${PORT}`);
  urls.forEach((u) => console.log(`  من الموبايل (نفس الواي فاي): ${u}`));
  console.log(`  البيانات محفوظة في:  ${DATA}`);
  console.log('  للإغلاق: اضغط Ctrl+C');
  console.log('');
});

process.on('SIGINT', () => {
  console.log('\nإغلاق...');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
});
process.on('uncaughtException', (e) => {
  console.error('خطأ غير متوقع:', e);
});
