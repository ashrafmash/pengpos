/* Pengpos — سيناريوهات الاختبار اللي بتتنفذ جوه الصفحة على المحرك الحقيقي */
(function () {
  'use strict';
  var PP = window.PP;
  window.__suiteReady = true;

  /* ---------------- helpers ---------------- */
  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }
  function fail(msg) {
    throw new Error(msg);
  }
  function assert(cond, msg) {
    if (!cond) fail(msg);
  }
  function eq(actual, expected, what) {
    if (Number(actual) !== Number(expected)) fail(what + ': متوقع ' + expected + ' — طلع ' + actual);
  }
  function eqStr(actual, expected, what) {
    if (String(actual) !== String(expected)) fail(what + ': متوقع "' + expected + '" — طلع "' + actual + '"');
  }

  async function req(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var csrf = (PP.state && PP.state.csrf) || window.__csrf;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('json') >= 0) {
      try {
        data = await res.json();
      } catch (e) {
        data = null;
      }
    } else {
      try {
        data = await res.text();
      } catch (e) {
        data = null;
      }
    }
    return { status: res.status, ok: res.ok, data: data };
  }

  async function ok(method, url, body) {
    var r = await req(method, url, body);
    if (!r.ok) fail(method + ' ' + url + ' فشل (' + r.status + '): ' + JSON.stringify(r.data));
    return r.data;
  }

  async function setupShop(over) {
    var payload = Object.assign(
      { shopName: 'بقالة الاختبار', shopType: 'grocery', ownerName: 'أشرف', username: 'owner', password: 'pass12345', pin: '', printMode: 'screen' },
      over || {}
    );
    var r = await req('POST', '/api/setup', payload);
    if (!r.ok) fail('التسطيب فشل (' + r.status + '): ' + JSON.stringify(r.data));
    PP.state.csrf = r.data.csrf;
    window.__csrf = r.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    return r.data;
  }

  async function addProduct(name, price, cost, stock, extra) {
    var body = Object.assign(
      {
        name: name,
        baseUnit: 'قطعة',
        units: [{ name: 'قطعة', factor: 1, price: price }],
        cost: cost,
        prices: { retail: price },
      },
      extra || {}
    );
    var r = await ok('POST', '/api/products', body);
    if (stock) await ok('POST', '/api/products/' + r.product.id + '/adjust', { qty: stock, mode: 'add', note: 'رصيد افتتاحي' });
    return r.product;
  }

  async function product(id) {
    return (await ok('GET', '/api/products/' + id)).product;
  }

  async function sell(lines, over) {
    var body = Object.assign({ lines: lines, method: 'cash' }, over || {});
    return (await ok('POST', '/api/sales', body)).sale;
  }

  /* ---------------- 1) التسطيب ورقم النسخة ---------------- */
  async function scenarioSetup() {
    var checks = [];
    var status0 = await ok('GET', '/api/status');
    assert(status0.installed === false, 'المحل المفروض يبدأ فاضي');
    var res = await setupShop();
    assert(res.recoveryCode, 'التسطيب المفروض يطلع كود استرجاع');
    assert(/^[A-Z0-9-]{16,}$/.test(res.recoveryCode), 'صيغة كود الاسترجاع غلط: ' + res.recoveryCode);
    checks.push('التسطيب أنشأ المالك وكود استرجاع بصيغة صحيحة');

    var status = await ok('GET', '/api/status');
    assert(status.installed === true, 'البرنامج لسه مش متسطب بعد التسطيب');
    eqStr(status.version, window.__expectedVersion, 'رقم النسخة في /api/status');
    checks.push('رقم النسخة من المصدر الواحد: ' + status.version);

    var me = await ok('GET', '/api/me');
    eqStr(me.user.role, 'owner', 'دور المستخدم');
    eqStr(me.settings.shopName, 'بقالة الاختبار', 'اسم المحل');
    assert(me.settings.currency === 'ج.م', 'العملة المفروض تكون ج.م');
    checks.push('الجلسة شغالة والصلاحيات مالك');

    var audit = await ok('GET', '/api/audit');
    assert(audit.audit.some(function (a) { return a.action === 'setup'; }), 'سجل التدقيق مفيهوش التسطيب');
    checks.push('سجل التدقيق بيسجل التسطيب');

    // مفيش كلمة سر افتراضية ولا دخول من غير كلمة سر
    var noPass = await req('POST', '/api/login', { username: 'owner', password: '' });
    eq(noPass.status, 401, 'دخول بكلمة سر فاضية');
    var wrong = await req('POST', '/api/login', { username: 'owner', password: 'wrong-pass' });
    eq(wrong.status, 401, 'دخول بكلمة سر غلط');
    var good = await req('POST', '/api/login', { username: 'owner', password: 'pass12345' });
    assert(good.ok, 'الدخول بكلمة السر الصح فشل');
    checks.push('الدخول: كلمة السر الغلط مرفوضة والصح مقبولة');
    return { title: 'تسطيب، نسخة، دخول', checks: checks };
  }

  /* ---------------- 2) البيع ---------------- */
  async function scenarioSale() {
    var checks = [];
    await setupShop();
    var p1 = await addProduct('لبن جهينة', 35, 28, 20);
    var p2 = await addProduct('أرز مصري', 27, 22, 10);
    checks.push('أصناف برصيد افتتاحي');

    var sale = await sell([
      { productId: p1.id, unit: 'قطعة', qty: 3, price: 35 },
      { productId: p2.id, unit: 'قطعة', qty: 1.5, price: 27 },
    ]);
    eq(sale.subtotal, 145.5, 'إجمالي الفاتورة قبل الخصم');
    eq(sale.total, 145.5, 'إجمالي الفاتورة');
    eqStr(sale.status, 'completed', 'حالة الفاتورة');
    eqStr(sale.no, 'S00001', 'رقم الفاتورة');
    checks.push('فاتورة نقدية 145.50');

    eq((await product(p1.id)).stock, 17, 'مخزون اللبن بعد البيع');
    eq((await product(p2.id)).stock, 8.5, 'مخزون الأرز بعد البيع');
    checks.push('المخزون نقص بالكمية الصح (17 و 8.5)');

    var moves = (await ok('GET', '/api/stock/moves?product=' + p1.id)).moves;
    assert(moves.some(function (m) { return m.type === 'sale' && m.ref === sale.no && m.qty === -3; }), 'مفيش حركة مخزون للبيع');
    checks.push('حركة المخزون مسجلة على الفاتورة');

    // خصم: نسبة على الفاتورة
    var disc = await sell([{ productId: p1.id, unit: 'قطعة', qty: 2, price: 35 }], { discountType: 'percent', discountValue: 10 });
    eq(disc.discount, 7, 'قيمة خصم 10%');
    eq(disc.total, 63, 'الإجمالي بعد الخصم');
    checks.push('الخصم بالنسب محسوب صح (7 على 70)');

    // بيع آجل على عميل
    var cust = (await ok('POST', '/api/customers', { name: 'عم حسن' })).customer;
    var credit = await sell([{ productId: p2.id, unit: 'قطعة', qty: 2, price: 27 }], { method: 'credit', customerId: cust.id, paid: 10 });
    eq(credit.due, 44, 'المتبقي على العميل');
    var c2 = (await ok('GET', '/api/customers/' + cust.id)).customer;
    eq(c2.balance, 44, 'رصيد العميل بعد البيع الآجل');
    checks.push('البيع الآجل زوّد رصيد العميل 44');

    // ممنوع البيع بأكثر من المخزون
    var tooMuch = await req('POST', '/api/sales', { lines: [{ productId: p1.id, unit: 'قطعة', qty: 999, price: 35 }], method: 'cash' });
    eq(tooMuch.status, 400, 'البيع بأكثر من المخزون');
    checks.push('البيع بأكثر من المخزون مرفوض');

    // ممنوع فاتورة فاضية
    var empty = await req('POST', '/api/sales', { lines: [], method: 'cash' });
    eq(empty.status, 400, 'فاتورة فاضية');
    checks.push('الفاتورة الفاضية مرفوضة');

    // الحفظ دائم: البيانات موجودة بعد قراءة جديدة
    var list = await ok('GET', '/api/sales');
    eq(list.count, 3, 'عدد الفواتير المحفوظة');
    checks.push('الفواتير محفوظة ومرجوعة من التخزين');
    return { title: 'البيع والمخزون والخصم والآجل', checks: checks };
  }

  /* ---------------- 3) مرتجع البيع ---------------- */
  async function scenarioSaleReturn() {
    var checks = [];
    await setupShop();
    var p = await addProduct('سكر', 20, 15, 10);
    var sale = await sell([{ productId: p.id, unit: 'قطعة', qty: 4, price: 20 }]);
    eq((await product(p.id)).stock, 6, 'المخزون بعد البيع');

    var ret = (await ok('POST', '/api/sales/' + sale.id + '/return', { lines: [{ index: 0, qty: 1 }], note: 'بضاعة تالفة' })).sale;
    eqStr(ret.type, 'return', 'نوع المستند');
    eqStr(ret.returnOf, sale.id, 'مرتبط بالفاتورة الأصلية');
    eq(ret.total, 20, 'قيمة المرتجع');
    eq((await product(p.id)).stock, 7, 'المخزون بعد مرتجع 1');
    checks.push('مرتجع 1 من 4 رجّع المخزون 6 → 7 وقيمته 20');

    var moves = (await ok('GET', '/api/stock/moves?product=' + p.id)).moves;
    assert(moves.some(function (m) { return m.type === 'return' && m.qty === 1; }), 'مفيش حركة مخزون للمرتجع');
    checks.push('حركة المخزون للمرتجع مسجلة');

    // المرتجع مبيزيدش عن الكمية الأصلية
    var over = await req('POST', '/api/sales/' + sale.id + '/return', { lines: [{ index: 0, qty: 99 }] });
    assert(over.ok, 'مرتجع أكبر من الكمية لازم يتقص للأصل مش يفشل');
    eq(over.data.sale.lines[0].qty, 3, 'المرتجع اتقص للكمية المتبقية بعد المرتجع الأول');
    eq((await product(p.id)).stock, 10, 'المخزون رجع كامل بعد مرتجع الباقي');
    checks.push('المرتجع محصور في الكمية الأصلية');

    var saleAfter = (await ok('GET', '/api/sales/' + sale.id)).sale;
    eqStr(saleAfter.status, 'completed', 'الفاتورة الأصلية لسه مكتملة');
    var returns = (await ok('GET', '/api/sales/' + sale.id)).returns;
    eq(returns.length, 2, 'عدد المرتجعات المرتبطة بالفاتورة');
    checks.push('المرتجعات مرتبطة بالفاتورة الأصلية');

    // آجل: المرتجع بيقلل رصيد العميل
    var cust = (await ok('POST', '/api/customers', { name: 'عميل آجل' })).customer;
    var cs = await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 20 }], { method: 'credit', customerId: cust.id, paid: 0 });
    eq((await ok('GET', '/api/customers/' + cust.id)).customer.balance, 40, 'رصيد العميل بعد البيع الآجل');
    await ok('POST', '/api/sales/' + cs.id + '/return', { lines: [{ index: 0, qty: 2 }] });
    eq((await ok('GET', '/api/customers/' + cust.id)).customer.balance, 0, 'رصيد العميل بعد المرتجع');
    checks.push('مرتجع الآجل صفّر رصيد العميل');
    return { title: 'مرتجع البيع والمخزون والرصيد', checks: checks };
  }

  window.__scenarios = { setup: scenarioSetup, sale: scenarioSale, saleReturn: scenarioSaleReturn };
})();

