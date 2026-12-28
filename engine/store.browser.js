'use strict';
// Phone-side replacement for the server's file store: the whole database lives
// in memory and is written to IndexedDB, with 14 daily internal backups.

const { dayKey } = require('./util');
const idb = require('./idb');
const fsShim = require('fs');

const SAVE_DEBOUNCE = 200;
const EMERGENCY_KEY = 'pp_last_snapshot';
const EMERGENCY_MAX = 3.5 * 1024 * 1024;

class BrowserStore {
  constructor() {
    this.dir = '/data';
    this.backupDir = '/data/backups';
    this.data = null;
    this.lastBackupDay = null;
    this._timer = null;
    this._dirty = false;
    this._writing = false;
    this._again = false;
    this._forceBackup = false;
  }

  async load() {
    let raw = await idb.get('db');
    if (!raw) {
      // a reload or crash can land between a change and its IndexedDB write;
      // the synchronous snapshot taken on pagehide covers that gap.
      try {
        const last = localStorage.getItem(EMERGENCY_KEY);
        if (last) {
          raw = last;
          this._recovered = true;
        }
      } catch (e) {}
    }
    if (raw) {
      this.data = typeof raw === 'string' ? JSON.parse(raw) : raw;
      this.hydrate();
    }
    const backups = await idb.get('fsfiles');
    if (backups) fsShim.restore(backups);
    fsShim.setFlusher(() => this._flushFs());
    this.lastBackupDay = await idb.get('lastBackupDay');
    if (this._recovered) {
      this._recovered = false;
      this.save();
      try {
        localStorage.removeItem(EMERGENCY_KEY);
      } catch (e) {}
    }
    return this.data;
  }

  installed() {
    return !!this.data;
  }

  init(data) {
    this.data = data;
    this.hydrate();
    this.save(true);
  }

  hydrate() {
    const db = this.data;
    if (!db) return db;
    // A database saved by an earlier build may be missing a collection the
    // current one expects; add the empty ones instead of failing on them.
    for (const k of ['categories', 'products', 'customers', 'suppliers', 'sales', 'purchases', 'expenses', 'incomes', 'payments', 'supplierPayments', 'cashSessions', 'dayCloses', 'stockMoves', 'jobs', 'productions', 'stocktakes', 'batches', 'audit', 'users', 'purchaseReturns']) {
      if (!Array.isArray(db[k])) db[k] = [];
    }
    if (!db.settings) db.settings = {};
    if (!db.counters) db.counters = {};
    if (db.settings.expiryAlertDays == null) db.settings.expiryAlertDays = 30;
    if (!Object.prototype.hasOwnProperty.call(db, 'noSeq')) {
      Object.defineProperty(db, 'noSeq', { value: (k, p) => this.nextNo(k, p), enumerable: false, configurable: true });
      Object.defineProperty(db, 'logAudit', { value: (u, a, d) => this.audit(u, a, d), enumerable: false, configurable: true });
    }
    return db;
  }

  save(forceBackup) {
    if (!this.data) return;
    this._dirty = true;
    if (forceBackup) this._forceBackup = true;
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, SAVE_DEBOUNCE);
  }

  async flush() {
    if (!this.data || !this._dirty) return;
    if (this._writing) {
      this._again = true;
      return;
    }
    this._writing = true;
    this._dirty = false;
    const json = JSON.stringify(this.data);
    try {
      const prev = await idb.get('db');
      if (prev) await idb.put('db_prev', prev);
      await idb.put('db', json);
      try {
        localStorage.removeItem(EMERGENCY_KEY);
      } catch (e) {}
      await this.maybeBackup(json);
    } catch (e) {
      this._dirty = true;
      console.error('save failed', e);
    } finally {
      this._writing = false;
      if (this._again || this._dirty) {
        this._again = false;
        this.save();
      }
    }
  }

  // Synchronous safety net for the moment the page goes away.
  snapshotSync() {
    if (!this.data || !this._dirty) return;
    try {
      const json = JSON.stringify(this.data);
      if (json.length < EMERGENCY_MAX) localStorage.setItem(EMERGENCY_KEY, json);
    } catch (e) {}
  }

  async flushNow() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    await this.flush();
  }

  async maybeBackup(json) {
    const d = dayKey();
    const force = this._forceBackup;
    this._forceBackup = false;
    if (!force && this.lastBackupDay === d) return;
    this.lastBackupDay = d;
    try {
      await idb.bPut('db-' + d, json);
      await idb.put('lastBackupDay', d);
      const keys = (await idb.bKeys()).filter((k) => /^db-\d{4}-\d{2}-\d{2}$/.test(k)).sort();
      while (keys.length > 14) await idb.bDel(keys.shift());
    } catch (e) {
      console.error('daily backup failed', e);
    }
  }

  _flushFs() {
    try {
      idb.put('fsfiles', fsShim.snapshot());
    } catch (e) {}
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

module.exports = BrowserStore;
