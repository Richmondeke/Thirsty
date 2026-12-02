// Disabled: this was an open email-sending endpoint. Event emails go through Mailchimp (Customer Journey).
export default function handler(req, res) {
  return res.status(410).json({ error: 'Disabled.' });
}
