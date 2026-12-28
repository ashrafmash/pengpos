#!/usr/bin/env node
'use strict';
/*
 * Pengpos — اختبارات آلية شاملة (end-to-end)
 *
 * بتشغّل نسخة الموبايل الحقيقية (js/engine.js فوق IndexedDB) في كروم، وبتتعامل
 * معاها بنفس نداءات /api اللي الشاشات بتعملها — يعني الاختبار بيمسك البرنامج
 * اللي بيتنشر فعلًا، مش نسخة تانية من المنطق.
 *
 *   node test/e2e.js                 كل الاختبارات
 *   node test/e2e.js sale restore    اختبارات بعينها
 *   CHROME_BIN=/path/to/chrome node test/e2e.js
 *   SHOT_DIR=/tmp/shots node test/e2e.js     يحفظ صور شاشة للمقاس 412 بكسل
 *   BASE_URL=https://... node test/e2e.js     يختبر النسخة المنشورة نفسها مش المحلية
 *
 * لو كروم مش موجود على الجهاز، الاختبار بيفشل ويقول كده — مش بيعدّي من غير ما يشتغل.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SUITE = path.join(__dirname, 'suite.js');
const SHOT_DIR = process.env.SHOT_DIR || '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

// كل سيناريو بيبدأ من تخزين فاضي (IndexedDB + localStorage) عشان يبقى مستقل
const SCENARIOS = [
  { name: 'setup', width: 412, height: 915, mobile: true },
  { name: 'sale', width: 412, height: 915, mobile: true },
  { name: 'saleReturn', width: 412, height: 915, mobile: true },
  { name: 'stocktake', width: 412, height: 915, mobile: true },
  { name: 'shiftClose', width: 412, height: 915, mobile: true },
  { name: 'dayClose', width: 412, height: 915, mobile: true },
  { name: 'install', width: 412, height: 915, mobile: true },
  { name: 'purchaseReturn', width: 412, height: 915, mobile: true },
  { name: 'statement', width: 412, height: 915, mobile: true },
  { name: 'recovery', width: 412, height: 915, mobile: true },
  { name: 'restore', width: 412, height: 915, mobile: true },
  { name: 'ui412', width: 412, height: 915, mobile: true },
  { name: 'uiScreens', width: 412, height: 915, mobile: true },
  { name: 'desktop', width: 1280, height: 800, mobile: false },
];

function log(msg) {
  process.stdout.write(msg + '\n');
}

function buildEngine() {
  execFileSync(process.execPath, [path.join(ROOT, 'engine', 'build.mjs')], { stdio: 'pipe' });
}

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const rel = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function findChrome() {
  const cands = [
    process.env.CHROME_BIN,
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  for (const c of cands) {
    try {
      if (fs.existsSync(c)) return c;
    } catch (e) {}
  }
  return null;
}

async function waitJson(url, tries, gap) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch (e) {}
    await sleep(gap || 100);
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }
  async open() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('تعذر الاتصال بكروم'));
    });
    this.ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message || 'CDP error'));
        else p.resolve(m.result);
        return;
      }
      if (m.method && this.listeners.has(m.method)) {
        for (const fn of this.listeners.get(m.method)) fn(m.params);
      }
    };
    this.ws.onclose = () => {
      this.closed = true;
      for (const [, p] of this.pending) p.reject(new Error('انقطع الاتصال بكروم'));
      this.pending.clear();
    };
  }
  send(method, params) {
    if (this.closed) return Promise.reject(new Error('انقطع الاتصال بكروم'));
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() {
    try {
      this.ws.close();
    } catch (e) {}
  }
}

async function evaluate(cdp, expression, opts) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: !!(opts && opts.awaitPromise),
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    const msg = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'خطأ في الصفحة';
    throw new Error(String(msg).split('\n')[0]);
  }
  return r.result ? r.result.value : undefined;
}

async function waitApp(cdp) {
  for (let i = 0; i < 200; i++) {
    const ready = await evaluate(cdp, '!!(window.PP && window.PP.api)').catch(() => false);
    if (ready) {
      const ok = await evaluate(cdp, "(async()=>{try{const s=await window.PP.get('/api/status');return !!(s&&typeof s.installed==='boolean');}catch(e){return false;}})()", {
        awaitPromise: true,
      }).catch(() => false);
      if (ok) return;
    }
    await sleep(75);
  }
  throw new Error('البرنامج مفتحش في المتصفح خلال 15 ثانية');
}

async function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const picked = only.length ? SCENARIOS.filter((s) => only.includes(s.name)) : SCENARIOS;
  if (!picked.length) {
    log('مفيش سيناريو بالاسم ده. المتاح: ' + SCENARIOS.map((s) => s.name).join(', '));
    process.exit(2);
  }

  const chromePath = findChrome();
  if (!chromePath) {
    log('فشل: مفيش كروم أو كروميوم على الجهاز. حدّد المسار بـ CHROME_BIN=/path/to/chrome');
    process.exit(2);
  }

  const liveBase = (process.env.BASE_URL || '').replace(/\/$/, '');
  let server = null;
  let base = liveBase;
  if (liveBase) {
    log('بنختبر النسخة المنشورة: ' + liveBase);
  } else {
    log('بنجهّز المحرك من المصدر…');
    buildEngine();
    server = await serve();
    base = 'http://127.0.0.1:' + server.address().port;
  }
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pengpos-chrome-'));
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--mute-audio',
      '--user-data-dir=' + profile,
      '--remote-debugging-port=' + port,
      '--window-size=412,915',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  let chromeErr = '';
  chrome.stderr.on('data', (d) => {
    chromeErr += String(d);
  });

  const cleanup = () => {
    try {
      chrome.kill('SIGKILL');
    } catch (e) {}
    try {
      if (server) server.close();
    } catch (e) {}
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch (e) {}
  };
  process.on('exit', cleanup);

  const version = await waitJson('http://127.0.0.1:' + port + '/json/version', 120, 100);
  if (!version) {
    log('فشل: كروم مفتحش.\n' + chromeErr.slice(-800));
    cleanup();
    process.exit(2);
  }

  let target;
  try {
    const r = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' });
    target = await r.json();
  } catch (e) {
    target = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank')).json();
  }
  if (!target || !target.webSocketDebuggerUrl) {
    log('فشل: مفيش تاب في كروم');
    cleanup();
    process.exit(2);
  }

  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  let pageErrors = [];
  cdp.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    const msg = (d.exception && (d.exception.description || d.exception.value)) || d.text || '';
    pageErrors.push(String(msg).split('\n')[0]);
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error') return;
    const txt = (p.args || [])
      .map((a) => (a.value != null ? String(a.value) : a.description || ''))
      .join(' ')
      .trim();
    if (txt) pageErrors.push(txt.split('\n')[0]);
  });

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'engine', 'server', 'package.json'), 'utf8'));
  const suiteSrc = fs.readFileSync(SUITE, 'utf8');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    // الاختبارات مش بتقيس الـservice worker، فوقف تسجيله عشان ما يخدمش نسخة قديمة
    source:
      "(function(){try{Object.defineProperty(navigator,'serviceWorker',{configurable:true,get:function(){return {register:function(){return Promise.resolve({});},getRegistration:function(){return Promise.resolve(undefined);},addEventListener:function(){}};}});}catch(e){}})();" +
      "\nwindow.__shot=function(n){if(typeof window.__shotRequest!=='function')return Promise.resolve();return new Promise(function(res){window.__shotResolve=res;window.__shotRequest(String(n));});};" +
      "\nwindow.__shotAck=function(){if(window.__shotResolve){var r=window.__shotResolve;window.__shotResolve=null;r();}};",
  });

  // الصفحة تقدر تطلب صورة في أي لحظة: window.__shot('name')
  await cdp.send('Runtime.addBinding', { name: '__shotRequest' });
  cdp.on('Runtime.bindingCalled', async (ev) => {
    if (!ev || ev.name !== '__shotRequest') return;
    if (SHOT_DIR) await shoot(cdp, path.join(SHOT_DIR, String(ev.payload || 'shot') + '.png'));
    await evaluate(cdp, 'window.__shotAck && window.__shotAck()').catch(() => {});
  });

  const results = [];
  for (const sc of picked) {
    pageErrors = [];
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: sc.width,
      height: sc.height,
      deviceScaleFactor: sc.mobile ? 2 : 1,
      mobile: !!sc.mobile,
    });
    // نطلع من الصفحة الأول عشان البرنامج يحفظ آخر حالة قبل المسح، وبعدين نمسح
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(400);
    try {
      await cdp.send('Storage.clearDataForOrigin', { origin: base, storageTypes: 'all' });
    } catch (e) {}
    await sleep(100);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.__expectedVersion=' + JSON.stringify(pkg.version) + ';',
    });
    await cdp.send('Page.navigate', { url: base + '/' + (liveBase ? '' : 'index.html') });
    let res;
    try {
      await waitApp(cdp);
      await evaluate(cdp, suiteSrc);
      const out = await evaluate(cdp, 'window.__runScenario(' + JSON.stringify(sc.name) + ')', { awaitPromise: true });
      res = out || { ok: false, error: 'السيناريو رجع من غير نتيجة' };
    } catch (e) {
      res = { ok: false, error: e.message };
    }
    if (sc.name === 'ui412' && SHOT_DIR) {
      await shoot(cdp, path.join(SHOT_DIR, 'pos-412.png'));
      await evaluate(cdp, "(function(){var b=document.querySelector('.nav-more');if(b)b.click();return true;})()").catch(() => {});
      await sleep(350);
      await shoot(cdp, path.join(SHOT_DIR, 'more-412.png'));
      await evaluate(cdp, "(function(){var m=document.querySelector('.modal-bg [data-close]');if(m)m.click();return true;})()").catch(() => {});
      await sleep(200);
    }
    const errs = pageErrors.filter((e) => !/favicon|Failed to load resource/i.test(e));
    results.push({ scenario: sc.name, res, pageErrors: errs });
    const state = res.ok && !errs.length ? 'نجح' : 'فشل';
    log('');
    log((state === 'نجح' ? '✔ ' : '✘ ') + sc.name + (res.title ? ' — ' + res.title : ''));
    for (const c of (res.checks || [])) log('   · ' + c);
    if (!res.ok) log('   السبب: ' + (res.error || 'غير معروف'));
    for (const e of errs) log('   خطأ في الصفحة: ' + e);
  }

  cdp.close();
  cleanup();

  const failed = results.filter((r) => !r.res.ok || r.pageErrors.length);
  log('');
  log('—'.repeat(48));
  log('النتيجة: ' + (results.length - failed.length) + ' ناجح من ' + results.length);
  if (failed.length) {
    log('فشل: ' + failed.map((f) => f.scenario).join('، '));
    process.exit(1);
  }
  log('كل الاختبارات نجحت.');
  process.exit(0);
}

async function shoot(cdp, file) {
  try {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    log('   صورة: ' + file);
  } catch (e) {
    log('   (تعذر حفظ صورة: ' + e.message + ')');
  }
}

main().catch((e) => {
  log('فشل غير متوقع: ' + (e && e.stack ? e.stack : e));
  process.exit(2);
});
