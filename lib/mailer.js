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

// Settings read from the environment. They're functions, so the value is read each time an
// email is built rather than once at start-up.
const FROM = () => process.env.MAIL_FROM || 'Solomon Rise & Care <no-reply@example.org>';
const SITE = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
const isProduction = () => process.env.NODE_ENV === 'production';

// How email is sent, worked out once on first use: { provider, transport } for SES or SMTP, or
// null when neither is set up. `undefined` means "not worked out yet".
let delivery;
function getDelivery() {
  if (delivery !== undefined) return delivery;
  const sesRegion = (process.env.SES_REGION || '').trim();
  if (sesRegion) {
    // The AWS SDK is only loaded when SES is used.
    const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
    delivery = {
      provider: 'ses',
      transport: nodemailer.createTransport({ SES: { sesClient: new SESv2Client({ region: sesRegion }), SendEmailCommand } }),
    };
  } else if (process.env.SMTP_HOST) {
    delivery = {
      provider: 'smtp',
      transport: nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT) === 465, // port 465 is encrypted from the start; 587 upgrades with STARTTLS
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      }),
    };
  } else {
    delivery = null;
  }
  return delivery;
}

// Shows "do***@example.org" in logs instead of the full address.
const maskEmail = (to) => String(to).replace(/^(.{0,2})[^@]*/, '$1***');

// Makes text safe to put in the email's HTML (names and messages typed by people can't add markup).
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One shared, table-based layout (email clients ignore most modern CSS). The button is optional.
//   preheader  the preview line inboxes show after the subject (hidden in the email itself)
//   title      the heading
//   bodyHtml   the main message (already escaped by the caller)
//   buttonLabel / buttonUrl  the optional button; its address is also printed below as a fallback
//   footnote   small print under the message
// Styles are written inline on each tag because many email clients strip <style> blocks.
function layout({ preheader, title, bodyHtml, buttonLabel, buttonUrl, footnote = '' }) {
  const button = buttonUrl
    ? `<tr><td align="center" style="padding:10px 32px 26px"><a href="${esc(buttonUrl)}" style="display:inline-block;background:#1d4a42;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 30px;border-radius:999px;font-family:Arial,sans-serif">${esc(buttonLabel)}</a></td></tr>`
    : '';
  const fallback = buttonUrl
    ? `${footnote ? '<br><br>' : ''}If the button does not work, copy this address into your browser:<br><span style="word-break:break-all;color:#1d4a42">${esc(buttonUrl)}</span>`
    : '';
  const notes = footnote || fallback
    ? `<tr><td style="padding:0 32px 26px;font-size:13px;line-height:1.5;color:#5b6b61;font-family:Arial,sans-serif">${footnote}${fallback}</td></tr>`
    : '<tr><td style="padding:0 0 18px"></td></tr>';
  return `<!doctype html><html><body style="margin:0;background:#f3efe2;font-family:Georgia,'Times New Roman',serif;color:#1f3a2e">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3efe2;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e1d9c3">
<tr><td style="background:#1d4a42;padding:22px 32px;color:#f7f1de;font-size:20px;letter-spacing:.3px">Solomon Rise &amp; Care Association</td></tr>
<tr><td style="padding:34px 32px 8px;font-size:16px;line-height:1.6">
<h1 style="margin:0 0 14px;font-size:24px;color:#1d4a42">${esc(title)}</h1>${bodyHtml}</td></tr>
${button}
${notes}
<tr><td style="background:#f3f7f1;padding:16px 32px;font-size:12px;color:#5b6b61;font-family:Arial,sans-serif">Solomon Rise &amp; Care Association &middot; Unit F, Ace Compound, Kukum Highway, Honiara, Solomon Islands<br>Registered under CT 134 of 2026, Charitable Trust Act<br>SR&amp;C staff will never ask you for your password by phone or email.</td></tr>
</table></td></tr></table></body></html>`;
}

// Each build...() function below returns one email as { subject, text, html }. The text version
// is for email apps that don't show HTML. Nothing is sent until it's passed to send() or notify().

// ---------- New account invitation: temporary password and a link to set their own ----------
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

// ---------- Forgotten password: a one-time reset link ----------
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

// ---------- Sign-in code (email MFA) ----------
function buildMfaCode({ firstName, code, minutes }) {
  const first = String(firstName);
  const bodyHtml = `<p>Hello ${esc(first)},</p><p>Use this code to finish signing in to Solomon Rise &amp; Care:</p>
<p style="margin:18px 0;text-align:center"><span style="display:inline-block;background:#f3f7f1;border-radius:8px;padding:14px 26px;font-family:'Courier New',monospace;font-size:32px;font-weight:bold;letter-spacing:8px;color:#1d4a42">${esc(code)}</span></p>`;
  const footnote = `The code expires in ${minutes} minutes and works once. If you did not just try to sign in, someone may know your password: change it now and tell an SR&amp;C admin.`;
  return {
    subject: 'Your Solomon Rise & Care sign-in code', // no code here: subjects show in logs and lock screens
    text: `Hello ${first},\n\nYour Solomon Rise & Care sign-in code is ${code}\n\nIt expires in ${minutes} minutes and works once. If you did not just try to sign in, change your password and tell an SR&C admin.`,
    html: layout({ preheader: `Your sign-in code is ${code}.`, title: 'Your sign-in code', bodyHtml, footnote }),
  };
}

