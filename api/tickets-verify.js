/**
 * GET /api/tickets-verify?reference=TN...
 * Asks Paystack whether the payment succeeded; if so, issues the tickets (idempotent).
 */
import { confirmReference } from './_tickets.js';

export default async function handler(req, res) {
  const reference = String((req.query && req.query.reference) || '').trim();
  if (!/^TN[A-Z0-9]{8}$/.test(reference)) return res.status(400).json({ error: 'Invalid reference' });
  try {
    const r = await confirmReference(reference);
    if (!r.paid) return res.status(200).json({ paid: false, state: r.state });
    const o = r.order;
    return res.status(200).json({ paid: true, reference: o.reference, email: o.email, qty: o.qty, tier_name: o.tier_name, amount: o.amount_kobo / 100, name: o.name });
  } catch (e) {
    console.error('tickets-verify error', reference, e);
    return res.status(500).json({ error: 'Could not confirm yet. Please refresh in a moment.' });
  }
}
