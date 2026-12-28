/* Pengpos — أدوات الواجهة العامة */
(function () {
  'use strict';

  const PP = (window.PP = window.PP || {});
  PP.state = { me: null, settings: null, modules: {}, type: null, csrf: null, user: null, openSession: null, products: [] };
  PP.views = PP.views || {};

  PP.$ = (sel, root) => (root || document).querySelector(sel);
  PP.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  PP.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  PP.money = function (n) {
    const v = Number(n) || 0;
    return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  PP.qty = function (n) {
    const v = Number(n) || 0;
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  };

  PP.dt = function (iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  };

  PP.dayStr = function (d) {
    const x = d ? new Date(d) : new Date();
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };

  PP.currency = () => (PP.state.settings && PP.state.settings.currency) || 'ج.م';

  PP.bytes = function (n) {
    const v = Number(n) || 0;
    if (v < 1024) return v + ' بايت';
    if (v < 1024 * 1024) return Math.round(v / 1024) + ' كيلو';
    return (Math.round((v / (1024 * 1024)) * 10) / 10) + ' ميجا';
  };

  PP.todayStr = () => PP.dayStr(new Date());

  PP.api = async function (method, path, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (PP.state.csrf) opts.headers['X-CSRF-Token'] = PP.state.csrf;
    const res = await fetch(path, opts);
    if (res.status === 401 && !/^\/api\/(login|recover)/.test(path)) {
      PP.state.me = null;
      if (window.PP.showLogin) window.PP.showLogin('انتهت الجلسة. سجل الدخول تاني.');
      throw new Error('انتهت الجلسة');
    }
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) data = await res.json();
    if (!res.ok) throw new Error((data && data.error) || 'حصل خطأ (' + res.status + ')');
    return data;
  };
  PP.get = (p) => PP.api('GET', p);
  PP.post = (p, b) => PP.api('POST', p, b);
  PP.put = (p, b) => PP.api('PUT', p, b);
  PP.del = (p) => PP.api('DELETE', p);

  PP.toast = function (msg, type) {
    const host = document.getElementById('toasts');
    if (!host) return;
    const t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    host.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity .3s';
      setTimeout(() => t.remove(), 320);
    }, type === 'err' ? 5200 : 3000);
  };

  PP.err = (e) => PP.toast((e && e.message) || 'حصل خطأ', 'err');

  /* ---------- modal ---------- */
  PP.modal = function (opts) {
    const root = document.getElementById('modal-root');
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head"><b>${PP.esc(opts.title || '')}</b><button class="x" data-close>✕</button></div>
      <div class="modal-body">${opts.body || ''}</div>
      ${opts.footer ? `<div class="modal-foot">${opts.footer}</div>` : ''}
    </div>`;
    root.appendChild(bg);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      bg.remove();
      document.removeEventListener('keydown', onKey);
      if (opts.onClose) {
        try {
          opts.onClose();
        } catch (e) {}
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    bg.addEventListener('click', (e) => {
      if (e.target === bg || e.target.closest('[data-close]')) close();
    });
    const api = { root: bg, close, body: bg.querySelector('.modal-body'), foot: bg.querySelector('.modal-foot') };
    if (opts.onOpen) opts.onOpen(api);
    const first = bg.querySelector('input:not([type=hidden]),select,textarea');
    if (first && !opts.noAutofocus) setTimeout(() => first.focus(), 60);
    return api;
  };

  PP.confirmBox = function (message, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const m = PP.modal({
        title: opts.title || 'تأكيد',
        body: `<div style="font-size:14.5px">${PP.esc(message)}</div>`,
        footer: `<button class="btn ${opts.danger ? 'danger' : ''}" data-yes>${PP.esc(opts.okText || 'تمام')}</button><button class="btn ghost" data-close>إلغاء</button>`,
        onOpen: (mm) => {
          mm.root.querySelector('[data-yes]').onclick = () => {
            mm.close();
            resolve(true);
          };
          mm.root.addEventListener('click', (e) => {
            if (e.target.closest('[data-close]')) resolve(false);
          });
        },
      });
      m.root.addEventListener('click', (e) => {
        if (e.target === m.root) resolve(false);
      });
    });
  };

  PP.formModal = function (opts) {
    // opts: title, fields:[{name,label,type,value,options,required,step,min,hint}], submitText, onSubmit(values, api)
    const fields = opts.fields || [];
    const html = fields
      .map((f) => {
        const id = 'f_' + f.name;
        if (f.type === 'select') {
          const opts2 = (f.options || []).map((o) => {
            const val = typeof o === 'object' ? o.value : o;
            const lbl = typeof o === 'object' ? o.label : o;
            return `<option value="${PP.esc(val)}" ${String(f.value) === String(val) ? 'selected' : ''}>${PP.esc(lbl)}</option>`;
          });
          return `<div class="field"><label for="${id}">${PP.esc(f.label)}</label><select class="input" id="${id}" name="${f.name}">${opts2.join('')}</select>${f.hint ? `<div class="hint">${PP.esc(f.hint)}</div>` : ''}</div>`;
        }
        if (f.type === 'textarea') {
          return `<div class="field"><label for="${id}">${PP.esc(f.label)}</label><textarea class="input" id="${id}" name="${f.name}" rows="2">${PP.esc(f.value || '')}</textarea></div>`;
        }
        if (f.type === 'checkbox') {
          return `<div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="${id}" name="${f.name}" ${f.value ? 'checked' : ''}> ${PP.esc(f.label)}</label></div>`;
        }
        return `<div class="field"><label for="${id}">${PP.esc(f.label)}</label><input class="input" id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${PP.esc(f.value == null ? '' : f.value)}" ${f.step ? `step="${f.step}"` : ''} ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} ${f.placeholder ? `placeholder="${PP.esc(f.placeholder)}"` : ''}>${f.hint ? `<div class="hint">${PP.esc(f.hint)}</div>` : ''}</div>`;
      })
      .join('');
    return new Promise((resolve) => {
      const m = PP.modal({
        title: opts.title,
        wide: opts.wide,
        body: `<form id="fm" autocomplete="off">${html}</form>`,
        footer: `<button class="btn" data-ok>${PP.esc(opts.submitText || 'حفظ')}</button><button class="btn ghost" data-close>إلغاء</button>`,
        onOpen: (mm) => {
          const form = mm.root.querySelector('#fm');
          const submit = async () => {
            const values = {};
            fields.forEach((f) => {
              const el = form.querySelector(`[name="${f.name}"]`);
              if (!el) return;
              if (f.type === 'checkbox') values[f.name] = el.checked;
              else if (f.type === 'number') values[f.name] = el.value === '' ? null : Number(el.value);
              else values[f.name] = el.value.trim();
            });
            const btn = mm.root.querySelector('[data-ok]');
            btn.disabled = true;
            try {
              if (opts.onSubmit) await opts.onSubmit(values, mm);
              mm.close();
              resolve(values);
            } catch (e) {
              btn.disabled = false;
              let box = mm.root.querySelector('.err');
              if (!box) {
                box = document.createElement('div');
                box.className = 'err';
                mm.body.prepend(box);
              }
              box.textContent = e.message || 'حصل خطأ';
            }
          };
          mm.root.querySelector('[data-ok]').onclick = submit;
          form.onsubmit = (e) => {
            e.preventDefault();
            submit();
          };
          mm.root.addEventListener('click', (e) => {
            if (e.target.closest('[data-close]')) resolve(null);
          });
        },
      });
      m.root.addEventListener('click', (e) => {
        if (e.target === m.root) resolve(null);
      });
    });
  };

  // The phone build has no server: print pages and exports are rendered
  // locally and handed to the browser as blob URLs.
  PP.printURL = async function (url) {
    const res = await fetch(url);
    if (!res.ok) {
      let msg = 'تعذر تجهيز صفحة الطباعة';
      try {
        const t = await res.text();
        const m = /<div[^>]*>([^<]+)<\/div>/.exec(t);
        if (m) msg = m[1];
      } catch (e) {}
      throw new Error(msg);
    }
    let html = await res.text();
    // the preview dialog carries its own print and close buttons
    html = html.replace(/<div class="toolbar">[\s\S]*?<\/div>/, '');
    return URL.createObjectURL(new Blob([html], { type: 'text/html; charset=utf-8' }));
  };

  PP.showPrint = async function (url, title) {
    let src;
    try {
      src = await PP.printURL(url);
    } catch (e) {
      return PP.err(e);
    }
    PP.modal({
      title: title || 'معاينة الطباعة',
      body: `<iframe id="ppFrame" src="${src}" style="width:100%;height:min(65vh,560px);border:1px solid var(--line);border-radius:10px;background:#fff"></iframe>
      <div class="hint">تقدر تطبع أو تحفظ PDF من الزرار، أو تقفل وتسيبها على الشاشة.</div>`,
      footer: `<button class="btn" id="pp-print">طباعة / حفظ PDF</button><button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (m) => {
        m.root.querySelector('#pp-print').onclick = () => {
          const f = m.root.querySelector('#ppFrame');
          try {
            f.contentWindow.focus();
            f.contentWindow.print();
          } catch (e) {
            PP.toast('افتح المعاينة في تاب جديد واطبع من هناك', 'warn');
          }
        };
      },
    });
  };

  PP.openPrint = async function (url) {
    if (window.matchMedia('(max-width: 820px)').matches) return PP.showPrint(url, 'الفاتورة');
    let src;
    try {
      src = await PP.printURL(url);
    } catch (e) {
      return PP.err(e);
    }
    const w = window.open(src, '_blank');
    if (!w) PP.toast('المتصفح منع فتح صفحة الطباعة. اسمح بالنوافذ المنبثقة.', 'warn');
  };

  PP.download = async function (url) {
    let res;
    try {
      res = await fetch(url);
    } catch (e) {
      return PP.err(e);
    }
    if (!res.ok) {
      try {
        const j = await res.json();
        PP.err(new Error(j.error || 'تعذر تجهيز الملف'));
      } catch (e) {
        PP.err(new Error('تعذر تجهيز الملف'));
      }
      return;
    }
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    let name = 'pengpos-file';
    const star = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const plain = /filename="?([^";]+)"?/.exec(cd);
    if (star) name = decodeURIComponent(star[1]);
    else if (plain) name = plain[1];
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 20000);
  };

  // تنزيل نص جاهز (زي ملف كود الاسترجاع) من غير سيرفر
  PP.downloadText = function (name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  };

  PP.debounce = function (fn, ms) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms || 250);
    };
  };

  PP.can = function (what) {
    const u = PP.state.user;
    if (!u) return false;
    if (u.role === 'owner') return true;
    const perms = u.perms || {};
    if (what === 'pos') return !!perms.sales;
    return !!perms[what];
  };

  PP.permList = [
    { key: 'sales', label: 'البيع ونقطة البيع' },
    { key: 'returns', label: 'المرتجعات' },
    { key: 'discounts', label: 'الخصومات' },
    { key: 'products', label: 'الأصناف' },
    { key: 'stock', label: 'المخزون والجرد' },
    { key: 'purchases', label: 'المشتريات' },
    { key: 'suppliers', label: 'الموردين' },
    { key: 'customers', label: 'العملاء' },
    { key: 'expenses', label: 'المصروفات' },
    { key: 'reports', label: 'التقارير' },
    { key: 'settings', label: 'الإعدادات' },
    { key: 'users', label: 'المستخدمين' },
  ];

  PP.catTree = function (categories) {
    const roots = categories.filter((c) => !c.parentId);
    return roots.map((r) => ({ cat: r, children: categories.filter((c) => c.parentId === r.id) }));
  };

  PP.catName = function (categories, id) {
    const c = (categories || []).find((x) => x.id === id);
    return c ? c.name : '—';
  };

  PP.catPath = function (categories, id) {
    const c = (categories || []).find((x) => x.id === id);
    if (!c) return '—';
    if (!c.parentId) return c.name;
    const p = (categories || []).find((x) => x.id === c.parentId);
    return p ? p.name + ' / ' + c.name : c.name;
  };

  PP.mod = (name) => !!(PP.state.modules && PP.state.modules[name]);
})();
