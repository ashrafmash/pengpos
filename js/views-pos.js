/* شاشة نقطة البيع */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  const state = {
    products: [],
    categories: [],
    cat: '',
    q: '',
    cart: [],
    customerId: null,
    customers: [],
    discount: { type: 'amount', value: 0 },
    priceList: 'retail',
    holds: 0,
  };

  const WEIGHT_UNITS = ['كيلو', 'كجم', 'جرام', 'كجم'];

  function saveCart() {
    try {
      sessionStorage.setItem('pp_cart', JSON.stringify({ cart: state.cart, customerId: state.customerId, discount: state.discount, priceList: state.priceList }));
    } catch (e) {}
  }
  function loadCart() {
    try {
      const raw = sessionStorage.getItem('pp_cart');
      if (!raw) return;
      const j = JSON.parse(raw);
      state.cart = j.cart || [];
      state.customerId = j.customerId || null;
      state.discount = j.discount || { type: 'amount', value: 0 };
      state.priceList = j.priceList || j.tier || 'retail';
    } catch (e) {}
  }

  function productUnits(p) {
    return (p.units && p.units.length ? p.units : [{ name: p.baseUnit || 'قطعة', factor: 1, price: p.price || 0 }]).slice();
  }

  function listPriceOf(p, listId) {
    const prices = p.prices || {};
    const retail = Number(prices.retail != null ? prices.retail : p.price) || 0;
    if (listId && listId !== 'retail' && prices[listId] != null && Number(prices[listId]) > 0) return Number(prices[listId]);
    return retail;
  }

  function unitPrice(p, unitName, listId) {
    const units = productUnits(p);
    const u = units.find((x) => x.name === unitName) || units[0];
    const base = listPriceOf(p, listId);
    const retail = listPriceOf(p, 'retail');
    if (!retail || base === retail) return Number(u.price) || 0;
    return Math.round(((Number(u.price) || 0) * base) / retail * 100) / 100;
  }

  function applyListPrices() {
    state.cart.forEach((l) => {
      const p = state.products.find((x) => x.id === l.productId);
      if (!p) return;
      l.price = unitPrice(p, l.unit, state.priceList);
    });
    saveCart();
    renderCart();
  }

  function cartTotals() {
    const subtotal = state.cart.reduce((s, l) => s + l.qty * l.price - (l.discount || 0), 0);
    let discount = 0;
    if (state.discount.type === 'percent') discount = (subtotal * Math.min(100, Number(state.discount.value) || 0)) / 100;
    else discount = Math.min(subtotal, Number(state.discount.value) || 0);
    const total = Math.max(0, subtotal - discount);
    return { subtotal: r2(subtotal), discount: r2(discount), total: r2(total) };
  }
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  // a scanned or typed code goes through the same door: find the item, warn if
  // the batch it would sell has gone off, then put it in the cart
  async function handleCode(raw) {
    const code = String(raw || '').trim();
    if (!code) return;
    let p = state.products.find((x) => x.barcode === code || x.sku === code);
    if (!p) {
      try {
        const r = await PP.get('/api/products/barcode/' + encodeURIComponent(code));
        p = r.product;
      } catch (e) {
        p = null;
      }
    }
    const qi = $('#q');
    if (!p) {
      PP.toast('مفيش صنف بالباركود: ' + code, 'warn');
      if (qi) {
        qi.value = code;
        state.q = code;
        renderGrid();
      }
      return;
    }
    if (p.expiryHint && p.expiryHint.days != null && p.expiryHint.days < 0) {
      PP.toast('تحذير: ' + p.name + ' فيه تشغيلة منتهية (' + p.expiryHint.expiry + ')', 'err');
    }
    if (WEIGHT_UNITS.includes(p.baseUnit) && PP.mod('weight')) askQty(p);
    else addProduct(p, p.baseUnit, 1);
    if (qi) {
      qi.value = '';
      state.q = '';
      renderGrid();
    }
  }
  PP.posScanCode = handleCode;

  function addProduct(p, unitName, qty) {
    const units = productUnits(p);
    const u = units.find((x) => x.name === unitName) || units[0];
    const price = unitPrice(p, u.name, state.priceList);
    const existing = state.cart.find((l) => l.productId === p.id && l.unit === u.name);
    if (existing) {
      existing.qty = r2(existing.qty + (qty || 1));
    } else {
      state.cart.push({
        productId: p.id,
        name: p.name,
        unit: u.name,
        units: units.map((x) => ({ name: x.name, factor: x.factor, price: x.price })),
        factor: u.factor,
        price,
        qty: qty || 1,
        discount: 0,
        stock: p.stock,
        isService: !!p.isService,
        baseUnit: p.baseUnit,
        expiry: p.expiryHint ? p.expiryHint.expiry : null,
        expiryDays: p.expiryHint ? p.expiryHint.days : null,
      });
    }
    saveCart();
    renderCart();
  }

  function askQty(p) {
    PP.formModal({
      title: 'وزن / كمية — ' + p.name,
      fields: [{ name: 'qty', label: 'الكمية (' + p.baseUnit + ')', type: 'number', value: 1, step: '0.001', min: 0 }],
      submitText: 'ضيف',
      onSubmit: async (v) => {
        if (!v.qty || v.qty <= 0) throw new Error('اكتب كمية صحيحة');
        addProduct(p, p.baseUnit, Number(v.qty));
      },
    });
  }

  async function loadData() {
    const [prod, cats, holds] = await Promise.all([PP.get('/api/products'), PP.get('/api/categories'), PP.get('/api/holds')]);
    state.products = prod.products;
    state.categories = cats.categories;
    state.holds = holds.holds.length;
    if (PP.state.modules.credit) {
      const cs = await PP.get('/api/customers');
      state.customers = cs.customers;
    }
  }

  function productCard(p) {
    const inCart = state.cart.filter((l) => l.productId === p.id).reduce((s, l) => s + l.qty, 0);
    const min = p.minStock != null ? Number(p.minStock) : 5;
    const low = !p.isService && Number(p.stock) <= min;
    const price = unitPrice(p, p.baseUnit, state.tier);
    return `<div class="prod ${low ? 'low' : ''}" data-id="${p.id}">
      ${inCart ? `<span class="qty-badge">${PP.qty(inCart)}</span>` : ''}
      <div><div class="nm">${PP.esc(p.name)}</div>${
        p.expiryHint && p.expiryHint.expiry && p.expiryHint.days != null && p.expiryHint.days <= 30
          ? `<div class="st" style="color:${p.expiryHint.days < 0 ? 'var(--danger)' : 'var(--warn)'}">${p.expiryHint.days < 0 ? 'منتهي' : 'صلاحية'} ${PP.esc(p.expiryHint.expiry)}</div>`
          : ''
      }</div>
      <div>
        <div class="pr">${PP.money(price)} <span class="small muted">/ ${PP.esc(p.baseUnit)}</span></div>
        <div class="st">${p.isService ? 'خدمة' : 'متاح: ' + PP.qty(p.stock) + ' ' + PP.esc(p.baseUnit)}</div>
      </div>
    </div>`;
  }

  function filtered() {
    const q = state.q.trim().toLowerCase();
    return state.products.filter((p) => {
      if (state.cat && p.categoryId !== state.cat) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.barcode || '').includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
      );
    });
  }

  function renderGrid() {
    const grid = $('#prodGrid');
    if (!grid) return;
    const list = filtered();
    grid.innerHTML = list.length ? list.map(productCard).join('') : '<div class="empty">مفيش أصناف مطابقة. ضيف أصناف من شاشة «الأصناف».</div>';
    $$('.prod', grid).forEach((el) => {
      el.onclick = () => {
        const p = state.products.find((x) => x.id === el.dataset.id);
        if (!p) return;
        if (WEIGHT_UNITS.includes(p.baseUnit) && PP.mod('weight')) askQty(p);
        else addProduct(p, p.baseUnit, 1);
      };
    });
  }

  function renderCart() {
    const host = $('#cartLines');
    if (!host) return;
    if (!state.cart.length) {
      host.innerHTML = `<div class="cart-empty">السلة فاضية<br><span class="small">اضغط على صنف أو امسح باركود</span></div>`;
    } else {
      host.innerHTML = state.cart
        .map((l, i) => {
          const unitSel =
            l.units && l.units.length > 1
              ? `<select class="unitSel" data-i="${i}" style="font-size:11.5px;border:1px solid var(--line);border-radius:7px;padding:1px 3px;margin-top:2px">${l.units
                  .map((u) => `<option value="${PP.esc(u.name)}" ${u.name === l.unit ? 'selected' : ''}>${PP.esc(u.name)}</option>`)
                  .join('')}</select>`
              : `<span class="sub">${PP.esc(l.unit)} × ${PP.money(l.price)}</span>`;
          return `<div class="cline">
          <div><div class="nm">${PP.esc(l.name)}</div>${unitSel}${
            l.expiry && l.expiryDays != null && l.expiryDays <= 30
              ? `<div class="small" style="color:${l.expiryDays < 0 ? 'var(--danger)' : 'var(--warn)'}">${l.expiryDays < 0 ? 'منتهي' : 'صلاحية'} ${PP.esc(l.expiry)}</div>`
              : ''
          }</div>
          <div><input class="qtyIn" data-i="${i}" type="number" step="0.001" min="0" value="${l.qty}"></div>
          <div class="tot">${PP.money(l.qty * l.price - (l.discount || 0))}</div>
          <div><button class="del" data-i="${i}">×</button></div>
        </div>`;
        })
        .join('');
      $$('.qtyIn', host).forEach((inp) => {
        inp.onchange = () => {
          const i = Number(inp.dataset.i);
          const v = Number(inp.value);
          if (!v || v <= 0) state.cart.splice(i, 1);
          else state.cart[i].qty = r2(v);
          saveCart();
          renderCart();
          renderGrid();
        };
      });
      $$('.del', host).forEach((b) => {
        b.onclick = () => {
          state.cart.splice(Number(b.dataset.i), 1);
          saveCart();
          renderCart();
          renderGrid();
        };
      });
      $$('.unitSel', host).forEach((sel) => {
        sel.onchange = () => {
          const i = Number(sel.dataset.i);
          const l = state.cart[i];
          const u = l.units.find((x) => x.name === sel.value);
          l.unit = u.name;
          l.factor = u.factor;
          l.price = state.tier === 'wholesale' && l.wholesalePrice ? l.wholesalePrice : u.price;
          saveCart();
          renderCart();
        };
      });
    }
    const t = cartTotals();
    const cur = PP.currency();
    const setTxt = (id, v) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    setTxt('#sumSub', PP.money(t.subtotal) + ' ' + cur);
    setTxt('#sumDisc', '- ' + PP.money(t.discount));
    setTxt('#sumTotal', PP.money(t.total) + ' ' + cur);
    setTxt('#cartCount', state.cart.length ? `(${state.cart.length} صنف)` : '');
    setTxt('#cartBarCount', state.cart.reduce((s2, l) => s2 + (l.qty || 0), 0) ? PP.qty(state.cart.reduce((s2, l) => s2 + (l.qty || 0), 0)) + ' وحدة' : 'السلة فاضية');
    setTxt('#cartBarTotal', PP.money(t.total) + ' ' + cur);
    const holdBtn = $('#holdBtn');
    if (holdBtn) holdBtn.textContent = state.holds ? `المعلّقة (${state.holds})` : 'المعلّقة';
    const cust = $('#custPick');
    if (cust) {
      const c = state.customers.find((x) => x.id === state.customerId);
      cust.textContent = c ? c.name : 'عميل نقدي';
    }
  }

  function render(host) {
    const cur = PP.currency();
    const locked = !!(PP.state.me && PP.state.me.dayLocked);
    host.innerHTML = `<div class="pos">
      <section class="pos-products">
        ${locked ? '<div class="alert danger" id="dayLockedMsg">اليوم مقفول — البيع والتعديل متوقفين لحد ما المالك يفتح اليوم من «الوردية وإغلاق اليوم».</div>' : ''}
        <div class="pos-search">
          <input class="input" id="q" placeholder="${window.matchMedia && window.matchMedia('(max-width: 820px)').matches ? 'ابحث بالاسم أو امسح الباركود…' : 'ابحث بالاسم أو امسح الباركود… (F2)'}" autocomplete="off">
          <button class="btn ghost" id="scanBtn" title="امسح الباركود بكاميرا الموبايل">${PP.svg('barcode', 20)}</button>
          <button class="btn ghost" id="newProdQuick" title="صنف جديد">+</button>
        </div>
        <div class="cats" id="cats"></div>
        <div class="prod-grid" id="prodGrid"></div>
      </section>
      <aside class="cart">
        <div class="cart-head">
          <b>الفاتورة</b><span class="muted small" id="cartCount"></span>
          <div class="spacer" style="flex:1"></div>
          <select class="pill" id="listSel" title="قائمة الأسعار" style="border:1px solid var(--line);background:var(--surface-2)">
            ${(PP.state.settings.priceLists || [{ id: 'retail', name: 'قطاعي' }]).map((l) => `<option value="${l.id}" ${l.id === state.priceList ? 'selected' : ''}>${PP.esc(l.name)}</option>`).join('')}
          </select>
          <button class="pill" id="printerBtn" title="طريقة الطباعة">${({ screen: 'بدون طابعة', thermal80: '80 مم', thermal58: '58 مم', a4: 'A4' })[(PP.state.settings && PP.state.settings.printMode) || 'screen']}</button>
          <button class="pill" id="custPick">عميل نقدي</button>
          <button class="pill" id="lastRcpt" title="آخر فاتورة">آخر فاتورة</button>
        </div>
        <div class="cart-lines" id="cartLines"></div>
        <div class="cart-foot">
          <div class="sumrow"><span>الإجمالي</span><span id="sumSub">0</span></div>
          <div class="sumrow"><span>خصم</span><span id="sumDisc">0</span></div>
          <div class="sumrow total"><span>المطلوب</span><span id="sumTotal">0</span></div>
          <div class="pay-grid">
            <button class="btn ok lg" id="payBtn" style="grid-column:1/-1">دفع</button>
            ${PP.can('discounts') ? '<button class="btn soft" id="discBtn">خصم</button>' : ''}
            <button class="btn ghost" id="suspendBtn">تعليق</button>
            <button class="btn ghost" id="holdBtn">المعلّقة</button>
            <button class="btn ghost" id="clearBtn">مسح</button>
          </div>
        </div>
      </aside>
      <button class="cart-bar" id="cartBar" type="button">
        <span class="cb-count" id="cartBarCount">0</span>
        <span class="cb-total" id="cartBarTotal">0</span>
        <span class="cb-open">عرض السلة</span>
      </button>
      <div class="cart-backdrop" id="cartBackdrop"></div>
    </div>`;

    // categories
    const cats = $('#cats');
    const drawCats = () => {
      const tree = PP.catTree(state.categories);
      const active = state.categories.find((c) => c.id === state.cat);
      const rootId = active ? active.parentId || active.id : '';
      const root = tree.find((t) => t.cat.id === rootId);
      cats.innerHTML =
        `<span class="pill ${state.cat === '' ? 'active' : ''}" data-cat="">الكل</span>` +
        tree.map((t) => `<span class="pill ${rootId === t.cat.id ? 'active' : ''}" data-cat="${t.cat.id}">${PP.esc(t.cat.name)}</span>`).join('') +
        (root && root.children.length
          ? `<span style="flex-basis:100%"></span>` +
            root.children.map((c) => `<span class="pill ${state.cat === c.id ? 'active' : ''}" data-cat="${c.id}">↳ ${PP.esc(c.name)}</span>`).join('')
          : '');
    };
    drawCats();
    cats.addEventListener('click', (e) => {
      const p = e.target.closest('[data-cat]');
      if (!p) return;
      state.cat = p.dataset.cat;
      drawCats();
      renderGrid();
    });

    const q = $('#q');
    q.addEventListener('input', PP.debounce(() => {
      state.q = q.value;
      renderGrid();
    }, 120));
    q.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = q.value.trim();
        if (!val) return;
        const exact = state.products.find((p) => p.barcode === val || p.sku === val);
        if (exact) {
          handleCode(val);
          return;
        }
        const list = filtered();
        if (list.length === 1) {
          addProduct(list[0], list[0].baseUnit, 1);
          q.value = '';
          state.q = '';
          renderGrid();
        } else if (!list.length) {
          handleCode(val);
        }
      }
    });
    const scanBtn = $('#scanBtn');
    if (scanBtn)
      scanBtn.onclick = async () => {
        const code = await PP.barcode.scan({ title: 'امسح باركود الصنف' });
        if (code) handleCode(code);
      };

    const posEl = $('.pos');
    const setSheet = (open) => {
      if (!posEl) return;
      posEl.classList.toggle('cart-open', open);
      document.body.classList.toggle('sheet-open', open);
    };
    const cartBar = $('#cartBar');
    if (cartBar) cartBar.onclick = () => setSheet(!posEl.classList.contains('cart-open'));
    const backdrop = $('#cartBackdrop');
    if (backdrop) backdrop.onclick = () => setSheet(false);
    $('#payBtn').onclick = openPay;
    $('#suspendBtn').onclick = () => PP.views.pos.hold();
    const discBtn = $('#discBtn');
    if (discBtn) discBtn.onclick = openDiscount;
    $('#holdBtn').onclick = openHolds;
    $('#clearBtn').onclick = async () => {
      if (!state.cart.length) return;
      if (await PP.confirmBox('تمسح الفاتورة الحالية؟', { danger: true, okText: 'امسح' })) {
        state.cart = [];
        state.discount = { type: 'amount', value: 0 };
        state.customerId = null;
        saveCart();
        renderCart();
        renderGrid();
      }
    };
    $('#custPick').onclick = pickCustomer;
    $('#lastRcpt').onclick = () => {
      if (PP.state.lastSale) showReceipt(PP.state.lastSale.id);
      else PP.toast('مفيش فاتورة في الجلسة دي لسه', 'warn');
    };
    const listSel = $('#listSel');
    if (listSel) {
      listSel.onchange = () => {
        state.priceList = listSel.value;
        applyListPrices();
        renderGrid();
      };
    }
    const printerBtn = $('#printerBtn');
    if (printerBtn) {
      printerBtn.onclick = () => {
        const modes = [
          ['screen', 'بدون طابعة', 'الفاتورة على الشاشة + حفظ PDF'],
          ['thermal80', 'حرارية 80 مم', 'رول 80 مم'],
          ['thermal58', 'حرارية 58 مم', 'رول صغير'],
          ['a4', 'ورقة A4', 'طابعة عادية'],
        ];
        const cur = (PP.state.settings && PP.state.settings.printMode) || 'screen';
        PP.modal({
          title: 'طريقة الطباعة',
          body: `<div class="type-cards" id="pmCards" style="grid-template-columns:repeat(2,1fr)">${modes
            .map(([id, name, desc]) => `<div class="type-card ${id === cur ? 'active' : ''}" data-pm="${id}"><div class="nm">${name}</div><div class="ds">${desc}</div></div>`)
            .join('')}</div>`,
          footer: `<button class="btn ghost" data-close>إغلاق</button>`,
          onOpen: (mm) => {
            mm.body.addEventListener('click', async (e) => {
              const c = e.target.closest('[data-pm]');
              if (!c) return;
              try {
                await PP.post('/api/print-mode', { mode: c.dataset.pm });
                await PP.refreshMe();
                mm.close();
                PP.toast('اتغيرت طريقة الطباعة', 'ok');
                PP.route();
              } catch (err) {
                PP.err(err);
              }
            });
          },
        });
      };
    }
    const quick = $('#newProdQuick');
    if (quick) {
      quick.onclick = () => {
        if (PP.views.products && PP.views.products.newProduct) PP.views.products.newProduct().then(loadData).then(() => { renderGrid(); renderCart(); });
      };
    }

    renderGrid();
    renderCart();
    setTimeout(() => q && q.focus(), 50);
  }

  async function pickCustomer() {
    try {
      const cs = await PP.get('/api/customers');
      state.customers = cs.customers;
    } catch (e) {}
    const rows = state.customers
      .map((c) => `<div class="list-item" data-id="${c.id}"><div class="grow"><div class="t">${PP.esc(c.name)}</div><div class="s">${PP.esc(c.phone || '')} ${Number(c.balance) ? '· عليه ' + PP.money(c.balance) : ''}</div></div><button class="btn sm ghost">اختار</button></div>`)
      .join('');
    const m = PP.modal({
      title: 'اختار العميل',
      body: `<div class="list-item" data-id=""><div class="grow"><div class="t">عميل نقدي</div><div class="s">بدون تسجيل</div></div><button class="btn sm ghost">اختار</button></div>${rows || '<div class="empty">مفيش عملاء</div>'}`,
      footer: `<button class="btn soft" id="addCust">+ عميل جديد</button><button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        mm.body.addEventListener('click', (e) => {
          const row = e.target.closest('[data-id]');
          if (!row) return;
          state.customerId = row.dataset.id || null;
          const cust = state.customers.find((x) => x.id === state.customerId);
          if (cust && cust.priceList) {
            state.priceList = cust.priceList;
            applyListPrices();
          }
          saveCart();
          renderCart();
          mm.close();
        });
        mm.root.querySelector('#addCust').onclick = async () => {
          const v = await PP.formModal({
            title: 'عميل جديد',
            fields: [
              { name: 'name', label: 'الاسم', value: '' },
              { name: 'phone', label: 'الهاتف', value: '' },
            ],
            onSubmit: async (v2) => {
              if (!v2.name) throw new Error('اكتب الاسم');
              const res = await PP.post('/api/customers', v2);
              const cs = await PP.get('/api/customers');
              state.customers = cs.customers;
              state.customerId = res.customer.id;
              saveCart();
              renderCart();
              mm.close();
            },
          });
        };
      },
    });
  }

  function openDiscount() {
    if (!state.cart.length) return PP.toast('السلة فاضية', 'warn');
    PP.formModal({
      title: 'خصم على الفاتورة',
      fields: [
        { name: 'type', label: 'نوع الخصم', type: 'select', value: state.discount.type, options: [{ value: 'amount', label: 'مبلغ' }, { value: 'percent', label: 'نسبة %' }] },
        { name: 'value', label: 'القيمة', type: 'number', value: state.discount.value, step: '0.01', min: 0 },
      ],
      onSubmit: async (v) => {
        state.discount = { type: v.type, value: Number(v.value) || 0 };
        saveCart();
        renderCart();
      },
    });
  }

  function openPay() {
    if (!state.cart.length) return PP.toast('ضيف أصناف الأول', 'warn');
    const t = cartTotals();
    const cur = PP.currency();
    const creditOk = PP.mod('credit');
    const m = PP.modal({
      title: 'الدفع — ' + PP.money(t.total) + ' ' + cur,
      body: `<div class="tabs" style="margin-bottom:12px">
          <button class="tab active" data-m="cash">نقدي</button>
          <button class="tab" data-m="card">كارت / فيزا</button>
          <button class="tab" data-m="wallet">محفظة إلكترونية</button>
          ${creditOk ? '<button class="tab" data-m="credit">آجل (على الحساب)</button>' : ''}
        </div>
        <div id="payBody"></div>`,
      footer: `<button class="btn ok lg" id="doPay">تم البيع</button><button class="btn ghost" data-close>إلغاء</button>`,
      onOpen: (mm) => {
        let method = 'cash';
        const draw = () => {
          if (method === 'cash') {
            mm.body.querySelector('#payBody').innerHTML = `
              <div class="field"><label>المبلغ المستلم</label><input class="input" id="paid" type="number" step="0.01" value="${t.total}" style="font-size:20px;text-align:center"></div>
              <div class="quick" id="quick"></div>
              <div class="sumrow total" style="margin-top:12px"><span>الباقي</span><span id="change">0.00</span></div>`;
            const paid = mm.body.querySelector('#paid');
            const change = mm.body.querySelector('#change');
            const upd = () => {
              const v = Number(paid.value) || 0;
              change.textContent = PP.money(Math.max(0, v - t.total)) + ' ' + cur;
            };
            paid.oninput = upd;
            upd();
            const quick = mm.body.querySelector('#quick');
            [t.total, 50, 100, 200, 500].filter((x, i, a) => a.indexOf(x) === i).forEach((v) => {
              const b = document.createElement('button');
              b.className = 'pill';
              b.textContent = PP.money(v);
              b.onclick = () => {
                paid.value = v;
                upd();
              };
              quick.appendChild(b);
            });
            setTimeout(() => {
              paid.focus();
              paid.select();
            }, 60);
          } else if (method === 'card' || method === 'wallet') {
            mm.body.querySelector('#payBody').innerHTML = `
              <div class="alert info">الفاتورة هتتحصّل ${method === 'card' ? 'بالكارت' : 'بالمحفظة الإلكترونية'} — المبلغ بيدخل حساب البنك أو المحفظة، مش درج الكاشير.</div>
              <div class="sumrow total"><span>المطلوب</span><span>${PP.money(t.total)} ${cur}</span></div>`;
          } else {
            const c = state.customers.find((x) => x.id === state.customerId);
            mm.body.querySelector('#payBody').innerHTML = `
              <div class="alert info">الفاتورة هتتسجل على حساب العميل كمديونية.</div>
              <div class="field"><label>العميل</label><div class="input" style="background:var(--surface-2)">${PP.esc(c ? c.name : 'مفيش عميل مختار')}</div></div>
              <div class="field"><label>مدفوع دلوقتي (اختياري)</label><input class="input" id="paid" type="number" step="0.01" value="0"></div>
              <div class="sumrow total"><span>المتبقي على العميل</span><span id="due">${PP.money(t.total)}</span></div>`;
            const paid = mm.body.querySelector('#paid');
            paid.oninput = () => {
              const v = Math.min(t.total, Number(paid.value) || 0);
              mm.body.querySelector('#due').textContent = PP.money(t.total - v);
            };
            if (!c) mm.root.querySelector('#doPay').disabled = true;
          }
        };
        draw();
        $$('.tab', mm.body).forEach((tab) =>
          tab.onclick = () => {
            $$('.tab', mm.body).forEach((x) => x.classList.toggle('active', x === tab));
            method = tab.dataset.m;
            mm.root.querySelector('#doPay').disabled = false;
            draw();
          }
        );
        mm.root.querySelector('#doPay').onclick = async () => {
          const btn = mm.root.querySelector('#doPay');
          btn.disabled = true;
          const paidEl = mm.body.querySelector('#paid');
          try {
            const payload = {
              lines: state.cart.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, price: l.price, discount: l.discount || 0 })),
              discountType: state.discount.type,
              discountValue: state.discount.value,
              method,
              customerId: state.customerId,
              paid: method === 'credit' && paidEl ? Number(paidEl.value) || 0 : t.total,
              priceList: state.priceList,
            };
            const res = await PP.post('/api/sales', payload);
            mm.close();
            PP.toast('تم البيع — ' + res.sale.no, 'ok');
            state.cart = [];
            state.discount = { type: 'amount', value: 0 };
            state.customerId = null;
            saveCart();
            await loadData();
            renderGrid();
            renderCart();
            // on a phone the cart sheet was covering the screen; after a sale it closes
            const posEl = document.querySelector('.pos');
            if (posEl) posEl.classList.remove('cart-open');
            document.body.classList.remove('sheet-open');
            PP.state.lastSale = res.sale;
            // a sale can empty a batch that was about to go off: refresh the alert
            PP.get('/api/me')
              .then((me) => {
                PP.state.me = me;
                if (PP.updateExpiryPill) PP.updateExpiryPill(me);
              })
              .catch(() => {});
            const mode = (PP.state.settings && PP.state.settings.printMode) || 'screen';
            if (mode === 'screen') showReceipt(res.sale.id);
            else if (PP.state.settings.printReceiptAutomatically) PP.openPrint('/print/receipt/' + res.sale.id);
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

  async function openHolds() {
    const res = await PP.get('/api/holds');
    const holds = res.holds;
    const m = PP.modal({
      title: 'الفواتير المعلّقة',
      body: holds.length
        ? holds
            .map(
              (h) => `<div class="list-item" data-id="${h.id}">
              <div class="grow"><div class="t">${PP.esc(h.no)} · ${PP.money(h.total)} ${PP.currency()}</div>
              <div class="s">${PP.dt(h.at)} · ${h.lines.length} صنف ${h.customerName ? '· ' + PP.esc(h.customerName) : ''}</div></div>
              <button class="btn sm" data-res="${h.id}">استكمال</button>
              <button class="btn sm ghost" data-del="${h.id}">حذف</button></div>`
            )
            .join('')
        : '<div class="empty">مفيش فواتير معلّقة</div>',
      footer: `<button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        mm.body.addEventListener('click', async (e) => {
          const del = e.target.closest('[data-del]');
          const res2 = e.target.closest('[data-res]');
          if (del) {
            if (!(await PP.confirmBox('تحذف الفاتورة المعلّقة؟', { danger: true }))) return;
            await PP.post('/api/sales/' + del.dataset.del + '/void', {});
            mm.close();
            await loadData();
            renderCart();
            openHolds();
          }
          if (res2) {
            const h = holds.find((x) => x.id === res2.dataset.res);
            state.cart = h.lines.map((l) => {
              const p = state.products.find((x) => x.id === l.productId) || {};
              return {
                productId: l.productId,
                name: l.name,
                unit: l.unit,
                units: (p.units || [{ name: l.unit, factor: l.factor, price: l.price }]).map((u) => ({ name: u.name, factor: u.factor, price: u.price })),
                factor: l.factor,
                price: l.price,
                qty: l.qty,
                discount: l.discount || 0,
                stock: p.stock,
                isService: !!l.isService,
                baseUnit: p.baseUnit,
              };
            });
            state.customerId = h.customerId || null;
            state.discount = { type: h.discountType || 'amount', value: h.discountValue || 0 };
            saveCart();
            renderCart();
            renderGrid();
            mm.close();
            await PP.post('/api/sales/' + h.id + '/void', {});
            PP.toast('تم استرجاع الفاتورة المعلّقة', 'ok');
          }
        });
      },
    });
  }

  function showReceipt(id) {
    PP.modal({
      title: 'الفاتورة',
      body: `<iframe id="rcptFrame" style="width:100%;height:min(60vh,520px);border:1px solid var(--line);border-radius:10px;background:#fff"></iframe>
      <div class="hint">تقدر تطبع الفاتورة أو تحفظها PDF من زرار الطباعة، أو تسيبها تظهر على الشاشة بس.</div>`,
      footer: `<button class="btn" id="rcptPrint">طباعة / حفظ PDF</button><button class="btn ghost" id="rcptNew">فاتورة جديدة</button><button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        PP.printURL('/print/receipt/' + encodeURIComponent(id))
          .then((src) => {
            const f = mm.root.querySelector('#rcptFrame');
            if (f) f.src = src;
          })
          .catch((e) => {
            const f = mm.root.querySelector('#rcptFrame');
            if (f) f.srcdoc = '<meta charset="utf-8"><div dir="rtl" style="font-family:sans-serif;padding:16px">' + PP.esc(e.message) + '</div>';
          });
        mm.root.querySelector('#rcptPrint').onclick = () => PP.openPrint('/print/receipt/' + id);
        mm.root.querySelector('#rcptNew').onclick = () => {
          mm.close();
          const q = $('#q');
          if (q) q.focus();
        };
      },
    });
  }
  PP.showReceipt = showReceipt;

  PP.views.pos = {
    render: async (host) => {
      loadCart();
      await loadData();
      render(host);
      const keyHandler = (e) => {
        if (e.key === 'F2') {
          e.preventDefault();
          const q = $('#q');
          if (q) q.focus();
        }
      };
      document.addEventListener('keydown', keyHandler);
      // remove when leaving the page
      const obs = new MutationObserver(() => {
        if (!document.body.contains(host)) {
          document.removeEventListener('keydown', keyHandler);
          obs.disconnect();
        }
      });
      obs.observe(document.getElementById('view'), { childList: true });
    },
    hold: async () => {
      if (!state.cart.length) return PP.toast('السلة فاضية', 'warn');
      const res = await PP.post('/api/sales/hold', {
        lines: state.cart.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, price: l.price, discount: l.discount || 0 })),
        discountType: state.discount.type,
        discountValue: state.discount.value,
        customerId: state.customerId,
        priceList: state.priceList,
      });
      state.cart = [];
      state.discount = { type: 'amount', value: 0 };
      saveCart();
      state.holds += 1;
      renderCart();
      renderGrid();
      PP.toast('اتعلقت: ' + res.sale.no, 'ok');
    },
  };
})();
