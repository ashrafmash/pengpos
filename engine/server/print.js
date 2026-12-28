'use strict';

const { money, qty, r2, num } = require('./lib/util');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString('ar-EG', { year: 'numeric', month: '2-digit', day: '2-digit' }) + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function baseCss(settings) {
  return `
  @font-face{font-family:'PengArabic';src:url('/fonts/NotoSansArabic-Regular.ttf') format('truetype');font-weight:400}
  @font-face{font-family:'PengArabic';src:url('/fonts/NotoSansArabic-Bold.ttf') format('truetype');font-weight:700}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;font-family:'PengArabic',sans-serif;direction:rtl;color:#111}
  .sheet{margin:0 auto;background:#fff}
  table{width:100%;border-collapse:collapse}
  .muted{color:#555}
  .center{text-align:center}
  .row{display:flex;justify-content:space-between;gap:8px}
  .totals div{padding:2px 0}
  .big{font-size:1.25em;font-weight:700}
  .toolbar{position:fixed;top:10px;left:10px;display:flex;gap:8px;z-index:9}
  .toolbar button{font-family:inherit;font-size:14px;padding:8px 14px;border:1px solid #ccc;border-radius:8px;background:#fff;cursor:pointer}
  @media print{.toolbar{display:none!important}body{background:#fff}}
  `;
}

function resolveMode(settings, override) {
  const m = override || (settings && settings.printMode) || ((settings && settings.receiptWidth === 58) ? 'thermal58' : 'screen');
  return ['screen', 'thermal80', 'thermal58', 'a4'].indexOf(m) >= 0 ? m : 'screen';
}

