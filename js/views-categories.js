/* شجرة التصنيفات — شاشة مستقلة */
(function () {
  'use strict';
  const PP = window.PP;
  const $ = PP.$;
  const $$ = PP.$$;

  async function load() {
    const [c, p] = await Promise.all([PP.get('/api/categories'), PP.get('/api/products?all=1')]);
    return { categories: c.categories, products: p.products };
  }

  function counts(products) {
    const direct = new Map();
    let none = 0;
    const known = new Set();
    products.forEach((p) => {
      if (!p.categoryId) {
        none++;
        return;
      }
      direct.set(p.categoryId, (direct.get(p.categoryId) || 0) + 1);
    });
    return {
      direct,
      none,
      total(catId, children) {
        return (direct.get(catId) || 0) + children.reduce((s, c) => s + (direct.get(c.id) || 0), 0);
      },
    };
  }

  async function render(host) {
    const { categories, products } = await load();
    const cnt = counts(products);
    const tree = PP.catTree(categories);
    const canEdit = PP.can('products');
    const totalItems = products.length;

    const rowMain = (t) =>
      `<tr>
        <td><b>${PP.esc(t.cat.name)}</b></td>
        <td class="small muted">رئيسي</td>
        <td class="num"><span class="badge-num">${cnt.total(t.cat.id, t.children)}</span></td>
        <td style="white-space:nowrap">${
          canEdit
            ? `<button class="btn sm ghost" data-sub="${t.cat.id}">+ فرعي</button>
               <button class="btn sm ghost" data-ren="${t.cat.id}">تعديل</button>
               <button class="btn sm ghost" data-del="${t.cat.id}">حذف</button>`
            : ''
        }</td>
      </tr>` +
      t.children
        .map(
          (c) => `<tr>
          <td style="padding-right:26px">↳ ${PP.esc(c.name)}</td>
          <td class="small muted">فرعي</td>
          <td class="num"><span class="badge-num">${cnt.direct.get(c.id) || 0}</span></td>
          <td style="white-space:nowrap">${
            canEdit
              ? `<button class="btn sm ghost" data-move="${c.id}">نقل</button>
                 <button class="btn sm ghost" data-ren="${c.id}">تعديل</button>
                 <button class="btn sm ghost" data-del="${c.id}">حذف</button>`
              : ''
          }</td>
        </tr>`
        )
        .join('');

    host.innerHTML = `<div class="page-head">
      <h2>التصنيفات</h2><span class="badge-num">${categories.length}</span>
      <div class="spacer"></div>
      ${canEdit ? '<button class="btn" id="addMain">+ تصنيف رئيسي</button>' : ''}
    </div>
    <div class="alert info">الشجرة دي هي اللي بتظهر في شاشة الصنف وقت التكويد، وفي استيراد الأصناف. الأرقام جنب كل تصنيف هي عدد الأصناف اللي فيه.</div>
    <div class="card">
      ${
        tree.length
          ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>التصنيف</th><th>المستوى</th><th class="num">أصناف</th><th></th></tr></thead>
             <tbody>${tree.map(rowMain).join('')}
             <tr><td class="muted">بدون تصنيف</td><td class="small muted">—</td><td class="num"><span class="badge-num">${cnt.none}</span></td><td></td></tr>
             </tbody></table></div>`
          : `<div class="empty">مفيش تصنيفات لسه. ابدأ بتصنيف رئيسي، وبعدها ضيف تحته فروع.</div>`
      }
      <div class="hint" style="margin-top:10px">إجمالي الأصناف: ${totalItems} — التصنيف الرئيسي بيجمع عدده مع فروعه.</div>
    </div>`;

    const addMain = host.querySelector('#addMain');
    if (addMain)
      addMain.onclick = async () => {
        await PP.formModal({
          title: 'تصنيف رئيسي جديد',
          fields: [{ name: 'name', label: 'الاسم', value: '' }],
          onSubmit: async (v) => {
            if (!v.name.trim()) throw new Error('اكتب اسم التصنيف');
            await PP.post('/api/categories', { name: v.name.trim() });
            PP.toast('اتضاف التصنيف', 'ok');
            PP.route();
          },
        });
      };

    $$('[data-sub]', host).forEach(
      (b) =>
        (b.onclick = async () => {
          await PP.formModal({
            title: 'تصنيف فرعي جديد',
            fields: [{ name: 'name', label: 'الاسم', value: '' }],
            onSubmit: async (v) => {
              if (!v.name.trim()) throw new Error('اكتب اسم التصنيف');
              await PP.post('/api/categories', { name: v.name.trim(), parentId: b.dataset.sub });
              PP.toast('اتضاف التصنيف الفرعي', 'ok');
              PP.route();
            },
          });
        })
    );

    $$('[data-ren]', host).forEach(
      (b) =>
        (b.onclick = async () => {
          const c = categories.find((x) => x.id === b.dataset.ren);
          await PP.formModal({
            title: 'تعديل اسم التصنيف',
            fields: [{ name: 'name', label: 'الاسم', value: c.name }],
            onSubmit: async (v) => {
              if (!v.name.trim()) throw new Error('اكتب اسم التصنيف');
              await PP.put('/api/categories/' + c.id, { name: v.name.trim() });
              PP.toast('اتعدّل الاسم', 'ok');
              PP.route();
            },
          });
        })
    );

    $$('[data-move]', host).forEach(
      (b) =>
        (b.onclick = async () => {
          const c = categories.find((x) => x.id === b.dataset.move);
          const mains = categories.filter((x) => !x.parentId && x.id !== c.id);
          await PP.formModal({
            title: 'نقل «' + c.name + '»',
            fields: [
              {
                name: 'parentId',
                label: 'يبقى تحت',
                type: 'select',
                value: c.parentId || '',
                options: [{ value: '', label: 'رئيسي (بدون أب)' }].concat(mains.map((m) => ({ value: m.id, label: m.name }))),
              },
            ],
            onSubmit: async (v) => {
              await PP.put('/api/categories/' + c.id, { parentId: v.parentId || null });
              PP.toast('اتنقل التصنيف', 'ok');
              PP.route();
            },
          });
        })
    );

    $$('[data-del]', host).forEach(
      (b) =>
        (b.onclick = async () => {
          const c = categories.find((x) => x.id === b.dataset.del);
          if (!(await PP.confirmBox('حذف «' + c.name + '»؟', { danger: true, okText: 'حذف' }))) return;
          try {
            await PP.del('/api/categories/' + c.id);
            PP.toast('اتحذف التصنيف', 'ok');
            PP.route();
          } catch (e) {
            PP.err(e);
          }
        })
    );
  }

  PP.views.categories = { render };
})();
