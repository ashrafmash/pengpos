/* Pengpos — الإقلاع، التسطيب، الدخول، الهيكل والتنقل */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const app = document.getElementById('app');

  const NAV = [
    { key: 'pos', label: 'نقطة البيع', icon: 'pos', view: 'pos', perm: 'sales', primary: true },
    { key: 'sales', label: 'الفواتير', icon: 'sales', view: 'sales', perm: 'sales', primary: true },
    { key: 'products', label: 'الأصناف', icon: 'products', view: 'products', perm: 'products', primary: true },
    { key: 'categories', label: 'التصنيفات', icon: 'tree', view: 'categories', perm: 'products' },
    { key: 'stock', label: 'المخزون', icon: 'stock', view: 'stock', perm: 'stock', primary: true },
    { key: 'stocktake', label: 'الجرد', icon: 'clipboard', view: 'stocktake', perm: 'stock' },
    { key: 'expiry', label: 'الصلاحية', icon: 'alert', view: 'expiry', perm: 'stock' },
    { key: 'purchases', label: 'المشتريات', icon: 'purchases', view: 'purchases', perm: 'purchases', owner: true },
    { key: 'suppliers', label: 'الموردين', icon: 'suppliers', view: 'suppliers', perm: 'suppliers', owner: true },
    { key: 'customers', label: 'العملاء', icon: 'customers', view: 'customers', perm: 'customers' },
    { key: 'expenses', label: 'المصروفات', icon: 'expenses', view: 'expenses', perm: 'expenses' },
    { key: 'cash', label: 'الوردية واليوم', icon: 'cash', view: 'cash', perm: 'sales' },
    { key: 'production', label: 'الإنتاج', icon: 'production', view: 'production', perm: 'products', module: 'production' },
    { key: 'jobs', label: 'عروض وأوامر', icon: 'jobs', view: 'jobs', perm: 'sales', module: 'jobs' },
    { key: 'reports', label: 'التقارير', icon: 'reports', view: 'reports', perm: 'reports', owner: true },
    { key: 'settings', label: 'الإعدادات', icon: 'settings', view: 'settings', perm: 'settings', owner: true },
  ];

  PP.navItems = function () {
    const isOwner = PP.state.user && PP.state.user.role === 'owner';
    return NAV.filter((n) => {
      if (n.perm && !PP.can(n.perm)) return false;
      if (n.module && !PP.mod(n.module)) return false;
      return true;
    });
  };

  function adopt(me) {
    PP.state.me = me;
    PP.state.user = me.user;
    PP.state.csrf = me.csrf;
    PP.state.settings = me.settings;
    PP.state.modules = me.modules || {};
    PP.state.type = me.shopType;
    PP.state.openSession = me.openSession;
    PP.state.dayLocked = !!me.dayLocked;
  }
  PP.adopt = adopt;

  /* ================= كود استرجاع كلمة السر ================= */
  function recoveryFileText(code) {
    const shop = (PP.state.settings && PP.state.settings.shopName) || '';
    return [
      'كود استرجاع كلمة السر — Pengpos',
      '--------------------------------',
      'المحل: ' + shop,
      'التاريخ: ' + new Date().toLocaleString('ar-EG'),
      'كود الاسترجاع: ' + code,
      '',
      'لو نسيت كلمة سر المالك: افتح البرنامج، من شاشة الدخول اضغط «نسيت كلمة السر؟»،',
      'واكتب الكود ده مع كلمة سر جديدة. الكود بيتغير بعد كل استخدام.',
      '',
      'احتفظ بالملف ده بعيد عن التليفون نفسه (درايف، فلاشة، أو ورقة في مكان آمن).',
      'من غيره مفيش طريق لفتح البرنامج لو كلمة السر ضاعت، لأن البيانات على الجهاز بس.',
    ].join('\n');
  }

  function showRecoveryCode(code, opts) {
    opts = opts || {};
    const shop = (PP.state.settings && PP.state.settings.shopName) || '';
    PP.modal({
      title: opts.first ? 'كود استرجاع كلمة السر — اكتبه دلوقتي' : 'كود استرجاع جديد',
      body: `<div class="alert warn">ده الطريق الوحيد لفتح البرنامج لو نسيت كلمة السر: البرنامج بيشتغل من غير إنترنت ومفيش إيميل يبعت كود. الكود بيتعرض مرة واحدة بس ومش بيتخزن في البرنامج بشكل مقروء.</div>
        <div id="recCode" style="font-family:ui-monospace,monospace;font-size:21px;letter-spacing:2px;text-align:center;padding:14px 8px;border:1px dashed var(--line-strong);border-radius:10px;direction:ltr;background:var(--surface-2)">${PP.esc(code)}</div>
        <div class="hint">انزّل ملف الاسترجاع واحفظه بره التليفون، أو اكتب الكود على ورقة.</div>`,
      footer: `<button class="btn" id="recCopy">نسخ الكود</button><button class="btn" id="recDl">تنزيل ملف الاسترجاع</button><button class="btn ok" data-close>حفظته</button>`,
      noAutofocus: true,
      onOpen: (m) => {
        m.root.querySelector('#recCopy').onclick = async () => {
          try {
            await navigator.clipboard.writeText(code);
            PP.toast('اتنسخ الكود', 'ok');
          } catch (e) {
            PP.toast('انسخه بإيدك من فوق', 'warn');
          }
        };
        m.root.querySelector('#recDl').onclick = () => {
          PP.downloadText('pengpos-recovery-' + (shop ? 'shop' : 'code') + '.txt', recoveryFileText(code));
        };
      },
    });
  }
  PP.showRecoveryCode = showRecoveryCode;

  /* ================= setup wizard ================= */
  function showSetup(status) {
    const types = status.types || [];
    let chosen = 'grocery';
    app.className = '';
    app.innerHTML = `<div class="auth-wrap"><div class="auth-card" style="max-width:620px">
      <div class="auth-logo"><div class="peng"><img src="img/penguin.svg" alt="" width="28" height="28"></div><div><b>Pengpos</b><span>برنامج نقاط بيع عربي للمحلات الصغيرة — من Penglake</span></div></div>
      <div class="alert info">أول مرة تفتح البرنامج. اختار نوع محلك واعمل حساب المالك، وبعدها البرنامج يظبط نفسه على شغلك.</div>
      <form id="setup">
        <div class="field"><label>اسم المحل</label><input class="input" name="shopName" placeholder="مثال: بقالة النور" required></div>
        <div class="field"><label>نوع المحل</label>
          <div class="type-cards" id="types">${types
            .map(
              (t) => `<div class="type-card ${t.key === chosen ? 'active' : ''}" data-type="${PP.esc(t.key)}">
              <div class="ic">${PP.typeIcon(t.key, 26)}</div><div class="nm">${PP.esc(t.name)}</div><div class="ds">${PP.esc(t.desc)}</div></div>`
            )
            .join('')}</div>
          <div class="hint" id="typeHint"></div>
        </div>
        <div class="grid c2">
          <div class="field"><label>اسم صاحب المحل</label><input class="input" name="ownerName" placeholder="الاسم" required></div>
          <div class="field"><label>اسم المستخدم للدخول</label><input class="input" name="username" placeholder="admin" required dir="ltr" style="text-align:left"></div>
        </div>
        <div class="grid c2">
          <div class="field"><label>كلمة السر (8 حروف على الأقل)</label><input class="input" type="password" name="password" required minlength="8"></div>
          <div class="field"><label>تأكيد كلمة السر</label><input class="input" type="password" name="password2" required minlength="8"></div>
        </div>
        <div class="field"><label>رقم سري للكاشير (اختياري — 4 لـ 6 أرقام)</label><input class="input" name="pin" inputmode="numeric" placeholder="يفضل تسيبه فاضي دلوقتي" dir="ltr" style="text-align:left"></div>
        <div class="field"><label>الطباعة — عندك طابعة؟</label>
          <div class="type-cards" id="printCards" style="grid-template-columns:repeat(2,1fr)">
            <div class="type-card active" data-print="screen"><div class="nm">بدون طابعة</div><div class="ds">الفاتورة على الشاشة + حفظ PDF</div></div>
            <div class="type-card" data-print="thermal80"><div class="nm">حرارية 80 مم</div><div class="ds">رول 80 مم</div></div>
            <div class="type-card" data-print="thermal58"><div class="nm">حرارية 58 مم</div><div class="ds">رول صغير</div></div>
            <div class="type-card" data-print="a4"><div class="nm">ورقة A4</div><div class="ds">طابعة عادية</div></div>
          </div>
          <div class="hint">تقدر تغيّرها في أي وقت من شريط نقطة البيع أو من الإعدادات.</div>
        </div>
        <div id="setupErr"></div>
        <button class="btn lg block" type="submit">تسطيب وبدء الشغل</button>
      </form>
      <div class="hint">البيانات بتتحفظ على الجهاز ده بس، والبرنامج بيشتغل من غير إنترنت.</div>
      <div class="hint center" style="margin-top:6px">الإصدار ${PP.esc(PP.state.version || '')}</div>
    </div></div>`;

    let printMode = 'screen';
    const printCards = $('#printCards');
    if (printCards) {
      printCards.addEventListener('click', (e) => {
        const c = e.target.closest('[data-print]');
        if (!c) return;
        printMode = c.dataset.print;
        PP.$$('.type-card', printCards).forEach((x) => x.classList.toggle('active', x === c));
      });
    }
    const typeBox = $('#types');
    const hint = $('#typeHint');
    const setHint = () => {
      const t = types.find((x) => x.key === chosen);
      if (!t) return;
      const mods = Object.keys(t.modules).filter((k) => t.modules[k]);
      const names = { weight: 'بيع بالوزن', barcode: 'باركود', credit: 'بيع بالأجل', recipes: 'وصفات', production: 'إنتاج', jobs: 'أوامر شغل', quotes: 'عروض أسعار', tiers: 'أسعار جملة', roast: 'تحميص' };
      hint.textContent = 'هيتظبط على: ' + mods.map((m) => names[m]).join('، ') + ' · وحدات: ' + t.units.join('، ');
    };
    setHint();
    typeBox.addEventListener('click', (e) => {
      const card = e.target.closest('[data-type]');
      if (!card) return;
      chosen = card.dataset.type;
      PP.$$('.type-card', typeBox).forEach((c) => c.classList.toggle('active', c.dataset.type === chosen));
      setHint();
    });

    $('#setup').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const err = $('#setupErr');
      err.innerHTML = '';
      if (f.password.value !== f.password2.value) {
        err.innerHTML = '<div class="err">كلمتا السر مش متطابقتين</div>';
        return;
      }
      const btn = f.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const res = await PP.post('/api/setup', {
          shopName: f.shopName.value,
          shopType: chosen,
          ownerName: f.ownerName.value,
          username: f.username.value,
          password: f.password.value,
          pin: f.pin.value,
          printMode,
        });
        PP.state.csrf = res.csrf;
        const me = await PP.get('/api/me');
        adopt(me);
        PP.toast('تم التسطيب. أهلاً بيك!', 'ok');
        renderShell();
        location.hash = '#/pos';
        route();
        if (res.recoveryCode) showRecoveryCode(res.recoveryCode, { first: true });
      } catch (ex) {
        btn.disabled = false;
        err.innerHTML = `<div class="err">${PP.esc(ex.message)}</div>`;
      }
    });
  }

  /* ================= login ================= */
  function showLogin(msg) {
    app.className = '';
    app.innerHTML = `<div class="auth-wrap"><div class="auth-card">
      <div class="auth-logo"><div class="peng"><img src="img/penguin.svg" alt="" width="28" height="28"></div><div><b>Pengpos</b><span id="shopLabel">تسجيل الدخول</span></div></div>
      ${msg ? `<div class="alert info">${PP.esc(msg)}</div>` : ''}
      <div class="tabs" style="margin-bottom:14px">
        <button class="tab active" data-mode="user">باسم المستخدم</button>
        <button class="tab" data-mode="pin">بالرقم السري (كاشير)</button>
      </div>
      <form id="loginUser">
        <div class="field"><label>اسم المستخدم</label><input class="input" name="username" dir="ltr" style="text-align:left" required></div>
        <div class="field"><label>كلمة السر</label><input class="input" type="password" name="password" required></div>
        <div id="loginErr"></div>
        <button class="btn lg block" type="submit">دخول</button>
      </form>
      <div id="pinBox" style="display:none">
        <div class="pin-dots" id="dots">${'<i></i>'.repeat(6)}</div>
        <div class="pinpad" id="pad"></div>
        <div class="btn-row" style="margin-top:10px"><button class="btn ghost block" id="pinClear">مسح</button></div>
        <div id="pinErr"></div>
      </div>
      <button class="btn ghost block" id="forgotBtn" style="margin-top:10px">نسيت كلمة السر؟</button>
      <div id="installBox" style="margin-top:10px"></div>
      <div class="hint center" style="margin-top:8px">الإصدار ${PP.esc(PP.state.version || '')}</div>
    </div></div>`;

    const tabs = PP.$$('.tab');
    tabs.forEach((t) =>
      t.addEventListener('click', () => {
        tabs.forEach((x) => x.classList.toggle('active', x === t));
        const mode = t.dataset.mode;
        $('#loginUser').style.display = mode === 'user' ? '' : 'none';
        $('#pinBox').style.display = mode === 'pin' ? '' : 'none';
      })
    );

    $('#forgotBtn').onclick = () => forgotPassword();
    if (PP.install) PP.install.mount($('#installBox'));

    $('#loginUser').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const btn = f.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        await PP.post('/api/login', { username: f.username.value, password: f.password.value });
        const me = await PP.get('/api/me');
        adopt(me);
        renderShell();
        route();
      } catch (ex) {
        btn.disabled = false;
        $('#loginErr').innerHTML = `<div class="err">${PP.esc(ex.message)}</div>`;
      }
    });

    // pin pad
    let pin = '';
    const dots = $('#dots');
    const drawDots = () => PP.$$('#dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
    const pad = $('#pad');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '↵'].forEach((k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = k === 'C' ? '⌫' : k === '↵' ? 'دخول' : k;
      b.onclick = async () => {
        if (k === 'C') {
          pin = pin.slice(0, -1);
          drawDots();
          return;
        }
        if (k === '↵') {
          if (pin.length < 4) return;
          try {
            await PP.post('/api/login', { pin });
            const me = await PP.get('/api/me');
            adopt(me);
            renderShell();
            route();
          } catch (ex) {
            $('#pinErr').innerHTML = `<div class="err">${PP.esc(ex.message)}</div>`;
            pin = '';
            drawDots();
          }
          return;
        }
        if (pin.length >= 6) return;
        pin += k;
        drawDots();
        $('#pinErr').innerHTML = '';
        if (pin.length === 6) {
          // auto submit at 6 digits
          setTimeout(async () => {
            try {
              await PP.post('/api/login', { pin });
              const me = await PP.get('/api/me');
              adopt(me);
              renderShell();
              route();
            } catch (ex) {
              $('#pinErr').innerHTML = `<div class="err">${PP.esc(ex.message)}</div>`;
              pin = '';
              drawDots();
            }
          }, 80);
        }
      };
      pad.appendChild(b);
    });
    $('#pinClear').onclick = () => {
      pin = '';
      drawDots();
    };
  }
  PP.showLogin = showLogin;

  // نداء مباشر من غير PP.api: الخطأ 401 هنا معناه «كود غلط» مش «الجلسة انتهت»
  async function rawPost(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) throw new Error((data && data.error) || 'حصل خطأ (' + res.status + ')');
    return data || {};
  }

  function forgotPassword() {
    PP.modal({
      title: 'استرجاع كلمة السر',
      body: `<div class="alert info">اكتب كود الاسترجاع اللي ظهر وقت التسطيب، وحدد كلمة سر جديدة. الكود بيتغير بعد كل استخدام.</div>
        <div class="field"><label>كود الاسترجاع</label><input class="input" id="rcCode" dir="ltr" style="text-align:left" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off"></div>
        <div class="field"><label>كلمة السر الجديدة (8 حروف على الأقل)</label><input class="input" type="password" id="rcPass" autocomplete="new-password"></div>
        <div class="field"><label>تأكيد كلمة السر</label><input class="input" type="password" id="rcPass2" autocomplete="new-password"></div>
        <div id="rcErr"></div>`,
      footer: `<button class="btn ok" id="rcGo">تغيير كلمة السر</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (m) => {
        m.root.querySelector('#rcGo').onclick = async () => {
          const code = m.body.querySelector('#rcCode').value;
          const p1 = m.body.querySelector('#rcPass').value;
          const p2 = m.body.querySelector('#rcPass2').value;
          const err = m.body.querySelector('#rcErr');
          const btn = m.root.querySelector('#rcGo');
          err.innerHTML = '';
          if (p1 !== p2) {
            err.innerHTML = '<div class="err">كلمتا السر مش متطابقتين</div>';
            return;
          }
          btn.disabled = true;
          try {
            const r = await rawPost('/api/recover', { code: code, password: p1 });
            m.close();
            if (r.recoveryCode) showRecoveryCode(r.recoveryCode, { first: false });
            PP.toast('اتغيرت كلمة السر. سجل الدخول بالجديدة.', 'ok');
            const f = $('#loginUser');
            if (f && r.username) f.username.value = r.username;
          } catch (e) {
            btn.disabled = false;
            err.innerHTML = `<div class="err">${PP.esc(e.message)}</div>`;
          }
        };
      },
    });
  }

  /* ================= shell ================= */
  function renderShell() {
    const s = PP.state.settings;
    app.className = '';
    app.innerHTML = `<div class="shell">
      <aside class="sidebar">
        <div class="side-brand"><div class="peng"><img src="img/penguin.svg" alt="" width="26" height="26"></div><div><b>Pengpos</b><span>${PP.esc(s.shopName)}</span></div></div>
        <nav id="nav"></nav>
        <div class="side-foot">
          <div style="margin-bottom:6px">${PP.esc(PP.state.user.name)} · ${PP.state.user.role === 'owner' ? 'مالك' : 'كاشير'}</div>
          <button class="nav-item danger" id="logoutBtn"><span class="ico">${PP.svg('logout',18)}</span> خروج</button>
        </div>
      </aside>
      <div class="main">
        <div class="topbar">
          <h1 id="pageTitle">نقطة البيع</h1>
          <div class="spacer"></div>
          <div class="who"><button class="pill danger" id="expiryPill" style="display:none"></button><span id="cashState" class="tag">—</span><div class="avatar">${PP.esc((PP.state.user.name || '؟').slice(0, 1))}</div><span id="userName">${PP.esc(PP.state.user.name)}</span></div>
        </div>
        <div class="content" id="view"></div>
      </div>
    </div>`;

    const nav = $('#nav');
    const items = PP.navItems();
    items.forEach((n) => {
      const b = document.createElement('button');
      b.className = 'nav-item' + (n.primary ? ' nav-primary' : '');
      b.dataset.view = n.view;
      b.innerHTML = `<span class="ico">${PP.svg(n.icon, 18)}</span><span>${PP.esc(n.label)}</span>`;
      b.onclick = () => {
        location.hash = '#/' + n.view;
      };
      nav.appendChild(b);
    });
    // على الموبايل: 4 شاشات أساسية وزرار «المزيد» بيفتح الباقي — عشان مفيش
    // اسم تاب يتقص على شاشة 412 بكسل
    const more = document.createElement('button');
    more.className = 'nav-item nav-more';
    more.innerHTML = `<span class="ico">${PP.svg('more', 18)}</span><span>المزيد</span>`;
    more.onclick = () => openMoreSheet();
    nav.appendChild(more);

    $('#logoutBtn').onclick = async () => {
      try {
        await PP.post('/api/logout', {});
      } catch (e) {}
      PP.state.user = null;
      showLogin('تم الخروج');
    };

    updateCashBadge();
    updateExpiryPill(PP.state.me);
    window.addEventListener('hashchange', route);
  }

  function openMoreSheet() {
    const rest = PP.navItems().filter((n) => !n.primary);
    if (!rest.length) return PP.toast('مفيش شاشات تانية', 'warn');
    PP.modal({
      title: 'باقي الشاشات',
      body: `<div class="more-grid">${rest
        .map((n) => `<button class="more-item" data-more-view="${n.view}"><span class="ico">${PP.svg(n.icon, 22)}</span><span>${PP.esc(n.label)}</span></button>`)
        .join('')}</div>`,
      footer: `<button class="btn ghost" data-close>إغلاق</button>`,
      noAutofocus: true,
      onOpen: (m) => {
        PP.$$('[data-more-view]', m.root).forEach((b) => {
          b.onclick = () => {
            const v = b.dataset.moreView;
            m.close();
            PP.go(v);
          };
        });
      },
    });
  }
  PP.openMoreSheet = openMoreSheet;

  PP.renderShell = renderShell;

  // the one alert he should not have to go looking for: something has gone off
  function updateExpiryPill(me) {
    const el = $('#expiryPill');
    if (!el) return;
    const ex = (me && me.expiry) || {};
    const expired = Number(ex.expired) || 0;
    const soon = Number(ex.soon) || 0;
    if (!expired && !soon) {
      el.style.display = 'none';
      return;
    }
    el.style.display = '';
    el.className = 'pill ' + (expired ? 'danger' : '');
    el.textContent = expired ? `منتهي: ${expired}` : `قرب ينتهي: ${soon}`;
    el.title = 'افتح شاشة الصلاحية';
    el.onclick = () => PP.go('expiry');
  }
  PP.updateExpiryPill = updateExpiryPill;

  function updateCashBadge() {
    const el = $('#cashState');
    if (!el) return;
    const s = PP.state.openSession;
    if (s) {
      el.className = 'tag ok';
      el.textContent = 'وردية مفتوحة';
    } else {
      el.className = 'tag warn';
      el.textContent = 'مفيش وردية';
    }
  }
  PP.updateCashBadge = updateCashBadge;

  async function refreshMe() {
    const me = await PP.get('/api/me');
    adopt(me);
    updateCashBadge();
    updateExpiryPill(me);
    return me;
  }
  PP.refreshMe = refreshMe;

  /* ================= router ================= */
  let currentView = null;
  async function route() {
    if (!PP.state.user) return;
    const hash = (location.hash || '#/pos').replace(/^#\//, '');
    const key = hash.split('?')[0] || 'pos';
    const items = PP.navItems();
    const item = items.find((n) => n.view === key) || items[0];
    if (!item) return;
    PP.$$('.nav-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === item.view));
    $('#pageTitle').textContent = item.label;
    const view = PP.views[item.view];
    const host = $('#view');
    if (!view) {
      host.innerHTML = '<div class="empty">الشاشة دي لسه مش متاحة.</div>';
      return;
    }
    currentView = item.view;
    // close any dialog left open from the previous screen
    document.querySelectorAll('.modal-bg').forEach((el) => el.remove());
    host.innerHTML = '<div class="empty">جاري التحميل…</div>';
    try {
      await view.render(host);
    } catch (e) {
      host.innerHTML = `<div class="alert danger">${PP.esc(e.message || 'حصل خطأ')}</div>`;
      PP.err(e);
    }
    // the expiry alert and the shift badge follow the data, not only the login
    PP.get('/api/me')
      .then((me) => {
        PP.state.me = me;
        PP.state.openSession = me.openSession;
        updateExpiryPill(me);
        updateCashBadge();
      })
      .catch(() => {});
  }
  PP.route = route;
  PP.go = (v) => {
    location.hash = '#/' + v;
  };

  /* ================= boot ================= */
  (async function boot() {
    try {
      const status = await PP.get('/api/status');
      PP.state.version = status.version || '';
      if (!status.installed) {
        showSetup(status);
        return;
      }
      try {
        const me = await PP.get('/api/me');
        adopt(me);
        renderShell();
        route();
      } catch (e) {
        showLogin();
      }
    } catch (e) {
      app.innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="err">تعذر الاتصال بالبرنامج: ${PP.esc(e.message)}</div>
      <div class="hint">اتأكد إن نافذة البرنامج (السيرفر) شغالة، وبعدين حدّث الصفحة.</div></div></div>`;
    }
  })();
})();