/* ================= الجزء التاني: الجرد، الوردية، مرتجع المشتريات ================= */
(function () {
  'use strict';
  var PP = window.PP;
  var S = window.__scenarios;

  async function req(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var csrf = (PP.state && PP.state.csrf) || window.__csrf;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('json') >= 0) {
      try { data = await res.json(); } catch (e) { data = null; }
    } else {
      try { data = await res.text(); } catch (e) { data = null; }
    }
    return { status: res.status, ok: res.ok, data: data };
  }
  async function ok(method, url, body) {
    var r = await req(method, url, body);
    if (!r.ok) throw new Error(method + ' ' + url + ' فشل (' + r.status + '): ' + JSON.stringify(r.data));
    return r.data;
  }
  function eq(a, b, what) {
    if (Number(a) !== Number(b)) throw new Error(what + ': متوقع ' + b + ' — طلع ' + a);
  }
  function assert(c, m) { if (!c) throw new Error(m); }
  async function setupShop() {
    var r = await req('POST', '/api/setup', { shopName: 'بقالة الاختبار', shopType: 'grocery', ownerName: 'أشرف', username: 'owner', password: 'pass12345', pin: '', printMode: 'screen' });
    if (!r.ok) throw new Error('التسطيب فشل: ' + JSON.stringify(r.data));
    PP.state.csrf = r.data.csrf;
    window.__csrf = r.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    return r.data;
  }
  async function addProduct(name, price, cost, stock) {
    var r = await ok('POST', '/api/products', {
      name: name, baseUnit: 'قطعة', units: [{ name: 'قطعة', factor: 1, price: price }], cost: cost, prices: { retail: price },
    });
    if (stock) await ok('POST', '/api/products/' + r.product.id + '/adjust', { qty: stock, mode: 'add', note: 'رصيد افتتاحي' });
    return r.product;
  }
  async function product(id) { return (await ok('GET', '/api/products/' + id)).product; }
  async function sell(lines, over) {
    return (await ok('POST', '/api/sales', Object.assign({ lines: lines, method: 'cash' }, over || {}))).sale;
  }

  /* ---------- الجرد ---------- */
  S.stocktake = async function () {
    var checks = [];
    await setupShop();
    var a = await addProduct('زيت', 60, 45, 12);
    var b = await addProduct('شاي', 30, 20, 5);
    var st = (await ok('POST', '/api/stocktakes', { scopeType: 'all', blind: false })).stocktake;
    assert(st.status === 'open', 'الجرد المفروض يفتح');
    eq(st.lines.length, 2, 'عدد أسطر الجرد');
    checks.push('جرد مفتوح على صنفين');

    await ok('PUT', '/api/stocktakes/' + st.id + '/count', { productId: a.id, counted: 10 });
    var t = (await ok('GET', '/api/stocktakes/' + st.id)).stocktake;
    eq(t.totals.uncounted, 1, 'عدد الأصناف اللي لسه ما اتحسبتش');
    eq(t.totals.loss, -90, 'قيمة العجز (2 × 45)');
    checks.push('العجز محسوب: 2 × 45 = 90');

    var approved = (await ok('POST', '/api/stocktakes/' + st.id + '/approve', { reason: 'تسوية جرد' })).stocktake;
    assert(approved.status === 'approved', 'الجرد ما اتعتمدش');
    eq((await product(a.id)).stock, 10, 'مخزون زيت بعد اعتماد الجرد');
    eq((await product(b.id)).stock, 5, 'مخزون الشاي اللي ما اتحسبش لازم يفضل زي ما هو');
    checks.push('الاعتماد ظبط المخزون 12 → 10 وسب اللي ما اتحسبش');

    var moves = (await ok('GET', '/api/stock/moves?product=' + a.id)).moves;
    assert(moves.some(function (m) { return m.type === 'stocktake' && m.qty === -2; }), 'مفيش حركة مخزون للجرد');
    checks.push('حركة الجرد مسجلة على الصنف');

    var again = await req('POST', '/api/stocktakes/' + st.id + '/approve', {});
    eq(again.status, 400, 'اعتماد جرد مقفول تاني');
    checks.push('اعتماد الجرد مرتين مرفوض');
    return { title: 'الجرد والاعتماد', checks: checks };
  };

  /* ---------- الوردية: عدّ بالفكة، فرق بيسجل، وردية واحدة ---------- */
  S.shiftClose = async function () {
    var checks = [];
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function waitFor(fn, ms, what) {
      var until = Date.now() + (ms || 6000);
      return new Promise(function (resolve, reject) {
        (function tick() {
          var v = null;
          try { v = fn(); } catch (e) { v = null; }
          if (v) return resolve(v);
          if (Date.now() > until) return reject(new Error('مستني ' + (what || 'العنصر') + ' وما ظهرش'));
          setTimeout(tick, 60);
        })();
      });
    }
    await setupShop();
    var p = await addProduct('عصير', 15, 10, 50);

    var opened = (await ok('POST', '/api/cash/open', { openingFloat: 100 })).session;
    eq(opened.openingFloat, 100, 'رصيد البداية');
    assert(/^W\d{3,}$/.test(opened.no || ''), 'رقم الوردية مش بصيغة صحيحة: ' + opened.no);
    checks.push('وردية اتفتحت برقم ' + opened.no + ' ورصيد 100');

    var second = await req('POST', '/api/cash/open', { openingFloat: 50 });
    eq(second.status, 400, 'فتح وردية تانية والدرج مفتوح');
    assert(/مفتوحة|الدرج/.test(String(second.data && second.data.error)), 'رسالة رفض الوردية التانية مش واضحة: ' + JSON.stringify(second.data));
    checks.push('فتح وردية تانية مرفوض وبيقول مين ماسك الدرج');

    // نقدي 30، كارت 15، محفظة 30، ومصروف 20 من الدرج
    await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 15 }], { method: 'cash' });
    await sell([{ productId: p.id, unit: 'قطعة', qty: 1, price: 15 }], { method: 'card' });
    await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 15 }], { method: 'wallet' });
    await ok('POST', '/api/expenses', { category: 'نقل', amount: 20, note: 'مشوار' });

    var cur = await ok('GET', '/api/cash/current');
    eq(cur.summary.cashSales, 30, 'المبيعات النقدية في الوردية');
    eq(cur.summary.cardSales, 15, 'مبيعات الكارت');
    eq(cur.summary.walletSales, 30, 'مبيعات المحفظة');
    eq(cur.summary.expensesTotal, 20, 'المصروفات في الوردية');
    eq(cur.summary.expected, 110, 'المتوقع في الدرج (100 + 30 نقدي - 20)');
    checks.push('الكارت والمحفظة بره الدرج: المتوقع 110 = 100 + 30 نقدي - 20 مصروف');

    // فرق من غير سبب مرفوض
    var noReason = await req('POST', '/api/cash/close', { denoms: [{ value: 100, qty: 1 }, { value: 20, qty: 1 }] });
    eq(noReason.status, 400, 'تقفيل بفرق من غير سبب');
    assert(/سبب/.test(String(noReason.data && noReason.data.error)), 'رسالة السبب مش واضحة: ' + JSON.stringify(noReason.data));
    checks.push('الفرق من غير سبب مرفوض برسالة واضحة');

    // مجموع الفكة مش مطابق للمبلغ المكتوب
    var mismatch = await req('POST', '/api/cash/close', { denoms: [{ value: 100, qty: 1 }], counted: 130, note: 'فرق' });
    eq(mismatch.status, 400, 'مجموع فكة مش مطابق');
    checks.push('مجموع الفكة لازم يطابق المبلغ المكتوب');

    var closed = (await ok('POST', '/api/cash/close', { denoms: [{ value: 100, qty: 1 }, { value: 20, qty: 1 }], note: 'زيادة فكة في الباقي' })).session;
    eq(closed.expected, 110, 'المتوقع عند القفل');
    eq(closed.counted, 120, 'المعدود من الفكة');
    eq(closed.difference, 10, 'الفرق');
    assert(closed.denoms && closed.denoms.length === 2, 'تفاصيل الفكة ما اتخزنتش');
    assert(closed.variance && closed.variance.kind === 'overage', 'الزيادة ما اتسجلتش كمستند');
    checks.push('التقفيل بالفكة: متوقع 110، معدود 120، فرق +10 مسجل');

    var inc = await ok('GET', '/api/incomes');
    assert(inc.incomes.some(function (i) { return i.category === 'زيادة وردية' && i.amount === 10; }), 'الزيادة مش مسجلة كإيراد «زيادة وردية»');
    checks.push('الزيادة اتسجلت إيراد «زيادة وردية» بـ 10 — مش اتشالت');

    var cur2 = await ok('GET', '/api/cash/current');
    assert(cur2.session === null, 'الوردية لسه مفتوحة بعد القفل');

    var doubleClose = await req('POST', '/api/cash/close', { counted: 0 });
    eq(doubleClose.status, 400, 'قفل وردية مقفولة');
    checks.push('قفل وردية مقفولة مرفوض');

    // وردية تانية بعجز 10 → مصروف عجز
    await new Promise(function (r) { setTimeout(r, 30); });
    var s2 = (await ok('POST', '/api/cash/open', { openingFloat: 0 })).session;
    await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 15 }]);
    var closed2 = (await ok('POST', '/api/cash/close', { denoms: [{ value: 10, qty: 1 }, { value: 5, qty: 1 }], note: 'نقص فكة' })).session;
    eq(closed2.expected, 30, 'متوقع الوردية التانية');
    eq(closed2.counted, 15, 'معدود الوردية التانية');
    eq(closed2.difference, -15, 'فرق الوردية التانية');
    assert(closed2.variance && closed2.variance.kind === 'shortage', 'العجز ما اتسجلش كمستند');
    var exps = await ok('GET', '/api/expenses');
    assert(exps.expenses.some(function (e) { return e.category === 'عجز وردية' && e.amount === 15; }), 'العجز مش مسجل كمصروف «عجز وردية»');
    checks.push('العجز 15 اتسجل مصروف «عجز وردية» مربوط بالوردية ' + s2.no);

    // العجز ما بيتحسبش مرتين: مصروف الوردية نفسها ما بينزلش من متوقعها
    eq(closed2.summary.expensesTotal, 0, 'العجز اتحسب جوه مصروفات نفس الوردية');
    checks.push('مصروف العجز ما اتحسبش مرتين في نفس الوردية');

    var sessions = (await ok('GET', '/api/cash/sessions')).sessions;
    eq(sessions.length, 2, 'عدد الورديات المحفوظة');
    checks.push('الورديات محفوظة في السجل برقمها');

    // إيصال Z فيه الأرقام على 80 مم وعلى A4
    var z80 = await (await fetch('/print/cash/' + closed.id + '?mode=thermal80')).text();
    ['إيصال تقفيل وردية (Z)', closed.no, '120.00', '110.00', '10.00', 'زيادة', '80mm', 'الفكة المعدودة'].forEach(function (w) {
      assert(z80.indexOf(w) >= 0, 'إيصال Z على 80 مم ناقصه «' + w + '»');
    });
    assert(z80.indexOf('نقدي') >= 0 && z80.indexOf('كارت / فيزا') >= 0 && z80.indexOf('محفظة إلكترونية') >= 0, 'إيصال Z مفيهوش تقسيم طرق الدفع');
    checks.push('إيصال Z على 80 مم فيه الوردية والدفع بالطريقة والدرج والفكة والفرق');

    var zA4 = await (await fetch('/print/cash/' + closed.id + '?mode=a4')).text();
    ['@page{size:A4', 'إيصال تقفيل وردية (Z)', '120.00', 'زيادة'].forEach(function (w) {
      assert(zA4.indexOf(w) >= 0, 'إيصال Z على A4 ناقصه «' + w + '»');
    });
    checks.push('نفس الإيصال بيتطبع على A4');

    // معاينة X للوردية اللي لسه مفتوحة
    var openAgain = (await ok('POST', '/api/cash/open', { openingFloat: 10 })).session;
    var x = await (await fetch('/print/cash/' + openAgain.id + '?mode=thermal80')).text();
    assert(x.indexOf('تقرير وردية مفتوحة (X)') >= 0, 'معاينة الوردية المفتوحة مش بتطلع X');
    assert(x.indexOf('لسه مفتوحة') >= 0, 'معاينة X مش بتقول إن الوردية مفتوحة');
    checks.push('معاينة (X) للوردية المفتوحة شغالة');

    // شاشة التقفيل نفسها: عدّ بالفكة وفرق بيتحسب لحظيًا
    PP.renderShell();
    location.hash = '#/cash';
    var closeBtn = await waitFor(function () { return document.querySelector('#closeBtn'); }, 8000, 'زرار تقفيل الوردية');
    closeBtn.click();
    await sleep(350);
    var cmodal = await waitFor(function () { return document.querySelector('.modal-bg'); }, 3000, 'شاشة التقفيل');
    eq(cmodal.querySelectorAll('.den').length, 9, 'عدد خانات الفكة في شاشة التقفيل');
    function put(v, q) {
      var el = cmodal.querySelector('.den[data-v="' + v + '"]');
      el.value = String(q);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    put(10, 1);
    put(5, 1);
    var totalTxt = cmodal.querySelector('#cntTotal').textContent;
    var diffTxt = cmodal.querySelector('#cntDiff').textContent;
    assert(totalTxt.indexOf('15.00') >= 0, 'مجموع الفكة في الشاشة غلط: ' + totalTxt);
    assert(diffTxt.indexOf('5.00') >= 0 && diffTxt.indexOf('زيادة') >= 0, 'الفرق في الشاشة غلط: ' + diffTxt);
    checks.push('شاشة التقفيل بتعد الفكة وتحسب الفرق لحظيًا (15 معدود مقابل 10 متوقع = زيادة 5)');
    await window.__shot('shift-close-412');
    cmodal.querySelector('[data-close]').click();
    await sleep(150);
    return { title: 'الوردية والتقفيل بالفكة', checks: checks };
  };

  /* ---------- مرتجع المشتريات ---------- */
  S.purchaseReturn = async function () {
    var checks = [];
    await setupShop();
    var sup = (await ok('POST', '/api/suppliers', { name: 'مورد الجملة' })).supplier;
    var p = await addProduct('كرتونة مياه', 25, 0, 0);

    var purchase = (await ok('POST', '/api/purchases', {
      supplierId: sup.id,
      paid: 0,
      lines: [{ productId: p.id, unit: 'قطعة', qty: 10, cost: 10 }],
    })).purchase;
    eq(purchase.total, 100, 'إجمالي أمر الشراء');
    eq((await product(p.id)).stock, 10, 'المخزون بعد الشراء');
    eq((await product(p.id)).cost, 10, 'متوسط التكلفة بعد الشراء');
    eq((await ok('GET', '/api/suppliers/' + sup.id)).supplier.balance, 100, 'رصيد المورد بعد الشراء');
    checks.push('شراء 10 × 10: مخزون 10، تكلفة 10، رصيد المورد 100');

    var ret = await ok('POST', '/api/purchases/' + purchase.id + '/return', { lines: [{ index: 0, qty: 4 }], note: 'بضاعة مرتجعة' });
    assert(ret.purchaseReturn && ret.purchaseReturn.total === 40, 'قيمة مرتجع المشتريات المفروض 40');
    eq((await product(p.id)).stock, 6, 'المخزون بعد مرتجع 4');
    eq((await product(p.id)).cost, 10, 'متوسط التكلفة بعد المرتجع');
    eq((await ok('GET', '/api/suppliers/' + sup.id)).supplier.balance, 60, 'رصيد المورد بعد المرتجع');
    checks.push('مرتجع 4: مخزون 6، تكلفة 10، رصيد المورد 60');

    var moves = (await ok('GET', '/api/stock/moves?product=' + p.id)).moves;
    assert(moves.some(function (m) { return m.type === 'purchase-return' && m.qty === -4; }), 'مفيش حركة مخزون لمرتجع الشراء');
    checks.push('حركة المخزون لمرتجع الشراء مسجلة');

    var over = await req('POST', '/api/purchases/' + purchase.id + '/return', { lines: [{ index: 0, qty: 99 }] });
    eq(over.status, 400, 'مرتجع أكبر من المتبقي من أمر الشراء');
    checks.push('مرتجع أكبر من المتبقي مرفوض');

    var rest = await ok('POST', '/api/purchases/' + purchase.id + '/return', { lines: [{ index: 0, qty: 6 }] });
    eq(rest.purchase.returnedTotal, 100, 'إجمالي المرتجع على أمر الشراء');
    eq((await product(p.id)).stock, 0, 'المخزون بعد مرتجع الباقي');
    eq((await ok('GET', '/api/suppliers/' + sup.id)).supplier.balance, 0, 'رصيد المورد بعد مرتجع الباقي');
    checks.push('مرتجع الباقي صفّر المخزون ورصيد المورد');
    return { title: 'مرتجع المشتريات', checks: checks };
  };

  window.__scenarios = S;
})();

