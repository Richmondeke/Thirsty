/**
 * POST /api/tickets-init  { tier, qty, email, name, phone, test? }
 * Creates a pending order and a Paystack transaction. The amount is computed here from TIERS — never from the browser.
 * Returns { reference, access_code, authorization_url, amount }.
 */
import { sellable, catalogue, testAllowed, MAX_PER_ORDER, EMAIL_RE, newReference, orderRpc, paystack } from './_tickets.js';

export default async function handler(req, res) {
  if (req.method === 'GET') {   // public catalogue for the checkout page
    const test = testAllowed(req.query && req.query.test);
    return res.status(200).json({ public_key: process.env.PAYSTACK_PUBLIC_KEY || '', max: MAX_PER_ORDER,
      tiers: catalogue(test).map(({ id, name, short, price, blurb, seats, sold_out }) => ({ id, name, short, price: sold_out ? null : price, blurb, seats, sold_out: !!sold_out })) });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let b = req.body || {}; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }

  const tier = sellable(testAllowed(b.test)).find((t) => t.id === b.tier);
  const units = Number.parseInt(b.qty, 10);          // number of tiers bought (groups count as one each)
  const email = String(b.email || '').trim().toLowerCase();
  const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const phone = String(b.phone || '').replace(/[^\d+]/g, '').slice(0, 20);
  if (!tier) return res.status(400).json({ error: 'That ticket type is not on sale.' });
  const seats = tier ? tier.seats || 1 : 1; const qty = units * seats;   // tickets issued
  if (!(units >= 1 && qty <= MAX_PER_ORDER)) return res.status(400).json({ error: `Maximum ${MAX_PER_ORDER} tickets per order.` });
  if (!EMAIL_RE.test(email) || email.length > 120) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (name.length < 3 || !/\s/.test(name)) return res.status(400).json({ error: 'Enter your full name.' });
  if (phone.replace(/\D/g, '').length < 10) return res.status(400).json({ error: 'Enter a valid phone number.' });
  if (!process.env.PAYSTACK_SECRET_KEY || !process.env.TN_SERVER_KEY) return res.status(503).json({ error: 'Ticket sales are being set up. Please try again shortly.' });

  const amount_kobo = Math.round(tier.price * 100) * units; const unit_kobo = Math.round(amount_kobo / qty);
  const reference = newReference();
  try {
    const created = await orderRpc('create', { reference, email, name, phone, tier: tier.id, tier_name: tier.name, qty, unit_kobo, amount_kobo });
    if (created.error) throw new Error(created.error);
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'thirstynalia.com';
    const init = await paystack('/transaction/initialize', { method: 'POST', body: JSON.stringify({
      email, amount: amount_kobo, currency: 'NGN', reference,
      callback_url: `https://${host}/tickets?reference=${reference}`,
      metadata: { tier: tier.id, tier_name: tier.name, qty, units, buyer_name: name, phone, event: 'THIRSTYNALIA LAGOS 2026',
        custom_fields: [
          { display_name: 'Event', variable_name: 'event', value: 'THIRSTYNALIA LAGOS 2026 · WED 23 DEC · LA MADISSON, LEKKI' },
          { display_name: 'Tickets', variable_name: 'tickets', value: `${units} × ${tier.name} (${qty} ticket${qty > 1 ? 's' : ''})` },
          { display_name: 'Order ID', variable_name: 'order_id', value: reference },
        ] },
    }) });
    if (!init.ok) { console.error('paystack init failed', init.status, init.message); return res.status(502).json({ error: 'Could not start the payment. Please try again.' }); }
    return res.status(200).json({ reference, access_code: init.data.access_code, authorization_url: init.data.authorization_url, amount: amount_kobo / 100 });
  } catch (e) {
    console.error('tickets-init error', e);
    return res.status(500).json({ error: 'Could not start the payment. Please try again.' });
  }
}