function receiptHTML(sale, settings, overrideMode) {
  const mode = resolveMode(settings, overrideMode);
  const thermal = mode === 'thermal80' || mode === 'thermal58';
  const widthMm = mode === 'thermal58' ? 58 : mode === 'thermal80' ? 80 : (settings.receiptWidth === 58 ? 58 : 80);
  const currency = settings.currency || 'ج.م';
  const autoPrint = thermal || mode === 'a4' ? !!settings.printReceiptAutomatically : false;

  // which delivery the item came from, so a batch can be traced on paper too
  const batchNote = (l) => {
    const b = Array.isArray(l.batches) && l.batches.length ? l.batches[0] : null;
    if (!b) return '';
    const bits = [];
    if (b.batchNo) bits.push('تشغيلة ' + esc(b.batchNo));
    if (b.expiry) bits.push('صلاحية ' + esc(b.expiry));
    return bits.length ? `<div class="muted" style="font-size:.82em;line-height:1.25">${bits.join(' · ')}</div>` : '';
  };

  const lines = sale.lines
    .map(
      (l) => `<tr>
      <td class="nm">${esc(l.name)}${l.unit ? ` <span class="muted">(${esc(l.unit)})</span>` : ''}${batchNote(l)}</td>
      <td class="c">${qty(l.qty)}</td>
      <td class="c">${money(l.price)}</td>
      <td class="l">${money(l.total)}</td>
    </tr>`
    )
    .join('');

  const change = sale.method === 'cash' ? r2(num(sale.paid) - num(sale.total)) : 0;

  const css =
    mode === 'a4'
      ? `@page{size:A4;margin:14mm}
         body{font-size:13px;background:#f3f4f6}
         .sheet{width:180mm;margin:0 auto;padding:10mm;background:#fff;border-radius:6px}
         .shop{font-size:22px}
         table.items td,table.items th{border-bottom:1px solid #e2e8f0;padding:6px 4px}
         thead td{border-bottom:2px solid #334155}
         .totals{font-size:14px;max-width:80mm;margin-right:auto}
         @media print{body{background:#fff}.sheet{width:auto;padding:0;box-shadow:none}}`
      : mode === 'screen'
      ? `body{font-size:12.5px;background:#fff}
         .sheet{width:100%;max-width:340px;padding:10px;margin:0 auto}`
      : `@page{size:${widthMm}mm auto;margin:3mm}
         body{width:${widthMm}mm;font-size:${widthMm === 58 ? 10.5 : 12}px}
         .sheet{width:${widthMm}mm;padding:2mm}`;

  const tableCss = thermal || mode === 'screen'
    ? `table.items{width:100%;border-collapse:collapse}
       table.items td{padding:2px 0}
       thead td{font-weight:700;border-bottom:1px solid #333;padding-bottom:2px}
       td.c{text-align:center;width:38px}
       td.l{text-align:left;width:64px}
       td.nm{padding-left:2px}`
    : `table.items{width:100%;border-collapse:collapse;margin-top:6px}
       table.items td{padding:6px 4px}
       thead td{font-weight:700}
       td.c{text-align:center;width:60px}
       td.l{text-align:left;width:90px}`;

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <title>${esc(sale.no)}</title>
  <style>${baseCss(settings)}
  ${css}
  ${tableCss}
  .shop{font-weight:700;text-align:center;margin-bottom:2px}
  .meta{font-size:.92em;margin:4px 0}
  hr{border:0;border-top:1px dashed #333;margin:5px 0}
  .totals{margin-top:4px}
  .totals div{padding:2px 0}
  .totals .big{font-size:1.2em;font-weight:700;border-top:1px dashed #333;margin-top:4px;padding-top:4px}
  .footer{text-align:center;margin-top:6px;font-size:.9em}
  .printbar{text-align:center;margin-bottom:8px}
  @media print{.toolbar,.printbar{display:none!important}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="shop">${esc(settings.receiptHeader || settings.shopName)}</div>
    ${settings.address ? `<div class="center" style="font-size:.85em">${esc(settings.address)}</div>` : ''}
    ${settings.phone ? `<div class="center" style="font-size:.85em">ت: ${esc(settings.phone)}</div>` : ''}
    <hr>
    <div class="meta row"><span>${sale.type === 'return' ? 'مرتجع' : 'فاتورة'} ${esc(sale.no)}</span><span>${fmtDate(sale.at)}</span></div>
    ${sale.customerName ? `<div class="meta">العميل: ${esc(sale.customerName)}</div>` : ''}
    <div class="meta">الكاشير: ${esc(sale.userName || '')}</div>
    <hr>
    <table class="items"><thead><tr><td>الصنف</td><td class="c">كمية</td><td class="c">سعر</td><td class="l">إجمالي</td></tr></thead>
    <tbody>${lines}</tbody></table>
    <hr>
    <div class="totals">
      <div class="row"><span>الإجمالي قبل الخصم</span><span>${money(sale.subtotal)} ${esc(currency)}</span></div>
      ${sale.discount ? `<div class="row"><span>خصم</span><span>-${money(sale.discount)}</span></div>` : ''}
      ${sale.tax ? `<div class="row"><span>ض.ق.م (مشمولة)</span><span>${money(sale.tax)}</span></div>` : ''}
      <div class="row big"><span>الإجمالي</span><span>${money(sale.total)} ${esc(currency)}</span></div>
      <div class="row"><span>${sale.method === 'credit' ? 'مدفوع من الآجل' : 'المدفوع'}</span><span>${money(sale.paid)}</span></div>
      ${change > 0 ? `<div class="row"><span>الباقي</span><span>${money(change)}</span></div>` : ''}
      ${sale.due ? `<div class="row"><span>المتبقي (آجل)</span><span>${money(sale.due)}</span></div>` : ''}
    </div>
    <hr>
    <div class="footer">${esc(settings.receiptFooter || '')}</div>
    <div class="footer" style="font-size:.75em;margin-top:4px">Pengpos</div>
  </div>
  <script>${autoPrint ? 'window.onload=function(){setTimeout(function(){window.print()},300)}' : ''}</script>
  </body></html>`;
}

function reportHTML(s, settings) {
  const currency = settings.currency || 'ج.م';
  const dayRows = s.byDay
    .map(
      (d) => `<tr><td>${esc(d.date)}</td><td>${d.count}</td><td>${money(d.sales)}</td><td>${money(d.returns)}</td><td>${money(d.profit)}</td><td>${money(d.expenses)}</td></tr>`
    )
    .join('');
  const prodRows = s.topProducts
    .map((p) => `<tr><td>${esc(p.name)}</td><td>${qty(p.qty)} ${esc(p.unit || '')}</td><td>${money(p.total)}</td><td>${money(p.profit)}</td></tr>`)
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير ${esc(s.from)} - ${esc(s.to)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:14mm}
  body{font-size:13px;background:#f3f4f6}
  .sheet{width:182mm;padding:0}
  h1{font-size:20px;margin:0 0 4px}
  h2{font-size:15px;margin:18px 0 6px;border-bottom:2px solid #1f6feb;padding-bottom:4px}
  table.data{border:1px solid #d0d7de}
  table.data td,table.data th{border:1px solid #d0d7de;padding:5px 7px;text-align:right}
  table.data th{background:#eef2f7}
  .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px}
  .kpi{border:1px solid #d0d7de;border-radius:8px;padding:8px;background:#fafbfc}
  .kpi b{display:block;font-size:16px;margin-top:2px}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1f6feb;padding-bottom:8px}
  @media print{body{background:#fff}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="head">
      <div><h1>${esc(settings.shopName)}</h1><div class="muted">تقرير أعمال من ${esc(s.from)} إلى ${esc(s.to)}</div></div>
      <div class="muted">طُبع: ${fmtDate(new Date().toISOString())}</div>
    </div>
    <div class="kpis">
      <div class="kpi">إجمالي المبيعات<b>${money(s.salesTotal)} ${esc(currency)}</b></div>
      <div class="kpi">المرتجعات<b>${money(s.returnsTotal)}</b></div>
      <div class="kpi">صافي المبيعات<b>${money(s.netSales)}</b></div>
      <div class="kpi">عدد الفواتير<b>${s.invoiceCount}</b></div>
      <div class="kpi">مبيعات نقدية<b>${money(s.cashSales)}</b></div>
      <div class="kpi">مبيعات آجلة<b>${money(s.creditSales)}</b></div>
      <div class="kpi">ربح إجمالي<b>${money(s.grossProfit)}</b></div>
      <div class="kpi">مصروفات<b>${money(s.expensesTotal)}</b></div>
      <div class="kpi">صافي الربح<b>${money(s.netProfit)}</b></div>
      <div class="kpi">تحصيلات آجلة<b>${money(s.collections)}</b></div>
      <div class="kpi">مديونية العملاء<b>${money(s.creditOutstanding)}</b></div>
      <div class="kpi">قيمة المخزون<b>${money(s.stockValue)}</b></div>
    </div>
    <h2>اليوميات</h2>
    <table class="data"><thead><tr><th>التاريخ</th><th>فواتير</th><th>مبيعات</th><th>مرتجعات</th><th>ربح</th><th>مصروفات</th></tr></thead><tbody>${dayRows || '<tr><td colspan="6">مفيش حركة في الفترة دي</td></tr>'}</tbody></table>
    <h2>أعلى الأصناف</h2>
    <table class="data"><thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th></tr></thead><tbody>${prodRows || '<tr><td colspan="4">مفيش مبيعات</td></tr>'}</tbody></table>
  </div>
  </body></html>`;
}

function quoteHTML(job, settings) {
  const currency = settings.currency || 'ج.م';
  const rows = job.lines
    .map((l) => `<tr><td>${esc(l.name)}</td><td>${qty(l.qty)}</td><td>${money(l.price)}</td><td>${money(l.total)}</td></tr>`)
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(job.no)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:16mm}
  body{font-size:14px}
  .sheet{width:170mm}
  h1{font-size:22px;margin:0}
  table.items{margin-top:14px;border:1px solid #ccc}
  table.items td,table.items th{border:1px solid #ccc;padding:7px;text-align:right}
  table.items th{background:#f1f5f9}
  .tot{width:60%;margin-right:auto;margin-top:10px}
  .tot td{padding:5px;border-bottom:1px solid #eee}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="head" style="display:flex;justify-content:space-between;border-bottom:3px solid #1f6feb;padding-bottom:8px">
      <div><h1>${esc(settings.shopName)}</h1><div class="muted">${esc(settings.phone || '')}</div></div>
      <div style="text-align:left"><div><b>${job.kind === 'job' ? 'أمر شغل' : 'عرض سعر'} ${esc(job.no)}</b></div><div class="muted">${fmtDate(job.at)}</div></div>
    </div>
    <div style="margin-top:12px">السيد/ ${esc(job.customerName || 'عميل')} ${job.phone ? ' - ' + esc(job.phone) : ''}</div>
    ${job.description ? `<div class="muted" style="margin-top:6px">${esc(job.description)}</div>` : ''}
    <table class="items"><thead><tr><th>البند</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
    <table class="tot">
      <tr><td>الإجمالي</td><td>${money(job.total + (job.discount || 0))} ${esc(currency)}</td></tr>
      ${job.discount ? `<tr><td>خصم</td><td>-${money(job.discount)}</td></tr>` : ''}
      <tr><td><b>الصافي</b></td><td><b>${money(job.total)} ${esc(currency)}</b></td></tr>
    </table>
    ${job.note ? `<div class="muted" style="margin-top:14px">${esc(job.note)}</div>` : ''}
  </div>
  </body></html>`;
}

const METHOD_LABEL = { cash: 'نقدي', card: 'كارت / فيزا', wallet: 'محفظة إلكترونية', credit: 'آجل' };

function money2(n) {
  return money(r2(num(n)));
}

// إيصال الوردية: X للوردية اللي لسه مفتوحة، وZ بعد التقفيل.
// على 80/58 مم بيطلع كالمعتاد، وعلى A4 بيطلع ورقة فيها جدولين واضحين.
function cashHTML(sess, settings, opts) {
  const o = opts || {};
  const mode = resolveMode(settings, o.mode);
  const thermal = mode === 'thermal80' || mode === 'thermal58';
  const widthMm = mode === 'thermal58' ? 58 : 80;
  const currency = settings.currency || 'ج.م';
  const s = sess.summary || {};
  const isZ = !!sess.closedAt;
  const title = isZ ? 'إيصال تقفيل وردية (Z)' : 'تقرير وردية مفتوحة (X)';
  const by = (k) => (s.byMethod && s.byMethod[k]) || { sales: 0, returns: 0, count: 0 };
  const diff = sess.difference == null ? null : r2(sess.difference);
  const diffLabel = diff == null ? '' : Math.abs(diff) < 0.01 ? 'مطابق' : diff < 0 ? 'عجز' : 'زيادة';
  const expenses = (s.expenses || []).map((e) => `<div class="row"><span>${esc(e.category)}${e.note ? ' — ' + esc(e.note) : ''}</span><span>${money2(e.amount)}</span></div>`).join('');

  const cashRows = [
    ['رصيد البداية', money2(s.openingFloat)],
    ['نقدي داخل الدرج', money2(s.cashIn)],
    ['نقدي خارج الدرج', '- ' + money2(s.cashOut)],
  ]
    .map(([k, v]) => `<div class="row"><span>${k}</span><span>${v}</span></div>`)
    .join('');

  const methodRows = ['cash', 'card', 'wallet', 'credit']
    .map((k) => {
      const m = by(k);
      if (!m.sales && !m.returns) return '';
      return `<div class="row"><span>${METHOD_LABEL[k]}</span><span>${money2(m.sales)}${m.returns ? ' — مرتجع ' + money2(m.returns) : ''}</span></div>`;
    })
    .join('');

  const denoms = (sess.denoms || [])
    .map((d) => `<div class="row"><span>${qty(d.value)} × ${d.qty}</span><span>${money2(d.amount)}</span></div>`)
    .join('');

  const body = `
    <div class="center big">${esc(settings.shopName)}</div>
    ${settings.phone ? `<div class="center muted">ت: ${esc(settings.phone)}</div>` : ''}
    <div class="center">${title}</div>
    <hr>
    <div class="row"><span>الوردية</span><span>${esc(sess.no || '')}</span></div>
    <div class="row"><span>الكاشير</span><span>${esc(sess.openedByName || '')}</span></div>
    <div class="row"><span>من</span><span>${fmtDate(sess.openedAt)}</span></div>
    <div class="row"><span>إلى</span><span>${sess.closedAt ? fmtDate(sess.closedAt) : 'لسه مفتوحة'}</span></div>
    <hr>
    <div class="row"><span>عدد الفواتير</span><span>${num(s.salesCount)}</span></div>
    <div class="row"><span>إجمالي المبيعات</span><span>${money2(s.salesTotal)} ${esc(currency)}</span></div>
    <div class="row"><span>خصومات</span><span>${money2(s.discountsTotal)}</span></div>
    <div class="row"><span>مرتجعات (${num(s.returnsCount)})</span><span>- ${money2(s.returnsTotal)}</span></div>
    <hr>
    <div class="muted">حسب طريقة الدفع</div>
    ${methodRows || '<div class="row"><span>مفيش مبيعات</span><span>0.00</span></div>'}
    ${by('credit').sales ? `<div class="row muted"><span>مدفوع من الآجل</span><span>${money2(s.creditPaid)}</span></div>` : ''}
    <hr>
    <div class="muted">حركة الدرج</div>
    ${cashRows}
    ${expenses ? `<div class="muted">مصروفات من الدرج</div>${expenses}` : ''}
    <div class="row"><span>تحصيلات من العملاء</span><span>${money2(s.collectionsTotal)}</span></div>
    <hr>
    <div class="row big"><span>المتوقع</span><span>${money2(sess.expected != null ? sess.expected : s.expected)} ${esc(currency)}</span></div>
    ${isZ ? `<div class="row big"><span>المعدود</span><span>${money2(sess.counted)}</span></div>
    <div class="row big"><span>الفرق${diffLabel ? ' (' + diffLabel + ')' : ''}</span><span>${diff > 0 ? '+' : ''}${money2(diff)}</span></div>` : ''}
    ${isZ && denoms ? `<hr><div class="muted">الفكة المعدودة</div>${denoms}` : ''}
    ${sess.reason ? `<div class="muted">السبب: ${esc(sess.reason)}</div>` : ''}
    ${isZ && sess.variance ? `<div class="muted">اتسجل ${sess.variance.kind === 'shortage' ? 'مصروف عجز' : 'إيراد زيادة'} ${esc(sess.variance.no || '')}</div>` : ''}
    ${!isZ ? `<div class="muted">دي معاينة قبل التقفيل — الأرقام بتتغير لحد ما تقفل الوردية.</div>` : ''}
    <hr>
    <div class="row" style="margin-top:14px"><span>توقيع الكاشير</span><span>توقيع المسؤول</span></div>
    <div class="row muted" style="margin-top:18px"><span>____________</span><span>____________</span></div>`;

  if (thermal) {
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title} ${esc(sess.no || '')}</title>
  <style>${baseCss(settings)}
  @page{size:${widthMm}mm auto;margin:3mm}
  body{width:${widthMm}mm;font-size:12px}
  .sheet{padding:2mm}
  hr{border:0;border-top:1px dashed #333;margin:5px 0}
  .row{display:flex;justify-content:space-between;gap:6px;padding:1px 0}
  .big{font-size:1.12em;font-weight:700}
  .muted{color:#444;font-size:.92em;margin-top:3px}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${body}</div></body></html>`;
  }

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title} ${esc(sess.no || '')}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:14mm}
  body{font-size:13px;background:#f3f4f6}
  .sheet{width:180mm;background:#fff;padding:10mm;border-radius:6px}
  hr{border:0;border-top:1px solid #d0d7de;margin:10px 0}
  .row{display:flex;justify-content:space-between;gap:10px;padding:3px 0}
  .big{font-size:1.15em;font-weight:700}
  .muted{color:#555;margin-top:6px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0;border-radius:0}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${body}</div></body></html>`;
}

// تقرير إغلاق اليوم (Z) — ورقة A4 أو 80 مم.
function dayHTML(doc, settings, opts) {
  const o = opts || {};
  const mode = resolveMode(settings, o.mode);
  const thermal = mode === 'thermal80' || mode === 'thermal58';
  const widthMm = mode === 'thermal58' ? 58 : 80;
  const currency = settings.currency || 'ج.م';
  const t = doc.totals || {};
  const by = (k) => (t.byMethod && t.byMethod[k]) || { sales: 0, returns: 0, count: 0 };
  const shiftRows = (t.shifts || [])
    .map(
      (s) => `<tr><td>${esc(s.no || '')}</td><td>${esc(s.cashier || '')}</td><td>${fmtDate(s.openedAt)}</td><td>${s.closedAt ? fmtDate(s.closedAt) : 'مفتوحة'}</td>
      <td class="n">${money2(s.openingFloat)}</td><td class="n">${money2(s.expected)}</td><td class="n">${s.counted == null ? '—' : money2(s.counted)}</td>
      <td class="n">${s.difference == null ? '—' : money2(s.difference)}</td></tr>`
    )
    .join('');
  const methodRows = ['cash', 'card', 'wallet', 'credit']
    .map((k) => `<tr><td>${METHOD_LABEL[k]}</td><td class="n">${money2(by(k).sales)}</td><td class="n">${money2(by(k).returns)}</td><td class="n">${by(k).count}</td></tr>`)
    .join('');
  const expenseRows = (t.expenses || []).map((e) => `<tr><td>${esc(e.category)}</td><td>${esc(e.note || '')}</td><td class="n">${money2(e.amount)}</td></tr>`).join('');

  const lines = [
    ['عدد الفواتير', num(t.salesCount)],
    ['إجمالي المبيعات', money2(t.salesTotal) + ' ' + currency],
    ['خصومات', money2(t.discountsTotal)],
    ['مرتجعات (' + num(t.returnsCount) + ')', '- ' + money2(t.returnsTotal)],
    ['صافي المبيعات', money2(t.netSales)],
    ['تحصيلات من العملاء', money2(t.collectionsTotal)],
    ['مصروفات', '- ' + money2(t.expensesTotal)],
    ['مدفوعات موردين', '- ' + money2(t.supplierPaid)],
    ['مشتريات نقدية', '- ' + money2(t.purchasesPaid)],
    ['عجز ورديات', '- ' + money2(t.varianceShortage)],
    ['زيادة ورديات', money2(t.varianceOverage)],
    ['رصيد بداية اليوم', money2(t.openingCash)],
    ['الكاش داخل', money2(t.cashIn)],
    ['الكاش خارج', '- ' + money2(t.cashOut)],
    ['المعدود في آخر وردية', t.closingCash == null ? '—' : money2(t.closingCash)],
  ]
    .map(([k, v]) => `<div class="row"><span>${k}</span><span>${v}</span></div>`)
    .join('');

  const head = `
    <div class="center big">${esc(settings.shopName)}</div>
    ${settings.phone ? `<div class="center muted">ت: ${esc(settings.phone)}</div>` : ''}
    <div class="center">تقرير إغلاق يوم — Z</div>
    <hr>
    <div class="row"><span>اليوم</span><span>${esc(doc.day)}</span></div>
    <div class="row"><span>رقم المستند</span><span>${esc(doc.no || '')}</span></div>
    <div class="row"><span>اتقفل</span><span>${fmtDate(doc.closedAt)}</span></div>
    <div class="row"><span>بواسطة</span><span>${esc(doc.closedByName || '')}</span></div>
    <hr>`;

  const tail = `
    <hr>
    <div class="row" style="margin-top:14px"><span>توقيع المسؤول</span><span>توقيع المالك</span></div>
    <div class="row muted" style="margin-top:18px"><span>____________</span><span>____________</span></div>`;

  if (thermal) {
    const shiftLines = (t.shifts || [])
      .map((s) => `<div class="row"><span>${esc(s.no || '')} ${esc(s.cashier || '')}</span><span>${money2(s.counted == null ? s.expected : s.counted)}</span></div>`)
      .join('');
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إغلاق ${esc(doc.day)}</title>
  <style>${baseCss(settings)}
  @page{size:${widthMm}mm auto;margin:3mm}
  body{width:${widthMm}mm;font-size:12px}
  .sheet{padding:2mm}
  hr{border:0;border-top:1px dashed #333;margin:5px 0}
  .row{display:flex;justify-content:space-between;gap:6px;padding:1px 0}
  .big{font-size:1.12em;font-weight:700}
  .muted{color:#444;font-size:.92em;margin-top:3px}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${head}
    <div class="muted">الورديات</div>${shiftLines || '<div>مفيش ورديات</div>'}
    <hr>${lines}${tail}</div></body></html>`;
  }

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إغلاق ${esc(doc.day)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:12mm}
  body{font-size:12.5px;background:#f3f4f6}
  .sheet{width:186mm;background:#fff;padding:9mm;border-radius:6px}
  h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #1f6feb;padding-bottom:4px}
  table.data{width:100%;border-collapse:collapse}
  table.data th,table.data td{border:1px solid #d0d7de;padding:4px 6px;text-align:right}
  table.data th{background:#eef2f7}
  td.n{text-align:left;white-space:nowrap}
  hr{border:0;border-top:1px solid #d0d7de;margin:8px 0}
  .row{display:flex;justify-content:space-between;gap:10px;padding:2px 0}
  .big{font-size:1.15em;font-weight:700}
  .muted{color:#555;margin-top:4px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0;border-radius:0}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">${head}
    <h2>الورديات</h2>
    <table class="data"><thead><tr><th>الوردية</th><th>الكاشير</th><th>من</th><th>إلى</th><th>بداية</th><th>متوقع</th><th>معدود</th><th>الفرق</th></tr></thead>
    <tbody>${shiftRows || '<tr><td colspan="8">مفيش ورديات في اليوم ده</td></tr>'}</tbody></table>
    <h2>حسب طريقة الدفع</h2>
    <table class="data"><thead><tr><th>الطريقة</th><th>مبيعات</th><th>مرتجعات</th><th>عدد الفواتير</th></tr></thead><tbody>${methodRows}</tbody></table>
    <h2>ملخص اليوم</h2>
    ${lines}
    <h2>المصروفات</h2>
    <table class="data"><thead><tr><th>البند</th><th>ملاحظة</th><th>المبلغ</th></tr></thead><tbody>${expenseRows || '<tr><td colspan="3">مفيش مصروفات</td></tr>'}</tbody></table>
    ${(doc.reopenings || []).length ? `<h2>إعادة فتح</h2>${doc.reopenings.map((x) => `<div class="row"><span>${fmtDate(x.at)} — ${esc(x.name || '')}</span><span>${esc(x.reason || '')}</span></div>`).join('')}` : ''}
    ${tail}</div></body></html>`;
}

function stocktakeHTML(st, settings) {
  const rows = st.lines
    .map((l) => {
      const diff = l.counted == null ? null : r2(num(l.counted) - num(l.systemQty));
      return `<tr>
      <td>${esc(l.name)}</td><td>${esc(l.baseUnit)}</td>
      <td class="c">${qty(l.systemQty)}</td>
      <td class="c">${l.counted == null ? '—' : qty(l.counted)}</td>
      <td class="c" style="color:${diff ? (diff < 0 ? '#b91c1c' : '#166534') : '#111'}">${diff == null ? '—' : (diff > 0 ? '+' : '') + qty(diff)}</td>
      <td class="c">${money(l.cost || 0)}</td>
      <td class="c">${diff == null ? '—' : money(diff * num(l.cost))}</td>
    </tr>`;
    })
    .join('');
  const t = st.totals || {};
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>جرد ${esc(st.no)}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:12mm}
  body{font-size:12px;background:#f3f4f6}
  .sheet{width:186mm;margin:0 auto;background:#fff;padding:8mm;border-radius:6px}
  h1{font-size:19px;margin:0}
  table{width:100%;border-collapse:collapse;margin-top:8px}
  th,td{border:1px solid #d7dee8;padding:4px 6px;text-align:right}
  th{background:#eef4fb}
  td.c{text-align:center}
  .kpi{display:flex;gap:10px;margin-top:10px;font-size:12px}
  .kpi div{border:1px solid #d7dee8;border-radius:6px;padding:5px 9px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0}}
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div style="display:flex;justify-content:space-between;border-bottom:3px solid #1f6feb;padding-bottom:6px">
      <div><h1>${esc(settings.shopName)} — جرد ${esc(st.no)}</h1>
      <div class="muted">${esc(st.scopeLabel || '')} · ${fmtDate(st.at)} · ${esc(st.userName || '')}</div></div>
      <div class="muted">${st.status === 'approved' ? 'معتمد ' + fmtDate(st.approvedAt) : 'لسه مش معتمد'}</div>
    </div>
    <div class="kpi">
      <div>أصناف معدودة: <b>${t.counted || 0}</b> من ${t.total || st.lines.length}</div>
      <div style="color:${(t.uncounted || 0) ? '#b91c1c' : '#111'}">لم يُجرَد: <b>${t.uncounted || 0}</b></div>
      <div>زيادة: <b>${money(t.gain || 0)}</b></div>
      <div>عجز: <b>${money(t.loss || 0)}</b></div>
      <div>صافي الفرق: <b>${money(t.net || 0)} ${esc(settings.currency || '')}</b></div>
    </div>
    <table><thead><tr><th>الصنف</th><th>الوحدة</th><th>النظام</th><th>المعدود</th><th>الفرق</th><th>التكلفة</th><th>قيمة الفرق</th></tr></thead>
    <tbody>${rows}</tbody></table>
    ${(st.lines || []).some((l) => l.counted == null) ? `<div style="margin-top:10px"><b>أصناف لم تُجرَد (${st.lines.filter((l) => l.counted == null).length}):</b><div class="muted">${st.lines.filter((l) => l.counted == null).map((l) => esc(l.name)).join(' · ')}</div></div>` : ''}
    ${st.reason ? `<div class="muted" style="margin-top:8px">السبب: ${esc(st.reason)}</div>` : ''}
  </div>
  </body></html>`;
}

function statementHTML(st, settings) {
  const currency = settings.currency || 'ج.م';
  const isCust = st.kind === 'customer';
  const p = st.partner || {};
  const period = st.from || st.to ? 'من ' + esc(st.from || 'البداية') + ' إلى ' + esc(st.to || 'النهارده') : 'كل الحركات';
  const rows = st.rows
    .map(
      (r) => `<tr>
      <td>${esc(String(r.at).slice(0, 10))}</td>
      <td>${esc(r.label)}</td>
      <td class="l">${r.debit ? money(r.debit) : ''}</td>
      <td class="l">${r.credit ? money(r.credit) : ''}</td>
      <td class="l">${money(r.balance)}</td>
    </tr>`
    )
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف حساب ${esc(p.name || '')}</title>
  <style>${baseCss(settings)}
  @page{size:A4;margin:14mm}
  body{font-size:12.5px;background:#f3f4f6}
  .sheet{width:182mm;margin:0 auto;background:#fff;padding:9mm;border-radius:6px}
  h1{font-size:20px;margin:0}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1f6feb;padding-bottom:8px}
  .who{margin:12px 0;font-size:14px}
  table.st{width:100%;border-collapse:collapse;margin-top:6px}
  table.st th,table.st td{border:1px solid #d7dee8;padding:5px 7px;text-align:right}
  table.st th{background:#eef4fb}
  table.st td.l{text-align:left;font-variant-numeric:tabular-nums;white-space:nowrap}
  table.st tr.opening td{background:#fafbfc;color:#555}
  table.st tr.total td{font-weight:700;background:#eef4fb}
  table.st tr.closing td{font-weight:700;font-size:14px}
  @media print{body{background:#fff}.sheet{width:auto;padding:0}}
  /* على التليفون الصفحة بتتصغّر تدخل الشاشة بدل ما تتقص */
  @media screen and (max-width:640px){
    body{font-size:10.5px;background:#fff}
    .sheet{width:100%;padding:6px}
    .head{flex-direction:column;gap:4px}
    h1{font-size:16px}
    table.st th,table.st td{padding:4px 3px}
    table.st th{font-size:9.5px}
  }
  </style></head><body>
  <div class="toolbar"><button onclick="window.print()">طباعة / حفظ PDF</button><button onclick="window.close()">إغلاق</button></div>
  <div class="sheet">
    <div class="head">
      <div><h1>${esc(settings.shopName)}</h1>
      <div class="muted">${esc(settings.address || '')}${settings.phone ? ' · ت: ' + esc(settings.phone) : ''}</div></div>
      <div style="text-align:left"><div><b>كشف حساب ${isCust ? 'عميل' : 'مورد'}</b></div><div class="muted">${period}</div>
      <div class="muted">طُبع: ${fmtDate(new Date().toISOString())}</div></div>
    </div>
    <div class="who">
      <div><b>${esc(p.name || '')}</b></div>
      ${p.phone ? `<div class="muted">ت: ${esc(p.phone)}</div>` : ''}
      ${p.address ? `<div class="muted">${esc(p.address)}</div>` : ''}
    </div>
    <table class="st">
      <thead><tr><th style="width:22%">التاريخ</th><th>البيان</th><th style="width:16%">${isCust ? 'عليه' : 'دفعنا'}</th><th style="width:16%">${isCust ? 'دفع / مرتجع' : 'علينا'}</th><th style="width:18%">الرصيد</th></tr></thead>
      <tbody>
        <tr class="opening"><td colspan="4">رصيد أول المدة${st.manual ? ' (منهم ' + money(st.manual) + ' رصيد افتتاحي مسجل)' : ''}</td><td class="l">${money(st.opening)}</td></tr>
        ${rows || '<tr><td colspan="5" class="center muted">مفيش حركات في الفترة دي</td></tr>'}
        <tr class="total"><td colspan="2">الإجمالي</td><td class="l">${money(st.totals.debit)}</td><td class="l">${money(st.totals.credit)}</td><td class="l"></td></tr>
        <tr class="closing"><td colspan="4">${isCust ? 'الرصيد آخر المدة (عليه)' : 'المستحق للمورد آخر المدة'}</td><td class="l">${money(st.closing)} ${esc(currency)}</td></tr>
      </tbody>
    </table>
    <div class="muted" style="margin-top:14px;font-size:11px">كشف حساب من دفتر البرنامج، مبني على المستندات المسجلة.${isCust ? ' الرصيد بالموجب يعني على العميل.' : ' الرصيد بالموجب يعني مستحق للمورد.'}</div>
  </div>
  </body></html>`;
}

module.exports = { receiptHTML, reportHTML, quoteHTML, cashHTML, dayHTML, stocktakeHTML, statementHTML, resolveMode };
