'use strict';

const { ApiError } = require('./router');
const { r2, num, id, nowISO, daysToExpiry, localDay } = require('./util');
const shoptypes = require('../shoptypes');

function modulesOf(db) {
  const t = shoptypes.get(db.settings.shopType);
  return t ? t.modules : {};
}

// ---------- lookups ----------

function byId(list, pid) {
  return list.find((x) => x.id === pid) || null;
}

function productOr404(db, pid) {
  const p = byId(db.products, pid);
  if (!p) throw new ApiError(404, 'الصنف غير موجود');
  return p;
}

function unitOf(product, unitName) {
  const units = product.units && product.units.length ? product.units : [{ name: product.baseUnit || 'قطعة', factor: 1, price: product.price || 0 }];
  const u = units.find((x) => x.name === unitName) || units[0];
  const f = num(u.factor);
  return { name: u.name, factor: f > 0 ? f : 1, price: r2(u.price) };
}

function listPrice(product, listId) {
  const prices = product.prices || {};
  const retail = num(prices.retail != null ? prices.retail : product.price);
  if (listId && listId !== 'retail' && prices[listId] != null && num(prices[listId]) > 0) return num(prices[listId]);
  return retail;
}

function priceFor(product, unitName, listId) {
  const u = unitOf(product, unitName);
  const base = listPrice(product, listId || 'retail');
  const retail = listPrice(product, 'retail');
  if (!retail || retail <= 0 || base === retail) return r2(u.price);
  return r2((u.price * base) / retail);
}

function listOf(db, listId) {
  const lists = db.settings.priceLists || [];
  return lists.find((l) => l.id === listId) || lists[0] || { id: 'retail', name: 'قطاعي' };
}

function currentSession(db) {
  return db.cashSessions.find((s) => !s.closedAt) || null;
}


// ---------- composite products ----------

function unitFactorOf(product, unitName) {
  const u = unitOf(product, unitName);
  return num(u.factor, 1) || 1;
}

// Expands a composite product into its raw components (one nesting level allowed).
function expandComponents(db, product, qty, depth) {
  depth = depth || 0;
  if (depth > 3) throw new ApiError(400, 'الوصفة فيها تداخل زيادة: ' + product.name);
  const out = [];
  const recipe = Array.isArray(product.recipe) ? product.recipe : [];
  if (!recipe.length) throw new ApiError(400, 'الصنف المركّب ملوش وصفة: ' + product.name);
  for (const r of recipe) {
    const c = byId(db.products, r.productId);
    if (!c) continue;
    const baseQty = r2(num(r.qty) * unitFactorOf(c, r.unit) * qty);
    if (c.isComposite) {
      for (const sub of expandComponents(db, c, baseQty, depth + 1)) {
        const ex = out.find((x) => x.productId === sub.productId);
        if (ex) ex.baseQty = r2(ex.baseQty + sub.baseQty);
        else out.push(sub);
      }
    } else {
      const ex = out.find((x) => x.productId === c.id);
      if (ex) ex.baseQty = r2(ex.baseQty + baseQty);
      else out.push({ productId: c.id, name: c.name, baseQty });
    }
  }
  return out;
}

function compositeCost(db, product) {
  try {
    const comps = expandComponents(db, product, 1, 0);
    return r2(comps.reduce((sum, c) => {
      const p = byId(db.products, c.productId);
      return sum + num(p && p.cost) * c.baseQty;
    }, 0));
  } catch (e) {
    return 0;
  }
}

function assertComponents(db, product, qty) {
  const comps = expandComponents(db, product, qty, 0);
  for (const c of comps) {
    const p = byId(db.products, c.productId);
    if (!p) continue;
    if (db.settings.allowNegativeStock) continue;
    if (r2(num(p.stock) - c.baseQty) < 0) {
      throw new ApiError(400, 'المكوّن غير كافي: ' + p.name + ' (المتاح ' + num(p.stock) + ' ' + p.baseUnit + ' — محتاج ' + c.baseQty + ')');
    }
  }
  return comps;
}

// ---------- stock ----------

// ---------- batches / expiry ----------
// A batch is one delivery of one product with its own expiry date and its own
// remaining quantity. The product's own stock stays the single truth for how
// much is on the shelf; batches are the sub-ledger that says which of it goes
// off first. Sum(batches) can be less than stock only for products that do not
// track expiry, and the expiry screen shows any difference as "without a date".

function batchList(db, productId) {
  return (db.batches || []).filter((b) => b.productId === productId && num(b.qty) > 0);
}

// nearest expiry first; a batch with no date goes last
function fefoSort(a, b) {
  const ea = a.expiry || '9999-12-31';
  const eb = b.expiry || '9999-12-31';
  if (ea !== eb) return ea < eb ? -1 : 1;
  return String(a.receivedAt || '') < String(b.receivedAt || '') ? -1 : 1;
}

