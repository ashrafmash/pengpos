'use strict';

const { hashSecret } = require('./auth');
const shoptypes = require('../shoptypes');
const { id, nowISO } = require('./util');

const VERSION = 4;

const ALL_PERMS = {
  sales: true, returns: true, discounts: true, products: true, stock: true,
  purchases: true, suppliers: true, customers: true, expenses: true,
  reports: true, settings: true, users: true,
};

const CASHIER_PERMS = {
  sales: true, returns: false, discounts: false, products: false, stock: false,
  purchases: false, suppliers: false, customers: true, expenses: false,
  reports: false, settings: false, users: false,
};

const DEFAULT_PRICE_LISTS = [
  { id: 'retail', name: 'قطاعي' },
  { id: 'wholesale', name: 'جملة' },
  { id: 'special', name: 'خاص' },
];

function seed({ shopName, shopType, ownerName, username, password, pin }) {
  const type = shoptypes.get(shopType);
  if (!type) throw new Error('نوع المحل غير معروف');
  const now = nowISO();
  const ownerId = id('u');
  const cats = type.categories.map((name, i) => ({ id: id('c'), name, sort: i + 1, active: true }));
  return {
    version: VERSION,
    createdAt: now,
    settings: {
      shopName,
      shopType: type.key,
      phone: '',
      address: '',
      currency: 'ج.م',
      taxEnabled: false,
      taxRate: 14,
      printMode: 'screen',
      priceLists: DEFAULT_PRICE_LISTS.map((x) => ({ id: x.id, name: x.name })),
      receiptWidth: 80,
      receiptHeader: shopName,
      receiptFooter: 'شكرًا لتعاملكم معنا',
      printReceiptAutomatically: true,
      lowStockDefault: 5,
      allowNegativeStock: false,
      wholesaleDiscountLabel: 'سعر الجملة',
      cashierCanDiscount: true,
      maxDiscountPercent: 20,
      barcodeBeep: true,
      scaleBarcodePrefix: '2',
      backupReminderDays: 7,
      expiryAlertDays: 30,
    },
    users: [
      {
        id: ownerId,
        name: ownerName,
        username,
        role: 'owner',
        active: true,
        createdAt: now,
        pass: hashSecret(password),
        pin: pin ? hashSecret(pin) : null,
        perms: Object.assign({}, ALL_PERMS),
      },
    ],
    categories: cats,
    products: [],
    customers: [],
    suppliers: [],
    sales: [],
    purchases: [],
    purchaseReturns: [],
    expenses: [],
    incomes: [],
    payments: [],
    supplierPayments: [],
    cashSessions: [],
    dayCloses: [],
    stockMoves: [],
    jobs: [],
    productions: [],
    stocktakes: [],
    batches: [],
    audit: [],
    counters: { sale: 0, purchase: 0, purchaseReturn: 0, job: 0, production: 0, expense: 0, income: 0, shift: 0, day: 0, stocktake: 0 },
  };
}

function blankDataFor(type) {
  return type;
}

module.exports = { seed, VERSION, blankDataFor, ALL_PERMS, CASHIER_PERMS, DEFAULT_PRICE_LISTS };
