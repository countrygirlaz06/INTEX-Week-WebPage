// CSRF protection for every form that changes data while logged in (and for log in itself).
//
// A random token lives in the session. Each form includes it as a hidden field, and the
// server compares it on POST. The token is created lazily (only when a view asks for it),
// so anonymous visitors who never see a form do not get a session row in the database.
const crypto = require('node:crypto');

function tokenFor(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  return req.session.csrf;
}

function attach(req, res, next) {
  res.locals.csrfToken = () => tokenFor(req);
  next();
}

function verify(req, res, next) {
  const sent = Buffer.from(String(req.body?._csrf || ''));
  const expected = Buffer.from(String(req.session?.csrf || ''));
  if (!expected.length || sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return res.status(403).render('error', {
      title: 'Please try again',
      message: 'Your session expired or the form could not be verified. Go back, refresh the page, and try again.',
    });
  }
  return next();
}

module.exports = { attach, verify };
