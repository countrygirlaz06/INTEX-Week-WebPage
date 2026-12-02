// Pages anyone can open: Home, About, Our Businesses, Accountability, Donate, Quick donation, Inquiry.
const { Router } = require('express');
const { randomUUID } = require('node:crypto');
const content = require('../site-content');
const { readInquiry, validateInquiry, regions } = require('../inquiries');
const { readPledge, validatePledge, presetAmounts, frequencies, designations } = require('../pledges');
const { listProjects, getProject, PILLAR_LABEL } = require('../lib/projects');
const { homeStats } = require('../lib/results');
const { organizationJsonLd } = require('../lib/seo');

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
    res.render('home', {
      page: 'home', title: 'Solomon Rise & Care Association', stats, statsLive: live, resultsUnavailable,
      description: 'Solomon Rise & Care Association (SR&C) helps Solomon Islands families through education, clean water and safe shelter, and paid local jobs.',
      jsonLd: organizationJsonLd(res.locals.baseUrl),
    });
  });

  router.get('/about', (req, res) => res.render('about', {
    page: 'about', title: 'About | SR&C',
    description: 'Who we are: a non-profit charitable association in Honiara, Solomon Islands, working with about 115 local people on schooling, water, shelter and jobs.',
  }));
  router.get('/accountability', (req, res) => res.render('accountability', {
    page: 'accountability', title: 'Accountability | SR&C',
    description: 'How SR&C earns donor trust: field-verified results, a registered charity, giving history for partners, and governance documents on request.',
  }));
  // Privacy policy (brief: "a published privacy policy, consent on every form"). The effective date
  // is set here so it is changed deliberately whenever the policy text changes.
  router.get('/privacy', (req, res) => res.render('privacy', {
    page: 'privacy', title: 'Privacy Policy | SR&C', effective: 'December 2, 2026',
    description: 'What Solomon Rise & Care collects, why, who it is shared with, and how to ask us to change or delete it.',
  }));
  router.get('/donate', (req, res) => res.render('donate', {
    page: 'donate', title: 'Donate | SR&C',
    description: 'Give once or monthly to Solomon Rise & Care and choose where your gift goes: schooling, clean water and shelter, or local jobs.', donateUrl: process.env.DONATE_URL || '',
  }));

  router.get('/businesses', async (req, res) => {
    res.render('businesses', {
      page: 'businesses', title: 'Our Businesses | SR&C', projects: await listProjects(pool), PILLAR_LABEL,
      description: 'SR&C businesses and projects in the Solomon Islands: what each one does, who it employs, and how it is progressing.',
    });
  });

  router.get('/businesses/:slug', async (req, res) => {
    const project = await getProject(pool, req.params.slug);
    if (!project) return res.status(404).render('error', { title: 'Page not found', message: 'We could not find that business or project.' });
    return res.render('business', {
      page: 'businesses', title: `${project.name} | SR&C`, project, PILLAR_LABEL,
      description: project.summary, ogImage: project.image, // each business shares with its own photo
    });
  });

  // ---- Inquiry form (unchanged behaviour from the original index.js) ----
  function renderInquiry(res, { status = 200, values, errors = {}, receipt = '', submissionKey = randomUUID() }) {
    return res.status(status).render('inquiry', {
      page: 'inquiry', title: 'Make an inquiry | SR&C',
      description: 'Contact Solomon Rise & Care about donating, funding, partnering, university projects or volunteering. A member of our team will reply.',
      values, errors, receipt, submissionKey, regions,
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

  // ---- Quick donation (/donate/quick): name, contact, amount, where it goes. Saved as a pledge. ----
  function renderQuickDonate(res, { status = 200, values, errors = {}, receipt = null, submissionKey = randomUUID() }) {
    return res.status(status).render('donate-quick', {
      page: 'donate', title: 'Give Now | SR&C',
      description: 'Make a quick gift to Solomon Rise & Care: choose an amount, once or monthly, and where it goes.',
      values, errors, receipt, submissionKey, presetAmounts, frequencies, designations,
    });
  }

  router.use('/donate/quick', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/donate/quick', (req, res) => {
    renderQuickDonate(res, { values: readPledge({ amount: req.query.amount || '50', designation: req.query.for }) });
  });

  router.post('/donate/quick', async (req, res) => {
    const values = readPledge(req.body || {});
    const errors = validatePledge(values);
    const submittedKey = req.body?.submissionKey;
    const submissionKey = typeof submittedKey === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(submittedKey) ? submittedKey : randomUUID();

    if (req.body?.website) errors.form = 'Please leave the website field empty.';
    if (Object.keys(errors).length) return renderQuickDonate(res, { status: 422, values, errors, submissionKey });

    const receipt = { amountCents: values.amountCents, frequency: values.frequency, demo: demoMode };
    if (demoMode) return renderQuickDonate(res, { values: readPledge({}), receipt });

    try {
      if (!pool) throw new Error('Database is not configured.');
      const { savePledge } = require('../db/store');
      await savePledge(pool, values, submissionKey);
      // STRIPE: once connected, create a Checkout Session here (amount, monthly => mode 'subscription',
      // client_reference_id = submissionKey), save its id in donation_pledges.payment_reference, and
      // redirect to session.url instead. A Stripe webhook then sets the pledge's status to 'Received'.
      res.cookie('srca_pledge_receipt', `${values.amountCents}.${values.frequency}`, {
        httpOnly: true, sameSite: 'lax', secure: req.secure || app.get('env') === 'production', maxAge: 120_000, path: '/donate/quick/received',
      });
      return res.redirect(303, '/donate/quick/received');
    } catch (error) {
      console.error('Could not store donation pledge', error.code || error.name);
      return renderQuickDonate(res, {
        status: 503, values, submissionKey,
        errors: { form: 'We couldn’t receive your gift details right now. Your answers are still here so you can try again.' },
      });
    }
  });

  router.get('/donate/quick/received', (req, res) => {
    const cookie = (req.get('cookie') || '').split(';').map((c) => c.trim())
      .find((c) => c.startsWith('srca_pledge_receipt='));
    const match = cookie && /^srca_pledge_receipt=(\d{1,10})\.(one-time|monthly)$/.exec(cookie);
    if (!pool || !match) return res.redirect('/donate/quick');
    return renderQuickDonate(res, { values: readPledge({}), receipt: { amountCents: Number(match[1]), frequency: match[2] } });
  });

  return router;
};
