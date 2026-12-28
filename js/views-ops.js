/* الفواتير، المشتريات، الموردين، المصروفات */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  /* ================= sales ================= */
  const st = { from: '', to: '', q: '', type: '' };

  async function renderSales(host) {
    const qs = new URLSearchParams();
    if (st.from) qs.set('from', st.from);
    if (st.to) qs.set('to', st.to);
    if (st.q) qs.set('q', st.q);
    if (st.type) qs.set('type', st.type);
    const res = await PP.get('/api/sales?' + qs.toString());
    host.innerHTML = `<div class="page-head"><h2>الفواتير</h2><span class="badge-num">${res.count}</span><div class="spacer"></div>
      <input class="input" type="date" id="from" value="${PP.esc(st.from)}" style="width:auto">
      <input class="input" type="date" id="to" value="${PP.esc(st.to)}" style="width:auto">
      <div class="search"><input class="input" id="sq" placeholder="رقم الفاتورة / العميل / صنف" value="${PP.esc(st.q)}"></div>
      <button class="btn ghost" id="todayBtn">النهارده</button>
      <button class="btn ghost" id="xlsxBtn">Excel</button>
      <button class="btn" id="newSale">+ فاتورة</button></div>
    <div class="grid c2" style="margin-bottom:14px">
      <div class="kpi brand"><div class="lbl">إجمالي المعروض</div><div class="val">${PP.money(res.total)} ${PP.currency()}</div></div>
      <div class="kpi"><div class="lbl">عدد الفواتير</div><div class="val">${res.count}</div></div>
    </div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>الفاتورة</th><th>التاريخ</th><th>النوع</th><th>العميل</th><th>الدفع</th><th class="num">الإجمالي</th><th class="num">المتبقي</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;

    const rows = res.sales
      .map(
        (s) => `<tr>
      <td><b>${PP.esc(s.no)}</b></td>
      <td class="small">${PP.dt(s.at)}</td>
      <td>${s.type === 'return' ? '<span class="tag warn">مرتجع</span>' : s.status === 'held' ? '<span class="tag">معلّقة</span>' : s.status === 'voided' ? '<span class="tag danger">ملغية</span>' : '<span class="tag ok">فاتورة</span>'}</td>
      <td>${PP.esc(s.customerName || 'عميل نقدي')}</td>
      <td>${s.method === 'credit' ? '<span class="tag info">آجل</span>' : s.method === 'cash' ? 'نقدي' : '—'}</td>
      <td class="num money">${PP.money(s.total)}</td>
      <td class="num">${s.due ? PP.money(s.due) : ''}</td>
      <td style="white-space:nowrap"><button class="btn sm ghost" data-open="${s.id}">عرض</button>
      ${s.status === 'completed' && s.type === 'sale' ? `<button class="btn sm ghost" data-ret="${s.id}">مرتجع</button>` : ''}</td>
    </tr>`
      )
      .join('');
    host.querySelector('#rows').innerHTML = rows || '<tr><td colspan="8"><div class="empty">مفيش فواتير في الفترة دي</div></td></tr>';

    host.querySelector('#from').onchange = (e) => {
      st.from = e.target.value;
      renderSales(host);
    };
    host.querySelector('#to').onchange = (e) => {
      st.to = e.target.value;
      renderSales(host);
    };
    host.querySelector('#sq').oninput = PP.debounce((e) => {
      st.q = e.target.value;
      renderSales(host);
    }, 250);
    host.querySelector('#todayBtn').onclick = () => {
      st.from = PP.dayStr();
      st.to = PP.dayStr();
      renderSales(host);
    };
    host.querySelector('#xlsxBtn').onclick = () => {
      const q = new URLSearchParams({ report: 'sales', from: st.from || PP.dayStr(), to: st.to || st.from || PP.dayStr() });
      PP.download('/api/reports/xlsx?' + q.toString());
    };
    host.querySelector('#newSale').onclick = () => PP.go('pos');
    $$('[data-open]', host).forEach((b) => (b.onclick = () => viewSale(res.sales.find((s) => s.id === b.dataset.open))));
    $$('[data-ret]', host).forEach((b) => (b.onclick = () => doReturn(res.sales.find((s) => s.id === b.dataset.ret))));
  }

  async function viewSale(s) {
    const res = await PP.get('/api/sales/' + s.id);
    const sale = res.sale;
    const m = PP.modal({
      title: 'فاتورة ' + sale.no,
      wide: true,
      body: `<div class="split">
        <div>
          <div class="kv" style="margin-bottom:10px">
            <dt>التاريخ</dt><dd>${PP.dt(sale.at)}</dd>
            <dt>العميل</dt><dd>${PP.esc(sale.customerName || 'عميل نقدي')}</dd>
            <dt>الكاشير</dt><dd>${PP.esc(sale.userName || '')}</dd>
            <dt>طريقة الدفع</dt><dd>${sale.method === 'credit' ? 'آجل' : 'نقدي'}</dd>
            <dt>الحالة</dt><dd>${sale.status === 'voided' ? 'ملغية' : sale.status === 'held' ? 'معلّقة' : 'مكتملة'}</dd>
          </div>
          <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">كمية</th><th class="num">سعر</th><th class="num">إجمالي</th></tr></thead><tbody>
          ${sale.lines.map((l) => `<tr><td>${PP.esc(l.name)} <span class="small muted">${PP.esc(l.unit)}</span></td><td class="num">${PP.qty(l.qty)}</td><td class="num">${PP.money(l.price)}</td><td class="num">${PP.money(l.total)}</td></tr>`).join('')}
          </tbody></table></div>
          ${res.returns.length ? `<div class="alert warn" style="margin-top:10px">مرتجعات على الفاتورة: ${res.returns.map((r) => `${r.no} (${PP.money(r.total)})`).join('، ')}</div>` : ''}
        </div>
        <div class="card" style="box-shadow:none">
          <div class="sumrow"><span>الإجمالي قبل الخصم</span><span>${PP.money(sale.subtotal)}</span></div>
          <div class="sumrow"><span>الخصم</span><span>- ${PP.money(sale.discount)}</span></div>
          ${sale.tax ? `<div class="sumrow"><span>ض.ق.م (مشمولة)</span><span>${PP.money(sale.tax)}</span></div>` : ''}
          <div class="sumrow total"><span>الإجمالي</span><span>${PP.money(sale.total)}</span></div>
          <div class="sumrow"><span>المدفوع</span><span>${PP.money(sale.paid)}</span></div>
          ${sale.due ? `<div class="sumrow"><span>المتبقي</span><span style="color:var(--danger)">${PP.money(sale.due)}</span></div>` : ''}
          ${sale.note ? `<div class="hint">${PP.esc(sale.note)}</div>` : ''}
          <div class="btn-row" style="margin-top:12px">
            <button class="btn ghost" id="printBtn">طباعة</button>
            ${sale.type === 'sale' && sale.status === 'completed' ? '<button class="btn ghost" id="retBtn">مرتجع</button>' : ''}
            ${PP.state.user.role === 'owner' && sale.status === 'completed' ? '<button class="btn danger" id="voidBtn">إلغاء الفاتورة</button>' : ''}
          </div>
        </div>
      </div>`,
      footer: `<button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        mm.root.querySelector('#printBtn').onclick = () => PP.openPrint('/print/receipt/' + sale.id);
        const rb = mm.root.querySelector('#retBtn');
        if (rb)
          rb.onclick = () => {
            mm.close();
            doReturn(sale);
          };
        const vb = mm.root.querySelector('#voidBtn');
        if (vb)
          vb.onclick = async () => {
            if (!(await PP.confirmBox('إلغاء الفاتورة هيرجّع المخزون ويلغي المديونية. متأكد؟', { danger: true, okText: 'إلغاء الفاتورة' }))) return;
            await PP.post('/api/sales/' + sale.id + '/void', {});
            mm.close();
            PP.toast('اتلغت الفاتورة', 'ok');
            PP.route();
          };
      },
    });
  }

  async function doReturn(sale) {
    const res = await PP.get('/api/sales/' + sale.id);
    const full = res.sale;
    const m = PP.modal({
      title: 'مرتجع من فاتورة ' + full.no,
      wide: true,
      body: `<div class="alert info">اختار الكميات اللي هترجع. هترجع للمخزون، ولو الفاتورة آجلة هتتخصم من حساب العميل.</div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">الكمية الأصلية</th><th class="num">المرتجع</th><th class="num">القيمة</th></tr></thead><tbody>
      ${full.lines
        .map(
          (l, i) => `<tr><td>${PP.esc(l.name)}</td><td class="num">${PP.qty(l.qty)}</td>
        <td class="num"><input class="input retQ" data-i="${i}" type="number" step="0.001" min="0" max="${l.qty}" value="0" style="width:90px;text-align:center"></td>
        <td class="num">${PP.money(l.total)}</td></tr>`
        )
        .join('')}
      </tbody></table></div>
      <div class="field" style="margin-top:10px"><label>سبب الاسترجاع</label><input class="input" id="retNote" value="استرجاع"></div>`,
      footer: `<button class="btn warn" id="doRet">تنفيذ المرتجع</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        mm.root.querySelector('#doRet').onclick = async () => {
          const lines = $$('.retQ', mm.body)
            .map((inp) => ({ index: Number(inp.dataset.i), qty: Number(inp.value) || 0 }))
            .filter((x) => x.qty > 0);
          if (!lines.length) return PP.toast('حدد كمية واحدة على الأقل', 'warn');
          try {
            const r = await PP.post('/api/sales/' + full.id + '/return', { lines, note: mm.body.querySelector('#retNote').value });
            mm.close();
            PP.toast('تم المرتجع — ' + r.sale.no, 'ok');
            const mode = (PP.state.settings && PP.state.settings.printMode) || 'screen';
            if (mode === 'screen' && PP.showReceipt) PP.showReceipt(r.sale.id);
            else PP.openPrint('/print/receipt/' + r.sale.id);
            PP.route();
          } catch (e) {
            PP.err(e);
          }
        };
      },
    });
  }

  /* ================= purchases ================= */
  async function renderPurchases(host) {
    const [res, prod, sup] = await Promise.all([PP.get('/api/purchases'), PP.get('/api/products'), PP.get('/api/suppliers')]);
    host.innerHTML = `<div class="page-head"><h2>المشتريات</h2><div class="spacer"></div>
      <button class="btn" id="newP">+ أمر شراء</button></div>
    <div class="kpi" style="margin-bottom:14px"><div class="lbl">إجمالي المشتريات المسجلة</div><div class="val">${PP.money(res.total)} ${PP.currency()}</div></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>الأمر</th><th>التاريخ</th><th>المورد</th><th class="num">الإجمالي</th><th class="num">المدفوع</th><th class="num">المتبقي</th><th></th></tr></thead><tbody>
    ${res.purchases
      .map(
        (p) => `<tr><td><b>${PP.esc(p.no)}</b></td><td class="small">${PP.dt(p.at)}</td><td>${PP.esc(p.supplierName || '—')}</td>
      <td class="num money">${PP.money(p.total)}</td><td class="num">${PP.money(p.paid)}</td><td class="num">${p.due ? PP.money(p.due) : ''}</td>
      <td style="white-space:nowrap">${PP.attach.btn(p, 'purchase', p.id)} <button class="btn sm ghost" data-p="${p.id}">تفاصيل</button>${p.returnedTotal ? ` <span class="tag warn">مرتجع ${PP.money(p.returnedTotal)}</span>` : ''} <button class="btn sm ghost" data-pret="${p.id}">مرتجع</button></td></tr>`
      )
      .join('') || '<tr><td colspan="7"><div class="empty">مفيش مشتريات</div></td></tr>'}
    </tbody></table></div>`;

    PP.attach.wire(host);
    host.querySelector('#newP').onclick = () => purchaseForm(prod.products, sup.suppliers);
    $$('[data-pret]', host).forEach((b) => (b.onclick = () => purchaseReturn(res.purchases.find((x) => x.id === b.dataset.pret))));
    $$('[data-p]', host).forEach((b) => (b.onclick = () => {
      const p = res.purchases.find((x) => x.id === b.dataset.p);
      PP.modal({
        title: 'أمر شراء ' + p.no,
        wide: true,
        body: `<div class="kv" style="margin-bottom:10px"><dt>المورد</dt><dd>${PP.esc(p.supplierName || '—')}</dd><dt>التاريخ</dt><dd>${PP.dt(p.at)}</dd></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">كمية</th><th class="num">تكلفة</th><th class="num">إجمالي</th><th>تشغيلة / صلاحية</th></tr></thead><tbody>
        ${p.lines.map((l) => `<tr><td>${PP.esc(l.name)} <span class="small muted">${PP.esc(l.unit)}</span></td><td class="num">${PP.qty(l.qty)}</td><td class="num">${PP.money(l.cost)}</td><td class="num">${PP.money(l.total)}</td><td class="small">${l.batchNo || l.expiry ? PP.esc(l.batchNo || '—') + (l.expiry ? ' · ' + PP.esc(l.expiry) : '') : '—'}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="sumrow total" style="margin-top:10px"><span>الإجمالي</span><span>${PP.money(p.total)}</span></div>
        <div class="hint">ورقة المورد (صورة أو PDF) بتتحفظ مع أمر الشراء وتنزل جوه النسخة الاحتياطية.</div>`,
        footer: `<button class="btn" id="pAtt">${PP.svg('clip', 15)} المرفقات (${PP.attach.count(p)})</button><button class="btn ghost" data-close>إغلاق</button>`,
        onOpen: (mm) => {
          mm.root.querySelector('#pAtt').onclick = () =>
            PP.attach.open('purchase', p.id, { title: 'مرفقات أمر الشراء ' + p.no, onChange: (n) => (mm.root.querySelector('#pAtt').innerHTML = PP.svg('clip', 15) + ' المرفقات (' + n + ')') });
        },
      });
    }));
  }

  // مرتجع مشتريات: بضاعة بترجع للمورد — المخزون والتكلفة ورصيد المورد بيتصلحوا
  async function purchaseReturn(p) {
    const res = await PP.get('/api/purchases/' + p.id);
    const full = res.purchase;
    const left = {};
    res.remaining.forEach((r) => (left[r.index] = r.qty));
    const returnedOf = (i) => {
      let n = 0;
      res.returns.forEach((r) => (r.lines || []).forEach((l) => { if ((l.lineIndex != null ? l.lineIndex : 0) === i) n += Number(l.qty) || 0; }));
      return n;
    };
    const m = PP.modal({
      title: 'مرتجع من أمر شراء ' + full.no,
      wide: true,
      body: `<div class="alert info">البضاعة هتخرج من المخزون، ومتوسط التكلفة هيرجع زي ما كان، ورصيد المورد هيقل بقيمة المرتجع. لو الأمر مدفوع بالكامل، الرصيد هيبقى له (دفعنا أكتر من المستحق).</div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">اترجعت</th><th class="num">المتبقي</th><th class="num">المرتجع</th></tr></thead><tbody>
      ${full.lines
        .map(
          (l, i) => `<tr><td>${PP.esc(l.name)} <span class="small muted">${PP.esc(l.unit || '')}</span></td>
        <td class="num">${PP.qty(l.qty)}</td><td class="num">${PP.qty(returnedOf(i))}</td><td class="num">${PP.qty(left[i] || 0)}</td>
        <td class="num"><input class="input pretQ" data-i="${i}" type="number" step="0.001" min="0" max="${left[i] || 0}" value="0" style="width:90px;text-align:center" ${left[i] ? '' : 'disabled'}></td></tr>`
        )
        .join('')}
      </tbody></table></div>
      <div class="field" style="margin-top:10px"><label>سبب الاسترجاع</label><input class="input" id="pretNote" value="مرتجع للمورد"></div>
      <div class="sumrow total"><span>قيمة المرتجع</span><span id="pretTotal">0.00</span></div>`,
      footer: `<button class="btn warn" id="doPret">تنفيذ المرتجع</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        const sum = () => {
          let t = 0;
          $$('.pretQ', mm.body).forEach((inp) => {
            const i = Number(inp.dataset.i);
            t += (Number(inp.value) || 0) * (Number(full.lines[i].cost) || 0);
          });
          mm.body.querySelector('#pretTotal').textContent = PP.money(t) + ' ' + PP.currency();
        };
        $$('.pretQ', mm.body).forEach((inp) => (inp.oninput = sum));
        sum();
        mm.root.querySelector('#doPret').onclick = async () => {
          const lines = $$('.pretQ', mm.body)
            .map((inp) => ({ index: Number(inp.dataset.i), qty: Number(inp.value) || 0 }))
            .filter((x) => x.qty > 0);
          if (!lines.length) return PP.toast('حدد كمية واحدة على الأقل', 'warn');
          try {
            const r = await PP.post('/api/purchases/' + full.id + '/return', { lines, note: mm.body.querySelector('#pretNote').value });
            mm.close();
            PP.toast('تم المرتجع — ' + r.purchaseReturn.no + ' بقيمة ' + PP.money(r.purchaseReturn.total), 'ok');
            PP.route();
          } catch (e) {
            PP.err(e);
          }
        };
      },
    });
  }

  function purchaseForm(products, suppliers) {
    const lines = [];
    const m = PP.modal({
      title: 'أمر شراء جديد',
      wide: true,
      body: `<div class="grid c2">
        <div class="field"><label>المورد</label><select class="input" id="supSel"><option value="">بدون مورد</option>${suppliers.map((s) => `<option value="${s.id}">${PP.esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label>ملاحظة</label><input class="input" id="pNote"></div>
      </div>
      <div class="field"><label>إضافة صنف</label>
        <div style="display:flex;gap:6px">
          <select class="input" id="prodSel">${products.map((p) => `<option value="${p.id}">${PP.esc(p.name)} — ${PP.esc(p.baseUnit)}</option>`).join('')}</select>
          <input class="input" id="pQty" type="number" step="0.001" value="1" style="width:90px" placeholder="كمية">
          <input class="input" id="pCost" type="number" step="0.01" value="0" style="width:110px" placeholder="تكلفة">
          <button class="btn" id="addLine">ضيف</button>
        </div>
        <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
          <input class="input" id="pBatch" placeholder="رقم التشغيلة (اختياري)" style="flex:1;min-width:130px">
          <input class="input" id="pExpiry" type="date" style="flex:1;min-width:140px" title="تاريخ الصلاحية">
        </div>
        <div class="hint">لو الصنف بيتتبع الصلاحية، اكتب تاريخ التشغيلة هنا — البيع هيسحب الأقرب انتهاءً الأول.</div>
      </div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">كمية</th><th class="num">تكلفة</th><th class="num">إجمالي</th><th>تشغيلة / صلاحية</th><th></th></tr></thead><tbody id="plines"></tbody></table></div>
      <div class="sumrow total"><span>إجمالي الأمر</span><span id="pTotal">0.00</span></div>
      <div class="field" style="margin-top:8px"><label>المدفوع للمورد دلوقتي</label><input class="input" id="pPaid" type="number" step="0.01" value="0"></div>`,
      footer: `<button class="btn ok" id="saveP">حفظ أمر الشراء</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        const draw = () => {
          mm.body.querySelector('#plines').innerHTML = lines
            .map((l, i) => `<tr><td>${PP.esc(l.name)} <span class="small muted">${PP.esc(l.unit)}</span></td><td class="num">${PP.qty(l.qty)}</td><td class="num">${PP.money(l.cost)}</td><td class="num">${PP.money(l.qty * l.cost)}</td><td class="small">${l.batchNo || l.expiry ? PP.esc(l.batchNo || '—') + (l.expiry ? ' · ' + PP.esc(l.expiry) : '') : '—'}</td><td><button class="btn sm ghost" data-x="${i}">×</button></td></tr>`)
            .join('') || '<tr><td colspan="6"><div class="empty">ضيف أصناف</div></td></tr>';
          const total = lines.reduce((s, l) => s + l.qty * l.cost, 0);
          mm.body.querySelector('#pTotal').textContent = PP.money(total) + ' ' + PP.currency();
          mm.body.querySelector('#pPaid').value = total.toFixed(2);
          $$('[data-x]', mm.body).forEach((b) => (b.onclick = () => {
            lines.splice(Number(b.dataset.x), 1);
            draw();
          }));
        };
        draw();
        mm.body.querySelector('#prodSel').onchange = (e) => {
          const p = products.find((x) => x.id === e.target.value);
          if (p) mm.body.querySelector('#pCost').value = p.cost || 0;
        };
        mm.body.querySelector('#addLine').onclick = () => {
          const p = products.find((x) => x.id === mm.body.querySelector('#prodSel').value);
          const q = Number(mm.body.querySelector('#pQty').value) || 0;
          const c = Number(mm.body.querySelector('#pCost').value) || 0;
          if (!p || q <= 0) return PP.toast('اختار صنف وكمية', 'warn');
          const batchNo = (mm.body.querySelector('#pBatch').value || '').trim();
          const expiry = mm.body.querySelector('#pExpiry').value || '';
          lines.push({ productId: p.id, name: p.name, unit: p.baseUnit, qty: q, cost: c, batchNo: batchNo, expiry: expiry });
          mm.body.querySelector('#pBatch').value = '';
          mm.body.querySelector('#pExpiry').value = '';
          draw();
        };
        mm.root.querySelector('#saveP').onclick = async () => {
          if (!lines.length) return PP.toast('ضيف أصناف', 'warn');
          try {
            await PP.post('/api/purchases', {
              supplierId: mm.body.querySelector('#supSel').value || null,
              note: mm.body.querySelector('#pNote').value,
              paid: Number(mm.body.querySelector('#pPaid').value) || 0,
              lines,
            });
            mm.close();
            PP.toast('تم تسجيل أمر الشراء', 'ok');
            PP.route();
          } catch (e) {
            PP.err(e);
          }
        };
      },
    });
  }

  /* ================= suppliers ================= */
  async function renderSuppliers(host) {
    const res = await PP.get('/api/suppliers');
    host.innerHTML = `<div class="page-head"><h2>الموردين</h2><div class="spacer"></div><button class="btn" id="addS">+ مورد جديد</button></div>
    <div class="kpi" style="margin-bottom:14px"><div class="lbl">إجمالي المستحق للموردين</div><div class="val">${PP.money(res.totalDue)} ${PP.currency()}</div></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>المورد</th><th>الهاتف</th><th class="num">المستحق</th><th></th></tr></thead><tbody>
    ${res.suppliers
      .map(
        (s) => `<tr><td><b>${PP.esc(s.name)}</b></td><td dir="ltr" style="text-align:right">${PP.esc(s.phone || '')}</td>
      <td class="num money" style="color:${Number(s.balance) > 0 ? 'var(--danger)' : 'inherit'}">${PP.money(s.balance)}</td>
      <td style="white-space:nowrap">${Number(s.balance) > 0 ? `<button class="btn sm ok" data-pay="${s.id}">سداد</button>` : ''}<button class="btn sm ghost" data-st="${s.id}">كشف حساب</button><button class="btn sm ghost" data-pays="${s.id}">مدفوعات</button><button class="btn sm ghost" data-edit="${s.id}">تعديل</button></td></tr>`
      )
      .join('') || '<tr><td colspan="4"><div class="empty">مفيش موردين</div></td></tr>'}
    </tbody></table></div>`;

    const form = async (s) => {
      await PP.formModal({
        title: s ? 'تعديل مورد' : 'مورد جديد',
        fields: [
          { name: 'name', label: 'الاسم', value: s ? s.name : '' },
          { name: 'phone', label: 'الهاتف', value: s ? s.phone : '' },
          { name: 'notes', label: 'ملاحظات', value: s ? s.notes : '' },
        ],
        onSubmit: async (v) => {
          if (!v.name) throw new Error('اكتب الاسم');
          if (s) await PP.put('/api/suppliers/' + s.id, v);
          else await PP.post('/api/suppliers', v);
          PP.toast('تم الحفظ', 'ok');
          PP.route();
        },
      });
    };
    // every payment to a supplier can carry the transfer receipt / cheque photo
    const payments = async (s) => {
      const r = await PP.get('/api/suppliers/' + s.id);
      const rows = (r.payments || [])
        .map(
          (p) => `<tr><td class="small">${PP.dt(p.at)}</td><td class="num money">${PP.money(p.amount)}</td><td class="small">${PP.esc(p.note || '')}</td>
          <td style="white-space:nowrap">${PP.attach.btn(p, 'supplierPayment', p.id)}</td></tr>`
        )
        .join('');
      const m = PP.modal({
        title: 'مدفوعات ' + s.name,
        wide: true,
        body: rows
          ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th class="num">المبلغ</th><th>ملاحظات</th><th>مرفقات</th></tr></thead><tbody>${rows}</tbody></table></div>`
          : '<div class="empty">مفيش مدفوعات مسجلة للمورد ده</div>',
        footer: `<button class="btn ghost" data-close>إغلاق</button>`,
      });
      PP.attach.wire(m.root);
    };
    $$('[data-pays]', host).forEach((b) => (b.onclick = () => payments(res.suppliers.find((x) => x.id === b.dataset.pays))));
    $$('[data-st]', host).forEach((b) => (b.onclick = () => statementModal('supplier', b.dataset.st)));
    host.querySelector('#addS').onclick = () => form(null);
    $$('[data-edit]', host).forEach((b) => (b.onclick = () => form(res.suppliers.find((x) => x.id === b.dataset.edit))));
    $$('[data-pay]', host).forEach((b) => (b.onclick = async () => {
      const s = res.suppliers.find((x) => x.id === b.dataset.pay);
      await PP.formModal({
        title: 'سداد للمورد ' + s.name,
        fields: [{ name: 'amount', label: 'المبلغ (المستحق ' + PP.money(s.balance) + ')', type: 'number', value: s.balance, step: '0.01' }, { name: 'note', label: 'ملاحظة', value: '' }],
        onSubmit: async (v) => {
          await PP.post('/api/suppliers/' + s.id + '/pay', v);
          PP.toast('تم السداد', 'ok');
          PP.route();
        },
      });
    }));
  }

  /* ================= expenses ================= */
  async function renderExpenses(host) {
    const res = await PP.get('/api/expenses');
    host.innerHTML = `<div class="page-head"><h2>المصروفات</h2><div class="spacer"></div>
      <button class="btn ghost" id="xlsx">Excel</button><button class="btn" id="addE">+ مصروف</button></div>
    <div class="grid c2" style="margin-bottom:14px">
      <div class="kpi danger"><div class="lbl">إجمالي المصروفات</div><div class="val">${PP.money(res.total)} ${PP.currency()}</div></div>
      <div class="kpi"><div class="lbl">أكبر بند</div><div class="val" style="font-size:17px">${PP.esc(Object.entries(res.byCategory).sort((a, b) => b[1] - a[1])[0] ? Object.entries(res.byCategory).sort((a, b) => b[1] - a[1])[0][0] : '—')}</div></div>
    </div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th>البند</th><th class="num">المبلغ</th><th>ملاحظات</th><th>المستخدم</th><th></th></tr></thead><tbody>
    ${res.expenses
      .map(
        (e) => `<tr><td class="small">${PP.dt(e.at)}</td><td><span class="tag">${PP.esc(e.category)}</span></td><td class="num money">${PP.money(e.amount)}</td><td class="small">${PP.esc(e.note || '')}</td><td class="small">${PP.esc(e.userName || '')}</td>
      <td style="white-space:nowrap">${PP.attach.btn(e, 'expense', e.id)}${PP.state.user.role === 'owner' ? ` <button class="btn sm ghost" data-del="${e.id}">حذف</button>` : ''}</td></tr>`
      )
      .join('') || '<tr><td colspan="6"><div class="empty">مفيش مصروفات</div></td></tr>'}
    </tbody></table></div>`;

    PP.attach.wire(host);
    host.querySelector('#addE').onclick = async () => {
      const cats = ['إيجار', 'كهرباء ومياه', 'مرتبات', 'نقل', 'صيانة', 'أكياس وتغليف', 'مصروفات عامة'];
      await PP.formModal({
        title: 'مصروف جديد',
        fields: [
          { name: 'category', label: 'البند', type: 'select', value: cats[0], options: cats },
          { name: 'amount', label: 'المبلغ', type: 'number', value: '', step: '0.01', min: 0 },
          { name: 'note', label: 'ملاحظات', value: '' },
        ],
        onSubmit: async (v) => {
          await PP.post('/api/expenses', v);
          PP.toast('تم تسجيل المصروف', 'ok');
          PP.route();
        },
      });
    };
    host.querySelector('#xlsx').onclick = () => PP.download('/api/reports/xlsx?report=expenses&from=' + PP.dayStr(new Date(Date.now() - 30 * 86400000)) + '&to=' + PP.dayStr());
    $$('[data-del]', host).forEach((b) => (b.onclick = async () => {
      if (!(await PP.confirmBox('تحذف المصروف؟', { danger: true }))) return;
      await PP.del('/api/expenses/' + b.dataset.del);
      PP.route();
    }));
  }

  // كشف حساب مطبوع — عميل أو مورد (نفس الشكل، والحساب جاي من المستندات)
  async function statementModal(kind, id) {
    const base = kind === 'customer' ? '/api/customers/' : '/api/suppliers/';
    const st = await PP.get(base + id + '/statement');
    const isCust = kind === 'customer';
    PP.modal({
      title: 'كشف حساب — ' + st.partner.name,
      wide: true,
      body: `<div class="kv" style="margin-bottom:10px">
        <dt>${isCust ? 'عليه' : 'مستحق له'} آخر المدة</dt><dd style="color:${st.closing > 0 ? 'var(--danger)' : 'inherit'}">${PP.money(st.closing)} ${PP.currency()}</dd>
        <dt>رصيد أول المدة</dt><dd>${PP.money(st.opening)}</dd>
        <dt>عدد الحركات</dt><dd>${st.rows.length}</dd>
      </div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th>البيان</th><th class="num">${isCust ? 'عليه' : 'دفعنا'}</th><th class="num">${isCust ? 'دفع/مرتجع' : 'علينا'}</th><th class="num">الرصيد</th></tr></thead><tbody>
      ${st.rows.map((r) => `<tr><td class="small">${PP.dt(r.at)}</td><td>${PP.esc(r.label)}</td><td class="num">${r.debit ? PP.money(r.debit) : ''}</td><td class="num">${r.credit ? PP.money(r.credit) : ''}</td><td class="num">${PP.money(r.balance)}</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">مفيش حركة</div></td></tr>'}
      </tbody></table></div>`,
      footer: `<button class="btn" id="stPrint">طباعة / PDF</button><button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        mm.root.querySelector('#stPrint').onclick = () => PP.openPrint('/print/statement/' + kind + '/' + id);
      },
    });
  }
  PP.statementModal = statementModal;

  PP.views.sales = { render: renderSales };
  PP.views.purchases = { render: renderPurchases };
  PP.views.suppliers = { render: renderSuppliers };
  PP.views.expenses = { render: renderExpenses };
  PP.views.salesView = viewSale;
})();
