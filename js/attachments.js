/* المرفقات — صورة أو ملف على المستند، والصور بتتصغّر قبل الحفظ */
(function () {
  'use strict';
  const PP = window.PP;

  const MAX_EDGE = 1600;
  const TARGET_CHARS = 780000; // roughly 570KB of image bytes before base64
  const MAX_FILE_BYTES = 3.4 * 1024 * 1024;

  function readDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('مش قادر أقرا الملف'));
      fr.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('الصورة مش مقروءة'));
      img.src = src;
    });
  }

  function draw(img, maxEdge, quality) {
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', quality);
  }

  function jpgName(name) {
    const base = String(name || 'صورة').replace(/\.[^.]+$/, '');
    return base + '.jpg';
  }

  // A shop photo of a supplier invoice does not need to be 4MB; shrinking it
  // keeps the phone's storage and the backup file small.
  async function prepare(file) {
    if (file.type && file.type.indexOf('image/') === 0) {
      let img = null;
      try {
        img = await loadImage(await readDataURL(file));
      } catch (e) {
        img = null;
      }
      if (img) {
        let edge = MAX_EDGE;
        let quality = 0.74;
        let out = draw(img, edge, quality);
        for (let i = 0; i < 4 && out.length > TARGET_CHARS; i++) {
          edge = Math.round(edge * 0.82);
          quality = Math.max(0.48, quality - 0.09);
          out = draw(img, edge, quality);
        }
        const thumb = draw(img, 340, 0.62);
        return { data: out, thumb: thumb, mime: 'image/jpeg', name: jpgName(file.name), original: file.size };
      }
    }
    if (file.size > MAX_FILE_BYTES) throw new Error('الملف أكبر من 3.5 ميجا. صوّره بالكاميرا من البرنامج أو ضغطه الأول.');
    const data = await readDataURL(file);
    return { data: data, thumb: '', mime: file.type || 'application/octet-stream', name: file.name || 'ملف', original: file.size };
  }

  function pickFile(accept, capture) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept || 'image/*,application/pdf';
      if (capture) inp.setAttribute('capture', capture);
      inp.style.display = 'none';
      document.body.appendChild(inp);
      let settled = false;
      const done = (f) => {
        if (settled) return;
        settled = true;
        inp.remove();
        resolve(f || null);
      };
      inp.onchange = () => done(inp.files && inp.files[0]);
      window.addEventListener('focus', () => setTimeout(() => done(null), 1200), { once: true });
      inp.click();
    });
  }

  function blobURL(dataUrl) {
    const m = /^data:([^;,]+)?(;base64)?,/.exec(dataUrl);
    if (!m) return null;
    try {
      const isB64 = !!m[2];
      const body = dataUrl.slice(m[0].length);
      if (!isB64) return URL.createObjectURL(new Blob([decodeURIComponent(body)], { type: m[1] || 'text/plain' }));
      const bin = atob(body);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: m[1] || 'application/octet-stream' }));
    } catch (e) {
      return null;
    }
  }

  async function open(docType, docId, opts) {
    const o = opts || {};
    let list = [];
    const m = PP.modal({
      title: o.title || 'المرفقات',
      wide: true,
      body: `<div id="attList" class="small muted">بيحمّل…</div>
        <div class="att-actions">
          <button class="btn" id="attCamera">${PP.svg('camera', 16)} صورة بالكاميرا</button>
          <button class="btn ghost" id="attFile">${PP.svg('clip', 16)} ملف أو صورة محفوظة</button>
          <span class="small muted">الصور بتتصغّر تلقائيًا، والملف بيدخل جوه النسخة الاحتياطية.</span>
        </div>
        <div id="attMsg"></div>`,
      footer: `<button class="btn ghost" data-close>إغلاق</button>`,
      onOpen: (mm) => {
        const box = mm.body.querySelector('#attList');
        const msg = mm.body.querySelector('#attMsg');
        const draw = () => {
          if (!list.length) {
            box.innerHTML = '<div class="empty">مفيش مرفقات على المستند ده</div>';
            return;
          }
          box.className = '';
          box.innerHTML = `<div class="att-grid">${list
            .map(
              (a) => `<div class="att-item" data-id="${PP.esc(a.id)}">
              ${a.thumb ? `<img src="${PP.esc(a.thumb)}" alt="">` : `<div class="att-doc">${PP.svg('clip', 22)}</div>`}
              <div class="att-meta"><div class="att-name" title="${PP.esc(a.name)}">${PP.esc(a.name)}</div><div class="small muted">${PP.bytes(a.size)} · ${PP.dt(a.createdAt)}</div></div>
              <div class="att-btns"><button class="btn sm ghost" data-open="${PP.esc(a.id)}">فتح</button><button class="btn sm ghost" data-del="${PP.esc(a.id)}">حذف</button></div>
            </div>`
            )
            .join('')}</div>`;
        };
        const load = async () => {
          try {
            const r = await PP.get('/api/attachments?docType=' + encodeURIComponent(docType) + '&docId=' + encodeURIComponent(docId));
            list = r.attachments || [];
            draw();
            if (o.onChange) o.onChange(list.length);
          } catch (e) {
            box.innerHTML = `<div class="err">${PP.esc(e.message)}</div>`;
          }
        };
        const upload = async (file) => {
          if (!file) return;
          msg.innerHTML = '<div class="alert info">بيجهّز الملف…</div>';
          try {
            const p = await prepare(file);
            msg.innerHTML = '<div class="alert info">بيرفع…</div>';
            await PP.post('/api/attachments', { docType: docType, docId: docId, name: p.name, mime: p.mime, data: p.data, thumb: p.thumb });
            msg.innerHTML = '';
            PP.toast('اتضاف المرفق', 'ok');
            await load();
          } catch (e) {
            msg.innerHTML = `<div class="err">${PP.esc(e.message || 'تعذر إضافة المرفق')}</div>`;
          }
        };
        mm.body.querySelector('#attCamera').onclick = async () => upload(await pickFile('image/*', 'environment'));
        mm.body.querySelector('#attFile').onclick = async () => upload(await pickFile());
        box.addEventListener('click', async (e) => {
          const openBtn = e.target.closest('[data-open]');
          const delBtn = e.target.closest('[data-del]');
          if (openBtn) {
            try {
              const r = await PP.get('/api/attachments/' + encodeURIComponent(openBtn.dataset.open));
              const rec = r.attachment;
              const url = blobURL(rec.data);
              if (!url) throw new Error('الملف مش مقروء');
              if ((rec.mime || '').indexOf('image/') === 0) {
                PP.modal({
                  title: rec.name,
                  wide: true,
                  body: `<img src="${url}" style="width:100%;border-radius:10px;display:block">`,
                  footer: `<a class="btn ghost" href="${url}" download="${PP.esc(rec.name)}">تنزيل</a><button class="btn ghost" data-close>إغلاق</button>`,
                });
              } else {
                const a = document.createElement('a');
                a.href = url;
                a.download = rec.name;
                a.rel = 'noopener';
                document.body.appendChild(a);
                a.click();
                a.remove();
              }
            } catch (err) {
              PP.err(err);
            }
          }
          if (delBtn) {
            if (!(await PP.confirmBox('تحذف المرفق؟ مش هيتعوّض.', { danger: true, okText: 'حذف' }))) return;
            try {
              await PP.del('/api/attachments/' + encodeURIComponent(delBtn.dataset.del));
              PP.toast('اتحذف المرفق', 'ok');
              await load();
            } catch (err) {
              PP.err(err);
            }
          }
        });
        load();
      },
    });
    return m;
  }

  PP.attach = {
    open: open,
    count: (doc) => ((doc && doc.attachments) || []).length,
    // a small paperclip button for a table row
    btn: function (doc, docType, docId, label) {
      const n = PP.attach.count(doc);
      return `<button class="btn sm ghost att-btn" data-att-type="${PP.esc(docType)}" data-att-id="${PP.esc(docId)}">${PP.svg('clip', 15)} ${label || (n ? n : '')}</button>`;
    },
    // binds every paperclip button inside a rendered screen
    wire: function (host) {
      PP.$$('[data-att-type]', host).forEach((b) => {
        b.onclick = () => PP.attach.open(b.dataset.attType, b.dataset.attId, { onChange: () => {} });
      });
    },
  };
})();
