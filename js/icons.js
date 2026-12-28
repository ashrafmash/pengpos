/* أيقونات SVG مرسومة داخل البرنامج — مفيش اعتماد على خطوط الإيموجي */
(function () {
  'use strict';
  const PP = window.PP;
  const P = {
    pos: '<path d="M6 2h12l1.5 5H4.5L6 2z"/><path d="M4 7h16v3a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7z"/><path d="M6 13v8h12v-8"/><path d="M9 17h6"/>',
    sales: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
    products: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
    stock: '<path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="5" width="3" height="13"/>',
    purchases: '<rect x="1" y="6" width="13" height="10" rx="1"/><path d="M14 9h4l3 3v4h-7z"/><circle cx="5" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>',
    suppliers: '<path d="M3 21V8l6-4 6 4v13"/><path d="M15 21V12h6v9"/><path d="M7 12h2M7 16h2"/>',
    customers: '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5.2a3 3 0 0 1 0 5.6"/><path d="M17.5 20a6 6 0 0 0-2-4.5"/>',
    expenses: '<path d="M12 2v20"/><path d="M17 6.5c0-2-2.2-3-5-3s-5 1-5 3.2c0 4.3 10 2.3 10 6.6 0 2.2-2.2 3.2-5 3.2s-5-1-5-3"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 10v.01M18 14v.01"/>',
    production: '<path d="M9 3h6"/><path d="M10 3v5L5 19a2 2 0 0 0 1.8 2h10.4A2 2 0 0 0 19 19l-5-11V3"/><path d="M7.5 14h9"/>',
    jobs: '<path d="M4 4h11l5 5v11H4z"/><path d="M15 4v5h5"/><path d="M8 13h8M8 17h5"/>',
    reports: '<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 8.9 19a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 5 8.9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
    cart: '<circle cx="9" cy="20" r="1.6"/><circle cx="18" cy="20" r="1.6"/><path d="M2 3h3l2.6 12h11L21 7H6"/>',
    wrench: '<path d="M15 3a5 5 0 0 0-4.6 7L3 17.4V21h3.6l7.4-7.4A5 5 0 1 0 15 3z"/><circle cx="16.5" cy="6.5" r="1"/>',
    bowl: '<path d="M3 11h18a9 9 0 0 1-18 0z"/><path d="M8 7c0-2 1-3 1-3s1 1 1 3M13 7c0-2 1-3 1-3s1 1 1 3"/>',
    bread: '<path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 0 8H8a4 4 0 0 1-4-4z"/><path d="M6 14v5h12v-5"/><path d="M10 8v4M14 8v4"/>',
    hammer: '<path d="M14 4l6 6-2 2-6-6z"/><path d="M11 7L3 15v6h6l8-8"/>',
    nut: '<circle cx="12" cy="12" r="8"/><path d="M12 8a4 4 0 0 0 0 8 4 4 0 0 0 0-8z"/>',
    shop: '<path d="M4 9h16v11H4z"/><path d="M3 9l2-5h14l2 5"/><path d="M9 20v-6h6v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 14h10l1-14"/>',
    print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 17h10v4H7z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    tree: '<path d="M4 4h6v4H4z"/><path d="M14 10h6v4h-6z"/><path d="M14 18h6v4h-6z"/><path d="M7 8v12h7"/><path d="M17 14v4"/>',
    clipboard: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h4"/>',
    back: '<path d="M15 18l-6-6 6-6"/>',
    clip: '<path d="M20.5 11.5l-8.4 8.4a4.6 4.6 0 0 1-6.5-6.5l8.6-8.6a3.1 3.1 0 0 1 4.4 4.4l-8.6 8.6a1.6 1.6 0 0 1-2.2-2.2l7.9-7.9"/>',
    camera: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3l2-3h6l2 3h3a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.6"/>',
    barcode: '<path d="M4 5v14M7.5 5v14M11 5v9M14.5 5v14M18 5v9M20.5 5v14"/>',
    alert: '<path d="M12 3.5l9 16H3z"/><path d="M12 9.5v4.5M12 17v.01"/>',
    more: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
  };
  PP.svg = function (name, size) {
    const d = P[name] || P.shop;
    const s = size || 18;
    return `<svg class="ic-svg" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  };
  PP.typeIcon = function (key, size) {
    const map = { grocery: 'cart', plumbing: 'wrench', ful: 'bowl', bakery: 'bread', hardware: 'hammer', muqalla: 'nut' };
    return PP.svg(map[key] || 'shop', size || 26);
  };
})();
