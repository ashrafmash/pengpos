'use strict';

const { ApiError } = require('../lib/router');
const { hashSecret, verifySecret, createSession } = require('../lib/auth');
const { seed, ALL_PERMS, CASHIER_PERMS } = require('../lib/seed');
const shoptypes = require('../shoptypes');
const recovery = require('../lib/recovery');
const { id, str, num, r2, nowISO, daysToExpiry, localDay } = require('../lib/util');

function publicUser(u) {
  const perms = u.role === 'owner' ? Object.assign({}, ALL_PERMS) : Object.assign({}, CASHIER_PERMS, u.perms || {});
  return { id: u.id, name: u.name, username: u.username, role: u.role, active: u.active !== false, hasPin: !!u.pin, perms };
}

function cleanPerms(raw) {
  const out = {};
  for (const k of Object.keys(ALL_PERMS)) out[k] = !!(raw && raw[k]);
  return out;
}

function modulesOf(db) {
  const t = shoptypes.get(db.settings.shopType);
  return t ? t.modules : {};
}

async function pinTaken(users, pin, exceptId) {
  for (const x of users) {
    if (exceptId && x.id === exceptId) continue;
    if (x.pin && (await verifySecret(pin, x.pin))) return true;
  }
  return false;
}

function register(r) {
  // ---- public ----
  r.get('/api/status', async (ctx) => {
    const db = ctx.db;
    return {
      installed: !!db,
      version: require('../../package.json').version,
      shopName: db ? db.settings.shopName : '',
      shopType: db ? db.settings.shopType : '',
      types: shoptypes.list(),
    };
  });

  r.post('/api/setup', async (ctx) => {
    if (ctx.db) throw new ApiError(400, 'البرنامج متسطب بالفعل');
    const b = ctx.body || {};
    const shopName = str(b.shopName, 80);
    const shopType = str(b.shopType, 30);
    const ownerName = str(b.ownerName, 80);
    const username = str(b.username, 40).toLowerCase();
    const password = String(b.password || '');
    const pin = String(b.pin || '');
    if (!shopName) throw new ApiError(400, 'اكتب اسم المحل');
    if (!shoptypes.get(shopType)) throw new ApiError(400, 'اختار نوع المحل');
    if (!ownerName) throw new ApiError(400, 'اكتب اسم صاحب المحل');
    if (!/^[a-z0-9_.-]{3,40}$/.test(username)) throw new ApiError(400, 'اسم المستخدم 3 حروف على الأقل وبحروف إنجليزية وأرقام');
    if (password.length < 8) throw new ApiError(400, 'كلمة السر 8 حروف على الأقل');
    if (pin && !/^\d{4,6}$/.test(pin)) throw new ApiError(400, 'الرقم السري للكاشير من 4 لـ 6 أرقام');

    const data = await seed({ shopName, shopType, ownerName, username, password, pin });
    // كود استرجاع بيتعرض مرة واحدة وقت التسطيب وبنسخته المشفرة بس بتتحفظ
    const recoveryCode = recovery.makeCode();
    data.users[0].recovery = await hashSecret(recovery.normalize(recoveryCode));
    data.users[0].recoveryAt = nowISO();
    if (['screen', 'thermal80', 'thermal58', 'a4'].includes(b.printMode)) {
      data.settings.printMode = b.printMode;
      data.settings.receiptWidth = b.printMode === 'thermal58' ? 58 : 80;
    }
    ctx.store.init(data);
    ctx.db = ctx.store.data;
    const user = ctx.db.users[0];
    const session = createSession(user, ctx.key);
    ctx.setSession(session.token);
    ctx.store.audit(user, 'setup', shopName);
    ctx.store.save();
    return { ok: true, user: publicUser(user), csrf: session.csrf, recoveryCode: recoveryCode };
  });

  r.post('/api/login', async (ctx) => {
    if (!ctx.db) throw new ApiError(400, 'البرنامج لسه متسطبش');
    const b = ctx.body || {};
    let user = null;
    if (b.pin != null && String(b.pin).length) {
      const pin = String(b.pin);
      const matches = [];
      for (const cand of ctx.db.users) {
        if (cand.active !== false && cand.pin && (await verifySecret(pin, cand.pin))) matches.push(cand);
      }
      if (matches.length === 1) user = matches[0];
      else if (matches.length > 1) throw new ApiError(400, 'الرقم السري مستخدم لأكتر من مستخدم. ادخل باسم المستخدم وكلمة السر.');
    } else {
      const username = str(b.username, 40).toLowerCase();
      const password = String(b.password || '');
      const u = ctx.db.users.find((x) => x.username === username && x.active !== false);
      if (u && (await verifySecret(password, u.pass))) user = u;
    }
    if (!user) {
      ctx.failLogin();
      throw new ApiError(401, 'بيانات الدخول غلط');
    }
    ctx.resetLogin();
    const session = createSession(user, ctx.key);
    ctx.setSession(session.token);
    ctx.store.audit(user, 'login', '');
    ctx.store.save();
    return { ok: true, user: publicUser(user), csrf: session.csrf };
  });

  // استرجاع كلمة سر المالك بكود الاسترجاع (من غير إنترنت ومن غير جلسة)
  r.post('/api/recover', async (ctx) => {
    if (!ctx.db) throw new ApiError(400, 'البرنامج لسه متسطبش');
    const b = ctx.body || {};
    const code = recovery.normalize(b.code);
    const password = String(b.password || '');
    if (!code) throw new ApiError(400, 'اكتب كود الاسترجاع');
    if (password.length < 8) throw new ApiError(400, 'كلمة السر الجديدة 8 حروف على الأقل');
    const owners = ctx.db.users.filter((u) => u.role === 'owner' && u.active !== false && u.recovery);
    if (!owners.length) throw new ApiError(400, 'مفيش كود استرجاع محفوظ على الجهاز ده');
    let target = null;
    for (const u of owners) {
      if (await verifySecret(code, u.recovery)) {
        target = u;
        break;
      }
    }
    if (!target) {
      ctx.failLogin();
      throw new ApiError(401, 'كود الاسترجاع غلط');
    }
    ctx.resetLogin();
    target.pass = await hashSecret(password);
    const fresh = recovery.makeCode();
    target.recovery = await hashSecret(recovery.normalize(fresh));
    target.recoveryAt = nowISO();
    ctx.store.audit({ id: target.id, name: target.name }, 'password-recover', target.username);
    ctx.store.save();
    return { ok: true, username: target.username, recoveryCode: fresh };
  });

  // كود استرجاع جديد للمالك المسجل دخوله
  r.post('/api/me/recovery', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const u = ctx.db.users.find((x) => x.id === ctx.user.id);
    const fresh = recovery.makeCode();
    u.recovery = await hashSecret(recovery.normalize(fresh));
    u.recoveryAt = nowISO();
    ctx.store.audit(ctx.user, 'recovery-code-new', u.username);
    ctx.store.save();
    return { ok: true, recoveryCode: fresh };
  });

  r.post('/api/print-mode', async (ctx) => {
    const mode = String((ctx.body || {}).mode || '');
    if (!['screen', 'thermal80', 'thermal58', 'a4'].includes(mode)) throw new ApiError(400, 'وضع طباعة غير معروف');
    ctx.db.settings.printMode = mode;
    if (mode === 'thermal58') ctx.db.settings.receiptWidth = 58;
    if (mode === 'thermal80') ctx.db.settings.receiptWidth = 80;
    ctx.store.audit(ctx.user, 'print-mode', mode);
    ctx.store.save();
    return { printMode: mode, receiptWidth: ctx.db.settings.receiptWidth };
  });

  r.post('/api/logout', async (ctx) => {
    ctx.clearSession();
    return { ok: true };
  });

  // ---- authenticated ----
  r.get('/api/me', async (ctx) => {
    const db = ctx.db;
    return {
      user: publicUser(ctx.user),
      csrf: ctx.session.c,
      settings: db.settings,
      modules: modulesOf(db),
      shopType: shoptypes.get(db.settings.shopType),
      openSession: db.cashSessions.find((s) => !s.closedAt) || null,
      dayLocked: !!(db.dayCloses || []).find((d) => d.day === localDay() && d.status === 'closed'),
      dayClose: (db.dayCloses || []).find((d) => d.day === localDay()) || null,
      backupAge: backupAge(db),
      expiry: expiryCounts(db),
      attachments: attachmentTotals(db),
    };
  });

  r.put('/api/me/password', async (ctx) => {
    const b = ctx.body || {};
    const u = ctx.db.users.find((x) => x.id === ctx.user.id);
    if (!(await verifySecret(String(b.current || ''), u.pass))) throw new ApiError(400, 'كلمة السر الحالية غلط');
    if (String(b.next || '').length < 8) throw new ApiError(400, 'كلمة السر الجديدة 8 حروف على الأقل');
    u.pass = await hashSecret(String(b.next));
    ctx.store.audit(ctx.user, 'password-change', u.username);
    ctx.store.save();
    return { ok: true };
  });

  // ---- users (owner only) ----
  r.get('/api/users', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    return { users: ctx.db.users.map(publicUser) };
  });

  r.post('/api/users', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const b = ctx.body || {};
    const name = str(b.name, 80);
    const username = str(b.username, 40).toLowerCase();
    const role = b.role === 'owner' ? 'owner' : 'cashier';
    const password = String(b.password || '');
    const pin = String(b.pin || '');
    if (!name) throw new ApiError(400, 'اكتب الاسم');
    if (!/^[a-z0-9_.-]{3,40}$/.test(username)) throw new ApiError(400, 'اسم المستخدم 3 حروف على الأقل وبحروف إنجليزية وأرقام');
    if (ctx.db.users.some((u) => u.username === username)) throw new ApiError(400, 'اسم المستخدم موجود بالفعل');
    if (password.length < 8) throw new ApiError(400, 'كلمة السر 8 حروف على الأقل');
    if (pin && !/^\d{4,6}$/.test(pin)) throw new ApiError(400, 'الرقم السري من 4 لـ 6 أرقام');
    if (pin && (await pinTaken(ctx.db.users, pin, null))) {
      throw new ApiError(400, 'الرقم السري مستخدم بالفعل');
    }
    const u = {
      id: id('u'),
      name,
      username,
      role,
      active: true,
      createdAt: nowISO(),
      pass: await hashSecret(password),
      pin: pin ? await hashSecret(pin) : null,
      perms: role === 'owner' ? Object.assign({}, ALL_PERMS) : cleanPerms(b.perms || CASHIER_PERMS),
    };
    ctx.db.users.push(u);
    ctx.store.audit(ctx.user, 'user-add', `${name} (${username})`);
    ctx.store.save();
    return { user: publicUser(u) };
  });

  r.put('/api/users/:id', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const u = ctx.db.users.find((x) => x.id === ctx.params.id);
    if (!u) throw new ApiError(404, 'المستخدم غير موجود');
    const b = ctx.body || {};
    if (b.name != null) u.name = str(b.name, 80) || u.name;
    if (b.perms != null && u.role !== 'owner') u.perms = cleanPerms(b.perms);
    if (b.active != null) {
      if (u.id === ctx.user.id && b.active === false) throw new ApiError(400, 'مش ممكن توقف حسابك');
      u.active = !!b.active;
    }
    if (b.password) {
      if (String(b.password).length < 8) throw new ApiError(400, 'كلمة السر 8 حروف على الأقل');
      u.pass = await hashSecret(String(b.password));
    }
    if (b.pin != null) {
      const pin = String(b.pin);
      if (pin && !/^\d{4,6}$/.test(pin)) throw new ApiError(400, 'الرقم السري من 4 لـ 6 أرقام');
      if (pin && (await pinTaken(ctx.db.users, pin, u.id))) {
        throw new ApiError(400, 'الرقم السري مستخدم بالفعل');
      }
      u.pin = pin ? await hashSecret(pin) : null;
    }
    ctx.store.audit(ctx.user, 'user-edit', u.username);
    ctx.store.save();
    return { user: publicUser(u) };
  });

  r.del('/api/users/:id', async (ctx) => {
    if (ctx.user.role !== 'owner') throw new ApiError(403, 'للمالك فقط');
    const u = ctx.db.users.find((x) => x.id === ctx.params.id);
    if (!u) throw new ApiError(404, 'المستخدم غير موجود');
    if (u.id === ctx.user.id) throw new ApiError(400, 'مش ممكن تحذف حسابك');
    if (u.role === 'owner' && ctx.db.users.filter((x) => x.role === 'owner').length <= 1) {
      throw new ApiError(400, 'لازم يفضل مالك واحد على الأقل');
    }
    u.active = false;
    ctx.store.audit(ctx.user, 'user-disable', u.username);
    ctx.store.save();
    return { ok: true };
  });
}

// how many batches are past their date, and how many are close to it
function expiryCounts(db) {
  const days = num((db.settings && db.settings.expiryAlertDays), 30);
  let expired = 0;
  let soon = 0;
  for (const b of db.batches || []) {
    if (!(num(b.qty) > 0) || !b.expiry) continue;
    const left = daysToExpiry(b.expiry);
    if (left == null) continue;
    if (left < 0) expired++;
    else if (left <= days) soon++;
  }
  return { expired: expired, soon: soon, days: days };
}

function attachmentTotals(db) {
  let count = 0;
  let bytes = 0;
  for (const key of ['purchases', 'expenses', 'supplierPayments', 'stocktakes']) {
    for (const doc of db[key] || []) {
      for (const a of doc.attachments || []) {
        count++;
        bytes += num(a.size);
      }
    }
  }
  return { count: count, bytes: bytes };
}

function backupAge(db) {
  const last = db.audit.find((a) => a.action === 'backup-download');
  if (!last) return null;
  return { at: last.at, days: Math.floor((Date.now() - new Date(last.at).getTime()) / 86400000) };
}

module.exports = { register, modulesOf, publicUser };
