/* 499K — "how to pay" guides on the store, one page per payment method:
 *   499k.org/#valu  · #visa  · #cash  · #instapay   (or ?valu, ?visa, …)
 * Screenshots are served from the Render service. */
(function () {
  'use strict';
  if (window.__k499PayGuides) return;
  window.__k499PayGuides = true;
  var IMG = 'https://ecwid-whatsapp.onrender.com/social-proof/guide/';

  var S1 = { t: 'أكّد الأوردر على السايت', d: 'اختار الشوز والمقاس، وكمّل الأوردر عادي على السايت.' };
  var S2 = { t: 'أكّد الأوردر على الواتساب مع بوسطة', d: 'شركة بوسطة هتبعتلك رسالة على الواتساب علشان تأكّد معاهم الأوردر.' };
  var S3_LINK = { t: 'يوم الاستلام هيوصلك لينك الدفع', d: 'يوم التوصيل، بوسطة هتبعتلك على الواتساب <b>لينك الدفع الأونلاين</b> ومعاه <b>رقم المندوب</b>.' };
  var S3_COURIER = { t: 'يوم الاستلام هيوصلك رقم المندوب', d: 'يوم التوصيل، بوسطة هتبعتلك على الواتساب <b>رقم المندوب</b> علشان تتابع معاه.' };
  var FEE_NOTE = 'فيه رسوم خدمة بسيطة من بوسطة على الدفع الأونلاين (حوالي 1.5%).';

  var GUIDES = {
    valu: {
      tab: 'valU', color: '#00b2a9',
      title: 'إزاي تقسّط أوردرك مع <em>valU</em>',
      sub: 'قسّط تمن الشوز لحد 60 شهر',
      steps: [S1, S2, S3_LINK,
        { t: 'عاين الشوز وبعدين ادفع', d: 'لما المندوب يوصل، عاين الشوز واتأكد من المقاس. بعدها افتح اللينك اللي بوسطة بعتته على الواتساب، واختار <b>Valu</b> من طرق الدفع، ودوس <b>Pay</b>.', img: 'valu-1.jpg' },
        { t: 'اكتب رقم موبايلك', d: 'اكتب رقم الموبايل المسجّل بيه في valU. لو حابب تدفع مقدم، اكتبه في خانة <b>Down Payment</b> (لحد 80% من التمن).', img: 'valu-2.jpg' },
        { t: 'اختار مدة التقسيط', d: 'هتلاقي كل الأنظمة من شهر لحد 60 شهر، والقسط الشهري تحت كل مدة. اختار اللي يناسبك.', img: 'valu-3.jpg' },
        { t: 'أكّد الدفع', d: 'دوس <b>Confirm</b>، وهيوصلك SMS فيه كود (OTP) اكتبه علشان تكمّل الدفع. وكده الأوردر اتدفع ✅', img: 'valu-4.jpg' }],
      note: '💡 لازم يكون عندك حساب valU مفعّل. ' + FEE_NOTE + ' والأقساط اللي بتظهر تقريبية وممكن تختلف شوية.'
    },
    visa: {
      tab: 'فيزا', color: '#1a1f71',
      title: 'إزاي تدفع بـ<em>الفيزا / الكريدت كارد</em>',
      sub: 'ادفع بالكارت بعد ما تعاين الشوز',
      steps: [S1, S2, S3_LINK,
        { t: 'عاين الشوز وبعدين ادفع', d: 'لما المندوب يوصل، عاين الشوز واتأكد من المقاس. بعدها افتح اللينك اللي بوسطة بعتته على الواتساب، واختار <b>Debit/credit card</b> من طرق الدفع، ودوس <b>Pay</b>.', img: 'valu-1.jpg' },
        { t: 'اكتب بيانات الكارت', d: 'اكتب رقم الكارت وتاريخ الانتهاء والـ CVV (الـ 3 أرقام اللي ورا الكارت).' },
        { t: 'أكّد الدفع', d: 'هيوصلك من البنك SMS فيه كود (OTP) اكتبه علشان تكمّل الدفع. وكده الأوردر اتدفع ✅' }],
      note: '💡 ' + FEE_NOTE + ' وتقدر تدفع بأي كارت فيزا أو ماستركارد أو ميزة.'
    },
    cash: {
      tab: 'كاش', color: '#2b8a3e',
      title: 'الدفع <em>كاش</em> مع المندوب',
      sub: 'ادفع كاش وإنت مستلم، بعد ما تعاين الشوز',
      steps: [S1, S2, S3_COURIER,
        { t: 'عاين الشوز وادفع للمندوب', d: 'لما المندوب يوصل، عاين الشوز واتأكد من المقاس، وبعدها ادفع تمن الأوردر <b>كاش للمندوب</b>. وكده الأوردر اتدفع ✅' }],
      note: '💡 جهّز المبلغ بالظبط لو تقدر، علشان المندوب ممكن ما يكونش معاه فكّة.'
    },
    instapay: {
      tab: 'InstaPay', color: '#6f2c91',
      title: 'الدفع بـ<em>InstaPay</em>',
      sub: 'حوّل للمندوب بإنستاباي بعد ما تعاين الشوز',
      steps: [S1, S2, S3_COURIER,
        { t: 'عاين الشوز', d: 'لما المندوب يوصل، عاين الشوز واتأكد من المقاس.' },
        { t: 'خد رقم التحويل من المندوب', d: 'المندوب هيديك <b>رقم التحويل على InstaPay</b>.' },
        { t: 'حوّل المبلغ ووريه للمندوب', d: 'حوّل تمن الأوردر من أبلكيشن InstaPay على الرقم ده، ووري المندوب رسالة إن التحويل تم. وكده الأوردر اتدفع ✅' }],
      note: '💡 اتأكد من الاسم اللي بيظهرلك في InstaPay قبل ما تأكّد التحويل.'
    }
  };
  var ORDER = ['cash', 'instapay', 'visa', 'valu'];

  function which() {
    var m = location.hash.match(/^#\/?(valu|visa|cash|instapay)\b/i) || location.search.match(/[?&](valu|visa|cash|instapay)\b/i);
    return m ? m[1].toLowerCase() : null;
  }

  var CSS = [
    '#k4v{position:fixed;inset:0;z-index:2147483000;background:#f5f5f5;overflow-y:auto;overflow-x:hidden;direction:rtl;font-family:Cairo,system-ui,sans-serif;color:#111}',
    '#k4v *{box-sizing:border-box;font-family:inherit}',
    '#k4v .v-wrap{max-width:560px;margin:0 auto;padding:22px 16px 60px}',
    '#k4v .v-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}',
    '#k4v .v-logo{font-size:28px;font-weight:800;letter-spacing:-.5px}#k4v .v-logo span{color:#e03131}',
    '#k4v .v-x{background:#fff;border:1px solid #ddd;border-radius:999px;width:40px;height:40px;font-size:20px;line-height:1;cursor:pointer;color:#111}',
    '#k4v .v-tabs{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:6px 0 16px}',
    '#k4v .v-tabs a{padding:8px 14px;border-radius:999px;background:#fff;border:1px solid #e3e3e3;color:#333;text-decoration:none;font-weight:700;font-size:14px}',
    '#k4v .v-tabs a.on{background:#111;border-color:#111;color:#fff}',
    '#k4v h1{font-size:24px;text-align:center;margin:6px 0 6px;font-weight:800}',
    '#k4v h1 em{font-style:normal;color:var(--k4v-c)}',
    '#k4v .v-sub{text-align:center;color:#555;margin:0 0 20px;line-height:1.8}',
    '#k4v .v-step{background:#fff;border-radius:18px;padding:18px;box-shadow:0 2px 14px rgba(0,0,0,.06);margin-bottom:14px}',
    '#k4v .v-h{display:flex;gap:12px;align-items:center}',
    '#k4v .v-n{flex:none;width:36px;height:36px;border-radius:999px;background:var(--k4v-c);color:#fff;font-weight:800;font-size:18px;display:flex;align-items:center;justify-content:center}',
    '#k4v .v-t{font-weight:800;font-size:18px}',
    '#k4v .v-d{color:#333;line-height:1.9;margin:10px 0 0;font-size:16px}',
    '#k4v .v-img{display:block;width:100%;max-width:320px;margin:14px auto 0;border-radius:16px;border:1px solid #e9ecef;box-shadow:0 4px 18px rgba(0,0,0,.08)}',
    '#k4v .v-note{background:#f8f9fa;border:1.5px solid #dee2e6;border-radius:14px;padding:14px 16px;line-height:1.8;font-size:15px}',
    'html.k4v-open,html.k4v-open body{overflow:hidden!important}'
  ].join('');

  var root = null, cur = null;
  function close() {
    cur = null;
    if (root) { root.remove(); root = null; }
    document.documentElement.classList.remove('k4v-open');
    if (which()) history.replaceState(null, '', location.pathname + location.search.replace(/([?&])(valu|visa|cash|instapay)\b[^&]*&?/i, '$1').replace(/[?&]$/, ''));
  }
  function render(key) {
    var g = GUIDES[key];
    root.style.setProperty('--k4v-c', g.color);
    root.innerHTML = '<div class="v-wrap"><div class="v-top"><div class="v-logo">499<span>K</span></div>'
      + '<button class="v-x" type="button" aria-label="إغلاق">✕</button></div>'
      + '<div class="v-tabs">' + ORDER.map(function (k) { return '<a href="#' + k + '" class="' + (k === key ? 'on' : '') + '">' + GUIDES[k].tab + '</a>'; }).join('') + '</div>'
      + '<h1>' + g.title + '</h1><p class="v-sub">' + g.sub + ' — في ' + g.steps.length + ' خطوات بسيطة</p>'
      + g.steps.map(function (s, i) {
        return '<div class="v-step"><div class="v-h"><div class="v-n">' + (i + 1) + '</div><div class="v-t">' + s.t + '</div></div>'
          + '<p class="v-d">' + s.d + '</p>' + (s.img ? '<img class="v-img" loading="lazy" src="' + IMG + s.img + '" alt="">' : '') + '</div>';
      }).join('')
      + '<div class="v-note">' + g.note + '</div></div>';
    root.querySelector('.v-x').onclick = close;
    root.scrollTop = 0;
  }
  function open(key) {
    if (!document.getElementById('k4v-css')) { var st = document.createElement('style'); st.id = 'k4v-css'; st.textContent = CSS; document.head.appendChild(st); }
    if (!root) {
      root = document.createElement('div');
      root.id = 'k4v';
      document.body.appendChild(root);
      document.documentElement.classList.add('k4v-open');
    }
    if (cur !== key) { cur = key; render(key); }
  }

  var START = which(); // the store's router may drop the hash after load
  function check() { var k = which() || START; START = null; if (k) open(k); }
  window.addEventListener('hashchange', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
  setTimeout(check, 1200);
})();
