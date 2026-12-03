// Public website pages.
const { Router } = require('express');
const { randomUUID } = require('node:crypto');
const content = require('../site-content');
const { readInquiry, validateInquiry, regions } = require('../inquiries');
const { readPledge, validatePledge, presetAmounts, frequencies, designations } = require('../pledges');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const payments = require('../lib/stripe');
const { listProjects, getProject, DETAIL_IMAGES } = require('../lib/projects');
const { LOCATIONS, publishedImpact, buildPillars, mapRegions } = require('../lib/publicWork');
const { organizationJsonLd } = require('../lib/seo');
const schedule = require('../lib/schedule');
const mailer = require('../lib/mailer');
const { money } = require('../lib/format');

// Emails after an inquiry: a confirmation to the person, and an alert to the inquiry's owner (or to
// STAFF_ALERT_EMAIL when nobody owns it yet). Errors are logged and never shown to the visitor.
async function inquiryEmails(pool, inquiryId, values, callAt) {
  const typeLabel = content.inquiryTypes[values.type] || 'Inquiry';
  const bookedCall = callAt ? schedule.whenLabel(callAt) : '';
  const contactName = [values.firstName, values.middleName, values.lastName].filter(Boolean).join(' ');
  await mailer.notify(values.email, mailer.buildInquiryReceived({
    firstName: values.firstName, typeLabel, bookedCall, contactEmail: content.contact.email, responseTime: content.contact.responseTime,
  }), { replyTo: content.contact.email });
  let staff = (process.env.STAFF_ALERT_EMAIL || '').trim();
  try {
    const { rows } = await pool.query(
      `SELECT u.email FROM srca.inquiries i JOIN srca.users u ON u.user_id = i.owner_id
        WHERE i.inquiry_id = $1 AND u.status = 'active'`, [inquiryId]);
    if (rows[0]) staff = rows[0].email;
  } catch (error) {
    console.error('Could not look up inquiry owner', error.code || error.name);
  }
  await mailer.notify(staff, mailer.buildStaffInquiryAlert({
    contactName, typeLabel, organization: values.organization, bookedCall, inquiryId,
  }));
}

// Thank-you after Stripe confirms a gift (`gift` comes from setPledgeStatusByReference).
async function giftThanks(gift) {
  if (!gift) return;
  await mailer.notify(gift.email, mailer.buildGiftThanks({
    firstName: gift.first_name, amount: money(gift.amount_cents), monthly: gift.frequency === 'monthly',
    designationLabel: gift.pillar_label, contactEmail: content.contact.email,
  }), { replyTo: content.contact.email });
}

