/* الوردية، الإنتاج، عروض الأسعار وأوامر الشغل */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  /* ================= cash / shift / day close ================= */

  // الفكة المصرية — العدّ بالفكة مش برقم واحد، عشان الغلط يبان في مكانه.
  const DENOMS = [200, 100, 50, 20, 10, 5, 1, 0.5, 0.25];
  const METHOD_LABEL = { cash: 'نقدي', card: 'كارت / فيزا', wallet: 'محفظة إلكترونية', credit: 'آجل' };
  let cashTab = 'shift';

  function printPage(url, title) {
    const pmode = (PP.state.settings && PP.state.settings.printMode) || 'screen';
    if (pmode === 'screen' || (window.matchMedia && window.matchMedia('(max-width: 820px)').matches)) return PP.showPrint(url, title);
    return PP.openPrint(url);
  }

  function diffTag(v) {
    if (v == null) return '—';
    if (Math.abs(v) < 0.01) return '<span class="tag ok">مطابق</span>';
    return v < 0 ? `<span class="tag danger">عجز ${PP.money(-v)}</span>` : `<span class="tag warn">زيادة ${PP.money(v)}</span>`;
  }

  async function renderCash(host) {
    const [cur, hist, dayRes, daysRes] = await Promise.all([
      PP.get('/api/cash/current'),
      PP.get('/api/cash/sessions'),
      PP.get('/api/day/current'),
      PP.get('/api/day/closes').catch(() => ({ dayCloses: [] })),
    ]);
    const sess = cur.session;
    const sum = cur.summary;
    const day = dayRes.totals;
    const dayClose = dayRes.close;
    const cur$ = PP.currency();
    const isOwner = PP.state.user && PP.state.user.role === 'owner';

    host.innerHTML = `<div class="page-head"><h2>الوردية وإغلاق اليوم</h2><div class="spacer"></div></div>
      <div class="tabs" style="margin-bottom:12px">
        <button class="tab ${cashTab === 'shift' ? 'active' : ''}" data-ctab="shift">وردية الكاشير</button>
        <button class="tab ${cashTab === 'day' ? 'active' : ''}" data-ctab="day">إغلاق اليوم</button>
      </div>
      <div id="cashBody"></div>`;

    const body = host.querySelector('#cashBody');
    $$('[data-ctab]', host).forEach((t) => (t.onclick = () => {
      cashTab = t.dataset.ctab;
      renderCash(host);
    }));

    if (cashTab === 'day') return drawDay(body, { day, dayClose, sess, cur$, isOwner, past: daysRes.dayCloses || [] });

    /* ---------- shift tab ---------- */
    body.innerHTML = `<div class="page-head" style="margin-bottom:10px">
        <div class="small muted">${sess ? 'الوردية ' + PP.esc(sess.no || '') + ' مفتوحة' : 'مفيش وردية مفتوحة'}</div>
        <div class="spacer"></div>
        ${sess
          ? `<button class="btn ghost" id="xBtn">معاينة (X)</button><button class="btn warn" id="closeBtn">تقفيل الوردية</button>`
          : '<button class="btn ok" id="openBtn">فتح وردية</button>'}
      </div>
      ${sess
        ? `<div class="grid c4">
        <div class="kpi"><div class="lbl">فتح الوردية</div><div class="val" style="font-size:15px">${PP.dt(sess.openedAt)}</div><div class="small muted">${PP.esc(sess.openedByName)}</div></div>
        <div class="kpi"><div class="lbl">رصيد البداية</div><div class="val">${PP.money(sess.openingFloat)}</div></div>
        <div class="kpi brand"><div class="lbl">المتوقع في الدرج</div><div class="val">${PP.money(sum.expected)}</div></div>
        <div class="kpi"><div class="lbl">فواتير الوردية</div><div class="val">${sum.salesCount}</div></div>
      </div>
      <div class="grid c2" style="margin-top:14px">
        <div class="card"><h3>حركة الدرج</h3>
          <div class="sumrow"><span>رصيد البداية</span><span>${PP.money(sum.openingFloat)}</span></div>
          <div class="sumrow"><span>مبيعات نقدية</span><span>${PP.money(sum.cashSales)}</span></div>
          <div class="sumrow"><span>مدفوع من الآجل</span><span>${PP.money(sum.creditPaid)}</span></div>
          <div class="sumrow"><span>تحصيلات من العملاء</span><span>${PP.money(sum.collectionsTotal)}</span></div>
          <div class="sumrow"><span>مرتجعات نقدية</span><span>- ${PP.money(sum.returnsCash)}</span></div>
          <div class="sumrow"><span>مصروفات من الدرج</span><span>- ${PP.money(sum.expensesTotal)}</span></div>
          <div class="sumrow"><span>مدفوعات موردين</span><span>- ${PP.money(sum.supplierPaid)}</span></div>
          <div class="sumrow"><span>مشتريات نقدية</span><span>- ${PP.money(sum.purchasesPaid)}</span></div>
          <div class="sumrow total"><span>المتوقع</span><span>${PP.money(sum.expected)} ${cur$}</span></div>
        </div>
        <div class="card"><h3>المبيعات حسب طريقة الدفع</h3>
          ${['cash', 'card', 'wallet', 'credit']
            .map((k) => `<div class="sumrow"><span>${METHOD_LABEL[k]}</span><span>${PP.money((sum.byMethod[k] || {}).sales || 0)}</span></div>`)
            .join('')}
          <div class="sumrow"><span>عدد الفواتير</span><span>${sum.salesCount}</span></div>
          <div class="sumrow"><span>خصومات</span><span>${PP.money(sum.discountsTotal)}</span></div>
          <div class="sumrow total"><span>إجمالي المبيعات</span><span>${PP.money(sum.salesTotal)} ${cur$}</span></div>
          <div class="hint">الكارت والمحفظة ما بيدخلوش الدرج، فمش بيتحسبوا في المتوقع.</div>
        </div>
      </div>`
        : `<div class="alert warn">مفيش وردية مفتوحة. افتح وردية واكتب رصيد البداية اللي في الدرج، عشان تقفيل اليوم يطلع صح.</div>`}
    <div class="card" style="margin-top:14px"><h3>الورديات السابقة</h3>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الوردية</th><th>الفتح</th><th>القفل</th><th class="num">بداية</th><th class="num">متوقع</th><th class="num">موجود</th><th class="num">الفرق</th><th></th></tr></thead><tbody>
      ${hist.sessions
        .map(
          (x) => `<tr><td class="small"><b>${PP.esc(x.no || '')}</b><div class="small muted">${PP.esc(x.openedByName || '')}</div></td>
        <td class="small">${PP.dt(x.openedAt)}</td><td class="small">${x.closedAt ? PP.dt(x.closedAt) : '<span class="tag ok">مفتوحة</span>'}</td>
        <td class="num">${PP.money(x.openingFloat)}</td><td class="num">${x.expected != null ? PP.money(x.expected) : '—'}</td><td class="num">${x.counted != null ? PP.money(x.counted) : '—'}</td>
        <td class="num">${diffTag(x.difference)}</td>
        <td>${`<button class="btn sm ghost" data-print="${x.id}">${x.closedAt ? 'Z' : 'X'}</button>`}</td></tr>`
        )
        .join('') || '<tr><td colspan="8"><div class="empty">مفيش ورديات</div></td></tr>'}
      </tbody></table></div>
    </div>`;

    const openBtn = body.querySelector('#openBtn');
    if (openBtn)
      openBtn.onclick = async () => {
        await PP.formModal({
          title: 'فتح وردية',
          fields: [{ name: 'openingFloat', label: 'رصيد البداية في الدرج', type: 'number', value: 0, step: '0.01', min: 0 }],
          submitText: 'فتح',
          onSubmit: async (v) => {
            await PP.post('/api/cash/open', v);
            await PP.refreshMe();
            PP.toast('اتفتحت الوردية', 'ok');
            PP.route();
          },
        });
      };

    const xBtn = body.querySelector('#xBtn');
    if (xBtn) xBtn.onclick = () => printPage('/print/cash/' + sess.id, 'معاينة وردية (X)');

    const closeBtn = body.querySelector('#closeBtn');
    if (closeBtn) closeBtn.onclick = () => openCloseShift(sess, sum);

    $$('[data-print]', body).forEach((b) => (b.onclick = () => printPage('/print/cash/' + b.dataset.print, 'تقرير وردية')));
  }

  // تقفيل الوردية: عدّ بالفكة، والفرق لازم سبب، والنتيجة تتطبع Z.
  function openCloseShift(sess, sum) {
    const expected = Number(sum.expected) || 0;
    const cur = PP.currency();
    const rows = DENOMS.map(
      (d) => `<label class="den-row"><span class="v">${PP.money(d)}</span>
        <input class="den" data-v="${d}" type="number" min="0" step="1" inputmode="numeric" value="" aria-label="عدد فكة ${PP.money(d)}">
        <span class="amt denAmt" data-v="${d}">0.00</span></label>`
    ).join('');
    const m = PP.modal({
      title: 'تقفيل وردية ' + (sess.no || ''),
      wide: true,
      body: `<div class="alert info">المتوقع في الدرج <b>${PP.money(expected)} ${PP.esc(cur)}</b>. عدّ الفكة وسجّل عدد كل ورقة وكل عملة.</div>
        <div class="den-grid">${rows}</div>
        <div class="sumrow"><span>المعدود</span><span id="cntTotal">0.00</span></div>
        <div class="sumrow total"><span>الفرق</span><span id="cntDiff">${PP.money(-expected)}</span></div>
        <div class="field"><label>سبب الفرق (مطلوب لو فيه عجز أو زيادة)</label><input class="input" id="cntReason" placeholder="مثال: نقص فكة / خطأ في الباقي"></div>
        <div class="err" id="cntErr" style="display:none"></div>`,
      footer: `<button class="btn warn" data-ok>تقفيل</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        const totalEl = mm.root.querySelector('#cntTotal');
        const diffEl = mm.root.querySelector('#cntDiff');
        const calc = () => {
          let total = 0;
          $$('.den', mm.root).forEach((inp) => {
            const v = Number(inp.dataset.v);
            const q = Math.max(0, Math.floor(Number(inp.value) || 0));
            const amt = Math.round(v * q * 100) / 100;
            total += amt;
            const cell = mm.root.querySelector('.denAmt[data-v="' + inp.dataset.v + '"]');
            if (cell) cell.textContent = PP.money(amt);
          });
          total = Math.round(total * 100) / 100;
          const diff = Math.round((total - expected) * 100) / 100;
          totalEl.textContent = PP.money(total) + ' ' + cur;
          diffEl.innerHTML = (diff > 0 ? '+' : '') + PP.money(diff) + ' ' + (Math.abs(diff) < 0.01 ? '' : diff < 0 ? '(عجز)' : '(زيادة)');
          diffEl.style.color = Math.abs(diff) < 0.01 ? 'inherit' : diff < 0 ? 'var(--danger)' : 'var(--ok)';
        };
        $$('.den', mm.root).forEach((inp) => (inp.oninput = calc));
        calc();
        mm.root.querySelector('[data-ok]').onclick = async () => {
          const denoms = $$('.den', mm.root)
            .map((inp) => ({ value: Number(inp.dataset.v), qty: Math.max(0, Math.floor(Number(inp.value) || 0)) }))
            .filter((d) => d.qty > 0);
          const reason = mm.root.querySelector('#cntReason').value.trim();
          const err = mm.root.querySelector('#cntErr');
          const btn = mm.root.querySelector('[data-ok]');
          btn.disabled = true;
          try {
            const r = await PP.post('/api/cash/close', { denoms, note: reason });
            mm.close();
            await PP.refreshMe();
            const v = r.session.variance;
            PP.toast(
              'اتقفلت الوردية. ' + (Math.abs(r.session.difference) < 0.01 ? 'الدرج مطابق.' : 'فرق ' + PP.money(r.session.difference) + (v ? ' اتسجل ' + (v.kind === 'shortage' ? 'عجز' : 'زيادة') : '')),
              'ok'
            );
            printPage('/print/cash/' + r.session.id, 'إيصال تقفيل الوردية (Z)');
            PP.route();
          } catch (e) {
            btn.disabled = false;
            err.textContent = e.message;
            err.style.display = '';
          }
        };
      },
    });
    return m;
  }

  /* ---------- إغلاق اليوم ---------- */
  function drawDay(body, ctx) {
    const { day, dayClose, cur$, isOwner, past } = ctx;
    const locked = dayClose && dayClose.status === 'closed';
    const openShifts = (day.shifts || []).filter((s) => !s.closed);
    const canClose = isOwner && !locked && !openShifts.length;

    body.innerHTML = `<div class="page-head" style="margin-bottom:10px">
        <div class="small muted">يوم ${PP.esc(day.day)}</div>
        <div class="spacer"></div>
        ${locked
          ? `<span class="tag danger">اليوم مقفول</span>`
          : `<button class="btn warn" id="dayBtn" ${canClose ? '' : 'disabled'}>إغلاق اليوم</button>`}
      </div>
      ${locked ? `<div class="alert warn">يوم ${PP.esc(day.day)} مقفول بمستند <b>${PP.esc(dayClose.no)}</b> (${PP.dt(dayClose.closedAt)}). مفيش فواتير أو مصروفات أو تعديلات هتتسجل فيه لحد ما المالك يفتحه بسبب مكتوب.</div>` : ''}
      ${openShifts.length
        ? `<div class="alert danger">فيه وردية مفتوحة: ${openShifts.map((s) => PP.esc(s.cashier || 'كاشير') + ' (' + PP.esc(s.no || '') + ')').join('، ')}. اقفل كل ورديات اليوم الأول.</div>`
        : ''}
      ${!isOwner && !locked ? '<div class="alert info">إغلاق اليوم وفتحه للمالك. إنت تقدر تشوف الأرقام وتطبع بس.</div>' : ''}
      <div class="grid c4">
        <div class="kpi brand"><div class="lbl">مبيعات اليوم</div><div class="val">${PP.money(day.salesTotal)}</div><div class="small muted">${day.salesCount} فاتورة</div></div>
        <div class="kpi"><div class="lbl">مرتجعات</div><div class="val">${PP.money(day.returnsTotal)}</div><div class="small muted">${day.returnsCount} مرتجع</div></div>
        <div class="kpi"><div class="lbl">مصروفات</div><div class="val">${PP.money(day.expensesTotal)}</div><div class="small muted">${day.expensesCount} مصروف</div></div>
        <div class="kpi"><div class="lbl">صافي الكاش</div><div class="val">${PP.money(day.cashIn - day.cashOut)}</div><div class="small muted">داخل ${PP.money(day.cashIn)} · خارج ${PP.money(day.cashOut)}</div></div>
      </div>
      <div class="grid c2" style="margin-top:14px">
        <div class="card"><h3>حسب طريقة الدفع</h3>
          ${['cash', 'card', 'wallet', 'credit']
            .map((k) => `<div class="sumrow"><span>${METHOD_LABEL[k]}</span><span>${PP.money((day.byMethod[k] || {}).sales || 0)}</span></div>`)
            .join('')}
          <div class="sumrow"><span>تحصيلات من العملاء</span><span>${PP.money(day.collectionsTotal)}</span></div>
          <div class="sumrow"><span>خصومات</span><span>${PP.money(day.discountsTotal)}</span></div>
          <div class="sumrow"><span>مدفوعات موردين</span><span>${PP.money(day.supplierPaid)}</span></div>
          <div class="sumrow"><span>عجز / زيادة ورديات</span><span>${PP.money(day.varianceOverage)} / - ${PP.money(day.varianceShortage)}</span></div>
        </div>
        <div class="card"><h3>الدرج</h3>
          <div class="sumrow"><span>رصيد بداية اليوم</span><span>${PP.money(day.openingCash)}</span></div>
          <div class="sumrow"><span>الكاش داخل</span><span>${PP.money(day.cashIn)}</span></div>
          <div class="sumrow"><span>الكاش خارج</span><span>- ${PP.money(day.cashOut)}</span></div>
          <div class="sumrow"><span>المتوقع نهاية اليوم</span><span>${PP.money(day.openingCash + day.cashIn - day.cashOut)} ${cur$}</span></div>
          <div class="sumrow total"><span>المعدود في آخر وردية</span><span>${day.closingCash == null ? '—' : PP.money(day.closingCash)} ${cur$}</span></div>
        </div>
      </div>
      <div class="card" style="margin-top:14px"><h3>ورديات اليوم</h3>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>الوردية</th><th>الكاشير</th><th>من</th><th>إلى</th><th class="num">بداية</th><th class="num">متوقع</th><th class="num">معدود</th><th class="num">الفرق</th><th></th></tr></thead><tbody>
        ${(day.shifts || [])
          .map(
            (s) => `<tr><td><b>${PP.esc(s.no || '')}</b></td><td class="small">${PP.esc(s.cashier || '')}</td>
            <td class="small">${PP.dt(s.openedAt)}</td><td class="small">${s.closedAt ? PP.dt(s.closedAt) : '<span class="tag warn">مفتوحة</span>'}</td>
            <td class="num">${PP.money(s.openingFloat)}</td><td class="num">${PP.money(s.expected)}</td>
            <td class="num">${s.counted == null ? '—' : PP.money(s.counted)}</td><td class="num">${diffTag(s.difference)}</td>
            <td><button class="btn sm ghost" data-print="${s.id}">${s.closed ? 'Z' : 'X'}</button></td></tr>`
          )
          .join('') || '<tr><td colspan="9"><div class="empty">مفيش ورديات في اليوم ده</div></td></tr>'}
        </tbody></table></div>
      </div>
      <div class="card" style="margin-top:14px"><h3>أيام مقفولة</h3>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>اليوم</th><th>المستند</th><th>اتقفل</th><th class="num">مبيعات</th><th class="num">مصروفات</th><th></th></tr></thead><tbody>
        ${(past || [])
          .map((d) => {
            const t = d.totals || {};
            return `<tr><td><b>${PP.esc(d.day)}</b>${d.status === 'reopened' ? ' <span class="tag warn">مفتوح</span>' : ''}</td>
              <td class="small">${PP.esc(d.no || '')}</td>
              <td class="small">${PP.dt(d.closedAt)}<div class="small muted">${PP.esc(d.closedByName || '')}</div></td>
              <td class="num">${PP.money(t.salesTotal || 0)}</td><td class="num">${PP.money(t.expensesTotal || 0)}</td>
              <td style="white-space:nowrap"><button class="btn sm ghost" data-zday="${d.id}">Z</button>
              ${isOwner && d.status === 'closed' ? `<button class="btn sm ghost" data-reopen="${d.id}">فتح</button>` : ''}</td></tr>`;
          })
          .join('') || '<tr><td colspan="6"><div class="empty">مفيش أيام مقفولة بعد</div></td></tr>'}
        </tbody></table></div>
      </div>`;

    const dayBtn = body.querySelector('#dayBtn');
    if (dayBtn)
      dayBtn.onclick = async () => {
        const ok = await PP.confirmBox(
          `هتقفل يوم ${day.day}: ${day.salesCount} فاتورة بإجمالي ${PP.money(day.salesTotal)} ${cur$}، ومصروفات ${PP.money(day.expensesTotal)}. بعد القفل مفيش أي فاتورة أو تعديل يتسجل في اليوم ده.`,
          { title: 'إغلاق اليوم', okText: 'اقفل اليوم', danger: true }
        );
        if (!ok) return;
        try {
          const r = await PP.post('/api/day/close', { day: day.day });
          await PP.refreshMe();
          PP.toast('اتقفل يوم ' + day.day, 'ok');
          printPage('/print/day/' + r.dayClose.id, 'تقرير إغلاق اليوم (Z)');
          PP.route();
        } catch (e) {
          PP.err(e);
        }
      };

    $$('[data-print]', body).forEach((b) => (b.onclick = () => printPage('/print/cash/' + b.dataset.print, 'تقرير وردية')));
    $$('[data-zday]', body).forEach((b) => (b.onclick = () => printPage('/print/day/' + b.dataset.zday, 'تقرير إغلاق اليوم (Z)')));
    $$('[data-reopen]', body).forEach(
      (b) =>
        (b.onclick = async () => {
          const id = b.dataset.reopen;
          await PP.formModal({
            title: 'فتح يوم مقفول',
            fields: [{ name: 'reason', label: 'سبب فتح اليوم (بيتسجل في سجل التدقيق)', value: '' }],
            submitText: 'فتح اليوم',
            onSubmit: async (v) => {
              await PP.post('/api/day/' + id + '/reopen', v);
              await PP.refreshMe();
              PP.toast('اتفتح اليوم — أي تعديل هيتسجل', 'ok');
              PP.route();
            },
          });
        })
    );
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
