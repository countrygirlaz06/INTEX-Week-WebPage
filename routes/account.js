// Log in (with an optional emailed sign-in code), log out, first-time password, forgotten password.
const { Router } = require('express');
const crypto = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const passwords = require('../lib/passwords');
const mailer = require('../lib/mailer');
const { audit } = require('../lib/audit');
const { safeNext } = require('../lib/auth');
const { ROLE_INFO } = require('../lib/roles');
const { needsMfa, mfaRequiredSql } = require('../lib/mfa');
const { withTransaction } = require('../lib/db');
const schedule = require('../lib/schedule');

// After 5 wrong passwords in a row, the account is locked for 15 minutes.
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

// Email sign-in codes (MFA). Who needs one is decided in lib/mfa.js: MFA_EMAIL (off | staff | all)
// is the site-wide switch, then each covered account's mfa_required setting (on unless an admin
// turns it off on Users & Roles). Off by default so a server without working email can't lock
// everyone out. Codes: 6 digits, 10 minutes, single use, stored only as a hash, and
// 5 wrong tries means starting again from the password.
const MFA_MINUTES = 10;
const MFA_MAX_TRIES = 5;
// The stored form of a code. Including the user id means the same 6 digits hash differently per person.
const mfaHash = (userId, code) => passwords.hashToken(`mfa:${userId}:${code}`);

