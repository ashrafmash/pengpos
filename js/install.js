/* تثبيت البرنامج على الموبايل: زرار واحد، ولو المتصفح مش بيسأل، خطوات مكتوبة */
(function () {
  'use strict';
  const PP = window.PP;
  let deferred = null;

  window.addEventListener('beforeinstallprompt', (e) => {
    // المتصفح بيسأل بنفسه؛ بنمسك السؤال لحد ما المستخدم يدوس الزرار
    try {
      e.preventDefault();
    } catch (err) {}
    deferred = e;
    document.dispatchEvent(new CustomEvent('pp-installable'));
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
  });

  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.matchMedia && window.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
    } catch (e) {}
    if (typeof navigator !== 'undefined' && navigator.standalone) return true;
    return false;
  }

  function platform() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    if (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return 'ios';
    return 'desktop';
  }

  function steps() {
    const p = platform();
    if (p === 'ios') {
      return [
        'افتح البرنامج في متصفح Safari (مش من جوه فيسبوك أو واتساب).',
        'دوس على زرار المشاركة (المربع اللي فوقه سهم) تحت في الشاشة.',
        'اختار «إضافة إلى الشاشة الرئيسية» ثم «إضافة».',
        'افتحه من الأيقونة اللي على الشاشة — هيفتح على طول من غير شريط المتصفح.',
      ];
    }
    if (p === 'android') {
      return [
        'افتح البرنامج في متصفح Chrome.',
        'دوس على النقط الثلاث (⋮) فوق على اليمين.',
        'اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».',
        'أكد «تثبيت» — الأيقونة هتنزل على شاشة الموبايل.',
      ];
    }
    return [
      'من متصفح Chrome أو Edge على الكمبيوتر: دوس على أيقونة التثبيت في شريط العنوان.',
      'أو من القائمة (⋮) اختار «تثبيت Pengpos».',
      'على الموبايل: افتح الرابط في Chrome واختار «تثبيت التطبيق» من القائمة.',
    ];
  }

  function showSteps() {
    PP.modal({
      title: 'تثبيت البرنامج على الموبايل',
      body: `<div class="alert info">التثبيت بيخلي البرنامج يفتح من أيقونة على شاشة الموبايل، من غير شريط المتصفح، وبيشتغل من غير إنترنت.</div>
        <ol style="margin:0;padding-inline-start:20px;line-height:2">${steps().map((s) => `<li>${PP.esc(s)}</li>`).join('')}</ol>
        <div class="hint" style="margin-top:10px">لو الزرار مش بيظهر في المتصفح، الخطوات دي هي الطريقة اليدوية — نفس النتيجة.</div>`,
      footer: `<button class="btn" data-close>تمام</button>`,
    });
  }

  async function promptInstall() {
    if (!deferred) {
      showSteps();
      return { ok: false, reason: 'no-prompt' };
    }
    const ev = deferred;
    deferred = null;
    try {
      ev.prompt();
      const choice = await ev.userChoice;
      const accepted = !!(choice && choice.outcome === 'accepted');
      if (!accepted) showSteps();
      return { ok: accepted, outcome: choice && choice.outcome };
    } catch (e) {
      showSteps();
      return { ok: false, reason: 'prompt-failed' };
    }
  }

  // يحط الزرار في أي مكان في الشاشة؛ ولو البرنامج متسطب أصلاً مايحطش حاجة.
  function mount(host) {
    if (!host) return null;
    if (isStandalone()) {
      host.innerHTML = '';
      return null;
    }
    host.innerHTML = `<button class="btn ghost block" id="installBtn" type="button">ثبّت على الموبايل</button>
      <div class="hint center" style="margin-top:6px">يفتح من أيقونة على شاشة الموبايل، من غير متصفح ومن غير إنترنت.</div>`;
    const btn = host.querySelector('#installBtn');
    if (btn) btn.onclick = () => promptInstall();
    return btn;
  }

  // _setPrompt: باب صغير للاختبار — بيحاكي وجود سؤال تثبيت من المتصفح أو غيابه
  PP.install = { isStandalone, platform, steps, showSteps, promptInstall, mount, canPrompt: () => !!deferred, _setPrompt: (ev) => { deferred = ev || null; } };
})();
