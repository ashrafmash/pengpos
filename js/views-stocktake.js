/* الجرد — جلسة عدّ، فرق، اعتماد، سجل */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  const st = { session: null, q: '', tab: 'current' };

  function statusTag(s) {
    if (s.status === 'open') return '<span class="tag warn">مفتوح</span>';
    if (s.status === 'approved') return '<span class="tag ok">معتمد</span>';
    return '<span class="tag">ملغي</span>';
  }

  async function render(host) {
    const list = await PP.get('/api/stocktakes');
    const openId = list.open;
    st.session = openId ? (await PP.get('/api/stocktakes/' + openId)).stocktake : null;

    host.innerHTML = `<div class="page-head"><h2>الجرد</h2><div class="spacer"></div>
      <button class="pill ${st.tab === 'current' ? 'active' : ''}" data-tab="current">الجرد الحالي</button>
      <button class="pill ${st.tab === 'history' ? 'active' : ''}" data-tab="history">سجل الجرد</button>
      ${!st.session ? '<button class="btn" id="newSt">＋ جرد جديد</button>' : ''}
    </div>
    <div id="stBody"></div>`;

    $$('[data-tab]', host).forEach((b) => (b.onclick = () => {
      st.tab = b.dataset.tab;
      render(host);
    }));
    const nb = host.querySelector('#newSt');
    if (nb) nb.onclick = () => newSession(host);

    const body = host.querySelector('#stBody');
    if (st.tab === 'history') return history(body, list.stocktakes);
    if (!st.session) {
      body.innerHTML = `<div class="alert info">الجرد بيبدأ جلسة عدّ، وبيوقف على الفرق قبل أي تعديل. مفيش أي حاجة بتتغير في المخزون غير لما تعتمد.</div>
      <div class="card"><h3>إزاي بيشتغل؟</h3>
        <ol class="small" style="padding-right:18px;color:var(--muted)">
          <li>ابدأ جرد لكل المحل أو لتصنيفات/أصناف معينة.</li>
          <li>عدّ الأصناف بأي ترتيب — اكتب الكمية أو امسح الباركود. تقدر تقفل وتكمل بعدين.</li>
          <li>شوف الفرق (زيادة/عجز) وقيمته بالتكلفة.</li>
          <li>لو مقتنع، اعتمد الجرد: البرنامج يظبط المخزون ويسجل الحركة بسبب.</li>
        </ol>
      </div>`;
      return;
    }
    countView(body, st.session);
  }

  function countView(body, s) {
    const blind = s.blind && PP.state.user.role !== 'owner';
    const counted = s.lines.filter((l) => l.counted != null).length;
    body.innerHTML = `<div class="card" style="margin-bottom:14px">
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <div><b>جرد ${PP.esc(s.no)}</b> <span class="small muted">${PP.esc(s.scopeLabel)} · ${PP.dt(s.at)} · ${PP.esc(s.userName)}</span></div>
        ${s.blind ? '<span class="tag warn">عدّ أعمى</span>' : ''}
        <div class="spacer" style="flex:1"></div>
        <span class="badge-num">${counted} / ${s.lines.length}</span>
        <button class="btn ghost sm" id="stAtt">${PP.svg('clip', 15)} المرفقات (${(s.attachments || []).length})</button>
        <button class="btn ghost sm" id="stPrint">طباعة</button>
        <button class="btn ghost sm" id="stXls">Excel</button>
        ${PP.state.user.role === 'owner' ? '<button class="btn ok sm" id="stApprove">اعتماد الجرد</button>' : ''}
        <button class="btn danger sm" id="stCancel">إلغاء</button>
      </div>
      <div class="hint">${blind ? 'العدّ أعمى: كمية النظام مخفية عنك. اكتب اللي عدّيته وبس.' : 'اكتب الكمية المعدودة لكل صنف. بيتحفظ أول ما تخرج من الخانة.'}</div>
    </div>
    ${s.totals.uncounted ? `<div class="alert warn" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span>فيه <b>${s.totals.uncounted}</b> صنف في نطاق الجرد لسه ما اتعدّش.</span>
      <button class="btn sm ghost" id="showUncounted">وريني اللي فات</button>
    </div>` : ''}
    <div class="card">
      <div class="search" style="margin-bottom:10px;display:flex;gap:6px"><input class="input" id="stQ" placeholder="ابحث بالاسم أو امسح الباركود… (Enter يروح للصنف)" autocomplete="off"><button class="btn ghost" id="stScan" title="امسح الباركود بالكاميرا">${PP.svg('barcode', 18)}</button></div>
      <div class="table-wrap" style="max-height:60vh"><table class="tbl"><thead><tr>
        <th>الصنف</th><th>الوحدة</th>${blind ? '' : '<th class="num">كمية النظام</th>'}<th class="num">المعدود</th>${blind ? '' : '<th class="num">الفرق</th>'}
      </tr></thead><tbody id="stRows"></tbody></table></div>
    </div>`;

    const draw = () => {
      const q = st.q.trim().toLowerCase();
      const rows = s.lines
        .filter((l) => !st.onlyUncounted || l.counted == null)
        .filter((l) => !q || l.name.toLowerCase().includes(q))
        .map((l) => {
          const diff = l.counted == null || l.systemQty == null ? null : Math.round((l.counted - l.systemQty) * 1000) / 1000;
          return `<tr data-p="${l.productId}">
          <td>${PP.esc(l.name)}</td>
          <td>${PP.esc(l.baseUnit)}</td>
          ${blind ? '' : `<td class="num">${PP.qty(l.systemQty)}</td>`}
          <td class="num"><input class="input stCount" data-p="${l.productId}" type="number" step="0.001" min="0" value="${l.counted == null ? '' : l.counted}" style="width:110px;text-align:center"></td>
          ${blind ? '' : `<td class="num" style="color:${diff ? (diff < 0 ? 'var(--danger)' : 'var(--ok)') : 'inherit'}">${diff == null ? '—' : (diff > 0 ? '+' : '') + PP.qty(diff)}</td>`}
        </tr>`;
        })
        .join('');
      body.querySelector('#stRows').innerHTML = rows || '<tr><td colspan="5"><div class="empty">مفيش أصناف مطابقة</div></td></tr>';
      $$('.stCount', body).forEach((inp) => {
        inp.onchange = async () => {
          try {
            const res = await PP.put('/api/stocktakes/' + s.id + '/count', { productId: inp.dataset.p, counted: inp.value === '' ? null : Number(inp.value) });
            const line = s.lines.find((l) => l.productId === inp.dataset.p);
            if (line) line.counted = res.line.counted;
            const c = s.lines.filter((l) => l.counted != null).length;
            const badge = body.querySelector('.badge-num');
            if (badge) badge.textContent = `${c} / ${s.lines.length}`;
            inp.classList.add('ok');
          } catch (e) {
            PP.err(e);
          }
        };
        inp.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const all = $$('.stCount', body);
            const i = all.indexOf(inp);
            inp.blur();
            if (all[i + 1]) all[i + 1].focus();
          }
        };
      });
    };
    draw();

    body.querySelector('#stQ').oninput = PP.debounce((e) => {
      st.q = e.target.value;
      draw();
    }, 150);
    body.querySelector('#stQ').onkeydown = async (e) => {
      if (e.key !== 'Enter') return;
      const val = e.target.value.trim();
      if (!val) return;
      try {
        const res = await PP.get('/api/products/barcode/' + encodeURIComponent(val));
        st.q = res.product.name;
        body.querySelector('#stQ').value = res.product.name;
        draw();
        const inp = body.querySelector(`.stCount[data-p="${res.product.id}"]`);
        if (inp) {
          inp.focus();
          inp.select();
        }
      } catch (err) {
        /* not a barcode: leave the filtered list as is */
      }
    };

    const showU = body.querySelector('#showUncounted');
    if (showU) showU.onclick = () => {
      st.onlyUncounted = true;
      draw();
    };
    const stAtt = body.querySelector('#stAtt');
    if (stAtt)
      stAtt.onclick = () =>
        PP.attach.open('stocktake', s.id, {
          title: 'مرفقات جرد ' + s.no,
          onChange: (n) => (stAtt.innerHTML = PP.svg('clip', 15) + ' المرفقات (' + n + ')'),
        });
    const stScan = body.querySelector('#stScan');
    if (stScan)
      stScan.onclick = async () => {
        const code = await PP.barcode.scan({ title: 'امسح باركود الصنف' });
        if (!code) return;
        const q = body.querySelector('#stQ');
        q.value = code;
        q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      };
    body.querySelector('#stPrint').onclick = () => PP.openPrint('/print/stocktake/' + s.id);
    body.querySelector('#stXls').onclick = () => PP.download('/api/stocktakes/' + s.id + '/xlsx');
    const ap = body.querySelector('#stApprove');
    if (ap)
      ap.onclick = () => varianceModal(s, () => render(document.getElementById('view')));
    body.querySelector('#stCancel').onclick = async () => {
      if (!(await PP.confirmBox('إلغاء الجرد؟ الأرقام اللي عدّيتها هتضيع.', { danger: true, okText: 'إلغاء الجرد' }))) return;
      await PP.post('/api/stocktakes/' + s.id + '/cancel', {});
      PP.toast('اتلغى الجرد', 'ok');
      PP.route();
    };
  }

  function varianceModal(s, onDone) {
    const counted = s.lines.filter((l) => l.counted != null);
    const rows = counted
      .map((l) => {
        const diff = Math.round((l.counted - l.systemQty) * 1000) / 1000;
        const val = Math.round(diff * (l.cost || 0) * 100) / 100;
        return `<tr><td>${PP.esc(l.name)}</td><td class="num">${PP.qty(l.systemQty)}</td><td class="num">${PP.qty(l.counted)}</td>
        <td class="num" style="color:${diff < 0 ? 'var(--danger)' : diff > 0 ? 'var(--ok)' : 'inherit'}">${diff > 0 ? '+' : ''}${PP.qty(diff)}</td>
        <td class="num">${PP.money(l.cost || 0)}</td><td class="num">${PP.money(val)}</td></tr>`;
      })
      .join('');
    const net = counted.reduce((a, l) => a + (l.counted - l.systemQty) * (l.cost || 0), 0);
    const missed = s.lines.filter((l) => l.counted == null);
    PP.modal({
      title: 'مراجعة الفروق قبل الاعتماد',
      wide: true,
      body: `<div class="alert ${Math.abs(net) > 0 ? 'warn' : 'info'}">${counted.length} صنف معدود من ${s.lines.length}. صافي قيمة الفرق: <b>${PP.money(net)} ${PP.currency()}</b>. المخزون مش هيتغير غير لما تضغط اعتماد.</div>
      <div class="table-wrap" style="max-height:45vh"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">النظام</th><th class="num">المعدود</th><th class="num">الفرق</th><th class="num">التكلفة</th><th class="num">قيمة الفرق</th></tr></thead><tbody>${rows || '<tr><td colspan="6"><div class="empty">مفيش أصناف معدودة</div></td></tr>'}</tbody></table></div>
      ${missed.length ? `<div class="alert warn" style="margin-top:10px">${missed.length} صنف لم يُجرَد (مش هيتغير مخزونهم): <b>${missed.map((l) => PP.esc(l.name)).join(' · ')}</b></div>` : ''}
      <div class="field" style="margin-top:10px"><label>سبب التسوية (بيتسجل في حركة المخزون)</label><input class="input" id="stReason" value="تسوية جرد"></div>`,
      footer: `<button class="btn ok" id="doApprove">اعتماد وتعديل المخزون</button><button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        mm.root.querySelector('#doApprove').onclick = async () => {
          const btn = mm.root.querySelector('#doApprove');
          btn.disabled = true;
          try {
            await PP.post('/api/stocktakes/' + s.id + '/approve', { reason: mm.body.querySelector('#stReason').value });
            mm.close();
            PP.toast('اتعتمد الجرد واتظبط المخزون', 'ok');
            if (onDone) onDone();
          } catch (e) {
            btn.disabled = false;
            PP.err(e);
          }
        };
      },
    });
  }

  function history(body, list) {
    body.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>الجرد</th><th>التاريخ</th><th>النطاق</th><th>اللي عدّ</th><th>الحالة</th><th class="num">صافي الفرق</th><th></th></tr></thead><tbody>
    ${list
      .map(
        (s) => `<tr><td><b>${PP.esc(s.no)}</b></td><td class="small">${PP.dt(s.at)}</td><td class="small">${PP.esc(s.scopeLabel)}${s.blind ? ' · أعمى' : ''}</td>
      <td class="small">${PP.esc(s.userName || '')}</td><td>${statusTag(s)}</td>
      <td class="num" style="color:${(s.totals.net || 0) < 0 ? 'var(--danger)' : 'inherit'}">${PP.money(s.totals.net || 0)}</td>
      <td style="white-space:nowrap"><button class="btn sm ghost" data-open="${s.id}">مراجعة</button><button class="btn sm ghost" data-print="${s.id}">طباعة</button><button class="btn sm ghost" data-xls="${s.id}">Excel</button></td></tr>`
      )
      .join('') || '<tr><td colspan="7"><div class="empty">مفيش جرد سابق</div></td></tr>'}
    </tbody></table></div>`;

    $$('[data-open]', body).forEach((b) => (b.onclick = () => review(b.dataset.open)));
    $$('[data-print]', body).forEach((b) => (b.onclick = () => PP.openPrint('/print/stocktake/' + b.dataset.print)));
    $$('[data-xls]', body).forEach((b) => (b.onclick = () => PP.download('/api/stocktakes/' + b.dataset.xls + '/xlsx')));
  }

  async function review(id) {
    const s = (await PP.get('/api/stocktakes/' + id)).stocktake;
    const rows = s.lines
      .map((l) => {
        const diff = l.counted == null ? null : Math.round((l.counted - l.systemQty) * 1000) / 1000;
        return `<tr><td>${PP.esc(l.name)}</td><td class="num">${PP.qty(l.systemQty)}</td><td class="num">${l.counted == null ? '—' : PP.qty(l.counted)}</td>
        <td class="num">${diff == null ? '—' : (diff > 0 ? '+' : '') + PP.qty(diff)}</td><td class="num">${PP.money(l.cost || 0)}</td>
        <td class="num">${diff == null ? '—' : PP.money(diff * (l.cost || 0))}</td></tr>`;
      })
      .join('');
    PP.modal({
      title: 'جرد ' + s.no,
      wide: true,
      body: `<div class="kv" style="margin-bottom:10px"><dt>النطاق</dt><dd>${PP.esc(s.scopeLabel)}</dd><dt>التاريخ</dt><dd>${PP.dt(s.at)}</dd>
        <dt>اللي عدّ</dt><dd>${PP.esc(s.userName || '')}</dd><dt>الحالة</dt><dd>${statusTag(s)}</dd>
        ${s.approvedAt ? `<dt>اعتُمد</dt><dd>${PP.dt(s.approvedAt)} — ${PP.esc(s.approvedByName || '')}</dd>` : ''}
        ${s.reason ? `<dt>السبب</dt><dd>${PP.esc(s.reason)}</dd>` : ''}</div>
      <div class="table-wrap" style="max-height:50vh"><table class="tbl"><thead><tr><th>الصنف</th><th class="num">النظام</th><th class="num">المعدود</th><th class="num">الفرق</th><th class="num">التكلفة</th><th class="num">القيمة</th></tr></thead><tbody>${rows}</tbody></table></div>`,
      footer: `<button class="btn ghost" id="rvPrint">طباعة</button><button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        mm.root.querySelector('#rvPrint').onclick = () => PP.openPrint('/print/stocktake/' + s.id);
      },
    });
  }

  async function newSession(host) {
    const cats = (await PP.get('/api/categories')).categories;
    const prods = (await PP.get('/api/products')).products;
    const m = PP.modal({
      title: 'جرد جديد',
      body: `<div class="field"><label>نطاق الجرد</label>
        <select class="input" id="scType">
          <option value="all">كل المحل</option>
          <option value="categories">تصنيفات معينة</option>
          <option value="products">أصناف معينة</option>
        </select></div>
      <div class="field" id="catBox" style="display:none"><label>التصنيفات (رئيسي أو فرعي)</label>
        <div style="max-height:180px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
        ${PP.catTree(cats)
          .map((t) => `<label style="display:flex;gap:8px;align-items:center;padding:3px 0;font-weight:700"><input type="checkbox" class="catCk" value="${t.cat.id}"> ${PP.esc(t.cat.name)} <span class="small muted">(كل الأصناف تحته)</span></label>` +
            t.children.map((c) => `<label style="display:flex;gap:8px;align-items:center;padding:2px 0 2px 22px"><input type="checkbox" class="catCk" value="${c.id}"> ${PP.esc(c.name)}</label>`).join(''))
          .join('')}
        </div></div>
      <div class="field" id="prodBox" style="display:none"><label>الأصناف</label>
        <div style="max-height:160px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
        ${prods.map((p) => `<label style="display:flex;gap:8px;align-items:center;padding:3px 0"><input type="checkbox" class="prodCk" value="${p.id}"> ${PP.esc(p.name)}</label>`).join('')}
        </div></div>
      <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="blindCk"> عدّ أعمى (إخفاء كمية النظام عن اللي بيعدّ)</label></div>
      <div class="hint">جلسة واحدة مفتوحة في نفس الوقت، وتقدر تقفلها وتكملها بعدين.</div>`,
      footer: `<button class="btn" id="startSt">ابدأ الجرد</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        const type = mm.body.querySelector('#scType');
        type.onchange = () => {
          mm.body.querySelector('#catBox').style.display = type.value === 'categories' ? '' : 'none';
          mm.body.querySelector('#prodBox').style.display = type.value === 'products' ? '' : 'none';
        };
        mm.root.querySelector('#startSt').onclick = async () => {
          const btn = mm.root.querySelector('#startSt');
          btn.disabled = true;
          try {
            const payload = { scopeType: type.value, blind: mm.body.querySelector('#blindCk').checked };
            if (type.value === 'categories') payload.categoryIds = PP.$$('.catCk:checked', mm.body).map((c) => c.value);
            if (type.value === 'products') payload.productIds = PP.$$('.prodCk:checked', mm.body).map((c) => c.value);
            await PP.post('/api/stocktakes', payload);
            mm.close();
            PP.toast('بدأ الجرد', 'ok');
            st.tab = 'current';
            render(host);
          } catch (e) {
            btn.disabled = false;
            PP.err(e);
          }
        };
      },
    });
  }

  PP.views.stocktake = { render };
})();
