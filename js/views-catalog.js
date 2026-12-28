/* الأصناف والمخزون والتصنيفات */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  const st = { q: '', cat: '', showInactive: false };

  async function loadAll() {
    const [p, c] = await Promise.all([PP.get('/api/products?all=' + (st.showInactive ? 1 : 0)), PP.get('/api/categories')]);
    return { products: p.products, categories: c.categories };
  }

  function unitRows(units) {
    return (units || [{ name: '', factor: 1, price: 0 }])
      .map(
        (u, i) => `<tr data-row="${i}">
      <td><input class="input u-name" value="${PP.esc(u.name || '')}" placeholder="قطعة / كيلو / كرتونة"></td>
      <td><input class="input u-factor" type="number" step="0.001" min="0.001" value="${u.factor || 1}"></td>
      <td><input class="input u-price" type="number" step="0.01" min="0" value="${u.price || 0}"></td>
      <td><button class="btn sm ghost u-del" type="button">×</button></td>
    </tr>`
      )
      .join('');
  }

  function newProduct(existing, categories, products) {
    const p = existing || { name: '', sku: '', barcode: '', categoryId: '', units: [{ name: 'قطعة', factor: 1, price: 0 }], cost: 0, minStock: '', wholesalePrice: '', isService: false, tracksExpiry: false, notes: '', recipe: [] };
    const compProducts = products.filter((x) => x.id !== p.id);
    const unitOptions = (prod, sel) => {
      const us = (prod && prod.units) || [];
      return us.map((u) => `<option value="${PP.esc(u.name)}" ${u.name === sel ? 'selected' : ''}>${PP.esc(u.name)}</option>`).join('');
    };
    const recipeRows = (p.recipe || [])
      .map((r, i) => {
        const comp = compProducts.find((x) => x.id === r.productId) || compProducts[0];
        return `<tr data-r="${i}">
        <td><select class="input r-prod">${compProducts
          .map((x) => `<option value="${x.id}" ${x.id === r.productId ? 'selected' : ''}>${PP.esc(x.name)}</option>`)
          .join('')}</select></td>
        <td><input class="input r-qty" type="number" step="0.001" value="${r.qty}"></td>
        <td><select class="input r-unit">${unitOptions(comp, r.unit || (comp && comp.baseUnit))}</select></td>
        <td class="num r-cost">—</td>
        <td><button class="btn sm ghost r-del" type="button">×</button></td></tr>`;
      })
      .join('');

    const m = PP.modal({
      title: existing ? 'تعديل صنف — ' + existing.name : 'صنف جديد',
      wide: true,
      body: `<div class="grid c2">
        <div class="field"><label>اسم الصنف</label><input class="input" id="pName" value="${PP.esc(p.name)}"></div>
        <div class="field"><label>التصنيف</label><select class="input" id="pCat"><option value="" ${!p.categoryId ? 'selected' : ''}>بدون تصنيف</option>${PP.catTree(categories)
          .map((t) => `<optgroup label="${PP.esc(t.cat.name)}"><option value="${t.cat.id}" ${t.cat.id === p.categoryId ? 'selected' : ''}>${PP.esc(t.cat.name)}</option>${t.children.map((c) => `<option value="${c.id}" ${c.id === p.categoryId ? 'selected' : ''}>— ${PP.esc(c.name)}</option>`).join('')}</optgroup>`)
          .join('')}</select></div>
      </div>
      <div class="grid c2">
        <div class="field"><label>الباركود</label>
          <div style="display:flex;gap:6px">
            <input class="input" id="pBarcode" value="${PP.esc(p.barcode || '')}" dir="ltr" style="text-align:left">
            <button class="btn ghost" type="button" id="pBarcodeScan" title="امسح الباركود بالكاميرا">${PP.svg('barcode', 18)}</button>
          </div>
          <div class="hint">امسح باركود العلبة بكاميرا الموبايل بدل ما تكتبه.</div>
        </div>
        <div class="field"><label>كود داخلي (SKU)</label><input class="input" id="pSku" value="${PP.esc(p.sku || '')}" dir="ltr" style="text-align:left"></div>
      </div>
      <div class="grid c2">
        <div class="field"><label>سعر التكلفة (للوحدة الأساسية)</label><input class="input" id="pCost" type="number" step="0.01" value="${p.cost || 0}"></div>
        <div class="field"><label>حد التنبيه للمخزون</label><input class="input" id="pMin" type="number" step="0.001" value="${p.minStock == null ? '' : p.minStock}" placeholder="افتراضي 5"></div>
      </div>
      ${existing ? '' : `<div class="field"><label>الرصيد الافتتاحي (اختياري)</label><input class="input" id="pOpen" type="number" step="0.001" min="0" placeholder="0"><div class="hint">الكمية اللي عندك من الصنف دلوقتي — بتتسجل حركة مخزون باسم «رصيد افتتاحي».</div></div>`}
      <div class="field"><label>أسعار قوائم الأسعار (للوحدة الأساسية)</label>
        <div class="grid c3">
          ${(PP.state.settings.priceLists || []).map((l) => `<div><label class="small muted">${PP.esc(l.name)}</label><input class="input priceList" data-list="${l.id}" type="number" step="0.01" value="${(p.prices && p.prices[l.id] != null) ? p.prices[l.id] : (l.id === 'retail' ? (p.price || 0) : '')}"></div>`).join('')}
        </div>
        <div class="hint">سعر «${PP.esc((PP.state.settings.priceLists || [{}])[0].name || 'قطاعي')}» هو الأساس، وأي قائمة تسيبها فاضية تاخد نفس السعر.</div>
      </div>
      <div class="grid c2">
        <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="pService" ${p.isService ? 'checked' : ''}> صنف خدمة (مش بيتأثر بالمخزون)</label></div>
        <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="pTrack" ${p.tracksExpiry ? 'checked' : ''}> بيتتبع الصلاحية والتشغيلات</label>
          <div class="hint">للألبان والجبن والأدوية والأعلاف. البيع بيسحب الأقرب انتهاءً الأول.</div></div>
      </div>
      <div class="field"><label>الوحدات والأسعار</label>
        <table class="tbl" id="unitsTbl"><thead><tr><th>الوحدة</th><th>معامل التحويل</th><th>السعر</th><th></th></tr></thead><tbody>${unitRows(p.units)}</tbody></table>
        <button class="btn sm ghost" type="button" id="addUnit" style="margin-top:6px">+ ضيف وحدة</button>
        <div class="hint">الوحدة الأولى هي الأساس (معامل 1). مثال: كرتونة معاملها 12 يعني بتساوي 12 قطعة.</div>
      </div>
      <div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="pComposite" ${p.isComposite ? 'checked' : ''}> صنف مركّب (بيتباع من مكوّنات — زي ساندوتش أو كوباية قهوة)</label>
        <div class="hint">المركّب مش بيتخزن بنفسه: البيع بيسحب مكوّناته من المخزون.</div></div>
      <div class="field" id="recipeBox" style="display:${p.isComposite ? '' : 'none'}"><label>الوصفة (لكل وحدة واحدة من الصنف)</label>
        <table class="tbl" id="recipeTbl"><thead><tr><th>المكوّن</th><th>الكمية</th><th>الوحدة</th><th class="num">التكلفة</th><th></th></tr></thead><tbody>${recipeRows}</tbody></table>
        <button class="btn sm ghost" type="button" id="addRecipe" style="margin-top:6px">+ ضيف مكوّن</button>
        <div class="hint" id="recipeCalc"></div>
      </div>
      <div class="field"><label>ملاحظات</label><input class="input" id="pNotes" value="${PP.esc(p.notes || '')}"></div>`,
      footer: `<button class="btn" id="saveP">حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        const scanBtn = mm.body.querySelector('#pBarcodeScan');
        if (scanBtn)
          scanBtn.onclick = async () => {
            const code = await PP.barcode.scan({ title: 'امسح باركود الصنف' });
            if (code) mm.body.querySelector('#pBarcode').value = code;
          };
        const tbody = mm.body.querySelector('#unitsTbl tbody');
        mm.body.querySelector('#addUnit').onclick = () => {
          const tr = document.createElement('tr');
          tr.innerHTML = `<td><input class="input u-name" placeholder="علبة"></td><td><input class="input u-factor" type="number" step="0.001" value="1"></td><td><input class="input u-price" type="number" step="0.01" value="0"></td><td><button class="btn sm ghost u-del" type="button">×</button></td>`;
          tbody.appendChild(tr);
        };
        tbody.addEventListener('click', (e) => {
          if (e.target.closest('.u-del')) {
            if (tbody.children.length > 1) e.target.closest('tr').remove();
            else PP.toast('لازم وحدة واحدة على الأقل', 'warn');
          }
        });
        const recTbody = mm.body.querySelector('#recipeTbl tbody');
        const compProducts = products.filter((x) => x.id !== p.id);
        const costOfRow = (tr) => {
          const pid = tr.querySelector('.r-prod').value;
          const comp = compProducts.find((x) => x.id === pid);
          if (!comp) return 0;
          const qty = Number(tr.querySelector('.r-qty').value) || 0;
          const unitName = tr.querySelector('.r-unit').value;
          const u = (comp.units || []).find((x) => x.name === unitName) || { factor: 1 };
          return qty * (u.factor || 1) * (Number(comp.cost) || 0);
        };
        const refresh = () => {
          let total = 0;
          PP.$$('tr', recTbody).forEach((tr) => {
            const c = costOfRow(tr);
            total += c;
            const cell = tr.querySelector('.r-cost');
            if (cell) cell.textContent = PP.money(c);
          });
          const price = Number(mm.body.querySelectorAll('#unitsTbl .u-price')[0].value) || 0;
          const margin = price - total;
          const calc = mm.body.querySelector('#recipeCalc');
          if (calc) {
            calc.innerHTML = `تكلفة المكوّنات: <b>${PP.money(total)}</b> ${PP.currency()} · سعر البيع: <b>${PP.money(price)}</b> · هامش الربح: <b style="color:${margin >= 0 ? 'var(--ok)' : 'var(--danger)'}">${PP.money(margin)}</b> (${price > 0 ? Math.round((margin / price) * 100) : 0}%)`;
          }
        };
        const fillUnits = (tr) => {
          const comp = compProducts.find((x) => x.id === tr.querySelector('.r-prod').value);
          tr.querySelector('.r-unit').innerHTML = unitOptions(comp, comp && comp.baseUnit);
        };
        if (recTbody) {
          mm.body.querySelector('#pComposite').onchange = (e) => {
            mm.body.querySelector('#recipeBox').style.display = e.target.checked ? '' : 'none';
            if (e.target.checked && !recTbody.children.length) mm.body.querySelector('#addRecipe').click();
            refresh();
          };
          mm.body.querySelector('#addRecipe').onclick = () => {
            const tr = document.createElement('tr');
            const first = compProducts[0];
            tr.innerHTML = `<td><select class="input r-prod">${compProducts.map((x) => `<option value="${x.id}">${PP.esc(x.name)}</option>`).join('')}</select></td>
              <td><input class="input r-qty" type="number" step="0.001" value="1"></td>
              <td><select class="input r-unit">${unitOptions(first, first && first.baseUnit)}</select></td>
              <td class="num r-cost">—</td>
              <td><button class="btn sm ghost r-del" type="button">×</button></td>`;
            recTbody.appendChild(tr);
            refresh();
          };
          recTbody.addEventListener('click', (e) => {
            if (e.target.closest('.r-del')) {
              e.target.closest('tr').remove();
              refresh();
            }
          });
          recTbody.addEventListener('change', (e) => {
            const tr = e.target.closest('tr');
            if (!tr) return;
            if (e.target.classList.contains('r-prod')) fillUnits(tr);
            refresh();
          });
          recTbody.addEventListener('input', () => refresh());
          const priceInp = mm.body.querySelectorAll('#unitsTbl .u-price')[0];
          if (priceInp) priceInp.addEventListener('input', refresh);
          refresh();
        }
        mm.root.querySelector('#saveP').onclick = async () => {
          const btn = mm.root.querySelector('#saveP');
          btn.disabled = true;
          try {
            const units = $$('#unitsTbl tbody tr', mm.body).map((tr) => ({
              name: tr.querySelector('.u-name').value.trim(),
              factor: Number(tr.querySelector('.u-factor').value) || 1,
              price: Number(tr.querySelector('.u-price').value) || 0,
            })).filter((u) => u.name);
            if (!units.length) throw new Error('ضيف وحدة واحدة على الأقل');
            const body = {
              name: mm.body.querySelector('#pName').value.trim(),
              categoryId: mm.body.querySelector('#pCat').value,
              barcode: mm.body.querySelector('#pBarcode').value.trim(),
              sku: mm.body.querySelector('#pSku').value.trim(),
              cost: Number(mm.body.querySelector('#pCost').value) || 0,
              minStock: mm.body.querySelector('#pMin').value === '' ? null : Number(mm.body.querySelector('#pMin').value),
              prices: (() => {
                const out = {};
                $$('.priceList', mm.body).forEach((inp) => {
                  if (inp.value !== '') out[inp.dataset.list] = Number(inp.value);
                });
                return out;
              })(),
              isService: mm.body.querySelector('#pService').checked,
              tracksExpiry: mm.body.querySelector('#pTrack').checked,
              units,
              notes: mm.body.querySelector('#pNotes').value,
            };
            body.isComposite = mm.body.querySelector('#pComposite').checked;
            if (body.isComposite) {
              body.recipe = PP.$$('tr', recTbody)
                .map((tr) => ({ productId: tr.querySelector('.r-prod').value, qty: Number(tr.querySelector('.r-qty').value) || 0, unit: tr.querySelector('.r-unit').value }))
                .filter((r) => r.productId && r.qty > 0);
              if (!body.recipe.length) throw new Error('المركّب لازم يكون له مكوّن واحد على الأقل');
            } else {
              body.recipe = [];
            }
            if (!body.name) throw new Error('اكتب اسم الصنف');
            if (existing) {
              await PP.put('/api/products/' + existing.id, body);
            } else {
              const created = await PP.post('/api/products', body);
              const openEl = mm.body.querySelector('#pOpen');
              const opening = openEl ? Number(openEl.value) : 0;
              if (opening > 0) {
                await PP.post('/api/products/' + created.product.id + '/adjust', { qty: opening, mode: 'set', note: 'رصيد افتتاحي' });
              }
            }
            mm.close();
            PP.toast('تم الحفظ', 'ok');
            PP.route();
          } catch (e) {
            btn.disabled = false;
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

  async function renderProducts(host) {
    const { products, categories } = await loadAll();
    const catName = (id) => (categories.find((c) => c.id === id) || {}).name || '—';
    host.innerHTML = `<div class="page-head">
      <h2>الأصناف</h2><span class="badge-num">${products.length}</span>
      <div class="spacer"></div>
      <div class="search"><input class="input" id="pq" placeholder="بحث بالاسم أو الباركود" value="${PP.esc(st.q)}"></div>
      <select class="input" id="pcat" style="width:auto"><option value="">كل التصنيفات</option>${PP.catTree(categories)
        .map((t) => `<optgroup label="${PP.esc(t.cat.name)}"><option value="${t.cat.id}" ${st.cat === t.cat.id ? 'selected' : ''}>${PP.esc(t.cat.name)} (كل)</option>${t.children.map((c) => `<option value="${c.id}" ${st.cat === c.id ? 'selected' : ''}>— ${PP.esc(c.name)}</option>`).join('')}</optgroup>`)
        .join('')}</select>
      ${PP.can('settings') ? `<button class="btn ghost" id="tplBtn">نزّل القالب</button><button class="btn ghost" id="importBtn">استيراد أصناف</button><button class="btn" id="newBtn">+ صنف جديد</button>` : ''}
    </div>
    <div class="table-wrap"><table class="tbl"><thead><tr>
      <th>الصنف</th><th>التصنيف</th><th>الوحدة</th><th class="num">السعر</th><th class="num">متوسط التكلفة</th><th class="num">المخزون</th><th>الحالة</th><th></th>
    </tr></thead><tbody id="prows"></tbody></table></div>`;

    const draw = () => {
      const q = st.q.toLowerCase();
      const list = products.filter((p) => {
        if (st.cat && p.categoryId !== st.cat) return false;
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || (p.barcode || '').includes(q) || (p.sku || '').toLowerCase().includes(q);
      });
      const rows = list
        .map((p) => {
          const min = p.minStock != null ? Number(p.minStock) : 5;
          const low = !p.isService && Number(p.stock) <= min;
          return `<tr>
          <td><b>${PP.esc(p.name)}</b>${p.barcode ? `<div class="small muted" dir="ltr" style="text-align:right">${PP.esc(p.barcode)}</div>` : ''}</td>
          <td>${PP.esc(PP.catPath(categories, p.categoryId))}${p.isComposite ? ' <span class="tag info">مركّب</span>' : ''}${p.tracksExpiry ? ' <span class="tag warn">صلاحية</span>' : ''}</td>
          <td>${PP.esc(p.baseUnit)}</td>
          <td class="num money">${PP.money(p.price)}</td>
          <td class="num">${PP.money(p.cost)}<div class="small muted">متوسط</div></td>
          <td class="num">${p.isComposite ? '<span class="tag">من المكوّنات</span>' : p.isService ? '<span class="tag">خدمة</span>' : (low ? `<span class="tag danger">${PP.qty(p.stock)}</span>` : PP.qty(p.stock))}</td>
          <td>${p.active === false ? '<span class="tag">موقوف</span>' : '<span class="tag ok">متاح</span>'}</td>
          <td style="white-space:nowrap">${PP.can('settings') ? `<button class="btn sm ghost" data-edit="${p.id}">تعديل</button> <button class="btn sm ghost" data-off="${p.id}">${p.active === false ? 'تفعيل' : 'إيقاف'}</button>` : ''}</td>
        </tr>`;
        })
        .join('');
      host.querySelector('#prows').innerHTML = rows || '<tr><td colspan="8"><div class="empty">مفيش أصناف</div></td></tr>';
      $$('[data-edit]', host).forEach((b) => (b.onclick = () => newProduct(products.find((x) => x.id === b.dataset.edit), categories, products)));
      $$('[data-off]', host).forEach((b) => (b.onclick = async () => {
        const p = products.find((x) => x.id === b.dataset.off);
        if (p.active === false) {
          await PP.put('/api/products/' + p.id, Object.assign({}, p, { active: true }));
        } else {
          if (!(await PP.confirmBox('توقف الصنف؟ مش هيظهر في نقطة البيع.', { danger: true, okText: 'إيقاف' }))) return;
          await PP.del('/api/products/' + p.id);
        }
        PP.route();
      }));
    };
    draw();

    host.querySelector('#pq').oninput = PP.debounce((e) => {
      st.q = e.target.value;
      draw();
    }, 150);
    host.querySelector('#pcat').onchange = (e) => {
      st.cat = e.target.value;
      draw();
    };
    const nb = host.querySelector('#newBtn');
    if (nb) nb.onclick = () => newProduct(null, categories, products);
    const ib = host.querySelector('#importBtn');
    if (ib) ib.onclick = () => importProducts(categories, products);
    const tb = host.querySelector('#tplBtn');
    if (tb) tb.onclick = () => PP.importFiles.downloadTemplate();
  }

  const IMPORT_COLS = ['الاسم', 'الوحدة', 'السعر', 'التكلفة', 'المخزون', 'الباركود', 'التصنيف'];

  function numOrNull(v) {
    const t = String(v == null ? '' : v).trim();
    if (t === '') return 0;
    const n = Number(t.replace(/\s/g, '').replace(/,/g, '.'));
    return Number.isFinite(n) ? n : null;
  }

  // Works out exactly what an import would do, before anything is written.
  function planImport(rows, products, categories, defaultCategoryId) {
    const valid = [];
    const fails = [];
    const newCategories = [];
    const seenNames = new Set(products.map((p) => p.name.trim()));
    const seenBarcodes = new Set(products.filter((p) => p.barcode).map((p) => String(p.barcode).trim()));
    const catByName = new Map(categories.map((c) => [c.name.trim(), c.id]));
    let headerSkipped = false;

    rows.forEach((cols, i) => {
      const rowNo = i + 1;
      const c = (n) => String(cols[n] == null ? '' : cols[n]).trim();
      const name = c(0);
      const unit = c(1);
      const priceRaw = c(2);
      const costRaw = c(3);
      const stockRaw = c(4);
      const barcode = c(5);
      const categoryName = c(6);
      if (!name && !unit && !priceRaw && !costRaw && !stockRaw && !barcode && !categoryName) return;
      if (!headerSkipped && rowNo === 1 && /^(الاسم|name|اسم الصنف)$/i.test(name)) {
        headerSkipped = true;
        return;
      }
      if (!name) {
        fails.push({ rowNo, name: '—', reason: 'الصنف من غير اسم' });
        return;
      }
      const price = numOrNull(priceRaw);
      if (price === null || price < 0) {
        fails.push({ rowNo, name, reason: 'السعر مش رقم صحيح' });
        return;
      }
      const cost = numOrNull(costRaw);
      if (cost === null || cost < 0) {
        fails.push({ rowNo, name, reason: 'التكلفة مش رقم صحيح' });
        return;
      }
      const stock = numOrNull(stockRaw);
      if (stock === null || stock < 0) {
        fails.push({ rowNo, name, reason: 'المخزون مش رقم صحيح' });
        return;
      }
      if (seenNames.has(name)) {
        fails.push({ rowNo, name, reason: 'الصنف موجود بالفعل بنفس الاسم' });
        return;
      }
      if (barcode && seenBarcodes.has(barcode)) {
        fails.push({ rowNo, name, reason: 'الباركود مستخدم بالفعل' });
        return;
      }
      let categoryId = null;
      let newCategory = false;
      let defaulted = false;
      let catLabel = categoryName;
      if (categoryName) {
        if (catByName.has(categoryName)) categoryId = catByName.get(categoryName);
        else {
          newCategory = true;
          if (!newCategories.includes(categoryName)) newCategories.push(categoryName);
        }
      } else if (defaultCategoryId) {
        const dc = categories.find((c) => c.id === defaultCategoryId);
        if (dc) {
          categoryId = dc.id;
          catLabel = dc.name;
          defaulted = true;
        }
      }
      seenNames.add(name);
      if (barcode) seenBarcodes.add(barcode);
      valid.push({ rowNo, name, unit: unit || 'قطعة', price, cost, stock, barcode, categoryName: catLabel, categoryId, newCategory, defaulted });
    });

    const defaulted = valid.filter((v) => v.defaulted).length;
    return { valid, fails, newCategories, defaulted };
  }

  function planSummary(plan) {
    return `<div class="plan-kpis">
      <div class="kpi ok"><div class="lbl">هيتضاف</div><div class="val">${plan.valid.length}</div><div class="small muted">صنف</div></div>
      <div class="kpi brand"><div class="lbl">تصنيفات جديدة</div><div class="val">${plan.newCategories.length}</div><div class="small muted">${plan.newCategories.length ? PP.esc(plan.newCategories.slice(0, 3).join('، ')) + (plan.newCategories.length > 3 ? '…' : '') : 'كلها موجودة'}</div></div>
      <div class="kpi ${plan.fails.length ? 'danger' : ''}"><div class="lbl">هتتخطى</div><div class="val">${plan.fails.length}</div><div class="small muted">سطر</div></div>
    </div>
    ${plan.defaulted ? `<div class="alert info" style="margin:0 0 10px">${plan.defaulted} سطر من غير تصنيف هياخد التصنيف الافتراضي اللي اخترته.</div>` : ''}`;
  }

  function planDetail(plan) {
    const failRows = plan.fails
      .slice(0, 40)
      .map((f) => `<tr><td class="num">${f.rowNo}</td><td>${PP.esc(f.name)}</td><td>${PP.esc(f.reason)}</td></tr>`)
      .join('');
    const okRows = plan.valid
      .slice(0, 12)
      .map(
        (r) => `<tr><td class="num">${r.rowNo}</td><td>${PP.esc(r.name)}</td><td>${PP.esc(r.unit)}</td><td class="num">${PP.money(r.price)}</td><td class="num">${PP.money(r.cost)}</td><td class="num">${PP.qty(r.stock)}</td><td>${PP.esc(r.categoryName || 'بدون تصنيف')}${r.newCategory ? ' <span class="tag info">جديد</span>' : ''}${r.defaulted ? ' <span class="tag warn">افتراضي</span>' : ''}</td></tr>`
      )
      .join('');
    return `
      ${plan.fails.length ? `<h3 style="margin-top:12px">سطور هتتخطى</h3>
      <div class="table-wrap"><table class="tbl"><thead><tr><th class="num">السطر</th><th>الصنف</th><th>السبب</th></tr></thead><tbody>${failRows}</tbody></table></div>
      ${plan.fails.length > 40 ? `<div class="hint">وأول ٤٠ سطر بس معروضين هنا.</div>` : ''}` : ''}
      ${plan.valid.length ? `<h3 style="margin-top:14px">أول ${Math.min(12, plan.valid.length)} صنف هيتضاف</h3>
      <div class="table-wrap"><table class="tbl"><thead><tr><th class="num">السطر</th><th>الصنف</th><th>الوحدة</th><th class="num">السعر</th><th class="num">التكلفة</th><th class="num">المخزون</th><th>التصنيف</th></tr></thead><tbody>${okRows}</tbody></table></div>
      ${plan.valid.length > 12 ? `<div class="hint">و${plan.valid.length - 12} صنف كمان.</div>` : ''}` : ''}`;
  }

  function importProducts(categories, products) {
    const m = PP.modal({
      title: 'استيراد أصناف',
      wide: true,
      body: `<div class="alert info">الأعمدة بالترتيب: <b>${IMPORT_COLS.join('، ')}</b>. أول سطر ممكن يكون عناوين. التصنيف اللي مش موجود بيتعمل لوحده.</div>
      <div class="btn-row" style="margin-bottom:10px"><button class="btn ghost sm" id="dlTpl">نزّل القالب (CSV)</button><span class="small muted">يفتح في Excel، وفيه ٣ أصناف أمثلة</span></div>
      <div class="field"><label>التصنيف الافتراضي للسطور اللي من غير تصنيف</label>
        <select class="input" id="impDefaultCat"><option value="">بدون تصنيف (سيبها فاضية)</option>${PP.catTree(categories)
          .map((t) => `<optgroup label="${PP.esc(t.cat.name)}"><option value="${t.cat.id}">${PP.esc(t.cat.name)}</option>${t.children.map((c) => `<option value="${c.id}">— ${PP.esc(c.name)}</option>`).join('')}</optgroup>`)
          .join('')}</select></div>
      <div class="field"><label>الملف — CSV أو Excel (.xlsx)</label><input class="input" type="file" id="impFile" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>
      <div class="field"><label>أو الصق محتوى CSV هنا</label><textarea class="input" id="impText" rows="4" placeholder="اسم الصنف,قطعة,10,7,50,6221031,بقالة جافة"></textarea></div>
      <div id="impPlan" class="small muted">اختار ملف أو الصق محتوى لعرض اللي هيتعمل قبل ما تستورد.</div>`,
      footer: `<button class="btn" id="doImport" disabled>استيراد</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        let rows = [];
        let plan = null;
        const planBox = mm.body.querySelector('#impPlan');
        const btn = mm.root.querySelector('#doImport');
        const defSel = mm.body.querySelector('#impDefaultCat');
        const setPlan = (r) => {
          rows = r || [];
          plan = planImport(rows, products, categories, defSel.value || null);
          if (!rows.length) {
            planBox.innerHTML = 'الملف فاضي أو مش مقروء.';
            btn.disabled = true;
            return;
          }
          planBox.innerHTML = planSummary(plan) + planDetail(plan);
          btn.disabled = !plan.valid.length;
          btn.textContent = plan.valid.length ? `استيراد ${plan.valid.length} صنف` : 'استيراد';
        };
        mm.body.querySelector('#dlTpl').onclick = () => PP.importFiles.downloadTemplate();
        defSel.onchange = () => {
          if (rows.length) setPlan(rows);
        };
        mm.body.querySelector('#impFile').onchange = async (e) => {
          const f = e.target.files[0];
          if (!f) return;
          planBox.textContent = 'بيقرا الملف…';
          try {
            const r = await PP.importFiles.rowsFromFile(f);
            mm.body.querySelector('#impText').value = '';
            setPlan(r);
          } catch (err) {
            planBox.innerHTML = `<div class="err">${PP.esc(err.message || 'مش قادر يقرا الملف')}</div>`;
            btn.disabled = true;
          }
        };
        mm.body.querySelector('#impText').oninput = (e) => {
          const t = e.target.value;
          if (!t.trim()) {
            planBox.textContent = 'اختار ملف أو الصق محتوى لعرض اللي هيتعمل قبل ما تستورد.';
            btn.disabled = true;
            return;
          }
          setPlan(PP.importFiles.parseCSV(t));
        };
        btn.onclick = async () => {
          if (!plan || !plan.valid.length) return;
          btn.disabled = true;
          btn.textContent = 'بيستورد…';
          const catIds = {};
          const createdCats = [];
          for (const name of plan.newCategories) {
            try {
              const r = await PP.post('/api/categories', { name });
              catIds[name] = r.category.id;
              createdCats.push(name);
            } catch (e) {
              /* the rows that need it will fail below with the real reason */
            }
          }
          let ok = 0;
          const failed = plan.fails.slice();
          for (const row of plan.valid) {
            try {
              const catId = row.newCategory ? catIds[row.categoryName] || null : row.categoryId;
              const res = await PP.post('/api/products', {
                name: row.name,
                units: [{ name: row.unit, factor: 1, price: row.price }],
                cost: row.cost,
                barcode: row.barcode,
                categoryId: catId,
              });
              if (row.stock) {
                await PP.post('/api/products/' + res.product.id + '/adjust', { qty: row.stock, mode: 'set', note: 'رصيد افتتاحي من الاستيراد' });
              }
              ok++;
            } catch (e) {
              failed.push({ rowNo: row.rowNo, name: row.name, reason: e.message || 'خطأ غير معروف' });
            }
          }
          const failRows = failed
            .slice(0, 40)
            .map((f) => `<tr><td class="num">${f.rowNo}</td><td>${PP.esc(f.name)}</td><td>${PP.esc(f.reason)}</td></tr>`)
            .join('');
          mm.body.innerHTML = `<div class="plan-kpis">
            <div class="kpi ok"><div class="lbl">اتضاف</div><div class="val">${ok}</div><div class="small muted">صنف</div></div>
            <div class="kpi brand"><div class="lbl">تصنيفات اتعملت</div><div class="val">${createdCats.length}</div><div class="small muted">${PP.esc(createdCats.slice(0, 3).join('، ') || '—')}</div></div>
            <div class="kpi ${failed.length ? 'danger' : ''}"><div class="lbl">اتخطى</div><div class="val">${failed.length}</div><div class="small muted">سطر</div></div>
          </div>
          ${failed.length ? `<h3 style="margin-top:14px">السطور اللي اتخطت والسبب</h3>
          <div class="table-wrap"><table class="tbl"><thead><tr><th class="num">السطر</th><th>الصنف</th><th>السبب</th></tr></thead><tbody>${failRows}</tbody></table></div>` : '<div class="alert info" style="margin-top:12px">كل السطور اتستوردت.</div>'}`;
          mm.foot.innerHTML = '<button class="btn" id="impDone">تمام</button><button class="btn ghost" id="impGo">استعراض الأصناف</button>';
          mm.foot.querySelector('#impDone').onclick = () => {
            mm.close();
            PP.route();
          };
          mm.foot.querySelector('#impGo').onclick = () => {
            mm.close();
            location.hash = '#/products';
            PP.route();
          };
        };
      },
    });
  }

  async function renderStock(host) {
    const low = host.dataset.low === '1';
    const cats = (await PP.get('/api/categories')).categories;
    const catId = host.dataset.cat || '';
    const res = await PP.get('/api/stock?low=' + (low ? '1' : '0') + (catId ? '&category=' + encodeURIComponent(catId) : ''));
    const rows = res.stock
      .map(
        (r) => `<tr>
      <td><b>${PP.esc(r.name)}</b></td>
      <td>${PP.esc(r.baseUnit)}</td>
      <td class="num ${r.low ? 'money' : ''}" style="${r.low ? 'color:var(--danger)' : ''}">${PP.qty(r.stock)}</td>
      <td class="num">${PP.qty(r.minStock)}</td>
      <td class="num">${PP.money(r.cost)}</td>
      <td class="num">${PP.money(r.value)}</td>
      <td><button class="btn sm ghost" data-adj="${r.id}">تسوية</button></td>
    </tr>`
      )
      .join('');
    host.innerHTML = `<div class="page-head"><h2>المخزون</h2><div class="spacer"></div>
      <select class="input" id="stCat" style="width:auto"><option value="">كل التصنيفات</option>${PP.catTree(cats)
        .map((t) => `<optgroup label="${PP.esc(t.cat.name)}"><option value="${t.cat.id}" ${catId === t.cat.id ? 'selected' : ''}>${PP.esc(t.cat.name)} (كل)</option>${t.children.map((c) => `<option value="${c.id}" ${catId === c.id ? 'selected' : ''}>— ${PP.esc(c.name)}</option>`).join('')}</optgroup>`)
        .join('')}</select>
      <button class="pill ${low ? 'active' : ''}" id="lowBtn">تحت حد الطلب فقط</button>
      <button class="btn ghost" id="movesBtn">حركة المخزون</button></div>
    <div class="grid c3" style="margin-bottom:14px">
      <div class="kpi"><div class="lbl">قيمة المخزون بالتكلفة</div><div class="val">${PP.money(res.totalValue)} ${PP.currency()}</div></div>
      <div class="kpi"><div class="lbl">أصناف تحت الحد</div><div class="val ${res.stock.filter((x) => x.low).length ? 'danger' : ''}" style="color:${res.stock.filter((x) => x.low).length ? 'var(--danger)' : ''}">${res.stock.filter((x) => x.low).length}</div></div>
      <div class="kpi"><div class="lbl">عدد الأصناف</div><div class="val">${res.stock.length}</div></div>
    </div>
    <div class="table-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th>الوحدة</th><th class="num">الرصيد</th><th class="num">حد الطلب</th><th class="num">متوسط التكلفة</th><th class="num">القيمة</th><th></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="7"><div class="empty">مفيش أصناف</div></td></tr>'}</tbody></table></div>`;

    host.querySelector('#stCat').onchange = (e) => {
      host.dataset.cat = e.target.value;
      renderStock(host);
    };
    host.querySelector('#lowBtn').onclick = () => {
      host.dataset.low = low ? '0' : '1';
      renderStock(host);
    };
    host.querySelector('#movesBtn').onclick = async () => {
      const mv = await PP.get('/api/stock/moves');
      PP.modal({
        title: 'حركة المخزون (آخر 300)',
        wide: true,
        body: `<div class="table-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th>الصنف</th><th class="num">الحركة</th><th class="num">بعد</th><th>النوع</th><th>المرجع</th></tr></thead><tbody>${mv.moves
          .map((m) => `<tr><td class="small">${PP.dt(m.at)}</td><td>${PP.esc(m.productName)}</td><td class="num" style="color:${m.qty < 0 ? 'var(--danger)' : 'var(--ok)'}">${m.qty > 0 ? '+' : ''}${PP.qty(m.qty)}</td><td class="num">${PP.qty(m.after)}</td><td class="small">${PP.esc(m.type)}</td><td class="small">${PP.esc(m.ref || '')}</td></tr>`)
          .join('') || '<tr><td colspan="6">مفيش حركة</td></tr>'}</tbody></table></div>`,
        footer: `<button class="btn ghost" data-close>إغلاق</button>`,
      });
    };
    $$('[data-adj]', host).forEach((b) => (b.onclick = async () => {
      const item = res.stock.find((x) => x.id === b.dataset.adj);
      const fields = [
        { name: 'mode', label: 'نوع التسوية', type: 'select', value: 'add', options: [{ value: 'add', label: 'إضافة / خصم كمية' }, { value: 'set', label: 'تعيين الرصيد الفعلي' }] },
        { name: 'qty', label: 'الكمية', type: 'number', value: item.stock, step: '0.001' },
      ];
      if (item.tracksExpiry) {
        fields.push({ name: 'batchNo', label: 'رقم التشغيلة (اختياري)', value: '', hint: 'للإضافة بس — الخصم بيسحب الأقرب انتهاءً الأول.' });
        fields.push({ name: 'expiry', label: 'تاريخ الصلاحية (للإضافة)', type: 'date', value: '' });
      }
      fields.push({ name: 'note', label: 'السبب', value: '' });
      PP.formModal({
        title: 'تسوية مخزون — ' + item.name,
        fields: fields,
        onSubmit: async (v) => {
          await PP.post('/api/products/' + item.id + '/adjust', v);
          PP.toast('تم التسوية', 'ok');
          renderStock(host);
        },
      });
    }));
  }

  PP.views.products = {
    render: renderProducts,
    newProduct: async () => {
      const { products, categories } = await loadAll();
      return newProduct(null, categories, products);
    },
  };
  PP.views.stock = { render: renderStock };
})();
