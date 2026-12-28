/* الإعدادات والمستخدمين والنسخ الاحتياطي */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  let lastTab = 'general';

  async function render(host) {
    const [me, users] = await Promise.all([PP.get('/api/me'), PP.get('/api/users')]);
    const s = me.settings;
    const t = me.shopType;
    host.innerHTML = `<div class="page-head"><h2>الإعدادات</h2><div class="spacer"></div></div>
    <div class="tabs">
      <button class="tab active" data-tab="general">عام</button>
      <button class="tab" data-tab="receipt">الفاتورة والطابعة</button>
      <button class="tab" data-tab="users">المستخدمين</button>
      <button class="tab" data-tab="backup">النسخ الاحتياطي</button>
      <button class="tab" data-tab="about">عن البرنامج</button>
    </div>
    <div id="tabBody"></div>`;

    const body = host.querySelector('#tabBody');
    const tabs = $$('.tab', host);
    const go = (name) => {
      lastTab = name;
      tabs.forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
      if (name === 'general') generalTab(body, s, t);
      if (name === 'receipt') receiptTab(body, s);
      if (name === 'users') usersTab(body, users.users);
      if (name === 'backup') backupTab(body, me);
      if (name === 'about') aboutTab(body, me);
    };
    tabs.forEach((x) => (x.onclick = () => go(x.dataset.tab)));
    go(lastTab);
  }

  async function generalTab(body, s, t) {
    body.innerHTML = `<div class="grid c2">
      <div class="card"><h3>بيانات المحل</h3>
        <div class="field"><label>اسم المحل</label><input class="input" id="shopName" value="${PP.esc(s.shopName)}"></div>
        <div class="field"><label>الهاتف</label><input class="input" id="phone" value="${PP.esc(s.phone || '')}" dir="ltr" style="text-align:left"></div>
        <div class="field"><label>العنوان</label><input class="input" id="address" value="${PP.esc(s.address || '')}"></div>
        <div class="field"><label>العملة</label><input class="input" id="currency" value="${PP.esc(s.currency)}"></div>
        <button class="btn" id="saveGeneral">حفظ</button>
      </div>
      <div class="card"><h3>نوع المحل</h3>
        <div class="alert info">نوع المحل الحالي: <b>${PP.esc(t.name)}</b> — ${PP.esc(t.desc)}</div>
        <div class="field"><label>تغيير النوع</label><select class="input" id="shopType">${['grocery', 'plumbing', 'ful', 'bakery', 'hardware', 'muqalla']
          .map((k) => k)
          .map((k) => `<option value="${k}" ${k === s.shopType ? 'selected' : ''}>${PP.esc(PP.state.type && k === s.shopType ? PP.state.type.name : k)}</option>`)
          .join('')}</select>
          <div class="hint">تغيير النوع بيغيّر الشاشات المتاحة (الوزن، الوصفات، أوامر الشغل…) من غير ما يمسح أي بيانات.</div></div>
        <button class="btn ghost" id="saveType">تغيير النوع</button>
        <hr style="border:0;border-top:1px solid var(--line);margin:14px 0">
        <h3>قواعد البيع</h3>
        <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="negStock" ${s.allowNegativeStock ? 'checked' : ''}> السماح بالبيع بأكثر من المخزون</label></div>
        <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="cashDisc" ${s.cashierCanDiscount ? 'checked' : ''}> السماح للكاشير بالخصم</label></div>
        <div class="field"><label>أقصى خصم للكاشير %</label><input class="input" id="maxDisc" type="number" min="0" max="100" value="${s.maxDiscountPercent}"></div>
        <div class="field"><label>حد التنبيه الافتراضي للمخزون</label><input class="input" id="lowStock" type="number" step="0.001" value="${s.lowStockDefault}"></div>
        <div class="field"><label>التنبيه قبل انتهاء الصلاحية بكام يوم</label><input class="input" id="expDays" type="number" min="1" max="365" value="${s.expiryAlertDays || 30}"><div class="hint">بيظهر تنبيه في الشريط العلوي وشاشة «الصلاحية» قبل المدة دي.</div></div>
        <button class="btn" id="saveRules">حفظ القواعد</button>
        <hr style="border:0;border-top:1px solid var(--line);margin:14px 0">
        <h3>قوائم الأسعار</h3>
        <div class="grid c3">
          ${(s.priceLists || []).map((l, i) => `<div class="field"><label>القائمة ${i + 1}</label><input class="input plName" data-id="${l.id}" value="${PP.esc(l.name)}"></div>`).join('')}
        </div>
        <button class="btn ghost" id="saveLists">حفظ أسماء القوائم</button>
        <div class="hint">كل صنف ليه سعر في كل قائمة، والعميل بيتحدد له قائمة.</div>
      </div>
    </div>`;

    body.querySelector('#saveGeneral').onclick = async () => {
      await PP.put('/api/settings', {
        shopName: body.querySelector('#shopName').value,
        phone: body.querySelector('#phone').value,
        address: body.querySelector('#address').value,
        currency: body.querySelector('#currency').value,
      });
      await PP.refreshMe();
      PP.toast('تم الحفظ', 'ok');
      PP.route();
    };
    body.querySelector('#saveType').onclick = async () => {
      const val = body.querySelector('#shopType').value;
      if (val === s.shopType) return PP.toast('ده نفس النوع الحالي', 'warn');
      if (!(await PP.confirmBox('تغيير نوع المحل هيغيّر الشاشات المتاحة. متأكد؟', { okText: 'غيّر' }))) return;
      await PP.put('/api/settings', { shopType: val, confirmTypeChange: true });
      await PP.refreshMe();
      PP.toast('اتغيّر نوع المحل', 'ok');
      location.reload();
    };
    body.querySelector('#saveLists').onclick = async () => {
      const priceLists = PP.$$('.plName', body).map((inp) => ({ id: inp.dataset.id, name: inp.value }));
      await PP.put('/api/settings', { priceLists });
      await PP.refreshMe();
      PP.toast('تم حفظ أسماء القوائم', 'ok');
    };
    body.querySelector('#saveRules').onclick = async () => {
      await PP.put('/api/settings', {
        allowNegativeStock: body.querySelector('#negStock').checked,
        cashierCanDiscount: body.querySelector('#cashDisc').checked,
        maxDiscountPercent: Number(body.querySelector('#maxDisc').value),
        lowStockDefault: Number(body.querySelector('#lowStock').value),
        expiryAlertDays: Number(body.querySelector('#expDays').value) || 30,
      });
      await PP.refreshMe();
      PP.toast('تم الحفظ', 'ok');
    };
  }

  function receiptTab(body, s) {
    const mode = s.printMode || 'screen';
    const card = (val, title, desc) => `<div class="type-card ${mode === val ? 'active' : ''}" data-mode="${val}" style="text-align:right;padding:12px">
        <div style="font-weight:700;font-size:13.5px">${title}</div>
        <div class="small muted" style="margin-top:3px">${desc}</div>
        <button class="btn sm ghost" data-test="${val}" style="margin-top:8px">معاينة</button>
      </div>`;
    body.innerHTML = `<div class="grid c2">
      <div class="card"><h3>الطباعة — اختار طريقة إخراج الفاتورة</h3>
        <div class="type-cards" style="grid-template-columns:repeat(2,1fr)" id="modeCards">
          ${card('screen', 'بدون طابعة', 'الفاتورة تظهر على الشاشة بعد البيع، وتقدر تطبعها أو تحفظها PDF في أي وقت')}
          ${card('thermal80', 'طابعة حرارية 80 مم', 'الأكثر شيوعًا في المحلات — رول 80 مم')}
          ${card('thermal58', 'طابعة حرارية 58 مم', 'رول صغير للطابعات المحمولة والرخيصة')}
          ${card('a4', 'ورقة A4', 'طابعة عادية ليزر أو حبر — فاتورة كاملة على ورقة')}
        </div>
        <div class="field" style="margin-top:12px"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="rAuto" ${s.printReceiptAutomatically ? 'checked' : ''}> طباعة الفاتورة تلقائيًا بعد البيع</label>
          <div class="hint">لو مختار «بدون طابعة» الخيار ده مش بيأثر: الفاتورة بتظهر على الشاشة.</div></div>
        <button class="btn" id="saveR">حفظ إعدادات الطباعة</button>
      </div>
      <div class="card"><h3>الفاتورة</h3>
        <div class="field"><label>اسم المحل أعلى الفاتورة</label><input class="input" id="rHeader" value="${PP.esc(s.receiptHeader || '')}"></div>
        <div class="field"><label>عبارة أسفل الفاتورة</label><input class="input" id="rFooter" value="${PP.esc(s.receiptFooter || '')}"></div>
        <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="taxOn" ${s.taxEnabled ? 'checked' : ''}> ضريبة القيمة المضافة مشمولة في السعر</label></div>
        <div class="field"><label>نسبة الضريبة %</label><input class="input" id="taxRate" type="number" value="${s.taxRate}"></div>
        <button class="btn ghost" id="saveText">حفظ بيانات الفاتورة</button>
        <hr style="border:0;border-top:1px solid var(--line);margin:14px 0">
        <h3>تسطيب الطابعة في ويندوز</h3>
        <ol class="small" style="padding-right:18px;color:var(--muted);margin:0">
          <li>وصّل الطابعة وسطّبها من إعدادات ويندوز (لو حرارية: اختار مقاس الرول 80 مم أو 58 مم).</li>
          <li>اطبع «معاينة» من هنا، وفي نافذة الطباعة اختار الطابعة الصح.</li>
          <li>شيل الهوامش (Margins: None) وأي «Headers and footers».</li>
          <li>لو حرارية: اختار Paper size = 80mm x 297mm (أو 58mm).</li>
          <li>مفيش طابعة؟ اختار «بدون طابعة» — كل حاجة بتشتغل، والفاتورة تتحفظ PDF من زرار الطباعة.</li>
        </ol>
      </div>
    </div>`;

    let chosen = mode;
    body.querySelector('#modeCards').addEventListener('click', async (e) => {
      const testBtn = e.target.closest('[data-test]');
      if (testBtn) {
        PP.openPrint('/print/sample?mode=' + testBtn.dataset.test);
        return;
      }
      const c = e.target.closest('[data-mode]');
      if (!c) return;
      chosen = c.dataset.mode;
      PP.$$('#modeCards .type-card', body).forEach((x) => x.classList.toggle('active', x.dataset.mode === chosen));
    });

    body.querySelector('#saveR').onclick = async () => {
      await PP.put('/api/settings', {
        printMode: chosen,
        printReceiptAutomatically: body.querySelector('#rAuto').checked,
        receiptWidth: chosen === 'thermal58' ? 58 : 80,
      });
      await PP.refreshMe();
      PP.toast('تم حفظ إعدادات الطباعة', 'ok');
      PP.route();
    };
    body.querySelector('#saveText').onclick = async () => {
      await PP.put('/api/settings', {
        receiptHeader: body.querySelector('#rHeader').value,
        receiptFooter: body.querySelector('#rFooter').value,
        taxEnabled: body.querySelector('#taxOn').checked,
        taxRate: Number(body.querySelector('#taxRate').value),
      });
      await PP.refreshMe();
      PP.toast('تم الحفظ', 'ok');
    };
  }

  function usersTab(body, users) {
    body.innerHTML = `<div class="page-head"><h3>المستخدمين</h3><div class="spacer"></div><button class="btn ghost" id="newRec">كود استرجاع جديد</button><button class="btn" id="addU">+ مستخدم جديد</button></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الصلاحية</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${users
      .map(
        (u) => `<tr><td><b>${PP.esc(u.name)}</b></td><td dir="ltr" style="text-align:right">${PP.esc(u.username)}</td>
      <td>${u.role === 'owner' ? '<span class="tag info">مالك</span>' : '<span class="tag">كاشير</span>'}</td>
      <td>${u.active ? '<span class="tag ok">نشط</span>' : '<span class="tag danger">موقوف</span>'}</td>
      <td style="white-space:nowrap">${u.role !== 'owner' ? `<button class="btn sm ghost" data-perms="${u.id}">الصلاحيات</button>` : ''}<button class="btn sm ghost" data-edit="${u.id}">تعديل</button>${u.role !== 'owner' ? `<button class="btn sm ghost" data-off="${u.id}">${u.active ? 'إيقاف' : 'تفعيل'}</button>` : ''}</td></tr>`
      )
      .join('')}
    </tbody></table></div>
    <div class="hint">الكاشير بيدخل بالرقم السري من شاشة الدخول. المالك بيشوف كل حاجة.</div>`;

    body.querySelector('#addU').onclick = () => userForm(null);
    body.querySelector('#newRec').onclick = async () => {
      if (!(await PP.confirmBox('كود الاسترجاع القديم هيبقى مش صالح. نطلع كود جديد؟', { okText: 'كود جديد' }))) return;
      try {
        const r = await PP.post('/api/me/recovery', {});
        PP.showRecoveryCode(r.recoveryCode, { first: false });
      } catch (e) {
        PP.err(e);
      }
    };
    $$('[data-perms]', body).forEach((b) => (b.onclick = () => userForm(users.find((x) => x.id === b.dataset.perms))));
    $$('[data-edit]', body).forEach((b) => (b.onclick = async () => {
      const u = users.find((x) => x.id === b.dataset.edit);
      await PP.formModal({
        title: 'تعديل ' + u.name,
        fields: [
          { name: 'name', label: 'الاسم', value: u.name },
          { name: 'password', label: 'كلمة سر جديدة (اختياري)', type: 'password', value: '' },
          { name: 'pin', label: 'رقم سري جديد (اختياري — اكتب "حذف" لإزالته)', value: '' },
        ],
        onSubmit: async (v) => {
          const payload = { name: v.name };
          if (v.password) payload.password = v.password;
          if (v.pin) payload.pin = v.pin === 'حذف' ? '' : v.pin;
          await PP.put('/api/users/' + u.id, payload);
          PP.toast('تم التعديل', 'ok');
          PP.route();
        },
      });
    }));
    $$('[data-off]', body).forEach((b) => (b.onclick = async () => {
      const u = users.find((x) => x.id === b.dataset.off);
      await PP.put('/api/users/' + u.id, { active: !u.active });
      PP.route();
    }));
  }

  function userForm(u) {
    const perms = (u && u.perms) || { sales: true, customers: true };
    const m = PP.modal({
      title: u ? 'صلاحيات ' + u.name : 'مستخدم جديد',
      wide: true,
      body: `<div class="grid c2">
        <div class="field"><label>الاسم</label><input class="input" id="uName" value="${u ? PP.esc(u.name) : ''}"></div>
        <div class="field"><label>اسم المستخدم (إنجليزي)</label><input class="input" id="uUser" value="${u ? PP.esc(u.username) : ''}" ${u ? 'disabled' : ''} dir="ltr" style="text-align:left"></div>
      </div>
      <div class="grid c2">
        <div class="field"><label>${u ? 'كلمة سر جديدة (اختياري)' : 'كلمة السر (8 حروف على الأقل)'}</label><input class="input" id="uPass" type="password"></div>
        <div class="field"><label>رقم سري (4-6 أرقام)</label><input class="input" id="uPin" inputmode="numeric" dir="ltr" style="text-align:left"></div>
      </div>
      <div class="field"><label>الصلاحيات</label>
        <div class="grid c2" style="gap:6px">
          ${PP.permList.map((pm) => `<label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" class="permBox" data-k="${pm.key}" ${perms[pm.key] ? 'checked' : ''}> ${pm.label}</label>`).join('')}
        </div>
        <div class="hint">أي جزء مش مفعّل، المستخدم مش هيشوفه ومش هيقدر يوصله حتى لو حاول من العنوان.</div>
      </div>`,
      footer: `<button class="btn" id="saveU">حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        mm.root.querySelector('#saveU').onclick = async () => {
          const body = {
            name: mm.body.querySelector('#uName').value,
            password: mm.body.querySelector('#uPass').value,
            pin: mm.body.querySelector('#uPin').value,
            perms: {},
          };
          PP.$$('.permBox', mm.body).forEach((c) => (body.perms[c.dataset.k] = c.checked));
          try {
            if (u) {
              const payload = { name: body.name, perms: body.perms };
              if (body.password) payload.password = body.password;
              if (body.pin) payload.pin = body.pin;
              await PP.put('/api/users/' + u.id, payload);
            } else {
              body.username = mm.body.querySelector('#uUser').value;
              body.role = 'cashier';
              await PP.post('/api/users', body);
            }
            mm.close();
            PP.toast('تم الحفظ', 'ok');
            PP.route();
          } catch (e) {
            let box = mm.body.querySelector('.err');
            if (!box) {
              box = document.createElement('div');
              box.className = 'err';
              mm.body.prepend(box);
            }
            box.textContent = e.message;
          }
        };
      },
    });
  }

  function backupTab(body, me) {
    const age = me.backupAge;
    body.innerHTML = `<div class="grid c2">
      <div class="card"><h3>نسخة احتياطية</h3>
        <div class="alert ${age && age.days > 7 ? 'warn' : 'info'}">${age ? 'آخر نسخة نزّلتها: ' + PP.dt(age.at) + ` (${age.days} يوم)` : 'ما نزّلتش نسخة احتياطية قبل كده. نزّل واحدة كل أسبوع.'}</div>
        <p class="small muted">النسخة ملف واحد فيه كل حاجة: الأصناف، الفواتير، العملاء، المخزون، الإعدادات، والتشغيلات وتواريخ الصلاحية.</p>
        <div class="alert info">مرفقات المستندات بتنزل جوه نفس الملف — صور فواتير الموردين والمصروفات والجرد. الصور بتتصغّر وقت الإضافة، فالملف بيفضل بحجم ينفع على الموبايل.<br><b>عندك دلوقتي: ${(me.attachments && me.attachments.count) || 0} مرفق — ${PP.bytes((me.attachments && me.attachments.bytes) || 0)}</b></div>
        <button class="btn" id="dl">تنزيل نسخة احتياطية</button>
        <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
        <h3>استعادة نسخة</h3>
        <div class="alert danger">الاستعادة بتستبدل كل البيانات الحالية. البرنامج بيعمل نسخة أمان تلقائية قبل الاستبدال، وحسابات المستخدمين الحالية بتفضل زي ما هي.</div>
        <input class="input" type="file" id="restoreFile" accept=".json,application/json">
        <div id="restorePreview"></div>
        <button class="btn danger" id="restoreBtn" style="margin-top:8px" disabled>استعادة</button>
      </div>
      <div class="card"><h3>النسخ اليومية التلقائية</h3>
        <p class="small muted">البرنامج بيحفظ نسخة داخلية كل يوم على التليفون وبيحتفظ بآخر 14 يوم. دي للحالات الطارئة على نفس الجهاز، ومش بديل عن نسخة خارجية تنزّلها على فلاشة أو درايف.</p>
        <div class="kv" style="margin-top:8px"><dt>اسم المحل</dt><dd>${PP.esc(me.settings.shopName)}</dd><dt>عدد الأصناف</dt><dd>—</dd></div>
        <div class="hint">لو غيّرت جهاز: نزّل نسخة من الجهاز القديم، سطّب البرنامج على الجديد، واعمل استعادة.</div>
      </div>
    </div>`;

    body.querySelector('#dl').onclick = () => {
      PP.download('/api/backup/download');
      PP.toast('بيتم تنزيل النسخة', 'ok');
    };

    // الاستعادة بخطوتين: نقرا الملف ونعرض اللي فيه، وبعدها المستخدم بيكتب
    // اسم المحل اللي في النسخة بنفسه — مش زرار واحد يمسح كل حاجة.
    let pending = null;
    const preview = body.querySelector('#restorePreview');
    const btn = body.querySelector('#restoreBtn');
    body.querySelector('#restoreFile').onchange = async (e) => {
      pending = null;
      btn.disabled = true;
      preview.innerHTML = '';
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      let parsed = null;
      try {
        const text = await f.text();
        parsed = JSON.parse(text);
      } catch (err) {
        preview.innerHTML = '<div class="err">الملف ده مش نسخة احتياطية صحيحة (JSON غلط).</div>';
        return;
      }
      const data = parsed && parsed.data ? parsed.data : parsed;
      if (!data || !data.settings || !Array.isArray(data.users)) {
        preview.innerHTML = '<div class="err">الملف مفيهوش بيانات برنامج.</div>';
        return;
      }
      const shop = String(data.settings.shopName || '');
      const counts = {
        products: (data.products || []).length,
        sales: (data.sales || []).length,
        customers: (data.customers || []).length,
        users: (data.users || []).length,
      };
      preview.innerHTML = `<div class="alert info" style="margin-top:10px">
        <b>النسخة دي لمحل: ${PP.esc(shop || 'بدون اسم')}</b>
        <div class="small" style="margin-top:4px">${counts.products} صنف · ${counts.sales} فاتورة · ${counts.customers} عميل · ${counts.users} مستخدم${parsed.exportedAt ? ' · اتصدرت ' + PP.dt(parsed.exportedAt) : ''}</div>
      </div>
      <div class="field"><label>اكتب اسم المحل اللي فوق للتأكيد</label>
        <input class="input" id="confirmName" autocomplete="off" placeholder="${PP.esc(shop)}">
        <div class="hint">لازم الاسم يطابق حرف بحرف. لو مش عايز تستعيد، سيب الخانة فاضية.</div></div>`;
      pending = { text: JSON.stringify(parsed), shop: shop };
      const nameInput = preview.querySelector('#confirmName');
      const sync = () => {
        btn.disabled = !(pending && nameInput.value.trim().replace(/\s+/g, ' ') === shop.trim().replace(/\s+/g, ' '));
      };
      nameInput.oninput = sync;
      sync();
    };

    btn.onclick = async () => {
      if (!pending) return PP.toast('اختار ملف النسخة الأول', 'warn');
      const typed = (preview.querySelector('#confirmName').value || '').trim();
      if (!(await PP.confirmBox('الاستعادة هتستبدل بيانات المحل الحالية بنسخة "' + pending.shop + '". متأكد؟', { danger: true, okText: 'استعادة' }))) return;
      btn.disabled = true;
      try {
        const res = await PP.post('/api/backup/restore', { data: pending.text, confirmShopName: typed });
        PP.toast('تمت الاستعادة' + (res && res.usersAdded ? ' — اتضاف ' + res.usersAdded + ' مستخدم' : ''), 'ok');
        setTimeout(() => location.reload(), 900);
      } catch (e) {
        btn.disabled = false;
        PP.err(e);
      }
    };
  }

  function aboutTab(body, me) {
    body.innerHTML = `<div class="card">
      <h3>Pengpos</h3>
      <p>برنامج نقاط بيع عربي للمحلات الصغيرة — بيشتغل على جهاز المحل ومن غير إنترنت، والبيانات بتتحفظ في مجلد البرنامج.</p>
      <div class="kv" style="margin:12px 0">
        <dt>الإصدار</dt><dd>${PP.esc(PP.state.version || '')}</dd>
        <dt>نوع المحل</dt><dd>${PP.esc((me.shopType || {}).name || '')}</dd>
        <dt>من</dt><dd>Penglake — برامج مجانية للمشاريع الصغيرة</dd>
      </div>
      <div class="alert info">دي نسخة الموبايل: البرنامج شغال جوه المتصفح والبيانات متخزنة على التليفون نفسه. مفيش سيرفر ومفيش مزامنة مع نسخة الكمبيوتر — خُد نسخة احتياطية من التليفون لو عايز تنقل الشغل لجهاز تاني.</div>
      <div class="hint">البرنامج بيشتغل من غير إنترنت بعد أول تحميل. الخطوط والتقارير والبيانات كلها على التليفون.</div>
      <div id="installBox" style="margin-top:12px"></div>
    </div>`;
    if (PP.install) PP.install.mount(body.querySelector('#installBox'));
  }

  PP.views.settings = { render };
})();
