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
