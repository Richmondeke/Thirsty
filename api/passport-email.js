/**
 * /api/passport-email — emails a guest their Thirsty Passport.
 * POST { token, img?, mode: 'auto' | 'resend' }
 *  - token: the passport's private claim token (proof of the passport; the email always goes to the
 *    address on the ticket, never to one the caller supplies)
 *  - img:   optional public URL of the rendered passport PNG in our Supabase "passports" bucket
 * Sends via Mailchimp: updates the contact's passport merge fields, then re-adds the tag
 * "Passport Ready", which starts the "Your Thirsty Passport" Customer Journey.
 */
const SB_URL = 'https://qnzszxukvugigprimlwi.supabase.co';
const SB_ANON = 'sb_publishable_syk64tdKksD56BZDt7FmZA_0KgZ581e';
const IMG_PREFIX = `${SB_URL}/storage/v1/object/public/passports/`;
const TAG = process.env.MAILCHIMP_PASSPORT_TAG || 'Passport Ready';
const FIELDS = [
  { tag: 'PASSNAME', name: 'Passport name' },
  { tag: 'PASSCODE', name: 'Passport entry code' },
  { tag: 'PASSLINK', name: 'Passport link' },
  { tag: 'PASSIMG', name: 'Passport image' },
  { tag: 'PASSTYPE', name: 'Passport ticket type' },
];
let fieldsReady = false;

const mask = (e) => e.replace(/^(.{2})[^@]*@/, '$1***@');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const token = String(body.token || '');
  const mode = body.mode === 'resend' ? 'resend' : 'auto';
  const img = typeof body.img === 'string' && body.img.startsWith(IMG_PREFIX) && body.img.length < 250 && /^[\w\-./:%]+$/.test(body.img) ? body.img : '';
  if (!/^[A-Za-z0-9]{30,64}$/.test(token)) return res.status(400).json({ ok: false, error: 'bad_token' });

  const apiKey = process.env.key || process.env.MAILCHIMP_API_KEY;
  const listId = process.env.MAILCHIMP_LIST_ID;
  if (!apiKey || !listId) return res.status(200).json({ ok: false, error: 'not_configured' });

  // 1. Supabase: confirm the passport, get the ticket's email, mark it emailed (rate limited there)
  let info;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/tn_server_passport_mail`, {
      method: 'POST',
      headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: process.env.TN_SERVER_KEY || '', p_token: token, p_mode: mode }),
    });
    if (!r.ok) { console.error('passport-email rpc', r.status, await r.text()); return res.status(200).json({ ok: false, error: 'setup' }); }
    info = await r.json();
  } catch (e) { console.error('passport-email rpc exception', e); return res.status(200).json({ ok: false, error: 'rpc' }); }
  if (!info || !info.ok) return res.status(200).json({ ok: false, error: (info && info.error) || 'not_found' });

  const email = info.email;
  const base = 'https://thirstynalia.com/passport';
  const link = info.passports > 1 && info.order_ref
    ? `${base}?email=${encodeURIComponent(email)}&ref=${encodeURIComponent(info.order_ref)}`
    : `${base}?claim=${token}`;

  // 2. Mailchimp
  const dc = apiKey.split('-').pop();
  const headers = { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`x:${apiKey}`).toString('base64')}` };
  const api = `https://${dc}.api.mailchimp.com/3.0/lists/${listId}`;
  try {
    if (!fieldsReady) {
      const have = await fetch(`${api}/merge-fields?count=100&fields=merge_fields.tag`, { headers }).then((r) => r.json());
      const tags = new Set(((have && have.merge_fields) || []).map((f) => f.tag));
      for (const f of FIELDS) {
        if (tags.has(f.tag)) continue;
        const c = await fetch(`${api}/merge-fields`, { method: 'POST', headers, body: JSON.stringify({ tag: f.tag, name: f.name, type: 'text', required: false, public: false, options: { size: 255 } }) });
        if (!c.ok) console.error('merge field create', f.tag, await c.text());
      }
      fieldsReady = true;
    }
    const crypto = await import('crypto');
    const memberUrl = `${api}/members/${crypto.createHash('md5').update(email).digest('hex')}`;
    const merge = {
      PASSNAME: String(info.name || '').slice(0, 60), PASSCODE: String(info.code || ''), PASSLINK: link,
      PASSIMG: img, PASSTYPE: String(info.verified === false ? 'TO BE VERIFIED AT THE DOOR' : info.ticket_type || 'TICKET').slice(0, 80),
    };
    const first = String(info.buyer_name || info.name || '').trim().split(/\s+/)[0] || '';
    const existing = await fetch(`${memberUrl}?fields=status,merge_fields.FNAME`, { headers });
    const ex = existing.ok ? await existing.json() : null;
    if (!ex || !ex.merge_fields || !ex.merge_fields.FNAME) merge.FNAME = first;
    const up = await fetch(memberUrl, { method: 'PUT', headers, body: JSON.stringify({ email_address: email, status_if_new: 'subscribed', merge_fields: merge }) });
    const member = await up.json();
    if (!up.ok) { console.error('passport-email upsert', member); return res.status(200).json({ ok: false, error: 'mailchimp', to: mask(email) }); }
    if (member.status !== 'subscribed') {
      console.warn(`passport-email: ${mask(email)} is ${member.status} in Mailchimp; journey can't send`);
      return res.status(200).json({ ok: false, error: 'unsubscribed', to: mask(email) });
    }
    // re-add the tag so the journey starts again for each new passport
    await fetch(`${memberUrl}/tags`, { method: 'POST', headers, body: JSON.stringify({ tags: [{ name: TAG, status: 'inactive' }] }) });
    await sleep(1200);
    const t = await fetch(`${memberUrl}/tags`, { method: 'POST', headers, body: JSON.stringify({ tags: [{ name: TAG, status: 'active' }, { name: 'THIRSTYNALIA-2026', status: 'active' }] }) });
    if (!t.ok) { console.error('passport-email tag', await t.text()); return res.status(200).json({ ok: false, error: 'tag', to: mask(email) }); }
    console.log(`passport-email queued for ${mask(email)} (${info.code}, ${mode})`);
    return res.status(200).json({ ok: true, to: mask(email) });
  } catch (e) {
    console.error('passport-email exception', e);
    return res.status(200).json({ ok: false, error: 'exception' });
  }
}
