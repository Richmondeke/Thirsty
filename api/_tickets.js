/**
 * Shared helpers for on-site ticket sales (Paystack). Files starting with "_" are not deployed as endpoints.
 *
 * Vercel env vars (project "thirsty"):
 *   PAYSTACK_SECRET_KEY  — live secret key (server only)
 *   PAYSTACK_PUBLIC_KEY  — live public key
 *   TN_SERVER_KEY        — lets these functions create/confirm orders in Supabase (hash in tn_settings)
 *   TN_TEST_CODE         — optional; unlocks the hidden ₦100 TEST tier at /tickets?test=<code>
 */
import crypto from 'node:crypto';

// ---- Ticket tiers: the ONLY place prices live. Amounts in Naira. on_sale:false hides a tier. ----
export const TIERS = [
  // seats = tickets (passports) issued per purchase. Prices in Naira for the whole bundle.
  { id: 'ga-eb', name: 'GENERAL ADMISSION (EARLY BIRD)', short: 'GENERAL ADMISSION · EARLY BIRD', price: 10000, seats: 1, sold_out: true },
  { id: 'vip-eb', name: 'VIP (EARLY BIRD)', short: 'VIP · EARLY BIRD', price: 35000, seats: 1, sold_out: true },
  { id: 'aa-eb', name: 'ALL ACCESS (EARLY BIRD)', short: 'ALL ACCESS · EARLY BIRD', price: 80000, seats: 1, sold_out: true },
  { id: 'ga-t1', name: 'GENERAL ADMISSION (TIER 1)', short: 'GENERAL ADMISSION · TIER 1', price: 15000, seats: 1, blurb: '1 ticket' },
  { id: 'vip-t1', name: 'VIP (TIER 1)', short: 'VIP · TIER 1', price: 50000, seats: 1, blurb: '1 ticket' },
  { id: 'aa-t1', name: 'ALL ACCESS (TIER 1)', short: 'ALL ACCESS · TIER 1', price: 100000, seats: 1, blurb: '1 ticket' },
  { id: 'ga-g3', name: 'GENERAL ADMISSION (GROUP OF 3)', short: 'GENERAL ADMISSION · GROUP OF 3', price: 35000, seats: 3, blurb: '3 tickets · 3 passports' },
  { id: 'vip-g3', name: 'VIP (GROUP OF 3)', short: 'VIP · GROUP OF 3', price: 120000, seats: 3, blurb: '3 tickets · 3 passports' },
  { id: 'aa-g3', name: 'ALL ACCESS (GROUP OF 3)', short: 'ALL ACCESS · GROUP OF 3', price: 250000, seats: 3, blurb: '3 tickets · 3 passports' },
  { id: 'ga-g5', name: 'GENERAL ADMISSION (GROUP OF 5)', short: 'GENERAL ADMISSION · GROUP OF 5', price: 50000, seats: 5, blurb: '5 tickets · 5 passports' },
  { id: 'vip-g5', name: 'VIP (GROUP OF 5)', short: 'VIP · GROUP OF 5', price: 150000, seats: 5, blurb: '5 tickets · 5 passports' },
  { id: 'aa-g5', name: 'ALL ACCESS (GROUP OF 5)', short: 'ALL ACCESS · GROUP OF 5', price: 350000, seats: 5, blurb: '5 tickets · 5 passports' },
];
export const TEST_TIER = { id: 'test', name: 'TEST TICKET (NOT VALID FOR ENTRY)', short: 'TEST ₦100', price: 100, seats: 1, blurb: 'Internal payment test only.' };
export const MAX_PER_ORDER = 10;   // max TICKETS per order (a group of 5 counts as 5)

export const sellable = (includeTest) => [...TIERS.filter((t) => !t.sold_out && Number(t.price) > 0), ...(includeTest ? [TEST_TIER] : [])];
export const catalogue = (includeTest) => [...TIERS, ...(includeTest ? [TEST_TIER] : [])].filter((t) => t.sold_out || Number(t.price) > 0);
// Test tier switched OFF after the live ₦100 test on 12 Dec 2026. Set TEST_ENABLED = true to re-enable for another test.
const TEST_ENABLED = false;
export const testAllowed = (code) => TEST_ENABLED && !!process.env.TN_TEST_CODE && !!code && safeEqual(String(code), process.env.TN_TEST_CODE);
export function safeEqual(a, b) { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const newReference = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const bytes = crypto.randomBytes(8);
  return 'TN' + Array.from(bytes, (b) => A[b % A.length]).join('');   // e.g. TN7XK2P9QA — shown as the Order ID
};

const SB_URL = 'https://qnzszxukvugigprimlwi.supabase.co';
const SB_ANON = 'sb_publishable_syk64tdKksD56BZDt7FmZA_0KgZ581e';
export async function orderRpc(action, order) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/tn_server_order`, {
    method: 'POST', headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_key: process.env.TN_SERVER_KEY || '', p_action: action, p_order: order }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`orders db ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

export async function paystack(path, init = {}) {
  const r = await fetch(`https://api.paystack.co${path}`, {
    ...init, headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.status === true, status: r.status, data: j.data, message: j.message };
}

// Verify with Paystack and, if paid in full, mark the order paid (issues tickets; safe to call repeatedly)
export async function confirmReference(reference) {
  const v = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  if (!v.ok || !v.data) return { paid: false, state: 'unknown', message: v.message };
  const d = v.data;
  if (d.status !== 'success') return { paid: false, state: d.status };            // abandoned, failed, ongoing…
  if (d.currency !== 'NGN') return { paid: false, state: 'bad_currency' };
  // Paystack may add its fee on top when fees are passed to the customer: then `amount` includes the fee and
  // `requested_amount` is the ticket price. Accept if what was requested/paid covers the order total; never less.
  const order = await orderRpc('get', { reference });
  if (order.error) { console.error('confirm: order lookup failed', reference, order); return { paid: false, state: order.error }; }
  const expected = Number(order.amount_kobo); const requested = Number(d.requested_amount ?? d.amount); const charged = Number(d.amount);
  if (!(requested >= expected && charged >= expected)) {
    console.error('confirm: underpaid', reference, { expected, requested, charged, fees: d.fees });
    return { paid: false, state: 'amount_mismatch' };
  }
  const res = await orderRpc('paid', { reference, amount_kobo: expected, paystack_id: d.id, channel: d.channel, paid_at: d.paid_at || d.paidAt });
  if (res.error) { console.error('confirm failed', reference, res); return { paid: false, state: res.error }; }
  return { paid: true, order: res };
}
