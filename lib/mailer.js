// Email sending (invitations, password resets, and any other notices built here).
//
// Three ways to send, picked from the environment:
//   1. Amazon SES API (production): set SES_REGION (e.g. ap-southeast-2) and MAIL_FROM, a sender on a domain
//      verified in SES. No password is stored: the AWS SDK signs requests with the server's IAM role
//      (src-elasticbeanstalk-ec2-role needs ses:SendEmail / ses:SendRawEmail on the domain identity).
//   2. SMTP: set SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS (any provider, including SES SMTP credentials).
//   3. Neither: nothing is sent. In development the whole message is printed to the console so you can click
//      the link; in production only the recipient and subject are logged, never the body, because bodies
//      hold temporary passwords and one-time links.
const nodemailer = require('nodemailer');

const FROM = () => process.env.MAIL_FROM || 'Solomon Rise & Care <no-reply@example.org>';
const SITE = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
const isProduction = () => process.env.NODE_ENV === 'production';

let transport;
function getTransport() {
  if (transport !== undefined) return transport;
  const sesRegion = (process.env.SES_REGION || '').trim();
  if (sesRegion) {
    const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
    transport = nodemailer.createTransport({ SES: { sesClient: new SESv2Client({ region: sesRegion }), SendEmailCommand } });
  } else if (process.env.SMTP_HOST) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } else {
    transport = null;
  }
  return transport;
}

// Shows "do***@example.org" in logs instead of the full address.
const maskEmail = (to) => String(to).replace(/^(.{0,2})[^@]*/, '$1***');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One shared, table-based layout (email clients ignore most modern CSS).
function layout({ preheader, title, bodyHtml, buttonLabel, buttonUrl, footnote }) {
  return `<!doctype html><html><body style="margin:0;background:#f3efe2;font-family:Georgia,'Times New Roman',serif;color:#1f3a2e">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3efe2;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e1d9c3">
<tr><td style="background:#1d4a42;padding:22px 32px;color:#f7f1de;font-size:20px;letter-spacing:.3px">Solomon Rise &amp; Care Association</td></tr>
<tr><td style="padding:34px 32px 8px;font-size:16px;line-height:1.6">
<h1 style="margin:0 0 14px;font-size:24px;color:#1d4a42">${esc(title)}</h1>${bodyHtml}</td></tr>
<tr><td align="center" style="padding:10px 32px 26px"><a href="${esc(buttonUrl)}" style="display:inline-block;background:#1d4a42;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 30px;border-radius:999px;font-family:Arial,sans-serif">${esc(buttonLabel)}</a></td></tr>
<tr><td style="padding:0 32px 26px;font-size:13px;line-height:1.5;color:#5b6b61;font-family:Arial,sans-serif">${footnote}<br><br>If the button does not work, copy this address into your browser:<br><span style="word-break:break-all;color:#1d4a42">${esc(buttonUrl)}</span></td></tr>
<tr><td style="background:#f3f7f1;padding:16px 32px;font-size:12px;color:#5b6b61;font-family:Arial,sans-serif">Solomon Rise &amp; Care Association &middot; Unit F, Ace Compound, Kukum Highway, Honiara, Solomon Islands<br>Registered under CT 134 of 2026, Charitable Trust Act<br>SR&amp;C staff will never ask you for your password by phone or email.</td></tr>
</table></td></tr></table></body></html>`;
}

function buildInvite({ firstName, email, roleLabel, tempPassword, link, hours }) {
  const first = String(firstName);
  const bodyHtml = `<p>Hello ${esc(first)},</p>
<p>The Solomon Rise &amp; Care team has created a <strong>${esc(roleLabel)}</strong> account for you. Use the details below to sign in, then choose a new password of your own.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="background:#f3f7f1;border-radius:8px;margin:14px 0;width:100%"><tr><td style="padding:16px 20px;font-family:Arial,sans-serif;font-size:15px;line-height:1.8">
Email: <strong>${esc(email)}</strong><br>Temporary password: <strong style="font-family:'Courier New',monospace;font-size:17px;letter-spacing:.5px">${esc(tempPassword)}</strong></td></tr></table>
<p>The temporary password only works once. After you sign in, you will be asked to set a stronger password right away.</p>`;
  const footnote = `This link expires in ${hours} hours and can be used once. If you were not expecting this invitation, you can ignore this email and no account will be activated.`;
  const text = `Hello ${first},\n\nSolomon Rise & Care has created a ${roleLabel} account for you.\n\nEmail: ${email}\nTemporary password: ${tempPassword}\n\nSet your own password here (expires in ${hours} hours): ${link}\n\nIf you were not expecting this, ignore this email.`;
  return {
    subject: 'Your Solomon Rise & Care account is ready',
    text,
    html: layout({ preheader: 'Your temporary password and a link to set a new one.', title: 'Your account is ready', bodyHtml, buttonLabel: 'Set Your Password', buttonUrl: link, footnote }),
  };
}

function buildReset({ firstName, link }) {
  const first = String(firstName);
  const bodyHtml = `<p>Hello ${esc(first)},</p><p>We received a request to reset the password for your Solomon Rise &amp; Care account. Choose a new one using the button below.</p>`;
  const footnote = 'This link expires in 1 hour and can be used once. If you did not ask for this, ignore this email; your password stays the same.';
  return {
    subject: 'Reset your Solomon Rise & Care password',
    text: `Hello ${first},\n\nReset your password (expires in 1 hour): ${link}\n\nIf you did not request this, ignore this email.`,
    html: layout({ preheader: 'Reset your password.', title: 'Reset your password', bodyHtml, buttonLabel: 'Choose a New Password', buttonUrl: link, footnote }),
  };
}

async function send(to, message) {
  const t = getTransport();
  if (!t) {
    if (isProduction()) {
      console.warn(`Email not sent (no SES_REGION or SMTP_HOST configured): "${message.subject}" to ${maskEmail(to)}`);
    } else {
      console.log(`
--- EMAIL (not configured, printed instead) ---
To: ${to}
Subject: ${message.subject}

${message.text}
---
`);
    }
    return { delivered: false };
  }
  await t.sendMail({ from: FROM(), to, subject: message.subject, text: message.text, html: message.html });
  return { delivered: true };
}

const setPasswordLink = (token) => `${SITE()}/account/set-password?token=${encodeURIComponent(token)}`;
const resetLink = (token) => `${SITE()}/account/reset-password?token=${encodeURIComponent(token)}`;

module.exports = { buildInvite, buildReset, send, setPasswordLink, resetLink };
