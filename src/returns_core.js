// Pure helpers for the return form (validation + owner message), no deps.

export const RETURN_FEE = Number(process.env.RETURN_FEE || 350);

// Arabic-Indic / Persian digits → ASCII, keep digits only.
export const digits = (s) => String(s || '')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
  .replace(/\D/g, '');
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
export const last8 = (s) => digits(s).slice(-8);

export function validate(body) {
  const name = clean(body?.name, 80);
  const phone = digits(body?.phone).slice(0, 15);
  const address = clean(body?.address, 300);
  const order = digits(body?.order).slice(0, 15);
  const errors = [];
  if (name.length < 2) errors.push('name');
  if (!/^(01\d{9}|201\d{9}|1\d{9})$/.test(phone)) errors.push('phone');
  if (address.length < 5) errors.push('address');
  if (order.length < 3) errors.push('order');
  return { ok: !errors.length, errors, data: { name, phone, address, order } };
}

export function ownerMessage(r) {
  const lines = [
    '↩️ طلب استرجاع جديد',
    `الاسم: ${r.name}`,
    `الموبايل: ${r.phone}`,
    `العنوان: ${r.address}`,
    `رقم الأوردر: #${r.order}`,
  ];
  if (r.lookup?.found) {
    if (r.lookup.items?.length) lines.push(`المنتجات: ${r.lookup.items.join(' + ')}`);
    if (r.lookup.total) lines.push(`قيمة الأوردر: ${r.lookup.total} ج → يرجع للعميل ${Math.max(0, r.lookup.total - RETURN_FEE)} ج بعد خصم ${RETURN_FEE}`);
    if (!r.lookup.phoneMatch) lines.push('⚠️ رقم الموبايل مش زي اللي في الأوردر على Ecwid');
  } else {
    lines.push('⚠️ رقم الأوردر مش موجود على Ecwid — راجعه مع العميل');
  }
  lines.push(`العميل وافق على خصم مصاريف الاسترجاع ${RETURN_FEE} ج.`);
  return lines.join('\n');
}
