// Email replies staff send to someone who filled in the inquiry form, from the Inquiry CRM.
// This file checks the reply and makes sure each reply is sent only once.
const { withTransaction } = require('./db');

// Longest subject and message allowed, in characters.
const replyLimits = { subject: 160, body: 2200 };
// Each reply form carries a random id (a UUID like "3f2a...-...") so a double-click or a
// resubmitted form can be recognised as the same reply. True when the value looks like one.
const validReplyKey = (value) => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(value);
// True for a single plain email address. Commas, semicolons, brackets and the like are refused so
// one field can't be used to send to several people or to sneak in extra email headers.
const validRecipient = (value) => typeof value === 'string' && /^[^\s@<>,;:"()\\]+@[^\s@<>,;:"()\\]+\.[^\s@<>,;:"()\\]+$/.test(value);

// Reads the subject and message from the form and checks them. Returns { subject, body, error },
// where error is '' when everything is fine. The subject must be one line (no control characters).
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
//
// Returns one word the route acts on:
//   'missing'      no such inquiry
//   'unavailable'  they didn't agree to be contacted, or the saved email isn't usable
//   'changed'      the inquiry's email changed since the reply form was opened
//   'duplicate'    this reply (same reply key) was already sent
//   'claimed'      OK to send: the claim is recorded in the audit log
async function claimReply(pool, req, id, key, recipient) {
  return withTransaction(pool, async (client) => {
    const { rows: [inquiry] } = await client.query(
      'SELECT email, consent_to_contact FROM srca.inquiries WHERE inquiry_id = $1 FOR UPDATE', [id]);
    if (!inquiry) return 'missing';
    if (!inquiry.consent_to_contact || !validRecipient(inquiry.email)) return 'unavailable';
    if (recipient !== inquiry.email) return 'changed';
    const detail = JSON.stringify({ inquiry_id: id, reply_key: key });
    // "detail @> $1" means "the saved JSON contains these keys and values", i.e. this exact
    // reply was already claimed.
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
