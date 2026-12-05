/* 499K — return request form on the store itself (499k.org).
 * Opens as a full page over the store when the URL has #return (or ?return),
 * e.g. a menu/footer link to https://499k.org/#return. Sends to the Render
 * service (/return/submit), which saves it and alerts the owner on WhatsApp. */
(function () {
  'use strict';
  if (window.__k499ReturnForm) return;
  window.__k499ReturnForm = true;
  var BASE = 'https://ecwid-whatsapp.onrender.com';
  var FEE = 400;

  function wanted() {
    return /^#\/?return\b/i.test(location.hash) || /[?&]return\b/i.test(location.search);
  }

  var CSS = [
    '#k4r{position:fixed;inset:0;z-index:2147483000;background:#f5f5f5;overflow-y:auto;overflow-x:hidden;direction:rtl;font-family:Cairo,system-ui,sans-serif;color:#111}',
    '#k4r *{box-sizing:border-box;font-family:inherit}',
    '#k4r .k4r-wrap{position:relative;max-width:520px;margin:0 auto;padding:22px 16px 60px}',
    '#k4r .k4r-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}',
    '#k4r .k4r-logo{font-size:28px;font-weight:800;letter-spacing:-.5px}#k4r .k4r-logo span{color:#e03131}',
    '#k4r .k4r-x{background:#fff;border:1px solid #ddd;border-radius:999px;width:40px;height:40px;font-size:20px;line-height:1;cursor:pointer;color:#111}',
    '#k4r h1{font-size:22px;text-align:center;margin:6px 0 20px;font-weight:800}',
    '#k4r .k4r-card{background:#fff;border-radius:18px;padding:22px 18px;box-shadow:0 2px 14px rgba(0,0,0,.06)}',
    '#k4r label{display:block;font-weight:700;font-size:15px;margin:14px 0 6px;text-align:right}',
    '#k4r input,#k4r textarea{width:100%;font-size:16px;padding:12px 14px;border:1.5px solid #ddd;border-radius:12px;background:#fafafa;color:#111;text-align:right;margin:0}',
    '#k4r #k4r-phone,#k4r #k4r-order{direction:ltr;text-align:right;letter-spacing:.5px}',
    '#k4r input:focus,#k4r textarea:focus{outline:none;border-color:#111;background:#fff}',
    '#k4r textarea{min-height:84px;resize:vertical}',
    '#k4r .k4r-err{color:#e03131;font-size:13px;margin-top:4px;display:none}',
    '#k4r .k4r-bad .k4r-err{display:block}#k4r .k4r-bad input,#k4r .k4r-bad textarea{border-color:#e03131}',
    '#k4r .k4r-fee{margin:20px 0 4px;padding:16px;border-radius:14px;background:#fff4e6;border:1.5px solid #ffc078;font-size:16px;line-height:1.7}',
    '#k4r .k4r-fee b{font-size:20px;color:#d9480f}',
    '#k4r .k4r-agree{display:flex;gap:10px;align-items:flex-start;margin-top:14px;font-size:15px;font-weight:700;cursor:pointer}',
    '#k4r .k4r-agree input{width:22px;height:22px;flex:none;margin-top:3px;accent-color:#111;padding:0}',
    '#k4r .k4r-go{width:100%;margin-top:18px;padding:16px;font-size:18px;font-weight:800;border:0;border-radius:14px;background:#111;color:#fff;cursor:pointer}',
    '#k4r .k4r-go:disabled{opacity:.4;cursor:not-allowed}',
    '#k4r .k4r-done{text-align:center;padding:10px 0}#k4r .k4r-done .k4r-ok{font-size:54px}',
    '#k4r .k4r-done h2{margin:6px 0;font-size:22px}#k4r .k4r-done p{color:#555;line-height:1.8}',
    '#k4r .k4r-back{display:inline-block;margin-top:14px;padding:12px 22px;border-radius:12px;background:#111;color:#fff;text-decoration:none;font-weight:700;cursor:pointer;border:0;font-size:16px}',
    '#k4r .k4r-hp{position:absolute;top:0;right:0;width:1px!important;height:1px;padding:0!important;border:0!important;opacity:0;pointer-events:none;overflow:hidden}',
    '#k4r .k4r-msg{color:#e03131;text-align:center;margin-top:12px;display:none}',
    'html.k4r-open,html.k4r-open body{overflow:hidden!important}'
  ].join('');

  function field(k, label, input, err) {
    return '<div class="k4r-f" data-k="' + k + '"><label for="k4r-' + k + '">' + label + '</label>' + input
      + '<div class="k4r-err">' + err + '</div></div>';
  }

  var FORM = '<form id="k4r-f" novalidate>'
    + field('name', 'الاسم', '<input id="k4r-name" autocomplete="name">', 'اكتب اسمك')
    + field('phone', 'رقم الموبايل', '<input id="k4r-phone" inputmode="tel" autocomplete="tel" placeholder="01xxxxxxxxx">', 'اكتب رقم موبايل صحيح (11 رقم)')
    + field('address', 'العنوان بالتفصيل', '<textarea id="k4r-address" autocomplete="street-address"></textarea>', 'اكتب العنوان بالتفصيل')
    + field('order', 'رقم الأوردر', '<input id="k4r-order" inputmode="numeric" placeholder="#123456789">', 'اكتب رقم الأوردر')
    + '<input class="k4r-hp" id="k4r-website" tabindex="-1" autocomplete="off">'
    + '<div class="k4r-fee">⚠️ مصاريف الاسترجاع <b>' + FEE + ' جنيه</b> (مصاريف الشحن)<br>هيتم خصمها من حساب الأوردر بتاعك.</div>'
    + '<button class="k4r-go" id="k4r-go" type="submit">تأكيد الاسترجاع</button>'
    + '<div class="k4r-msg" id="k4r-msg"></div></form>';

  var root = null;
  function q(id) { return document.getElementById(id); }
  function toAscii(s) { return String(s || '').replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 0x660; }); }

  function close() {
    if (root) { root.remove(); root = null; }
    document.documentElement.classList.remove('k4r-open');
    if (wanted()) history.replaceState(null, '', location.pathname + location.search.replace(/([?&])return\b[^&]*&?/i, '$1').replace(/[?&]$/, ''));
  }

  function open() {
    if (root) return;
    if (!q('k4r-css')) { var st = document.createElement('style'); st.id = 'k4r-css'; st.textContent = CSS; document.head.appendChild(st); }
    root = document.createElement('div');
    root.id = 'k4r';
    root.innerHTML = '<div class="k4r-wrap"><div class="k4r-top"><div class="k4r-logo">499<span>K</span></div>'
      + '<button class="k4r-x" type="button" aria-label="إغلاق">✕</button></div>'
      + '<h1>طلب استرجاع أوردر</h1><div class="k4r-card" id="k4r-box">' + FORM + '</div></div>';
    document.body.appendChild(root);
    document.documentElement.classList.add('k4r-open');
    root.querySelector('.k4r-x').onclick = close;
    var go = q('k4r-go');
    // Pasted numbers often carry spaces/dashes/+20/# — keep digits only so they read right.
    ['k4r-phone', 'k4r-order'].forEach(function (id) {
      var el = q(id);
      el.addEventListener('input', function () {
        var v = toAscii(el.value).replace(/\D/g, '');
        if (id === 'k4r-phone') { if (v.indexOf('20') === 0 && v.length === 12) v = v.slice(1); v = v.slice(0, 11); }
        if (el.value !== v) el.value = v;
      });
    });
    q('k4r-f').onsubmit = function (e) {
      e.preventDefault();
      var v = { name: q('k4r-name').value.trim(), phone: toAscii(q('k4r-phone').value).replace(/\D/g, ''),
        address: q('k4r-address').value.trim(), order: toAscii(q('k4r-order').value).replace(/\D/g, '') };
      var bad = { name: v.name.length < 2, phone: !/^01\d{9}$/.test(v.phone), address: v.address.length < 5, order: v.order.length < 3 };
      var any = false;
      root.querySelectorAll('.k4r-f').forEach(function (el) { var b = bad[el.getAttribute('data-k')]; el.classList.toggle('k4r-bad', b); any = any || b; });
      if (any) return;
      go.disabled = true; go.textContent = 'جاري الإرسال…'; q('k4r-msg').style.display = 'none';
      v.agree = true; v.website = q('k4r-website').value;
      fetch(BASE + '/return/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(r.status === 429 ? 'many' : 'x'); }); })
        .then(function () {
          q('k4r-box').innerHTML = '<div class="k4r-done"><div class="k4r-ok">✅</div><h2>تم استلام طلب الاسترجاع</h2>'
            + '<p>هنتواصل معاك على واتساب قريب لترتيب استلام الأوردر.<br>مصاريف الاسترجاع ' + FEE + ' جنيه (مصاريف الشحن) هتتخصم من حساب الأوردر.</p>'
            + '<button class="k4r-back" type="button">رجوع للمتجر</button></div>';
          root.querySelector('.k4r-back').onclick = close;
        })
        .catch(function (err) {
          q('k4r-msg').textContent = err.message === 'many' ? 'اتبعت طلبات كتير — جرّب تاني بعد شوية.' : 'حصلت مشكلة في الإرسال، جرّب تاني.';
          q('k4r-msg').style.display = 'block'; go.disabled = false; go.textContent = 'تأكيد الاسترجاع';
        });
    };
  }

  var START = wanted(); // the store's router may drop the hash after load
  function check() { if (wanted() || START) { START = false; open(); } }
  window.addEventListener('hashchange', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
  // Ecwid's own router may rewrite the URL after load; check again shortly.
  setTimeout(check, 1200);
})();
