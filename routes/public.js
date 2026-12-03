// Public website pages.
const { Router } = require('express');
const { randomUUID } = require('node:crypto');
const content = require('../site-content');
const { readInquiry, validateInquiry, regions } = require('../inquiries');
const { readPledge, validatePledge, presetAmounts, frequencies, designations } = require('../pledges');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const payments = require('../lib/stripe');
const { listProjects } = require('../lib/projects');
const siteContent = require('../lib/siteContent');
const publicRenderers = require('../lib/publicRender');
const { mapRegions, mapFeed, mapPhoto } = require('../lib/publicWork');
const schedule = require('../lib/schedule');
const mailer = require('../lib/mailer');
const { money } = require('../lib/format');
const { createInquiryTriager } = require('../lib/adminAi');
const { triageInBackground } = require('../lib/inquiryTriage');

// The named contact and their email, as published in Site Content ("Contact & organization details").
const currentContact = async (pool) => siteContent.orgDetails(await siteContent.publishedSite(pool)).contact;

// Emails after an inquiry: a confirmation to the person, and an alert to the inquiry's owner (or to
// STAFF_ALERT_EMAIL when nobody owns it yet). Errors are logged and never shown to the visitor.
async function inquiryEmails(pool, inquiryId, values, callAt) {
  const typeLabel = content.inquiryTypes[values.type] || 'Inquiry';
  const bookedCall = callAt ? schedule.whenLabel(callAt) : '';
  const contactName = [values.firstName, values.middleName, values.lastName].filter(Boolean).join(' ');
  const contact = await currentContact(pool);
  await mailer.notify(values.email, mailer.buildInquiryReceived({
    firstName: values.firstName, typeLabel, bookedCall, contactEmail: contact.email, responseTime: contact.responseTime,
  }), { replyTo: contact.email });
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
async function giftThanks(gift, pool) {
  if (!gift) return;
  const contact = await currentContact(pool);
  await mailer.notify(gift.email, mailer.buildGiftThanks({
    firstName: gift.first_name, amount: money(gift.amount_cents), monthly: gift.frequency === 'monthly',
    designationLabel: gift.pillar_label, contactEmail: contact.email,
  }), { replyTo: contact.email });
}

module.exports = function publicRoutes({ pool, demoMode, app, triageInquiry = createInquiryTriager() }) {
  const router = Router();
  const render = publicRenderers({ pool });

  // Pages with wording from Site Content (admin). lib/publicRender.js renders them, so the staff
  // Preview and the live page always match. publishedSite() is cached for a few seconds.
  const site = () => siteContent.publishedSite(pool);
  const notFound = (res) => res.status(404).render('error', { title: 'Page not found', message: 'We could not find that page.' });

  // Every page's footer (and Privacy, Inquiry, Donate) shows the published contact and organization
  // details. Pages rendered through lib/publicRender.js get the same values from the same cache.
  router.use(async (req, res, next) => {
    Object.assign(res.locals, siteContent.orgDetails(await site()));
    next();
  });

  // Home, About, Founders and Accountability: wording from Site Content, drawn by lib/publicRender.js.
  router.get('/', async (req, res) => render.home(res, await site()));
  router.get('/about', async (req, res) => render.about(res, await site()));
  router.get('/about/founders', async (req, res) => render.founders(res, await site()));
  router.get('/accountability', async (req, res) => render.accountability(res, await site()));
  // Privacy policy (brief: "a published privacy policy, consent on every form"). The effective date
  // is set here so it is changed deliberately whenever the policy text changes.
  router.get('/privacy', (req, res) => res.render('privacy', {
    page: 'privacy', title: 'Privacy Policy | SR&C', effective: 'December 2, 2026',
    description: 'What Solomon Rise & Care collects, why, who it is shared with, and how to ask us to change or delete it.',
  }));

  // Old addresses from before "Businesses" became "Our Work". 301 = moved permanently, so search
  // engines and bookmarks update.
  router.get('/businesses', (req, res) => res.redirect(301, '/our-work'));
  router.get('/businesses/:slug', (req, res) => res.redirect(301, '/our-work/projects/' + encodeURIComponent(req.params.slug)));

  // Our Work: all three pillars and their projects.
  router.get('/our-work', async (req, res) => render.ourWork(res, await site()));

  const missingProject = (res) => res.status(404).render('error', {
    title: 'Page not found', message: 'We could not find that program or project.',
  });

  // One project's page. Two projects were renamed; their old addresses redirect to the new ones.
  router.get('/our-work/projects/:slug', async (req, res) => {
    const legacy = { 'classroom-support': 'education-support', 'water-tanks': 'water-shelter' }[req.params.slug];
    if (legacy) return res.redirect(301, '/our-work/projects/' + legacy);
    return (await render.project(res, await site(), req.params.slug)) || missingProject(res);
  });

  // One pillar's page (/our-work/education etc.). This comes after /our-work/projects/:slug so
  // "projects" is never mistaken for a pillar name.
  router.get('/our-work/:pillar', async (req, res) => (await render.pillar(res, await site(), req.params.pillar)) || missingProject(res));

  // Stories and news, written and published in Site Content.
  router.get('/stories', async (req, res) => render.stories(res, await site()));
  router.get('/stories/:slug', async (req, res) => (await render.story(res, await site(), req.params.slug)) || notFound(res));
  router.get('/news', async (req, res) => render.news(res, await site()));
  router.get('/news/:slug', async (req, res) => (await render.newsItem(res, await site(), req.params.slug)) || notFound(res));

  // Photos uploaded in Site Content are stored in the database. A withdrawn photo (or one whose
  // field-app consent was withdrawn) is gone at once: 404.
  router.get('/media/:id', async (req, res) => {
    if (!pool || !/^[1-9]\d{0,17}$/.test(req.params.id)) return notFound(res);
    const file = await siteContent.mediaFile(pool, req.params.id).catch(() => null);
    if (!file) return res.status(404).type('text').send('Not found');
    res.set({ 'Content-Type': file.mime_type, 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff',
      'Last-Modified': new Date(file.uploaded_at).toUTCString() });
    return res.send(file.bytes);
  });

  // Only approved field reports feed the map (lib/publicWork.js mapFeed).
  router.get('/impact-map', async (req, res) => {
    const [projects, feed] = await Promise.all([listProjects(pool), mapFeed(pool)]);
    const { regions, unplaced } = mapRegions(projects, feed);
    res.render('impact-map', {
      page: 'impact-map', title: 'Impact Map | SR&C',
      description: 'See SR&C projects and businesses across the Solomon Islands, with photos and results from approved field reports.',
      regions, unplaced, selectedArea: req.query.area,
    });
  });

  // Photos on the map: approved reports only, with consent still in place (otherwise 404).
  router.get('/impact-map/photos/:id', async (req, res) => {
    if (!/^[1-9]\d{0,17}$/.test(req.params.id)) return notFound(res);
    const bytes = await mapPhoto(pool, req.params.id).catch(() => null);
    if (!bytes) return res.status(404).type('text').send('Not found');
    res.set({ 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
    return res.type('image/jpeg').send(bytes);
  });

  // ---- Inquiry form (unchanged behaviour from the original index.js) ----
  // Shows the inquiry form (or its thank-you receipt). Loads the open call times for the scheduler;
  // if that fails the form still works, just without a call time to pick. Each form gets a random
  // submissionKey so a double-submitted form is only saved once.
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

  // Never cache inquiry pages: each form has its own one-time key, and the receipt is personal.
  router.use('/inquiry', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // The blank form. ?type=donor and ?source=home pre-select the type and record where they came from.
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

  // Submitting the inquiry form:
  //   1. read and check the answers (and the chosen call time, which must still be open)
  //   2. any problem: show the form again with the answers kept and errors beside each box
  //   3. save the inquiry (and its call) in one transaction, start AI triage in the background,
  //      and send the confirmation and staff alert emails
  //   4. redirect to the receipt page (so refreshing can't post the form again)
  router.post('/inquiry', inquiryLimits, async (req, res) => {
    const values = readInquiry(req.body || {});
    const errors = validateInquiry(values);
    // Keep the form's one-time key if it looks like a UUID; otherwise make a new one.
    const submittedKey = req.body?.submissionKey;
    const submissionKey = typeof submittedKey === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(submittedKey) ? submittedKey : randomUUID();

    // Spam trap ("honeypot"): "website" is a box hidden from people, so only bots fill it in.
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

    // Demo mode (no database): pretend it worked so the flow can be tried.
    if (demoMode) return renderInquiry(res, { values: readInquiry({}), receipt: 'demo', bookedCall: callAt ? schedule.whenLabel(callAt) : '' });

    try {
      if (!pool) throw new Error('Database is not configured.');
      const { saveInquiry } = require('../db/store');
      const inquiryId = await saveInquiry(pool, values, res.locals.contact.name, submissionKey, callAt);
      // AI triage runs after the response, so a slow or unavailable AI service never affects the visitor.
      if (inquiryId) triageInBackground(pool, inquiryId, triageInquiry);
      if (inquiryId) await inquiryEmails(pool, inquiryId, values, callAt); // null = a retried form, already emailed
      // Short-lived (2 minute) cookies let the receipt page show "received" and the booked call
      // time without putting anything personal in the URL.
      const cookie = {
        httpOnly: true, sameSite: 'lax', secure: req.secure || app.get('env') === 'production', maxAge: 120_000, path: '/inquiry/received',
      };
      res.cookie('srca_inquiry_receipt', '1', cookie);
      if (callAt) res.cookie('srca_inquiry_call', callAt.toISOString(), cookie);
      else res.clearCookie('srca_inquiry_call', { path: '/inquiry/received' });
      return res.redirect(303, '/inquiry/received');
    } catch (error) {
      // 23505 = unique index violation: someone else booked this exact call time a moment ago.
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

  // The thank-you receipt after submitting. Without the receipt cookie (e.g. a bookmarked link),
  // go back to the blank form.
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

  // The donation form. ?amount= and ?for=<pillar> pre-select the amount and where it goes;
  // ?cancelled=1 means they came back from Stripe without paying.
  router.get('/donate', (req, res) => {
    renderQuickDonate(res, { values: readPledge({ amount: req.query.amount || '50', designation: req.query.for }), cancelled: req.query.cancelled === '1' });
  });

  // Submitting the donation form: check it, save it as a pledge, then send them to Stripe to pay
  // (or, with no Stripe key, to a receipt saying staff will follow up).
  router.post('/donate', async (req, res) => {
    const values = readPledge(req.body || {});
    const errors = validatePledge(values);
    // The form's one-time key, so a double-submit saves only one pledge.
    const submittedKey = req.body?.submissionKey;
    const submissionKey = typeof submittedKey === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(submittedKey) ? submittedKey : randomUUID();

    if (req.body?.website) errors.form = 'Please leave the website field empty.'; // spam trap, as on the inquiry form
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

  // The thank-you page: either back from Stripe (?session_id=...) or the no-Stripe receipt cookie.
  router.get('/donate/received', async (req, res, next) => {
    // Back from Stripe: ask Stripe what happened rather than trusting the URL.
    const sessionId = typeof req.query.session_id === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(req.query.session_id) ? req.query.session_id : '';
    if (sessionId && pool && payments.stripe()) {
      try {
        const session = await payments.stripe().checkout.sessions.retrieve(sessionId);
        if (!payments.isPaid(session)) return res.redirect('/donate?cancelled=1#give');
        const { setPledgeStatusByReference } = require('../db/store');
        await giftThanks(await setPledgeStatusByReference(pool, session.id, 'Received'), pool);
        return renderQuickDonate(res, { values: readPledge({}), receipt: {
          amountCents: session.amount_total, frequency: session.mode === 'subscription' ? 'monthly' : 'one-time', paid: true,
        } });
      } catch (error) {
        console.error('Could not confirm Stripe payment', error.type || error.code || error.name);
        return next(error);
      }
    }
    // No Stripe: the receipt cookie holds "<cents>.<frequency>" for the thank-you message.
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
        await giftThanks(await setPledgeStatusByReference(pool, session.id, 'Received'), pool);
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
