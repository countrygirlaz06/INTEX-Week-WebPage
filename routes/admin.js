// Admin area: create accounts, choose each person's account type, disable, resend invitations.
// Admins can change things. Editors and viewers can look but not change (read-only).
//
// Also in this file (in order): the Overview page, Users & Roles, the Inquiry CRM (list, CSV
// export, detail page, email replies, editing, owner/status, AI triage, notes and contacts),
// field entry review, donations, the call Calendar, and the Activity Log.
const { randomUUID } = require('node:crypto');
const { Router, json } = require('express');
const { rateLimit } = require('express-rate-limit');
const passwords = require('../lib/passwords');
const mailer = require('../lib/mailer');
const { audit } = require('../lib/audit');
const { roleKeys, ROLE_INFO } = require('../lib/roles');
const { recentInquiryContacts } = require('../lib/inquirySource');
const { withTransaction } = require('../lib/db');
const dashboard = require('../lib/adminOverview');
const crm = require('../lib/crm');
const users = require('../lib/adminUsers');
const mfa = require('../lib/mfa');
const schedule = require('../lib/schedule');
const { inquiryTypes, pillars: sitePillars } = require('../site-content');
const siteContent = require('../lib/siteContent');
// The contact email published in Site Content ("Contact & organization details"); replies go there.
const contactEmail = async (pool) => siteContent.orgDetails(await siteContent.publishedSite(pool)).contact.email;
// Pillar key -> label, e.g. { education: 'Education', ... }.
const pillarLabels = Object.fromEntries(sitePillars.map((p) => [p.key, p.label]));
const { readInquiry, validateInquiry, regions } = require('../inquiries');
const { createInquiryDrafter, createInquiryTriager, TRIAGE_PILLARS, TRIAGE_VALUES } = require('../lib/adminAi');
const triage = require('../lib/inquiryTriage');
const { claimReply, readReply, replyLimits, validReplyKey, validRecipient } = require('../lib/inquiryReplies');
const docs = require('../lib/docs');

const INVITE_HOURS = 72; // an invitation link works for 3 days
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLEDGE_STATUSES = ['Pending', 'Received', 'Cancelled']; // must match donation_pledges.status in db/schema.sql

