'use strict';
// Tiny IndexedDB wrapper. Two stores: kv (documents) and backups (daily copies).
const DB_NAME = 'pengpos';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        let req;
        try {
          req = fn(s);
        } catch (e) {
          reject(e);
          return;
        }
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

const get = (k) => tx('kv', 'readonly', (s) => s.get(k));
const put = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const del = (k) => tx('kv', 'readwrite', (s) => s.delete(k));

const bGet = (k) => tx('backups', 'readonly', (s) => s.get(k));
const bPut = (k, v) => tx('backups', 'readwrite', (s) => s.put(v, k));
const bDel = (k) => tx('backups', 'readwrite', (s) => s.delete(k));
const bKeys = () => tx('backups', 'readonly', (s) => s.getAllKeys());

module.exports = { open, get, put, del, bGet, bPut, bDel, bKeys };
