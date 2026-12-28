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
