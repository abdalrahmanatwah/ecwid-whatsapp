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
  var TEAL = '#2f9aab';

  var ART = '<svg viewBox="0 0 240 150" width="300" height="188" aria-hidden="true">'
    + '<defs><linearGradient id="k4p-c" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#f1f7ff"/></linearGradient></defs>'
    // back cloud
    + '<g fill="#bcd8fb"><circle cx="160" cy="50" r="21"/><circle cx="179" cy="59" r="16"/><rect x="139" y="57" width="58" height="19" rx="9.5"/></g>'
    // front cloud
    + '<g fill="url(#k4p-c)" style="filter:drop-shadow(0 8px 12px rgba(40,110,200,.22))"><circle cx="95" cy="60" r="31"/><circle cx="129" cy="69" r="25"/><circle cx="69" cy="77" r="19"/><rect x="56" y="71" width="99" height="31" rx="15.5"/></g>'
    // rain
    + '<g stroke-linecap="round" stroke-width="5.5"><line x1="76" y1="114" x2="72" y2="129" stroke="#2f7df0"/><line x1="102" y1="110" x2="98" y2="125" stroke="#2f7df0"/>'
    + '<line x1="128" y1="114" x2="124" y2="129" stroke="#7fb2f7"/><line x1="90" y1="133" x2="87" y2="143" stroke="#c8ddfb"/><line x1="116" y1="131" x2="113" y2="141" stroke="#a8c9f8"/></g>'
    // clock badge
    + '<circle cx="151" cy="96" r="21" fill="#ffffff" style="filter:drop-shadow(0 3px 6px rgba(0,0,0,.12))"/><circle cx="151" cy="96" r="17" fill="#f7c23c"/>'
    + '<path d="M151 85v12h8.5" fill="none" stroke="#5a3a12" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>'
    + '</svg>';

  var CSS = [
    '.k4p-back{position:fixed;inset:0;background:rgba(30,38,52,.5);display:flex;align-items:center;justify-content:center;z-index:2147483000;padding:16px;animation:k4pfade .2s ease}',
    '.k4p-card{background:#fff;border-radius:34px;max-width:560px;width:100%;padding:14px 14px 30px;box-shadow:0 24px 60px rgba(0,0,0,.28);direction:rtl;text-align:center;font-family:inherit;animation:k4pup .25s ease}',
    '.k4p-art{border-radius:26px;background:linear-gradient(160deg,#a9d3fb 0%,#d4e9fe 50%,#eef6ff 100%);display:flex;align-items:center;justify-content:center;height:250px}',
    '.k4p-art svg{width:300px;height:auto;max-width:80%}',
    '.k4p-title{font-size:30px;line-height:1.35;font-weight:700;color:#0b0b0b;margin:30px 24px 14px}',
    '.k4p-body{font-size:18px;line-height:1.8;color:#6b7280;margin:0 26px 30px}',
    '.k4p-btn{display:block;width:calc(100% - 56px);margin:0 28px;border:0;border-radius:14px;background:' + TEAL + ';color:#fff;font-size:20px;font-weight:600;padding:18px;cursor:pointer;font-family:inherit;box-shadow:0 6px 14px rgba(47,143,158,.3)}',
    '.k4p-btn:hover{filter:brightness(1.05)}','.k4p-btn:focus{outline:none}.k4p-btn:focus-visible{outline:2px solid #2b6f7a;outline-offset:2px}',
    '@keyframes k4pfade{from{opacity:0}to{opacity:1}}@keyframes k4pup{from{transform:translateY(14px);opacity:0}to{transform:none;opacity:1}}',
    '@media (max-width:480px){.k4p-card{border-radius:28px;padding:10px 10px 22px}.k4p-art{height:190px;border-radius:22px}.k4p-title{font-size:23px;margin:22px 16px 10px}.k4p-body{font-size:15.5px;margin:0 16px 22px}.k4p-btn{width:calc(100% - 32px);margin:0 16px;font-size:18px;padding:15px}}',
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
