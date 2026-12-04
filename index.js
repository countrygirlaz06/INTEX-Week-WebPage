// SR&C website: Express 5 + EJS + PostgreSQL, with admin-created accounts and role-based tabs.
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const content = require('./site-content');
const { countries, givingRanges, organizationTypes, organizationRequiredTypes } = require('./inquiries');
const { createPool } = require('./lib/db');
const { makeAuth } = require('./lib/auth');
const csrf = require('./lib/csrf');
const { icon, logo } = require('./lib/icons');
const { money, dateLong, imageSrc, paragraphs, photoStyle } = require('./lib/format');
const { ROLE_INFO } = require('./lib/roles');
const seo = require('./lib/seo');
const { listProjects } = require('./lib/projects');

const app = express();
const isProduction = app.get('env') === 'production'; // NODE_ENV=production on Elastic Beanstalk
const pool = createPool(); // null when no database is configured
// Demo mode: running on a laptop with no database. Public pages work with built-in content;
// logging in and the admin pages don't.
const demoMode = !pool && !isProduction;

if (isProduction && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set in production (use a long random value).');
}

// Requests reach the app through three proxies: CloudFront -> the load balancer -> nginx on the
// instance. Each adds an X-Forwarded-For hop, so trust exactly three. That way req.ip is the
// visitor (activity log, login rate limits), not the balancer's 10.x address, and req.secure and
// secure cookies still work. (Override with TRUST_PROXY_HOPS if the chain changes.)
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 3);
app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Values every view can use without each route passing them: the site wording, form choices,
// and the helper functions (icon, money, dateLong, ...).
Object.assign(app.locals, content, {
  countries, givingRanges, organizationTypes, organizationRequiredTypes, demoMode,
  icon, logo, money, dateLong, imageSrc, paragraphs, photoStyle, ROLE_INFO, page: '',
});

// Load balancer probe. Keep /healthz available while existing probes switch to /health.
app.get(['/health', '/healthz'], (req, res) => res.type('text').send('ok'));

// One official address (SITE_URL), canonical links, and "noindex" on staff pages (lib/seo.js).
// Before the HTTPS redirect so http://www. goes straight to https://solomonrisecare.org in one hop.
app.use(seo.middleware);

// In production, send any plain http:// request to the https:// address.
if (isProduction) {
  app.use((req, res, next) => (req.secure ? next() : res.redirect(301, `https://${req.get('host')}${req.originalUrl}`)));
}

// Security headers on every response:
//   Content-Security-Policy  which sources the browser may load scripts, styles, fonts and images
//                            from. Only this site's own scripts can run (no inline <script>).
//   X-Content-Type-Options   don't guess file types
//   Referrer-Policy          send only our domain (not full URLs) to other sites
//   X-Frame-Options / frame-ancestors  no other site may show ours in a frame (clickjacking)
//   Permissions-Policy       no camera, microphone or location on the main site
//   Strict-Transport-Security (production)  browsers always use HTTPS for 180 days
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      // blob: previews a photo in the browser before it's uploaded; the tile server draws the Impact Map
      "img-src 'self' data: blob: https://tile.openstreetmap.org",
      "form-action 'self' https://checkout.stripe.com", // the gift form redirects to Stripe Checkout
      "frame-ancestors 'none'",
      "base-uri 'self'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...(isProduction ? { 'Strict-Transport-Security': 'max-age=15552000; includeSubDomains' } : {}),
  });
  next();
});

// The public/ folder (CSS, JS, images) is served at /assets, cached by browsers for an hour.
app.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
// Leaflet (the Impact Map's zoomable map), served from this site so the CSP can stay 'self'.
app.use('/assets/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), { maxAge: '7d' }));
// Browsers ask for /favicon.ico on every site even without a <link>; answering it (instead of a 404)
// keeps the tab icon consistent and keeps those requests out of Beanstalk's 4xx error rate.
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, 'public', 'images', 'favicon.ico'), { maxAge: '7d' }));
app.get('/robots.txt', seo.robotsTxt);
app.get('/sitemap.xml', seo.sitemapRoute(listProjects, pool));
// Site Content edits carry long stories and news (up to 6,000 characters a field), so those staff
// pages get a larger limit than the public forms. Parsed here first; the general parser then skips.
app.use('/admin/site', express.urlencoded({ extended: false, limit: '256kb', parameterLimit: 120 }));
// Reads normal form posts into req.body, refusing anything over 24 KB or 60 fields.
app.use(express.urlencoded({ extended: false, limit: '24kb', parameterLimit: 60 }));

// Sessions live in PostgreSQL so every Elastic Beanstalk instance recognises a logged-in visitor.
const store = pool
  ? new (require('connect-pg-simple')(session))({ pool, schemaName: 'srca', tableName: 'session', createTableIfMissing: false })
  : undefined; // development without a database: in-memory sessions
app.use(session({
  name: 'srca.sid',
  secret: process.env.SESSION_SECRET || 'development-only-secret',
  store,
  resave: false,
  saveUninitialized: false, // visitors who never log in or open a form get no session row
  rolling: true, // each visit pushes the expiry back, so active people stay signed in
  // httpOnly: page scripts can't read the cookie. sameSite 'lax': other sites can't send it with
  // their form posts. secure: HTTPS only in production. Expires after 8 hours without a visit.
  cookie: { httpOnly: true, sameSite: 'lax', secure: isProduction, maxAge: 8 * 60 * 60 * 1000 },
}));

// Look up the logged-in user on every request, and give forms their CSRF token.
const auth = makeAuth(pool);
app.use(auth.loadUser);
app.use(csrf.attach);

// The site's pages, grouped by area. Each routes file gets the shared pieces it needs (deps).
const deps = { pool, auth, csrf, demoMode, app };
app.use(require('./routes/public')(deps));
app.use(require('./routes/account')(deps));
app.use(require('./routes/admin')(deps));
app.use(require('./routes/adminAi')(deps));
app.use(require('./routes/donorUpdate')(deps));
app.use(require('./routes/site')(deps));
app.use(require('./routes/portal')(deps));
// Field app for SR&C staff (offline-first PWA + sync API). Everything for it lives in field.js.
app.use(require('./field')({ pool, auth, csrf, production: isProduction }));

// Nothing above matched: "Page not found".
app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'We could not find that page.' }));

// Any route that throws ends up here: log which request failed and why, and show a friendly
// "Something went wrong" page (the error itself is never shown to the visitor). Express knows this is the error handler because it takes
// four arguments, so `next` must stay even though it's barely used.
// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  console.error('Request failed', req.method, req.path, error.code || error.name, error.message);
  if (res.headersSent) return next(error);
  res.status(500).render('error', {
    title: 'Something went wrong', message: 'Please try again in a moment.',
    user: res.locals.user ?? null, roleTabs: res.locals.roleTabs ?? [], flash: null,
    csrfToken: res.locals.csrfToken ?? (() => ''),
  });
});

// Start the server only when run directly (`node index.js`). Tests import `app` without starting it.
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`SR&C site listening on port ${port}`));
}

module.exports = app;
