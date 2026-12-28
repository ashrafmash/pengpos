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
