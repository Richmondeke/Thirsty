/**
 * POST /api/paystack-webhook — Paystack calls this after every charge (set it in Paystack: Settings → API Keys & Webhooks).
 * Backup for buyers who pay but close the page before returning. Signature-checked; re-verifies with Paystack before issuing tickets.
 */
import crypto from 'node:crypto';
import { confirmReference, safeEqual } from './_tickets.js';

const readRaw = (req) => new Promise((resolve, reject) => {
  if (typeof req.body === 'string') return resolve(req.body);
  if (Buffer.isBuffer(req.body)) return resolve(req.body.toString('utf8'));
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); req.on('error', reject);
});

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const raw = await readRaw(req);
  const sig = String(req.headers['x-paystack-signature'] || '');
  const expected = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY || '').update(raw).digest('hex');
  if (!sig || !safeEqual(sig, expected)) return res.status(401).end();
  let evt = {}; try { evt = JSON.parse(raw); } catch { return res.status(400).end(); }
  if (evt.event === 'charge.success' && evt.data && /^TN[A-Z0-9]{8}$/.test(evt.data.reference || '')) {
    try { const r = await confirmReference(evt.data.reference); console.log('webhook', evt.data.reference, r.paid ? 'issued' : r.state); }
    catch (e) { console.error('webhook error', e); return res.status(500).end(); }
  }
  return res.status(200).end();
}
