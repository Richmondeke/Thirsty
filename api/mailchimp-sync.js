// Bulk sync is disabled: it could be triggered by anyone. RSVPs sync individually via /api/mailchimp-subscribe.
export default function handler(req, res) {
  return res.status(410).json({ error: 'Bulk sync disabled. RSVPs sync to Mailchimp automatically.' });
}
