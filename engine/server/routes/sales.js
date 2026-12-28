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
