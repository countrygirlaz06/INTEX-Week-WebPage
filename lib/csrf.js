// CSRF protection for every form that changes data while logged in (and for log in itself).
//
// A random token lives in the session. Each form includes it as a hidden field, and the
// server compares it on POST. The token is created lazily (only when a view asks for it),
// so anonymous visitors who never see a form do not get a session row in the database.
const crypto = require('node:crypto');

// Returns this session's token, making a new random one the first time it's needed.
function tokenFor(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  return req.session.csrf;
}

// Middleware for every request: gives views a csrfToken() function to put in their forms.
// It's a function (not the token itself) so the token is only created when a form uses it.
function attach(req, res, next) {
  res.locals.csrfToken = () => tokenFor(req);
  next();
}

// Middleware for POST routes: rejects the request with a 403 page unless the form's _csrf field
// matches the session's token. This stops another website from submitting forms as our user.
function verify(req, res, next) {
  const sent = Buffer.from(String(req.body?._csrf || ''));
  const expected = Buffer.from(String(req.session?.csrf || ''));
  // timingSafeEqual takes the same time however many characters match, so an attacker can't guess
  // the token one character at a time by measuring response times. It needs equal lengths.
  if (!expected.length || sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return res.status(403).render('error', {
      title: 'Please try again',
      message: 'Your session expired or the form could not be verified. Go back, refresh the page, and try again.',
    });
  }
  return next();
}

module.exports = { attach, verify };