function addBatch(db, product, b, user) {
  if (!Array.isArray(db.batches)) db.batches = [];
  if (!(num(b.qty) > 0)) return null;
  const rec = {
    id: id('b'),
    productId: product.id,
    productName: product.name,
    batchNo: String(b.batchNo == null ? '' : b.batchNo).trim().slice(0, 40),
    expiry: b.expiry || null,
    qty: r2(num(b.qty)),
    cost: r2(num(b.cost, product.cost)),
    receivedAt: nowISO(),
    ref: b.ref || '',
    note: String(b.note || '').slice(0, 200),
    userId: user ? user.id : null,
  };
  db.batches.unshift(rec);
  return rec;
}

// takes qtyBase out of the batches, nearest expiry first; returns what it took
function consumeBatches(db, product, qtyBase, filter) {
  let need = r2(num(qtyBase));
  const taken = [];
  if (!(need > 0)) return taken;
  let list = batchList(db, product.id).sort(fefoSort);
  if (typeof filter === 'function') {
    const first = list.filter(filter);
    const rest = list.filter((b) => !filter(b));
    list = first.concat(rest);
  }
  for (const b of list) {
    if (need <= 0) break;
    const take = Math.min(num(b.qty), need);
    if (!(take > 0)) continue;
    b.qty = r2(num(b.qty) - take);
    need = r2(need - take);
    taken.push({ batchId: b.id, batchNo: b.batchNo, expiry: b.expiry, qty: r2(take), cost: r2(num(b.cost)) });
  }
  return taken;
}

function restoreBatch(db, product, alloc, ref, user) {
  const b = (db.batches || []).find((x) => x.id === alloc.batchId);
  if (b) {
    b.qty = r2(num(b.qty) + num(alloc.qty));
    return b;
  }
  return addBatch(db, product, { qty: alloc.qty, cost: alloc.cost, batchNo: alloc.batchNo, expiry: alloc.expiry, ref: ref, note: 'مرتجع' }, user);
}

function batchTotal(db, productId) {
  return r2(batchList(db, productId).reduce((s, b) => s + num(b.qty), 0));
}

function nearestBatch(db, productId) {
  return batchList(db, productId).sort(fefoSort)[0] || null;
}

function tracksExpiry(db, product) {
  return !!product.tracksExpiry || batchList(db, product.id).length > 0;
}

// Every stock change goes through here, so the batch ledger can never drift
// away from the stock: a sale takes the nearest expiry first, a delivery adds
// its own batch, and anything that arrives without a date is kept as a batch
// with no date instead of being quietly lost.
function stockMove(db, product, qtyBase, type, ref, note, user, opts) {
  const before = num(product.stock);
  const after = r2(before + qtyBase);
  product.stock = after;
  const o = opts || {};
  const move = {
    id: id('m'),
    at: nowISO(),
    productId: product.id,
    productName: product.name,
    qty: r2(qtyBase),
    before: r2(before),
    after,
    type,
    ref: ref || '',
    note: note || '',
    userId: user ? user.id : null,
  };
  const q = r2(num(qtyBase));
  if (q < 0 && tracksExpiry(db, product)) {
    move.batches = consumeBatches(db, product, -q, o.batchFilter);
    if (move.batches.length) {
      move.batchNo = move.batches[0].batchNo;
      move.expiry = move.batches[0].expiry;
    }
  } else if (q > 0 && o.batch) {
    const b = addBatch(db, product, Object.assign({ ref: ref || '', cost: product.cost }, o.batch), user);
    if (b) {
      move.batchId = b.id;
      move.batchNo = b.batchNo;
      move.expiry = b.expiry;
    }
  } else if (q > 0 && o.restore) {
    for (const a of o.restore) restoreBatch(db, product, a, ref, user);
    if (o.restore.length) {
      move.batchNo = o.restore[0].batchNo;
      move.expiry = o.restore[0].expiry;
    }
  } else if (q > 0 && product.tracksExpiry) {
    // opening stock, production output, a stocktake increase: it is real stock
    // but nobody said when it expires, so it sits in a batch with no date
    const b = addBatch(db, product, { qty: q, cost: product.cost, batchNo: '', expiry: null, ref: ref || '', note: o.note || 'بدون تاريخ صلاحية' }, user);
    if (b) move.batchId = b.id;
  }
  db.stockMoves.unshift(move);
  if (db.stockMoves.length > 20000) db.stockMoves.length = 20000;
  return move;
}

function assertStock(db, product, qtyBase) {
  if (product.isService) return;
  if (db.settings.allowNegativeStock) return;
  if (r2(num(product.stock) + qtyBase) < 0) {
    throw new ApiError(400, `الكمية غير متاحة في المخزون: ${product.name} (المتاح ${product.stock})`);
  }
}

// ---------- sales ----------

