'use strict';

const { ApiError, requirePerm } = require('../lib/router');
const { id, str, num, r2, categorySubtree, daysToExpiry } = require('../lib/util');
const logic = require('../lib/logic');

function cleanUnits(raw, fallbackName) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const u of list) {
    const name = str(u && u.name, 30);
    if (!name) continue;
    // keep small conversion factors (grams = 0.001) instead of rounding them to zero
    const factor = Math.round(Math.max(0.0001, num(u.factor, 1)) * 10000) / 10000;
    const price = Math.max(0, r2(num(u.price)));
    out.push({ name, factor, price });
  }
  if (!out.length) out.push({ name: fallbackName || 'قطعة', factor: 1, price: 0 });
  return out;
}

function cleanProduct(b, existing) {
  const name = str(b.name, 120);
  if (!name) throw new ApiError(400, 'اكتب اسم الصنف');
  const units = cleanUnits(b.units, str(b.baseUnit, 30) || 'قطعة');
  const baseUnit = units[0].name;
  const p = {
    id: existing ? existing.id : id('p'),
    name,
    sku: str(b.sku, 40),
    barcode: str(b.barcode, 60),
    categoryId: str(b.categoryId, 40) || null,
    baseUnit,
    units,
    price: units[0].price,
    prices: cleanPrices(b.prices, units[0].price, existing),
    cost: r2(num(b.cost)),
    stock: existing ? num(existing.stock) : 0,
    minStock: b.minStock != null && b.minStock !== '' ? r2(num(b.minStock)) : null,
    isService: !!b.isService,
    tracksExpiry: !!b.tracksExpiry,
    active: b.active !== false,
    notes: str(b.notes, 300),
    isComposite: !!b.isComposite,
    recipe: Array.isArray(b.recipe)
      ? b.recipe
          .filter((x) => x && x.productId)
          .map((x) => ({ productId: str(x.productId, 40), qty: Math.max(0, num(x.qty)), unit: str(x.unit, 30) || '' }))
          .filter((x) => x.qty > 0)
      : existing
      ? existing.recipe || []
      : [],
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (p.isComposite) {
    if (!p.recipe.length) throw new ApiError(400, 'الصنف المركّب لازم يكون له وصفة بمكوّن واحد على الأقل');
    if (p.recipe.some((r) => r.productId === p.id)) throw new ApiError(400, 'الصنف مش ممكن يكون مكوّن لنفسه');
  }
  return p;
}

// cost of a composite product = sum(component cost × quantity in base units)
function computeCompositeCost(db, p) {
  let total = 0;
  for (const r of p.recipe || []) {
    const c = db.products.find((x) => x.id === r.productId);
    if (!c) continue;
    const units = c.units && c.units.length ? c.units : [{ name: c.baseUnit, factor: 1 }];
    const u = units.find((x) => x.name === r.unit) || units[0];
    total += num(c.cost) * num(r.qty) * (num(u.factor, 1) || 1);
  }
  return r2(total);
}

function cleanPrices(raw, retailDefault, existing) {
  const prev = (existing && existing.prices) || {};
  const retail = raw && raw.retail != null && raw.retail !== '' ? r2(num(raw.retail)) : r2(num(retailDefault));
  const pick = (id) => {
    if (raw && raw[id] != null && raw[id] !== '') return r2(num(raw[id]));
    if (prev[id] != null) return r2(num(prev[id]));
    return retail;
  };
  return { retail, wholesale: pick('wholesale'), special: pick('special') };
}

function register(r) {
  r.get('/api/products', (ctx) => {
    const q = (ctx.query.get('q') || '').trim().toLowerCase();
    const cat = ctx.query.get('category') || '';
    const includeInactive = ctx.query.get('all') === '1';
    let list = ctx.db.products.filter((p) => includeInactive || p.active !== false);
    if (cat) {
      const ids = categorySubtree(ctx.db.categories, cat);
      list = list.filter((p) => ids.has(p.categoryId));
    }
    if (q) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.barcode || '').includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          p.units.some((u) => (u.barcode || '').includes(q))
      );
    }
    list = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    // the POS warns before selling the last of a batch that has already gone off
    const withExpiry = list.map((p) => {
      if (!p.tracksExpiry) return p;
      const nb = logic.nearestBatch(ctx.db, p.id);
      if (!nb) return p;
      return Object.assign({}, p, { expiryHint: { expiry: nb.expiry, days: daysToExpiry(nb.expiry), batchNo: nb.batchNo } });
    });
    return { products: withExpiry, count: list.length };
  });

  r.get('/api/products/barcode/:code', (ctx) => {
    const code = ctx.params.code;
    const p = ctx.db.products.find((x) => x.barcode === code || x.sku === code || x.units.some((u) => u.barcode === code));
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    return { product: p };
  });

  r.get('/api/products/:id', (ctx) => {
    const p = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    const moves = ctx.db.stockMoves.filter((m) => m.productId === p.id).slice(0, 100);
    return { product: p, moves };
  });

  r.post('/api/products', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const p = cleanProduct(ctx.body || {});
    if (p.barcode && ctx.db.products.some((x) => x.barcode === p.barcode)) throw new ApiError(400, 'الباركود مستخدم في صنف تاني');
    if (p.isComposite) p.cost = computeCompositeCost(ctx.db, p);
    ctx.db.products.push(p);
    if (num(p.stock) !== 0) logic.stockMove(ctx.db, p, 0, 'create', '', 'رصيد افتتاحي', ctx.user);
    ctx.store.audit(ctx.user, 'product-add', p.name);
    ctx.store.save();
    return { product: p };
  });

  r.put('/api/products/:id', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const existing = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!existing) throw new ApiError(404, 'الصنف غير موجود');
    const p = cleanProduct(ctx.body || {}, existing);
    if (p.barcode && ctx.db.products.some((x) => x.id !== p.id && x.barcode === p.barcode)) {
      throw new ApiError(400, 'الباركود مستخدم في صنف تاني');
    }
    Object.assign(existing, p);
    if (existing.isComposite) existing.cost = computeCompositeCost(ctx.db, existing);
    ctx.store.audit(ctx.user, 'product-edit', existing.name);
    ctx.store.save();
    return { product: existing };
  });

  r.del('/api/products/:id', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const p = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    p.active = false;
    ctx.store.audit(ctx.user, 'product-disable', p.name);
    ctx.store.save();
    return { ok: true };
  });

  r.post('/api/products/:id/adjust', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const p = ctx.db.products.find((x) => x.id === ctx.params.id);
    if (!p) throw new ApiError(404, 'الصنف غير موجود');
    const b = ctx.body || {};
    const q = r2(num(b.qty));
    if (!q) throw new ApiError(400, 'اكتب كمية');
    const mode = b.mode === 'set' ? 'set' : 'add';
    const delta = mode === 'set' ? r2(q - num(p.stock)) : q;
    if (delta === 0) return { product: p };
    if (delta < 0) logic.assertStock(ctx.db, p, delta);
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expiry || '')) ? String(b.expiry) : null;
    const batch = delta > 0 && (b.batchNo || expiry) ? { batch: { qty: delta, cost: p.cost, batchNo: str(b.batchNo, 40), expiry } } : null;
    logic.stockMove(ctx.db, p, delta, 'adjust', '', str(b.note, 200) || 'تسوية مخزون', ctx.user, batch);
    ctx.store.audit(ctx.user, 'stock-adjust', `${p.name}: ${delta}`);
    ctx.store.save();
    return { product: p };
  });

  // categories
  r.get('/api/categories', (ctx) => ({ categories: ctx.db.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)) }));

  r.post('/api/categories', (ctx) => {
    requirePerm(ctx, 'products');
    const name = str((ctx.body || {}).name, 60);
    if (!name) throw new ApiError(400, 'اكتب اسم التصنيف');
    const parentId = str((ctx.body || {}).parentId, 40) || null;
    if (parentId) {
      const parent = ctx.db.categories.find((x) => x.id === parentId);
      if (!parent) throw new ApiError(404, 'التصنيف الأب غير موجود');
      if (parent.parentId) throw new ApiError(400, 'أقصى مستوى فرعي واحد تحت التصنيف الرئيسي');
    }
    const c = { id: id('c'), name, parentId, sort: ctx.db.categories.length + 1, active: true };
    ctx.db.categories.push(c);
    ctx.store.save();
    return { category: c };
  });

  r.put('/api/categories/:id', (ctx) => {
    requirePerm(ctx, 'products');
    const c = ctx.db.categories.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'التصنيف غير موجود');
    const name = str((ctx.body || {}).name, 60);
    if (name) c.name = name;
    const b = ctx.body || {};
    if (b.parentId !== undefined) {
      const parentId = str(b.parentId, 40) || null;
      if (parentId === c.id) throw new ApiError(400, 'التصنيف مش ممكن يكون تحت نفسه');
      if (parentId) {
        const parent = ctx.db.categories.find((x) => x.id === parentId);
        if (!parent) throw new ApiError(404, 'التصنيف الأب غير موجود');
        if (parent.parentId) throw new ApiError(400, 'أقصى مستوى فرعي واحد');
        if (ctx.db.categories.some((x) => x.parentId === c.id)) throw new ApiError(400, 'التصنيف ده عليه تصنيفات فرعية، انقلها الأول');
      }
      c.parentId = parentId;
    }
    ctx.store.save();
    return { category: c };
  });

  r.del('/api/categories/:id', (ctx) => {
    requirePerm(ctx, 'products');
    const c = ctx.db.categories.find((x) => x.id === ctx.params.id);
    if (!c) throw new ApiError(404, 'التصنيف غير موجود');
    if (ctx.db.products.some((p) => p.categoryId === c.id)) throw new ApiError(400, 'فيه أصناف في التصنيف ده');
    if (ctx.db.categories.some((x) => x.parentId === c.id)) throw new ApiError(400, 'فيه تصنيفات فرعية تحته. انقلها أو امسحها الأول');
    ctx.db.categories = ctx.db.categories.filter((x) => x.id !== c.id);
    ctx.store.save();
    return { ok: true };
  });
}

module.exports = { register };
