// Log in, log out, first-time password, forgotten password.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const passwords = require('../lib/passwords');
const mailer = require('../lib/mailer');
const { audit } = require('../lib/audit');
const { safeNext } = require('../lib/auth');
const { ROLE_INFO } = require('../lib/roles');
const { withTransaction } = require('../lib/db');

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

module.exports = function accountRoutes({ pool, auth, csrf }) {
  const router = Router();
  const limiter = (max) => rateLimit({
    windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => res.status(429).render('error', { title: 'Too many attempts', message: 'Please wait a few minutes and try again.' }),
  });

  const needDb = (req, res, next) => (pool ? next() : res.status(503).render('error', {
    title: 'Log in is not available', message: 'The database is not configured on this server yet.',
  }));
  router.use(['/login', '/logout', '/account'], needDb);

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
  router.get('/login', (req, res) => {
    if (req.user) return res.redirect(ROLE_INFO[req.user.role_key]?.home || '/');
    return res.render('login', { page: 'login', title: 'Log in | SR&C', error: '', email: '', next: safeNext(req.query.next, '') });
  });

  router.post('/login', limiter(20), csrf.verify, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const password = String(req.body.password || '');
    const next = safeNext(req.body.next, '');
    const fail = (message) => res.status(401).render('login', { page: 'login', title: 'Log in | SR&C', error: message, email, next });
    const generic = 'That email and password do not match an active account.';

    const { rows } = await pool.query(
      `SELECT u.user_id, u.password_hash, u.status, u.must_change_password, u.failed_attempts, u.locked_until, r.role_key
         FROM srca_accounts.users u JOIN srca_accounts.roles r USING (role_id) WHERE lower(u.email) = $1`,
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
    if (!matches) {
      const attempts = account.failed_attempts + 1;
      await pool.query(
        `UPDATE srca_accounts.users SET failed_attempts = $2,
                locked_until = CASE WHEN $2 >= $3 THEN now() + make_interval(mins => $4) ELSE locked_until END
          WHERE user_id = $1`,
        [account.user_id, attempts, MAX_FAILURES, LOCK_MINUTES],
      );
      await audit(pool, req, 'login_failed', account.user_id, { attempts });
      return fail(generic);
    }

    await pool.query(
      'UPDATE srca_accounts.users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE user_id = $1',
      [account.user_id],
    );
    await startSession(req, account.user_id);
    req.user = { user_id: account.user_id };
    await audit(pool, req, 'login', account.user_id);

    if (account.must_change_password) return res.redirect('/account/change-password');
    return res.redirect(next || ROLE_INFO[account.role_key]?.home || '/');
  });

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

  router.post('/account/change-password', auth.requireUser, limiter(30), csrf.verify, async (req, res) => {
    const { current = '', password = '', confirm = '' } = req.body;
    const render = (error) => res.status(422).render('change-password', {
      page: 'account', title: 'Choose a password | SR&C', error, forced: req.user.must_change_password,
    });

    const { rows } = await pool.query('SELECT password_hash FROM srca_accounts.users WHERE user_id = $1', [req.user.user_id]);
    if (!(await passwords.verify(String(current).slice(0, 200), rows[0].password_hash))) return render('Your current password is not correct.');
    if (password !== confirm) return render('The two new passwords do not match.');
    const weak = passwords.checkStrength(password, req.user.email);
    if (weak) return render(weak);
    if (await passwords.verify(password, rows[0].password_hash)) return render('Choose a password different from your current one.');

    await pool.query(
      `UPDATE srca_accounts.users SET password_hash = $2, must_change_password = FALSE, status = 'active',
              failed_attempts = 0, locked_until = NULL WHERE user_id = $1`,
      [req.user.user_id, await passwords.hash(password)],
    );
    await pool.query(`UPDATE srca_accounts.auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [req.user.user_id]);
    await audit(pool, req, 'password_changed', req.user.user_id);
    req.session.flash = { type: 'ok', text: 'Your password has been updated.' };
    return res.redirect(ROLE_INFO[req.user.role_key]?.home || '/');
  });

  // ---------- Invitation link and password-reset link ----------
  async function findToken(purpose, token) {
    if (!token) return null;
    const { rows } = await pool.query(
      `SELECT t.token_id, t.user_id, u.email, u.full_name, u.status
         FROM srca_accounts.auth_tokens t JOIN srca_accounts.users u USING (user_id)
        WHERE t.token_hash = $1 AND t.purpose = $2 AND t.used_at IS NULL AND t.expires_at > now() AND u.status <> 'disabled'`,
      [passwords.hashToken(token), purpose],
    );
    return rows[0] || null;
  }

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
        const used = await client.query('UPDATE srca_accounts.auth_tokens SET used_at = now() WHERE token_id = $1 AND used_at IS NULL', [found.token_id]);
        if (used.rowCount !== 1) throw new Error('Token already used');
        await client.query(
          `UPDATE srca_accounts.users SET password_hash = $2, must_change_password = FALSE, status = 'active',
                  failed_attempts = 0, locked_until = NULL WHERE user_id = $1`,
          [found.user_id, newHash],
        );
      });
      await audit(pool, req, purpose === 'invite' ? 'invite_completed' : 'password_reset', found.user_id);
      req.session.flash = { type: 'ok', text: 'Your password is set. Please log in.' };
      return res.redirect('/login');
    });
  }
  tokenRoutes('/account/set-password', 'invite', 'Set Your Password');
  tokenRoutes('/account/reset-password', 'reset', 'Reset Your Password');

  // ---------- Forgot password ----------
  router.get('/account/forgot', (req, res) => res.render('forgot', { page: 'account', title: 'Forgot password | SR&C', sent: false }));

  router.post('/account/forgot', limiter(8), csrf.verify, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const { rows } = await pool.query(
      `SELECT user_id, full_name, email FROM srca_accounts.users WHERE lower(email) = $1 AND status <> 'disabled'`, [email],
    );
    if (rows[0]) {
      const { token, tokenHash } = passwords.newToken();
      await pool.query(
        `INSERT INTO srca_accounts.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'reset', $2, now() + interval '1 hour')`,
        [rows[0].user_id, tokenHash],
      );
      try {
        await mailer.send(rows[0].email, mailer.buildReset({ fullName: rows[0].full_name, link: mailer.resetLink(token) }));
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
