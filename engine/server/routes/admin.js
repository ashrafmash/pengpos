'use strict';

const { ApiError } = require('../lib/router');
const { str, num, r2, id, nowISO } = require('../lib/util');
const shoptypes = require('../shoptypes');
const { modulesOf } = require('./auth');
const idb = require('../../idb');

// Documents a paper can be attached to. The bytes live in IndexedDB under
// "att-<id>" and only their description sits on the document itself, so the
// database stays small and the daily internal copies stay cheap.
const ATT_DOCS = {
  purchase: { list: 'purchases', label: 'أمر شراء' },
  expense: { list: 'expenses', label: 'مصروف' },
  supplierPayment: { list: 'supplierPayments', label: 'سداد مورد' },
  stocktake: { list: 'stocktakes', label: 'جرد' },
};
const ATT_MAX_BYTES = 4 * 1024 * 1024;

function normName(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

// فحص النسخة قبل ما نلمس البيانات: كل مستند لازم يشاور على صنف موجود
function restoreProblems(data) {
  const problems = [];
  const productIds = new Set((data.products || []).map((p) => p.id));
  const checkDoc = (doc, label) => {
    for (const l of doc.lines || []) {
      if (!l || !l.productId) continue;
      if (!productIds.has(l.productId)) {
        problems.push(label + ' فيها صنف مش موجود في النسخة (' + (l.name || l.productId) + ')');
        return;
      }
    }
  };
  for (const s of data.sales || []) checkDoc(s, (s.type === 'return' ? 'مرتجع ' : 'فاتورة ') + (s.no || s.id));
  for (const p of data.purchases || []) checkDoc(p, 'أمر شراء ' + (p.no || p.id));
  for (const r of data.purchaseReturns || []) checkDoc(r, 'مرتجع شراء ' + (r.no || r.id));
  for (const b of data.batches || []) {
    if (b && b.productId && !productIds.has(b.productId)) {
      problems.push('تشغيلة ' + (b.batchNo || b.id) + ' مرتبطة بصنف مش موجود');
      break;
    }
  }
  const saleIds = new Set((data.sales || []).map((s) => s.id));
  for (const s of data.sales || []) {
    if (s.returnOf && !saleIds.has(s.returnOf)) {
      problems.push('مرتجع ' + (s.no || s.id) + ' مرتبط بفاتورة مش موجودة في النسخة');
      break;
    }
  }
  if (!(data.users || []).some((u) => u && u.role === 'owner')) problems.push('النسخة مفيهاش حساب مالك');
  return problems;
}

function attDoc(ctx, docType, docId) {
  const meta = ATT_DOCS[docType];
  if (!meta) throw new ApiError(400, 'نوع المستند غير معروف');
  const doc = (ctx.db[meta.list] || []).find((x) => x.id === docId);
  if (!doc) throw new ApiError(404, 'المستند غير موجود');
  return doc;
}

function attMeta(rec) {
  return { id: rec.id, name: rec.name, mime: rec.mime, size: rec.size, thumb: rec.thumb || '', createdAt: rec.createdAt };
}

// every stored attachment, for the backup file
async function allAttachments(db) {
  const out = [];
  for (const key of Object.keys(ATT_DOCS)) {
    for (const doc of db[ATT_DOCS[key].list] || []) {
      for (const a of doc.attachments || []) {
        const rec = await idb.get('att-' + a.id);
        if (rec && typeof rec.data === 'string') out.push(rec);
      }
    }
  }
  return out;
}

const EDITABLE = [
  'shopName',
  'phone',
  'address',
  'currency',
  'taxEnabled',
  'taxRate',
  'printMode',
  'receiptWidth',
  'receiptHeader',
  'receiptFooter',
  'printReceiptAutomatically',
  'lowStockDefault',
  'allowNegativeStock',
  'cashierCanDiscount',
  'maxDiscountPercent',
  'barcodeBeep',
  'backupReminderDays',
  'expiryAlertDays',
];

function register(r) {
  r.put('/api/settings', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'الإعدادات للمالك فقط');
    const b = ctx.body || {};
    const s = ctx.db.settings;

    if (b.shopType && b.shopType !== s.shopType) {
      const t = shoptypes.get(b.shopType);
      if (!t) throw new ApiError(400, 'نوع المحل غير معروف');
      if (!b.confirmTypeChange) throw new ApiError(400, 'تغيير نوع المحل بيغيّر شاشات البرنامج. أكّد التغيير.');
      s.shopType = t.key;
      // add any missing default categories for the new type
      for (const name of t.categories) {
        if (!ctx.db.categories.some((c) => c.name === name)) {
          ctx.db.categories.push({ id: 'c' + Math.random().toString(16).slice(2, 12), name, sort: ctx.db.categories.length + 1, active: true });
        }
      }
      ctx.store.audit(ctx.user, 'shop-type', t.name);
    }

    for (const k of EDITABLE) {
      if (b[k] === undefined) continue;
      if (typeof s[k] === 'boolean') s[k] = !!b[k];
      else if (typeof s[k] === 'number') s[k] = num(b[k], s[k]);
      else s[k] = str(b[k], 200);
    }
    if (Array.isArray(b.priceLists)) {
      const ids = ['retail', 'wholesale', 'special'];
      s.priceLists = ids.map((pid, i) => {
        const given = b.priceLists.find((x) => x && x.id === pid) || b.priceLists[i] || {};
        return { id: pid, name: str(given.name, 30) || (s.priceLists && s.priceLists[i] ? s.priceLists[i].name : pid) };
      });
    }
    if (!['screen', 'thermal80', 'thermal58', 'a4'].includes(s.printMode)) s.printMode = 'screen';
    if (s.receiptWidth !== 58 && s.receiptWidth !== 80) s.receiptWidth = 80;
    s.maxDiscountPercent = Math.min(100, Math.max(0, num(s.maxDiscountPercent, 20)));
    s.taxRate = Math.min(100, Math.max(0, num(s.taxRate, 14)));
    ctx.store.audit(ctx.user, 'settings', '');
    ctx.store.save();
    return { settings: s, modules: modulesOf(ctx.db), shopType: shoptypes.get(s.shopType) };
  });

  r.get('/api/audit', (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    return { audit: ctx.db.audit.slice(0, 300) };
  });

  // ---------- attachments ----------
  r.get('/api/attachments', (ctx) => {
    const doc = attDoc(ctx, ctx.query.get('docType'), ctx.query.get('docId'));
    return { attachments: (doc.attachments || []).slice() };
  });

  r.get('/api/attachments/:id', async (ctx) => {
    const rec = await idb.get('att-' + ctx.params.id);
    if (!rec) throw new ApiError(404, 'المرفق غير موجود');
    return { attachment: rec };
  });

  r.post('/api/attachments', async (ctx) => {
    const b = ctx.body || {};
    const doc = attDoc(ctx, b.docType, b.docId);
    const data = String(b.data || '');
    if (!/^data:[^;,]+;base64,/.test(data)) throw new ApiError(400, 'الملف مش صالح');
    const bytes = Math.round((data.length - data.indexOf(',') - 1) * 0.75);
    if (!bytes) throw new ApiError(400, 'الملف فاضي');
    if (bytes > ATT_MAX_BYTES) throw new ApiError(400, 'الملف كبير جدًا — الحد 4 ميجا بعد الضغط');
    const rec = {
      id: id('att'),
      docType: b.docType,
      docId: b.docId,
      name: str(b.name, 120) || 'مرفق',
      mime: str(b.mime, 80) || 'application/octet-stream',
      size: bytes,
      data,
      thumb: typeof b.thumb === 'string' && b.thumb.indexOf('data:') === 0 ? b.thumb : '',
      createdAt: nowISO(),
      userId: ctx.user.id,
      userName: ctx.user.name,
    };
    await idb.put('att-' + rec.id, rec);
    if (!Array.isArray(doc.attachments)) doc.attachments = [];
    doc.attachments.push(attMeta(rec));
    ctx.store.audit(ctx.user, 'attachment-add', `${ATT_DOCS[b.docType].label} — ${rec.name}`);
    ctx.store.save();
    return { attachment: attMeta(rec) };
  });

  r.del('/api/attachments/:id', async (ctx) => {
    const rec = await idb.get('att-' + ctx.params.id);
    for (const key of Object.keys(ATT_DOCS)) {
      for (const doc of ctx.db[ATT_DOCS[key].list] || []) {
        if (!Array.isArray(doc.attachments)) continue;
        const i = doc.attachments.findIndex((a) => a.id === ctx.params.id);
        if (i >= 0) doc.attachments.splice(i, 1);
      }
    }
    await idb.del('att-' + ctx.params.id);
    ctx.store.audit(ctx.user, 'attachment-delete', rec ? rec.name : ctx.params.id);
    ctx.store.save();
    return { ok: true };
  });

  // ---------- backup / restore ----------
  // The attachments travel inside the same file: a backup that left them
  // behind would be a backup of the numbers without the paper behind them.
  r.get('/api/backup/download', async (ctx) => {
    const attachments = await allAttachments(ctx.db);
    const payload = {
      app: 'pengpos',
      version: require('../../package.json').version,
      exportedAt: new Date().toISOString(),
      shopName: ctx.db.settings.shopName,
      attachmentCount: attachments.length,
      attachments: attachments,
      data: ctx.db,
    };
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    ctx.store.audit(ctx.user, 'backup-download', `${buf.length} bytes — ${attachments.length} مرفق`);
    ctx.store.save();
    const fname = encodeURIComponent(`pengpos-backup-${new Date().toISOString().slice(0, 10)}.json`);
    return {
      raw: buf,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="pengpos-backup.json"; filename*=UTF-8''${fname}`,
      },
    };
  });

  r.post('/api/backup/restore', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'الاستعادة للمالك فقط');
    const b = ctx.body || {};
    let payload = b.data || b;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch (e) {
        throw new ApiError(400, 'الملف مش نسخة احتياطية صحيحة');
      }
    }
    const data = payload && payload.data ? payload.data : payload;
    if (!data || typeof data !== 'object') throw new ApiError(400, 'الملف مش نسخة احتياطية صحيحة');
    for (const key of ['settings', 'users', 'products', 'sales', 'customers', 'suppliers']) {
      if (!(key in data)) throw new ApiError(400, `النسخة الاحتياطية ناقصة: ${key}`);
    }
    if (!Array.isArray(data.users) || !data.users.length) throw new ApiError(400, 'النسخة الاحتياطية مفيهاش مستخدمين');
    if (!data.settings || !shoptypes.get(data.settings.shopType)) throw new ApiError(400, 'نوع المحل في النسخة غير معروف');
    if (!Array.isArray(data.audit)) data.audit = [];
    if (!Array.isArray(data.purchaseReturns)) data.purchaseReturns = [];
    if (!data.counters) data.counters = { sale: 0, purchase: 0, purchaseReturn: 0, job: 0, production: 0, expense: 0, stocktake: 0 };

    // 1) تأكيد بالكتابة: اسم المحل اللي في النسخة نفسه
    const backupShop = normName((data.settings && data.settings.shopName) || '');
    const typed = normName(b.confirmShopName);
    if (!typed) throw new ApiError(400, 'لازم تكتب اسم المحل اللي في النسخة للتأكيد: "' + backupShop + '"');
    if (typed !== backupShop) throw new ApiError(400, 'الاسم اللي كتبته مش مطابق لاسم المحل في النسخة. الصح: "' + backupShop + '"');

    // 2) فحص إن كل مستند بيشاور على صنف موجود
    const problems = restoreProblems(data);
    if (problems.length) {
      throw new ApiError(400, problems[0] + (problems.length > 1 ? ' (وكمان ' + (problems.length - 1) + ' مشكلة تانية)' : ''));
    }

    // 3) المستخدمين الحاليين ما بيتستبدلوش: حساباته تفضل زي ما هي،
    //    وأي مستخدم في النسخة مش موجود عندنا بيتضاف
    const currentUsers = Array.isArray(ctx.store.data && ctx.store.data.users) ? ctx.store.data.users.slice() : [];
    const currentNames = new Set(currentUsers.map((u) => u.username));
    const added = (data.users || []).filter((u) => u && u.username && !currentNames.has(u.username));
    data.users = currentUsers.concat(added);

    // safety copy of the current database before overwriting it
    const fs = require('fs');
    const path = require('path');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safety = path.join(ctx.store.backupDir, `before-restore-${stamp}.json`);
    fs.writeFileSync(safety, JSON.stringify(ctx.db, null, 1), 'utf8');

    // attachments ride in the same file; put them back before anything reads them
    const atts = Array.isArray(payload.attachments) ? payload.attachments : [];
    let attsRestored = 0;
    for (const a of atts) {
      if (!a || !a.id || typeof a.data !== 'string' || a.data.indexOf('data:') !== 0) continue;
      await idb.put('att-' + a.id, a);
      attsRestored++;
    }

    const owner = data.users.find((u) => u.role === 'owner') || data.users[0];
    ctx.store.data = data;
    ctx.store.hydrate();
    ctx.store.data.restoredAt = new Date().toISOString();
    ctx.store.audit({ id: owner.id, name: owner.name }, 'restore', path.basename(safety));
    ctx.store.save(true);
    ctx.db = ctx.store.data;

    // جلسة المستخدم الحالي بتفضل شغالة، لأن حساباته ما اتلمستش
    const me = ctx.db.users.find((u) => u.id === ctx.user.id);
    if (!me) {
      const s = require('../lib/auth').createSession(owner, ctx.key);
      ctx.setSession(s.token);
      return {
        ok: true,
        keptSession: false,
        csrf: s.csrf,
        user: { id: owner.id, name: owner.name, role: owner.role },
        attachments: attsRestored,
        usersKept: currentUsers.length,
        usersAdded: added.length,
      };
    }
    return { ok: true, keptSession: true, attachments: attsRestored, usersKept: currentUsers.length, usersAdded: added.length };
  });
}

module.exports = { register };