function normalizeLines(db, rawLines, tier, user) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw new ApiError(400, 'الفاتورة فاضية');
  const lines = [];
  for (const raw of rawLines) {
    const p = productOr404(db, raw.productId);
    const u = unitOf(p, raw.unit);
    const q = num(raw.qty);
    if (q <= 0) throw new ApiError(400, `الكمية لازم تكون أكبر من صفر: ${p.name}`);
    let price = raw.price != null && raw.price !== '' ? r2(num(raw.price)) : priceFor(p, u.name, tier);
    if (price < 0) throw new ApiError(400, 'السعر لا يكون سالب');
    const lineDiscount = Math.max(0, r2(num(raw.discount)));
    const gross = r2(q * price);
    if (lineDiscount > gross) throw new ApiError(400, `الخصم أكبر من قيمة الصنف: ${p.name}`);
    const isComposite = !!p.isComposite;
    const comps = isComposite ? assertComponents(db, p, q) : null;
    lines.push({
      productId: p.id,
      name: p.name,
      unit: u.name,
      factor: u.factor,
      qty: q,
      baseQty: r2(q * u.factor),
      price,
      listPrice: priceFor(p, u.name, tier),
      discount: lineDiscount,
      cost: isComposite ? compositeCost(db, p) : r2(p.cost || 0),
      total: r2(gross - lineDiscount),
      isService: !!p.isService,
      isComposite,
      components: comps,
    });
  }
  return lines;
}

function saleTotals(db, lines, discountType, discountValue, taxEnabled) {
  const subtotal = r2(lines.reduce((s, l) => s + l.total, 0));
  let discount = 0;
  const dv = Math.max(0, num(discountValue));
  if (discountType === 'percent') discount = r2((subtotal * Math.min(dv, 100)) / 100);
  else discount = Math.min(r2(dv), subtotal);
  const net = r2(subtotal - discount);
  const useTax = taxEnabled != null ? !!taxEnabled : !!db.settings.taxEnabled;
  const tax = useTax ? r2((net * num(db.settings.taxRate)) / (100 + num(db.settings.taxRate))) : 0;
  return { subtotal, discount, tax, total: net };
}

// dir = -1 when goods leave the shop (sale), +1 when they come back (return).
function applySaleStock(db, sale, dir, user) {
  for (const l of sale.lines) {
    if (l.isService) continue;
    if (l.isComposite) {
      // a composite product has no stock of its own: the components move instead
      const comps = l.components && l.components.length ? l.components : expandComponents(db, byId(db.products, l.productId) || { recipe: [], name: l.name }, l.qty, 0);
      for (const c of comps) {
        const cp = byId(db.products, c.productId);
        if (!cp) continue;
        const delta = r2(dir * c.baseQty);
        if (delta < 0) assertStock(db, cp, delta);
        stockMove(db, cp, delta, dir < 0 ? 'sale-component' : 'return-component', sale.no, l.name, user);
      }
      continue;
    }
    const p = byId(db.products, l.productId);
    if (!p) continue;
    const delta = r2(dir * l.baseQty);
    if (delta < 0) assertStock(db, p, delta);
    const back = dir > 0 && Array.isArray(l.batches) && l.batches.length ? { restore: l.batches } : null;
    const mv = stockMove(db, p, delta, dir < 0 ? 'sale' : 'return', sale.no, '', user, back);
    // what went out, batch by batch, stays on the invoice line so the receipt
    // and a later return both know which delivery it came from
    if (mv && mv.batches && mv.batches.length) l.batches = mv.batches;
  }
}

function createSale(db, user, payload) {
  const list = listOf(db, payload.priceList || payload.tier || 'retail');
  const tier = list.id;
  const lines = normalizeLines(db, payload.lines, tier, user);
  const { subtotal, discount, tax, total } = saleTotals(db, lines, payload.discountType, payload.discountValue, payload.taxEnabled);

  let method = payload.method === 'credit' ? 'credit' : 'cash';
  let customer = null;
  if (payload.customerId) {
    customer = byId(db.customers, payload.customerId);
    if (!customer) throw new ApiError(404, 'العميل غير موجود');
  }
  if (method === 'credit') {
    if (!modulesOf(db).credit) throw new ApiError(400, 'البيع بالأجل غير مفعّل لهذا النوع من المحلات');
    if (!customer) throw new ApiError(400, 'لازم تختار عميل للبيع بالأجل');
  }

  // A cashier may not discount beyond the shop limit.
  const hasDiscount = discount > 0 || lines.some((l) => l.discount > 0);
  if (hasDiscount && user.role !== 'owner' && !(user.perms && user.perms.discounts)) {
    throw new ApiError(403, 'مالكش صلاحية الخصم');
  }
  if (hasDiscount && user.role !== 'owner' && db.settings.cashierCanDiscount === false) {
    throw new ApiError(403, 'الخصم غير مسموح للكاشير');
  }
  if (user.role !== 'owner') {
    const pct = subtotal > 0 ? (discount / subtotal) * 100 : 0;
    if (pct > num(db.settings.maxDiscountPercent, 100)) throw new ApiError(403, `أقصى خصم مسموح ${db.settings.maxDiscountPercent}%`);
  }

  let paid = payload.paid != null && payload.paid !== '' ? r2(num(payload.paid)) : total;
  if (method === 'cash') paid = Math.max(paid, 0);
  if (method === 'credit') paid = Math.min(paid, total);
  const due = method === 'credit' ? r2(total - paid) : 0;

  const sess = currentSession(db);
  const sale = {
    id: id('s'),
    no: db.noSeq('sale', 'S'),
    type: 'sale',
    status: 'completed',
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : '',
    tier,
    priceList: tier,
    priceListName: list.name,
    lines,
    subtotal,
    discount,
    discountType: payload.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: num(payload.discountValue),
    tax,
    total,
    paid: method === 'credit' ? paid : total,
    due,
    method,
    note: String(payload.note || '').slice(0, 300),
    sessionId: sess ? sess.id : null,
    returnOf: null,
  };
  applySaleStock(db, sale, -1, user);
  db.sales.unshift(sale);

  if (method === 'credit' && customer) customer.balance = r2(num(customer.balance) + due);
  db.logAudit(user, 'sale', `${sale.no} - ${sale.total}`);
  return sale;
}

