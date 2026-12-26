/**
 * GET /api/paystack-report?key=<PAYSTACK_REPORT_KEY>
 * Read-only reconciliation: pulls every SUCCESSFUL Paystack transaction for THIRSTYNALIA
 * (references TNxxxxxxxx) straight from Paystack and totals them. Changes nothing.
 */
import { paystack, safeEqual } from './_tickets.js';

export default async function handler(req, res) {
  const key = String((req.query && req.query.key) || '');
  if (!process.env.PAYSTACK_REPORT_KEY || !key || !safeEqual(key, process.env.PAYSTACK_REPORT_KEY)) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'no-store');
  const from = String(req.query.from || '2026-12-01');
  const tx = []; let page = 1, pages = 1, err = null;
  while (page <= pages && page <= 60) {
    const r = await paystack(`/transaction?status=success&perPage=100&page=${page}&from=${encodeURIComponent(from)}`);
    if (!r.ok) { err = r.message || `HTTP ${r.status}`; break; }
    (r.data || []).forEach((t) => tx.push(t));
    // paystack() returns only `data`; read page count from a second field-less call is not possible, so stop on short page
    if (!r.data || r.data.length < 100) break;
    page++; pages = page;
  }
  const ours = tx.filter((t) => /^TN[A-Z0-9]{8}$/.test(String(t.reference || '')));
  const sum = (a, f) => a.reduce((n, t) => n + Number(f(t) || 0), 0);
  const byDay = {};
  ours.forEach((t) => { const d = String(t.paid_at || t.created_at || '').slice(0, 10); const b = byDay[d] || (byDay[d] = { count: 0, naira: 0 }); b.count++; b.naira += Number(t.amount) / 100; });
  const byChannel = {};
  ours.forEach((t) => { const c = t.channel || 'unknown'; const b = byChannel[c] || (byChannel[c] = { count: 0, naira: 0 }); b.count++; b.naira += Number(t.amount) / 100; });
  return res.status(200).json({
    error: err,
    from,
    paystack_success_all: { count: tx.length, naira: sum(tx, (t) => t.amount) / 100 },
    thirstynalia: {
      count: ours.length,
      amount_charged_naira: sum(ours, (t) => t.amount) / 100,
      requested_amount_naira: sum(ours, (t) => t.requested_amount ?? t.amount) / 100,
      paystack_fees_naira: sum(ours, (t) => t.fees) / 100,
      net_after_fees_naira: (sum(ours, (t) => t.amount) - sum(ours, (t) => t.fees)) / 100,
      test_100_naira_txns: ours.filter((t) => Number(t.amount) === 10000).length,
      by_day: byDay, by_channel: byChannel,
    },
    other_references_sample: tx.filter((t) => !ours.includes(t)).slice(0, 10).map((t) => ({ ref: t.reference, naira: t.amount / 100, at: t.paid_at })),
    references: ours.map((t) => [t.reference, t.amount / 100, t.fees / 100, t.paid_at]),
  });
}
