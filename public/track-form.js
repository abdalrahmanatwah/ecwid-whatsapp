/* 499K — "track your order" on the store itself (499k.org/#track).
 * The customer types their phone number; we show their recent orders and the
 * status each one has on Ecwid (from the Render service /track/lookup). */
(function () {
  'use strict';
  if (window.__k499Track) return;
  window.__k499Track = true;
  var BASE = 'https://ecwid-whatsapp.onrender.com';

  function wanted() { return /^#\/?track\b/i.test(location.hash) || /[?&]track\b/i.test(location.search); }

  var CSS = [
    '#k4t{position:fixed;inset:0;z-index:2147483000;background:#f5f5f5;overflow-y:auto;overflow-x:hidden;direction:rtl;font-family:Cairo,system-ui,sans-serif;color:#111}',
    '#k4t *{box-sizing:border-box;font-family:inherit}',
    '#k4t .t-wrap{max-width:560px;margin:0 auto;padding:22px 16px 60px}',
    '#k4t .t-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}',
    '#k4t .t-logo{font-size:28px;font-weight:800;letter-spacing:-.5px}#k4t .t-logo span{color:#e03131}',
    '#k4t .t-x{background:#fff;border:1px solid #ddd;border-radius:999px;width:40px;height:40px;font-size:20px;line-height:1;cursor:pointer;color:#111}',
    '#k4t h1{font-size:22px;text-align:center;margin:6px 0 20px;font-weight:800}',
    '#k4t .t-card{background:#fff;border-radius:18px;padding:20px 18px;box-shadow:0 2px 14px rgba(0,0,0,.06);margin-bottom:14px}',
    '#k4t label{display:block;font-weight:700;font-size:15px;margin:0 0 6px;text-align:right}',
    '#k4t input{width:100%;font-size:18px;padding:13px 14px;border:1.5px solid #ddd;border-radius:12px;background:#fafafa;color:#111;text-align:right;margin:0}',
    '#k4t #k4t-phone{direction:ltr;text-align:right;letter-spacing:.5px}',
    '#k4t input:focus{outline:none;border-color:#111;background:#fff}',
    '#k4t .t-go{width:100%;margin-top:14px;padding:15px;font-size:18px;font-weight:800;border:0;border-radius:14px;background:#111;color:#fff;cursor:pointer}',
    '#k4t .t-go:disabled{opacity:.5}',
    '#k4t .t-msg{text-align:center;color:#555;margin:8px 0 0;line-height:1.8}#k4t .t-msg.bad{color:#e03131}',
    '#k4t .t-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}',
    '#k4t .t-num{font-weight:800;font-size:17px}#k4t .t-date{color:#777;font-size:14px}',
    '#k4t .t-status{margin:12px 0 4px;padding:12px 14px;border-radius:12px;font-weight:800;font-size:17px;background:#f1f3f5}',
    '#k4t .s-delivered{background:#ebfbee;color:#2b8a3e}#k4t .s-shipped{background:#e7f5ff;color:#1864ab}',
    '#k4t .s-processing{background:#fff4e6;color:#d9480f}#k4t .s-received{background:#f3f0ff;color:#5f3dc4}',
    '#k4t .s-cancelled,#k4t .s-returned{background:#fff5f5;color:#c92a2a}',
    '#k4t .t-steps{display:flex;gap:6px;margin:12px 0 4px}',
    '#k4t .t-steps div{flex:1;text-align:center;font-size:12px;color:#999}',
    '#k4t .t-steps div::before{content:"";display:block;height:6px;border-radius:6px;background:#e9ecef;margin-bottom:6px}',
    '#k4t .t-steps div.on{color:#111;font-weight:700}#k4t .t-steps div.on::before{background:#111}',
    '#k4t .t-item{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid #f1f3f5}',
    '#k4t .t-item img{width:56px;height:56px;object-fit:cover;border-radius:10px;background:#f1f3f5;flex:none}',
    '#k4t .t-item b{display:block;font-size:14px;line-height:1.5}#k4t .t-item span{color:#777;font-size:13px}',
    '#k4t .t-foot{display:flex;justify-content:space-between;margin-top:8px;font-weight:700}',
    '#k4t .t-carrier{margin-top:8px;color:#444;font-size:14px}',
    '#k4t .t-help{text-align:center;color:#555;font-size:14px;margin-top:6px}#k4t .t-help a{color:#111;font-weight:700}',
    'html.k4t-open,html.k4t-open body{overflow:hidden!important}'
  ].join('');

  var root = null;
  function q(s) { return root.querySelector(s); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function toAscii(s) { return String(s || '').replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 0x660; }); }
  function money(n) { return Number(n || 0).toLocaleString('en-US') + ' جنيه'; }

  function close() {
    if (root) { root.remove(); root = null; }
    document.documentElement.classList.remove('k4t-open');
    if (wanted()) history.replaceState(null, '', location.pathname + location.search.replace(/([?&])track\b[^&]*&?/i, '$1').replace(/[?&]$/, ''));
  }

  function orderCard(o) {
    var steps = ['استلمنا الأوردر', 'جاري التجهيز', 'اتشحن', 'اتسلّم'];
    var bar = o.step ? '<div class="t-steps">' + steps.map(function (s, i) { return '<div class="' + (i < o.step ? 'on' : '') + '">' + s + '</div>'; }).join('') + '</div>' : '';
    var items = (o.items || []).map(function (i) {
      return '<div class="t-item">' + (i.img ? '<img src="' + esc(i.img) + '" alt="">' : '') + '<div><b>' + esc(i.name) + '</b><span>'
        + (i.size ? 'مقاس: ' + esc(i.size) : '') + (i.qty > 1 ? ' · ×' + i.qty : '') + '</span></div></div>';
    }).join('');
    var carrier = o.carrier ? '<div class="t-carrier">🚚 شركة الشحن: <b>' + esc(o.carrier.name) + '</b>'
      + (o.carrier.tracking ? ' · رقم الشحنة: <b>' + esc(o.carrier.tracking) + '</b>' : '') + '</div>' : '';
    return '<div class="t-card"><div class="t-head"><div class="t-num">أوردر #' + esc(o.number) + '</div><div class="t-date">' + esc(o.date) + '</div></div>'
      + '<div class="t-status s-' + esc(o.key) + '">' + esc(o.icon) + ' ' + esc(o.status) + '</div>' + bar + carrier + items
      + '<div class="t-foot"><span>الإجمالي</span><span>' + money(o.total) + '</span></div></div>';
  }

  function open() {
    if (root) return;
    if (!document.getElementById('k4t-css')) { var st = document.createElement('style'); st.id = 'k4t-css'; st.textContent = CSS; document.head.appendChild(st); }
    root = document.createElement('div');
    root.id = 'k4t';
    root.innerHTML = '<div class="t-wrap"><div class="t-top"><div class="t-logo">499<span>K</span></div>'
      + '<button class="t-x" type="button" aria-label="إغلاق">✕</button></div>'
      + '<h1>تتبّع الأوردر بتاعك</h1>'
      + '<form class="t-card" id="k4t-f" novalidate><label for="k4t-phone">رقم الموبايل اللي عملت بيه الأوردر</label>'
      + '<input id="k4t-phone" inputmode="tel" autocomplete="tel" placeholder="01xxxxxxxxx">'
      + '<button class="t-go" type="submit">اعرف حالة الأوردر</button><div class="t-msg" id="k4t-msg"></div></form>'
      + '<div id="k4t-res"></div></div>';
    document.body.appendChild(root);
    document.documentElement.classList.add('k4t-open');
    q('.t-x').onclick = close;
    // Pasted numbers often carry spaces/dashes/+20 — keep digits only so they read right.
    var ph = q('#k4t-phone');
    ph.addEventListener('input', function () { var v = toAscii(ph.value).replace(/\D/g, ''); if (v.indexOf('20') === 0 && v.length === 12) v = v.slice(1); if (ph.value !== v) ph.value = v.slice(0, 11); });
    q('#k4t-f').onsubmit = function (e) {
      e.preventDefault();
      var phone = toAscii(q('#k4t-phone').value).replace(/\D/g, '');
      var msg = q('#k4t-msg'), go = q('.t-go'), res = q('#k4t-res');
      msg.className = 't-msg'; msg.textContent = ''; res.innerHTML = '';
      if (!/^(20)?01\d{9}$/.test(phone)) { msg.className = 't-msg bad'; msg.textContent = 'اكتب رقم موبايل صحيح (11 رقم)'; return; }
      go.disabled = true; go.textContent = 'بندوّر…';
      fetch(BASE + '/track/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: phone }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(r.status === 429 ? 'many' : 'x'); return j; }); })
        .then(function (j) {
          if (!j.orders.length) {
            msg.textContent = 'مش لاقيين أوردرات على الرقم ده في آخر شهرين. اتأكد إنه نفس الرقم اللي عملت بيه الأوردر، أو كلّمنا على واتساب.';
            return;
          }
          var hi = j.orders[0].name ? 'أهلاً ' + esc(j.orders[0].name) + ' 👋' : '';
          res.innerHTML = (hi ? '<p class="t-msg" style="margin-bottom:12px">' + hi + '</p>' : '') + j.orders.map(orderCard).join('')
            + '<p class="t-help">عندك سؤال؟ كلّمنا على واتساب · عايز ترجّع أوردر؟ <a href="#return">طلب استرجاع</a></p>';
        })
        .catch(function (err) {
          msg.className = 't-msg bad';
          msg.textContent = err.message === 'many' ? 'جرّبت كتير — استنى شوية وجرّب تاني.' : 'حصلت مشكلة، جرّب تاني بعد شوية.';
        })
        .then(function () { go.disabled = false; go.textContent = 'اعرف حالة الأوردر'; });
    };
    root.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href="#return"]');
      if (a) { e.preventDefault(); close(); location.hash = 'return'; }
    });
    setTimeout(function () { try { q('#k4t-phone').focus(); } catch (e) {} }, 50);
  }

  var START = wanted();
  function check() { if (wanted() || START) { START = false; open(); } }
  window.addEventListener('hashchange', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
  setTimeout(check, 1200);
})();
