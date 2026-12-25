/* العملاء */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  const st = { q: '', debt: false };

  async function render(host) {
    const res = await PP.get('/api/customers?q=' + encodeURIComponent(st.q) + (st.debt ? '&debt=1' : ''));
    host.innerHTML = `<div class="page-head"><h2>العملاء</h2><div class="spacer"></div>
      <div class="search"><input class="input" id="cq" placeholder="بحث بالاسم أو الهاتف" value="${PP.esc(st.q)}"></div>
      <button class="pill ${st.debt ? 'active' : ''}" id="debtBtn">عليهم فلوس</button>
      <button class="btn" id="addBtn">+ عميل جديد</button></div>
    <div class="grid c3" style="margin-bottom:14px">
      <div class="kpi brand"><div class="lbl">إجمالي المديونية</div><div class="val">${PP.money(res.totalDebt)} ${PP.currency()}</div></div>
      <div class="kpi"><div class="lbl">عدد العملاء</div><div class="val">${res.customers.length}</div></div>
      <div class="kpi"><div class="lbl">عملاء عليهم مديونية</div><div class="val">${res.customers.filter((c) => Number(c.balance) > 0).length}</div></div>
    </div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>العميل</th><th>الهاتف</th><th>النوع</th><th class="num">الرصيد</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;

    const rows = res.customers
      .map(
        (c) => `<tr>
      <td><b>${PP.esc(c.name)}</b></td>
      <td dir="ltr" style="text-align:right">${PP.esc(c.phone || '')}</td>
      <td><span class="tag info">${PP.esc(((PP.state.settings.priceLists || []).find((l) => l.id === (c.priceList || 'retail')) || {}).name || 'قطاعي')}</span></td>
      <td class="num money" style="color:${Number(c.balance) > 0 ? 'var(--danger)' : 'inherit'}">${PP.money(c.balance)}</td>
      <td style="white-space:nowrap">
        ${Number(c.balance) > 0 ? `<button class="btn sm ok" data-pay="${c.id}">تحصيل</button>` : ''}
        <button class="btn sm ghost" data-view="${c.id}">كشف حساب</button>
        <button class="btn sm ghost" data-edit="${c.id}">تعديل</button>
      </td></tr>`
      )
      .join('');
    host.querySelector('#rows').innerHTML = rows || '<tr><td colspan="5"><div class="empty">مفيش عملاء</div></td></tr>';

    host.querySelector('#cq').oninput = PP.debounce((e) => {
      st.q = e.target.value;
      render(host);
    }, 200);
    host.querySelector('#debtBtn').onclick = () => {
      st.debt = !st.debt;
      render(host);
    };
    host.querySelector('#addBtn').onclick = () => editCustomer(null);

    $$('[data-edit]', host).forEach((b) => (b.onclick = () => editCustomer(res.customers.find((c) => c.id === b.dataset.edit))));
    $$('[data-view]', host).forEach((b) => (b.onclick = () => statement(b.dataset.view)));
    $$('[data-pay]', host).forEach((b) => (b.onclick = () => collect(res.customers.find((c) => c.id === b.dataset.pay))));
  }

  async function editCustomer(c) {
    await PP.formModal({
      title: c ? 'تعديل عميل' : 'عميل جديد',
      fields: [
        { name: 'name', label: 'الاسم', value: c ? c.name : '' },
        { name: 'phone', label: 'الهاتف', value: c ? c.phone : '' },
        { name: 'address', label: 'العنوان', value: c ? c.address : '' },
        { name: 'priceList', label: 'قائمة الأسعار', type: 'select', value: c ? (c.priceList || 'retail') : 'retail', options: (PP.state.settings.priceLists || [{ id: 'retail', name: 'قطاعي' }]).map((l) => ({ value: l.id, label: l.name })) },
        { name: 'notes', label: 'ملاحظات', value: c ? c.notes : '' },
      ],
      onSubmit: async (v) => {
        if (!v.name) throw new Error('اكتب الاسم');
        if (c) await PP.put('/api/customers/' + c.id, v);
        else await PP.post('/api/customers', v);
        PP.toast('تم الحفظ', 'ok');
        PP.route();
      },
    });
  }

  async function collect(c) {
    await PP.formModal({
      title: 'تحصيل من ' + c.name,
      fields: [
        { name: 'amount', label: 'المبلغ (المديونية ' + PP.money(c.balance) + ')', type: 'number', value: c.balance, step: '0.01', min: 0 },
        { name: 'note', label: 'ملاحظة', value: '' },
      ],
      submitText: 'تحصيل',
      onSubmit: async (v) => {
        await PP.post('/api/customers/' + c.id + '/pay', v);
        PP.toast('تم التحصيل', 'ok');
        PP.route();
      },
    });
  }

  async function statement(id) {
    const res = await PP.get('/api/customers/' + id);
    const c = res.customer;
    const rows = [];
    res.sales.forEach((s) => rows.push({ at: s.at, label: `${s.type === 'return' ? 'مرتجع' : 'فاتورة'} ${s.no}`, debit: s.type === 'return' ? 0 : s.total, credit: s.type === 'return' ? s.total : s.paid }));
    res.payments.forEach((p) => rows.push({ at: p.at, label: 'تحصيل نقدي', debit: 0, credit: p.amount }));
    rows.sort((a, b) => new Date(a.at) - new Date(b.at));
    PP.modal({
      title: 'كشف حساب — ' + c.name,
      wide: true,
      body: `<div class="kv" style="margin-bottom:12px"><dt>الهاتف</dt><dd>${PP.esc(c.phone || '—')}</dd><dt>الرصيد الحالي</dt><dd style="color:var(--danger)">${PP.money(c.balance)} ${PP.currency()}</dd></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th>البيان</th><th class="num">عليه</th><th class="num">دفع</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="small">${PP.dt(r.at)}</td><td>${PP.esc(r.label)}</td><td class="num">${r.debit ? PP.money(r.debit) : ''}</td><td class="num">${r.credit ? PP.money(r.credit) : ''}</td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">مفيش حركة</div></td></tr>'}
      </tbody></table></div>`,
      footer: `<button class="btn ghost" data-close>إغلاق</button>`,
    });
  }

  PP.views.customers = { render };
})();
