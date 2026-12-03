// Search-engine housekeeping: one address per page, private pages kept out of search results,
// robots.txt and sitemap.xml. Nothing here changes what a visitor sees on the page.
const content = require('../site-content');

// SITE_URL (e.g. https://solomonrisecare.org) is the one official address. When it is set, requests
// for any other host name (www., the elasticbeanstalk.com address) are redirected to it, so Google
// sees one copy of each page instead of several. Unset in development, so localhost works as usual.
const SITE_URL = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
const SITE_HOST = SITE_URL ? new URL(SITE_URL).host : '';

// Staff and account pages: useful to signed-in people, useless (and a little revealing) in search results.
const PRIVATE = ['/login', '/logout', '/admin', '/portal', '/field-app', '/field', '/account', '/api', '/inquiry/received', '/donate/received'];
// True when a path is one of those pages or anything under it (e.g. /admin/users).
const isPrivate = (p) => PRIVATE.some((prefix) => p === prefix || p.startsWith(prefix + '/'));

// Public pages listed in the sitemap (business pages are added from the database).
const PUBLIC_PAGES = ['/', '/about', '/about/founders', '/our-work', '/impact-map', '/stories', '/news', ...content.pillars.map(p => '/our-work/' + p.key), '/accountability', '/donate', '/inquiry', '/privacy'];

// The site's address: SITE_URL when set, otherwise whatever address this request came in on.
function baseUrl(req) {
  return SITE_URL || `${req.protocol}://${req.get('host')}`;
}

// Runs on every request: redirects other host names to the official one, then gives the views
// the page's canonical address and whether it should be kept out of search results.
function middleware(req, res, next) {
  if (SITE_HOST && req.get('host') !== SITE_HOST) {
    // 301 for normal page loads; 308 keeps a form POST a POST.
    const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
    return res.redirect(status, SITE_URL + req.originalUrl);
  }
  const base = baseUrl(req);
  res.locals.baseUrl = base;
  // canonical = this page without its query string, so /inquiry?type=donor counts as /inquiry
  res.locals.canonical = base + (req.path === '/' ? '/' : req.path.replace(/\/+$/, ''));
  res.locals.noindex = isPrivate(req.path);
  // The header also covers responses that are not HTML pages (the field app's API, JSON).
  if (res.locals.noindex) res.set('X-Robots-Tag', 'noindex, nofollow');
  return next();
}

// /robots.txt: tells search engine crawlers to skip /api/ and where the sitemap is.
function robotsTxt(req, res) {
  res.type('text/plain').send([
    'User-agent: *',
    'Disallow: /api/',
    '',
    `Sitemap: ${baseUrl(req)}/sitemap.xml`,
    '',
  ].join('\n'));
}

// listProjects is passed in so this works with or without the database (demo mode lists the defaults).
// Returns the route handler for /sitemap.xml: the list of every public page for search engines,
// including each project, story and news post. A failure loading projects or stories just leaves
// them out rather than breaking the sitemap.
function sitemapRoute(listProjects, pool) {
  return async (req, res) => {
    const base = baseUrl(req);
    let slugs = [];
    try {
      slugs = (await listProjects(pool)).map((p) => p.slug);
    } catch (error) {
      console.error('Sitemap: could not list projects', error.code || error.name);
    }
    let published = { stories: [], updates: [] };
    try {
      published = await require('./siteContent').publishedSite(pool); // stories and news from Site Content
    } catch (error) {
      console.error('Sitemap: could not list stories', error.code || error.name);
    }
    // Stories and News are listed only once something is published (empty lists are kept out of search).
    const pages = PUBLIC_PAGES.filter((u) => (u !== '/stories' || published.stories.length) && (u !== '/news' || published.updates.length));
    const urls = [...pages, ...slugs.map((s) => `/our-work/projects/${encodeURIComponent(s)}`),
      ...published.stories.map((s) => `/stories/${s.slug}`), ...published.updates.map((u) => `/news/${u.slug}`)];
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      urls.map((u) => `  <url><loc>${base}${u}</loc></url>`).join('\n') +
      '\n</urlset>\n';
    res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(xml);
  };
}

// Structured data for the home page: tells search engines SR&C is a nonprofit, with its logo,
// address and contact. Read by Google; never shown on the page.
function organizationJsonLd(base, details = content) {
  const { org, contact } = details;
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'NGO',
    name: org.name,
    alternateName: 'SR&C',
    slogan: org.tagline,
    url: base + '/',
    logo: base + '/assets/images/apple-touch-icon.png',
    email: contact.email,
    telephone: org.phoneList || org.phones.split(' or ').map((p) => p.trim()),
    address: {
      '@type': 'PostalAddress',
      streetAddress: org.address[0],
      addressLocality: 'Honiara',
      addressCountry: 'SB',
      postOfficeBoxNumber: org.address[2].replace(/^PO Box\s*/i, ''),
    },
    areaServed: 'Solomon Islands',
  }).replace(/</g, '\\u003c'); // safe inside a <script> block
}

module.exports = { middleware, robotsTxt, sitemapRoute, organizationJsonLd };
