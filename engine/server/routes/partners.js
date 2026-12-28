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
