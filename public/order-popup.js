/* 499K — notice shown once on the "thank you" page right after an order is
 * placed (Ecwid ORDER_CONFIRMATION page). Currently: possible delivery delay
 * because of rain. Turn off with ORDER_POPUP=off on Render. */
(function () {
  'use strict';
  if (window.__k499OrderPopup) return;
  window.__k499OrderPopup = true;
  var GATE = '__GATE__';
  if (GATE && !(location.search.indexOf(GATE) >= 0)) return;

  var TITLE = 'تأخير محتمل في توصيل شحنتك بسبب الأمطار';
  var BODY = 'المطر والزحمة ممكن يأثروا على مواعيد توصيل بعض الشحنات. متقلقش، المناديب بيبذلوا كل جهدهم عشان يوصّلوا أوردرك بأمان وفي أسرع وقت ممكن. شكرًا لتفهّمك!';
  var BTN = 'فهمت';
  var TEAL = '#4398a5';

  var ART = '<svg viewBox="0 0 240 150" width="210" height="132" aria-hidden="true">'
    + '<defs><linearGradient id="k4p-c" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#eef5fd"/></linearGradient></defs>'
    // back cloud
    + '<g fill="#cfe2f8"><circle cx="160" cy="52" r="20"/><circle cx="178" cy="60" r="15"/><rect x="140" y="58" width="56" height="18" rx="9"/></g>'
    // front cloud
    + '<g fill="url(#k4p-c)" style="filter:drop-shadow(0 6px 10px rgba(80,130,190,.18))"><circle cx="95" cy="62" r="30"/><circle cx="128" cy="70" r="24"/><circle cx="70" cy="78" r="18"/><rect x="58" y="72" width="96" height="30" rx="15"/></g>'
    // rain
    + '<g stroke-linecap="round" stroke-width="5"><line x1="76" y1="114" x2="72" y2="128" stroke="#4a86e8"/><line x1="102" y1="110" x2="98" y2="124" stroke="#4a86e8"/>'
    + '<line x1="128" y1="114" x2="124" y2="128" stroke="#9cc2f5"/><line x1="90" y1="132" x2="87" y2="142" stroke="#d6e6fb"/><line x1="116" y1="130" x2="113" y2="140" stroke="#bcd5f8"/></g>'
    // clock badge
    + '<circle cx="150" cy="96" r="20" fill="#ffffff"/><circle cx="150" cy="96" r="16" fill="#f3c25a"/>'
    + '<path d="M150 86v11h8" fill="none" stroke="#5a3a12" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'
    + '</svg>';

  var CSS = [
    '.k4p-back{position:fixed;inset:0;background:rgba(40,48,60,.45);display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:18px;animation:k4pfade .2s ease}',
    '.k4p-card{background:#fff;border-radius:28px;max-width:430px;width:100%;padding:12px 12px 22px;box-shadow:0 20px 50px rgba(0,0,0,.25);direction:rtl;text-align:center;font-family:inherit;animation:k4pup .25s ease}',
    '.k4p-art{border-radius:20px;background:linear-gradient(160deg,#cfe5fb 0%,#e9f3fe 55%,#f5f9ff 100%);display:flex;align-items:center;justify-content:center;padding:18px 0 10px}',
    '.k4p-title{font-size:22px;line-height:1.4;font-weight:700;color:#111;margin:22px 14px 10px}',
    '.k4p-body{font-size:15px;line-height:1.75;color:#6b7280;margin:0 18px 22px}',
    '.k4p-btn{display:block;width:calc(100% - 36px);margin:0 18px;border:0;border-radius:12px;background:' + TEAL + ';color:#fff;font-size:17px;font-weight:600;padding:14px;cursor:pointer;font-family:inherit}',
    '.k4p-btn:hover{filter:brightness(.95)}','.k4p-btn:focus{outline:none}.k4p-btn:focus-visible{outline:2px solid #2b6f7a;outline-offset:2px}',
    '@keyframes k4pfade{from{opacity:0}to{opacity:1}}@keyframes k4pup{from{transform:translateY(14px);opacity:0}to{transform:none;opacity:1}}',
    '@media (max-width:480px){.k4p-title{font-size:19px}.k4p-body{font-size:14px}}',
  ].join('\n');

  function show(key) {
    try { if (key && localStorage.getItem(key)) return; } catch (e) { /* storage blocked: still show */ }
    if (document.querySelector('.k4p-back')) return;
    if (!document.getElementById('k4p-css')) {
      var st = document.createElement('style'); st.id = 'k4p-css'; st.textContent = CSS;
      document.head.appendChild(st);
    }
    var back = document.createElement('div');
    back.className = 'k4p-back';
    back.setAttribute('role', 'dialog');
    back.setAttribute('aria-modal', 'true');
    back.innerHTML = '<div class="k4p-card"><div class="k4p-art">' + ART + '</div>'
      + '<div class="k4p-title"></div><p class="k4p-body"></p><button type="button" class="k4p-btn"></button></div>';
    back.querySelector('.k4p-title').textContent = TITLE;
    back.querySelector('.k4p-body').textContent = BODY;
    var btn = back.querySelector('.k4p-btn');
    btn.textContent = BTN;
    function close() {
      try { if (key) localStorage.setItem(key, '1'); } catch (e) { /* ignore */ }
      if (back.parentNode) back.parentNode.removeChild(back);
    }
    btn.addEventListener('click', close);
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    document.body.appendChild(back);
  }

  function hook() {
    if (!window.Ecwid || !Ecwid.OnPageLoaded) return false;
    Ecwid.OnPageLoaded.add(function (page) {
      if (!page || page.type !== 'ORDER_CONFIRMATION') return;
      var id = page.orderId || page.orderNumber || page.vendorOrderNumber || location.pathname;
      setTimeout(function () { show('k499-order-popup-' + id); }, 600);
    });
    return true;
  }
  if (!hook()) {
    var tries = 0;
    var t = setInterval(function () { if (hook() || ++tries > 40) clearInterval(t); }, 500);
  }
  // Preview: ?k499popup on any page shows it.
  if (location.search.indexOf('k499popup') >= 0) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { show(null); });
    else show(null);
  }
})();