/* ================= الجزء التالت: كشف الحساب، استرجاع كلمة السر، الاستعادة ================= */
(function () {
  'use strict';
  var PP = window.PP;
  var S = window.__scenarios;

  async function req(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var csrf = (PP.state && PP.state.csrf) || window.__csrf;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('json') >= 0) {
      try { data = await res.json(); } catch (e) { data = null; }
    } else {
      try { data = await res.text(); } catch (e) { data = null; }
    }
    return { status: res.status, ok: res.ok, data: data };
  }
  async function ok(method, url, body) {
    var r = await req(method, url, body);
    if (!r.ok) throw new Error(method + ' ' + url + ' فشل (' + r.status + '): ' + JSON.stringify(r.data));
    return r.data;
  }
  function eq(a, b, what) {
    if (Number(a) !== Number(b)) throw new Error(what + ': متوقع ' + b + ' — طلع ' + a);
  }
  function assert(c, m) { if (!c) throw new Error(m); }
  async function setupShop() {
    var r = await req('POST', '/api/setup', { shopName: 'بقالة الاختبار', shopType: 'grocery', ownerName: 'أشرف', username: 'owner', password: 'pass12345', pin: '', printMode: 'screen' });
    if (!r.ok) throw new Error('التسطيب فشل: ' + JSON.stringify(r.data));
    PP.state.csrf = r.data.csrf;
    window.__csrf = r.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    return r.data;
  }
  async function addProduct(name, price, cost, stock) {
    var r = await ok('POST', '/api/products', {
      name: name, baseUnit: 'قطعة', units: [{ name: 'قطعة', factor: 1, price: price }], cost: cost, prices: { retail: price },
    });
    if (stock) await ok('POST', '/api/products/' + r.product.id + '/adjust', { qty: stock, mode: 'add', note: 'رصيد افتتاحي' });
    return r.product;
  }
  async function sell(lines, over) {
    return (await ok('POST', '/api/sales', Object.assign({ lines: lines, method: 'cash' }, over || {}))).sale;
  }

  /* ---------- كشف الحساب ---------- */
  S.statement = async function () {
    var checks = [];
    await setupShop();
    var p = await addProduct('جبنة', 50, 40, 20);
    var cust = (await ok('POST', '/api/customers', { name: 'محمد عبد الله', phone: '01000000000' })).customer;
    var sale = await sell([{ productId: p.id, unit: 'قطعة', qty: 4, price: 50 }], { method: 'credit', customerId: cust.id, paid: 50 });
    await ok('POST', '/api/customers/' + cust.id + '/pay', { amount: 50, note: 'دفعة' });

    var st = await ok('GET', '/api/customers/' + cust.id + '/statement');
    eq(st.closing, 100, 'رصيد آخر المدة (200 - 50 - 50)');
    eq(st.rows.length, 2, 'عدد حركات كشف الحساب');
    checks.push('كشف الحساب: فاتورة 200، دفعة 50، تحصيل 50 → رصيد 100');

    var html = (await req('GET', '/print/statement/customer/' + cust.id)).data;
    assert(typeof html === 'string' && html.indexOf('كشف حساب') >= 0, 'صفحة كشف الحساب مش ظاهرة');
    assert(html.indexOf('محمد عبد الله') >= 0, 'اسم العميل مش في كشف الحساب');
    assert(html.indexOf(sale.no) >= 0, 'رقم الفاتورة مش في كشف الحساب');
    assert(html.indexOf('100.00') >= 0, 'رصيد آخر المدة مش في كشف الحساب');
    checks.push('كشف الحساب المطبوع فيه الاسم والفواتير والرصيد');

    // المورد
    var sup = (await ok('POST', '/api/suppliers', { name: 'شركة الألبان' })).supplier;
    await ok('POST', '/api/purchases', { supplierId: sup.id, paid: 100, lines: [{ productId: p.id, unit: 'قطعة', qty: 10, cost: 40 }] });
    await ok('POST', '/api/suppliers/' + sup.id + '/pay', { amount: 100 });
    var ss = await ok('GET', '/api/suppliers/' + sup.id + '/statement');
    eq(ss.closing, 200, 'مستحق المورد آخر المدة (400 - 100 - 100)');
    var shtml = (await req('GET', '/print/statement/supplier/' + sup.id)).data;
    assert(typeof shtml === 'string' && shtml.indexOf('شركة الألبان') >= 0, 'كشف حساب المورد مش ظاهر');
    checks.push('كشف حساب المورد شغال برضه');

    // فلتر الفترة: من بكرة → مفيش حركات ورصيد افتتاحي = الرصيد
    var tomorrow = new Date(Date.now() + 86400000);
    var from = tomorrow.toISOString().slice(0, 10);
    var empty = await ok('GET', '/api/customers/' + cust.id + '/statement?from=' + from + '&to=' + from);
    eq(empty.rows.length, 0, 'حركات في فترة مستقبلية');
    eq(empty.opening, 100, 'الرصيد الافتتاحي لفترة مستقبلية');
    eq(empty.closing, 100, 'رصيد آخر المدة لفترة مستقبلية');
    checks.push('فلتر الفترة شغال: الرصيد الافتتاحي = الرصيد');
    return { title: 'كشف حساب العميل والمورد', checks: checks };
  };

  /* ---------- استرجاع كلمة السر ---------- */
  S.recovery = async function () {
    var checks = [];
    var first = await setupShop();
    var code = first.recoveryCode;
    assert(code, 'التسطيب مطلّعش كود استرجاع');

    var noCode = await req('POST', '/api/recover', { password: 'newpass123' });
    eq(noCode.status, 400, 'استرجاع من غير كود');

    var wrong = await req('POST', '/api/recover', { code: 'AAAA-BBBB-CCCC-DDDD', password: 'newpass123' });
    eq(wrong.status, 401, 'كود استرجاع غلط');

    var short = await req('POST', '/api/recover', { code: code, password: '123' });
    eq(short.status, 400, 'كلمة سر قصيرة في الاسترجاع');

    var good = await req('POST', '/api/recover', { code: code.toLowerCase(), password: 'newpass123' });
    assert(good.ok, 'الاسترجاع بالكود الصح فشل: ' + JSON.stringify(good.data));
    assert(good.data.recoveryCode && good.data.recoveryCode !== code, 'الاسترجاع لازم يطلع كود جديد بدل المستخدم');
    checks.push('كود الاسترجاع بيعمل كلمة سر جديدة ويتبدل بكود جديد');

    var oldLogin = await req('POST', '/api/login', { username: 'owner', password: 'pass12345' });
    eq(oldLogin.status, 401, 'الدخول بكلمة السر القديمة');
    var newLogin = await req('POST', '/api/login', { username: 'owner', password: 'newpass123' });
    assert(newLogin.ok, 'الدخول بكلمة السر الجديدة فشل');
    PP.state.csrf = newLogin.data.csrf;
    window.__csrf = newLogin.data.csrf;
    checks.push('كلمة السر القديمة بقت مرفوضة والجديدة شغالة');

    var reused = await req('POST', '/api/recover', { code: code, password: 'another123' });
    eq(reused.status, 401, 'إعادة استخدام نفس كود الاسترجاع');
    checks.push('كود الاسترجاع المستخدم مرفوض تاني');

    var second = await req('POST', '/api/recover', { code: good.data.recoveryCode, password: 'another123' });
    assert(second.ok, 'الكود الجديد مش شغال');
    checks.push('الكود الجديد شغال');
    return { title: 'استرجاع كلمة السر', checks: checks };
  };

  /* ---------- الاستعادة ---------- */
  S.restore = async function () {
    var checks = [];
    await setupShop();
    var p = await addProduct('مكرونة', 18, 12, 30);
    var sale = await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 18 }]);
    var cashier = (await ok('POST', '/api/users', { name: 'كاشير', username: 'cashier1', password: 'cashpass1', pin: '', role: 'cashier', perms: { sales: true, customers: true } })).user;
    assert(cashier.id, 'مستخدم الكاشير ما اتعملش');

    var backupRaw = (await req('GET', '/api/backup/download')).data;
    var backupText = typeof backupRaw === 'string' ? backupRaw : JSON.stringify(backupRaw);
    assert(backupText && backupText.length > 100, 'النسخة الاحتياطية فاضية');
    var backup = JSON.parse(backupText);
    eq(backup.data.sales.length, 1, 'النسخة فيها فاتورة واحدة');
    checks.push('نسخة احتياطية اتنزّلت');

    // نغيّر الحالة بعد النسخة
    var extra = await addProduct('صنف بعد النسخة', 10, 5, 5);
    eq((await ok('GET', '/api/products')).products.length, 2, 'عدد الأصناف بعد الإضافة');

    // استعادة من غير تأكيد بالكتابة
    var noConfirm = await req('POST', '/api/backup/restore', { data: backupText });
    eq(noConfirm.status, 400, 'استعادة من غير كتابة اسم المحل');
    assert(/لازم تكتب/.test(noConfirm.data.error || ''), 'رسالة الخطأ مش بتطلب كتابة اسم المحل: ' + (noConfirm.data.error || ''));
    checks.push('الاستعادة من غير كتابة الاسم مرفوضة');

    var wrongConfirm = await req('POST', '/api/backup/restore', { data: backupText, confirmShopName: 'محل تاني' });
    eq(wrongConfirm.status, 400, 'استعادة باسم محل غلط');
    assert(/مش مطابق/.test(wrongConfirm.data.error || ''), 'رسالة الاسم الغلط مش واضحة: ' + (wrongConfirm.data.error || ''));
    checks.push('اسم محل غلط مرفوض');

    // نسخة فيها فاتورة بتشاور على صنف مش موجود
    var broken = JSON.parse(backupText);
    broken.data.sales[0].lines[0].productId = 'p-does-not-exist';
    var brokenRes = await req('POST', '/api/backup/restore', { data: JSON.stringify(broken), confirmShopName: 'بقالة الاختبار' });
    eq(brokenRes.status, 400, 'استعادة نسخة فيها فاتورة على صنف مش موجود');
    assert((brokenRes.data.error || '').indexOf(sale.no) >= 0, 'رسالة الخطأ مش بتقول أنهي فاتورة');
    eq((await ok('GET', '/api/products')).products.length, 2, 'الاستعادة الفاشلة غيّرت البيانات');
    checks.push('نسخة فيها فاتورة على صنف مش موجود مرفوضة وبتسمي الفاتورة، والبيانات ما اتغيرتش');

    // استعادة سليمة
    var good = await req('POST', '/api/backup/restore', { data: backupText, confirmShopName: 'بقالة الاختبار' });
    assert(good.ok, 'الاستعادة السليمة فشلت: ' + JSON.stringify(good.data));
    var products = (await ok('GET', '/api/products')).products;
    eq(products.length, 1, 'عدد الأصناف بعد الاستعادة');
    assert(!products.some(function (x) { return x.name === 'صنف بعد النسخة'; }), 'الصنف اللي بعد النسخة لسه موجود');
    var sales = await ok('GET', '/api/sales');
    eq(sales.count, 1, 'الفواتير بعد الاستعادة');
    checks.push('الاستعادة رجّعت البيانات للنسخة (صنف واحد وفاتورة واحدة)');

    // المستخدمين الحاليين ما اتستبدلوش
    var users = (await ok('GET', '/api/users')).users;
    assert(users.some(function (u) { return u.username === 'cashier1'; }), 'مستخدم الكاشير ضاع في الاستعادة');
    assert(users.some(function (u) { return u.username === 'owner'; }), 'المالك ضاع في الاستعادة');
    checks.push('المستخدمين الحاليين فضلوا زي ما هم');

    var me = await req('GET', '/api/me');
    assert(me.ok, 'الجلسة اتكسرت بعد الاستعادة');
    checks.push('الجلسة شغالة بعد الاستعادة (مفيش طرد للمستخدم)');

    // الكاشير لسه بيدخل بكلمة سره
    var cashLogin = await req('POST', '/api/login', { username: 'cashier1', password: 'cashpass1' });
    assert(cashLogin.ok, 'الكاشير مش قادر يدخل بعد الاستعادة');
    checks.push('الكاشير بيدخل بكلمة سره بعد الاستعادة');
    return { title: 'الاستعادة بحواجز', checks: checks };
  };

  window.__scenarios = S;
})();

