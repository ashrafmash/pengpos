'use strict';
// Virtual filesystem: only used for the "safety copy before restore" path in
// the admin routes. Contents live in memory and are mirrored into IndexedDB.
const path = require('./path');

const files = new Map();
let onChange = null;

function setFlusher(fn) { onChange = fn; }
function snapshot() { return Array.from(files.entries()); }
function restore(entries) {
  files.clear();
  (entries || []).forEach(([k, v]) => files.set(k, v));
}
function touch() { if (onChange) onChange(); }

function mkdirSync(p) { files.set(path.normalize(p) + '/.keep', ''); touch(); }
function existsSync(p) { return files.has(path.normalize(p)); }
function readFileSync(p) {
  const k = path.normalize(p);
  if (!files.has(k)) throw new Error('ENOENT: ' + k);
  return files.get(k);
}
function writeFileSync(p, data) { files.set(path.normalize(p), String(data)); touch(); }
function renameSync(a, b) {
  const k = path.normalize(a);
  files.set(path.normalize(b), files.get(k));
  files.delete(k);
  touch();
}
function copyFileSync(a, b) { files.set(path.normalize(b), files.get(path.normalize(a))); touch(); }
function unlinkSync(p) { files.delete(path.normalize(p)); touch(); }
function readdirSync(p) {
  const d = path.normalize(p).replace(/\/$/, '') + '/';
  return Array.from(files.keys()).filter((k) => k.startsWith(d)).map((k) => k.slice(d.length)).filter((n) => n && !n.includes('/'));
}
function statSync(p) {
  return { isFile: () => files.has(path.normalize(p)), size: String(files.get(path.normalize(p)) || '').length };
}

module.exports = { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, copyFileSync, unlinkSync, readdirSync, statSync, setFlusher, snapshot, restore };