function holdSale(db, user, payload) {
  const list = listOf(db, payload.priceList || payload.tier || 'retail');
  const lines = normalizeLines(db, payload.lines, list.id, user);
  const { subtotal, discount, tax, total } = saleTotals(db, lines, payload.discountType, payload.discountValue, payload.taxEnabled);
  const customer = payload.customerId ? byId(db.customers, payload.customerId) : null;
  const sale = {
    id: id('s'),
    no: db.noSeq('sale', 'S'),
    type: 'sale',
    status: 'held',
    at: nowISO(),
    heldAt: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : '',
    tier: list.id,
    priceList: list.id,
    priceListName: list.name,
    lines,
    subtotal,
    discount,
    discountType: payload.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: num(payload.discountValue),
    tax,
    total,
    paid: 0,
    due: 0,
    method: null,
    note: String(payload.note || '').slice(0, 300),
    sessionId: null,
    returnOf: null,
  };
  db.sales.unshift(sale);
  return sale;
}

function completeHeld(db, user, saleId, payload) {
  const sale = byId(db.sales, saleId);
  if (!sale || sale.status !== 'held') throw new ApiError(404, 'الفاتورة المعلّقة غير موجودة');
  const lines = normalizeLines(db, payload.lines || sale.lines.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, price: l.price, discount: l.discount })), sale.priceList || sale.tier, user);
  const { subtotal, discount, tax, total } = saleTotals(db, lines, payload.discountType, payload.discountValue, payload.taxEnabled);
  const method = payload.method === 'credit' ? 'credit' : 'cash';
  let customer = payload.customerId ? byId(db.customers, payload.customerId) : sale.customerId ? byId(db.customers, sale.customerId) : null;
  if (method === 'credit' && !customer) throw new ApiError(400, 'لازم تختار عميل للبيع بالأجل');
  const paid = method === 'credit' ? r2(num(payload.paid, total)) : total;
  const due = method === 'credit' ? r2(total - paid) : 0;

  sale.lines = lines;
  sale.subtotal = subtotal;
  sale.discount = discount;
  sale.tax = tax;
  sale.total = total;
  sale.method = method;
  sale.paid = method === 'credit' ? paid : total;
  sale.due = due;
  sale.status = 'completed';
  sale.at = nowISO();
  sale.customerId = customer ? customer.id : null;
  sale.customerName = customer ? customer.name : '';
  sale.sessionId = currentSession(db) ? currentSession(db).id : null;
  sale.userId = user.id;
  sale.userName = user.name;
  applySaleStock(db, sale, -1, user);
  if (method === 'credit' && customer) customer.balance = r2(num(customer.balance) + due);
  db.logAudit(user, 'sale-resume', `${sale.no} - ${sale.total}`);
  return sale;
}

// كم اتارجع قبل كده من نفس سطر الفاتورة: المرتجع ميزيدش عن الأصل
function returnedQty(db, saleId, index, line) {
  let n = 0;
  for (const r of db.sales) {
    if (r.returnOf !== saleId || r.type !== 'return' || r.status !== 'completed') continue;
    for (const l of r.lines || []) {
      const idx = l.lineIndex != null ? l.lineIndex : l.productId === line.productId ? index : -1;
      if (idx === index) n += num(l.qty);
    }
  }
  return r2(n);
}

function remainingQty(db, sale, index) {
  const line = sale.lines[index];
  if (!line) return 0;
  return r2(num(line.qty) - returnedQty(db, sale.id, index, line));
}