/* ================= الجزء الرابع: الشكل على 412 بكسل، والكمبيوتر ================= */
(function () {
  'use strict';
  var PP = window.PP;
  var S = window.__scenarios;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function assert(c, m) { if (!c) throw new Error(m); }
  function eq(a, b, what) { if (Number(a) !== Number(b)) throw new Error(what + ': متوقع ' + b + ' — طلع ' + a); }
  async function req(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var csrf = (PP.state && PP.state.csrf) || window.__csrf;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('json') >= 0) { try { data = await res.json(); } catch (e) { data = null; } }
    else { try { data = await res.text(); } catch (e) { data = null; } }
    return { status: res.status, ok: res.ok, data: data };
  }
  async function ok(method, url, body) {
    var r = await req(method, url, body);
    if (!r.ok) throw new Error(method + ' ' + url + ' فشل (' + r.status + '): ' + JSON.stringify(r.data));
    return r.data;
  }
  async function setupShop() {
    var r = await req('POST', '/api/setup', { shopName: 'بقالة الاختبار', shopType: 'grocery', ownerName: 'أشرف', username: 'owner', password: 'pass12345', pin: '', printMode: 'screen' });
    if (!r.ok) throw new Error('التسطيب فشل: ' + JSON.stringify(r.data));
    PP.state.csrf = r.data.csrf;
    window.__csrf = r.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    return r.data;
  }
  async function waitFor(fn, ms, what) {
    var until = Date.now() + (ms || 6000);
    while (Date.now() < until) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await sleep(60);
    }
    throw new Error('مستني ' + (what || 'العنصر') + ' وما ظهرش');
  }

  /* ---------- الشكل على تليفون 412 بكسل ---------- */
  S.ui412 = async function () {
    var checks = [];
    await setupShop();
    var r = await ok('POST', '/api/products', { name: 'لبن', baseUnit: 'قطعة', units: [{ name: 'قطعة', factor: 1, price: 35 }], cost: 28, prices: { retail: 35 } });
    await ok('POST', '/api/products/' + r.product.id + '/adjust', { qty: 10, mode: 'add' });

    PP.renderShell();
    location.hash = '#/pos';
    await waitFor(function () { return document.querySelector('.prod-grid'); }, 8000, 'شاشة البيع');
    await sleep(250);

    // الشريط السفلي: عناصر كاملة مش مقصوصة، ومفيش سحب أفقي
    var bar = await waitFor(function () { return document.querySelector('.sidebar'); }, 4000, 'الشريط السفلي');
    var barRect = bar.getBoundingClientRect();
    assert(Math.abs(barRect.bottom - window.innerHeight) < 2, 'الشريط مش ملزوق في آخر الشاشة');
    assert(bar.scrollWidth <= bar.clientWidth + 1, 'الشريط بيسحب أفقي — يعني فيه عناصر مقصوصة (' + bar.scrollWidth + ' > ' + bar.clientWidth + ')');
    checks.push('الشريط السفلي بيدخل كله في 412 بكسل من غير سحب أفقي');

    var items = Array.prototype.slice.call(bar.querySelectorAll('.nav-item'));
    var visible = items.filter(function (it) { return it.getBoundingClientRect().width > 0; });
    eq(visible.length, 5, 'عدد عناصر الشريط الظاهرة (4 شاشات + المزيد)');
    var clipped = [];
    visible.forEach(function (it) {
      var label = it.querySelector('span:last-child');
      var rect = it.getBoundingClientRect();
      if (!label) return;
      if (label.scrollWidth > label.clientWidth + 1) clipped.push(label.textContent.trim());
      if (rect.right > window.innerWidth + 1 || rect.left < -1) clipped.push(label.textContent.trim() + ' (خارج الشاشة)');
      if (label.getBoundingClientRect().width < label.scrollWidth - 1) clipped.push(label.textContent.trim() + ' (مقطوع)');
    });
    assert(!clipped.length, 'عناصر مقصوصة في الشريط السفلي: ' + clipped.join('، '));
    checks.push('الشريط فيه ' + visible.length + ' عناصر ظاهرة باسم كامل: ' + visible.map(function (i) { return i.textContent.trim(); }).join(' · '));

    // «المزيد» بيفتح باقي الشاشات
    var more = bar.querySelector('.nav-more');
    assert(more, 'مفيش زرار «المزيد» في الشريط');
    more.click();
    await sleep(300);
    var sheet = await waitFor(function () { return document.querySelector('.modal-bg .more-grid, .modal-bg'); }, 3000, 'قائمة المزيد');
    var sheetText = sheet.textContent || '';
    ['الصلاحية', 'الإعدادات', 'الجرد'].forEach(function (w) {
      assert(sheetText.indexOf(w) >= 0, 'قائمة «المزيد» مفيهاش «' + w + '»');
    });
    checks.push('«المزيد» بيفتح باقي الشاشات (الصلاحية، الجرد، الإعدادات…)');

    // من «المزيد» نوصل لشاشة الصلاحية
    var target = Array.prototype.slice.call(sheet.querySelectorAll('[data-more-view]')).filter(function (b) { return b.getAttribute('data-more-view') === 'expiry'; })[0];
    assert(target, 'زرار الصلاحية مش في قائمة المزيد');
    target.click();
    await sleep(400);
    var title = document.querySelector('#pageTitle');
    assert(title && title.textContent.trim() === 'الصلاحية', 'شاشة الصلاحية ما اتفتحتش من قائمة المزيد');
    checks.push('الدخول لشاشة الصلاحية من قائمة المزيد شغال');

    // رسالة الفراغ في نص الشاشة
    location.hash = '#/pos';
    await waitFor(function () { return document.querySelector('#q'); }, 6000, 'خانة بحث البيع');
    await sleep(200);
    var input = document.querySelector('#q');
    input.value = 'صنف-مش-موجود-خالص';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    var empty = await waitFor(function () { return document.querySelector('.prod-grid .empty'); }, 4000, 'رسالة مفيش أصناف');
    var grid = document.querySelector('.prod-grid');
    var er = empty.getBoundingClientRect();
    var gr = grid.getBoundingClientRect();
    assert(er.width >= gr.width * 0.8, 'رسالة «مفيش أصناف مطابقة» واقفة في عمود ضيق (' + Math.round(er.width) + ' من ' + Math.round(gr.width) + ')');
    assert(empty.textContent.indexOf('مفيش أصناف') >= 0, 'نص رسالة الفراغ غلط');
    checks.push('رسالة «مفيش أصناف مطابقة» في نص الشاشة بعرض ' + Math.round(er.width) + ' بكسل');

    // مفيش أي عنصر طالع بره الشاشة أفقيًا
    assert(document.documentElement.scrollWidth <= window.innerWidth + 1, 'الصفحة بتسحب أفقي على 412 بكسل');
    checks.push('مفيش سحب أفقي للصفحة على 412 بكسل');

    // رقم النسخة ظاهر في شاشة «عن البرنامج»
    PP.go('settings');
    await waitFor(function () { return document.querySelector('[data-tab="about"]'); }, 6000, 'تاب عن البرنامج');
    document.querySelector('[data-tab="about"]').click();
    var about = await waitFor(function () {
      var el = document.querySelector('#tabBody');
      return el && el.textContent.indexOf('Pengpos') >= 0 ? el : null;
    }, 4000, 'محتوى عن البرنامج');
    assert(about.textContent.indexOf(window.__expectedVersion) >= 0, 'رقم النسخة ' + window.__expectedVersion + ' مش ظاهر في «عن البرنامج»');
    checks.push('رقم النسخة ' + window.__expectedVersion + ' ظاهر في شاشة عن البرنامج');

    // ونفس الرقم على شاشة الدخول
    await req('POST', '/api/logout', {});
    PP.state.user = null;
    PP.showLogin('تم الخروج');
    await sleep(300);
    var loginText = document.querySelector('#app').textContent;
    assert(loginText.indexOf(window.__expectedVersion) >= 0, 'رقم النسخة مش ظاهر على شاشة الدخول');
    checks.push('رقم النسخة ظاهر على شاشة الدخول');

    // نرجع ندخل تاني عشان الصور تتاخد على شاشة البيع
    var back = await req('POST', '/api/login', { username: 'owner', password: 'pass12345' });
    assert(back.ok, 'الدخول التاني فشل');
    PP.state.csrf = back.data.csrf;
    window.__csrf = back.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    PP.renderShell();
    location.hash = '#/pos';
    await waitFor(function () { return document.querySelector('.prod-grid'); }, 8000, 'شاشة البيع بعد الدخول التاني');
    await sleep(200);
    return { title: 'الشكل على 412 بكسل', checks: checks };
  };

  /* ---------- الكمبيوتر ---------- */
  S.desktop = async function () {
    var checks = [];
    await setupShop();
    PP.renderShell();
    location.hash = '#/pos';
    await waitFor(function () { return document.querySelector('.prod-grid'); }, 8000, 'شاشة البيع');
    var bar = document.querySelector('.sidebar');
    var pos = window.getComputedStyle(bar).position;
    assert(pos !== 'fixed', 'على الكمبيوتر القائمة لازم تكون جانبية مش شريط سفلي');
    var items = bar.querySelectorAll('.nav-item');
    assert(items.length >= 10, 'قائمة الكمبيوتر فيها ' + items.length + ' عنصر بس');
    checks.push('على 1280 بكسل: قائمة جانبية كاملة (' + items.length + ' عنصر)');

    var cart = document.querySelector('.cart');
    assert(cart && cart.getBoundingClientRect().width > 0, 'سلة البيع مش ظاهرة على الكمبيوتر');
    var pos2 = window.getComputedStyle(cart).position;
    assert(pos2 !== 'fixed', 'السلة اتحولت لشيت على الكمبيوتر');
    checks.push('السلة في عمودها على الكمبيوتر');

    assert(document.documentElement.scrollWidth <= window.innerWidth + 1, 'الصفحة بتسحب أفقي على الكمبيوتر');
    checks.push('مفيش سحب أفقي');
    return { title: 'الكمبيوتر 1280 بكسل', checks: checks };
  };

  /* ---------- المشغّل ---------- */
  window.__runScenario = async function (name) {
    var fn = window.__scenarios[name];
    if (!fn) return { ok: false, error: 'سيناريو مش معروف: ' + name };
    try {
      var r = await fn();
      return { ok: true, title: (r && r.title) || '', checks: (r && r.checks) || [] };
    } catch (e) {
      return { ok: false, title: '', error: (e && e.message) || String(e) };
    }
  };
  window.__scenarios = S;
})();

