// Pure helpers for the "track your order" page: which Ecwid orders belong to a
// phone number, and what to tell the customer about each one. No deps.

import { ecwidPhones, phoneKeys } from './phones.js';

// The order's status on Ecwid → what the customer sees.
export function statusOf(o) {
  const pay = String(o.paymentStatus || '');
  const ful = String(o.fulfillmentStatus || '');
  if (/CANCELLED/.test(pay) || ful === 'WILL_NOT_DELIVER') return { key: 'cancelled', text: 'الأوردر اتلغى', icon: '✖️' };
  if (ful === 'RETURNED') return { key: 'returned', text: 'الأوردر مرتجع', icon: '↩️' };
  if (ful === 'DELIVERED') return { key: 'delivered', text: 'الأوردر اتسلّم', icon: '✅' };
  if (ful === 'SHIPPED' || ful === 'OUT_FOR_DELIVERY') return { key: 'shipped', text: 'الأوردر اتشحن وفي الطريق ليك', icon: '🚚' };
  if (ful === 'READY_FOR_PICKUP') return { key: 'shipped', text: 'الأوردر جاهز ومستني المندوب', icon: '📦' };
  if (ful === 'PROCESSING') return { key: 'processing', text: 'الأوردر اتأكد وجاري تجهيزه', icon: '📦' };
  return { key: 'received', text: 'استلمنا الأوردر وهنأكده معاك قريب', icon: '⏳' };
}

// Step number for the progress bar: 1 received, 2 processing, 3 shipped, 4 delivered.
const STEP = { received: 1, processing: 2, shipped: 3, delivered: 4 };

function carrierOf(o) {
  const note = String(o.privateAdminNotes || '');
  const tn = String(o.trackingNumber || o.shipments?.[0]?.trackingNumber || '').trim();
  if (/مندوب خاص/.test(note)) return { name: 'مندوب خاص', tracking: '' };
  if (/QP/i.test(note)) return { name: 'QP Express', tracking: '' };
  if (/بوسطة/.test(note) || tn) return { name: 'بوسطة', tracking: tn };
  return null;
}

const firstName = (o) => String(o.shippingPerson?.name || o.billingPerson?.name || '').trim().split(/\s+/)[0] || '';

// Orders for this phone, newest first, as the customer may see them
// (no address, no full name, no phone).
export function ordersForPhone(orders, phone) {
  const want = [...phoneKeys(phone)][0];
  if (!want) return [];
  return orders
    .filter((o) => ecwidPhones(o).has(want))
    .sort((a, b) => (b.createTimestamp || 0) - (a.createTimestamp || 0))
    .slice(0, 5)
    .map((o) => {
      const s = statusOf(o);
      const c = carrierOf(o);
      return {
        number: String(o.orderNumber || o.id),
        date: new Date((o.createTimestamp || 0) * 1000).toLocaleDateString('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }),
        name: firstName(o),
        items: (o.items || []).map((i) => ({
          name: String(i.name || '').replace(/\s*-\s*499K Sneakers\s*$/i, ''),
          size: (i.selectedOptions || []).map((x) => x.value).filter(Boolean).join(' / '),
          qty: i.quantity || 1,
          img: i.imageUrl || i.smallThumbnailUrl || '',
        })),
        total: Number(o.total) || 0,
        status: s.text, icon: s.icon, key: s.key, step: STEP[s.key] || 0,
        carrier: c && (s.key === 'shipped' || s.key === 'delivered') ? c : null,
      };
    });
}