function returnSale(db, user, saleId, payload) {
  const orig = byId(db.sales, saleId);
  if (!orig || orig.status !== 'completed' || orig.type !== 'sale') throw new ApiError(404, 'الفاتورة غير موجودة');
  const wanted = Array.isArray(payload.lines) && payload.lines.length
    ? payload.lines
    : orig.lines.map((l, i) => ({ index: i, qty: remainingQty(db, orig, i) }));
  const lines = [];
  for (const w of wanted) {
    const i = Number(w.index);
    const src = orig.lines[i];
    if (!src) continue;
    const remaining = remainingQty(db, orig, i);
    if (remaining <= 0) continue;
    const q = Math.min(num(w.qty), remaining);
    if (q <= 0) continue;
    const unitPrice = src.qty > 0 ? src.total / src.qty : 0;
    const srcProduct = byId(db.products, src.productId);
    const share = src.qty > 0 ? q / src.qty : 0;
    let left = q;
    const backBatches = [];
    for (const a of src.batches || []) {
      if (left <= 0) break;
      const take = r2(Math.min(left, num(a.qty) * share));
      if (!(take > 0)) continue;
      backBatches.push({ batchId: a.batchId, batchNo: a.batchNo, expiry: a.expiry, qty: take, cost: a.cost });
      left = r2(left - take);
    }
    if (left > 0 && backBatches.length) backBatches[backBatches.length - 1].qty = r2(backBatches[backBatches.length - 1].qty + left);
    lines.push({
      lineIndex: i,
      productId: src.productId,
      name: src.name,
      unit: src.unit,
      factor: src.factor,
      qty: q,
      baseQty: r2(q * src.factor),
      price: src.price,
      listPrice: src.price,
      discount: r2(src.discount * (q / src.qty)),
      cost: src.cost,
      total: r2(unitPrice * q),
      isService: src.isService,
      isComposite: !!src.isComposite,
      components: src.isComposite && srcProduct ? expandComponents(db, srcProduct, q, 0) : null,
      batches: backBatches,
    });
  }
  if (!lines.length) throw new ApiError(400, 'مفيش كميات للاسترجاع — الكميات دي اتارجعت قبل كده');
  const subtotal = r2(lines.reduce((s, l) => s + l.total, 0));
  const total = subtotal;
  const ret = {
    id: id('s'),
    no: db.noSeq('sale', 'S'),
    type: 'return',
    status: 'completed',
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: orig.customerId,
    customerName: orig.customerName,
    tier: orig.tier,
    lines,
    subtotal,
    discount: 0,
    discountType: 'amount',
    discountValue: 0,
    tax: 0,
    total,
    paid: total,
    due: 0,
    method: orig.method === 'credit' ? 'credit' : 'cash',
    note: String(payload.note || 'استرجاع').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
    returnOf: orig.id,
    returnOfNo: orig.no,
  };
  applySaleStock(db, ret, +1, user);
  for (const l of ret.lines) {
    const p = byId(db.products, l.productId);
    if (!p || p.isService || p.isComposite) continue;
    const qty = num(p.stock);
    const backQty = num(l.baseQty);
    if (backQty > 0 && qty > 0) {
      const oldCost = num(p.cost);
      const restCost = r2((qty * oldCost - backQty * oldCost + backQty * num(l.cost)) / qty);
      p.cost = Number.isFinite(restCost) && restCost >= 0 ? restCost : oldCost;
    }
  }
  db.sales.unshift(ret);
  if (orig.method === 'credit' && orig.customerId) {
    const c = byId(db.customers, orig.customerId);
    if (c) c.balance = r2(num(c.balance) - total);
  }
  db.logAudit(user, 'return', `${orig.no} → ${ret.no} - ${total}`);
  return ret;
}

function voidSale(db, user, saleId) {
  const sale = byId(db.sales, saleId);
  if (!sale) throw new ApiError(404, 'الفاتورة غير موجودة');
  if (sale.status === 'voided') throw new ApiError(400, 'الفاتورة ملغية بالفعل');
  if (sale.status === 'held') {
    sale.status = 'voided';
    db.logAudit(user, 'hold-cancel', sale.no);
    return sale;
  }
  applySaleStock(db, sale, +1, user);
  if (sale.method === 'credit' && sale.customerId) {
    const c = byId(db.customers, sale.customerId);
    if (c) c.balance = r2(num(c.balance) - num(sale.due));
  }
  sale.status = 'voided';
  sale.voidedAt = nowISO();
  db.logAudit(user, 'sale-void', sale.no);
  return sale;
}

// ---------- purchases ----------