// The AI drafter, mailer and triager can be swapped for fakes in tests.
module.exports = function adminRoutes({
  pool, auth, csrf, draftInquiryReply = createInquiryDrafter(), inquiryMailer = mailer, triageInquiry = createInquiryTriager(),
}) {
  const router = Router();
  if (!pool) return router;

  // viewers = any staff account (read-only pages); adminOnly = pages and actions that change things.
  const viewers = auth.requireRole('admin', 'editor', 'viewer');
  const adminOnly = auth.requireRole('admin');
  // Back to Users & Roles, keeping the admin's search and filters.
  const backToUsers = (req, res) => res.redirect(`/admin/users${users.queryString(users.filters(req.body))}`);

  // The accounts matching the Users & Roles filters.
  async function loadPage(filters) {
    return users.list(pool, filters);
  }

  // Shows the Users & Roles page (extra = an open edit form, errors, etc.).
  const renderAdmin = async (req, res, extra = {}) => res.render('admin/users', await pageData(req, extra));

  // For every admin page: never cache (they hold private data), and give the views two date
  // formatters in Solomon Islands time.
  router.use('/admin', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.locals.callWhen = (value) => (value ? schedule.whenLabel(new Date(value)) : '');
    res.locals.adminWhen = (value) => value ? new Date(value).toLocaleString('en-GB', {
      timeZone: 'Pacific/Guadalcanal', dateStyle: 'medium', timeStyle: 'short',
    }) : 'No entries yet';
    next();
  });

  // Sidebar notifications: New inquiries this person hasn't opened yet, and the newest few to list.
  // Opening an inquiry is recorded first, so it is already off the bell on the page that shows it.
  router.use('/admin', async (req, res, next) => {
    try {
      if (!req.user) return next();
      const opened = req.method === 'GET' && /^\/inquiries\/([1-9]\d{0,18})$/.exec(req.path);
      if (opened && BigInt(opened[1]) <= 9223372036854775807n) {
        await dashboard.markInquirySeen(pool, req.user.user_id, opened[1]);
      }
      const [count, recent] = await Promise.all([
        dashboard.unseenInquiryCount(pool, req.user.user_id),
        dashboard.newInquiries(pool, req.user.user_id, 5),
      ]);
      res.locals.newInquiryCount = count;
      res.locals.newInquiries = recent;
    } catch (err) {
      // The bell is a nice-to-have: if it fails, show no notifications rather than break the page.
      res.locals.newInquiryCount = 0;
      res.locals.newInquiries = [];
    }
    next();
  });

  // ---------- Overview (the admin home page) ----------
  router.get('/admin', viewers, async (req, res) => {
    const [data, siteWaiting] = await Promise.all([dashboard.overview(pool), require('../lib/siteContent').waitingCount(pool)]);
    res.render('admin/overview', {
      page: 'admin', section: 'overview', title: 'Overview | SR&C Admin', ...data, siteWaiting,
    });
  });

  // ---------- Users & Roles ----------
  router.get('/admin/users', viewers, (req, res) => renderAdmin(req, res));

  // Resources: the admin guide for all staff; the runbook, README and S3 guide for admins only
  // (they describe the infrastructure). Rendered from the Markdown files in the repo (lib/docs.js).
  router.get('/admin/resources', viewers, (req, res) => res.render('admin/resources', {
    page: 'admin', section: 'resources', title: 'Resources | SR&C Admin', docs: docs.forRole(req.user.role_key), doc: null,
  }));
  router.get('/admin/resources/:slug', viewers, (req, res) => {
    const doc = docs.find(req.params.slug);
    if (!doc || !doc.roles.includes(req.user.role_key)) {
      return res.status(doc ? 403 : 404).render('error', {
        page: 'admin', title: doc ? 'Admins only' : 'Page not found',
        message: doc ? 'This document is for admins. Ask an SR&C admin if you need it.' : 'We could not find that document.',
      });
    }
    return res.render('admin/resources', {
      page: 'admin', section: 'resources', title: `${doc.title} | SR&C Admin`, docs: docs.forRole(req.user.role_key), doc, body: docs.load(doc),
    });
  });

  const missingAccount = (res) => res.status(404).render('error', {
    page: 'admin', title: 'Account not found', message: 'This account could not be found.',
  });

  // Everything the Create Account page needs: a blank form (partner by default), the account
  // types, and recent inquiry contacts to pick from.
  async function createData(req, extra = {}) {
    const filters = users.filters(req.method === 'POST' ? req.body : req.query);
    return {
      page: 'admin', section: 'users', title: 'Create Account | SR&C Admin',
      filters, listQuery: users.queryString(filters), roleKeys, ROLE_INFO,
      contacts: await recentInquiryContacts(pool),
      form: { first_name: '', middle_name: '', last_name: '', phone: '', email: '', organization: '', role_key: 'partner' }, formError: '', ...extra,
    };
  }

  // The Create Account page.
  router.get('/admin/users/new', adminOnly, async (req, res) => {
    res.render('admin/create-user', await createData(req));
  });

  // Keep older Manage links working by opening that row on the Users page.
  router.get('/admin/users/:id/manage', adminOnly, async (req, res) => {
    const account = await users.find(pool, req.params.id);
    if (!account) return missingAccount(res);
    return res.redirect(users.editUrl(users.filters(req.query), account.user_id));
  });

  // Save email and account type together, only after an explicit Save record submission.
  router.post('/admin/users/:id', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    const account = await users.find(pool, id);
    if (!account) return missingAccount(res);
    const filters = users.filters(req.body);
    const editForm = {
      email: typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '',
      role_key: typeof req.body.role_key === 'string' ? req.body.role_key : '',
    };
    // The page can save by script (JSON) or by a normal form post (HTML page); both are handled.
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    const invalid = async (status, message, current = account) => {
      if (wantsJson) return res.status(status).json({ error: message, current });
      return res.status(status).render('admin/users', await pageData(req, {
        editingId: id, editAccount: current, editForm, editError: message,
      }));
    };
    if (editForm.email.length > 254 || !EMAIL_RE.test(editForm.email) || /[\x00-\x1f\x7f]/.test(editForm.email)) {
      return invalid(422, 'Enter a valid email address of 254 characters or fewer.');
    }
    if (!roleKeys.includes(editForm.role_key)) return invalid(422, 'Choose a valid account type.');
    let result;
    try {
      result = await withTransaction(pool, async (client) => {
        const current = await users.find(client, id, true);
        if (!current) return { kind: 'missing' };
        // The form sends the values it was opened with. If the saved ones differ, someone else
        // changed the account meanwhile ("stale"), so don't overwrite their change.
        if (current.email !== req.body.original_email || current.role_key !== req.body.original_role) {
          return { kind: 'stale', current };
        }
        const emailChanged = current.email !== editForm.email;
        const roleChanged = current.role_key !== editForm.role_key;
        if (String(id) === String(req.user.user_id) && roleChanged) return { kind: 'self' };
        if (!emailChanged && !roleChanged) return { kind: 'unchanged' };
        await client.query(`UPDATE srca.users SET email = $2,
          role_id = (SELECT role_id FROM srca.roles WHERE role_key = $3) WHERE user_id = $1`,
        [id, editForm.email, editForm.role_key]);
        // New email: links already sent to the old address stop working.
        if (emailChanged) {
          await client.query('UPDATE srca.auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [id]);
        }
        // Sign other sessions out after an identity or access change. Keep this admin's session.
        await client.query(`DELETE FROM srca.session WHERE sess->>'userId' = $1 AND sid <> $2`,
          [id, req.sessionID || '']);
        const changes = {};
        if (emailChanged) changes.email = { from: current.email, to: editForm.email };
        if (roleChanged) changes.role = { from: current.role_key, to: editForm.role_key };
        await client.query(`INSERT INTO srca.audit_log (actor_user_id, action, target_user_id, detail, ip)
          VALUES ($1, 'account_updated', $2, $3, $4)`,
        [req.user.user_id, id, JSON.stringify({ changes }), req.ip || null]);
        return { kind: 'saved' };
      });
    } catch (error) {
      // 23505 = unique index violation: the email belongs to another account.
      if (error.code === '23505') return invalid(422, 'An account with that email already exists. Choose another email.');
      throw error;
    }
    if (result.kind === 'missing') return missingAccount(res);
    if (result.kind === 'stale') return invalid(409, 'This account changed after you opened it. Review your entries against the current saved values below, then save again.', result.current);
    if (result.kind === 'self') return invalid(422, 'You cannot change your own account type. Ask another admin.');
    const message = result.kind === 'saved' ? 'Account record saved.' : 'No changes to save.';
    if (wantsJson) return res.json({ message, account: await users.find(pool, id) });
    req.session.flash = { type: 'ok', text: message };
    return res.redirect(`/admin/users${users.queryString(filters)}`);
  });

  // CRM filters accept only known inquiry types and pillar keys.
  async function crmFilters(source) {
    const { rows: pillars } = await pool.query('SELECT pillar_key, label FROM srca.pillars ORDER BY pillar_id');
    const filters = dashboard.inquiryFilters(source, { types: Object.keys(inquiryTypes), pillars: pillars.map((p) => p.pillar_key) });
    return { filters, pillars };
  }
  // Admins and editors keep the conversation going (notes, extra contacts); viewers only read.
  const noteTakers = auth.requireRole('admin', 'editor');
  const canNote = (user) => ['admin', 'editor'].includes(user.role_key);

  // AI triage accuracy (brief: overrides are logged to measure accuracy). Never breaks the page.
  async function triageAccuracy() {
    try { return await triage.accuracy(pool); } catch (error) {
      console.error('Could not load triage accuracy', error.code || error.name);
      return null;
    }
  }

  // ---------- Inquiry CRM ----------
  // The list, with filters, owner dropdowns (admins), and AI triage accuracy (admins).
  router.get('/admin/inquiries', viewers, async (req, res) => {
    const { filters, pillars } = await crmFilters(req.query);
    res.render('admin/inquiries', {
      triageAccuracy: req.user.role_key === 'admin' ? await triageAccuracy() : null,
      page: 'admin', section: 'inquiries', title: 'Inquiry CRM | SR&C Admin',
      filters, statuses: dashboard.INQUIRY_STATUSES, inquiryTypes, pillars,
      ...(await dashboard.inquiryList(pool, filters, req.user.user_id)),
      query: dashboard.inquiryQuery(filters), businessDays: dashboard.BUSINESS_DAYS,
      canEdit: req.user.role_key === 'admin', canExport: req.user.role_key === 'admin',
      owners: await dashboard.inquiryOwners(pool),
    });
  });

  // CSV export of the CRM, admins only (brief). Uses the same filters as the list, with no
  // 100-row limit, and records who exported what in the activity log.
  router.get('/admin/inquiries/export.csv', adminOnly, async (req, res) => {
    const { filters } = await crmFilters(req.query);
    const rows = await crm.exportRows(pool, filters, req.user.user_id);
    const activeFilters = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    await audit(pool, req, 'crm_exported', null, { rows: rows.length, filters: activeFilters });
    const stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Guadalcanal' });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="srca-inquiries-${stamp}.csv"`,
    });
    res.send(crm.toCsv(rows, inquiryTypes));
  });

  // Validate as text first: bigint IDs must not lose precision in JavaScript.
  const validRecordId = (id) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
  // One inquiry's details, or null for a bad or unknown id.
  const loadInquiry = (id) => validRecordId(id) ? dashboard.inquiryDetail(pool, id) : null;
  const missingInquiry = (res) => res.status(404).render('error', {
    page: 'admin', title: 'Inquiry not found', message: 'This inquiry could not be found.',
  });
  // Shows one inquiry's page: its details, AI triage, notes, extra contacts, other inquiries from
  // the same email, and (admins) the owner/status form and the reply box. `reply` and `crmForm`
  // carry back what was typed when re-showing the page with an error.
  async function renderInquiry(req, res, inquiry, { status = 200, reply, crmForm } = {}) {
    const canEdit = req.user.role_key === 'admin';
    const id = inquiry.inquiry_id;
    const [notes, contacts, related] = await Promise.all([crm.notes(pool, id), crm.contacts(pool, id), crm.related(pool, id)]);
    let aiTriage = null, triageError = false;
    try { aiTriage = await triage.load(pool, id); } catch (error) {
      console.error('Could not load inquiry triage', error.code || error.name);
      triageError = true;
    }
    return res.status(status).render('admin/inquiry', {
      page: 'admin', section: 'inquiries', title: 'Inquiry | SR&C Admin', inquiry,
      statuses: dashboard.INQUIRY_STATUSES, canEdit,
      aiTriage, triageError, triagePillars: TRIAGE_PILLARS, triageValues: TRIAGE_VALUES, pillarLabels,
      owners: canEdit ? await dashboard.inquiryOwners(pool) : [],
      canReply: canEdit && inquiry.consent_to_contact && validRecipient(inquiry.email),
      canSendReply: canEdit && inquiryMailer.configured(),
      reply: { subject: '', body: '', error: '', key: randomUUID(), locked: false, ...reply },
      replyLimits,
      // CRM: staff notes, extra contacts and other inquiries from the same email.
      notes, contacts, related, inquiryTypes, canNote: canNote(req.user), noteMax: crm.NOTE_MAX,
      contactErrors: {}, contactValues: {}, noteError: '', noteValue: '', businessDays: dashboard.BUSINESS_DAYS,
      ...crmForm,
    });
  }

  // One inquiry's page.
  router.get('/admin/inquiries/:id', viewers, async (req, res) => {
    const inquiry = await loadInquiry(req.params.id);
    return inquiry ? renderInquiry(req, res, inquiry) : missingInquiry(res);
  });

  // "Draft with AI" in the reply box (called by the page's script, answers JSON). 12 drafts per
  // admin every 5 minutes. Only for inquiries that agreed to be contacted.
  router.post('/admin/inquiries/:id/reply/draft', adminOnly, json({ limit: '2kb' }), csrf.verify,
    rateLimit({ windowMs: 5 * 60 * 1000, limit: 12, keyGenerator: req => String(req.user.user_id),
      standardHeaders: 'draft-8', legacyHeaders: false,
      handler: (req, res) => res.status(429).json({ error: 'Please wait a few minutes before generating more drafts.' }) }),
    async (req, res) => {
      const inquiry = await loadInquiry(req.params.id);
      if (!inquiry) return res.status(404).json({ error: 'This inquiry could not be found.' });
      if (!inquiry.consent_to_contact || !validRecipient(inquiry.email)) {
        return res.status(422).json({ error: 'This inquiry needs a valid email address and permission to contact.' });
      }
      try {
        return res.json(await draftInquiryReply(inquiry));
      } catch (error) {
        if (!error.status) console.error('Could not draft inquiry reply', error.code || error.name);
        return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not generate a draft. Please try again.' });
      }
    });

  // Sending a reply email. The reply is "claimed" in the database first (lib/inquiryReplies.js),
  // so the same reply can never be sent twice, even if the button is pressed again. If the email
  // service doesn't confirm the send, the reply box is locked and staff are told to check first.
  router.post('/admin/inquiries/:id/reply', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    const inquiry = await loadInquiry(id);
    if (!inquiry) return missingInquiry(res);
    const { subject, body, error } = readReply(req.body || {});
    const { reply_key: key, recipient } = req.body || {};
    const validKey = validReplyKey(key);
    const failReply = (status, error, { current = inquiry, locked = false } = {}) => renderInquiry(req, res, current, {
      status, reply: { subject, body, error, key: validKey ? key : randomUUID(), locked },
    });
    if (error || !validKey) return failReply(422, error || 'Review the reply and try sending again.');
    if (!inquiryMailer.configured()) return failReply(503, 'Email sending is unavailable. Ask an administrator to check the email configuration.');

    const claim = await claimReply(pool, req, id, key, recipient);
    if (claim === 'missing') return missingInquiry(res);
    if (claim === 'changed' || claim === 'unavailable') {
      const current = await loadInquiry(id);
      if (!current) return missingInquiry(res);
      return failReply(409, 'The contact details changed. Review the current email address before sending.', { current });
    }
    if (claim === 'duplicate') return failReply(409, 'This reply has already been submitted. Check the activity log before sending another reply.', { locked: true });

    let result;
    try {
      result = await inquiryMailer.send({ address: recipient }, { subject, text: body }, { replyTo: await contactEmail(pool) });
      if (!result.delivered) throw new Error('Email not accepted');
    } catch (error) {
      console.error('Could not confirm inquiry reply send', error.code || error.name);
      await audit(pool, req, 'inquiry_reply_unconfirmed', null, { inquiry_id: id });
      return failReply(502, 'The email service could not confirm this send. Check with your team before sending the reply again.', { locked: true });
    }
    await audit(pool, req, 'inquiry_reply_sent', null, {
      inquiry_id: id, mail_provider: result.provider, message_id: result.messageId,
    });
    req.session.flash = {
      type: 'ok', toast: true, text: result.provider === 'ses'
        ? 'Amazon SES accepted the reply for delivery.'
        : 'Reply sent to the email service.',
    };
    return res.redirect(303, `/admin/inquiries/${id}#inquiry-reply`);
  });

  // Admins correct what was submitted on the inquiry form (same fields and checks as the public form).
  const renderInquiryEdit = (res, { status = 200, inquiryId, values, errors = {} }) => res.status(status).render('admin/inquiry-edit', {
    page: 'admin', section: 'inquiries', title: 'Edit Inquiry | SR&C Admin', inquiryId, values, errors, regions,
  });

  // The Edit Details form, filled in with the inquiry as saved.
  router.get('/admin/inquiries/:id/edit', adminOnly, async (req, res) => {
    const id = req.params.id;
    const loaded = validRecordId(id) ? await dashboard.inquiryFormValues(pool, id) : null;
    if (!loaded) return missingInquiry(res);
    return renderInquiryEdit(res, { inquiryId: id, values: loaded.values });
  });

  // Saving Edit Details: same checks as the public form. Only changed fields are written, and
  // their names go in the activity log.
  router.post('/admin/inquiries/:id/edit', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    if (!validRecordId(id)) return missingInquiry(res);
    const values = readInquiry({ ...req.body, consent: 'yes' }); // consent was given on the original form
    const errors = validateInquiry(values);
    if (Object.keys(errors).length) return renderInquiryEdit(res, { status: 422, inquiryId: id, values, errors });
    const changed = await withTransaction(pool, async (client) => {
      // Lock the inquiry so two admins saving at once can't mix their changes.
      await client.query('SELECT 1 FROM srca.inquiries WHERE inquiry_id = $1 FOR UPDATE', [id]);
      const before = await dashboard.inquiryFormValues(client, id);
      if (!before) return null;
      return dashboard.updateInquiryDetails(client, id, before, values);
    });
    if (!changed) return missingInquiry(res);
    if (changed.length) await audit(pool, req, 'inquiry_edited', null, { inquiry_id: id, fields: changed });
    req.session.flash = { type: 'ok', text: changed.length ? 'Inquiry details saved.' : 'No changes to save.' };
    return res.redirect(`/admin/inquiries/${id}`);
  });

  // Re-show the inquiry page with a form error (note or contact) instead of losing what was typed.
  async function inquiryWithError(req, res, id, crmForm) {
    const inquiry = await loadInquiry(id);
    return inquiry ? renderInquiry(req, res, inquiry, { status: 422, crmForm }) : missingInquiry(res);
  }

  // Staff notes on an inquiry (calls, emails, next steps). Internal only.
  router.post('/admin/inquiries/:id/notes', noteTakers, csrf.verify, async (req, res) => {
    const id = req.params.id;
    if (!validRecordId(id)) return missingInquiry(res);
    const note = crm.readNote(req.body);
    if (note.error) return inquiryWithError(req, res, id, { noteError: note.error, noteValue: String(req.body.note || '').slice(0, crm.NOTE_MAX + 200) });
    const noteId = await crm.addNote(pool, id, req.user.user_id, note.text);
    if (!noteId) return missingInquiry(res);
    await audit(pool, req, 'inquiry_note_added', null, { inquiry_id: id, note_id: noteId });
    req.session.flash = { type: 'ok', text: 'Note added.' };
    return res.redirect(`/admin/inquiries/${id}#notes`);
  });

  // Deleting a note (only its author or an admin).
  router.post('/admin/inquiries/:id/notes/:noteId/delete', noteTakers, csrf.verify, async (req, res) => {
    const { id, noteId } = req.params;
    if (!validRecordId(id) || !validRecordId(noteId)) return missingInquiry(res);
    const removed = await crm.deleteNote(pool, id, noteId, req.user);
    if (removed) await audit(pool, req, 'inquiry_note_deleted', null, { inquiry_id: id, note_id: noteId, preview: removed.preview });
    req.session.flash = removed ? { type: 'ok', text: 'Note deleted.' } : { type: 'err', text: 'Only the person who wrote a note, or an admin, can delete it.' };
    return res.redirect(`/admin/inquiries/${id}#notes`);
  });

  // More people at the same organization, beyond whoever filled in the form.
  router.post('/admin/inquiries/:id/contacts', noteTakers, csrf.verify, async (req, res) => {
    const id = req.params.id;
    if (!validRecordId(id)) return missingInquiry(res);
    const { values, errors } = crm.readContact(req.body);
    if (Object.keys(errors).length) return inquiryWithError(req, res, id, { contactErrors: errors, contactValues: values });
    const contactId = await crm.addContact(pool, id, req.user.user_id, values);
    if (!contactId) return missingInquiry(res);
    await audit(pool, req, 'inquiry_contact_added', null, { inquiry_id: id, contact_id: contactId, name: values.full_name });
    req.session.flash = { type: 'ok', text: `${values.full_name} added as a contact.` };
    return res.redirect(`/admin/inquiries/${id}#contacts`);
  });

  // Removing an extra contact.
  router.post('/admin/inquiries/:id/contacts/:contactId/delete', noteTakers, csrf.verify, async (req, res) => {
    const { id, contactId } = req.params;
    if (!validRecordId(id) || !validRecordId(contactId)) return missingInquiry(res);
    const removed = await crm.deleteContact(pool, id, contactId);
    if (removed) await audit(pool, req, 'inquiry_contact_removed', null, { inquiry_id: id, contact_id: contactId, name: removed.full_name });
    req.session.flash = removed ? { type: 'ok', text: `${removed.full_name} removed.` } : { type: 'err', text: 'That contact was already removed.' };
    return res.redirect(`/admin/inquiries/${id}#contacts`);
  });

  // Admins assign an owner and move the inquiry through its status. The Inquiry CRM list
  // sends only an owner (status unchanged) plus its filters, and goes back to the list.
  router.post('/admin/inquiries/:id', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    const validId = validRecordId(id);
    const fromList = req.body.from === 'list';
    const status = fromList ? null : String(req.body.status || ''); // null = keep the current status
    const ownerRaw = String(req.body.owner_id || '');
    const listQuery = dashboard.inquiryQuery((await crmFilters(req.body)).filters);
    const back = fromList ? `/admin/inquiries${listQuery}#inquiry-${validId ? id : ''}`
      : validId ? `/admin/inquiries/${id}` : '/admin/inquiries';
    const ownerIds = (await dashboard.inquiryOwners(pool)).map((o) => String(o.user_id));
    if (!validId || (!fromList && !dashboard.INQUIRY_STATUSES.includes(status)) || (ownerRaw && !ownerIds.includes(ownerRaw))) {
      req.session.flash = { type: 'err', text: 'Choose a valid owner and status.' };
      return res.redirect(back);
    }
    const ownerId = ownerRaw || null; // '' (no owner chosen) is saved as "unassigned"
    // One statement that updates the inquiry and also returns the old values (from the locked
    // "old" sub-query), so the activity log can record what changed from and to.
    const { rows } = await pool.query(
      `UPDATE srca.inquiries i SET status = COALESCE($2, old.status), owner_id = $3
         FROM (SELECT status, owner_id FROM srca.inquiries WHERE inquiry_id = $1 FOR UPDATE) old
        WHERE i.inquiry_id = $1
        RETURNING old.status AS old_status, old.owner_id AS old_owner, i.status AS new_status`,
      [id, status, ownerId],
    );
    if (!rows.length) return res.redirect('/admin/inquiries');
    const changed = rows[0].old_status !== rows[0].new_status || String(rows[0].old_owner ?? '') !== ownerRaw;
    if (changed) {
      await audit(pool, req, 'inquiry_updated', ownerId, {
        inquiry_id: id, status: { from: rows[0].old_status, to: rows[0].new_status },
        owner_id: { from: rows[0].old_owner, to: ownerId },
      });
    }
    if (String(rows[0].old_owner ?? '') !== ownerRaw) await notifyNewOwner(req, id, ownerId);
    const savedText = fromList ? 'Owner saved.' : 'Inquiry saved.';
    req.session.flash = { type: 'ok', text: changed ? savedText : 'No changes to save.' };
    return res.redirect(back);
  });

  // Admins delete spam and test inquiries (the "D" in CRUD). Notes, contacts, replies, triage and any
  // booked call go with it (ON DELETE CASCADE). The activity log keeps who deleted which inquiry, but
  // only its type and received date, not the person's details.
  router.post('/admin/inquiries/:id/delete', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    if (!validRecordId(id)) return missingInquiry(res);
    const { rows } = await pool.query(
      'DELETE FROM srca.inquiries WHERE inquiry_id = $1 RETURNING inquiry_type, status, received_at', [id]);
    if (!rows.length) return missingInquiry(res);
    await audit(pool, req, 'inquiry_deleted', null, { inquiry_id: id, type: rows[0].inquiry_type, status: rows[0].status, received_at: rows[0].received_at });
    req.session.flash = { type: 'ok', text: 'Inquiry deleted.' };
    return res.redirect('/admin/inquiries');
  });

  // A new owner (other than the admin making the change) gets an email.
  async function notifyNewOwner(req, id, ownerId) {
    if (!ownerId || String(ownerId) === String(req.user.user_id)) return;
    const { rows: info } = await pool.query(
      `SELECT u.email, u.first_name, i.inquiry_type, concat_ws(' ', i.first_name, i.middle_name, i.last_name) AS contact_name
         FROM srca.users u, srca.inquiries i WHERE u.user_id = $1 AND i.inquiry_id = $2`, [ownerId, id]);
    if (info[0]) {
      await mailer.notify(info[0].email, mailer.buildInquiryAssigned({
        firstName: info[0].first_name, contactName: info[0].contact_name,
        typeLabel: inquiryTypes[info[0].inquiry_type] || info[0].inquiry_type, inquiryId: id,
      }));
    }
  }

  // ---- AI triage (brief: classify, flag spam, suggest an owner; staff override, overrides logged) ----
  // Run (or re-run) triage now. A new suggestion replaces the old one and needs a fresh review.
  router.post('/admin/inquiries/:id/triage/run', adminOnly, csrf.verify,
    rateLimit({ windowMs: 5 * 60 * 1000, limit: 12, keyGenerator: req => String(req.user.user_id),
      standardHeaders: 'draft-8', legacyHeaders: false,
      handler: (req, res) => {
        req.session.flash = { type: 'err', text: 'Please wait a few minutes before running triage again.' };
        return res.redirect(`/admin/inquiries/${validRecordId(req.params.id) ? req.params.id : ''}`);
      } }),
    async (req, res) => {
      const id = req.params.id;
      if (!validRecordId(id) || !(await loadInquiry(id))) return missingInquiry(res);
      let result;
      try { result = await triage.runTriage(pool, id, triageInquiry); } catch (error) {
        console.error('Could not store inquiry triage', error.code || error.name);
        result = { error: 'AI triage could not be saved. Please try again.' };
      }
      await audit(pool, req, 'inquiry_triage_run', null, { inquiry_id: id, ok: !result.error });
      req.session.flash = result.error ? { type: 'err', text: `AI triage unavailable: ${result.error}` } : { type: 'ok', text: 'AI triage updated. Review the suggestion below.' };
      return res.redirect(`/admin/inquiries/${id}#triage`);
    });

  // Staff accept the AI suggestion or set their own values. Differences are logged as overrides,
  // and the owner chosen here becomes the inquiry's owner.
  router.post('/admin/inquiries/:id/triage', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    if (!validRecordId(id)) return missingInquiry(res);
    const back = `/admin/inquiries/${id}#triage`;
    const ownerIds = (await dashboard.inquiryOwners(pool)).map((o) => String(o.user_id));
    // "Accept" uses the AI's values as they are; otherwise read the values staff chose.
    let review;
    if (req.body.accept === 'yes') {
      const row = await triage.load(pool, id);
      if (!row || row.status !== 'done') {
        req.session.flash = { type: 'err', text: 'There is no AI suggestion to accept. Run triage first.' };
        return res.redirect(back);
      }
      review = { values: { type: row.ai_type, pillars: row.ai_pillars, value: row.ai_value, spam: row.ai_spam,
        owner_id: row.ai_owner_id && ownerIds.includes(String(row.ai_owner_id)) ? String(row.ai_owner_id) : null } };
    } else {
      review = triage.readReview(req.body, { types: Object.keys(inquiryTypes), pillars: TRIAGE_PILLARS, values: TRIAGE_VALUES, owners: ownerIds });
    }
    if (review.error) {
      req.session.flash = { type: 'err', text: review.error };
      return res.redirect(back);
    }
    const ownerId = review.values.owner_id;
    const saved = await withTransaction(pool, async (client) => {
      const result = await triage.saveReview(client, id, req.user.user_id, review.values);
      if (!result) return null;
      if (!ownerId) return { ...result, oldOwner: null, kept: true }; // no owner chosen: keep the current one
      const { rows } = await client.query(`UPDATE srca.inquiries i SET owner_id = $2
          FROM (SELECT owner_id FROM srca.inquiries WHERE inquiry_id = $1 FOR UPDATE) old
         WHERE i.inquiry_id = $1 RETURNING old.owner_id AS old_owner`, [id, ownerId]);
      return { ...result, oldOwner: rows[0]?.old_owner ?? null };
    });
    if (!saved) {
      req.session.flash = { type: 'err', text: 'There is no AI suggestion to review. Run triage first.' };
      return res.redirect(back);
    }
    await audit(pool, req, 'inquiry_triage_reviewed', ownerId, {
      inquiry_id: id, accepted: !saved.overrides.length, overrides: saved.overrides,
    });
    const ownerChanged = !saved.kept && String(saved.oldOwner ?? '') !== String(ownerId);
    if (ownerChanged) {
      await audit(pool, req, 'inquiry_updated', ownerId, { inquiry_id: id, owner_id: { from: saved.oldOwner, to: ownerId }, via: 'triage' });
      await notifyNewOwner(req, id, ownerId);
    }
    req.session.flash = { type: 'ok', text: saved.overrides.length
      ? `Triage saved. Changed from the AI suggestion: ${saved.overrides.map((field) => triage.FIELD_LABELS[field]).join(', ')}.`
      : 'Triage saved. AI suggestion accepted.' };
    return res.redirect(back);
  });

  // Calendar: calls visitors booked from the inquiry form, two weeks at a time, plus the
  // weekly hours that decide which times the form offers. Admins edit hours and cancel calls.
  const CAL_DAYS = 14;
  // True for a real YYYY-MM-DD date (also used by the Activity Log filters below).
  const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  // view 'calendar' (the default): one week as a time grid. view 'list': two weeks as a list.
  const calendarUrl = (view, start, editHours = false) => {
    const params = new URLSearchParams();
    params.set('view', view === 'list' ? 'list' : 'calendar');
    if (validDate(start)) params.set('start', start);
    if (editHours) params.set('hours', 'edit');
    return `/admin/calendar?${params}`;
  };
  // The Calendar page. ?view=calendar (a week grid, Monday first) or ?view=list (two weeks),
  // ?start= the first day shown, ?hours=edit opens the weekly hours form.
  router.get('/admin/calendar', viewers, async (req, res) => {
    const now = new Date();
    const today = schedule.localDate(now);
    const view = req.query.view === 'list' ? 'list' : 'calendar';
    const span = view === 'calendar' ? 7 : CAL_DAYS;
    const requestedStart = validDate(req.query.start) ? req.query.start : today;
    const start = view === 'calendar' ? schedule.weekStart(requestedStart) : requestedStart;
    const currentStart = view === 'calendar' ? schedule.weekStart(today) : today;
    const [days, hours] = await Promise.all([schedule.agenda(pool, start, span), schedule.getHours(pool)]);

    // Week grid: whole hours from the earliest open time (or call) to the latest, 30-minute rows.
    let gridStart = Infinity, gridEnd = -Infinity;
    for (const d of days) {
      if (d.open) { gridStart = Math.min(gridStart, d.open.start); gridEnd = Math.max(gridEnd, d.open.end); }
      for (const c of d.calls) { gridStart = Math.min(gridStart, c.mins); gridEnd = Math.max(gridEnd, c.mins + schedule.SLOT_MINUTES); }
    }
    if (!Number.isFinite(gridStart)) { gridStart = 9 * 60; gridEnd = 17 * 60; }
    gridStart = Math.floor(gridStart / 60) * 60;
    gridEnd = Math.ceil(gridEnd / 60) * 60;
    // Labels down the side of the grid, e.g. "9 am" (":00" dropped).
    const hourLabel = (mins) => schedule.timeLabel(schedule.toUtc(today, mins)).replace(':00', '');
    const grid = {
      start: gridStart, rows: (gridEnd - gridStart) / schedule.SLOT_MINUTES, slot: schedule.SLOT_MINUTES,
      hours: Array.from({ length: (gridEnd - gridStart) / 60 }, (_, i) => ({ mins: gridStart + i * 60, label: hourLabel(gridStart + i * 60) })),
      nowDate: today, nowMins: schedule.localMinutes(now),
    };
    // The heading, e.g. "30 November – 6 December" (weekday names removed). 720 = noon, in minutes.
    const rangeLabel = `${schedule.dayLabel(schedule.toUtc(start, 720)).replace(/^\w+ /, '')} – ${schedule.dayLabel(schedule.toUtc(schedule.addDays(start, span - 1), 720)).replace(/^\w+ /, '')} ${start.slice(0, 4)}`;

    res.render('admin/calendar', {
      page: 'admin', section: 'calendar', title: 'Calendar | SR&C Admin',
      days, hours, start, today, view, currentStart, calendarUrl, weekdays: schedule.WEEKDAYS, grid, rangeLabel,
      hourText: (h) => schedule.callHoursLabel(today, h),
      rules: { slot: schedule.SLOT_MINUTES, leadHours: schedule.LEAD_HOURS, daysAhead: schedule.DAYS_AHEAD },
      editHours: req.query.hours === 'edit',
      prev: schedule.addDays(start, -span), next: schedule.addDays(start, span),
      canEdit: req.user.role_key === 'admin',
    });
  });

  // Saving the weekly call hours. The form has open_1..7, start_1..7 and end_1..7 (1 = Monday).
  // Every day needs valid times with the end after the start (even closed days, so reopening a
  // day keeps sensible hours). All 7 rows are saved together in one transaction.
  router.post('/admin/calendar/hours', adminOnly, csrf.verify, async (req, res) => {
    const TIME = /^([01]\d|2[0-3]):[0-5]\d$/; // 24-hour "HH:MM"
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    const back = calendarUrl(req.body.view, req.body.start, true) + '#hours';
    const rows = schedule.WEEKDAYS.map((name, i) => {
      const weekday = i + 1;
      return {
        weekday, name,
        is_open: req.body[`open_${weekday}`] === 'yes',
        start_time: String(req.body[`start_${weekday}`] || ''),
        end_time: String(req.body[`end_${weekday}`] || ''),
      };
    });
    const bad = rows.find((r) => !TIME.test(r.start_time) || !TIME.test(r.end_time) || r.end_time <= r.start_time);
    if (bad) {
      const error = `Check ${bad.name}. Enter a start time and a later end time.`;
      if (wantsJson) return res.status(422).json({ error });
      req.session.flash = { type: 'err', text: error };
      return res.redirect(back);
    }
    await withTransaction(pool, async (client) => {
      for (const r of rows) {
        await client.query(`INSERT INTO srca.schedule_hours (weekday, is_open, start_time, end_time) VALUES ($1, $2, $3, $4)
          ON CONFLICT (weekday) DO UPDATE SET is_open = EXCLUDED.is_open, start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time`,
        [r.weekday, r.is_open, r.start_time, r.end_time]);
      }
    });
    await audit(pool, req, 'schedule_hours_updated', null, {
      hours: rows.map((r) => (r.is_open ? `${r.name} ${r.start_time}-${r.end_time}` : `${r.name} closed`)),
    });
    const message = 'Call hours saved.';
    if (wantsJson) {
      const date = validDate(req.body.start) ? req.body.start : schedule.localDate(new Date());
      return res.json({ message, hours: rows.map(r => ({ weekday: r.weekday, label: schedule.callHoursLabel(date, r) })) });
    }
    req.session.flash = { type: 'ok', text: message };
    return res.redirect(back);
  });

  // Cancelling a booked call: the time opens up again on the form, and the person is emailed.
  // Only a call that is still Booked can be cancelled.
  router.post('/admin/calendar/:id/cancel', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    const back = calendarUrl(req.body.view, req.body.start);
    if (!/^[1-9]\d{0,18}$/.test(id)) return res.redirect(back);
    const { rows } = await pool.query(`UPDATE srca.appointments a SET status = 'Cancelled', cancelled_by = $2, cancelled_at = now()
      FROM srca.inquiries i
      WHERE a.appointment_id = $1 AND a.status = 'Booked' AND i.inquiry_id = a.inquiry_id
      RETURNING a.inquiry_id, a.starts_at, i.first_name, i.email`, [id, req.user.user_id]);
    let emailed = false;
    if (rows.length) {
      await audit(pool, req, 'appointment_cancelled', null, { appointment_id: id, inquiry_id: rows[0].inquiry_id, starts_at: rows[0].starts_at });
      const replyTo = await contactEmail(pool);
      ({ delivered: emailed } = await mailer.notify(rows[0].email, mailer.buildCallCancelled({
        firstName: rows[0].first_name, when: schedule.whenLabel(rows[0].starts_at), contactEmail: replyTo,
      }), { replyTo }));
    }
    req.session.flash = { type: 'ok', text: !rows.length ? 'No change.' : emailed
      ? 'Call cancelled and the person was emailed. That time is open again on the form.'
      : 'Call cancelled. That time is open again on the form. Email could not be sent, so let the person know yourself.' };
    return res.redirect(back);
  });

  // Activity log, newest first, with filters: event type, person (who did it OR who it was done to),
  // and a date range in Solomon Islands time. All filters go into the query as parameters.
  const ACTIVITY_LIMIT = 200;
  router.get('/admin/activity', viewers, async (req, res) => {
    // The choices for the filter dropdowns: every action that has happened, and everyone who
    // appears in the log.
    const [{ rows: actionRows }, { rows: people }] = await Promise.all([
      pool.query('SELECT DISTINCT action FROM srca.audit_log ORDER BY action'),
      pool.query(`SELECT u.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, u.email FROM srca.users u
        WHERE EXISTS (SELECT 1 FROM srca.audit_log a WHERE a.actor_user_id = u.user_id OR a.target_user_id = u.user_id)
        ORDER BY name, u.email`),
    ]);
    const actions = actionRows.map((r) => r.action);
    const filters = {
      action: actions.includes(req.query.action) ? req.query.action : '',
      person: people.some((p) => String(p.user_id) === req.query.person) ? req.query.person : '',
      from: validDate(req.query.from) ? req.query.from : '',
      to: validDate(req.query.to) ? req.query.to : '',
    };
    // count(*) OVER () adds the total number of matches to every row, so one query gives both the
    // rows and the "showing X of Y" total.
    const { rows } = await pool.query(
      `SELECT a.occurred_at, a.action, a.detail, a.ip, actor.email AS actor, target.email AS target, count(*) OVER () AS total
         FROM srca.audit_log a
         LEFT JOIN srca.users actor ON actor.user_id = a.actor_user_id
         LEFT JOIN srca.users target ON target.user_id = a.target_user_id
        WHERE ($1 = '' OR a.action = $1)
          AND ($2 = '' OR a.actor_user_id = NULLIF($2, '')::bigint OR a.target_user_id = NULLIF($2, '')::bigint)
          AND ($3 = '' OR a.occurred_at >= (NULLIF($3, '')::date)::timestamp AT TIME ZONE 'Pacific/Guadalcanal')
          AND ($4 = '' OR a.occurred_at < (NULLIF($4, '')::date + 1)::timestamp AT TIME ZONE 'Pacific/Guadalcanal')
        ORDER BY a.occurred_at DESC LIMIT ${ACTIVITY_LIMIT}`,
      [filters.action, filters.person, filters.from, filters.to],
    );
    res.render('admin/activity', {
      page: 'admin', section: 'activity', title: 'Activity | SR&C Admin', rows, actions, people, filters,
      total: rows.length ? Number(rows[0].total) : 0, limit: ACTIVITY_LIMIT,
      filtered: Object.values(filters).some(Boolean),
    });
  });

  // Donations: every gift started on /donate (Stripe updates its status), newest first. Anyone in the admin area can look;
  // only admins can update the status of gifts without a payment-provider reference.
  router.get('/admin/donations', viewers, async (req, res) => {
    const rows = (await pool.query(
      `SELECT d.*, concat_ws(' ', d.first_name, d.middle_name, d.last_name) AS name,
              p.label AS pillar, concat_ws(' ', u.first_name, u.last_name) AS updated_by_name
         FROM srca.donation_pledges d
         LEFT JOIN srca.pillars p USING (pillar_id)
         LEFT JOIN srca.users u ON u.user_id = d.updated_by
        ORDER BY d.received_at DESC
        LIMIT 500`,
    )).rows;
    res.render('admin/donations', {
      page: 'admin', section: 'donations', title: 'Donations | SR&C Admin', rows,
      statuses: PLEDGE_STATUSES, canEdit: req.user.role_key === 'admin',
    });
  });

  // Marking a gift Received or Cancelled by hand (only gifts that didn't go through Stripe).
  // `expected_status` is the status the admin saw; if it changed meanwhile, nothing is updated.
  router.post('/admin/donations/:id/status', adminOnly, csrf.verify, async (req, res) => {
    const id = req.params.id;
    const status = String(req.body.status || '');
    const expectedStatus = String(req.body.expected_status || '');
    if (!validRecordId(id) || !PLEDGE_STATUSES.includes(status) || !PLEDGE_STATUSES.includes(expectedStatus)) {
      return res.redirect('/admin/donations');
    }
    const { rowCount } = await pool.query(
      `UPDATE srca.donation_pledges SET status = $2, updated_by = $3, updated_at = now()
        WHERE pledge_id = $1 AND payment_reference IS NULL AND status = $4 AND status <> $2`,
      [id, status, req.user.user_id, expectedStatus],
    );
    // Nothing updated: work out why, to show the right message.
    if (rowCount) {
      await audit(pool, req, 'pledge_status_changed', null, { pledge_id: id, status });
      req.session.flash = { type: 'ok', text: `Donation marked ${status}.` };
    } else {
      const { rows: [current] } = await pool.query('SELECT status, payment_reference FROM srca.donation_pledges WHERE pledge_id = $1', [id]);
      const message = current?.payment_reference != null ? 'The payment provider manages this donation’s status.'
        : current?.status !== expectedStatus ? 'Review the latest donation status before updating.' : '';
      req.session.flash = message ? { type: 'err', text: message } : { type: 'ok', text: 'No change.' };
    }
    return res.redirect('/admin/donations');
  });

  // Create an account and send the invitation.
  // The account starts with a temporary password (typed by the admin, or generated) that must be
  // changed at first log in, plus a 72-hour invitation link. Both are saved in one transaction.
  router.post('/admin/users', adminOnly, csrf.verify, async (req, res) => {
    // Each value trimmed and cut to its column's length.
    const form = {
      first_name: String(req.body.first_name || '').trim().slice(0, 60),
      middle_name: String(req.body.middle_name || '').trim().slice(0, 60),
      last_name: String(req.body.last_name || '').trim().slice(0, 60),
      phone: String(req.body.phone || '').trim().slice(0, 40),
      email: String(req.body.email || '').trim().slice(0, 254),
      organization: String(req.body.organization || '').trim().slice(0, 160),
      role_key: String(req.body.role_key || ''),
    };
    const sendEmail = req.body.send_email === 'yes';
    let temp = String(req.body.temp_password || '').trim();

    if (!form.first_name || !form.last_name) {
      return res.status(422).render(
        'admin/create-user',
        await createData(req, {
          form,
          formError: 'Enter the person’s first and last name.',
        }),
      );
    }

    if (!EMAIL_RE.test(form.email)) {
      return res.status(422).render(
        'admin/create-user',
        await createData(req, {
          form,
          formError: 'Enter a valid email address.',
        }),
      );
    }

    if (!roleKeys.includes(form.role_key)) {
      return res.status(422).render(
        'admin/create-user',
        await createData(req, {
          form,
          formError: 'Choose an account type.',
        }),
      );
    }

    if (!temp) temp = passwords.generateTemporaryPassword();
    if (temp.length < 8 || Buffer.byteLength(temp) > 72) {
      return res.status(422).render('admin/create-user', await createData(req, { form, formError: 'The temporary password must be 8 to 72 characters.' }));
    }

    const { token, tokenHash } = passwords.newToken();
    let userId;
    try {
      userId = await withTransaction(pool, async (client) => {
        const created = await client.query(
          `INSERT INTO srca.users (email, first_name, middle_name, last_name, phone, organization, role_id, password_hash, created_by)
           VALUES ($1, $2, NULLIF($3, ''), $4, NULLIF($5, ''), NULLIF($6, ''),
                   (SELECT role_id FROM srca.roles WHERE role_key = $7), $8, $9)
           RETURNING user_id`,
          [form.email, form.first_name, form.middle_name, form.last_name, form.phone, form.organization, form.role_key,
            await passwords.hash(temp), req.user.user_id],
        );
        await client.query(
          `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at)
           VALUES ($1, 'invite', $2, now() + make_interval(hours => $3))`,
          [created.rows[0].user_id, tokenHash, INVITE_HOURS],
        );
        return created.rows[0].user_id;
      });
    } catch (error) {
      if (error.code === '23505') {
        return res.status(422).render('admin/create-user', await createData(req, { form, formError: 'An account with that email already exists.' }));
      }
      throw error;
    }
    await audit(pool, req, 'account_created', userId, { role: form.role_key });

    req.session.flash = await deliverInvite({ to: form, roleKey: form.role_key, temp, token, sendEmail });
    return backToUsers(req, res);
  });

  // Everything the Users & Roles page needs. An account being edited is kept in the list even if
  // the current filters would hide it, so the admin doesn't lose the form they're working in.
  async function pageData(req, extra = {}) {
    const filters = users.filters(req.method === 'POST' ? req.body : req.query);
    const data = await loadPage(filters);
    if (extra.editAccount && !data.accounts.some(a => String(a.user_id) === String(extra.editAccount.user_id))) {
      data.accounts.unshift(extra.editAccount);
    }
    const canEdit = req.user.role_key === 'admin';
    return {
      page: 'admin', section: 'users', title: 'Users & Roles | SR&C Admin',
      ...data, filters, listQuery: users.queryString(filters), editUrl: users.editUrl,
      sorts: users.SORTS, statuses: users.STATUSES, roleKeys, ROLE_INFO, canEdit,
      editingId: canEdit ? String(req.query.edit || '') : '', editForm: null, editError: '',
      mfaMode: mfa.mfaMode(), mfaCovers: mfa.roleCovered, ...extra,
    };
  }

  // Emails the invitation (unless the admin unticked "send email"), and returns the message to
  // show the admin. If no email went out, the message includes the temporary password so the
  // admin can pass it on themselves.
  async function deliverInvite({ to, roleKey, temp, token, sendEmail }) {
    if (!sendEmail) {
      return { type: 'ok', text: `Account created for ${to.email}. No email was sent. Temporary password: ${temp}` };
    }
    try {
      const message = mailer.buildInvite({
        firstName: to.first_name, email: to.email, roleLabel: ROLE_INFO[roleKey].label, tempPassword: temp,
        link: mailer.setPasswordLink(token), hours: INVITE_HOURS,
      });
      const { delivered } = await mailer.send(to.email, message);
      return delivered
        ? { type: 'ok', text: `Account created and an invitation was emailed to ${to.email}.` }
        : { type: 'ok', text: `Account created for ${to.email}. Email is not configured on this server, so no invitation was sent. Give them this temporary password yourself: ${temp}` };
    } catch (error) {
      console.error('Could not send invitation', error.code || error.name);
      return { type: 'err', text: `Account created for ${to.email}, but the email could not be sent. Temporary password: ${temp}. Use “Resend invite” to try again.` };
    }
  }

  // Change someone's account type.
  router.post('/admin/users/:id/role', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const roleKey = String(req.body.role_key || '');
    if (!Number.isInteger(id) || !roleKeys.includes(roleKey)) return backToUsers(req, res);
    if (String(id) === String(req.user.user_id)) {
      req.session.flash = { type: 'err', text: 'You cannot change your own account type. Ask another admin.' };
      return backToUsers(req, res);
    }
    await pool.query(
      'UPDATE srca.users SET role_id = (SELECT role_id FROM srca.roles WHERE role_key = $2) WHERE user_id = $1',
      [id, roleKey],
    );
    await audit(pool, req, 'role_changed', id, { role: roleKey });
    req.session.flash = { type: 'ok', text: 'Account type updated.' };
    return backToUsers(req, res);
  });

  // Disable or re-enable an account (never deletes history).
  router.post('/admin/users/:id/status', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const disable = req.body.action === 'disable';
    if (!Number.isInteger(id)) return backToUsers(req, res);
    if (String(id) === String(req.user.user_id)) {
      req.session.flash = { type: 'err', text: 'You cannot disable your own account.' };
      return backToUsers(req, res);
    }
    // Re-enabling puts them back to 'invited' if they never set their own password, else 'active'.
    await pool.query(
      `UPDATE srca.users SET status = CASE WHEN $2 THEN 'disabled'
                                                    WHEN must_change_password THEN 'invited' ELSE 'active' END WHERE user_id = $1`,
      [id, disable],
    );
    // Remove their existing logins so a disabled person is signed out immediately.
    if (disable) await pool.query(`DELETE FROM srca.session WHERE (sess->>'userId')::bigint = $1`, [id]);
    await audit(pool, req, disable ? 'account_disabled' : 'account_enabled', id);
    req.session.flash = { type: 'ok', text: disable ? 'Account disabled.' : 'Account enabled.' };
    return backToUsers(req, res);
  });

  // Turn someone's emailed sign-in code (MFA) on or off. Admins only, and never off for yourself:
  // an admin weakening their own sign-in needs a second admin. See lib/mfa.js for the full rule.
  router.post('/admin/users/:id/mfa', adminOnly, csrf.verify, async (req, res) => {
    const id = String(req.params.id);
    const want = req.body.mfa === 'on' ? true : req.body.mfa === 'off' ? false : null;
    const account = await users.find(pool, id);
    if (!account || want === null) {
      req.session.flash = { type: 'err', text: 'That account or setting was not recognised.' };
      return backToUsers(req, res);
    }
    if (!want && id === String(req.user.user_id)) {
      req.session.flash = { type: 'err', text: 'You cannot turn off your own sign-in code. Ask another admin.' };
      return backToUsers(req, res);
    }
    const { rows } = await pool.query(
      `UPDATE srca.users u SET mfa_required = $2 FROM srca.users old
        WHERE u.user_id = $1 AND old.user_id = u.user_id RETURNING old.mfa_required AS was`, [id, want],
    );
    const was = rows[0]?.was;
    if (was !== want) await audit(pool, req, 'user_mfa_changed', id, { from: was, to: want });
    req.session.flash = { type: 'ok', text: `Sign-in code ${want ? 'turned on' : 'turned off'} for ${account.full_name}.` };
    return backToUsers(req, res);
  });

  // New temporary password + fresh link (old link stops working).
  router.post('/admin/users/:id/resend', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await pool.query(
      `SELECT u.user_id, u.email, u.first_name, r.role_key FROM srca.users u JOIN srca.roles r USING (role_id)
        WHERE u.user_id = $1 AND u.status = 'invited'`, [id],
    );
    // Only accounts still waiting on their invitation: resending resets the password, so an
    // active account would be locked out. Active staff use "Forgot your password?" instead.
    if (!rows[0]) return backToUsers(req, res);
    const temp = passwords.generateTemporaryPassword();
    const { token, tokenHash } = passwords.newToken();
    const passwordHash = await passwords.hash(temp);
    // Cancel the old invite link, set the new temporary password, and save the new link, together.
    await withTransaction(pool, async (client) => {
      await client.query(`UPDATE srca.auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'invite' AND used_at IS NULL`, [id]);
      await client.query(
        `UPDATE srca.users SET password_hash = $2, must_change_password = TRUE, status = 'invited', failed_attempts = 0, locked_until = NULL WHERE user_id = $1`,
        [id, passwordHash],
      );
      await client.query(
        `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'invite', $2, now() + make_interval(hours => $3))`,
        [id, tokenHash, INVITE_HOURS],
      );
    });
    await pool.query(`DELETE FROM srca.session WHERE (sess->>'userId')::bigint = $1`, [id]);
    await audit(pool, req, 'invite_resent', id);
    req.session.flash = await deliverInvite({ to: rows[0], roleKey: rows[0].role_key, temp, token, sendEmail: true });
    return backToUsers(req, res);
  });

  return router;
};
