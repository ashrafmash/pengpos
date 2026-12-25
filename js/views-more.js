/* الوردية، الإنتاج، عروض الأسعار وأوامر الشغل */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  /* ================= cash / shift ================= */
  async function renderCash(host) {
    const [cur, hist] = await Promise.all([PP.get('/api/cash/current'), PP.get('/api/cash/sessions')]);
    const s = cur.session;
    const sum = cur.summary;
    const cur$ = PP.currency();
    host.innerHTML = `<div class="page-head"><h2>الوردية (درج الكاشير)</h2><div class="spacer"></div>
      ${s ? '<button class="btn warn" id="closeBtn">تقفيل الوردية</button>' : '<button class="btn ok" id="openBtn">فتح وردية</button>'}
    </div>
    ${s
        ? `<div class="grid c4">
        <div class="kpi"><div class="lbl">فتح الوردية</div><div class="val" style="font-size:15px">${PP.dt(s.openedAt)}</div><div class="small muted">${PP.esc(s.openedByName)}</div></div>
        <div class="kpi"><div class="lbl">رصيد البداية</div><div class="val">${PP.money(s.openingFloat)}</div></div>
        <div class="kpi brand"><div class="lbl">المتوقع في الدرج</div><div class="val">${PP.money(sum.expected)}</div></div>
        <div class="kpi"><div class="lbl">فواتير الوردية</div><div class="val">${sum.salesCount}</div></div>
      </div>
      <div class="grid c2" style="margin-top:14px">
        <div class="card"><h3>ملخص الوردية</h3>
          <div class="sumrow"><span>رصيد البداية</span><span>${PP.money(sum.openingFloat)}</span></div>
          <div class="sumrow"><span>مبيعات نقدية</span><span>${PP.money(sum.cashSales)}</span></div>
          <div class="sumrow"><span>مبيعات آجلة</span><span>${PP.money(sum.creditSales)}</span></div>
          <div class="sumrow"><span>تحصيلات من العملاء</span><span>${PP.money(sum.collectionsTotal)}</span></div>
          <div class="sumrow"><span>مرتجعات</span><span>- ${PP.money(sum.returnsTotal)}</span></div>
          <div class="sumrow"><span>مصروفات</span><span>- ${PP.money(sum.expensesTotal)}</span></div>
          <div class="sumrow"><span>مدفوعات موردين</span><span>- ${PP.money(sum.supplierPaid)}</span></div>
          <div class="sumrow"><span>مشتريات نقدية</span><span>- ${PP.money(sum.purchasesPaid)}</span></div>
          <div class="sumrow total"><span>المتوقع</span><span>${PP.money(sum.expected)} ${cur$}</span></div>
        </div>
        <div class="card"><h3>إجمالي المبيعات</h3>
          <div class="kv"><dt>عدد الفواتير</dt><dd>${sum.salesCount}</dd><dt>إجمالي المبيعات</dt><dd>${PP.money(sum.salesTotal)} ${cur$}</dd><dt>على الحساب</dt><dd>${PP.money(sum.creditDue)} ${cur$}</dd><dt>تحصيلات</dt><dd>${PP.money(sum.collectionsTotal)} ${cur$}</dd></div>
          <div class="hint">التقفيل بيسجل المبلغ الموجود فعليًا والفرق، ويطلع إيصال تقفيل للطباعة.</div>
        </div>
      </div>`
        : `<div class="alert warn">مفيش وردية مفتوحة. افتح وردية واكتب رصيد البداية اللي في الدرج، عشان تقفيل اليوم يطلع صح.</div>`}
    <div class="card" style="margin-top:14px"><h3>الورديات السابقة</h3>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الفتح</th><th>القفل</th><th class="num">بداية</th><th class="num">متوقع</th><th class="num">موجود</th><th class="num">الفرق</th><th></th></tr></thead><tbody>
      ${hist.sessions
        .map(
          (x) => `<tr><td class="small">${PP.dt(x.openedAt)}</td><td class="small">${x.closedAt ? PP.dt(x.closedAt) : '<span class="tag ok">مفتوحة</span>'}</td>
        <td class="num">${PP.money(x.openingFloat)}</td><td class="num">${x.expected != null ? PP.money(x.expected) : '—'}</td><td class="num">${x.counted != null ? PP.money(x.counted) : '—'}</td>
        <td class="num" style="color:${x.difference ? (x.difference < 0 ? 'var(--danger)' : 'var(--ok)') : 'inherit'}">${x.difference != null ? PP.money(x.difference) : '—'}</td>
        <td>${x.closedAt ? `<button class="btn sm ghost" data-print="${x.id}">إيصال</button>` : ''}</td></tr>`
        )
        .join('') || '<tr><td colspan="7"><div class="empty">مفيش ورديات</div></td></tr>'}
      </tbody></table></div>
    </div>`;

    const openBtn = host.querySelector('#openBtn');
    if (openBtn)
      openBtn.onclick = async () => {
        await PP.formModal({
          title: 'فتح وردية',
          fields: [{ name: 'openingFloat', label: 'رصيد البداية في الدرج', type: 'number', value: 0, step: '0.01' }],
          submitText: 'فتح',
          onSubmit: async (v) => {
            await PP.post('/api/cash/open', v);
            await PP.refreshMe();
            PP.toast('اتفتحت الوردية', 'ok');
            PP.route();
          },
        });
      };
    const closeBtn = host.querySelector('#closeBtn');
    if (closeBtn)
      closeBtn.onclick = async () => {
        await PP.formModal({
          title: 'تقفيل الوردية',
          fields: [
            { name: 'counted', label: 'المبلغ الموجود فعليًا في الدرج', type: 'number', value: Math.round(sum.expected * 100) / 100, step: '0.01' },
            { name: 'note', label: 'ملاحظات', value: '' },
          ],
          submitText: 'تقفيل',
          onSubmit: async (v) => {
            const r = await PP.post('/api/cash/close', v);
            await PP.refreshMe();
            PP.toast('اتقفلت الوردية. الفرق: ' + PP.money(r.session.difference), 'ok');
            const pmode = (PP.state.settings && PP.state.settings.printMode) || 'screen';
            if (pmode === 'screen') PP.showPrint('/print/cash/' + r.session.id, 'إيصال تقفيل الوردية');
            else PP.openPrint('/print/cash/' + r.session.id);
            PP.route();
          },
        });
      };
    $$('[data-print]', host).forEach((b) => (b.onclick = () => PP.openPrint('/print/cash/' + b.dataset.print)));
  }

  /* ================= production ================= */
  async function renderProduction(host) {
    const [prod, res] = await Promise.all([PP.get('/api/products'), PP.get('/api/production')]);
    const products = prod.products;
    const roast = PP.mod('roast');
    host.innerHTML = `<div class="page-head"><h2>الإنتاج</h2><div class="spacer"></div>
      <button class="btn" id="newProd">+ ${roast ? 'تحميص / تصفية' : 'إنتاج من وصفة'}</button></div>
    <div class="alert info">${roast ? 'التحميص بيحوّل المادة الخام لصنف نهائي بنسبة تصفية. التكلفة بتتحسب على المواد المستهلكة.' : 'الإنتاج بيسحب المكونات من المخزون حسب الوصفة ويضيف الصنف النهائي.'}</div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>الأمر</th><th>التاريخ</th><th>الصنف</th><th class="num">الكمية</th><th>المستهلك</th><th>المستخدم</th></tr></thead><tbody>
    ${res.productions
      .map(
        (p) => `<tr><td><b>${PP.esc(p.no)}</b></td><td class="small">${PP.dt(p.at)}</td><td>${PP.esc(p.productName)}</td>
      <td class="num">${PP.qty(p.qty)}</td>
      <td class="small">${p.consumes.map((c) => `${PP.esc(c.name)} (${PP.qty(c.qty)})`).join('، ')}${p.yieldPct ? ` · تصفية ${p.yieldPct}%` : ''}</td>
      <td class="small">${PP.esc(p.userName || '')}</td></tr>`
      )
      .join('') || '<tr><td colspan="6"><div class="empty">مفيش أوامر إنتاج</div></td></tr>'}
    </tbody></table></div>`;

    host.querySelector('#newProd').onclick = () => {
      const finished = products.filter((p) => !p.isService);
      const m = PP.modal({
        title: roast ? 'تحميص / تصفية' : 'إنتاج من وصفة',
        body: roast
          ? `<div class="field"><label>المادة الخام</label><select class="input" id="raw">${finished.map((p) => `<option value="${p.id}">${PP.esc(p.name)}</option>`).join('')}</select></div>
             <div class="field"><label>الكمية الخام</label><input class="input" id="rawQty" type="number" step="0.001" value="1"></div>
             <div class="field"><label>نسبة التصفية %</label><input class="input" id="yield" type="number" step="1" value="80"></div>
             <div class="field"><label>الصنف النهائي</label><select class="input" id="out">${finished.map((p) => `<option value="${p.id}">${PP.esc(p.name)}</option>`).join('')}</select></div>
             <div class="sumrow total"><span>الناتج المتوقع</span><span id="expect">0</span></div>`
          : `<div class="field"><label>الصنف النهائي (له وصفة)</label><select class="input" id="out">${finished.filter((p) => (p.recipe || []).length).map((p) => `<option value="${p.id}">${PP.esc(p.name)}</option>`).join('') || '<option value="">مفيش أصناف لها وصفة</option>'}</select></div>
             <div class="field"><label>الكمية المنتجة</label><input class="input" id="qty" type="number" step="0.001" value="1"></div>
             <div class="hint" id="recipeHint"></div>`,
        footer: `<button class="btn ok" id="doProd">تنفيذ</button><button class="btn ghost" data-close>إلغاء</button>`,
        onOpen: (mm) => {
          if (roast) {
            const upd = () => {
              const q = Number(mm.body.querySelector('#rawQty').value) || 0;
              const y = Number(mm.body.querySelector('#yield').value) || 0;
              mm.body.querySelector('#expect').textContent = PP.qty(Math.round(((q * y) / 100) * 1000) / 1000) + ' ' + PP.currency();
            };
            ['#rawQty', '#yield'].forEach((s) => (mm.body.querySelector(s).oninput = upd));
            upd();
          } else {
            const sel = mm.body.querySelector('#out');
            const hint = () => {
              const p = finished.find((x) => x.id === sel.value);
              mm.body.querySelector('#recipeHint').textContent = p ? 'المكونات: ' + p.recipe.map((r) => `${(finished.find((x) => x.id === r.productId) || {}).name || '؟'} × ${r.qty}`).join('، ') : '';
            };
            sel.onchange = hint;
            hint();
          }
          mm.root.querySelector('#doProd').onclick = async () => {
            try {
              const body = roast
                ? {
                    kind: 'roast',
                    productId: mm.body.querySelector('#out').value,
                    rawProductId: mm.body.querySelector('#raw').value,
                    rawQty: Number(mm.body.querySelector('#rawQty').value) || 0,
                    yieldPct: Number(mm.body.querySelector('#yield').value) || 80,
                    qty: Math.round((((Number(mm.body.querySelector('#rawQty').value) || 0) * (Number(mm.body.querySelector('#yield').value) || 80)) / 100) * 1000) / 1000,
                  }
                : { kind: 'recipe', productId: mm.body.querySelector('#out').value, qty: Number(mm.body.querySelector('#qty').value) || 0 };
              await PP.post('/api/production', body);
              mm.close();
              PP.toast('تم تنفيذ الإنتاج', 'ok');
              PP.route();
            } catch (e) {
              PP.err(e);
            }
          };
        },
      });
    };
  }

  /* ================= jobs / quotes ================= */
  async function renderJobs(host) {
    const [res, prod, cust] = await Promise.all([PP.get('/api/jobs'), PP.get('/api/products'), PP.get('/api/customers')]);
    const statusLabel = { draft: 'عرض', approved: 'معتمد', done: 'منفذ', canceled: 'ملغي' };
    host.innerHTML = `<div class="page-head"><h2>عروض الأسعار وأوامر الشغل</h2><div class="spacer"></div>
      <button class="btn" id="newJob">+ ${PP.mod('quotes') ? 'عرض سعر / أمر شغل' : 'أمر شغل'}</button></div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>الرقم</th><th>التاريخ</th><th>النوع</th><th>العميل</th><th class="num">الإجمالي</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${res.jobs
      .map(
        (j) => `<tr><td><b>${PP.esc(j.no)}</b></td><td class="small">${PP.dt(j.at)}</td><td>${j.kind === 'job' ? 'أمر شغل' : 'عرض سعر'}</td>
      <td>${PP.esc(j.customerName || '—')}</td><td class="num money">${PP.money(j.total)}</td>
      <td><span class="tag ${j.status === 'done' ? 'ok' : j.status === 'canceled' ? 'danger' : 'info'}">${statusLabel[j.status] || j.status}</span></td>
      <td style="white-space:nowrap">
        <button class="btn sm ghost" data-print="${j.id}">طباعة</button>
        ${!j.invoicedSaleId ? `<button class="btn sm" data-inv="${j.id}">فاتورة</button>` : '<span class="tag ok">اتفوتر</span>'}
        <button class="btn sm ghost" data-status="${j.id}">حالة</button>
      </td></tr>`
      )
      .join('') || '<tr><td colspan="7"><div class="empty">مفيش عروض أو أوامر شغل</div></td></tr>'}
    </tbody></table></div>`;

    host.querySelector('#newJob').onclick = () => {
      const lines = [];
      const m = PP.modal({
        title: 'عرض سعر / أمر شغل جديد',
        wide: true,
        body: `<div class="grid c2">
          <div class="field"><label>النوع</label><select class="input" id="kind"><option value="quote">عرض سعر</option><option value="job">أمر شغل</option></select></div>
          <div class="field"><label>العميل</label><input class="input" id="cname" placeholder="اسم العميل"></div>
        </div>
        <div class="field"><label>وصف الشغل</label><textarea class="input" id="desc" rows="2" placeholder="مثال: تركيب سخان + مواسير"></textarea></div>
        <div class="field"><label>إضافة بند</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <select class="input" id="jprod" style="flex:1;min-width:160px"><option value="">بند يدوي</option>${prod.products.map((p) => `<option value="${p.id}">${PP.esc(p.name)}</option>`).join('')}</select>
            <input class="input" id="jname" placeholder="اسم البند" style="flex:1;min-width:140px">
            <input class="input" id="jqty" type="number" step="0.001" value="1" style="width:80px">
            <input class="input" id="jprice" type="number" step="0.01" value="0" style="width:100px">
            <button class="btn" id="addLine">ضيف</button>
          </div>
        </div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>البند</th><th class="num">كمية</th><th class="num">سعر</th><th class="num">إجمالي</th><th></th></tr></thead><tbody id="jlines"></tbody></table></div>
        <div class="grid c2" style="margin-top:8px"><div class="field"><label>خصم</label><input class="input" id="jdisc" type="number" step="0.01" value="0"></div>
        <div class="field"><label>ملاحظات</label><input class="input" id="jnote"></div></div>
        <div class="sumrow total"><span>الصافي</span><span id="jtotal">0.00</span></div>`,
        footer: `<button class="btn ok" id="saveJ">حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
        onOpen: (mm) => {
          const draw = () => {
            mm.body.querySelector('#jlines').innerHTML = lines
              .map((l, i) => `<tr><td>${PP.esc(l.name)}</td><td class="num">${PP.qty(l.qty)}</td><td class="num">${PP.money(l.price)}</td><td class="num">${PP.money(l.qty * l.price)}</td><td><button class="btn sm ghost" data-x="${i}">×</button></td></tr>`)
              .join('') || '<tr><td colspan="5"><div class="empty">ضيف بنود</div></td></tr>';
            const total = lines.reduce((s, l) => s + l.qty * l.price, 0) - (Number(mm.body.querySelector('#jdisc').value) || 0);
            mm.body.querySelector('#jtotal').textContent = PP.money(Math.max(0, total)) + ' ' + PP.currency();
            $$('[data-x]', mm.body).forEach((b) => (b.onclick = () => {
              lines.splice(Number(b.dataset.x), 1);
              draw();
            }));
          };
          draw();
          mm.body.querySelector('#jdisc').oninput = draw;
          mm.body.querySelector('#jprod').onchange = (e) => {
            const p = prod.products.find((x) => x.id === e.target.value);
            if (p) {
              mm.body.querySelector('#jname').value = p.name;
              mm.body.querySelector('#jprice').value = p.price;
            }
          };
          mm.body.querySelector('#addLine').onclick = () => {
            const name = mm.body.querySelector('#jname').value.trim() || (prod.products.find((x) => x.id === mm.body.querySelector('#jprod').value) || {}).name;
            const q = Number(mm.body.querySelector('#jqty').value) || 0;
            const pr = Number(mm.body.querySelector('#jprice').value) || 0;
            if (!name || q <= 0) return PP.toast('اكتب بند وكمية', 'warn');
            lines.push({ productId: mm.body.querySelector('#jprod').value || null, name, qty: q, price: pr });
            mm.body.querySelector('#jname').value = '';
            draw();
          };
          mm.root.querySelector('#saveJ').onclick = async () => {
            if (!lines.length) return PP.toast('ضيف بنود', 'warn');
            try {
              const r = await PP.post('/api/jobs', {
                kind: mm.body.querySelector('#kind').value,
                customerName: mm.body.querySelector('#cname').value,
                description: mm.body.querySelector('#desc').value,
                discount: Number(mm.body.querySelector('#jdisc').value) || 0,
                note: mm.body.querySelector('#jnote').value,
                lines,
              });
              mm.close();
              PP.toast('تم الحفظ', 'ok');
              PP.openPrint('/print/quote/' + r.job.id);
              PP.route();
            } catch (e) {
              PP.err(e);
            }
          };
        },
      });
    };

    $$('[data-print]', host).forEach((b) => (b.onclick = () => PP.openPrint('/print/quote/' + b.dataset.print)));
    $$('[data-inv]', host).forEach((b) => (b.onclick = async () => {
      if (!(await PP.confirmBox('تحويل العرض لفاتورة بيع؟', { okText: 'حوّل لفاتورة' }))) return;
      try {
        const r = await PP.post('/api/jobs/' + b.dataset.inv + '/invoice', { method: 'cash' });
        PP.toast('اتعملت الفاتورة ' + r.sale.no, 'ok');
        const jmode = (PP.state.settings && PP.state.settings.printMode) || 'screen';
        if (jmode === 'screen') PP.showPrint('/print/receipt/' + r.sale.id, 'الفاتورة');
        else PP.openPrint('/print/receipt/' + r.sale.id);
        PP.route();
      } catch (e) {
        PP.err(e);
      }
    }));
    $$('[data-status]', host).forEach((b) => (b.onclick = async () => {
      const j = res.jobs.find((x) => x.id === b.dataset.status);
      await PP.formModal({
        title: 'حالة ' + j.no,
        fields: [{ name: 'status', label: 'الحالة', type: 'select', value: j.status, options: [{ value: 'draft', label: 'عرض' }, { value: 'approved', label: 'معتمد' }, { value: 'done', label: 'منفذ' }, { value: 'canceled', label: 'ملغي' }] }],
        onSubmit: async (v) => {
          await PP.put('/api/jobs/' + j.id, v);
          PP.route();
        },
      });
    }));
  }

  PP.views.cash = { render: renderCash };
  PP.views.production = { render: renderProduction };
  PP.views.jobs = { render: renderJobs };
})();
