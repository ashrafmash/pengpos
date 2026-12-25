'use strict';

class ApiError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || null;
  }
}

function route(pattern) {
  // '/api/products/:id' -> regex + param names
  const names = [];
  const rx = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        names.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { rx: new RegExp('^' + rx + '$'), names };
}

class Router {
  constructor() {
    this.routes = [];
  }
  add(method, pattern, handler, opts = {}) {
    const { rx, names } = route(pattern);
    this.routes.push({ method, rx, names, handler, opts });
  }
  get(p, h, o) {
    this.add('GET', p, h, o);
  }
  post(p, h, o) {
    this.add('POST', p, h, o);
  }
  put(p, h, o) {
    this.add('PUT', p, h, o);
  }
  del(p, h, o) {
    this.add('DELETE', p, h, o);
  }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.rx.exec(pathname);
      if (m) {
        const params = {};
        r.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])));
        return { handler: r.handler, params, opts: r.opts };
      }
    }
    return null;
  }
}

function requirePerm(ctx, key) {
  const u = ctx.user;
  if (!u) throw new ApiError(401, 'لازم تسجل الدخول');
  if (u.role === 'owner') return true;
  if (!u.perms || !u.perms[key]) throw new ApiError(403, 'مالكش صلاحية للجزء ده');
  return true;
}

module.exports = { Router, ApiError, requirePerm };
