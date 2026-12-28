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
