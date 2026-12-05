// Customer return request form (public): GET /return shows the form,
// POST /return/submit saves the request and alerts the owner on WhatsApp.
// The customer sees that returns cost 400 EGP, taken off the order amount,
// before the confirm button. Requests are kept in /var/data/returns.json and
// listed (behind login) at /dashboard/returns.

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getOrder } from './ecwid.js';
import { notifyMerchant } from './notify.js';

const FILE = process.env.RETURNS_FILE || '/var/data/returns.json';
import { RETURN_FEE, validate, ownerMessage, last8 } from './returns_core.js';

const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const save = (list) => {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(list.slice(-1000), null, 1)); }
  catch (e) { console.warn('[returns] save failed:', e.message); }
};

// Simple per-IP limit: 5 submissions per hour.
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 5;
}

async function lookup(orderNo, phone) {
  try {
    const o = await getOrder(orderNo);
    const p = o?.shippingPerson?.phone || o?.billingPerson?.phone || '';
    return {
      found: true,
      phoneMatch: !!p && last8(p) === last8(phone),
      total: Number(o.total) || 0,
      items: (o.items || []).map((i) => `${i.name}${(i.selectedOptions || []).length ? ' (' + i.selectedOptions.map((x) => x.value).join(', ') + ')' : ''}${i.quantity > 1 ? ' ×' + i.quantity : ''}`),
    };
  } catch { return { found: false }; }
}

export const returnsRouter = express.Router();

returnsRouter.get('/', (_req, res) => res.type('html').send(RETURN_HTML));

// The form also runs on the store domain (499k.org/#return), so allow cross-origin posts.
function cors(req, res, next) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}
returnsRouter.options('/submit', cors);
returnsRouter.post('/submit', cors, express.json({ limit: '20kb' }), async (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  if (limited(ip)) return res.status(429).json({ ok: false, error: 'too_many' });
  if (req.body?.website) return res.json({ ok: true }); // honeypot
  const v = validate(req.body);
  if (!v.ok) return res.status(400).json({ ok: false, errors: v.errors });
  if (req.body?.agree !== true) return res.status(400).json({ ok: false, errors: ['agree'] });
  const r = { id: Date.now().toString(36), at: new Date().toISOString(), ...v.data, fee: RETURN_FEE };
  r.lookup = await lookup(r.order, r.phone);
  const list = load(); list.push(r); save(list);
  notifyMerchant(ownerMessage(r)).catch(() => {});
  res.json({ ok: true, ref: r.id.toUpperCase() });
});

// Owner view (mounted behind requireAuth).
export const returnsDashboardRouter = express.Router();
returnsDashboardRouter.get('/', (_req, res) => res.json(load().slice().reverse()));

