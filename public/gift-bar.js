/* 499K — free-insoles progress bar on the cart and checkout pages.
 * "فاضلك X جنيه وتاخد 2 فرش طبي هدية" until the bag reaches GIFT_MIN, then
 * "مبروك! أوردرك معاه 2 فرش طبي هدية". Served with the social-proof bundle. */
(function () {
  'use strict';
  if (window.__k499Gift) return;
  window.__k499Gift = true;

  var GIFT_MIN = 4000;
  var GIFT = '2 فرش طبي هدية';
  var PAGES = ['CART', 'CHECKOUT_ADDRESS', 'CHECKOUT_DELIVERY', 'CHECKOUT_PAYMENT_DETAILS', 'CHECKOUT_PLACE_ORDER', 'CHECKOUT_ADDRESS_BOOK'];
  var FONT = '"DM Sans","IBM Plex Sans Arabic",system-ui,sans-serif';
  var page = '', total = 0, qty = 0;

  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
  function css() {
    if (document.getElementById('k499-gift-css')) return;
    var st = document.createElement('style');
    st.id = 'k499-gift-css';
    st.textContent =
      '.k499-gift,.k499-gift *{box-sizing:border-box;margin:0;padding:0;font-family:' + FONT + ';letter-spacing:normal;text-transform:none}' +
      '.k499-gift{direction:rtl;text-align:center;max-width:720px;margin:0 auto 18px!important;padding:14px 16px!important;border:1px solid #e6e6e6;border-radius:6px;background:#fff;color:#1b1b1b}' +
      '.k499-gift .t{font-size:15px;font-weight:700;line-height:1.5}' +
      '.k499-gift .t b{font-weight:800}' +
      '.k499-gift .bar{height:8px;border-radius:99px;background:#efefef;margin-top:10px;overflow:hidden}' +
      '.k499-gift .bar i{display:block;height:100%;border-radius:99px;background:#1b1b1b;transition:width .5s ease}' +
      '.k499-gift.done{background:#1b1b1b;color:#fff;border-color:#1b1b1b}' +
      '.k499-gift.done .bar{display:none}';
    document.head.appendChild(st);
  }

  function target() {
    return document.querySelector('.ec-cart') || document.querySelector('.ec-cart-step') ||
      document.querySelector('.ec-store__content-wrapper') || document.querySelector('.ecwid-productBrowser');
  }

  function render() {
    var old = document.querySelector('.k499-gift');
    if (PAGES.indexOf(page) < 0 || !qty) { if (old) old.remove(); return; }
    var host = target();
    if (!host) return;
    css();
    var el = old || document.createElement('div');
    el.className = 'k499-gift';
    var left = GIFT_MIN - total;
    if (left <= 0) {
      el.classList.add('done');
      el.innerHTML = '<div class="t">🎁 مبروك! أوردرك معاه <b>' + GIFT + '</b></div>';
    } else {
      el.classList.remove('done');
      var pct = Math.max(4, Math.min(100, total / GIFT_MIN * 100));
      el.innerHTML = '<div class="t">🎁 فاضلك <b>' + fmt(left) + ' جنيه</b> وتاخد <b>' + GIFT + '</b></div>' +
        '<div class="bar"><i style="width:' + pct + '%"></i></div>';
    }
    if (!old || el.parentNode !== host) host.insertBefore(el, host.firstChild);
  }

  function readCart(c) {
    if (!c) return;
    qty = Number(c.productsQuantity) || 0;
    var sum = 0;
    (c.items || []).forEach(function (it) {
      var p = it.product || {};
      sum += (Number(p.price) || 0) * (Number(it.quantity) || 1);
    });
    total = Number(c.total) || sum;
    if (sum > total) total = sum; // shipping/discounts aside, go by the bag's goods
  }

  var tries = 0;
  function later() { // the cart DOM shows up a little after OnPageLoaded
    var n = 0;
    (function again() { render(); if (!document.querySelector('.k499-gift') && PAGES.indexOf(page) >= 0 && n++ < 20) setTimeout(again, 300); })();
  }

  function hook() {
    if (!(window.Ecwid && Ecwid.OnPageLoaded && Ecwid.OnCartChanged)) {
      if (tries++ < 60) setTimeout(hook, 500);
      return;
    }
    Ecwid.OnPageLoaded.add(function (p) {
      page = String((p && p.type) || '');
      if (PAGES.indexOf(page) < 0) { render(); return; }
      if (Ecwid.Cart && Ecwid.Cart.get) Ecwid.Cart.get(function (c) { readCart(c); later(); });
      else later();
    });
    Ecwid.OnCartChanged.add(function (c) { readCart(c); render(); });
  }
  hook();
})();
