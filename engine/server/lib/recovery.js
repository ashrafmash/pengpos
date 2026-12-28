'use strict';
// كود استرجاع كلمة السر: بيتولد وقت التسطيب، بيتعرض مرة واحدة، وبيتحفظ
// بصمته (hash) على حساب المالك. من غيره مفيش طريق للداتا لو كلمة السر ضاعت،
// والبرنامج شغال أوفلاين فمفيش إيميل يبعت كود.

const crypto = require('crypto');

// بدون الحروف والأرقام اللي بتتلخبط في الكتابة (0/O، 1/I/L)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function makeCode(groups) {
  const n = (groups || 4) * 4;
  const bytes = crypto.randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out.match(/.{4}/g).join('-');
}

function normalize(code) {
  return String(code == null ? '' : code)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

module.exports = { makeCode, normalize, ALPHABET };
