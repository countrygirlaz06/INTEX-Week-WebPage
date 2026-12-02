// Session-based authentication helpers.
//
// How it fits together:
//   loadUser      runs on every request. It looks up the logged-in person (if any) and puts
//                 them in res.locals so the header can show the right tabs.
//   requireUser   the person must be logged in.
//   requireLogin  logged in AND no longer using a temporary password.
//   requireRole   logged in AND one of the listed account types.
const { ROLE_INFO } = require('./roles');

// Only follow redirects that stay on this site (blocks "?next=https://evil.example").
function safeNext(value, fallback = '/') {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : fallback;
}

function makeAuth(pool) {
  async function loadUser(req, res, next) {
    res.locals.user = null;
    res.locals.roleTabs = [];
    res.locals.flash = null;

    if (req.session?.flash) {
      res.locals.flash = req.session.flash;
      delete req.session.flash;
    }

    if (pool && req.session?.userId) {
      const { rows } = await pool.query(
        `SELECT u.user_id, u.email, u.first_name, concat_ws(' ', u.first_name, u.middle_name, u.last_name) AS full_name, u.must_change_password, r.role_key, r.label AS role_label
           FROM srca.users u
           JOIN srca.roles r ON r.role_id = u.role_id
          WHERE u.user_id = $1 AND u.status <> 'disabled'`,
        [req.session.userId],
      );
      if (rows[0]) {
        req.user = rows[0];
        res.locals.user = rows[0];
        res.locals.roleTabs = ROLE_INFO[rows[0].role_key]?.tabs || [];
      } else {
        delete req.session.userId; // disabled or deleted since they last visited
      }
    }
    next();
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    return next();
  }

  function requireLogin(req, res, next) {
    if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    if (req.user.must_change_password) return res.redirect('/account/change-password');
    return next();
  }

  function requireRole(...roleKeys) {
    return [
      requireLogin,
      (req, res, next) => {
        if (roleKeys.includes(req.user.role_key)) return next();
        return res.status(403).render('error', {
          title: 'Not available for your account',
          message: 'Your account type does not have access to this page.',
        });
      },
    ];
  }

  return { loadUser, requireUser, requireLogin, requireRole };
}

module.exports = { makeAuth, safeNext };