/* ================= الجزء الخامس: شاشات جديدة تتنفّذ من الواجهة نفسها ================= */
(function () {
  'use strict';
  var PP = window.PP;
  var S = window.__scenarios;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function assert(c, m) { if (!c) throw new Error(m); }
  function eq(a, b, what) { if (Number(a) !== Number(b)) throw new Error(what + ': متوقع ' + b + ' — طلع ' + a); }
  async function req(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var csrf = (PP.state && PP.state.csrf) || window.__csrf;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('json') >= 0) { try { data = await res.json(); } catch (e) { data = null; } }
    else { try { data = await res.text(); } catch (e) { data = null; } }
    return { status: res.status, ok: res.ok, data: data };
  }
  async function ok(method, url, body) {
    var r = await req(method, url, body);
    if (!r.ok) throw new Error(method + ' ' + url + ' فشل (' + r.status + '): ' + JSON.stringify(r.data));
    return r.data;
  }
  async function waitFor(fn, ms, what) {
    var until = Date.now() + (ms || 6000);
    while (Date.now() < until) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await sleep(60);
    }
    throw new Error('مستني ' + (what || 'العنصر') + ' وما ظهرش');
  }
  function shot(name) {
    return window.__shot ? window.__shot(name) : Promise.resolve();
  }
  function closeModal() {
    var x = document.querySelector('.modal-bg [data-close]');
    if (x) x.click();
  }

  S.uiScreens = async function () {
    var checks = [];

    // 1) شاشة أول تشغيل
    await waitFor(function () { return document.querySelector('#setup'); }, 8000, 'شاشة التسطيب');
    await shot('01-setup');
    checks.push('شاشة التسطيب بتظهر أول مرة');

    // 2) كود الاسترجاع زي ما بيتعرض بعد التسطيب
    var set = await req('POST', '/api/setup', { shopName: 'بقالة النور', shopType: 'grocery', ownerName: 'أشرف', username: 'owner', password: 'pass12345', pin: '', printMode: 'screen' });
    assert(set.ok, 'التسطيب فشل');
    PP.state.csrf = set.data.csrf;
    window.__csrf = set.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    PP.renderShell();
    PP.showRecoveryCode(set.data.recoveryCode, { first: true });
    await waitFor(function () { return document.querySelector('#recCode'); }, 3000, 'شاشة كود الاسترجاع');
    await shot('02-recovery');
    assert(document.querySelector('#recCode').textContent.indexOf(set.data.recoveryCode) >= 0, 'الكود مش ظاهر في الشاشة');
    closeModal();
    checks.push('كود الاسترجاع بيتعرض مرة واحدة مع زرار نسخ وتنزيل');

    // 3) مرتجع مشتريات من شاشة المشتريات
    var p = (await ok('POST', '/api/products', { name: 'كرتونة مياه', baseUnit: 'قطعة', units: [{ name: 'قطعة', factor: 1, price: 25 }], cost: 10, prices: { retail: 25 } })).product;
    await ok('POST', '/api/products/' + p.id + '/adjust', { qty: 20, mode: 'add' });
    var sup = (await ok('POST', '/api/suppliers', { name: 'مورد الجملة' })).supplier;
    await ok('POST', '/api/purchases', { supplierId: sup.id, paid: 0, lines: [{ productId: p.id, unit: 'قطعة', qty: 10, cost: 10 }] });

    location.hash = '#/purchases';
    var pretBtn = await waitFor(function () { return document.querySelector('#view [data-pret]'); }, 8000, 'زرار مرتجع في المشتريات');
    pretBtn.click();
    await waitFor(function () { return document.querySelector('.pretQ'); }, 6000, 'نافذة مرتجع المشتريات');
    await sleep(200);
    await shot('03-purchase-return');
    var qtyInput = document.querySelector('.pretQ');
    assert(qtyInput && qtyInput.getAttribute('max') === '10', 'أقصى كمية في المرتجع مش 10');
    closeModal();
    checks.push('مرتجع المشتريات بيفتح من الشاشة بكمية متبقية 10');

    // 4) كشف حساب مطبوع من شاشة العملاء
    var cust = (await ok('POST', '/api/customers', { name: 'محمد عبد الله', phone: '01000000000' })).customer;
    await ok('POST', '/api/sales', { lines: [{ productId: p.id, unit: 'قطعة', qty: 2, price: 25 }], method: 'credit', customerId: cust.id, paid: 0 });
    location.hash = '#/customers';
    var stBtn = await waitFor(function () { return document.querySelector('#view [data-view]'); }, 8000, 'زرار كشف الحساب');
    stBtn.click();
    await waitFor(function () { return document.querySelector('#stPrint'); }, 6000, 'نافذة كشف الحساب');
    await sleep(200);
    await shot('04-statement');
    var stText = document.querySelector('.modal-bg').textContent;
    assert(stText.indexOf('كشف حساب') >= 0 && stText.indexOf('50.00') >= 0, 'كشف الحساب مش فيه الرصيد');
    closeModal();
    checks.push('كشف الحساب بيفتح من شاشة العميل وفيه الرصيد 50 وزرار طباعة');

    // 5) الاستعادة بحواجز من شاشة النسخ الاحتياطي
    var raw = (await req('GET', '/api/backup/download')).data;
    var backupText = typeof raw === 'string' ? raw : JSON.stringify(raw);
    location.hash = '#/settings';
    await waitFor(function () { return document.querySelector('[data-tab="backup"]'); }, 8000, 'تاب النسخ الاحتياطي');
    document.querySelector('[data-tab="backup"]').click();
    var fileInput = await waitFor(function () { return document.querySelector('#restoreFile'); }, 6000, 'خانة ملف الاستعادة');
    var btn = document.querySelector('#restoreBtn');
    assert(btn.disabled, 'زرار الاستعادة مفعّل قبل اختيار ملف');
    var dt = new DataTransfer();
    dt.items.add(new File([backupText], 'pengpos-backup.json', { type: 'application/json' }));
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    var nameInput = await waitFor(function () { return document.querySelector('#confirmName'); }, 6000, 'خانة تأكيد اسم المحل');
    await sleep(150);
    await shot('05-restore');
    assert(btn.disabled, 'زرار الاستعادة مفعّل قبل كتابة اسم المحل');
    nameInput.value = 'اسم غلط';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    assert(btn.disabled, 'زرار الاستعادة اتفعّل باسم محل غلط');
    nameInput.value = 'بقالة النور';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    assert(!btn.disabled, 'زرار الاستعادة لسه مقفول بعد كتابة الاسم الصح');
    checks.push('الاستعادة: الزرار مقفول لحد ما اسم المحل يتكتب صح');

    // 6) نسيت كلمة السر من شاشة الدخول
    await req('POST', '/api/logout', {});
    PP.state.user = null;
    PP.showLogin('تم الخروج');
    await sleep(200);
    var forgot = await waitFor(function () { return document.querySelector('#forgotBtn'); }, 4000, 'زرار نسيت كلمة السر');
    forgot.click();
    var code = await waitFor(function () { return document.querySelector('#rcCode'); }, 4000, 'خانة كود الاسترجاع');
    code.value = 'AAAA-BBBB-CCCC-DDDD';
    document.querySelector('#rcPass').value = 'newpass123';
    document.querySelector('#rcPass2').value = 'newpass123';
    await shot('06-forgot');
    document.querySelector('#rcGo').click();
    var err = await waitFor(function () {
      var e = document.querySelector('#rcErr .err');
      return e ? e : null;
    }, 6000, 'رسالة كود غلط');
    assert(err.textContent.indexOf('غلط') >= 0, 'رسالة الكود الغلط مش واضحة');
    checks.push('استرجاع كلمة السر من شاشة الدخول بيرفض كود غلط برسالة واضحة');

    // كشف الحساب المطبوع زي ما بيطلع على الورق (نفس الصفحة اللي بتطبع)
    var relog = await req('POST', '/api/login', { username: 'owner', password: 'pass12345' });
    assert(relog.ok, 'الدخول التاني فشل');
    PP.state.csrf = relog.data.csrf;
    window.__csrf = relog.data.csrf;
    var html = (await req('GET', '/print/statement/customer/' + cust.id)).data;
    assert(typeof html === 'string' && html.indexOf('كشف حساب') >= 0, 'صفحة الطباعة مش جاهزة');
    document.open();
    document.write(html);
    document.close();
    await sleep(400);
    await shot('07-statement-print');
    checks.push('صفحة كشف الحساب المطبوعة بتترسم (الخطوط والشكل)');
    return { title: 'شاشات: استرجاع، مرتجع شراء، كشف حساب، استعادة', checks: checks };
  };

  window.__scenarios = S;
})();

