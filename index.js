const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { Pool } = require('pg');
const content = require('./site-content');
const {
  readInquiry, validateInquiry, countries, givingRanges, organizationTypes, organizationRequiredTypes,
} = require('./inquiries');
const { saveInquiry, getPublishedResults } = require('./db/store');

const app = express();
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  : null;
const demoMode = !pool && app.get('env') !== 'production';

pool?.on('error', (error) => console.error('Idle database connection failed', error.code || error.name));

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
Object.assign(app.locals, content, { countries, givingRanges, organizationTypes, organizationRequiredTypes, demoMode });
app.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: false, limit: '24kb', parameterLimit: 35 }));

app.get('/', async (req, res) => {
  let results = {};
  let resultsUnavailable = false;

  if (pool) {
    try {
      results = await getPublishedResults(pool);
    } catch (error) {
      console.error('Could not load public results', error.code || error.name);
      resultsUnavailable = true;
    }
  }

  res.render('home', { page: 'home', title: 'Solomon Rise & Care Association', results, resultsUnavailable });
});

app.get('/about', (req, res) => {
  res.render('about', { page: 'about', title: 'About | SR&C' });
});

function renderInquiry(res, { status = 200, values, errors = {}, receipt = '', submissionKey = randomUUID() }) {
  return res.status(status).render('inquiry', {
    page: 'inquiry', title: 'Make an inquiry | SR&C', values, errors, receipt, submissionKey,
  });
}

app.use('/inquiry', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/inquiry', (req, res) => {
  renderInquiry(res, { values: readInquiry({ type: req.query.type, source: req.query.source }) });
});

app.post('/inquiry', async (req, res) => {
  const values = readInquiry(req.body || {});
  const errors = validateInquiry(values);
  const submittedKey = req.body?.submissionKey;
  const submissionKey = typeof submittedKey === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(submittedKey) ? submittedKey : randomUUID();

  if (req.body?.website) errors.form = 'Please leave the website field empty.';
  if (Object.keys(errors).length) return renderInquiry(res, { status: 422, values, errors, submissionKey });

  if (demoMode) {
    return renderInquiry(res, { values: readInquiry({}), receipt: 'demo' });
  }

  try {
    if (!pool) throw new Error('Database is not configured.');
    await saveInquiry(pool, values, content.contact.name, submissionKey);
    res.cookie('srca_inquiry_receipt', '1', {
      httpOnly: true, sameSite: 'lax', secure: req.secure || app.get('env') === 'production', maxAge: 120_000, path: '/inquiry/received',
    });
    return res.redirect(303, '/inquiry/received');
  } catch (error) {
    console.error('Could not store inquiry', error.code || error.name);
    return renderInquiry(res, {
      status: 503,
      values,
      submissionKey,
      errors: { form: 'We couldn’t receive your inquiry right now. Your answers are still here so you can try again.' },
    });
  }
});

app.get('/inquiry/received', (req, res) => {
  const cookies = (req.get('cookie') || '').split(';').map((cookie) => cookie.trim());
  if (!pool || !cookies.includes('srca_inquiry_receipt=1')) return res.redirect('/inquiry');
  return renderInquiry(res, { values: readInquiry({}), receipt: 'saved' });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`SR&C site listening on port ${port}`));
}

module.exports = app;
