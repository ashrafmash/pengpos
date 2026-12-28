'use strict';

const fs = require('fs');
const path = require('path');
const { dayKey } = require('./util');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    this.backupDir = path.join(dir, 'backups');
    this.data = null;
    this.lastBackupDay = null;
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(this.backupDir, { recursive: true });
    if (fs.existsSync(this.file)) {
      const raw = fs.readFileSync(this.file, 'utf8');
      this.data = JSON.parse(raw);
      this.hydrate();
      return this.data;
    }
    return null;
  }

  installed() {
    return !!this.data;
  }

  init(data) {
    this.data = data;
    this.hydrate();
    this.save(true);
  }

  // Attach the store's helpers to the plain data object without making them
  // serializable (JSON.stringify skips non-enumerable properties).
  hydrate() {
    const db = this.data;
    if (!db) return db;
    // نسخة من إصدار قديم ممكن ينقصها مستند زي إغلاق اليوم
    for (const k of ['expenses', 'incomes', 'cashSessions', 'dayCloses', 'payments', 'supplierPayments', 'purchaseReturns']) {
      if (!Array.isArray(db[k])) db[k] = [];
    }
    if (!db.counters) db.counters = {};
    if (!Object.prototype.hasOwnProperty.call(db, 'noSeq')) {
      Object.defineProperty(db, 'noSeq', { value: (k, p) => this.nextNo(k, p), enumerable: false, configurable: true });
      Object.defineProperty(db, 'logAudit', { value: (u, a, d) => this.audit(u, a, d), enumerable: false, configurable: true });
    }
    return db;
  }

  // Atomic write: temp file then rename, so a power cut cannot leave half a database.
  save(forceBackup = false) {
    if (!this.data) return;
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), 'utf8');
    fs.renameSync(tmp, this.file);
    this.maybeBackup(forceBackup);
  }

  maybeBackup(force) {
    const d = dayKey();
    if (!force && this.lastBackupDay === d) return;
    this.lastBackupDay = d;
    try {
      const f = path.join(this.backupDir, `db-${d}.json`);
      if (!fs.existsSync(f)) fs.copyFileSync(this.file, f);
      const files = fs
        .readdirSync(this.backupDir)
        .filter((x) => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(x))
        .sort();
      while (files.length > 14) {
        const old = files.shift();
        fs.unlinkSync(path.join(this.backupDir, old));
      }
    } catch (e) {
      console.error('daily backup failed:', e.message);
    }
  }

  nextNo(kind, prefix) {
    const c = this.data.counters;
    c[kind] = (c[kind] || 0) + 1;
    return prefix + String(c[kind]).padStart(5, '0');
  }

  audit(user, action, detail) {
    this.data.audit.unshift({
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: new Date().toISOString(),
      userId: user ? user.id : null,
      userName: user ? user.name : '',
      action,
      detail: detail || '',
    });
    if (this.data.audit.length > 2000) this.data.audit.length = 2000;
  }
}

module.exports = Store;
