'use strict';
function norm(p) {
  const abs = p.startsWith('/');
  const parts = [];
  for (const seg of String(p).split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  return (abs ? '/' : '') + parts.join('/');
}
function join(...args) {
  return norm(args.filter((x) => x != null && x !== '').join('/'));
}
function dirname(p) {
  const s = norm(p);
  const i = s.lastIndexOf('/');
  return i <= 0 ? (i === 0 ? '/' : '.') : s.slice(0, i);
}
function basename(p, ext) {
  const s = String(p).split('/').pop();
  return ext && s.endsWith(ext) ? s.slice(0, -ext.length) : s;
}
function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
}
function resolve(...args) {
  let out = '';
  for (const a of args) {
    if (!a) continue;
    out = a.startsWith('/') ? a : out + '/' + a;
  }
  return norm(out || '/');
}
module.exports = { join, dirname, basename, extname, resolve, normalize: norm };
