/**
 * /api/mailchimp-subscribe
 * Adds/updates an RSVP in the Mailchimp audience, tags it, and triggers the welcome Customer Journey.
 * Called by the website after every RSVP (fire-and-forget; never blocks the RSVP).
 *
 * Vercel env vars (project "thirsty"):
 *   key or MAILCHIMP_API_KEY   — Mailchimp Marketing API key (format xxxxxxxx-us12)
 *   MAILCHIMP_LIST_ID          — audience ID
 *   MAILCHIMP_JOURNEY_TRIGGER  — optional; defaults to the existing journey 772 / step 2503 trigger
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const email = String(body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 120) return res.status(400).json({ error: 'Valid email is required' });

  const clip = (v, n) => String(v || '').trim().slice(0, n);
  const username = clip(body.username, 60);
  const thirstyId = clip(body.thirstyclub_id, 12);
  const gender = clip(body.gender, 5);
  const city = clip(body.place_of_thirst || body.city, 30);
  const phone = clip(body.phone, 25);
  const kind = body.kind === 'new' ? 'New Passport' : 'Returning Member';

  const apiKey = process.env.key || process.env.MAILCHIMP_API_KEY;
  const listId = process.env.MAILCHIMP_LIST_ID;
  if (!apiKey || !listId) {
    console.warn('Mailchimp not configured on this project (key / MAILCHIMP_LIST_ID)');
    return res.status(200).json({ success: false, skipped: 'not_configured' });
  }

  const dc = apiKey.split('-').pop();
  const auth = `Basic ${Buffer.from(`anystring:${apiKey}`).toString('base64')}`;
  const headers = { 'Content-Type': 'application/json', Authorization: auth };

  try {
    const crypto = await import('crypto');
    const hash = crypto.createHash('md5').update(email).digest('hex');
    const memberUrl = `https://${dc}.api.mailchimp.com/3.0/lists/${listId}/members/${hash}`;

    const upsert = (mergeFields) => fetch(memberUrl, {
      method: 'PUT', headers,
      body: JSON.stringify({ email_address: email, status_if_new: 'subscribed', merge_fields: mergeFields }),
    });
    const base = { FNAME: username, THIRSTYID: thirstyId, GENDER: gender, CITY: city };
    let r = await upsert(phone ? { ...base, PHONE: phone } : base);
    if (!r.ok && phone) r = await upsert(base); // audience may not have a PHONE field
    const member = await r.json();
    if (!r.ok) {
      console.error('Mailchimp upsert error:', member);
      return res.status(200).json({ success: false, error: member.detail || 'upsert_failed' });
    }

    await fetch(`${memberUrl}/tags`, {
      method: 'POST', headers,
      body: JSON.stringify({ tags: [
        { name: 'THIRSTYNALIA-2026', status: 'active' },
        { name: 'Guestlist', status: 'active' },
        { name: kind, status: 'active' },
      ] }),
    }).catch((e) => console.error('Mailchimp tags error:', e));

    // Contacts who unsubscribed / were cleaned can't receive Journey emails — say so and stop.
    const status = member.status;
    if (status && status !== 'subscribed') {
      console.error(`Mailchimp journey skipped for ${email.replace(/^(.{2}).*@/, '$1***@')}: contact status is "${status}"`);
      return res.status(200).json({ success: true, journeyTriggered: false, status });
    }

    // Trigger the welcome Journey. Brand-new contacts can take a while to become visible
    // to the Journey, so retry with back-off (up to ~22s) on "existing emails" errors.
    const trigger = process.env.MAILCHIMP_JOURNEY_TRIGGER || `https://${dc}.api.mailchimp.com/3.0/customer-journeys/journeys/772/steps/2503/actions/trigger`;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let journeyTriggered = false; let lastError = null; let attempts = 0;
    for (const wait of [1500, 2500, 3500, 5000, 6000]) {
      await sleep(wait); attempts++;
      try {
        const t = await fetch(trigger, { method: 'POST', headers, body: JSON.stringify({ email_address: email }) });
        if (t.ok || t.status === 204) { journeyTriggered = true; break; }
        lastError = await t.text();
        if (!/existing emails/i.test(lastError)) break; // paused journey etc.: retrying won't help
      } catch (e) { lastError = String(e); }
    }
    const masked = email.replace(/^(.{2}).*@/, '$1***@');
    if (journeyTriggered) console.log(`Mailchimp journey triggered for ${masked} (attempt ${attempts}, ${status})`);
    else console.error(`Mailchimp journey trigger error for ${masked} after ${attempts} attempts (status ${status}, new=${member.timestamp_signup ? 'n' : '?'}):`, lastError);

    return res.status(200).json({ success: true, journeyTriggered, error: journeyTriggered ? undefined : lastError });
  } catch (err) {
    console.error('mailchimp-subscribe exception:', err);
    return res.status(200).json({ success: false, error: 'exception' });
  }
}
