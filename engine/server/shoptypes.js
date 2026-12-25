'use strict';

/**
 * كل نوع محل بيظبط الوحدات والشاشات والتصنيفات الافتراضية.
 * modules: weight وزن، barcode باركود، credit بيع بالأجل، recipes وصفات،
 * production إنتاج، jobs أوامر شغل، quotes عروض أسعار، tiers أسعار جملة، roast تحميص/تصفية.
 */
const TYPES = {
  grocery: {
    key: 'grocery',
    name: 'بقالة',
    icon: '🛒',
    desc: 'مواد غذائية ومشروبات ومنظفات',
    baseUnit: 'قطعة',
    units: ['قطعة', 'كيلو', 'علبة', 'كرتونة'],
    modules: { weight: true, barcode: true, credit: true, recipes: false, production: false, jobs: false, quotes: false, tiers: false, roast: false },
    categories: ['بقالة جافة', 'مشروبات', 'منظفات', 'ألبان وأجبان', 'مخبوزات', 'سجائر'],
  },
  plumbing: {
    key: 'plumbing',
    name: 'سباكة وكهرباء',
    icon: '🔧',
    desc: 'مواسير وخلاطات وأسلاك ولمبات',
    baseUnit: 'قطعة',
    units: ['قطعة', 'متر', 'لفة', 'علبة', 'كرتونة'],
    modules: { weight: false, barcode: true, credit: true, recipes: false, production: false, jobs: true, quotes: true, tiers: true, roast: false },
    categories: ['مواسير', 'خلاطات', 'أسلاك', 'مفاتيح ومقابس', 'لمبات', 'عدد يدوية'],
  },
  ful: {
    key: 'ful',
    name: 'فول وطعمية',
    icon: '🍽️',
    desc: 'وجبات فول وطعمية وطواجن',
    baseUnit: 'وجبة',
    units: ['وجبة', 'طبق', 'كيلو', 'علبة'],
    modules: { weight: true, barcode: false, credit: false, recipes: true, production: true, jobs: false, quotes: false, tiers: false, roast: false },
    categories: ['وجبات', 'فطار', 'مشروبات', 'حلويات'],
  },
  bakery: {
    key: 'bakery',
    name: 'فرن بلدي وفينو',
    icon: '🥖',
    desc: 'عيش بلدي وفينو ومخبوزات',
    baseUnit: 'رغيف',
    units: ['رغيف', 'ربطة', 'كيلو', 'كرتونة'],
    modules: { weight: true, barcode: false, credit: false, recipes: true, production: true, jobs: false, quotes: false, tiers: false, roast: false },
    categories: ['عيش بلدي', 'فينو', 'فطير', 'كحك وبسكويت'],
  },
  hardware: {
    key: 'hardware',
    name: 'أدوات وخردوات',
    icon: '🔨',
    desc: 'خردوات ودهانات وأدوات',
    baseUnit: 'قطعة',
    units: ['قطعة', 'متر', 'كيلو', 'لفة', 'علبة'],
    modules: { weight: true, barcode: true, credit: true, recipes: false, production: false, jobs: true, quotes: true, tiers: true, roast: false },
    categories: ['خردوات', 'دهانات', 'مسامير', 'أدوات كهرباء', 'لواصق'],
  },
  muqalla: {
    key: 'muqalla',
    name: 'مقلة (تسالي ومكسرات)',
    icon: '🥜',
    desc: 'مكسرات وتحميص وتسالي بالوزن',
    baseUnit: 'كيلو',
    units: ['كيلو', 'نصف كيلو', 'ربع كيلو', 'جرام'],
    modules: { weight: true, barcode: false, credit: true, recipes: false, production: true, jobs: false, quotes: false, tiers: true, roast: true },
    categories: ['مكسرات', 'تسالي', 'تحميص', 'فواكه مجففة'],
  },
};

const MODULE_LABELS = {
  weight: 'البيع بالوزن',
  barcode: 'الباركود',
  credit: 'البيع بالأجل',
  recipes: 'الوصفات',
  production: 'الإنتاج',
  jobs: 'أوامر الشغل',
  quotes: 'عروض الأسعار',
  tiers: 'أسعار الجملة',
  roast: 'التحميص والتصفية',
};

function list() {
  return Object.values(TYPES).map((t) => ({ key: t.key, name: t.name, icon: t.icon, desc: t.desc, units: t.units, modules: t.modules }));
}

function get(key) {
  return TYPES[key] || null;
}

module.exports = { TYPES, MODULE_LABELS, list, get };
