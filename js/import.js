/* Pengpos — قراءة ملفات الأصناف (CSV و Excel) وقالب التحميل */
(function () {
  'use strict';
  const PP = (window.PP = window.PP || {});

  const HEADER = ['الاسم', 'الوحدة', 'السعر', 'التكلفة', 'المخزون', 'الباركود', 'التصنيف'];

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    let s = String(text || '');
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quoted) {
        if (ch === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i++;
          } else quoted = false;
        } else field += ch;
        continue;
      }
      if (ch === '"') {
        quoted = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\r') {
        // handled by the following \n
      } else {
        field += ch;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  /* ---------- XLSX ---------- */
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('المتصفح ده مش بيفك ضغط ملفات Excel. حوّل الملف لـ CSV.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function readZip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('الملف مش ملف Excel صحيح');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.slice(p + 46, p + 46 + nameLen));
      entries[name] = { method: method, compSize: compSize, localOff: localOff };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return {
      names: Object.keys(entries),
      async read(name) {
        const e = entries[name];
        if (!e) return null;
        const lNameLen = dv.getUint16(e.localOff + 26, true);
        const lExtraLen = dv.getUint16(e.localOff + 28, true);
        const start = e.localOff + 30 + lNameLen + lExtraLen;
        const raw = u8.slice(start, start + e.compSize);
        if (e.method === 0) return new TextDecoder().decode(raw);
        return new TextDecoder().decode(await inflateRaw(raw));
      },
    };
  }

  function textOf(el) {
    return Array.from(el.getElementsByTagName('t'))
      .map((t) => t.textContent)
      .join('');
  }

  function colIndex(ref) {
    const m = /^([A-Z]+)/.exec(String(ref || ''));
    if (!m) return -1;
    let n = 0;
    for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  async function parseXLSX(buf) {
    const zip = readZip(buf);
    const parser = new DOMParser();
    const parse = (xml) => parser.parseFromString(xml, 'application/xml');

    let sheetPath = 'xl/worksheets/sheet1.xml';
    const wbXml = await zip.read('xl/workbook.xml');
    if (wbXml) {
      const wb = parse(wbXml);
      const first = wb.getElementsByTagName('sheet')[0];
      const rid = first && (first.getAttribute('r:id') || first.getAttribute('id'));
      const relsXml = await zip.read('xl/_rels/workbook.xml.rels');
      if (rid && relsXml) {
        const rel = Array.from(parse(relsXml).getElementsByTagName('Relationship')).find((r) => r.getAttribute('Id') === rid);
        if (rel) {
          const target = rel.getAttribute('Target') || '';
          sheetPath = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
        }
      }
    }

    const shared = [];
    const ssXml = await zip.read('xl/sharedStrings.xml');
    if (ssXml) {
      const doc = parse(ssXml);
      Array.from(doc.getElementsByTagName('si')).forEach((si) => shared.push(textOf(si)));
    }

    const sheetXml = await zip.read(sheetPath);
    if (!sheetXml) throw new Error('مفيش شيت في ملف Excel ده');
    const doc = parse(sheetXml);
    const rows = [];
    Array.from(doc.getElementsByTagName('row')).forEach((rowEl) => {
      const cells = [];
      Array.from(rowEl.getElementsByTagName('c')).forEach((c) => {
        const idx = colIndex(c.getAttribute('r'));
        const t = c.getAttribute('t');
        let val = '';
        if (t === 's') {
          const v = c.getElementsByTagName('v')[0];
          val = v ? shared[Number(v.textContent)] || '' : '';
        } else if (t === 'inlineStr') {
          const is = c.getElementsByTagName('is')[0];
          val = is ? textOf(is) : '';
        } else {
          const v = c.getElementsByTagName('v')[0];
          val = v ? v.textContent : '';
        }
        if (idx >= 0) cells[idx] = val;
      });
      const out = [];
      for (let i = 0; i < cells.length; i++) out.push(cells[i] == null ? '' : String(cells[i]));
      rows.push(out);
    });
    return rows;
  }

  async function rowsFromFile(file) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
      return parseXLSX(await file.arrayBuffer());
    }
    if (name.endsWith('.xls')) {
      throw new Error('صيغة .xls القديمة مش مدعومة. احفظ الملف .xlsx أو CSV.');
    }
    const text = await file.text();
    return parseCSV(text);
  }

  /* ---------- template ---------- */
  function templateCSV() {
    const lines = [
      HEADER.join(','),
      'لبن جهينة 1 لتر,قطعة,35,30,24,6221001234567,ألبان وأجبان',
      'أرز مصري,كيلو,27,22,50,,بقالة جافة',
      'عيش فينو,قطعة,5,3,120,,مخبوزات',
    ];
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function downloadTemplate() {
    const blob = new Blob([templateCSV()], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = 'قالب-أصناف-بنج-بوز.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 15000);
  }

  PP.importFiles = { parseCSV, parseXLSX, rowsFromFile, templateCSV, downloadTemplate, HEADER };
})();
