'use strict';

const crypto = require('crypto');

const ITER = 600000;
const KEYLEN = 64;
const DIGEST = 'sha512';
const SESSION_HOURS = 12;

function hashSecret(secret, salt) {
  const s = salt || crypto.randomBytes(32).toString('hex');
  const h = crypto.pbkdf2Sync(String(secret), Buffer.from(s, 'hex'), ITER, KEYLEN, DIGEST);
  return { algo: 'pbkdf2-sha512', iter: ITER, salt: s, hash: h.toString('hex') };
}

function verifySecret(secret, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  try {
    const iter = Number(rec.iter) || ITER;
    const h = crypto.pbkdf2Sync(String(secret), Buffer.from(rec.salt, 'hex'), iter, KEYLEN, DIGEST);
    const a = Buffer.from(h.toString('hex'), 'hex');
    const b = Buffer.from(String(rec.hash), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) {
    return false;
  }
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

// A per-install key signs sessions. Generated once, never shipped in the code.
function loadInstallKey(dir) {
  const fs = require('fs');
  const path = require('path');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'install.json');
  if (fs.existsSync(f)) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (j && typeof j.sessionKey === 'string' && j.sessionKey.length >= 64) return j.sessionKey;
  }
  const key = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(f, JSON.stringify({ sessionKey: key, createdAt: new Date().toISOString() }, null, 1), 'utf8');
  return key;
}

function sign(payloadB64, key) {
  return b64url(crypto.createHmac('sha256', key).update(payloadB64).digest());
}

function createSession(user, key) {
  const csrf = crypto.randomBytes(18).toString('hex');
  const payload = {
    u: user.id,
    n: user.name,
    r: user.role,
    c: csrf,
    iat: Date.now(),
    exp: Date.now() + SESSION_HOURS * 3600 * 1000,
  };
  const p = b64url(JSON.stringify(payload));
  return { token: p + '.' + sign(p, key), csrf, expiresAt: payload.exp };
}

function readSession(token, key) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [p, sig] = parts;
  const expect = sign(p, key);
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(unb64url(p).toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!payload || !payload.exp || payload.exp < Date.now()) return null;
  return payload;
}

module.exports = { hashSecret, verifySecret, loadInstallKey, createSession, readSession, SESSION_HOURS };
