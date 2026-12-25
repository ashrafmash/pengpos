'use strict';
// Same API and the same stored hash format as the desktop build
// (pbkdf2-sha512, 600k rounds), computed with WebCrypto so it is native-speed.
// hashSecret/verifySecret are async here; the route module awaits them.

const Buffer = require('buffer');
const nodeCrypto = require('crypto');
const { hexToBytes, bytesToHex } = Buffer;

const ITER = 600000;
const KEYLEN = 64;
const DIGEST = 'sha512';
const SESSION_HOURS = 12;

function requireSecure() {
  if (!self.crypto || !self.crypto.subtle) {
    throw new Error('المتصفح مش بيسمح بتشفير كلمة السر على العنوان ده. افتح البرنامج من لينك https.');
  }
}

async function hashSecret(secret, salt) {
  requireSecure();
  const s = salt || bytesToHex(nodeCrypto.randomBytes(32));
  const h = await nodeCrypto.pbkdf2(String(secret), hexToBytes(s), ITER, KEYLEN, DIGEST);
  return { algo: 'pbkdf2-sha512', iter: ITER, salt: s, hash: bytesToHex(h) };
}

async function verifySecret(secret, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  requireSecure();
  try {
    const iter = Number(rec.iter) || ITER;
    const h = await nodeCrypto.pbkdf2(String(secret), hexToBytes(rec.salt), iter, KEYLEN, DIGEST);
    const a = h;
    const b = hexToBytes(String(rec.hash));
    if (a.length !== b.length) return false;
    let out = 0;
    for (let i = 0; i < a.length; i++) out |= a[i] ^ b[i];
    return out === 0;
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

// One key per install, kept in local storage, never shipped in the code.
function loadInstallKey() {
  const LS = 'pp_install_key';
  try {
    const k = localStorage.getItem(LS);
    if (k && k.length >= 64) return k;
  } catch (e) {}
  const key = bytesToHex(nodeCrypto.randomBytes(48));
  try {
    localStorage.setItem(LS, key);
  } catch (e) {}
  return key;
}

function sign(payloadB64, key) {
  return b64url(nodeCrypto.createHmac('sha256', key).update(payloadB64).digest());
}

function createSession(user, key) {
  const csrf = bytesToHex(nodeCrypto.randomBytes(18));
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
  if (sig.length !== expect.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expect.charCodeAt(i);
  if (diff !== 0) return null;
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