// ---------- Security notice after a password change or reset ----------
function buildPasswordChanged({ firstName, when }) {
  const first = String(firstName);
  const bodyHtml = `<p>Hello ${esc(first)},</p><p>The password for your Solomon Rise &amp; Care account was changed on <strong>${esc(when)}</strong> (Solomon Islands time).</p>
<p>If this was you, there is nothing else to do.</p>`;
  const footnote = 'If you did not change it, reset your password now using the button above and tell an SR&amp;C admin.';
  return {
    subject: 'Your Solomon Rise & Care password was changed',
    text: `Hello ${first},\n\nThe password for your Solomon Rise & Care account was changed on ${when} (Solomon Islands time).\n\nIf this was not you, reset it now: ${SITE()}/account/forgot and tell an SR&C admin.`,
    html: layout({ preheader: 'Your password was changed.', title: 'Your password was changed', bodyHtml, buttonLabel: 'Reset My Password', buttonUrl: `${SITE()}/account/forgot`, footnote }),
  };
}

// ---------- Inquiry: confirmation to the person who wrote in ----------
function buildInquiryReceived({ firstName, typeLabel, bookedCall, contactEmail, responseTime }) {
  const first = String(firstName);
  const reply = responseTime ? ` ${esc(responseTime)}` : ' soon';
  const call = bookedCall
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="background:#f3f7f1;border-radius:8px;margin:14px 0;width:100%"><tr><td style="padding:16px 20px;font-family:Arial,sans-serif;font-size:15px;line-height:1.7">
Your call: <strong>${esc(bookedCall)}</strong> (Solomon Islands time, UTC+11).<br>We will confirm by email how we will call you.</td></tr></table>`
    : '';
  const bodyHtml = `<p>Hello ${esc(first)},</p><p>Thank you for contacting Solomon Rise &amp; Care. We received your inquiry (<strong>${esc(typeLabel)}</strong>), and a member of our team will reply${reply}.</p>${call}
<p>Need to add something or change the call? Just reply to this email or write to <a href="mailto:${esc(contactEmail)}" style="color:#1d4a42">${esc(contactEmail)}</a>.</p>`;
  return {
    subject: bookedCall ? `We received your inquiry. Your call: ${bookedCall}` : 'We received your inquiry',
    text: `Hello ${first},\n\nThank you for contacting Solomon Rise & Care. We received your inquiry (${typeLabel}), and a member of our team will reply${responseTime ? ` ${responseTime}` : ' soon'}.\n`
      + (bookedCall ? `\nYour call: ${bookedCall} (Solomon Islands time, UTC+11). We will confirm by email how we will call you.\n` : '')
      + `\nTo add something or change the call, reply to this email or write to ${contactEmail}.`,
    html: layout({ preheader: 'Thanks for reaching out to SR&C.', title: 'We received your inquiry', bodyHtml,
      footnote: 'You are receiving this because you sent an inquiry on solomonrisecare.org.' }),
  };
}

// ---------- Inquiry: alert to staff (name and type only; the details stay behind the staff login) ----------
function buildStaffInquiryAlert({ contactName, typeLabel, organization, bookedCall, inquiryId }) {
  const link = `${SITE()}/admin/inquiries/${inquiryId}`;
  const bodyHtml = `<p>A new inquiry came in on the website.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="background:#f3f7f1;border-radius:8px;margin:14px 0;width:100%"><tr><td style="padding:16px 20px;font-family:Arial,sans-serif;font-size:15px;line-height:1.8">
From: <strong>${esc(contactName)}</strong>${organization ? ` (${esc(organization)})` : ''}<br>Type: ${esc(typeLabel)}${bookedCall ? `<br>Booked call: <strong>${esc(bookedCall)}</strong>` : ''}</td></tr></table>`;
  return {
    subject: `New inquiry: ${contactName} (${typeLabel})${bookedCall ? ' with a booked call' : ''}`,
    text: `New inquiry from ${contactName}${organization ? ` (${organization})` : ''}\nType: ${typeLabel}\n${bookedCall ? `Booked call: ${bookedCall}\n` : ''}\nOpen it: ${link}`,
    html: layout({ preheader: `New inquiry from ${contactName}.`, title: 'New inquiry', bodyHtml, buttonLabel: 'Open in Inquiry CRM', buttonUrl: link,
      footnote: 'Sign in to see the message and contact details.' }),
  };
}

// ---------- Inquiry: assigned to a staff member ----------
function buildInquiryAssigned({ firstName, contactName, typeLabel, inquiryId }) {
  const link = `${SITE()}/admin/inquiries/${inquiryId}`;
  const bodyHtml = `<p>Hello ${esc(firstName)},</p><p>You are now the owner of the inquiry from <strong>${esc(contactName)}</strong> (${esc(typeLabel)}).</p>`;
  return {
    subject: `Inquiry assigned to you: ${contactName}`,
    text: `Hello ${firstName},\n\nYou are now the owner of the inquiry from ${contactName} (${typeLabel}).\n\nOpen it: ${link}`,
    html: layout({ preheader: `Inquiry from ${contactName} assigned to you.`, title: 'Inquiry assigned to you', bodyHtml, buttonLabel: 'Open Inquiry', buttonUrl: link }),
  };
}

// ---------- Booked call cancelled by staff ----------
function buildCallCancelled({ firstName, when, contactEmail }) {
  const bodyHtml = `<p>Hello ${esc(firstName)},</p><p>We are sorry: we had to cancel your call with Solomon Rise &amp; Care on <strong>${esc(when)}</strong> (Solomon Islands time).</p>
<p>You can choose a new time on our inquiry page, or reply to this email and we will arrange one with you. Your inquiry is still open.</p>`;
  return {
    subject: 'Your call with Solomon Rise & Care was cancelled',
    text: `Hello ${firstName},\n\nWe had to cancel your call with Solomon Rise & Care on ${when} (Solomon Islands time).\n\nChoose a new time at ${SITE()}/inquiry or reply to this email (${contactEmail}). Your inquiry is still open.`,
    html: layout({ preheader: 'We had to cancel your call.', title: 'Your call was cancelled', bodyHtml, buttonLabel: 'Choose a New Time', buttonUrl: `${SITE()}/inquiry` }),
  };
}

// ---------- Gift: thank-you once Stripe confirms payment ----------
function buildGiftThanks({ firstName, amount, monthly, designationLabel, contactEmail }) {
  const where = designationLabel ? ` to <strong>${esc(designationLabel)}</strong>` : '';
  const bodyHtml = `<p>Hello ${esc(firstName)},</p><p>Thank you for your ${monthly ? 'monthly ' : ''}gift of <strong>${esc(amount)}</strong>${where}. Your payment went through.</p>
<p>Your gift helps Solomon Islands families with schooling, clean water and safe homes, and paid local work.${monthly ? ` To change or stop your monthly gift at any time, reply to this email or write to <a href="mailto:${esc(contactEmail)}" style="color:#1d4a42">${esc(contactEmail)}</a>.` : ''}</p>`;
  return {
    subject: `Thank you for your ${monthly ? 'monthly ' : ''}gift of ${amount}`,
    text: `Hello ${firstName},\n\nThank you for your ${monthly ? 'monthly ' : ''}gift of ${amount}${designationLabel ? ` to ${designationLabel}` : ''}. Your payment went through.`
      + `${monthly ? `\n\nTo change or stop your monthly gift, reply to this email or write to ${contactEmail}.` : ''}`,
    html: layout({ preheader: 'Your gift went through. Thank you.', title: 'Thank you for your gift', bodyHtml,
      footnote: 'Stripe processed your payment; SR&amp;C never sees your card details. This is not a tax receipt.' }),
  };
}

// True when SES or SMTP is set up, so pages can say whether an email will really go out.
const configured = () => Boolean(getDelivery());

// Sends one email built by a build...() function. `replyTo` sets where replies go (e.g. the
// staff member). Returns { delivered: true/false, ... }. Unlike notify(), a sending error is
// thrown, for callers that must know (like an invitation the admin is waiting on).
async function send(to, message, { replyTo } = {}) {
  const selected = getDelivery();
  if (!selected) {
    if (isProduction()) {
      console.warn(`Email not sent (no SES_REGION or SMTP_HOST configured): "${message.subject}" to ${maskEmail(to)}`);
    } else {
      console.log(`\n--- EMAIL (not configured, printed instead) ---\nTo: ${to}\nSubject: ${message.subject}\n\n${message.text}\n---\n`);
    }
    return { delivered: false };
  }
  const { provider, transport } = selected;
  // SES returns its message id in `response`, which is kept for tracing delivery problems.
  const info = await transport.sendMail({ from: FROM(), to, replyTo, subject: message.subject, text: message.text, html: message.html });
  return { delivered: true, provider, messageId: provider === 'ses' ? info.response : undefined };
}

// For courtesy emails (confirmations, alerts): never let an email problem break the page the
// visitor is on. Failures are logged without the address or body.
async function notify(to, message, options) {
  if (!to) return { delivered: false };
  try {
    return await send(to, message, options);
  } catch (error) {
    console.error(`Could not send email to ${maskEmail(to)}`, error.code || error.name);
    return { delivered: false };
  }
}

// Full links for the emails, with the one-time token in the address.
const setPasswordLink = (token) => `${SITE()}/account/set-password?token=${encodeURIComponent(token)}`;
const resetLink = (token) => `${SITE()}/account/reset-password?token=${encodeURIComponent(token)}`;

module.exports = {
  buildInvite, buildReset, buildMfaCode, buildPasswordChanged, buildInquiryReceived, buildStaffInquiryAlert,
  buildInquiryAssigned, buildCallCancelled, buildGiftThanks, send, notify, configured, maskEmail, setPasswordLink, resetLink,
};
