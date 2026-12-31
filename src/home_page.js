// Home page at the service root: one button per page of the system.
// The page itself holds no secrets; private pages sit behind their own login
// (/go/* redirect to the private sales/partners links only after Basic Auth).
import { Router } from 'express';
import { requireAuth } from './auth.js';
import { pageSlug, extraLinks } from './sales_page.js';

const SALES_SHEET = 'https://docs.google.com/spreadsheets/d/1DW0ggYJKDeSix1mqsMr3Lr5U7xGW4Y6yBzb5hLENbSw/edit';
const STOCK_SHEET = 'https://docs.google.com/spreadsheets/d/15CiP9boGaYXCn590_pk7-v2S5ZCm3-TufRPTQKWblXY/edit';

const GROUPS = [
  ['الأرقام', [
    ['📊', 'المبيعات والأرباح', '/go/sales', 'صفحة المبيعات الشهرية'],
    ['🤝', 'نصيب الشركاء', '/go/partners', 'اللينك اللي بيتبعت للشركاء'],
    ['🚚', 'داشبورد التسليمات', '/dashboard', 'بوسطة وQP ونسبة التسليم'],
    ['💰', 'فلوسي الشخصية', '/dashboard/money', 'البنك وفودافون كاش'],
  ]],
  ['المتجر', [
    ['📸', 'صور العملاء', '/social-proof/admin', 'رفع وحذف صور العملاء'],
    ['↩️', 'طلبات الاسترجاع', '/dashboard/returns', 'اللي العملاء بعتوه من الفورم'],
    ['📝', 'فورم الاسترجاع', '/return', 'زي ما العميل بيشوفه'],
    ['📦', 'تتبّع الأوردر', 'https://499k.org/#track', 'صفحة التتبع على السايت'],
    ['🛍️', 'السايت 499k.org', 'https://499k.org', ''],
    ['⚙️', 'لوحة Ecwid', 'https://my.ecwid.com/store/130784337#orders', 'الأوردرات'],
  ]],
  ['الشيتات والإعلانات', [
    ['📗', 'شيت المبيعات', SALES_SHEET, '499K Sales'],
    ['📘', 'شيت الستوك', STOCK_SHEET, '499K Stock'],
    ['📣', 'Ads Manager', 'https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=942487855007284', ''],
  ]],
];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const HOME_HTML = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>499K — السيستم</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#0d0d0d;color:#f2f2f2}
.w{max-width:760px;margin:0 auto;padding:28px 16px 48px}h1{font-size:26px;margin:0 0 4px}.sub{color:#999;margin:0 0 26px;font-size:14px}
h2{font-size:14px;color:#aaa;font-weight:600;margin:26px 0 10px;letter-spacing:.3px}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
a.b{display:flex;gap:12px;align-items:center;padding:14px;border-radius:14px;background:#1a1a1a;border:1px solid #2a2a2a;color:inherit;text-decoration:none;transition:.15s}
a.b:hover{background:#222;border-color:#444;transform:translateY(-1px)}.i{font-size:24px;width:32px;text-align:center}
.t{font-weight:700;font-size:15px}.d{color:#8a8a8a;font-size:12px;margin-top:2px}
</style></head><body><div class="w"><h1>499K</h1><p class="sub">كل صفحات السيستم في مكان واحد — الصفحات الخاصة هتطلب الباسورد.</p>
${GROUPS.map(([title, items]) => `<h2>${esc(title)}</h2><div class="g">${items.map(([i, t, href, d]) => {
  const ext = /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : '';
  return `<a class="b" href="${esc(href)}"${ext}><span class="i">${i}</span><span><div class="t">${esc(t)}</div>${d ? `<div class="d">${esc(d)}</div>` : ''}</span></a>`;
}).join('')}</div>`).join('')}
</div></body></html>`;

export const homeRouter = Router();
homeRouter.get('/', (_req, res) => res.type('html').set('Cache-Control', 'no-store').send(HOME_HTML));
homeRouter.get('/go/sales', requireAuth, (_req, res) => res.redirect(302, `/s/${pageSlug()}`));
homeRouter.get('/go/partners', requireAuth, (_req, res) => {
  const l = extraLinks()[0];
  return l ? res.redirect(302, `/s/${l.slug}`) : res.status(404).send('مفيش لينك شركاء.');
});
