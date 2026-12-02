// Read-only: which Mailchimp audience the site writes to (no settings changes from the public web).
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const apiKey = process.env.key || process.env.MAILCHIMP_API_KEY;
  const listId = process.env.MAILCHIMP_LIST_ID;
  if (!apiKey || !listId) return res.status(200).json({ configured: false });
  const dc = apiKey.split('-').pop();
  try {
    const r = await fetch(`https://${dc}.api.mailchimp.com/3.0/lists/${listId}?fields=id,name,stats.member_count`, {
      headers: { Authorization: `Basic ${Buffer.from(`anystring:${apiKey}`).toString('base64')}` },
    });
    const d = await r.json();
    return res.status(200).json({ configured: true, id: d.id, name: d.name, members: d.stats?.member_count ?? null });
  } catch (e) {
    return res.status(200).json({ configured: true, error: 'lookup_failed' });
  }
}
