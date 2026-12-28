/* قراءة الباركود بكاميرا الموبايل — EAN/UPC بدون أي مكتبة خارجية */
(function () {
  'use strict';
  const PP = (window.PP = window.PP || {});

  // run-length widths (in modules) of the left-hand digit patterns.
  // L digits are read from a light run; the G form is the same widths
  // reversed; the R (right-hand) form has the same widths as L but starts dark.
  const W = [
    [3, 2, 1, 1],
    [2, 2, 2, 1],
    [2, 1, 2, 2],
    [1, 4, 1, 1],
    [1, 1, 3, 2],
    [1, 2, 3, 1],
    [1, 1, 1, 4],
    [1, 3, 1, 2],
    [1, 2, 1, 3],
    [3, 1, 1, 2],
  ];
  // which left digit belongs to which first-digit parity pattern
  const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

  function err(w, pat) {
    let e = 0;
    for (let i = 0; i < 4; i++) e += Math.abs(w[i] - pat[i]);
    return e;
  }

  // normalises four run widths to seven modules, then matches them
  function digitOf(widths, allowG) {
    const total = widths[0] + widths[1] + widths[2] + widths[3];
    if (!(total > 0)) return null;
    const norm = widths.map((x) => (x * 7) / total);
    let best = null;
    for (let d = 0; d < 10; d++) {
      const eL = err(norm, W[d]);
      if (!best || eL < best.e) best = { d: d, p: 'L', e: eL };
      if (allowG) {
        const rev = W[d].slice().reverse();
        const eG = err(norm, rev);
        if (eG < best.e) best = { d: d, p: 'G', e: eG };
      }
    }
    if (!best || best.e > 2.1) return null;
    return best;
  }

  function check13(d) {
    let s = 0;
    for (let i = 0; i < 12; i++) s += d[i] * (i % 2 === 0 ? 1 : 3);
    return (10 - (s % 10)) % 10 === d[12];
  }
  function check8(d) {
    let s = 0;
    for (let i = 0; i < 7; i++) s += d[i] * (i % 2 === 0 ? 3 : 1);
    return (10 - (s % 10)) % 10 === d[7];
  }

  // start/end guards are dark-light-dark; the middle guard is light-dark-light-dark-light
  function guardOK(runs, i, count, startDark) {
    let u = 0;
    for (let k = 0; k < count; k++) {
      const r = runs[i + k];
      if (!r) return 0;
      const wantDark = startDark ? k % 2 === 0 : k % 2 === 1;
      if (r.dark !== wantDark) return 0;
      u += r.len;
    }
    u = u / count;
    if (u < 1.1) return 0;
    for (let k = 0; k < count; k++) if (Math.abs(runs[i + k].len - u) > u * 0.85) return 0;
    return u;
  }

  function tryEAN13(runs, i) {
    if (!guardOK(runs, i, 3, true)) return null;
    let pos = i + 3;
    const left = [];
    for (let d = 0; d < 6; d++) {
      const a = runs[pos], b = runs[pos + 1], c = runs[pos + 2], e = runs[pos + 3];
      if (!a || !b || !c || !e || a.dark) return null;
      const m = digitOf([a.len, b.len, c.len, e.len], true);
      if (!m) return null;
      left.push(m);
      pos += 4;
    }
    if (!guardOK(runs, pos, 5, false)) return null;
    pos += 5;
    const right = [];
    for (let d = 0; d < 6; d++) {
      const a = runs[pos], b = runs[pos + 1], c = runs[pos + 2], e = runs[pos + 3];
      if (!a || !b || !c || !e || !a.dark) return null;
      const m = digitOf([a.len, b.len, c.len, e.len], false);
      if (!m) return null;
      right.push(m.d);
      pos += 4;
    }
    if (!guardOK(runs, pos, 3, true)) return null;
    const parity = left.map((x) => x.p).join('');
    const first = PARITY.indexOf(parity);
    if (first < 0) return null;
    const digits = [first].concat(left.map((x) => x.d), right);
    if (!check13(digits)) return null;
    return digits.join('');
  }

  function tryEAN8(runs, i) {
    if (!guardOK(runs, i, 3, true)) return null;
    let pos = i + 3;
    const left = [];
    for (let d = 0; d < 4; d++) {
      const a = runs[pos], b = runs[pos + 1], c = runs[pos + 2], e = runs[pos + 3];
      if (!a || !b || !c || !e || a.dark) return null;
      const m = digitOf([a.len, b.len, c.len, e.len], false);
      if (!m || m.p !== 'L') return null;
      left.push(m.d);
      pos += 4;
    }
    if (!guardOK(runs, pos, 5, false)) return null;
    pos += 5;
    const right = [];
    for (let d = 0; d < 4; d++) {
      const a = runs[pos], b = runs[pos + 1], c = runs[pos + 2], e = runs[pos + 3];
      if (!a || !b || !c || !e || !a.dark) return null;
      const m = digitOf([a.len, b.len, c.len, e.len], false);
      if (!m) return null;
      right.push(m.d);
      pos += 4;
    }
    if (!guardOK(runs, pos, 3, true)) return null;
    const digits = left.concat(right);
    if (!check8(digits)) return null;
    return digits.join('');
  }

  // one horizontal line of pixels -> [{dark, len}] or null when the line is blank
  function runsOf(gray, width) {
    let lo = 255;
    let hi = 0;
    for (let x = 0; x < width; x++) {
      const v = gray[x];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo < 42) return null;
    const mid = (lo + hi) / 2;
    const runs = [];
    let dark = gray[0] < mid;
    let len = 1;
    for (let x = 1; x < width; x++) {
      const d = gray[x] < mid;
      if (d === dark) len++;
      else {
        runs.push({ dark: dark, len: len });
        dark = d;
        len = 1;
      }
    }
    runs.push({ dark: dark, len: len });
    return runs;
  }

  // decodes one grey line; returns a barcode string or null
  function decodeLine(gray, width) {
    const runs = runsOf(gray, width);
    if (!runs || runs.length < 43) return null;
    for (let i = 0; i < runs.length - 43; i++) {
      if (!runs[i].dark) continue;
      const a = runs.length - i >= 59 ? tryEAN13(runs, i) : null;
      if (a) return a;
      const b = runs.length - i >= 43 ? tryEAN8(runs, i) : null;
      if (b) return b;
    }
    return null;
  }

  // whole frame -> the code seen on most scan lines, if any
  function decodeFrame(data, width, height) {
    const votes = {};
    const lines = 26;
    const gray = new Uint8Array(width);
    for (let n = 0; n < lines; n++) {
      const y = Math.round(height * (0.18 + (0.64 * n) / (lines - 1)));
      const off = y * width * 4;
      for (let x = 0; x < width; x++) {
        const p = off + x * 4;
        gray[x] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
      }
      const code = decodeLine(gray, width);
      if (code) votes[code] = (votes[code] || 0) + 1;
    }
    let best = null;
    for (const code in votes) if (!best || votes[code] > votes[best]) best = code;
    return best;
  }

  /* ---------- camera ---------- */
  let audioCtx = null;
  function beep() {
    if (!(PP.state.settings && PP.state.settings.barcodeBeep)) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = 1180;
      g.gain.value = 0.12;
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start();
      o.stop(audioCtx.currentTime + 0.09);
    } catch (e) {}
  }
  function buzz() {
    try {
      if (navigator.vibrate) navigator.vibrate(45);
    } catch (e) {}
  }

  function detectorFor() {
    if (typeof window.BarcodeDetector !== 'function') return null;
    const wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
    try {
      const ok = window.BarcodeDetector.getSupportedFormats ? null : null;
      if (ok) return new window.BarcodeDetector({ formats: wanted.filter((f) => ok.indexOf(f) >= 0) });
    } catch (e) {}
    try {
      return new window.BarcodeDetector({ formats: wanted });
    } catch (e) {}
    try {
      return new window.BarcodeDetector();
    } catch (e) {
      return null;
    }
  }

  function manualOnly(message) {
    // no camera at all: the same dialog, minus the picture
    return open({ cameraOff: true, message: message });
  }

  function open(opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      let done = false;
      let stream = null;
      let timer = null;
      let detector = null;
      const canvas = document.createElement('canvas');
      const ctx2d = canvas.getContext('2d', { willReadFrequently: true });

      const finish = (code) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        stopCamera();
        m.close();
        resolve(code || null);
      };

      const stopCamera = () => {
        if (stream) {
          stream.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch (e) {}
          });
          stream = null;
        }
      };

      const m = PP.modal({
        title: o.title || 'امسح الباركود',
        body: `<div id="scanBox">${
          o.cameraOff
            ? ''
            : `<div class="scan-wrap"><video id="scanVideo" playsinline muted autoplay></video><div class="scan-frame"><i></i></div></div>
               <div class="scan-status" id="scanStatus">وجّه الكاميرا على الباركود وخليك ثابت…</div>`
        }</div>
        ${o.cameraOff ? `<div class="alert warn">${PP.esc(o.message || 'الكاميرا مش متاحة على الجهاز ده.')}</div>` : ''}
        <div class="field" style="margin-top:10px"><label>أو اكتب/امسح الباركود بالماسح اليدوي</label>
          <div style="display:flex;gap:6px">
            <input class="input" id="scanManual" dir="ltr" inputmode="numeric" autocomplete="off" placeholder="اكتب الرقم هنا…" style="text-align:left">
            <button class="btn" id="scanManualOk">تم</button>
          </div>
        </div>`,
        footer: `<button class="btn ghost" data-close>إلغاء</button>`,
        onOpen: (mm) => {
          const inp = mm.body.querySelector('#scanManual');
          const take = () => {
            const v = (inp.value || '').trim();
            if (!v) return;
            finish(v);
          };
          mm.body.querySelector('#scanManualOk').onclick = take;
          inp.onkeydown = (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              take();
            }
          };
          if (o.cameraOff) {
            setTimeout(() => inp.focus(), 80);
            return;
          }
          const video = mm.body.querySelector('#scanVideo');
          const status = mm.body.querySelector('#scanStatus');
          const say = (t) => {
            if (status) status.textContent = t;
          };
          detector = detectorFor();

          const tick = async () => {
            if (done) return;
            if (!video || video.readyState < 2) {
              timer = setTimeout(tick, 140);
              return;
            }
            try {
              if (detector) {
                const found = await detector.detect(video);
                if (found && found.length) {
                  const val = String(found[0].rawValue || '').trim();
                  if (val) {
                    beep();
                    buzz();
                    finish(val);
                    return;
                  }
                }
              } else {
                const w = video.videoWidth;
                const h = video.videoHeight;
                if (w && h) {
                  const scale = Math.min(1, 720 / w);
                  canvas.width = Math.max(1, Math.round(w * scale));
                  canvas.height = Math.max(1, Math.round(h * scale));
                  ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height);
                  const img = ctx2d.getImageData(0, 0, canvas.width, canvas.height);
                  const code = decodeFrame(img.data, canvas.width, canvas.height);
                  if (code) {
                    beep();
                    buzz();
                    finish(code);
                    return;
                  }
                }
              }
            } catch (e) {
              detector = null;
            }
            timer = setTimeout(tick, 120);
          };

          const start = async () => {
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
                audio: false,
              });
              video.srcObject = stream;
              try {
                await video.play();
              } catch (e) {}
              say(detector ? 'وجّه الكاميرا على الباركود…' : 'وجّه الكاميرا على الباركود وخليك ثابت — القراية بالبرنامج نفسه.');
              timer = setTimeout(tick, 220);
            } catch (e) {
              const name = (e && e.name) || '';
              let msg = 'مش قادر أفتح الكاميرا. اكتب الباركود تحت، أو استخدم ماسح الباركود.';
              if (name === 'NotAllowedError' || name === 'SecurityError') msg = 'المتصفح رفض إذن الكاميرا. من إعدادات الموقع في المتصفح اسمح بالكاميرا، أو اكتب الباركود تحت.';
              else if (name === 'NotFoundError' || name === 'OverconstrainedError') msg = 'مفيش كاميرا متاحة على الجهاز ده. اكتب الباركود تحت.';
              else if (name === 'NotReadableError') msg = 'الكاميرا مشغولة بتطبيق تاني. اقفل التطبيق التاني وحدّث، أو اكتب الباركود تحت.';
              if (status) {
                status.innerHTML = `<span class="scan-err">${PP.esc(msg)}</span>`;
              }
              const box = mm.body.querySelector('.scan-wrap');
              if (box) box.classList.add('off');
              setTimeout(() => inp && inp.focus(), 60);
            }
          };

          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            say('المتصفح مش بيسمح بالكاميرا من الصفحة دي. اكتب الباركود تحت.');
            setTimeout(() => inp && inp.focus(), 60);
            return;
          }
          start();
        },
        onClose: () => {
          done = true;
          if (timer) clearTimeout(timer);
          stopCamera();
        },
      });
    });
  }

  PP.barcode = {
    // the phone has a camera and the page is allowed to ask for it
    cameraAvailable: () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext),
    scan: (opts) => {
      if (!window.isSecureContext) {
        return Promise.resolve().then(() => {
          PP.toast('الكاميرا بتشتغل على https بس. اكتب الباركود يدوي.', 'warn');
          return manualOnly('الصفحة مش https، فالمتصفح مش هيسمح بالكاميرا.');
        });
      }
      return open(opts);
    },
    _decodeFrame: decodeFrame,
    _decodeLine: decodeLine,
    _runsOf: runsOf,
  };
})();