module.exports = function accountRoutes({ pool, auth, csrf }) {
  const router = Router();
  // A rate limit of `max` requests per visitor every 15 minutes, showing "Too many attempts".
  // Each form below gets its own limit (stricter for things that send email).
  const limiter = (max) => rateLimit({
    windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => res.status(429).render('error', { title: 'Too many attempts', message: 'Please wait a few minutes and try again.' }),
  });

  // Without a database (demo mode) there are no accounts, so these pages explain that instead.
  const needDb = (req, res, next) => (pool ? next() : res.status(503).render('error', {
    title: 'Log in is not available', message: 'The database is not configured on this server yet.',
  }));
  router.use(['/login', '/logout', '/account'], needDb);

  // Must match the session cookie's settings, or clearing it on log out won't work.
  const sessionCookieOptions = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' };

  // Replace the session id on every log in (blocks session fixation), then store the user.
  const startSession = (req, userId) => new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      return req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });

  // ---------- Log in ----------
  // The log-in page. Someone already logged in goes straight to their home page.
  router.get('/login', (req, res) => {
    if (req.user) return res.redirect(ROLE_INFO[req.user.role_key]?.home || '/');
    return res.render('login', { page: 'login', title: 'Log in | SR&C', error: '', email: '', next: safeNext(req.query.next, '') });
  });

  // Checking the email and password. Every failure shows the same message, so it never reveals
  // whether an email has an account. Every attempt is written to the audit log.
  router.post('/login', limiter(20), csrf.verify, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const password = String(req.body.password || '');
    const next = safeNext(req.body.next, '');
    const fail = (message) => res.status(401).render('login', { page: 'login', title: 'Log in | SR&C', error: message, email, next });
    const generic = 'That email and password do not match an active account.';

    const { rows } = await pool.query(
      `SELECT u.user_id, u.email, u.first_name, u.password_hash, u.status, u.must_change_password, u.failed_attempts,
              u.locked_until, r.role_key, ${mfaRequiredSql('u')} AS mfa_required
         FROM srca.users u JOIN srca.roles r USING (role_id) WHERE lower(u.email) = $1`,
      [email],
    );
    const account = rows[0];

    // Always run one bcrypt comparison so unknown emails take as long as wrong passwords.
    const matches = await passwords.verify(password.slice(0, 200), account?.password_hash || passwords.DUMMY_HASH);

    if (!account || account.status === 'disabled') {
      await audit(pool, req, 'login_failed', null, { email });
      return fail(generic);
    }
    if (account.locked_until && account.locked_until > new Date()) {
      await audit(pool, req, 'login_blocked_locked', account.user_id);
      return fail(`Too many attempts. Try again in ${LOCK_MINUTES} minutes, or use “Forgot your password?”.`);
    }
    // Wrong password: count it, and lock the account once it reaches MAX_FAILURES.
    if (!matches) {
      const attempts = account.failed_attempts + 1;
      await pool.query(
        `UPDATE srca.users SET failed_attempts = $2::int,
                locked_until = CASE WHEN $2::int >= $3::int THEN now() + make_interval(mins => $4::int) ELSE locked_until END
          WHERE user_id = $1`,
        [account.user_id, attempts, MAX_FAILURES, LOCK_MINUTES],
      );
      await audit(pool, req, 'login_failed', account.user_id, { attempts });
      return fail(generic);
    }

    // Password is right. Accounts covered by MFA_EMAIL, with MFA on, still need the code we email them.
    if (needsMfa(account.role_key, account.mfa_required)) {
      await pool.query('UPDATE srca.users SET failed_attempts = 0, locked_until = NULL WHERE user_id = $1', [account.user_id]);
      if (!(await sendMfaCode(req, account))) {
        return fail('We could not email your sign-in code just now. Try again in a few minutes, or ask an SR&C admin for help.');
      }
      // Fresh session holding only "waiting for a code" (not logged in yet), then ask for the code.
      await new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
      req.session.mfa = { userId: account.user_id, next, tries: 0, startedAt: Date.now() };
      return req.session.save(() => res.redirect(303, '/login/code'));
    }
    return finishLogin(req, res, account, next, {});
  });

  // Everything after a successful sign-in (with or without a code).
  // Clears the failed-attempt count, starts the session, logs it, then goes to the page they
  // wanted (?next=), or to "choose a password" if they're still on a temporary one.
  async function finishLogin(req, res, account, next, detail) {
    await pool.query(
      'UPDATE srca.users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE user_id = $1',
      [account.user_id],
    );
    await startSession(req, account.user_id);
    req.user = { user_id: account.user_id };
    await audit(pool, req, 'login', account.user_id, detail);
    if (account.must_change_password) return res.redirect('/account/change-password');
    return res.redirect(next || ROLE_INFO[account.role_key]?.home || '/');
  }

  // Makes a new code (any older unused one stops working) and emails it. False if it could not be sent.
  async function sendMfaCode(req, account) {
    // A random 6-digit code, e.g. "042917" (padStart keeps leading zeros).
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await withTransaction(pool, async (client) => {
      await client.query(`UPDATE srca.auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'mfa' AND used_at IS NULL`, [account.user_id]);
      await client.query(
        `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'mfa', $2, now() + make_interval(mins => $3))`,
        [account.user_id, mfaHash(account.user_id, code), MFA_MINUTES],
      );
    });
    try {
      const { delivered } = await mailer.send(account.email, mailer.buildMfaCode({ firstName: account.first_name, code, minutes: MFA_MINUTES }));
      // Without email (development only) the code is printed in the server console instead.
      if (!delivered && process.env.NODE_ENV === 'production') return false;
    } catch (error) {
      console.error('Could not send sign-in code', error.code || error.name);
      return false;
    }
    await audit(pool, req, 'mfa_code_sent', account.user_id);
    return true;
  }

  // The pending sign-in, if it is still fresh (new codes can be requested for up to 30 minutes).
  function pendingMfa(req) {
    const p = req.session?.mfa;
    if (!p || Date.now() - p.startedAt > MFA_MINUTES * 60_000 * 3) return null;
    return p;
  }

  // The account waiting for a code, or null if it has since been disabled.
  async function mfaAccount(userId) {
    const { rows } = await pool.query(
      `SELECT u.user_id, u.email, u.first_name, u.must_change_password, r.role_key FROM srca.users u JOIN srca.roles r USING (role_id)
        WHERE u.user_id = $1 AND u.status <> 'disabled'`, [userId],
    );
    return rows[0] || null;
  }

  // The "enter your code" page. The email is shown masked (do***@example.org).
  const renderCode = (res, account, { status = 200, error = '', notice = '' } = {}) => res.status(status).render('login-code', {
    page: 'login', title: 'Enter your sign-in code | SR&C', maskedEmail: mailer.maskEmail(account.email), minutes: MFA_MINUTES, error, notice,
  });

  // The code page. Without a pending sign-in, back to the log-in page.
  router.get('/login/code', async (req, res) => {
    const p = pendingMfa(req);
    const account = p && await mfaAccount(p.userId);
    if (!account) return res.redirect('/login');
    return renderCode(res, account, { notice: req.query.sent === '1' ? 'We sent a new code. Only the newest code works.' : '' });
  });

  // Checking the code. The UPDATE marks it used only if it matches, is unused and hasn't expired,
  // so a code can't be used twice. After MFA_MAX_TRIES wrong codes, start again from the password.
  router.post('/login/code', limiter(30), csrf.verify, async (req, res) => {
    const p = pendingMfa(req);
    const account = p && await mfaAccount(p.userId);
    if (!account) return res.redirect('/login');
    const code = String(req.body.code || '').replace(/\s/g, '');
    const { rows } = /^\d{6}$/.test(code) ? await pool.query(
      `UPDATE srca.auth_tokens SET used_at = now()
        WHERE user_id = $1 AND purpose = 'mfa' AND token_hash = $2 AND used_at IS NULL AND expires_at > now()
        RETURNING token_id`, [account.user_id, mfaHash(account.user_id, code)],
    ) : { rows: [] };
    if (!rows.length) {
      p.tries += 1;
      await audit(pool, req, 'mfa_failed', account.user_id, { tries: p.tries });
      if (p.tries >= MFA_MAX_TRIES) {
        await pool.query(`UPDATE srca.auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'mfa' AND used_at IS NULL`, [account.user_id]);
        delete req.session.mfa;
        return res.status(401).render('login', {
          page: 'login', title: 'Log in | SR&C', email: account.email, next: p.next,
          error: 'Too many wrong codes. Enter your password again to get a new code.',
        });
      }
      return renderCode(res, account, { status: 401, error: 'That code is not right or has expired. Check the newest email, or send a new code.' });
    }
    return finishLogin(req, res, account, p.next, { mfa: 'email' });
  });

  // "Send a new code" (at most 6 every 15 minutes).
  router.post('/login/code/resend', limiter(6), csrf.verify, async (req, res) => {
    const p = pendingMfa(req);
    const account = p && await mfaAccount(p.userId);
    if (!account) return res.redirect('/login');
    if (!(await sendMfaCode(req, account))) {
      return renderCode(res, account, { status: 503, error: 'We could not send a new code just now. Try again in a few minutes.' });
    }
    return res.redirect(303, '/login/code?sent=1');
  });

  // Log out: delete the session from the database and the cookie from the browser.
  router.post('/logout', csrf.verify, async (req, res) => {
    await audit(pool, req, 'logout', req.user?.user_id || null);
    req.session.destroy(() => {
      res.clearCookie('srca.sid', sessionCookieOptions);
      res.redirect('/');
    });
  });

  // ---------- Change password (forced after first log in, and voluntary later) ----------
  router.get('/account/change-password', auth.requireUser, (req, res) => {
    res.render('change-password', { page: 'account', title: 'Choose a password | SR&C', error: '', forced: req.user.must_change_password });
  });

  // Saving a new password: the current one must be right, the two new ones must match and be
  // strong enough, and it must differ from the current one. Any outstanding invite or reset links
  // stop working, and a security email is sent (except for the first password after an invite).
  router.post('/account/change-password', auth.requireUser, limiter(30), csrf.verify, async (req, res) => {
    const { current = '', password = '', confirm = '' } = req.body;
    const render = (error) => res.status(422).render('change-password', {
      page: 'account', title: 'Choose a password | SR&C', error, forced: req.user.must_change_password,
    });

    const { rows } = await pool.query('SELECT password_hash FROM srca.users WHERE user_id = $1', [req.user.user_id]);
    if (!(await passwords.verify(String(current).slice(0, 200), rows[0].password_hash))) return render('Your current password is not correct.');
    if (password !== confirm) return render('The two new passwords do not match.');
    const weak = passwords.checkStrength(password, req.user.email);
    if (weak) return render(weak);
    if (await passwords.verify(password, rows[0].password_hash)) return render('Choose a password different from your current one.');

    await pool.query(
      `UPDATE srca.users SET password_hash = $2, must_change_password = FALSE, status = 'active',
              failed_attempts = 0, locked_until = NULL WHERE user_id = $1`,
      [req.user.user_id, await passwords.hash(password)],
    );
    await pool.query(`UPDATE srca.auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [req.user.user_id]);
    await audit(pool, req, 'password_changed', req.user.user_id);
    if (!req.user.must_change_password) { // a first password after an invite is not news to anyone
      await mailer.notify(req.user.email, mailer.buildPasswordChanged({ firstName: req.user.first_name, when: schedule.whenLabel(new Date()) }));
    }
    req.session.flash = { type: 'ok', text: 'Your password has been updated.' };
    return res.redirect(ROLE_INFO[req.user.role_key]?.home || '/');
  });

  // ---------- Invitation link and password-reset link ----------
  // Looks up a link's token (by its hash). Only an unused, unexpired token for an account that
  // isn't disabled counts. Returns the token and account details, or null.
  async function findToken(purpose, token) {
    if (!token) return null;
    const { rows } = await pool.query(
      `SELECT t.token_id, t.user_id, u.email, u.first_name, u.status
         FROM srca.auth_tokens t JOIN srca.users u USING (user_id)
        WHERE t.token_hash = $1 AND t.purpose = $2 AND t.used_at IS NULL AND t.expires_at > now() AND u.status <> 'disabled'`,
      [passwords.hashToken(token), purpose],
    );
    return rows[0] || null;
  }

  // Adds the GET (show the form) and POST (save the password) routes for one kind of link. The
  // invitation and reset links work the same way, so both are made from this. An expired or used
  // link shows a 410 ("gone") page.
  function tokenRoutes(path, purpose, heading) {
    router.get(path, async (req, res) => {
      const found = await findToken(purpose, String(req.query.token || ''));
      res.status(found ? 200 : 410).render('set-password', {
        page: 'account', title: `${heading} | SR&C`, heading, token: String(req.query.token || ''), email: found?.email || '',
        valid: Boolean(found), error: '', action: path,
      });
    });

    router.post(path, limiter(20), csrf.verify, async (req, res) => {
      const token = String(req.body.token || '');
      const found = await findToken(purpose, token);
      const render = (status, error) => res.status(status).render('set-password', {
        page: 'account', title: `${heading} | SR&C`, heading, token, email: found?.email || '', valid: Boolean(found), error, action: path,
      });
      if (!found) return render(410, '');
      const { password = '', confirm = '' } = req.body;
      if (password !== confirm) return render(422, 'The two passwords do not match.');
      const weak = passwords.checkStrength(password, found.email);
      if (weak) return render(422, weak);

      const newHash = await passwords.hash(password);
      await withTransaction(pool, async (client) => {
        // Marking the token used inside the same transaction makes the link strictly single use.
        const used = await client.query('UPDATE srca.auth_tokens SET used_at = now() WHERE token_id = $1 AND used_at IS NULL', [found.token_id]);
        if (used.rowCount !== 1) throw new Error('Token already used');
        await client.query(
          `UPDATE srca.users SET password_hash = $2, must_change_password = FALSE, status = 'active',
                  failed_attempts = 0, locked_until = NULL WHERE user_id = $1`,
          [found.user_id, newHash],
        );
      });
      await audit(pool, req, purpose === 'invite' ? 'invite_completed' : 'password_reset', found.user_id);
      if (purpose === 'reset') {
        await mailer.notify(found.email, mailer.buildPasswordChanged({ firstName: found.first_name, when: schedule.whenLabel(new Date()) }));
      }
      req.session.flash = { type: 'ok', text: 'Your password is set. Please log in.' };
      return res.redirect('/login');
    });
  }
  tokenRoutes('/account/set-password', 'invite', 'Set Your Password');
  tokenRoutes('/account/reset-password', 'reset', 'Reset Your Password');

  // ---------- Forgot password ----------
  router.get('/account/forgot', (req, res) => res.render('forgot', { page: 'account', title: 'Forgot password | SR&C', sent: false }));

  // Requesting a reset link: if the email has an account, save a one-hour token (hash only) and
  // email the link.
  router.post('/account/forgot', limiter(8), csrf.verify, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const { rows } = await pool.query(
      `SELECT user_id, first_name, email FROM srca.users WHERE lower(email) = $1 AND status <> 'disabled'`, [email],
    );
    if (rows[0]) {
      const { token, tokenHash } = passwords.newToken();
      await pool.query(
        `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'reset', $2, now() + interval '1 hour')`,
        [rows[0].user_id, tokenHash],
      );
      try {
        await mailer.send(rows[0].email, mailer.buildReset({ firstName: rows[0].first_name, link: mailer.resetLink(token) }));
      } catch (error) {
        console.error('Could not send reset email', error.code || error.name);
      }
      await audit(pool, req, 'reset_requested', rows[0].user_id);
    }
    // Same answer whether or not the email exists, so this form cannot be used to find accounts.
    return res.render('forgot', { page: 'account', title: 'Forgot password | SR&C', sent: true });
  });

  return router;
};