function createPurchase(db, user, payload) {
  const supplier = payload.supplierId ? byId(db.suppliers, payload.supplierId) : null;
  if (!Array.isArray(payload.lines) || !payload.lines.length) throw new ApiError(400, 'أمر الشراء فاضي');
  const lines = payload.lines.map((raw) => {
    const p = productOr404(db, raw.productId);
    const u = unitOf(p, raw.unit);
    const q = num(raw.qty);
    if (q <= 0) throw new ApiError(400, `الكمية غلط: ${p.name}`);
    const cost = r2(num(raw.cost));
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.expiry || '')) ? String(raw.expiry) : null;
    return {
      productId: p.id,
      name: p.name,
      unit: u.name,
      factor: u.factor,
      qty: q,
      baseQty: r2(q * u.factor),
      cost,
      total: r2(q * cost),
      batchNo: String(raw.batchNo == null ? '' : raw.batchNo).trim().slice(0, 40),
      expiry,
    };
  });
  const total = r2(lines.reduce((s, l) => s + l.total, 0));
  const paid = Math.min(r2(num(payload.paid, total)), total);
  const due = r2(total - paid);
  const purchase = {
    id: id('p'),
    no: db.noSeq('purchase', 'P'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    supplierId: supplier ? supplier.id : null,
    supplierName: supplier ? supplier.name : String(payload.supplierName || ''),
    lines,
    total,
    paid,
    due,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  for (const l of lines) {
    const p = byId(db.products, l.productId);
    if (!p) continue;
    const batch = p.tracksExpiry || l.expiry || l.batchNo ? { qty: l.baseQty, cost: l.cost, batchNo: l.batchNo, expiry: l.expiry } : null;
    stockMove(db, p, l.baseQty, 'purchase', purchase.no, '', user, batch ? { batch } : null);
    // moving average cost per base unit
    if (!p.isService && l.baseQty > 0) {
      const oldQty = Math.max(0, num(p.stock) - l.baseQty);
      const oldCost = num(p.cost);
      const newCost = (oldQty * oldCost + l.total) / Math.max(1e-9, oldQty + l.baseQty);
      p.cost = r2(newCost);
    }
  }
  if (supplier && due > 0) supplier.balance = r2(num(supplier.balance) + due);
  db.purchases.unshift(purchase);
  db.logAudit(user, 'purchase', `${purchase.no} - ${total}`);
  return purchase;
}

// ---------- purchase returns ----------
// كم اتارجع قبل كده من سطر أمر الشراء
function returnedPurchaseQty(db, purchaseId, index) {
  let n = 0;
  for (const r of db.purchaseReturns || []) {
    if (r.purchaseId !== purchaseId) continue;
    for (const l of r.lines || []) {
      const idx = l.lineIndex != null ? l.lineIndex : index;
      if (idx === index) n += num(l.qty);
    }
  }
  return r2(n);
}

function remainingPurchaseQty(db, purchase, index) {
  const line = purchase.lines[index];
  if (!line) return 0;
  return r2(num(line.qty) - returnedPurchaseQty(db, purchase.id, index));
}

// مرتجع مشتريات: البضاعة تخرج من المخزون، ومتوسط التكلفة يرجع زي ما كان،
// ورصيد المورد يقل بقيمة المرتجع.
function returnPurchase(db, user, purchaseId, payload) {
  const orig = byId(db.purchases, purchaseId);
  if (!orig) throw new ApiError(404, 'أمر الشراء غير موجود');
  if (!Array.isArray(orig.lines) || !orig.lines.length) throw new ApiError(400, 'أمر الشراء فاضي');
  if (!Array.isArray(db.purchaseReturns)) db.purchaseReturns = [];
  const wanted = Array.isArray(payload.lines) && payload.lines.length
    ? payload.lines
    : orig.lines.map((l, i) => ({ index: i, qty: remainingPurchaseQty(db, orig, i) }));
  const lines = [];
  for (const w of wanted) {
    const i = Number(w.index);
    const src = orig.lines[i];
    if (!src) continue;
    const left = remainingPurchaseQty(db, orig, i);
    if (left <= 0) continue;
    const q = num(w.qty);
    if (q <= 0) continue;
    if (q > left + 0.0001) throw new ApiError(400, `الكمية أكبر من المتبقي من ${src.name}: المتاح ${left}`);
    const p = byId(db.products, src.productId);
    if (!p) throw new ApiError(404, 'الصنف مش موجود: ' + src.name);
    const factor = num(src.factor) > 0 ? num(src.factor) : 1;
    const cost = r2(num(src.cost));
    lines.push({
      lineIndex: i,
      productId: p.id,
      name: p.name,
      unit: src.unit,
      factor,
      qty: r2(q),
      baseQty: r2(q * factor),
      cost,
      total: r2(q * cost),
    });
  }
  if (!lines.length) throw new ApiError(400, 'مفيش كميات للاسترجاع — الكميات دي اتارجعت قبل كده');
  const total = r2(lines.reduce((s, l) => s + l.total, 0));
  const ret = {
    id: id('prt'),
    no: db.noSeq('purchaseReturn', 'PR'),
    type: 'purchase-return',
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    supplierId: orig.supplierId || null,
    supplierName: orig.supplierName || '',
    purchaseId: orig.id,
    purchaseNo: orig.no,
    lines,
    total,
    note: String(payload.note || 'مرتجع مشتريات').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };

  for (const l of lines) {
    const p = byId(db.products, l.productId);
    if (!p) continue;
    if (!p.isService) {
      if (!db.settings.allowNegativeStock && r2(num(p.stock) - l.baseQty) < 0) {
        throw new ApiError(400, `مش ممكن ترجّع ${l.name} أكتر من اللي في المخزون (المتاح ${p.stock})`);
      }
      // نرجّع من نفس تشغيلة أمر الشراء الأول، وبعدين الأقرب انتهاءً
      const fromPurchase = (b) => b.ref === orig.no && (!l.batchNo || b.batchNo === l.batchNo);
      const stockBefore = r2(num(p.stock));
      const costBefore = num(p.cost);
      stockMove(db, p, -l.baseQty, 'purchase-return', ret.no, orig.no, user, { batchFilter: fromPurchase });
      // متوسط التكلفة: نشيل قيمة المرتجع بتكلفته، والباقي على الكمية الباقية
      const after = num(p.stock);
      if (after > 0 && stockBefore > 0) {
        const value = stockBefore * costBefore - l.baseQty * l.cost;
        const newCost = value / after;
        p.cost = Number.isFinite(newCost) && newCost >= 0 ? r2(newCost) : r2(costBefore);
      }
    }
  }

  if (orig.supplierId) {
    const sup = byId(db.suppliers, orig.supplierId);
    if (sup) sup.balance = r2(num(sup.balance) - total);
  }
  orig.returnedTotal = r2(num(orig.returnedTotal) + total);
  orig.returns = Array.isArray(orig.returns) ? orig.returns : [];
  orig.returns.push(ret.id);
  db.purchaseReturns.unshift(ret);
  db.logAudit(user, 'purchase-return', `${orig.no} → ${ret.no} - ${total}`);
  return ret;
}

// ---------- production ----------

function produce(db, user, payload) {
  const out = productOr404(db, payload.productId);
  const qtyOut = num(payload.qty);
  if (qtyOut <= 0) throw new ApiError(400, 'الكمية لازم تكون أكبر من صفر');
  const kind = payload.kind === 'roast' ? 'roast' : 'recipe';
  const consumes = [];

  if (kind === 'roast') {
    const rawP = productOr404(db, payload.rawProductId);
    const yieldPct = Math.min(100, Math.max(1, num(payload.yieldPct, 80)));
    const rawQty = num(payload.rawQty) > 0 ? num(payload.rawQty) : r2((qtyOut * 100) / yieldPct);
    consumes.push({ product: rawP, qty: rawQty });
    payload._yieldPct = yieldPct;
    payload._rawQty = rawQty;
  } else {
    const recipe = Array.isArray(out.recipe) ? out.recipe : [];
    if (!recipe.length) throw new ApiError(400, 'الصنف ملوش وصفة. ضيف مكونات الوصفة الأول.');
    for (const r of recipe) {
      const c = productOr404(db, r.productId);
      consumes.push({ product: c, qty: r2(num(r.qty) * qtyOut) });
    }
  }

  for (const c of consumes) assertStock(db, c.product, -c.qty);

  const prod = {
    id: id('pr'),
    no: db.noSeq('production', 'PR'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    kind,
    productId: out.id,
    productName: out.name,
    qty: qtyOut,
    rawProductId: kind === 'roast' ? payload.rawProductId : null,
    rawQty: kind === 'roast' ? payload._rawQty : null,
    yieldPct: kind === 'roast' ? payload._yieldPct : null,
    consumes: consumes.map((c) => ({ productId: c.product.id, name: c.product.name, qty: c.qty })),
    note: String(payload.note || '').slice(0, 300),
  };

  for (const c of consumes) stockMove(db, c.product, -c.qty, 'production-out', prod.no, '', user);
  stockMove(db, out, qtyOut, 'production-in', prod.no, '', user);

  // cost of produced batch = cost of consumed materials
  const matCost = consumes.reduce((s, c) => s + num(c.product.cost) * c.qty, 0);
  if (qtyOut > 0) {
    const unitCost = matCost / qtyOut;
    if (unitCost > 0) out.cost = r2(unitCost);
  }
  db.productions.unshift(prod);
  db.logAudit(user, 'production', `${prod.no} - ${out.name} × ${qtyOut}`);
  return prod;
}

// ---------- money ----------

function collectFromCustomer(db, user, customerId, payload) {
  const c = byId(db.customers, customerId);
  if (!c) throw new ApiError(404, 'العميل غير موجود');
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  if (amount > num(c.balance) + 0.009) throw new ApiError(400, `المبلغ أكبر من المديونية (${c.balance})`);
  const pay = {
    id: id('pay'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    customerId: c.id,
    customerName: c.name,
    amount,
    method: 'cash',
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  c.balance = r2(num(c.balance) - amount);
  db.payments.unshift(pay);
  db.logAudit(user, 'collect', `${c.name} - ${amount}`);
  return pay;
}

function paySupplier(db, user, supplierId, payload) {
  const s = byId(db.suppliers, supplierId);
  if (!s) throw new ApiError(404, 'المورد غير موجود');
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  if (amount > num(s.balance) + 0.009) throw new ApiError(400, `المبلغ أكبر من المستحق (${s.balance})`);
  const pay = {
    id: id('spay'),
    at: nowISO(),
    userId: user.id,
    userName: user.name,
    supplierId: s.id,
    supplierName: s.name,
    amount,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  s.balance = r2(num(s.balance) - amount);
  db.supplierPayments.unshift(pay);
  db.logAudit(user, 'supplier-pay', `${s.name} - ${amount}`);
  return pay;
}

function addExpense(db, user, payload) {
  const amount = r2(num(payload.amount));
  if (amount <= 0) throw new ApiError(400, 'المبلغ لازم يكون أكبر من صفر');
  const ex = {
    id: id('e'),
    no: db.noSeq('expense', 'E'),
    at: payload.at ? new Date(payload.at).toISOString() : nowISO(),
    userId: user.id,
    userName: user.name,
    category: String(payload.category || 'مصروفات عامة').slice(0, 80),
    amount,
    note: String(payload.note || '').slice(0, 300),
    sessionId: currentSession(db) ? currentSession(db).id : null,
  };
  db.expenses.unshift(ex);
  db.logAudit(user, 'expense', `${ex.category} - ${amount}`);
  return ex;
}

function sessionSummary(db, sess) {
  const from = new Date(sess.openedAt).getTime();
  const to = sess.closedAt ? new Date(sess.closedAt).getTime() : Date.now();
  const inWin = (d) => {
    const t = new Date(d).getTime();
    return t >= from && t <= to;
  };
  const sales = db.sales.filter((s) => s.status === 'completed' && inWin(s.at));
  const cashSales = sales.filter((s) => s.type === 'sale' && s.method === 'cash');
  const creditSales = sales.filter((s) => s.type === 'sale' && s.method === 'credit');
  const returns = sales.filter((s) => s.type === 'return');
  const expenses = db.expenses.filter((e) => inWin(e.at));
  const collections = db.payments.filter((p) => inWin(p.at));
  const supplierPays = db.supplierPayments.filter((p) => inWin(p.at));
  const purchases = db.purchases.filter((p) => inWin(p.at));

  const sum = (arr, f) => r2(arr.reduce((s, x) => s + num(f(x)), 0));
  // Cash actually received: full cash invoices + the paid part of credit invoices + collections.
  const cashIn =
    sum(cashSales, (s) => s.total) + sum(creditSales, (s) => s.paid) + sum(collections, (p) => p.amount) + num(sess.openingFloat);
  const cashOut =
    sum(returns.filter((r) => r.method === 'cash'), (r) => r.total) +
    sum(expenses, (e) => e.amount) +
    sum(supplierPays, (p) => p.amount) +
    sum(purchases, (p) => p.paid);
  const expected = r2(cashIn - cashOut);
  return {
    salesCount: sales.filter((s) => s.type === 'sale').length,
    salesTotal: sum(sales.filter((s) => s.type === 'sale'), (s) => s.total),
    cashSales: sum(cashSales, (s) => s.total),
    creditSales: sum(creditSales, (s) => s.total),
    creditDue: sum(creditSales, (s) => s.due),
    creditPaid: sum(creditSales, (s) => s.paid),
    returnsTotal: sum(returns, (r) => r.total),
    expensesTotal: sum(expenses, (e) => e.amount),
    collectionsTotal: sum(collections, (p) => p.amount),
    supplierPaid: sum(supplierPays, (p) => p.amount),
    purchasesTotal: sum(purchases, (p) => p.total),
    purchasesPaid: sum(purchases, (p) => p.paid),
    cashIn: r2(cashIn),
    cashOut: r2(cashOut),
    expected,
    openingFloat: r2(sess.openingFloat),
  };
}

function openSession(db, user, payload) {
  const open = currentSession(db);
  if (open) throw new ApiError(400, 'فيه وردية مفتوحة بالفعل. اقفلها الأول.');
  const sess = {
    id: id('cs'),
    openedAt: nowISO(),
    openedBy: user.id,
    openedByName: user.name,
    openingFloat: r2(num(payload.openingFloat)),
    closedAt: null,
    closedBy: null,
    closedByName: '',
    counted: null,
    expected: null,
    difference: null,
    note: '',
  };
  db.cashSessions.unshift(sess);
  db.logAudit(user, 'cash-open', String(sess.openingFloat));
  return sess;
}

function closeSession(db, user, payload) {
  const sess = currentSession(db);
  if (!sess) throw new ApiError(400, 'مفيش وردية مفتوحة');
  sess.closedAt = nowISO();
  sess.closedBy = user.id;
  sess.closedByName = user.name;
  const s = sessionSummary(db, sess);
  sess.expected = s.expected;
  sess.counted = r2(num(payload.counted));
  sess.difference = r2(sess.counted - s.expected);
  sess.note = String(payload.note || '').slice(0, 300);
  sess.summary = s;
  db.logAudit(user, 'cash-close', `متوقع ${sess.expected} - موجود ${sess.counted}`);
  return sess;
}

module.exports = {
  byId,
  batchList,
  batchTotal,
  nearestBatch,
  addBatch,
  consumeBatches,
  daysToExpiry,
  localDay,
  expandComponents,
  compositeCost,
  assertComponents,
  priceFor,
  listPrice,
  listOf,
  productOr404,
  unitOf,
  priceFor,
  currentSession,
  stockMove,
  assertStock,
  createSale,
  holdSale,
  completeHeld,
  returnSale,
  remainingQty,
  voidSale,
  createPurchase,
  returnPurchase,
  remainingPurchaseQty,
  produce,
  collectFromCustomer,
  paySupplier,
  addExpense,
  openSession,
  closeSession,
  sessionSummary,
  saleTotals,
  normalizeLines,
};
