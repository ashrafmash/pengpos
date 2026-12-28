'use strict';

const crypto = require('crypto');

function r2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

function num(v, d = 0) {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function id(prefix = '') {
  return prefix + crypto.randomBytes(9).toString('hex');
}

function nowISO() {
  return new Date().toISOString();
}

function dayKey(d = new Date()) {
  const x = new Date(d);
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Local start/end of a calendar day given a YYYY-MM-DD string.
function dayStart(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function dayEnd(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
}

function money(n) {
  return r2(n).toFixed(2);
}

function qty(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '0';
  return Number.isInteger(x) ? String(x) : String(Math.round(x * 1000) / 1000);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function str(v, max = 200) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

// local calendar day as YYYY-MM-DD (the shop's own date, not UTC)
function localDay(d) {
  const x = d ? new Date(d) : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

// days left until an expiry date; negative means it has already passed
function daysToExpiry(expiry) {
  if (!expiry) return null;
  const [y, m, d] = String(expiry).split('-').map(Number);
  if (!y || !m || !d) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const exp = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  return Math.round((exp - today) / 86400000);
}

function categorySubtree(categories, id) {
  const ids = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of categories) {
      if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) {
        ids.add(c.id);
        changed = true;
      }
    }
  }
  return ids;
}

module.exports = { categorySubtree, r2, num, id, nowISO, dayKey, dayStart, dayEnd, money, qty, clamp, str, localDay, daysToExpiry };
