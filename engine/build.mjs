// Bundles the desktop build's server modules + the browser shims into js/engine.js
import fs from 'fs';
import path from 'path';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(ROOT, '..', 'js', 'engine.js');

// virtual id -> real file
const OVERRIDES = {
  'server/lib/auth.js': 'auth.browser.js',
  'server/lib/seed.js': 'seed.browser.js',
  'server/lib/store.js': 'store.browser.js',
  'server/lib/xlsx.js': 'xlsx.browser.js',
  'server/routes/auth.js': 'routes-auth.browser.js',
  'server/lib/idb.js': 'idb.js',
  'package.json': 'server/package.json',
};
const NODE = {
  crypto: 'shims/crypto.js',
  buffer: 'shims/buffer.js',
  fs: 'shims/fs.js',
  path: 'shims/path.js',
};

const modules = {}; // id -> source
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function realPathFor(id) {
  if (OVERRIDES[id]) return path.join(ROOT, OVERRIDES[id]);
  return path.join(ROOT, id);
}

function resolveId(fromId, spec) {
  if (NODE[spec]) return NODE[spec];
  if (!spec.startsWith('.')) return spec;
  const base = fromId.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') base.pop();
    else base.push(seg);
  }
  let id = base.join('/');
  if (isFile(realPathFor(id))) return id;
  for (const ext of ['.js', '.json']) if (isFile(realPathFor(id + ext))) return id + ext;
  if (isFile(realPathFor(id + '/index.js'))) return id + '/index.js';
  throw new Error(`cannot resolve ${spec} from ${fromId}`);
}

function add(id) {
  if (modules[id]) return;
  const file = realPathFor(id);
  if (!isFile(file)) throw new Error('missing module ' + id + ' -> ' + file);
  let src = fs.readFileSync(file, 'utf8');
  modules[id] = src;
  if (id.endsWith('.json')) return;
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(src))) add(resolveId(id, m[1]));
}

add('server/entry.js');

const parts = [];
for (const [id, src] of Object.entries(modules)) {
  if (id.endsWith('.json')) {
    parts.push(`${JSON.stringify(id)}: function(module){ module.exports = ${src.trim()}; }`);
  } else {
    parts.push(`${JSON.stringify(id)}: function(module, exports, require){\n${src}\n}`);
  }
}

const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8')).version;
const bundle = `/* Pengpos ${VERSION} — phone build engine.
   Runs the desktop build's own server logic inside the browser, over IndexedDB. */
(function () {
'use strict';
var __mods = {
${parts.join(',\n')}
};
var __cache = {};
var __NODE = ${JSON.stringify(NODE)};
function __resolve(fromId, spec) {
  if (__NODE[spec]) return __NODE[spec];
  if (spec.charAt(0) !== '.') return spec;
  var base = fromId.split('/').slice(0, -1);
  spec.split('/').forEach(function (seg) {
    if (!seg || seg === '.') return;
    if (seg === '..') base.pop(); else base.push(seg);
  });
  var id = base.join('/');
  if (__mods[id]) return id;
  if (__mods[id + '.js']) return id + '.js';
  if (__mods[id + '.json']) return id + '.json';
  return id;
}
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  if (!__mods[id]) throw new Error('module not found: ' + id);
  var m = { exports: {} };
  __cache[id] = m;
  __mods[id](m, m.exports, function (spec) { return __require(__resolve(id, spec)); });
  return m.exports;
}
window.__ppRequire = __require;
window.PPEngine = __require('server/entry.js');
})();
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, bundle);

// رقم النسخة في مكان واحد بس: server/package.json. ملف الـservice worker
// بياخد نفس الرقم، فالكاش بيتغيّر مع كل نسخة جديدة وما بيفضلش يخدم كود قديم.
const SW = path.join(ROOT, '..', 'sw.js');
try {
  let sw = fs.readFileSync(SW, 'utf8');
  const cur = /const VERSION = 'pengpos-([^']*)';/.exec(sw);
  const suffix = cur && /-phone-(\d+)$/.exec(cur[1]) ? /-phone-(\d+)$/.exec(cur[1])[1] : '1';
  const next = `const VERSION = 'pengpos-${VERSION}-phone-${suffix}';`;
  if (cur && cur[0] !== next) {
    sw = sw.replace(cur[0], next);
    fs.writeFileSync(SW, sw);
    console.log('sw cache:', next);
  }
} catch (e) {
  console.warn('sw.js not updated:', e.message);
}
console.log('modules:', Object.keys(modules).length);
console.log('bytes:', bundle.length);
for (const id of Object.keys(modules)) console.log('  ', id);
