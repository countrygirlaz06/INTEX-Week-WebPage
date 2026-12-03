const { withTransaction } = require('./db');

const replyLimits = { subject: 160, body: 2200 };
const validReplyKey = (value) => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(value);
const validRecipient = (value) => typeof value === 'string' && /^[^\s@<>,;:"()\\]+@[^\s@<>,;:"()\\]+\.[^\s@<>,;:"()\\]+$/.test(value);

function readReply(values) {
  const subject = typeof values.subject === 'string' ? values.subject.trim() : '';
  const body = typeof values.body === 'string' ? values.body.trim() : '';
  let error = '';
  if (!subject || subject.length > replyLimits.subject || /[\x00-\x1f\x7f]/.test(subject)) {
    error = `Enter a one-line subject of up to ${replyLimits.subject} characters.`;
  } else if (!body || body.length > replyLimits.body || body.includes('\0')) {
    error = `Enter a message of up to ${replyLimits.body.toLocaleString('en')} characters.`;
  }
  return { subject, body, error };
}

// The inquiry row serializes simultaneous submissions and protects the recipient check.
// Commit the claim before sending, so a repeat POST cannot resend after a transport error or restart.
async function claimReply(pool, req, id, key, recipient) {
  return withTransaction(pool, async (client) => {
    const { rows: [inquiry] } = await client.query(
      'SELECT email, consent_to_contact FROM srca.inquiries WHERE inquiry_id = $1 FOR UPDATE', [id]);
    if (!inquiry) return 'missing';
    if (!inquiry.consent_to_contact || !validRecipient(inquiry.email)) return 'unavailable';
    if (recipient !== inquiry.email) return 'changed';
    const detail = JSON.stringify({ inquiry_id: id, reply_key: key });
    const duplicate = await client.query(
      "SELECT 1 FROM srca.audit_log WHERE action = 'inquiry_reply_requested' AND detail @> $1::jsonb LIMIT 1", [detail]);
    if (duplicate.rowCount) return 'duplicate';
    await client.query(
      `INSERT INTO srca.audit_log (actor_user_id, action, detail, ip) VALUES ($1, 'inquiry_reply_requested', $2, $3)`,
      [req.user.user_id, detail, req.ip || null]);
    return 'claimed';
  });
}

module.exports = { claimReply, readReply, replyLimits, validReplyKey, validRecipient };
