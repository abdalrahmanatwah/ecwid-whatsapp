/* 499K — "how to pay with valU" guide on the store (499k.org/#valu).
 * Step-by-step with screenshots served from the Render service. */
(function () {
  'use strict';
  if (window.__k499Valu) return;
  window.__k499Valu = true;
  var IMG = 'https://ecwid-whatsapp.onrender.com/social-proof/guide/';

  function wanted() { return /^#\/?valu\b/i.test(location.hash) || /[?&]valu\b/i.test(location.search); }

  var STEPS = [
    { t: 'أكّد الأوردر على السايت', d: 'اختار الشوز والمقاس، وكمّل الأوردر عادي على السايت.' },
    { t: 'أكّد الأوردر على الواتساب مع بوسطة', d: 'شركة بوسطة هتبعتلك رسالة على الواتساب علشان تأكّد معاهم الأوردر.' },
    { t: 'يوم الاستلام هيوصلك لينك الدفع', d: 'يوم التوصيل، بوسطة هتبعتلك على الواتساب <b>لينك الدفع الأونلاين</b> ومعاه <b>رقم المندوب</b>.' },
    { t: 'عاين الشوز وبعدين ادفع', d: 'لما المندوب يوصل، عاين الشوز واتأكد من المقاس. بعدها افتح اللينك اللي بوسطة بعتته على الواتساب، واختار <b>Valu</b> من طرق الدفع، ودوس <b>Pay</b>.', img: 'valu-1.jpg' },
    { t: 'اكتب رقم موبايلك', d: 'اكتب رقم الموبايل المسجّل بيه في valU. لو حابب تدفع مقدم، اكتبه في خانة <b>Down Payment</b> (لحد 80% من التمن).', img: 'valu-2.jpg' },
    { t: 'اختار مدة التقسيط', d: 'هتلاقي كل الأنظمة من شهر لحد 60 شهر، والقسط الشهري تحت كل مدة. اختار اللي يناسبك.', img: 'valu-3.jpg' },
    { t: 'أكّد الدفع', d: 'دوس <b>Confirm</b>، وهيوصلك SMS فيه كود (OTP) اكتبه علشان تكمّل الدفع. وكده الأوردر اتدفع ✅', img: 'valu-4.jpg' }
  ];

  var CSS = [
    '#k4v{position:fixed;inset:0;z-index:2147483000;background:#f5f5f5;overflow-y:auto;overflow-x:hidden;direction:rtl;font-family:Cairo,system-ui,sans-serif;color:#111}',
    '#k4v *{box-sizing:border-box;font-family:inherit}',
    '#k4v .v-wrap{max-width:560px;margin:0 auto;padding:22px 16px 60px}',
    '#k4v .v-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}',
    '#k4v .v-logo{font-size:28px;font-weight:800;letter-spacing:-.5px}#k4v .v-logo span{color:#e03131}',
    '#k4v .v-x{background:#fff;border:1px solid #ddd;border-radius:999px;width:40px;height:40px;font-size:20px;line-height:1;cursor:pointer;color:#111}',
    '#k4v h1{font-size:24px;text-align:center;margin:6px 0 6px;font-weight:800}',
    '#k4v h1 em{font-style:normal;color:#00b2a9}',
    '#k4v .v-sub{text-align:center;color:#555;margin:0 0 20px;line-height:1.8}',
    '#k4v .v-step{background:#fff;border-radius:18px;padding:18px;box-shadow:0 2px 14px rgba(0,0,0,.06);margin-bottom:14px}',
    '#k4v .v-h{display:flex;gap:12px;align-items:center}',
    '#k4v .v-n{flex:none;width:36px;height:36px;border-radius:999px;background:#00b2a9;color:#fff;font-weight:800;font-size:18px;display:flex;align-items:center;justify-content:center}',
    '#k4v .v-t{font-weight:800;font-size:18px}',
    '#k4v .v-d{color:#333;line-height:1.9;margin:10px 0 0;font-size:16px}',
    '#k4v .v-img{display:block;width:100%;max-width:320px;margin:14px auto 0;border-radius:16px;border:1px solid #e9ecef;box-shadow:0 4px 18px rgba(0,0,0,.08)}',
    '#k4v .v-note{background:#e6fcf5;border:1.5px solid #96f2d7;border-radius:14px;padding:14px 16px;line-height:1.8;font-size:15px}',
    'html.k4v-open,html.k4v-open body{overflow:hidden!important}'
  ].join('');

  var root = null;
  function close() {
    if (root) { root.remove(); root = null; }
    document.documentElement.classList.remove('k4v-open');
    if (wanted()) history.replaceState(null, '', location.pathname + location.search.replace(/([?&])valu\b[^&]*&?/i, '$1').replace(/[?&]$/, ''));
  }
  function open() {
    if (root) return;
    if (!document.getElementById('k4v-css')) { var st = document.createElement('style'); st.id = 'k4v-css'; st.textContent = CSS; document.head.appendChild(st); }
    root = document.createElement('div');
    root.id = 'k4v';
    root.innerHTML = '<div class="v-wrap"><div class="v-top"><div class="v-logo">499<span>K</span></div>'
      + '<button class="v-x" type="button" aria-label="إغلاق">✕</button></div>'
      + '<h1>إزاي تقسّط أوردرك مع <em>valU</em></h1>'
      + '<p class="v-sub">قسّط تمن الشوز لحد 60 شهر في ' + STEPS.length + ' خطوات بسيطة</p>'
      + STEPS.map(function (s, i) {
        return '<div class="v-step"><div class="v-h"><div class="v-n">' + (i + 1) + '</div><div class="v-t">' + s.t + '</div></div>'
          + '<p class="v-d">' + s.d + '</p>' + (s.img ? '<img class="v-img" loading="lazy" src="' + IMG + s.img + '" alt="">' : '') + '</div>';
      }).join('')
      + '<div class="v-note">💡 لازم يكون عندك حساب valU مفعّل. وفيه رسوم خدمة بسيطة من بوسطة على الدفع الأونلاين (حوالي 1.5%). والأقساط اللي بتظهر تقريبية وممكن تختلف شوية.</div>'
      + '</div>';
    document.body.appendChild(root);
    document.documentElement.classList.add('k4v-open');
    root.querySelector('.v-x').onclick = close;
  }

  var START = wanted();
  function check() { if (wanted() || START) { START = false; open(); } }
  window.addEventListener('hashchange', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
  setTimeout(check, 1200);
})();
