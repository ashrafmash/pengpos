'use strict';

const { ApiError } = require('../lib/router');
const { str, num, r2 } = require('../lib/util');
const shoptypes = require('../shoptypes');
const { modulesOf } = require('./auth');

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

  // ---------- backup / restore ----------
  r.get('/api/backup/download', (ctx) => {
    const payload = {
      app: 'pengpos',
      version: require('../../package.json').version,
      exportedAt: new Date().toISOString(),
      shopName: ctx.db.settings.shopName,
      data: ctx.db,
    };
    const buf = Buffer.from(JSON.stringify(payload, null, 1), 'utf8');
    ctx.store.audit(ctx.user, 'backup-download', `${buf.length} bytes`);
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

  r.post('/api/backup/restore', (ctx) => {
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
    if (!data.counters) data.counters = { sale: 0, purchase: 0, job: 0, production: 0, expense: 0 };

    // safety copy of the current database before overwriting it
    const fs = require('fs');
    const path = require('path');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safety = path.join(ctx.store.backupDir, `before-restore-${stamp}.json`);
    fs.writeFileSync(safety, JSON.stringify(ctx.db, null, 1), 'utf8');

    const owner = data.users.find((u) => u.role === 'owner') || data.users[0];
    ctx.store.data = data;
    ctx.store.hydrate();
    ctx.store.data.restoredAt = new Date().toISOString();
    ctx.store.audit({ id: owner.id, name: owner.name }, 'restore', path.basename(safety));
    ctx.store.save(true);
    ctx.db = ctx.store.data;

    // the session user may not exist in the restored database
    const me = ctx.db.users.find((u) => u.id === ctx.user.id);
    if (!me) {
      const s = require('../lib/auth').createSession(owner, ctx.key);
      ctx.setSession(s.token);
      return { ok: true, relogin: false, csrf: s.csrf, user: { id: owner.id, name: owner.name, role: owner.role } };
    }
    return { ok: true, relogin: true };
  });
}

module.exports = { register };
