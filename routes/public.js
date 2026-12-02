// Pages anyone can open: Home, About, Our Businesses, Accountability, Donate, Inquiry.
const { Router } = require('express');
const { randomUUID } = require('node:crypto');
const content = require('../site-content');
const { readInquiry, validateInquiry, regions } = require('../inquiries');
const { listProjects, getProject, PILLAR_LABEL } = require('../lib/projects');
const { homeStats } = require('../lib/results');

module.exports = function publicRoutes({ pool, demoMode, app }) {
  const router = Router();

  router.get('/', async (req, res) => {
    let results = {};
    let resultsUnavailable = false;
    if (pool) {
      try {
        const { getPublishedResults } = require('../db/store');
        results = await getPublishedResults(pool);
      } catch (error) {
        console.error('Could not load public results', error.code || error.name);
        resultsUnavailable = true;
      }
    }
    const { stats, live } = homeStats(results);
    res.render('home', { page: 'home', title: 'Solomon Rise & Care Association', stats, statsLive: live, resultsUnavailable });
  });

  router.get('/about', (req, res) => res.render('about', { page: 'about', title: 'About | SR&C' }));
  router.get('/accountability', (req, res) => res.render('accountability', { page: 'accountability', title: 'Accountability | SR&C' }));
  router.get('/donate', (req, res) => res.render('donate', {
    page: 'donate', title: 'Donate | SR&C', donateUrl: process.env.DONATE_URL || '',
  }));

  router.get('/businesses', async (req, res) => {
    res.render('businesses', { page: 'businesses', title: 'Our Businesses | SR&C', projects: await listProjects(pool), PILLAR_LABEL });
  });

  router.get('/businesses/:slug', async (req, res) => {
    const project = await getProject(pool, req.params.slug);
    if (!project) return res.status(404).render('error', { title: 'Page not found', message: 'We could not find that business or project.' });
    return res.render('business', { page: 'businesses', title: `${project.name} | SR&C`, project, PILLAR_LABEL });
  });

  // ---- Inquiry form (unchanged behaviour from the original index.js) ----
  function renderInquiry(res, { status = 200, values, errors = {}, receipt = '', submissionKey = randomUUID() }) {
    return res.status(status).render('inquiry', {
      page: 'inquiry', title: 'Make an inquiry | SR&C', values, errors, receipt, submissionKey, regions,
    });
  }

  router.use('/inquiry', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/inquiry', (req, res) => {
    renderInquiry(res, { values: readInquiry({ type: req.query.type, source: req.query.source }) });
  });

  router.post('/inquiry', async (req, res) => {
    const values = readInquiry(req.body || {});
    const errors = validateInquiry(values);
    const submittedKey = req.body?.submissionKey;
    const submissionKey = typeof submittedKey === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(submittedKey) ? submittedKey : randomUUID();

    if (req.body?.website) errors.form = 'Please leave the website field empty.';
    if (Object.keys(errors).length) return renderInquiry(res, { status: 422, values, errors, submissionKey });

    if (demoMode) return renderInquiry(res, { values: readInquiry({}), receipt: 'demo' });

    try {
      if (!pool) throw new Error('Database is not configured.');
      const { saveInquiry } = require('../db/store');
      await saveInquiry(pool, values, content.contact.name, submissionKey);
      res.cookie('srca_inquiry_receipt', '1', {
        httpOnly: true, sameSite: 'lax', secure: req.secure || app.get('env') === 'production', maxAge: 120_000, path: '/inquiry/received',
      });
      return res.redirect(303, '/inquiry/received');
    } catch (error) {
      console.error('Could not store inquiry', error.code || error.name);
      return renderInquiry(res, {
        status: 503, values, submissionKey,
        errors: { form: 'We couldn’t receive your inquiry right now. Your answers are still here so you can try again.' },
      });
    }
  });

  router.get('/inquiry/received', (req, res) => {
    const cookies = (req.get('cookie') || '').split(';').map((cookie) => cookie.trim());
    if (!pool || !cookies.includes('srca_inquiry_receipt=1')) return res.redirect('/inquiry');
    return renderInquiry(res, { values: readInquiry({}), receipt: 'saved' });
  });

  return router;
};