module.exports = function publicRoutes({ pool, demoMode, app }) {
  const router = Router();

  router.get('/', async (req, res) => {
    const [projects, stats] = await Promise.all([listProjects(pool), publishedImpact(pool)]);
    res.render('home', {
      page: 'home', title: 'Solomon Rise & Care Association', workPillars: buildPillars(projects, stats),
      description: 'Solomon Rise & Care Association (SR&C) helps Solomon Islands families through education, clean water and safe shelter, and paid local jobs.',
      jsonLd: organizationJsonLd(res.locals.baseUrl),
    });
  });

  router.get('/about', (req, res) => res.render('about', {
    page: 'about', title: 'About | SR&C',
    description: 'Who we are: a non-profit charitable association in Honiara, Solomon Islands, working with about 115 local people on schooling, water, shelter and jobs.',
  }));
  router.get('/about/founders', (req, res) => res.render('founders', {
    page: 'about', title: 'Our Founders | SR&C', ogImage: 'founders-beach.jpg',
    description: 'Corey and Janis Lindley founded and continue to fund Solomon Rise & Care Association after serving an 18-month mission in the Solomon Islands.',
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

  router.get('/businesses', (req, res) => res.redirect(301, '/our-work'));
  router.get('/businesses/:slug', (req, res) => res.redirect(301, '/our-work/projects/' + encodeURIComponent(req.params.slug)));

  router.get('/our-work', async (req, res) => {
    const [projects, stats] = await Promise.all([listProjects(pool), publishedImpact(pool)]);
    res.render('businesses', {
      page: 'work', title: 'Our Work | SR&C', workPillars: buildPillars(projects, stats),
      description: 'Explore education, basic human needs and job creation projects in the Solomon Islands.',
    });
  });

  const missingProject = (res) => res.status(404).render('error', {
    title: 'Page not found', message: 'We could not find that program or project.',
  });

  router.get('/our-work/projects/:slug', async (req, res) => {
    const project = await getProject(pool, req.params.slug);
    if (!project) return missingProject(res);
    if (project.slug !== req.params.slug) return res.redirect(301, '/our-work/projects/' + encodeURIComponent(project.slug));
    const pillar = content.pillars.find(p => p.key === project.pillar);
    res.render('business', {
      page: 'work', title: `${project.name} | SR&C`, project, pillar,
      location: LOCATIONS[project.slug], description: project.summary, ogImage: project.image,
      detailImage: DETAIL_IMAGES[project.slug] || { src: project.image, alt: '' },
    });
  });

  router.get('/our-work/:pillar', async (req, res) => {
    if (!content.pillars.some(pillar => pillar.key === req.params.pillar)) return missingProject(res);
    const [projects, stats] = await Promise.all([listProjects(pool), publishedImpact(pool)]);
    const pillar = buildPillars(projects, stats).find(pillar => pillar.key === req.params.pillar);
    res.render('pillar', {
      page: 'work', title: `${pillar.label} | SR&C`, pillar,
      description: pillar.text, ogImage: pillar.image,
    });
  });

  router.get('/impact-map', async (req, res) => {
    const projects = await listProjects(pool);
    res.render('impact-map', {
      page: 'impact-map', title: 'Impact Map | SR&C',
      description: 'Explore published project areas in the Solomon Islands.',
      regions: mapRegions(projects), selectedArea: req.query.area,
      unplaced: projects.filter(project => !LOCATIONS[project.slug]),
    });
  });

  // ---- Inquiry form (unchanged behaviour from the original index.js) ----
  async function renderInquiry(res, { status = 200, values, errors = {}, receipt = '', submissionKey = randomUUID(), bookedCall = '' }) {
    let callDays = [];
    if (!receipt) {
      try {
        callDays = await schedule.openSlots(pool);
      } catch (error) {
        console.error('Could not load call times', error.code || error.name); // the form still works without them
      }
    }
    return res.status(status).render('inquiry', {
      page: 'inquiry', title: 'Make an inquiry | SR&C',
      description: 'Contact Solomon Rise & Care about donating, funding, partnering, university projects or volunteering. A member of our team will reply.',
      values, errors, receipt, submissionKey, regions, callDays, bookedCall, scheduleZone: schedule.TIME_ZONE,
    });
  }

  router.use('/inquiry', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/inquiry', (req, res) => {
    return renderInquiry(res, { values: readInquiry({ type: req.query.type, source: req.query.source }) });
  });

  // Rate limits on the inquiry form (brief: spam protection and rate limiting), per visitor IP
  // (trust proxy is set in index.js, so this is the visitor, not CloudFront or the load balancer).
  // Two layers: at most INQUIRY_HOURLY_LIMIT inquiries actually received per hour (default 5;
  // a mistyped form that comes back with errors doesn't count), and at most 30 tries of any kind
  // per 15 minutes so a script can't hammer the form. A blocked visitor keeps what they typed.
  const inquiryTooMany = (req, res) => renderInquiry(res, {
    status: 429, values: readInquiry(req.body || {}),
    submissionKey: /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(req.body?.submissionKey) ? req.body.submissionKey : undefined,
    errors: { form: 'We’ve received several inquiries from you in a short time. Please wait a while and try again, or email us directly.' },
  });
  const inquiryLimits = [
    rateLimit({ windowMs: 60 * 60 * 1000, limit: Number(process.env.INQUIRY_HOURLY_LIMIT) || 5, skipFailedRequests: true,
      standardHeaders: 'draft-8', legacyHeaders: false, handler: inquiryTooMany }),
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, handler: inquiryTooMany }),
  ];

  router.post('/inquiry', inquiryLimits, async (req, res) => {
    const values = readInquiry(req.body || {});
    const errors = validateInquiry(values);
    const submittedKey = req.body?.submissionKey;
    const submissionKey = typeof submittedKey === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(submittedKey) ? submittedKey : randomUUID();

    if (req.body?.website) errors.form = 'Please leave the website field empty.';
    const slotGone = 'That call time is no longer available. Choose another time, or send your inquiry without one.';
    let callAt = null;
    if (values.callAt) {
      try {
        callAt = await schedule.checkSlot(pool, values.callAt);
      } catch (error) {
        console.error('Could not check call time', error.code || error.name);
      }
      if (!callAt) errors.callAt = slotGone;
    }
    if (Object.keys(errors).length) {
      if (errors.callAt) values.callAt = '';
      return renderInquiry(res, { status: 422, values, errors, submissionKey });
    }

    if (demoMode) return renderInquiry(res, { values: readInquiry({}), receipt: 'demo', bookedCall: callAt ? schedule.whenLabel(callAt) : '' });

    try {
      if (!pool) throw new Error('Database is not configured.');
      const { saveInquiry } = require('../db/store');
      const inquiryId = await saveInquiry(pool, values, content.contact.name, submissionKey, callAt);
      if (inquiryId) await inquiryEmails(pool, inquiryId, values, callAt); // null = a retried form, already emailed
      const cookie = {
        httpOnly: true, sameSite: 'lax', secure: req.secure || app.get('env') === 'production', maxAge: 120_000, path: '/inquiry/received',
      };
      res.cookie('srca_inquiry_receipt', '1', cookie);
      if (callAt) res.cookie('srca_inquiry_call', callAt.toISOString(), cookie);
      else res.clearCookie('srca_inquiry_call', { path: '/inquiry/received' });
      return res.redirect(303, '/inquiry/received');
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'appointments_booked_slot_idx') {
        values.callAt = '';
        return renderInquiry(res, { status: 409, values, submissionKey, errors: { callAt: slotGone } });
      }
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
    const call = cookies.find((cookie) => cookie.startsWith('srca_inquiry_call='));
    const callAt = call ? new Date(decodeURIComponent(call.slice('srca_inquiry_call='.length))) : null;
    const bookedCall = callAt && !Number.isNaN(callAt.getTime()) ? schedule.whenLabel(callAt) : '';
    return renderInquiry(res, { values: readInquiry({}), receipt: 'saved', bookedCall });
  });

  // ---- Donate (/donate): the giving form itself. Amount, how often, where it goes, name and contact.
  // Saved as a pledge, then paid on Stripe Checkout (see lib/stripe.js). ----
  function renderQuickDonate(res, { status = 200, values, errors = {}, receipt = null, submissionKey = randomUUID(), cancelled = false }) {
    return res.status(status).render('donate', {
      page: 'donate', title: receipt ? 'Thank You | SR&C' : 'Donate | SR&C',
      description: 'Give once or monthly to Solomon Rise & Care and choose where your gift goes: schooling, clean water and shelter, or local jobs.',
      values, errors, receipt, submissionKey, presetAmounts, frequencies, designations,
      stripeEnabled: Boolean(payments.stripe()), cancelled,
    });
  }

  // Old address: the form used to live at /donate/quick. Keep links, bookmarks and in-flight Stripe
  // returns working by forwarding them (308 keeps a form POST a POST).
  router.get('/donate/quick/received', (req, res) => res.redirect(301, '/donate/received' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));
  router.all('/donate/quick', (req, res) => res.redirect(req.method === 'POST' ? 308 : 301, '/donate' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));

  router.use(['/donate', '/donate/received'], (req, res, next) => {
    res.set('Cache-Control', 'no-store'); // the form carries a one-time submission key
    next();
  });

  router.get('/donate', (req, res) => {
    renderQuickDonate(res, { values: readPledge({ amount: req.query.amount || '50', designation: req.query.for }), cancelled: req.query.cancelled === '1' });
  });

  router.post('/donate', async (req, res) => {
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
      const { savePledge, setPledgePaymentReference } = require('../db/store');
      await savePledge(pool, values, submissionKey);
      // Stripe connected: send the visitor to Stripe's secure payment page. The pledge row stays
      // Pending until the webhook (or the thank-you page) confirms payment.
      if (payments.stripe()) {
        const session = await payments.createCheckout({
          pledge: values, submissionKey, baseUrl: res.locals.baseUrl,
          designationLabel: designations.find((d) => d.key === values.designation)?.label,
        });
        await setPledgePaymentReference(pool, submissionKey, session.id);
        return res.redirect(303, session.url);
      }
      // No Stripe key: keep the pledge and let staff email a payment link.
      res.cookie('srca_pledge_receipt', `${values.amountCents}.${values.frequency}`, {
        httpOnly: true, sameSite: 'lax', secure: req.secure || app.get('env') === 'production', maxAge: 120_000, path: '/donate/received',
      });
      return res.redirect(303, '/donate/received');
    } catch (error) {
      console.error('Could not store donation pledge', error.code || error.name);
      return renderQuickDonate(res, {
        status: 503, values, submissionKey,
        errors: { form: 'We couldn’t receive your gift details right now. Your answers are still here so you can try again.' },
      });
    }
  });

  router.get('/donate/received', async (req, res, next) => {
    // Back from Stripe: ask Stripe what happened rather than trusting the URL.
    const sessionId = typeof req.query.session_id === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(req.query.session_id) ? req.query.session_id : '';
    if (sessionId && pool && payments.stripe()) {
      try {
        const session = await payments.stripe().checkout.sessions.retrieve(sessionId);
        if (!payments.isPaid(session)) return res.redirect('/donate?cancelled=1#give');
        const { setPledgeStatusByReference } = require('../db/store');
        await giftThanks(await setPledgeStatusByReference(pool, session.id, 'Received'));
        return renderQuickDonate(res, { values: readPledge({}), receipt: {
          amountCents: session.amount_total, frequency: session.mode === 'subscription' ? 'monthly' : 'one-time', paid: true,
        } });
      } catch (error) {
        console.error('Could not confirm Stripe payment', error.type || error.code || error.name);
        return next(error);
      }
    }
    const cookie = (req.get('cookie') || '').split(';').map((c) => c.trim())
      .find((c) => c.startsWith('srca_pledge_receipt='));
    const match = cookie && /^srca_pledge_receipt=(\d{1,10})\.(one-time|monthly)$/.exec(cookie);
    if (!pool || !match) return res.redirect('/donate');
    return renderQuickDonate(res, { values: readPledge({}), receipt: { amountCents: Number(match[1]), frequency: match[2] } });
  });

  // Stripe tells us about payments here (Dashboard > Developers > Webhooks). The body must stay raw
  // so the signature can be checked; anything without a valid signature is rejected. No CSRF token:
  // Stripe is the caller, and the signature is what proves it.
  router.post('/stripe/webhook', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const secret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
    if (!payments.stripe() || !secret || !pool) return res.status(503).send('Payments are not configured.');
    let event;
    try {
      event = payments.stripe().webhooks.constructEvent(req.body, req.get('stripe-signature'), secret);
    } catch {
      return res.status(400).send('Invalid signature.');
    }
    try {
      const { setPledgeStatusByReference } = require('../db/store');
      const session = event.data.object;
      if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') && payments.isPaid(session)) {
        await giftThanks(await setPledgeStatusByReference(pool, session.id, 'Received'));
      } else if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
        await setPledgeStatusByReference(pool, session.id, 'Cancelled');
      }
      return res.json({ received: true });
    } catch (error) {
      console.error('Stripe webhook failed', event.type, error.code || error.name);
      return res.status(500).send('Could not record the payment.'); // Stripe retries later
    }
  });

  return router;
};
