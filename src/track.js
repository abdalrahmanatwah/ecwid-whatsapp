// "Track your order" lookup for the store page (499k.org/#track):
// POST /track/lookup {phone} → the customer's recent Ecwid orders and their
// status on Ecwid. Recent orders are cached for 3 minutes.

import express from 'express';
import { searchOrders } from './ecwid.js';
import { ordersForPhone } from './track_core.js';
import { phoneKeys } from './phones.js';

const DAYS = Number(process.env.TRACK_DAYS || 60);
let cache = { at: 0, orders: null, pending: null };

async function recentOrders() {
  if (cache.orders && Date.now() - cache.at < 3 * 60_000) return cache.orders;
  if (!cache.pending) {
    cache.pending = searchOrders(Math.floor(Date.now() / 1000) - DAYS * 86400)
      .then((orders) => { cache = { at: Date.now(), orders, pending: null }; return orders; })
      .catch((e) => { cache.pending = null; throw e; });
  }
  return cache.pending;
}

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > 15;
}

function cors(req, res, next) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

export const trackRouter = express.Router();
trackRouter.options('/lookup', cors);
trackRouter.post('/lookup', cors, express.json({ limit: '5kb' }), async (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  if (limited(ip)) return res.status(429).json({ ok: false, error: 'too_many' });
  const phone = String(req.body?.phone || '');
  if (![...phoneKeys(phone)].length) return res.status(400).json({ ok: false, error: 'phone' });
  try {
    res.json({ ok: true, orders: ordersForPhone(await recentOrders(), phone) });
  } catch (e) {
    console.warn('[track] lookup failed:', e.message);
    res.status(502).json({ ok: false, error: 'busy' });
  }
});
