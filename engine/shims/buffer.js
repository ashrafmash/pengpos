'use strict';
// Minimal Buffer for the browser: only what the Pengpos server code touches
// (utf8/hex/base64 conversions, concat, alloc, length, byte access).

const enc = new TextEncoder();
const dec = new TextDecoder();

function hexToBytes(h) {
  h = String(h).replace(/[^0-9a-fA-F]/g, '');
  if (h.length % 2) h = '0' + h;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

function bytesToHex(b) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

function b64ToBytes(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(b) {
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin);
}

class Buf extends Uint8Array {
  toString(encoding) {
    const e = (encoding || 'utf8').toLowerCase();
    if (e === 'hex') return bytesToHex(this);
    if (e === 'base64') return bytesToB64(this);
    if (e === 'binary' || e === 'latin1') {
      let s = '';
      for (let i = 0; i < this.length; i++) s += String.fromCharCode(this[i]);
      return s;
    }
    return dec.decode(this);
  }
  toJSON() {
    return { type: 'Buffer', data: Array.from(this) };
  }
}

function from(v, encoding) {
  if (v instanceof Buf) return new Buf(v);
  if (typeof v === 'string') {
    const e = (encoding || 'utf8').toLowerCase();
    if (e === 'hex') return new Buf(hexToBytes(v));
    if (e === 'base64') return new Buf(b64ToBytes(v));
    return new Buf(enc.encode(v));
  }
  if (v instanceof ArrayBuffer) return new Buf(new Uint8Array(v));
  if (v && v.buffer instanceof ArrayBuffer && typeof v.byteLength === 'number') return new Buf(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  if (Array.isArray(v)) return new Buf(Uint8Array.from(v));
  return new Buf(0);
}

function alloc(n, fill) {
  const b = new Buf(n);
  if (fill) b.fill(fill);
  return b;
}

function concat(list, total) {
  const n = total != null ? total : list.reduce((s, x) => s + x.length, 0);
  const out = new Buf(n);
  let o = 0;
  for (const x of list) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

function byteLength(s) {
  return enc.encode(String(s)).length;
}

const Buffer = { from, alloc, concat, byteLength, isBuffer: (x) => x instanceof Buf, Buf };
Buffer.prototype = Buf.prototype;

module.exports = Buffer;
module.exports.Buffer = Buf;
module.exports.hexToBytes = hexToBytes;
module.exports.bytesToHex = bytesToHex;
module.exports.bytesToB64 = bytesToB64;
module.exports.b64ToBytes = b64ToBytes;

// The server code uses the global Buffer (Node provides it); expose it here too.
if (typeof globalThis !== 'undefined' && !globalThis.Buffer) globalThis.Buffer = Buffer;
