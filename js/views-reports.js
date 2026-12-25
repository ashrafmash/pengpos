/* التقارير */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  const st = { from: PP.dayStr(new Date(Date.now() - 29 * 86400000)), to: PP.dayStr(), cat: '' };

  async function render(host) {
    const s = await PP.get('/api/reports/summary?from=' + st.from + '&to=' + st.to + (st.cat ? '&category=' + encodeURIComponent(st.cat) : ''));
    const cats = (await PP.get('/api/categories')).categories;
    const cur = PP.currency();
    host.innerHTML = `<div class="page-head"><h2>التقارير</h2><div class="spacer"></div>
      <input class="input" type="date" id="from" value="${st.from}" style="width:auto">
      <input class="input" type="date" id="to" value="${st.to}" style="width:auto">
      <button class="pill" data-preset="today">النهارده</button>
      <button class="pill" data-preset="week">آخر 7 أيام</button>
      <button class="pill" data-preset="month">آخر 30 يوم</button>
      <select class="input" id="repCat" style="width:auto"><option value="">كل التصنيفات</option>${PP.catTree(cats)
        .map((t) => `<optgroup label="${PP.esc(t.cat.name)}"><option value="${t.cat.id}" ${st.cat === t.cat.id ? 'selected' : ''}>${PP.esc(t.cat.name)} (كل)</option>${t.children.map((c) => `<option value="${c.id}" ${st.cat === c.id ? 'selected' : ''}>— ${PP.esc(c.name)}</option>`).join('')}</optgroup>`)
        .join('')}</select>
      <button class="btn ghost" id="printBtn">طباعة / PDF</button>
      <button class="btn" id="xlsxBtn">Excel</button></div>

    <div class="grid c4">
      <div class="kpi brand"><div class="lbl">صافي المبيعات</div><div class="val">${PP.money(s.netSales)}</div><div class="small muted">${s.invoiceCount} فاتورة</div></div>
      <div class="kpi ok"><div class="lbl">صافي الربح</div><div class="val">${PP.money(s.netProfit)}</div><div class="small muted">ربح إجمالي ${PP.money(s.grossProfit)}</div></div>
      <div class="kpi danger"><div class="lbl">المصروفات</div><div class="val">${PP.money(s.expensesTotal)}</div></div>
      <div class="kpi"><div class="lbl">مرتجعات</div><div class="val">${PP.money(s.returnsTotal)}</div></div>
    </div>
    <div class="grid c4" style="margin-top:14px">
      <div class="kpi"><div class="lbl">مبيعات نقدية</div><div class="val" style="font-size:18px">${PP.money(s.cashSales)}</div></div>
      <div class="kpi"><div class="lbl">مبيعات آجلة</div><div class="val" style="font-size:18px">${PP.money(s.creditSales)}</div></div>
      <div class="kpi"><div class="lbl">مديونية العملاء</div><div class="val" style="font-size:18px">${PP.money(s.creditOutstanding)}</div></div>
      <div class="kpi"><div class="lbl">قيمة المخزون</div><div class="val" style="font-size:18px">${PP.money(s.stockValue)}</div><div class="small muted">${s.lowStock} صنف تحت الحد</div></div>
    </div>

    <div class="grid c2" style="margin-top:14px">
      <div class="card"><h3>اليوميات</h3>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>اليوم</th><th class="num">فواتير</th><th class="num">مبيعات</th><th class="num">مرتجعات</th><th class="num">ربح</th><th class="num">مصروفات</th></tr></thead><tbody>
        ${s.byDay
          .map((d) => `<tr><td>${PP.esc(d.date)}</td><td class="num">${d.count}</td><td class="num money">${PP.money(d.sales)}</td><td class="num">${PP.money(d.returns)}</td><td class="num">${PP.money(d.profit)}</td><td class="num">${PP.money(d.expenses)}</td></tr>`)
          .join('') || '<tr><td colspan="6"><div class="empty">مفيش حركة</div></td></tr>'}
        </tbody></table></div>
      </div>
      <div class="card"><h3>أعلى الأصناف</h3>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">الإيراد</th><th class="num">الربح</th></tr></thead><tbody>
        ${s.topProducts
          .map((p) => `<tr><td>${PP.esc(p.name)}</td><td class="num">${PP.qty(p.qty)}</td><td class="num money">${PP.money(p.total)}</td><td class="num">${PP.money(p.profit)}</td></tr>`)
          .join('') || '<tr><td colspan="4"><div class="empty">مفيش مبيعات</div></td></tr>'}
        </tbody></table></div>
      </div>
    </div>

    <div class="card" style="margin-top:14px"><h3>تصدير البيانات</h3>
      <div class="btn-row">
        <button class="btn ghost" data-x="sales">تصدير الفواتير (Excel)</button>
        <button class="btn ghost" data-x="products">تصدير الأصناف (Excel)</button>
        <button class="btn ghost" data-x="stock">جرد المخزون (Excel)</button>
        <button class="btn ghost" data-x="expenses">المصروفات (Excel)</button>
        <button class="btn ghost" data-x="credit">أرصدة العملاء (Excel)</button>
      </div>
      <div class="hint">ملفات Excel بتفتح في Excel وGoogle Sheets واللغة عربية سليمة.</div>
    </div>`;

    host.querySelector('#repCat').onchange = (e) => {
      st.cat = e.target.value;
      render(host);
    };
    host.querySelector('#from').onchange = (e) => {
      st.from = e.target.value;
      render(host);
    };
    host.querySelector('#to').onchange = (e) => {
      st.to = e.target.value;
      render(host);
    };
    $$('[data-preset]', host).forEach((b) => (b.onclick = () => {
      const p = b.dataset.preset;
      st.to = PP.dayStr();
      st.from = p === 'today' ? st.to : PP.dayStr(new Date(Date.now() - (p === 'week' ? 6 : 29) * 86400000));
      render(host);
    }));
    host.querySelector('#printBtn').onclick = () => PP.openPrint('/print/report?from=' + st.from + '&to=' + st.to);
    host.querySelector('#xlsxBtn').onclick = () => PP.download('/api/reports/xlsx?report=sales&from=' + st.from + '&to=' + st.to);
    $$('[data-x]', host).forEach((b) => (b.onclick = () => PP.download('/api/reports/xlsx?report=' + b.dataset.x + '&from=' + st.from + '&to=' + st.to)));
  }

  PP.views.reports = { render };
})();
