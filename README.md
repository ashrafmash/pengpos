# Pengpos — نسخة الموبايل (PWA)

برنامج نقاط بيع عربي للمحلات الصغيرة — بقالة، سباكة وكهرباء، فول وطعمية، فرن بلدي وفينو، أدوات وخردوات، مقلة.
دي **نسخة الموبايل**: بتتثبت من لينك على التليفون، بتشتغل من غير إنترنت، والبيانات متخزنة على التليفون نفسه.

## التثبيت على أندرويد

1. افتح اللينك في Chrome.
2. من قائمة المتصفح (⋮) اختار **«إضافة إلى الشاشة الرئيسية»** أو **«تثبيت التطبيق»**.
3. هتلاقي أيقونة Pengpos على الشاشة. افتحها زي أي تطبيق تاني.

أول مرة هتظهر شاشة التسطيب: اسم المحل، نوع المحل، وحساب صاحب المحل. مفيش كلمة سر افتراضية.

## المميزات

نفس مميزات نسخة الكمبيوتر: نقطة البيع بالسلة والخصم والتعليق والدفع النقدي والآجل، الأصناف بالوحدات
والأسعار المتعددة وشجرة التصنيفات والمنتجات المركّبة، المخزون وحد الطلب، المشتريات والموردين،
العملاء والأرصدة، المصروفات، الوردية، الجرد بالعدّ الأعمى، التقارير وتصدير Excel، الفواتير والمرتجعات،
الإنتاج وعروض الأسعار وأوامر الشغل (حسب نوع المحل)، المستخدمين والصلاحيات، والنسخ الاحتياطي.

## النسخ الاحتياطي — مهم

البيانات على التليفون بس. من **الإعدادات ← النسخ الاحتياطي** نزّل نسخة (ملف JSON واحد فيه كل حاجة)،
واحفظها على درايف أو فلاشة. لو غيّرت التليفون: سطّب البرنامج على الجديد واعمل استعادة من نفس الملف.

البرنامج بيحفظ نسخة داخلية كل يوم على الجهاز (آخر 14 يوم) للحالات الطارئة.

## اللي مش موجود في نسخة الموبايل

- **مفيش مزامنة** مع نسخة الكمبيوتر: كل جهاز له بياناته. النقل بيتم بنسخة احتياطية.
- **الطابعة الحرارية البلوتوث** مش هتشتغل من المتصفح مباشرة. الطباعة بقت من نافذة طباعة المتصفح،
  ومنها تقدر تحفظ PDF أو تطبع على طابعة متصلة بالتليفون من خلال تطبيق الطابعة.
- **كاميرا التليفون مش بتمسح باركود** جوه البرنامج. قارئ الباركود اللي بيشتغل هو اللي بيتعامل ككيبورد
  (USB أو بلوتوث) وبيكتب في خانة البحث.
- البرنامج بيحتاج المتصفح Chrome أو أي متصفح حديث، ويفضّل تثبيته على الشاشة الرئيسية.

## للمطورين

النسخة دي بتشغّل كود السيرفر الأصلي (الراوتر والمنطق والواجهات) جوه المتصفح، وقاعدة البيانات في IndexedDB
بدل ملف JSON. الملف `js/engine.js` مبني من `engine/` بـ:

```bash
node engine/build.mjs
```

الترخيص: MIT — شوف `LICENSE`.

---

# Pengpos — mobile build (PWA)

Arabic point-of-sale for small shops (grocery, hardware, ful & ta'meya, bakery, tools, nuts roastery).
This is the **phone build**: install it from a link, it runs offline, and the data lives on the phone.

**Install:** open the link in Chrome → menu → *Add to Home screen*.

**Same features as the desktop build**, with the data layer moved from a Node server + JSON file to
IndexedDB in the browser. The server's own routing and business logic run unchanged inside the page.

**Backup:** Settings → Backup → download a single JSON file. Restore it on a new phone.
Nothing syncs between devices.

**Not carried over:** Bluetooth thermal printers (print via the browser's print dialog / PDF instead),
and camera barcode scanning (keyboard-type scanners work — they type into the search box).

MIT licence. Built with Penglake.
