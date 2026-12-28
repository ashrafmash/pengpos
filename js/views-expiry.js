/* الصلاحية والتشغيلات — اللي منتهي، واللي قرب، واللي بلا تاريخ */
(function () {
  'use strict';
  const PP = window.PP;

  const st = { days: null };

  function daysLabel(d) {
    if (d == null) return '—';
    if (d < 0) return `فات ${Math.abs(d)} يوم`;
    if (d === 0) return 'ينتهي النهارده';
    return `فاضل ${d} يوم`;
  }

  function row(r, kind) {
    const tone = kind === 'expired' ? 'var(--danger)' : kind === 'soon' ? 'var(--warn, #b45309)' : 'inherit';
    return `<tr>
      <td><b>${PP.esc(r.productName)}</b></td>
      <td class="small">${PP.esc(r.batchNo || '—')}</td>
      <td class="small" dir="ltr" style="text-align:right">${PP.esc(r.expiry || '—')}</td>
      <td class="small" style="color:${tone}">${PP.esc(daysLabel(r.days))}</td>
      <td class="num">${PP.qty(r.qty)} <span class="small muted">${PP.esc(r.baseUnit)}</span></td>
      <td class="num">${PP.money(r.value)}</td>
    </tr>`;
  }

  function table(title, rows, kind, empty) {
    return `<div class="card" style="margin-top:14px"><h3>${title}</h3>
      ${
        rows.length
          ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th>التشغيلة</th><th>الصلاحية</th><th>المتبقي</th><th class="num">الكمية</th><th class="num">القيمة بالتكلفة</th></tr></thead><tbody>${rows
              .map((r) => row(r, kind))
              .join('')}</tbody></table></div>`
          : `<div class="empty">${empty}</div>`
      }</div>`;
  }

  async function render(host) {
    const res = await PP.get('/api/expiry' + (st.days ? '?days=' + st.days : ''));
    const t = res.totals;
    const cur = PP.currency();
    host.innerHTML = `<div class="page-head"><h2>الصلاحية والتشغيلات</h2><div class="spacer"></div>
      <select class="input" id="expDays" style="width:auto">
        ${[7, 15, 30, 60, 90].map((d) => `<option value="${d}" ${Number(res.days) === d ? 'selected' : ''}>تنبيه قبل ${d} يوم</option>`).join('')}
      </select>
      <button class="btn ghost" id="expPrint">طباعة</button></div>
    <div class="alert info">البيع بيسحب من التشغيلة الأقرب للانتهاء الأول. لو صنف مش بيتتبع صلاحية، مفيش تشغيلات ليه.</div>
    <div class="grid c4">
      <div class="kpi danger"><div class="lbl">منتهي</div><div class="val">${t.expiredCount}</div><div class="small muted">${PP.money(t.expiredValue)} ${cur}</div></div>
      <div class="kpi"><div class="lbl">قرب ينتهي (${res.days} يوم)</div><div class="val">${t.soonCount}</div><div class="small muted">${PP.money(t.soonValue)} ${cur}</div></div>
      <div class="kpi"><div class="lbl">تشغيلات بلا تاريخ</div><div class="val">${t.noDateCount}</div><div class="small muted">${PP.money(t.noDateValue)} ${cur}</div></div>
      <div class="kpi"><div class="lbl">مخزون بلا تشغيلة</div><div class="val">${t.looseCount}</div><div class="small muted">أصناف بتتبع الصلاحية</div></div>
    </div>
    ${table('منتهي — اسحبه من الرف', res.expired, 'expired', 'مفيش حاجة منتهية. تمام.')}
    ${table('قرب ينتهي — رتّبه في الأول أو اعمل عليه عرض', res.soon, 'soon', 'مفيش حاجة قربت تنتهي في المدة دي.')}
    ${
      res.noDate.length
        ? `<div class="card" style="margin-top:14px"><h3>تشغيلات بلا تاريخ صلاحية</h3>
      <div class="hint">كميات داخلة من رصيد افتتاحي أو تسوية أو إنتاج. لو الصنف بيتتبع صلاحية، اكتب التاريخ من «المخزون ← تسوية» وقت الإضافة.</div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">القيمة</th><th>المصدر</th></tr></thead><tbody>${res.noDate
        .map((r) => `<tr><td><b>${PP.esc(r.productName)}</b></td><td class="num">${PP.qty(r.qty)} <span class="small muted">${PP.esc(r.baseUnit)}</span></td><td class="num">${PP.money(r.value)}</td><td class="small">${PP.esc(r.ref || '—')}</td></tr>`)
        .join('')}</tbody></table></div></div>`
        : ''
    }
    ${
      res.loose.length
        ? `<div class="card" style="margin-top:14px"><h3>أصناف بتتبع الصلاحية وفيها مخزون مش متغطي بتشغيلة</h3>
      <div class="hint">ده مخزون قديم اتسجل قبل ما تشغيل الصلاحية يتفعّل. اعمل تسوية بالتاريخ عشان يبقى متتبع.</div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">المخزون</th><th class="num">المتغطي بتشغيلات</th><th class="num">الفارق</th></tr></thead><tbody>${res.loose
        .map((r) => `<tr><td><b>${PP.esc(r.productName)}</b></td><td class="num">${PP.qty(r.stock)}</td><td class="num">${PP.qty(r.covered)}</td><td class="num" style="color:var(--warn, #b45309)">${PP.qty(r.gap)}</td></tr>`)
        .join('')}</tbody></table></div></div>`
        : ''
    }`;

    host.querySelector('#expDays').onchange = (e) => {
      st.days = Number(e.target.value);
      render(host);
    };
    host.querySelector('#expPrint').onclick = () => {
      const rows = []
        .concat(res.expired.map((r) => ['منتهي', r]))
        .concat(res.soon.map((r) => ['قرب ينتهي', r]))
        .concat(res.noDate.map((r) => ['بلا تاريخ', r]));
      const html = `<html dir="rtl"><head><meta charset="utf-8"><title>تقرير الصلاحية</title>
        <style>body{font-family:sans-serif;padding:16px}table{width:100%;border-collapse:collapse;font-size:12px}td,th{border-bottom:1px solid #ddd;padding:5px;text-align:right}h1{font-size:18px}</style></head>
        <body><h1>تقرير الصلاحية — ${PP.esc(PP.state.settings.shopName)} — ${PP.dayStr()}</h1>
        <table><thead><tr><th>الحالة</th><th>الصنف</th><th>التشغيلة</th><th>الصلاحية</th><th>المتبقي</th><th>الكمية</th><th>القيمة</th></tr></thead><tbody>
        ${rows.map(([k, r]) => `<tr><td>${k}</td><td>${PP.esc(r.productName)}</td><td>${PP.esc(r.batchNo || '—')}</td><td>${PP.esc(r.expiry || '—')}</td><td>${PP.esc(daysLabel(r.days))}</td><td>${PP.qty(r.qty)}</td><td>${PP.money(r.value)}</td></tr>`).join('')}
        </tbody></table></body></html>`;
      const w = window.open(URL.createObjectURL(new Blob([html], { type: 'text/html; charset=utf-8' })), '_blank');
      if (!w) PP.toast('المتصفح منع فتح صفحة الطباعة. اسمح بالنوافذ المنبثقة.', 'warn');
    };
  }

  PP.views.expiry = { render: render };
})();