/* ================= الجزء السادس: إغلاق اليوم، وقفل اليوم، والتثبيت ================= */
(function () {
  'use strict';
  var PP = window.PP;
  var S = window.__scenarios;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function assert(c, m) { if (!c) throw new Error(m); }
  function eq(a, b, what) { if (Number(a) !== Number(b)) throw new Error(what + ': متوقع ' + b + ' — طلع ' + a); }
  function eqStr(a, b, what) { if (String(a) !== String(b)) throw new Error(what + ': متوقع "' + b + '" — طلع "' + a + '"'); }
  async function req(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var csrf = (PP.state && PP.state.csrf) || window.__csrf;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('json') >= 0) { try { data = await res.json(); } catch (e) { data = null; } }
    else { try { data = await res.text(); } catch (e) { data = null; } }
    return { status: res.status, ok: res.ok, data: data };
  }
  async function ok(method, url, body) {
    var r = await req(method, url, body);
    if (!r.ok) throw new Error(method + ' ' + url + ' فشل (' + r.status + '): ' + JSON.stringify(r.data));
    return r.data;
  }
  async function setupShop() {
    var r = await req('POST', '/api/setup', { shopName: 'بقالة الاختبار', shopType: 'grocery', ownerName: 'أشرف', username: 'owner', password: 'pass12345', pin: '', printMode: 'screen' });
    if (!r.ok) throw new Error('التسطيب فشل: ' + JSON.stringify(r.data));
    PP.state.csrf = r.data.csrf;
    window.__csrf = r.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    return r.data;
  }
  async function addProduct(name, price, cost, stock) {
    var r = await ok('POST', '/api/products', { name: name, baseUnit: 'قطعة', units: [{ name: 'قطعة', factor: 1, price: price }], cost: cost, prices: { retail: price } });
    if (stock) await ok('POST', '/api/products/' + r.product.id + '/adjust', { qty: stock, mode: 'add', note: 'رصيد افتتاحي' });
    return r.product;
  }
  async function sell(lines, over) {
    return (await ok('POST', '/api/sales', Object.assign({ lines: lines, method: 'cash' }, over || {}))).sale;
  }
  async function waitFor(fn, ms, what) {
    var until = Date.now() + (ms || 6000);
    while (Date.now() < until) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await sleep(60);
    }
    throw new Error('مستني ' + (what || 'العنصر') + ' وما ظهرش');
  }

  /* ---------- إغلاق اليوم ---------- */
  S.dayClose = async function () {
    var checks = [];
    await setupShop();
    var p = await addProduct('عصير', 15, 10, 50);

    // فاتورة قبل فتح الوردية، وفاتورة جوه الوردية
    await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 15 }]);          // 30
    var s1 = (await ok('POST', '/api/cash/open', { openingFloat: 50 })).session;
    await sell([{ productId: p.id, unit: 'قطعة', qty: 1, price: 15 }]);          // 15
    await sell([{ productId: p.id, unit: 'قطعة', qty: 2, price: 15 }], { method: 'card' }); // 30 كارت
    await ok('POST', '/api/expenses', { category: 'كهربا', amount: 10 });

    // إغلاق اليوم مرفوض والوردية مفتوحة، وبيسميها
    var refused = await req('POST', '/api/day/close', {});
    eq(refused.status, 400, 'إغلاق اليوم والوردية مفتوحة');
    assert(String(refused.data.error).indexOf(s1.no) >= 0, 'رسالة الرفض مش بتسمي الوردية المفتوحة: ' + JSON.stringify(refused.data));
    checks.push('إغلاق اليوم مرفوض وبيسمي الوردية المفتوحة (' + s1.no + ')');

    var preview = await ok('GET', '/api/day/current');
    eq(preview.totals.salesCount, 3, 'عدد فواتير اليوم في المعاينة');
    eq(preview.totals.salesTotal, 75, 'إجمالي مبيعات اليوم');
    eq(preview.totals.cashSales, 45, 'مبيعات نقدية في اليوم');
    eq(preview.totals.cardSales, 30, 'مبيعات كارت في اليوم');
    eq(preview.totals.expensesTotal, 10, 'مصروفات اليوم');
    assert(preview.close === null, 'فيه إغلاق ليوم لسه ما اتقفلش');
    checks.push('معاينة اليوم: 3 فواتير بـ 75 (45 نقدي + 30 كارت)، مصروفات 10');

    // نقفل الوردية: المتوقع 50 + 15 نقدي (الفاتورة اللي قبل الفتح مش في الدرج) - 10 = 55
    var closedShift = (await ok('POST', '/api/cash/close', { denoms: [{ value: 50, qty: 1 }, { value: 5, qty: 1 }], note: '' })).session;
    eq(closedShift.expected, 55, 'متوقع الوردية');
    eq(closedShift.difference, 0, 'فرق الوردية');
    checks.push('الوردية اتقفلت مطابقة على 55 (الفاتورة اللي قبل الفتح مش في الدرج)');

    var day = (await ok('POST', '/api/day/close', {})).dayClose;
    assert(/^D\d{3,}$/.test(day.no || ''), 'رقم مستند إغلاق اليوم غلط: ' + day.no);
    eqStr(day.status, 'closed', 'حالة إغلاق اليوم');
    eq(day.totals.salesTotal, 75, 'إجمالي مبيعات اليوم المقفول');
    eq(day.totals.salesCount, 3, 'عدد فواتير اليوم المقفول');
    eq(day.totals.returnsTotal, 0, 'مرتجعات اليوم');
    eq(day.totals.expensesTotal, 10, 'مصروفات اليوم المقفول');
    eq(day.totals.openingCash, 50, 'رصيد بداية اليوم');
    eq(day.totals.closingCash, 55, 'المعدود في آخر وردية');
    eq(day.totals.shifts.length, 1, 'ورديات اليوم في المستند');
    eq(day.totals.byMethod.card.sales, 30, 'تقسيم الكارت في مستند اليوم');
    checks.push('مستند إغلاق اليوم ' + day.no + ': 3 فواتير بـ 75، مصروفات 10، بداية 50، إقفال 85');

    // اليوم مقفول: مفيش فاتورة ولا مصروف ولا مرتجع ولا تحصيل ولا جرد
    var sale = await req('POST', '/api/sales', { lines: [{ productId: p.id, unit: 'قطعة', qty: 1, price: 15 }], method: 'cash' });
    eq(sale.status, 400, 'فاتورة في يوم مقفول');
    assert(/مقفول/.test(String(sale.data.error)), 'رسالة قفل اليوم مش واضحة: ' + JSON.stringify(sale.data));
    checks.push('فاتورة جديدة في يوم مقفول مرفوضة برسالة واضحة');

    var saleId = (await ok('GET', '/api/sales')).sales[0].id;
    var ret = await req('POST', '/api/sales/' + saleId + '/return', { lines: [{ index: 0, qty: 1 }] });
    eq(ret.status, 400, 'مرتجع في يوم مقفول');
    var exp = await req('POST', '/api/expenses', { category: 'نقل', amount: 5 });
    eq(exp.status, 400, 'مصروف في يوم مقفول');
    var cust = (await ok('POST', '/api/customers', { name: 'عميل آجل' })).customer;
    var voided = await req('POST', '/api/sales/' + saleId + '/void', {});
    eq(voided.status, 400, 'إلغاء فاتورة في يوم مقفول');
    checks.push('المرتجع والمصروف وإلغاء الفاتورة كلهم مرفوضين في اليوم المقفول');

    var again = await req('POST', '/api/day/close', {});
    eq(again.status, 400, 'إغلاق اليوم مرتين');

    // فتح اليوم: بسبب مكتوب فقط، وللمالك فقط
    var noReason = await req('POST', '/api/day/' + day.id + '/reopen', { reason: '' });
    eq(noReason.status, 400, 'فتح اليوم من غير سبب');
    checks.push('فتح اليوم من غير سبب مرفوض');

    var reopened = (await ok('POST', '/api/day/' + day.id + '/reopen', { reason: 'فاتورة اتنست من الوردية' })).dayClose;
    eqStr(reopened.status, 'reopened', 'حالة اليوم بعد الفتح');
    var audit = await ok('GET', '/api/audit');
    assert(audit.audit.some(function (a) { return a.action === 'day-reopen' && String(a.detail).indexOf('فاتورة اتنست') >= 0; }), 'سبب فتح اليوم مش في سجل التدقيق');
    checks.push('فتح اليوم بيتسجل في سجل التدقيق بالسبب');

    // البيع رجع شغال، والكاشير ما يقدرش يقفل اليوم
    var back = await sell([{ productId: p.id, unit: 'قطعة', qty: 1, price: 15 }]);
    assert(back && back.no, 'البيع ما رجعش بعد فتح اليوم');
    checks.push('بعد فتح اليوم البيع رجع شغال');
    await ok('POST', '/api/users', { name: 'كاشير', username: 'cashier1', password: 'pass12345', pin: '', role: 'cashier' });
    var cashier = (await req('POST', '/api/login', { username: 'cashier1', password: 'pass12345' })).data;
    PP.state.csrf = cashier.csrf;
    window.__csrf = cashier.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    var notOwner = await req('POST', '/api/day/close', {});
    eq(notOwner.status, 403, 'كاشير بيقفل اليوم');
    checks.push('الكاشير ما يقدرش يقفل اليوم — للمالك فقط');
    var admin = (await req('POST', '/api/login', { username: 'owner', password: 'pass12345' })).data;
    PP.state.csrf = admin.csrf;
    window.__csrf = admin.csrf;
    PP.adopt(await ok('GET', '/api/me'));

    // إعادة الإغلاق بتحدّث نفس المستند — مستند واحد لكل يوم
    var day2 = (await ok('POST', '/api/day/close', {})).dayClose;
    eqStr(day2.id, day.id, 'مستند اليوم بعد إعادة الإغلاق');
    eq(day2.totals.salesCount, 4, 'فواتير اليوم بعد إعادة الإغلاق');
    var list = await ok('GET', '/api/day/closes');
    eq(list.dayCloses.filter(function (d) { return d.day === day.day; }).length, 1, 'عدد مستندات اليوم');
    checks.push('إعادة الإغلاق بتحدّث نفس المستند — مستند واحد لليوم');

    // تقرير Z على A4 و80 مم
    var a4 = await (await fetch('/print/day/' + day.id + '?mode=a4')).text();
    ['تقرير إغلاق يوم', day.day, day.no, '90.00', s1.no, 'كهربا', '@page{size:A4'].forEach(function (w) {
      assert(a4.indexOf(w) >= 0, 'تقرير Z على A4 ناقصه «' + w + '»');
    });
    var t80 = await (await fetch('/print/day/' + day.id + '?mode=thermal80')).text();
    ['تقرير إغلاق يوم', day.day, '80mm', '55.00'].forEach(function (w) {
      assert(t80.indexOf(w) >= 0, 'تقرير Z على 80 مم ناقصه «' + w + '»');
    });
    checks.push('تقرير إغلاق اليوم بيتطبع على A4 و80 مم');

    // الشاشة: تبويب إغلاق اليوم بيقرا الأرقام، وبانر القفل في نقطة البيع
    PP.renderShell();
    location.hash = '#/cash';
    await waitFor(function () { return document.querySelector('[data-ctab="day"]'); }, 8000, 'شاشة الوردية');
    document.querySelector('[data-ctab="day"]').click();
    var dayBody = await waitFor(function () {
      var el = document.querySelector('#cashBody');
      return el && el.textContent.indexOf('ورديات اليوم') >= 0 ? el : null;
    }, 5000, 'تبويب إغلاق اليوم');
    var txt = dayBody.textContent;
    assert(txt.indexOf('اليوم مقفول') >= 0, 'شاشة إغلاق اليوم مش بتقول إن اليوم مقفول');
    assert(txt.indexOf('90.00') >= 0, 'شاشة إغلاق اليوم مش بتعرض مبيعات اليوم');
    assert(dayBody.querySelector('[data-zday]'), 'زرار طباعة Z مش موجود في شاشة إغلاق اليوم');
    checks.push('شاشة إغلاق اليوم بتعرض الأرقام وحالة القفل وزرار Z');
    await window.__shot('day-close-412');

    location.hash = '#/pos';
    await waitFor(function () { return document.querySelector('#q'); }, 6000, 'شاشة البيع');
    assert(document.querySelector('#dayLockedMsg'), 'نقطة البيع مش بتقول إن اليوم مقفول');
    checks.push('نقطة البيع بتحذر إن اليوم مقفول');
    return { title: 'إغلاق اليوم والقفل', checks: checks };
  };

  /* ---------- التثبيت على الموبايل ---------- */
  S.install = async function () {
    var checks = [];
    await setupShop();
    var origMatch = window.matchMedia;
    function fakeStandalone(on) {
      window.matchMedia = function (q) {
        if (String(q).indexOf('display-mode: standalone') >= 0) {
          return { matches: !!on, media: q, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {}, removeListener: function () {} };
        }
        return origMatch.call(window, q);
      };
    }

    fakeStandalone(false);
    await req('POST', '/api/logout', {});
    PP.state.user = null;
    PP.showLogin('تم الخروج');
    await sleep(250);
    var btn = document.querySelector('#installBox #installBtn');
    assert(btn, 'زرار التثبيت مش ظاهر على شاشة الدخول');
    eqStr(btn.textContent.trim(), 'ثبّت على الموبايل', 'نص زرار التثبيت');
    checks.push('زرار «ثبّت على الموبايل» ظاهر على شاشة الدخول');

    // متصفح من غير سؤال تثبيت: الزرار بيعرض الخطوات اليدوية
    PP.install._setPrompt(null);
    btn.click();
    await sleep(400);
    var modal = document.querySelector('.modal-bg');
    assert(modal, 'الضغط على الزرار ما فتحش أي حاجة');
    var mtext = modal.textContent || '';
    assert(/إضافة إلى الشاشة الرئيسية|تثبيت التطبيق|تثبيت Pengpos/.test(mtext), 'خطوات التثبيت اليدوية مش ظاهرة: ' + mtext.slice(0, 120));
    checks.push('من غير سؤال المتصفح: بيتعرض خطوات التثبيت اليدوية');
    modal.querySelector('[data-close]').click();
    await sleep(120);

    // ولما المتصفح يبعت سؤال التثبيت، الزرار بيستخدمه هو مش الخطوات
    var prompted = 0;
    PP.install._setPrompt({ prompt: function () { prompted++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    var res = await PP.install.promptInstall();
    eq(prompted, 1, 'عدد مرات نداء سؤال التثبيت');
    assert(res && res.ok, 'قبول التثبيت ما اترجعش نجاح');
    assert(!PP.install.canPrompt(), 'سؤال التثبيت فضل متاح بعد الاستخدام');
    checks.push('لما المتصفح يبعت سؤال التثبيت الزرار بيستخدمه وبيتصرف على القبول');

    // جوه التطبيق المتسطب الزرار ما يظهرش
    fakeStandalone(true);
    PP.showLogin('تم الخروج');
    await sleep(250);
    assert(!document.querySelector('#installBox #installBtn'), 'زرار التثبيت ظاهر وإحنا جوه التطبيق المتسطب');
    checks.push('الزرار مخفي لما البرنامج مفتوح كتطبيق متسطب');

    // وفي الإعدادات برضه ظاهر
    fakeStandalone(false);
    var login = await req('POST', '/api/login', { username: 'owner', password: 'pass12345' });
    assert(login.ok, 'الدخول فشل');
    PP.state.csrf = login.data.csrf;
    window.__csrf = login.data.csrf;
    PP.adopt(await ok('GET', '/api/me'));
    PP.renderShell();
    PP.go('settings');
    await waitFor(function () { return document.querySelector('[data-tab="about"]'); }, 6000, 'تاب عن البرنامج');
    document.querySelector('[data-tab="about"]').click();
    var inSettings = await waitFor(function () { return document.querySelector('#installBox #installBtn'); }, 4000, 'زرار التثبيت في الإعدادات');
    assert(inSettings, 'زرار التثبيت مش في الإعدادات');
    checks.push('الزرار موجود كمان في الإعدادات');

    // المانيفست والأيقونات: أيقونة ناقصة بتمنع التثبيت من غير ما حد ياخد باله
    var mfRes = await fetch('manifest.webmanifest');
    eq(mfRes.status, 200, 'حالة تحميل المانيفست');
    var mf = await mfRes.json();
    assert(mf.display === 'standalone', 'المانيفست مش standalone: ' + mf.display);
    assert(Array.isArray(mf.icons) && mf.icons.length >= 3, 'المانيفست فيه ' + ((mf.icons || []).length) + ' أيقونة بس');
    for (var i = 0; i < mf.icons.length; i++) {
      var ic = mf.icons[i];
      var res = await fetch(ic.src);
      eq(res.status, 200, 'أيقونة ' + ic.src + ' مش موجودة');
      assert((res.headers.get('content-type') || '').indexOf('image/png') >= 0, 'أيقونة ' + ic.src + ' مش PNG');
    }
    checks.push('المانيفست standalone و' + mf.icons.length + ' أيقونات كلها بتحمّل');

    // الـservice worker بيسجل والملفات اللي بيخزنها موجودة
    var swRes = await fetch('sw.js');
    var swTxt = await swRes.text();
    assert(swTxt.indexOf('pengpos-') >= 0, 'ملف الـservice worker مش فيه رقم كاش');
    assert(swTxt.indexOf('js/install.js') >= 0, 'الـservice worker مش بيخزن ملف التثبيت');
    checks.push('الـservice worker بيخزن ملف التثبيت ورقم الكاش موجود');
    window.matchMedia = origMatch;
    return { title: 'التثبيت على الموبايل', checks: checks };
  };
})();