export const RETURN_HTML = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>499K — طلب استرجاع</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}
html,body{margin:0;overflow-x:hidden;background:#f5f5f5;color:#111;font-family:Cairo,system-ui,sans-serif}
.wrap{max-width:520px;margin:0 auto;padding:28px 16px 60px}
.logo{font-size:30px;font-weight:800;text-align:center;letter-spacing:-.5px}
.logo span{color:#e03131}
h1{font-size:22px;text-align:center;margin:6px 0 22px}
.card{background:#fff;border-radius:18px;padding:22px 18px;box-shadow:0 2px 14px rgba(0,0,0,.06)}
label{display:block;font-weight:600;font-size:15px;margin:14px 0 6px}
label:first-child{margin-top:0}
input,textarea{width:100%;font:inherit;font-size:16px;padding:12px 14px;border:1.5px solid #ddd;border-radius:12px;background:#fafafa;color:#111}
input:focus,textarea:focus{outline:none;border-color:#111;background:#fff}
textarea{min-height:84px;resize:vertical}
#phone,#order{direction:ltr;text-align:right}
.err{color:#e03131;font-size:13px;margin-top:4px;display:none}
.bad .err{display:block}.bad input,.bad textarea{border-color:#e03131}
.fee{margin:20px 0 4px;padding:16px;border-radius:14px;background:#fff4e6;border:1.5px solid #ffc078;font-size:16px;line-height:1.7}
.fee b{font-size:20px;color:#d9480f}
.agree{display:flex;gap:10px;align-items:flex-start;margin-top:14px;font-size:15px;font-weight:600;cursor:pointer}
.agree input{width:22px;height:22px;flex:none;margin-top:3px;accent-color:#111}
button{width:100%;margin-top:18px;padding:16px;font:inherit;font-size:18px;font-weight:700;border:0;border-radius:14px;background:#111;color:#fff;cursor:pointer}
button:disabled{opacity:.4;cursor:not-allowed}
.done{text-align:center;padding:10px 0}
.done .ok{font-size:54px}
.done h2{margin:6px 0}
.done p{color:#555;line-height:1.8}
.hp{position:absolute;top:0;right:0;width:1px!important;height:1px;padding:0!important;border:0!important;opacity:0;pointer-events:none}
.msg{color:#e03131;text-align:center;margin-top:12px;display:none}
</style>
</head>
<body>
<div class="wrap">
  <div class="logo">499<span>K</span></div>
  <h1>طلب استرجاع أوردر</h1>
  <div class="card" id="box">
    <form id="f" novalidate>
      <div class="f" data-k="name"><label for="name">الاسم</label><input id="name" autocomplete="name" required><div class="err">اكتب اسمك</div></div>
      <div class="f" data-k="phone"><label for="phone">رقم الموبايل</label><input id="phone" inputmode="tel" autocomplete="tel" placeholder="01xxxxxxxxx" required><div class="err">اكتب رقم موبايل صحيح (11 رقم)</div></div>
      <div class="f" data-k="address"><label for="address">العنوان بالتفصيل</label><textarea id="address" autocomplete="street-address" required></textarea><div class="err">اكتب العنوان بالتفصيل</div></div>
      <div class="f" data-k="order"><label for="order">رقم الأوردر</label><input id="order" inputmode="numeric" placeholder="#123456789" required><div class="err">اكتب رقم الأوردر</div></div>
      <input class="hp" id="website" tabindex="-1" autocomplete="off">
      <div class="fee">⚠️ مصاريف الاسترجاع <b>400 جنيه</b> (مصاريف الشحن)<br>هيتم خصمها من حساب الأوردر بتاعك.</div>
      <button id="go" type="submit">تأكيد الاسترجاع</button>
      <div class="msg" id="msg"></div>
    </form>
  </div>
</div>
<script>
const $ = (s) => document.querySelector(s);
const go = $('#go');
['phone', 'order'].forEach((id) => { const el = $('#' + id); el.addEventListener('input', () => { let v = toAscii(el.value).replace(/\D/g, ''); if (id === 'phone') { if (v.startsWith('20') && v.length === 12) v = v.slice(1); v = v.slice(0, 11); } if (el.value !== v) el.value = v; }); });
const toAscii = (s) => s.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660);
function check() {
  const v = { name: $('#name').value.trim(), phone: toAscii($('#phone').value).replace(/\D/g, ''), address: $('#address').value.trim(), order: toAscii($('#order').value).replace(/\D/g, '') };
  const bad = { name: v.name.length < 2, phone: !/^01\d{9}$/.test(v.phone), address: v.address.length < 5, order: v.order.length < 3 };
  document.querySelectorAll('.f').forEach((el) => el.classList.toggle('bad', bad[el.dataset.k]));
  return Object.values(bad).some(Boolean) ? null : v;
}
$('#f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = check(); if (!v) return;
  go.disabled = true; go.textContent = 'جاري الإرسال…'; $('#msg').style.display = 'none';
  try {
    const r = await fetch(location.pathname.replace(/\/$/, '') + '/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, agree: true, website: $('#website').value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(r.status === 429 ? 'many' : 'x');
    $('#box').innerHTML = '<div class="done"><div class="ok">✅</div><h2>تم استلام طلب الاسترجاع</h2><p>هنتواصل معاك على واتساب قريب لترتيب استلام الأوردر.<br>مصاريف الاسترجاع 400 جنيه (مصاريف الشحن) هتتخصم من حساب الأوردر.</p></div>';
  } catch (err) {
    $('#msg').textContent = err.message === 'many' ? 'اتبعت طلبات كتير — جرّب تاني بعد شوية.' : 'حصلت مشكلة في الإرسال، جرّب تاني.';
    $('#msg').style.display = 'block'; go.disabled = false; go.textContent = 'تأكيد الاسترجاع';
  }
});
</script>
</body>
</html>`;
