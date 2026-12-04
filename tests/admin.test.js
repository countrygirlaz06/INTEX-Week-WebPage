// Integration tests against an EMPTY, disposable PostgreSQL database.
// All schema and fixture writes are rolled back; never use the application database.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { Client } = require('pg');
const { makeAuth } = require('../lib/auth');
const csrf = require('../lib/csrf');
const { icon, logo } = require('../lib/icons');
const { ROLE_INFO } = require('../lib/roles');
const { dateLong, money } = require('../lib/format');
const { overview, inquiryFilters, inquiryList, inquiryDetail } = require('../lib/adminOverview');
const userList = require('../lib/adminUsers');
const { createFieldStore } = require('../db/field-store');
const fieldView = require('../lib/adminFieldEntries');

let db, pool, server, origin, contactId, aiCalls = 0;
let aiPlan = {};
let draftInput, mailEnabled = true, mailFailure = false;
let triageInput, triageKey = 'synthetic-test-key', donorInput, donorKey = 'synthetic-test-key';
const sentReplies = [];
before(async () => {
  const connectionString = process.env.ADMIN_TEST_DATABASE_URL;
  assert.ok(connectionString, 'Set ADMIN_TEST_DATABASE_URL to an empty, disposable PostgreSQL database.');
  db = new Client({ connectionString });
  await db.connect();
  // A transaction uses one connection; serialize the read model's parallel pool queries.
  const query = db.query.bind(db);
  let pending = Promise.resolve();
  db.query = (...args) => (pending = pending.catch(() => {}).then(() => query(...args)));
  await db.query('BEGIN');
  const existing = await db.query("SELECT to_regnamespace('srca') AS schema");
  assert.equal(existing.rows[0].schema, null, 'Refusing to test against an existing srca database.');
  const schema = await fs.readFile(path.join(__dirname, '../db/schema.sql'), 'utf8');
  await db.query(schema.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, ''));
  await db.query(`INSERT INTO srca.users (user_id, role_id, email, first_name, last_name, password_hash, status, must_change_password)
    SELECT 1, role_id, 'staff@example.test', 'Staff', 'member', 'unused', 'active', false FROM srca.roles WHERE role_key = 'admin';
    INSERT INTO srca.users (user_id, role_id, email, first_name, last_name, password_hash, status, must_change_password)
    SELECT 2, role_id, 'field@example.test', 'Field', 'employee', 'unused', 'active', false FROM srca.roles WHERE role_key = 'employee';
    INSERT INTO srca.users (user_id, role_id, email, first_name, last_name, password_hash, status)
    SELECT 3, role_id, 'invited@example.test', 'Invited', 'employee', 'unused', 'invited' FROM srca.roles WHERE role_key = 'employee';
    INSERT INTO srca.users (user_id, role_id, email, first_name, last_name, password_hash, status)
    SELECT 4, role_id, 'disabled@example.test', 'Disabled', 'employee', 'unused', 'disabled' FROM srca.roles WHERE role_key = 'employee';
    INSERT INTO srca.projects (project_id, pillar_id, slug, name, kind, summary, body, image)
    SELECT 1, pillar_id, 'test-project', 'Education project', 'project', '', '', '' FROM srca.pillars WHERE pillar_key = 'education'`);
  await db.query(`UPDATE srca.users SET created_at = now() - make_interval(days => (5 - user_id)::int)`);
  await db.query("SELECT setval('srca.users_user_id_seq', 4)");
  for (const [status, owner, days] of [['New', null, 4], ['New', 1, 1], ['Contacted', null, 6], ['Closed', null, 8]]) {
    const { rows } = await db.query(`INSERT INTO srca.inquiries
      (submission_key, inquiry_type, first_name, last_name, email, country, state_province, phone, message, consent_to_contact, source_page, status, owner_id, received_at)
      VALUES ($1, 'partner', $2, 'Example', 'contact@example.test', 'Solomon Islands', 'Guadalcanal', '+677 12345', $3, true, 'inquiry', $4, $5, now() - make_interval(days => $6)) RETURNING inquiry_id`,
    [randomUUID(), '<script>Contact</script>', 'First line\n<img src=x onerror=alert(1)>', status, owner, days]);
    if (status === 'New' && !owner) contactId = rows[0].inquiry_id;
  }
  await db.query(`INSERT INTO srca.inquiry_pillars SELECT $1, pillar_id FROM srca.pillars WHERE pillar_key = 'education'`, [contactId]);
  await db.query(`INSERT INTO srca.inquiry_support_types SELECT $1, support_type_id FROM srca.support_types WHERE support_key = 'mentoring'`, [contactId]);
  for (const [status, days] of [['Pending review', 1], ['Approved', 9]]) {
    await db.query(`INSERT INTO srca.field_entries (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status, received_at)
      VALUES ($1, 1, 2, 'visit', current_date, now(), $2, now() - make_interval(days => $3))`, [randomUUID(), status, days]);
  }
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '../views'));
  Object.assign(app.locals, require('../site-content'), { icon, logo, ...require('../lib/format'), page: '', demoMode: false });
  // Test-only identities. The production app continues to load users from its session store.
  app.use((req, res, next) => {
    req.session = { csrf: 'test-session-token' };
    const role = req.get('x-test-role');
    req.user = ROLE_INFO[role] ? { user_id: '1', role_key: role, role_label: ROLE_INFO[role].label, full_name: 'Test staff', must_change_password: req.get('x-test-temporary') === 'yes' } : null;
    Object.assign(res.locals, { user: req.user, roleTabs: ROLE_INFO[role]?.tabs || [], flash: null });
    next();
  });
  app.use(require('../lib/seo').middleware);
  app.use(express.urlencoded({ extended: false }), csrf.attach);
  // Exercise transaction-backed routes inside the outer rollback-only fixture transaction.
  let transactionNumber = 0;
  pool = {
    query: (...args) => db.query(...args),
    connect: async () => {
      const savepoint = `route_${++transactionNumber}`;
      return {
        query: (sql, params) => db.query(sql === 'BEGIN' ? `SAVEPOINT ${savepoint}`
          : sql === 'COMMIT' ? `RELEASE SAVEPOINT ${savepoint}`
            : sql === 'ROLLBACK' ? `ROLLBACK TO SAVEPOINT ${savepoint}` : sql, params),
        release() {},
      };
    },
  };
  const draftInquiryReply = require('../lib/adminAi').createInquiryDrafter({
    config: () => ({ key: 'synthetic-test-key', model: 'synthetic-test-model' }),
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      draftInput = JSON.parse(body.input);
      const value = { subject: 'Thank you for reaching out', body: 'Our education work includes tuition, school supplies and mentoring. Which of these interests you most?' };
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }] }) };
    },
  });
  const inquiryMailer = {
    configured: () => mailEnabled,
    send: async (to, message, options) => {
      sentReplies.push({ to, message, options });
      if (mailFailure) throw new Error('Test transport error');
      return { delivered: true, provider: 'ses', messageId: 'test-ses-message-id' };
    },
  };
  const triageInquiry = require('../lib/adminAi').createInquiryTriager({
    config: () => ({ key: triageKey, model: 'synthetic-test-model' }),
    fetchImpl: async (url, options) => {
      triageInput = JSON.parse(JSON.parse(options.body).input);
      const owner = triageInput.staff.find(person => person.first_name === 'Staff');
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify({
        type: 'funder', pillars: ['education'], value: 'high', value_reason: 'Offers a grant.', spam: false, spam_reason: '',
        owner: owner ? owner.key : '', owner_reason: 'Handles funders.' }) }] }] }) };
    },
  });
  app.use(require('../routes/admin')({ pool, auth: makeAuth(db), csrf, draftInquiryReply, inquiryMailer, triageInquiry }));
  const draftDonorUpdate = require('../lib/adminAi').createDonorUpdateDrafter({
    config: () => ({ key: donorKey, model: 'synthetic-test-model' }),
    fetchImpl: async (url, options) => {
      donorInput = JSON.parse(JSON.parse(options.body).input);
      const served = donorInput.figures.find(f => f.label.startsWith('People served') && !f.project);
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify({
        subject: 'News from the field', body: `This month we served [${served.id}] people.\n\nA family shared their story [${donorInput.stories[0].id}].` }) }] }] }) };
    },
  });
  app.use(require('../routes/donorUpdate')({ pool, auth: makeAuth(db), csrf, draftDonorUpdate }));
  const assistant = require('../lib/adminAi').createAssistant({ pool,
    config: () => ({ key: 'synthetic-test-key', model: 'synthetic-test-model' }),
    fetchImpl: async (url, options) => {
      aiCalls++;
      const body = JSON.parse(options.body);
      const input = JSON.parse(body.input);
      const value = body.text.format.name === 'admin_filters'
        ? { scope: 'field-entries', status: '', type: '', project: '', person: '', text: '', from: '', to: '', unassigned: false, open_only: false, clarification: '', ...aiPlan }
        : { bullets: [{ text: 'Review the matching records below.', sources: input.records.slice(0, 1).map(record => record.key) }] };
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }] }) };
    },
  });
  app.use(require('../routes/adminAi')({ pool, auth: makeAuth(db), csrf, assistant }));
  app.use(require('../routes/site')({ pool, auth: makeAuth(db), csrf }));
  app.use(require('../field')({ pool, auth: makeAuth(db), production: false }));
  app.use((error, req, res, next) => res.status(500).send(error.stack));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) { await db.query('ROLLBACK'); await db.end(); }
});

const request = (url, role = 'admin', options = {}) => fetch(origin + url, {
  redirect: 'manual', ...options, headers: { 'x-test-role': role, ...options.headers },
});

const aiRequest = (body, role = 'admin') => request('/admin/ai', role, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ _csrf: 'test-session-token', page: 'field-entries', action: 'summary', ...body }),
});

const replyRequest = (body, role = 'admin') => request(`/admin/inquiries/${contactId}/reply`, role, {
  method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token', ...body }),
});

test('inquiry drafts are admin-only and use minimal inquiry context', async () => {
  const draft = (role, token) => request(`/admin/inquiries/${contactId}/reply/draft`, role, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ _csrf: token }),
  });
  assert.equal((await draft('editor', 'test-session-token')).status, 403);
  assert.equal((await draft('viewer', 'test-session-token')).status, 403);
  assert.equal((await draft('admin', 'wrong')).status, 403);
  assert.equal(draftInput, undefined);
  const response = await draft('admin', 'test-session-token');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json();
  assert.equal(result.subject, 'Thank you for reaching out');
  assert.match(result.body, /^Hello <script>Contact<\/script>,/);
  assert.match(result.body, /tuition, school supplies and mentoring/);
  assert.deepEqual(Object.keys(draftInput).sort(), ['interests', 'message', 'programs', 'type']);
  const education = require('../site-content').pillars.find(pillar => pillar.key === 'education');
  assert.equal(draftInput.programs.find(program => program.label === education.label).description, education.text);
  assert.ok(!JSON.stringify(draftInput).includes('contact@example.test'));
  assert.equal(sentReplies.length, 0);
});

test('only admins can send to the current recipient and a duplicate POST is blocked', async () => {
  const fields = { reply_key: randomUUID(), recipient: 'contact@example.test', subject: 'Reviewed subject', body: 'Reviewed reply.' };
  const detail = await (await request(`/admin/inquiries/${contactId}`)).text();
  assert.match(detail, /Generate AI Draft/);
  assert.match(detail, /Send Reply/);
  assert.doesNotMatch(await (await request(`/admin/inquiries/${contactId}`, 'viewer')).text(), /Generate AI Draft/);
  assert.equal((await replyRequest(fields, 'editor')).status, 403);
  assert.equal((await replyRequest({ ...fields, _csrf: 'wrong' })).status, 403);
  assert.equal((await replyRequest({ ...fields, subject: 'First\nSecond' })).status, 422);
  assert.equal((await replyRequest({ ...fields, recipient: 'other@example.test' })).status, 409);
  mailEnabled = false;
  try {
    assert.equal((await replyRequest(fields)).status, 503);
  } finally { mailEnabled = true; }
  assert.equal(sentReplies.length, 0);

  const response = await replyRequest(fields);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), `/admin/inquiries/${contactId}#inquiry-reply`);
  assert.deepEqual(sentReplies[0].to, { address: fields.recipient });
  assert.deepEqual(sentReplies[0].message, { subject: fields.subject, text: fields.body });
  assert.equal(sentReplies[0].options.replyTo, require('../site-content').contact.email);
  assert.equal((await replyRequest(fields)).status, 409);
  assert.equal(sentReplies.length, 1);
  const { rows } = await db.query("SELECT action, detail FROM srca.audit_log WHERE action LIKE 'inquiry_reply_%' ORDER BY audit_id");
  assert.deepEqual(rows.map(row => row.action), ['inquiry_reply_requested', 'inquiry_reply_sent']);
  assert.deepEqual(rows[1].detail, {
    inquiry_id: String(contactId), mail_provider: 'ses', message_id: 'test-ses-message-id',
  });
  assert.match(await (await request('/admin/activity')).text(), /Accepted by Amazon SES/);
  assert.ok(!JSON.stringify(rows).includes(fields.body));
});

test('an unconfirmed send keeps the edited draft and blocks an automatic resend', async () => {
  const fields = { reply_key: randomUUID(), recipient: 'contact@example.test', subject: 'Follow-up', body: 'Keep <this> message.' };
  const previousSends = sentReplies.length;
  mailFailure = true;
  let response;
  try {
    response = await replyRequest(fields);
  } finally { mailFailure = false; }
  assert.equal(response.status, 502);
  const page = await response.text();
  assert.match(page, /Keep &lt;this&gt; message\./);
  assert.match(page, /could not confirm this send/);
  assert.equal((await replyRequest(fields)).status, 409);
  assert.equal(sentReplies.length, previousSends + 1);
});

test('donation status updates reject provider-managed records and stale forms', async () => {
  const { rows: [synced, offline] } = await db.query(`INSERT INTO srca.donation_pledges
    (submission_key, first_name, last_name, email, amount_cents, frequency, consent_to_contact, payment_reference)
    VALUES ($1, 'Online', 'Example', 'online@example.test', 5000, 'one-time', true, 'cs_test_synced'),
           ($2, 'Offline', 'Example', 'offline@example.test', 1000, 'one-time', true, NULL)
    RETURNING pledge_id`, [randomUUID(), randomUUID()]);
  const update = (id, status, expectedStatus) => request(`/admin/donations/${id}/status`, 'admin', {
    method: 'POST',
    body: new URLSearchParams({ _csrf: 'test-session-token', status, expected_status: expectedStatus }),
  });
  const page = await (await request('/admin/donations')).text();
  assert.match(page, /Synced payment/);
  assert.ok(!page.includes(`/admin/donations/${synced.pledge_id}/status`));
  assert.ok(page.includes(`/admin/donations/${offline.pledge_id}/status`));
  assert.equal((await update(synced.pledge_id, 'Received', 'Pending')).status, 302);
  assert.equal((await update(offline.pledge_id, 'Received', 'Pending')).status, 302);
  assert.equal((await update(offline.pledge_id, 'Cancelled', 'Pending')).status, 302);
  const { rows } = await db.query('SELECT status FROM srca.donation_pledges ORDER BY pledge_id');
  assert.deepEqual(rows.map(row => row.status), ['Pending', 'Received']);
});

test('calendar hours return updated labels for inline saves and preserve the view for ordinary forms', async () => {
  const fields = { _csrf: 'test-session-token', view: 'calendar', start: '2026-12-07' };
  for (let weekday = 1; weekday <= 7; weekday++) {
    fields[`start_${weekday}`] = '10:00';
    fields[`end_${weekday}`] = '16:00';
  }
  fields.open_1 = 'yes';
  const saveHours = (values, accept) => request('/admin/calendar/hours', 'admin', {
    method: 'POST', headers: { Accept: accept }, body: new URLSearchParams(values),
  });
  const invalid = await saveHours({ ...fields, end_1: '09:00' }, 'application/json');
  assert.equal(invalid.status, 422);
  assert.match((await invalid.json()).error, /Monday/);
  const saved = await saveHours(fields, 'application/json');
  assert.equal(saved.status, 200);
  const { hours } = await saved.json();
  assert.equal(hours[0].label.replace(/\u00a0/g, ' '), '10:00 am – 4:00 pm');
  assert.equal(hours[1].label, 'Closed');
  const { rows: [monday] } = await db.query('SELECT start_time FROM srca.schedule_hours WHERE weekday = 1');
  assert.equal(monday.start_time, '10:00:00');
  const fallback = await saveHours(fields, 'text/html');
  assert.equal(fallback.headers.get('location'), '/admin/calendar?view=calendar&start=2026-12-07&hours=edit#hours');
});

test('AI requires existing staff permissions, completed password setup and CSRF before provider use', async () => {
  const calls = aiCalls;
  assert.equal((await aiRequest({}, '')).status, 302);
  for (const role of ['employee', 'partner', 'funder', 'donor']) assert.equal((await aiRequest({}, role)).status, 403);
  assert.equal((await aiRequest({ _csrf: 'wrong' })).status, 403);
  const temporary = await request('/admin/ai', 'admin', { method: 'POST', headers: { 'x-test-temporary': 'yes' } });
  assert.equal(temporary.headers.get('location'), '/account/change-password');
  assert.equal(aiCalls, calls);
  for (const role of ['admin', 'editor', 'viewer']) {
    const response = await aiRequest({}, role);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).records.length, 2);
  }
});

test('AI summaries on each page return real source links and exclude private account/contact fields', async () => {
  for (const page of ['overview', 'field-entries', 'inquiries']) {
    const response = await aiRequest({ page });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.total, page === 'overview' ? 6 : page === 'inquiries' ? 4 : 2);
    assert.ok(result.records.some(record => result.bullets[0].sources.includes(record.key)));
    for (const record of result.records) assert.match(record.href, /^\/admin\/(field-entries|inquiries)\/[1-9]\d*$/);
    for (const forbidden of ['password_hash', 'contact@example.test', '+677 12345', 'synthetic-test-key', 'story_consent_by']) assert.ok(!JSON.stringify(result).includes(forbidden));
  }
  for (const path of ['/admin', '/admin/field-entries', '/admin/inquiries']) {
    const html = await (await request(path)).text();
    assert.ok(html.includes('data-ai-toggle'));
    assert.ok(html.includes('data-ai-panel'));
  }
});

test('AI search filters the full database and reports bounded results and inclusive received dates', async () => {
  await db.query('SAVEPOINT ai_results');
  try {
    await db.query(`INSERT INTO srca.field_entries (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status, received_at)
      SELECT gen_random_uuid(), 1, 2, 'visit', current_date, now(), 'Pending review',
      '2026-12-01 12:00:00+11'::timestamptz FROM generate_series(1, 35)`);
    aiPlan = { status: 'Pending review', person: 'Field employee', from: '2026-12-01', to: '2026-12-01' };
    const response = await aiRequest({ action: 'search', query: 'Pending entries by Field employee received December 1, 2026' });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.sampled, 30);
    assert.equal(result.total, 35);
    assert.match(result.selection, /Received through 2026-12-01/);
    assert.ok(result.records.every(record => record.status === 'Pending review' && record.person === 'Field employee'));
    aiPlan = { text: "'; DROP TABLE srca.users; --" };
    const empty = await (await aiRequest({ action: 'search', query: 'literal special text' })).json();
    assert.equal(empty.total, 0);
    assert.equal((await db.query('SELECT count(*)::int AS total FROM srca.users')).rows[0].total, 4);
  } finally { await db.query('ROLLBACK TO SAVEPOINT ai_results'); aiPlan = {}; }
});

test('AI inquiries respect current page filters and refuse a conflicting search status', async () => {
  aiPlan = { scope: 'inquiries' };
  const response = await aiRequest({ page: 'inquiries', action: 'search', query: 'Find inquiries', filters: { status: 'New', owner: 'unassigned', open: 'yes' } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.total, 1);
  assert.equal(result.records[0].id, contactId);
  aiPlan = { scope: 'inquiries', status: 'Closed' };
  assert.equal((await aiRequest({ page: 'inquiries', action: 'search', query: 'Closed inquiries', filters: { status: 'New' } })).status, 422);
  aiPlan = {};
});

test('test setup applies the current split-name schema without legacy name columns', async () => {
  for (const [table, legacy] of [['users', 'full_name'], ['inquiries', 'contact_name']]) {
    const { rows } = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'srca' AND table_name = $1`, [table]);
    const columns = rows.map(row => row.column_name);
    for (const name of ['first_name', 'middle_name', 'last_name']) assert.ok(columns.includes(name), `${table}.${name}`);
    assert.ok(!columns.includes(legacy), `${table}.${legacy} must not be needed by the dashboard`);
  }
});

test('overview totals, priority and employee activity reflect stored records', async () => {
  const result = await overview(db);
  assert.deepEqual(result.totals, { new_inquiries: 2, unassigned_inquiries: 2, overdue_inquiries: 0, pending_entries: 1, active_employees: 1 });
  assert.equal(result.inquiries.length, 3);
  assert.equal(result.inquiries[0].inquiry_id, contactId);
  assert.equal(result.inquiries[0].owner, null);
  assert.equal(result.entries[0].status, 'Pending review');
  assert.deepEqual(result.employees.map(e => [e.full_name, e.recent_entries, e.pending_entries]), [
    ['Field employee', 1, 1], ['Invited employee', 0, 0],
  ]);
});

test('inquiry filters combine status, ownership and closed exclusion safely', async () => {
  assert.equal((await inquiryList(db, inquiryFilters({}))).total, 4);
  assert.equal((await inquiryList(db, inquiryFilters({ owner: 'unassigned', open: 'yes' }))).total, 2);
  assert.equal((await inquiryList(db, inquiryFilters({ status: 'New', owner: 'unassigned' }))).total, 1);
  assert.deepEqual(inquiryFilters({ status: "'; DROP TABLE srca.inquiries; --", owner: ['unassigned'] }),
    { status: '', type: '', pillar: '', owner: '', open: false, overdue: false, q: '' });
  const detail = await inquiryDetail(db, contactId);
  assert.deepEqual(detail.pillars, ['Education']);
  assert.deepEqual(detail.support_types, ['Mentoring']);
});

test('admin, editor and viewer can read; other roles and visitors cannot', async () => {
  for (const url of ['/admin', '/admin/inquiries', `/admin/inquiries/${contactId}`, '/admin/users', '/admin/activity', '/admin/field-entries', '/admin/field-entries/1']) {
    for (const role of ['admin', 'editor', 'viewer']) {
      const response = await request(url, role);
      assert.equal(response.status, 200, `${role} ${url}: ${await response.text()}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    for (const role of ['employee', 'partner', 'funder', 'donor']) assert.equal((await request(url, role)).status, 403, `${role} ${url}`);
    assert.equal((await request(url, '')).status, 302);
  }
  const temporary = await request('/admin', 'admin', { headers: { 'x-test-temporary': 'yes' } });
  assert.equal(temporary.headers.get('location'), '/account/change-password');
});

test('inquiry pages escape submitted content and handle invalid or missing IDs', async () => {
  for (const url of ['/admin', '/admin/inquiries', `/admin/inquiries/${contactId}`]) {
    const html = await (await request(url)).text();
    assert.ok(html.includes('&lt;script&gt;Contact&lt;/script&gt;'));
    assert.ok(!html.includes('<script>Contact</script>'));
  }
  const detail = await (await request(`/admin/inquiries/${contactId}`)).text();
  assert.ok(detail.includes('&lt;img src=x onerror=alert(1)&gt;'));
  for (const id of ['abc', '0', '-1', '999999', '9223372036854775808']) assert.equal((await request(`/admin/inquiries/${id}`)).status, 404);
});

test('filtered inquiry queue retains expanded contact details from main', async () => {
  const result = await inquiryList(db, inquiryFilters({ status: 'New', owner: 'unassigned' }));
  const inquiry = result.inquiries[0];
  assert.equal(inquiry.contact_name, '<script>Contact</script> Example');
  assert.equal(inquiry.email, 'contact@example.test');
  assert.equal(inquiry.phone, '+677 12345');
  assert.deepEqual(inquiry.pillars, ['Education']);
  assert.deepEqual(inquiry.support, ['Mentoring']);
  const html = await (await request('/admin/inquiries?status=New&owner=unassigned')).text();
  for (const value of ['<details>', 'contact@example.test', '+677 12345', 'Guadalcanal, Solomon Islands', 'Education', 'Mentoring', 'Unassigned', '&lt;img src=x onerror=alert(1)&gt;']) {
    assert.ok(html.includes(value), value);
  }
  const detail = await (await request(`/admin/inquiries/${contactId}`)).text();
  assert.ok(detail.includes('Guadalcanal'));
});

test('existing account mutations remain admin-only and CSRF-protected', async () => {
  for (const url of ['/admin/users', '/admin/users/2', '/admin/users/2/role', '/admin/users/2/status', '/admin/users/2/resend']) {
    assert.equal((await request(url, 'editor', { method: 'POST' })).status, 403);
    assert.equal((await request(url, 'admin', { method: 'POST' })).status, 403);
  }
  const ownAccount = await request('/admin/users/1/status', 'admin', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: '_csrf=test-session-token&action=disable',
  });
  assert.equal(ownAccount.status, 302);
  assert.equal(ownAccount.headers.get('location'), '/admin/users');
  assert.equal((await db.query('SELECT status FROM srca.users WHERE user_id = 1')).rows[0].status, 'active');
  const ownRole = await request('/admin/users/1/role', 'admin', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: '_csrf=test-session-token&role_key=viewer',
  });
  assert.equal(ownRole.headers.get('location'), '/admin/users');
  assert.equal((await db.query('SELECT r.role_key FROM srca.users u JOIN srca.roles r USING (role_id) WHERE user_id = 1')).rows[0].role_key, 'admin');
});

const setMfa = (id, value, role = 'admin', token = 'test-session-token') => request(`/admin/users/${id}/mfa`, role, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ _csrf: token, mfa: value }).toString(),
});

test('MFA rule: MFA_EMAIL is the site-wide switch, then the per-user setting (on by default)', () => {
  const mfa = require('../lib/mfa');
  const saved = process.env.MFA_EMAIL;
  try {
    delete process.env.MFA_EMAIL;
    assert.equal(mfa.needsMfa('admin', true), false, 'Unset means off.');
    process.env.MFA_EMAIL = 'off';
    assert.equal(mfa.needsMfa('admin', true), false);
    process.env.MFA_EMAIL = 'staff';
    assert.equal(mfa.needsMfa('admin', true), true);
    assert.equal(mfa.needsMfa('employee', undefined), true, 'Missing setting is treated as required.');
    assert.equal(mfa.needsMfa('editor', false), false, 'An admin turned it off for this person.');
    assert.equal(mfa.needsMfa('donor', true), false, 'staff does not cover portal accounts.');
    process.env.MFA_EMAIL = ' ALL ';
    assert.equal(mfa.needsMfa('donor', true), true);
    assert.equal(mfa.needsMfa('donor', false), false);
    process.env.MFA_EMAIL = 'sometimes';
    assert.equal(mfa.mfaMode(), 'off');
  } finally {
    if (saved === undefined) delete process.env.MFA_EMAIL; else process.env.MFA_EMAIL = saved;
  }
});

test('admins turn a person\'s sign-in code on and off; others, missing CSRF and turning off your own are refused', async () => {
  await db.query('SAVEPOINT mfa_toggle');
  try {
    const value = async (id) => (await db.query('SELECT mfa_required FROM srca.users WHERE user_id = $1', [id])).rows[0].mfa_required;
    assert.equal(await value(2), true, 'On by default.');
    for (const role of ['editor', 'viewer']) assert.equal((await setMfa(2, 'off', role)).status, 403);
    assert.equal((await setMfa(2, 'off', 'admin', 'wrong-token')).status, 403);
    assert.equal(await value(2), true);

    const off = await setMfa(2, 'off');
    assert.equal(off.status, 302);
    assert.equal(off.headers.get('location'), '/admin/users');
    assert.equal(await value(2), false);
    assert.equal((await setMfa(2, 'sideways')).status, 302);
    assert.equal(await value(2), false, 'Unknown values change nothing.');
    assert.equal((await setMfa(999, 'on')).status, 302);

    const ownOff = await setMfa(1, 'off');
    assert.equal(ownOff.status, 302);
    assert.equal(await value(1), true, 'An admin cannot turn off their own code.');

    const html = await (await request('/admin/users')).text();
    const row = (id) => html.match(new RegExp(`<tr id="account-${id}"[\\s\\S]*?</tr>`))[0];
    assert.match(row(2), /role="switch" aria-checked="false" aria-label="Email sign-in code for Field employee"/);
    assert.match(row(2), /<span>Off<\/span>/);
    assert.match(row(2), /name="mfa" value="on"/);
    assert.match(row(1), /role="switch" aria-checked="true"[^>]*disabled/);
    assert.ok(row(1).includes('turn off your own'));
    assert.match(row(3), /data-confirm="Turn off the emailed sign-in code/);
    for (const role of ['editor', 'viewer']) {
      const readOnly = await (await request('/admin/users', role)).text();
      assert.ok(!readOnly.includes('Sign-in code (MFA)'));
      assert.ok(!readOnly.includes('/mfa"'));
    }

    assert.equal((await setMfa(2, 'on')).status, 302);
    assert.equal(await value(2), true);
    assert.equal((await setMfa(2, 'on')).status, 302, 'Already on: no change, no log entry.');
    const log = (await db.query(`SELECT target_user_id, actor_user_id, detail FROM srca.audit_log
      WHERE action = 'user_mfa_changed' ORDER BY audit_id`)).rows;
    assert.deepEqual(log.map(r => [r.target_user_id, r.actor_user_id, r.detail]), [
      ['2', '1', { from: true, to: false }], ['2', '1', { from: false, to: true }],
    ]);
  } finally { await db.query('ROLLBACK TO SAVEPOINT mfa_toggle'); }
});

const saveAccount = (id, values, role = 'admin') => request(`/admin/users/${id}`, role, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ _csrf: 'test-session-token', ...values }).toString(),
});

test('account list defaults to all accounts sorted recent and filters safely', async () => {
  const defaults = userList.filters({});
  const recent = await userList.list(db, defaults);
  assert.deepEqual(recent.accounts.map(a => a.user_id), ['4', '3', '2', '1']);
  assert.equal(recent.totalAccounts, 4);
  const oldest = await userList.list(db, userList.filters({ sort: 'oldest' }));
  assert.deepEqual(oldest.accounts.map(a => a.user_id), ['1', '2', '3', '4']);
  const filtered = await userList.list(db, userList.filters({ role: 'employee', status: 'active', q: 'FIELD@' }));
  assert.deepEqual(filtered.accounts.map(a => a.user_id), ['2']);
  assert.equal((await userList.list(db, userList.filters({ q: '%' }))).accounts.length, 0, 'Search treats wildcards as literal text.');
  assert.deepEqual(userList.filters({ sort: 'constructor', role: 'root', status: 'deleted', q: ['x'] }), defaults);
  const html = await (await request('/admin/users')).text();
  assert.match(html, /value="recent" selected/);
  const body = html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
  assert.match(body, /data-edit-email[^>]*hidden disabled/);
  assert.match(body, /data-edit-role[^>]*hidden[^>]*disabled/);
  assert.equal((body.match(/>Manage<\/a>/g) || []).length, 4);
  assert.ok(!/onchange=/.test(html));
  assert.ok(html.includes('href="/admin/users/new"'));
  assert.ok(!html.includes('id="an"'));
  assert.ok(html.includes('Full name'));
  const empty = await (await request('/admin/users?q=nonexistent-person')).text();
  assert.ok(empty.includes('No accounts match these filters.'));
});

test('account name sorting and search include middle names while preserving phone display', async () => {
  await db.query('SAVEPOINT split_names');
  try {
    await db.query("UPDATE srca.users SET middle_name = 'Jane', phone = '+677 98765' WHERE user_id = 2");
    const sorted = await userList.list(db, userList.filters({ sort: 'name' }));
    assert.deepEqual(sorted.accounts.map(a => a.full_name), ['Disabled employee', 'Field Jane employee', 'Invited employee', 'Staff member']);
    const found = await userList.list(db, userList.filters({ q: 'Field Jane' }));
    assert.deepEqual(found.accounts.map(a => a.user_id), ['2']);
    const account = await userList.find(db, '2');
    assert.equal(account.full_name, 'Field Jane employee');
    assert.equal(account.phone, '+677 98765');
    const html = await (await request('/admin/users?q=Field+Jane')).text();
    assert.ok(html.includes('Field Jane employee'));
    assert.ok(html.includes('+677 98765'));
  } finally { await db.query('ROLLBACK TO SAVEPOINT split_names'); }
});

test('Manage is admin-only and opening the form does not edit the record', async () => {
  for (const role of ['viewer', 'editor', 'employee', 'partner']) {
    assert.equal((await request('/admin/users/2/manage', role)).status, 403);
    assert.equal((await saveAccount('2', {}, role)).status, 403);
  }
  const viewer = await (await request('/admin/users', 'viewer')).text();
  assert.ok(!viewer.includes('/manage'));
  const response = await request('/admin/users/2/manage?role=employee&sort=oldest');
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/admin/users?sort=oldest&role=employee&edit=2#account-2');
  const html = await (await request('/admin/users?sort=oldest&role=employee&edit=2')).text();
  assert.ok(html.includes('aria-label="Save Field employee"'));
  assert.ok(html.includes('href="/admin/users?sort=oldest&amp;role=employee#account-2"'));
  assert.equal((await userList.find(db, '2')).email, 'field@example.test');
  assert.match(await (await request('/admin/users?edit=1')).text(), /data-edit-role data-locked[^>]*disabled/);
  for (const id of ['0', 'abc', '99999', '9223372036854775808']) {
    assert.equal((await request(`/admin/users/${id}/manage`)).status, 404);
    assert.equal((await saveAccount(id, {})).status, 404);
  }
});

test('Save record updates both fields, logs the change and clears old links and sessions', async () => {
  await db.query('SAVEPOINT manage_success');
  try {
    await db.query(`INSERT INTO srca.auth_tokens(user_id, purpose, token_hash, expires_at)
      VALUES(2, 'reset', 'sample-reset-hash', now() + interval '1 hour')`);
    await db.query(`INSERT INTO srca.session(sid, sess, expire) VALUES
      ('sample-employee-session', '{"userId":2}', now() + interval '1 hour'),
      ('sample-admin-session', '{"userId":1}', now() + interval '1 hour')`);
    const response = await saveAccount('2', {
      email: '  Updated.Field@Example.Test  ', role_key: 'partner',
      original_email: 'field@example.test', original_role: 'employee', sort: 'oldest', role: 'employee',
    });
    assert.equal(response.status, 302, await response.text());
    assert.equal(response.headers.get('location'), '/admin/users?sort=oldest&role=employee');
    const saved = await userList.find(db, '2');
    assert.equal(saved.email, 'updated.field@example.test');
    assert.equal(saved.role_key, 'partner');
    assert.ok((await db.query("SELECT used_at FROM srca.auth_tokens WHERE token_hash = 'sample-reset-hash'")).rows[0].used_at);
    assert.deepEqual((await db.query('SELECT sid FROM srca.session')).rows.map(r => r.sid), ['sample-admin-session']);
    const log = (await db.query("SELECT detail FROM srca.audit_log WHERE action = 'account_updated' AND target_user_id = 2")).rows;
    assert.equal(log.length, 1);
    assert.deepEqual(log[0].detail.changes.role, { from: 'employee', to: 'partner' });
  } finally { await db.query('ROLLBACK TO SAVEPOINT manage_success'); }
});

test('invalid, duplicate and stale saves leave the entire record unchanged', async () => {
  const original = { original_email: 'field@example.test', original_role: 'employee' };
  for (const [values, code] of [
    [{ email: 'not-an-email', role_key: 'partner' }, 422],
    [{ email: 'a'.repeat(250) + '@example.test', role_key: 'partner' }, 422],
    [{ email: 'new@example.test', role_key: 'root' }, 422],
    [{ email: 'STAFF@EXAMPLE.TEST', role_key: 'partner' }, 422],
    [{ email: 'new@example.test', role_key: 'partner', original_email: 'outdated@example.test' }, 409],
  ]) {
    const response = await saveAccount('2', { ...original, ...values });
    assert.equal(response.status, code, await response.text());
    const saved = await userList.find(db, '2');
    assert.equal(saved.email, 'field@example.test');
    assert.equal(saved.role_key, 'employee');
  }
  const own = await saveAccount('1', { email: 'changed@example.test', role_key: 'viewer', original_email: 'staff@example.test', original_role: 'admin' });
  assert.equal(own.status, 422);
  assert.equal((await userList.find(db, '1')).email, 'staff@example.test');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM srca.audit_log WHERE action='account_updated'")).rows[0].n, 0);
});

test('a stale edit can be reviewed and explicitly resubmitted against current values', async () => {
  await db.query('SAVEPOINT manage_stale');
  try {
    await db.query("UPDATE srca.users SET email = 'changed-by-other-admin@example.test' WHERE user_id = 2");
    const response = await saveAccount('2', { email: 'my-change@example.test', role_key: 'partner', original_email: 'field@example.test', original_role: 'employee' });
    assert.equal(response.status, 409);
    const html = await response.text();
    assert.ok(html.includes('Current saved email: changed-by-other-admin@example.test'));
    assert.ok(html.includes('name="original_email" value="changed-by-other-admin@example.test"'));
    assert.ok(html.includes('value="my-change@example.test"'));
    const saved = await saveAccount('2', { email: 'my-change@example.test', role_key: 'partner', original_email: 'changed-by-other-admin@example.test', original_role: 'employee' });
    assert.equal(saved.status, 302);
    assert.equal((await userList.find(db, '2')).email, 'my-change@example.test');
  } finally { await db.query('ROLLBACK TO SAVEPOINT manage_stale'); }
});

test('inline save returns JSON without navigating away and preserves validation errors', async () => {
  await db.query('SAVEPOINT inline_save');
  try {
    const submit = (values) => request('/admin/users/2', 'admin', {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: 'test-session-token', original_email: 'field@example.test', original_role: 'employee', ...values }).toString(),
    });
    const invalid = await submit({ email: 'staff@example.test', role_key: 'partner' });
    assert.equal(invalid.status, 422);
    const problem = await invalid.json();
    assert.ok(problem.error.includes('already exists'));
    assert.equal(problem.current.email, 'field@example.test');
    const saved = await submit({ email: 'inline@example.test', role_key: 'partner' });
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get('location'), null);
    const result = await saved.json();
    assert.equal(result.account.email, 'inline@example.test');
    assert.equal(result.account.role_key, 'partner');
    assert.equal(result.account.label, 'Partner');
    assert.equal(result.message, 'Account record saved.');
  } finally { await db.query('ROLLBACK TO SAVEPOINT inline_save'); }
});

test('Create account has its own page, validates there, and returns to the filtered user list', async () => {
  await db.query('SAVEPOINT create_page');
  try {
    const page = await request('/admin/users/new?sort=oldest');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('<h1>Create Account</h1>'));
    assert.ok(html.includes('name="first_name"'));
    assert.ok(html.includes('name="middle_name"'));
    assert.ok(html.includes('name="last_name"'));
    assert.ok(html.includes('name="phone"'));
    assert.ok(!html.includes('name="full_name"'));
    assert.ok(html.includes('data-first="&lt;script&gt;Contact&lt;/script&gt;"'));
    assert.ok(html.includes('data-last="Example"'));
    assert.ok(html.includes('data-phone="+677 12345"'));
    for (const role of ['editor', 'viewer', 'employee', 'partner']) assert.equal((await request('/admin/users/new', role)).status, 403);
    const post = (values) => request('/admin/users', 'admin', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _csrf: 'test-session-token', role_key: 'employee', sort: 'oldest', role: 'employee', ...values }).toString(),
    });
    const invalid = await post({ first_name: 'Mary', middle_name: 'Jane', last_name: 'van der Berg', phone: '+677 12345', email: 'bad-email' });
    assert.equal(invalid.status, 422);
    const invalidHtml = await invalid.text();
    assert.ok(invalidHtml.includes('<h1>Create Account</h1>'));
    assert.ok(invalidHtml.includes('value="Mary"'));
    assert.ok(invalidHtml.includes('value="van der Berg"'));
    const saved = await post({ first_name: 'Mary', middle_name: 'Jane', last_name: 'van der Berg', phone: '+677 12345', email: 'mary-jane@example.test', send_email: 'no' });
    assert.equal(saved.status, 302);
    assert.equal(saved.headers.get('location'), '/admin/users?sort=oldest&role=employee');
    const account = (await db.query("SELECT first_name, middle_name, last_name, phone, password_hash FROM srca.users WHERE email='mary-jane@example.test'")).rows[0];
    assert.equal([account.first_name, account.middle_name, account.last_name].join(' '), 'Mary Jane van der Berg');
    assert.equal(account.phone, '+677 12345');
    assert.ok(account.password_hash.startsWith('$2'));
    assert.ok((await (await request('/admin/users')).text()).includes('Mary Jane van der Berg'));
  } finally { await db.query('ROLLBACK TO SAVEPOINT create_page'); }
});

test('trash action disables the account while preserving its field entries and inquiries', async () => {
  await db.query('SAVEPOINT soft_disable');
  try {
    const count = (await db.query('SELECT count(*)::int AS n FROM srca.field_entries WHERE recorded_by=2')).rows[0].n;
    const result = await request('/admin/users/2/status', 'admin', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '_csrf=test-session-token&action=disable',
    });
    assert.equal(result.status, 302);
    assert.equal((await userList.find(db, '2')).status, 'disabled');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM srca.field_entries WHERE recorded_by=2')).rows[0].n, count);
  } finally { await db.query('ROLLBACK TO SAVEPOINT soft_disable'); }
});

test('Resend invite shows only for invited accounts, and the server refuses it for active ones', async () => {
  await db.query('SAVEPOINT resend_invite');
  try {
    await db.query("UPDATE srca.users SET status = 'invited' WHERE user_id = 2");
    await db.query("UPDATE srca.users SET status = 'active' WHERE user_id = 3");
    const html = await (await request('/admin/users')).text();
    assert.ok(html.includes('action="/admin/users/2/resend"'), 'invited account has the button');
    assert.ok(!html.includes('action="/admin/users/3/resend"'), 'active account has no button');
    const before = (await db.query('SELECT password_hash FROM srca.users WHERE user_id = 3')).rows[0].password_hash;
    const refused = await request('/admin/users/3/resend', 'admin', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '_csrf=test-session-token',
    });
    assert.equal(refused.status, 302);
    assert.equal((await db.query('SELECT password_hash FROM srca.users WHERE user_id = 3')).rows[0].password_hash, before, 'active password untouched');
    const sent = await request('/admin/users/2/resend', 'admin', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '_csrf=test-session-token',
    });
    assert.equal(sent.status, 302);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM srca.audit_log WHERE action = 'invite_resent' AND target_user_id = 2")).rows[0].n, 1);
  } finally { await db.query('ROLLBACK TO SAVEPOINT resend_invite'); }
});

test('admins can delete an inquiry with everything attached; editors cannot', async () => {
  await db.query('SAVEPOINT delete_inquiry');
  try {
    const post = (path, role) => request(path, role, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '_csrf=test-session-token',
    });
    const id = (await db.query('SELECT min(inquiry_id) AS id FROM srca.inquiries')).rows[0].id;
    await db.query("INSERT INTO srca.inquiry_notes (inquiry_id, author_id, body) VALUES ($1, 1, 'note')", [id]);
    assert.equal((await post(`/admin/inquiries/${id}/delete`, 'editor')).status, 403);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM srca.inquiries WHERE inquiry_id = $1', [id])).rows[0].n, 1, 'editor refused');
    const res = await post(`/admin/inquiries/${id}/delete`, 'admin');
    assert.equal(res.status, 302);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM srca.inquiries WHERE inquiry_id = $1', [id])).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM srca.inquiry_notes WHERE inquiry_id = $1', [id])).rows[0].n, 0, 'notes cascade');
    const log = (await db.query("SELECT detail FROM srca.audit_log WHERE action = 'inquiry_deleted' ORDER BY audit_id DESC LIMIT 1")).rows[0];
    assert.ok(log && !JSON.stringify(log.detail).includes('@'), 'logged without contact details');
    assert.equal((await post('/admin/inquiries/999999/delete', 'admin')).status, 404);
  } finally { await db.query('ROLLBACK TO SAVEPOINT delete_inquiry'); }
});

test('Resources shows the handoff docs: admin guide for staff, technical docs for admins only', async () => {
  const index = await (await request('/admin/resources')).text();
  for (const slug of ['admin-guide', 'runbook', 'readme', 's3-photo-storage']) assert.ok(index.includes(`href="/admin/resources/${slug}"`), slug);
  const runbook = await request('/admin/resources/runbook');
  assert.equal(runbook.status, 200);
  const html = await runbook.text();
  assert.ok(html.includes('<table>') && html.includes('<pre><code>'), 'tables and code blocks render');
  assert.ok(html.includes('&lt;instance-id&gt;'), 'angle brackets in the docs are escaped, not treated as HTML');
  const viewerIndex = await (await request('/admin/resources', 'viewer')).text();
  assert.ok(viewerIndex.includes('href="/admin/resources/admin-guide"'));
  assert.ok(!viewerIndex.includes('href="/admin/resources/runbook"'));
  assert.equal((await request('/admin/resources/admin-guide', 'viewer')).status, 200);
  assert.equal((await request('/admin/resources/runbook', 'viewer')).status, 403);
  assert.equal((await request('/admin/resources/nope')).status, 404);
  const { render } = require('../lib/docs');
  const out = render(['# T', '', '<img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](docs/runbook.md#backups)'].join('\n')).html;
  assert.ok(!out.includes('<img') && !out.includes('href="javascript'), out);
  assert.ok(out.includes('href="/admin/resources/runbook#backups"'));
});

test('empty database renders useful overview and queue empty states', async () => {
  await db.query('SAVEPOINT empty_state');
  try {
    await db.query('DELETE FROM srca.inquiries; DELETE FROM srca.field_entries; DELETE FROM srca.users WHERE user_id <> 1');
    const html = await (await request('/admin')).text();
    assert.ok(html.includes('No open inquiries.'));
    assert.ok(html.includes('No field entries synced yet.'));
    assert.ok(html.includes('No active or invited employee accounts yet.'));
    assert.ok((await (await request('/admin/inquiries')).text()).includes('No inquiries match these filters.'));
    const field = await (await request('/admin/field-entries')).text();
    assert.ok(field.includes('No entries are pending review.'));
    assert.ok(field.includes('No approved entries yet.'));
  } finally { await db.query('ROLLBACK TO SAVEPOINT empty_state'); }
});

test('field entries separate pending from approved and sort by received time', async () => {
  await db.query('SAVEPOINT field_sections');
  try {
    const ids = [];
    for (const [status, days, workDays] of [['Pending review', 12, 12], ['Approved', 1, 40], ['Approved', 4, 1], ['Rejected', 0, 0]]) {
      ids.push((await db.query(`INSERT INTO srca.field_entries
        (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, received_at, status, people_served)
        VALUES ($1, 1, 2, 'people_served', current_date - $2::int, now(), now() - make_interval(days => $3), $4, 0)
        RETURNING entry_id`, [randomUUID(), workDays, days, status])).rows[0].entry_id);
    }
    const store = createFieldStore(db);
    const grouped = fieldView.groups(await store.listEntries());
    assert.deepEqual(grouped.pending.map(e => e.id), [ids[0], '1']);
    assert.deepEqual(grouped.approved.map(e => e.id), [ids[1], ids[2], '2']);
    assert.deepEqual(grouped.rejected.map(e => e.id), [ids[3]]);
    const html = await (await request('/admin/field-entries')).text();
    assert.ok(html.indexOf('id="pending-review"') < html.indexOf('id="approved-entries"'));
    assert.ok(html.indexOf('id="approved-entries"') < html.indexOf('id="rejected-entries"'));
    assert.ok(html.indexOf(`id="entry-${ids[1]}"`) < html.indexOf(`id="entry-${ids[2]}"`), 'Approved order uses received time, not field work date.');
    assert.ok(!/<th[^>]*>Status<\/th>/.test(html));
    assert.equal((html.match(/<thead>([\s\S]*?)<\/thead>/)[1].match(/<th\b/g) || []).length, 5);
    assert.ok(html.includes('0 people served'));
    assert.match(html, /class="field-entry-expand" hidden/);
  } finally { await db.query('ROLLBACK TO SAVEPOINT field_sections'); }
});

test('More details show type-specific data, escaped notes, photos and consent', async () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  await db.query('SAVEPOINT field_details');
  try {
    const id = (await db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status,
       employees, hours_worked, monthly_revenue_sbd, note, latitude, longitude, gps_accuracy_m)
      VALUES ($1, 1, 2, 'business', current_date, now(), 'Approved', 0, 12.5, 1234.50,
        '<script>private note</script>', -9.43, 159.95, 8) RETURNING entry_id`, [randomUUID()])).rows[0].entry_id;
    for (const [name, withdrawn] of [['sample field.jpg', false], ['withdrawn.jpg', true]]) {
      await db.query(`INSERT INTO srca.field_photos
        (client_id, entry_id, photo_num, file_name, consent_by, consent_at, withdrawn_at, bytes)
        VALUES ($1, $2, $3, $4, 'Sample consent giver', now(), CASE WHEN $5 THEN now() ELSE NULL END, $6)`,
      [randomUUID(), id, withdrawn ? 2 : 1, name, withdrawn, JPEG]);
    }
    const store = createFieldStore(db);
    const entry = await store.getAdminEntry(id);
    assert.equal(entry.photos.length, 2);
    assert.equal((await store.getAdminEntry('1')).photos.length, 0);
    const response = await request(`/admin/field-entries/${id}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes('Business figures'));
    assert.match(html, /<dt>Employees<\/dt><dd>0<\/dd>/);
    assert.ok(html.includes('12.5'));
    assert.ok(html.includes('1,234.50'));
    assert.ok(html.includes('&lt;script&gt;private note&lt;/script&gt;'));
    assert.ok(!html.includes('<script>private note</script>'));
    assert.ok(html.includes('/admin/photos/sample%20field.jpg'));
    assert.ok(html.includes('Sample consent giver'));
    assert.ok(html.includes('Photo 2: consent withdrawn'));
    assert.ok(!html.includes('/admin/photos/withdrawn.jpg'));
    const photo = await request('/admin/photos/sample%20field.jpg');
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await photo.arrayBuffer()), JPEG);
    assert.equal((await request('/admin/photos/withdrawn.jpg')).status, 404);
    assert.ok(html.includes('openstreetmap.org'));
    assert.ok(html.includes('GPS accuracy ±8 m'));
  } finally { await db.query('ROLLBACK TO SAVEPOINT field_details'); }
});

test('story details handle withdrawn consent and links reject invalid or missing entries', async () => {
  await db.query('SAVEPOINT field_story');
  try {
    const id = (await db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, story,
       story_consent_by, story_consent_at, story_withdrawn_at)
      VALUES ($1, 1, 2, 'story', current_date, now(), 'Withdrawn private story text', 'Sample consent giver', now(), now())
      RETURNING entry_id`, [randomUUID()])).rows[0].entry_id;
    const html = await (await request(`/admin/field-entries/${id}`)).text();
    assert.ok(html.includes('Story consent withdrawn'));
    assert.ok(!html.includes('Withdrawn private story text'));
    assert.ok(html.includes('No location recorded.'));
    assert.ok(html.includes('No note provided.'));
    assert.ok(html.includes('No photos attached.'));
    const overviewHtml = await (await request('/admin')).text();
    assert.ok(overviewHtml.includes(`href="/admin/field-entries/${id}"`));
    for (const invalid of ['abc', '0', '-1', '99999999', '9223372036854775808']) {
      assert.equal((await request(`/admin/field-entries/${invalid}`)).status, 404);
    }
  } finally { await db.query('ROLLBACK TO SAVEPOINT field_story'); }
});

// ---- Inquiry CRM extras: CSV export, notes, additional contacts, overdue flag, repeat submitters
const post = (url, role, values) => request(url, role, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values).toString(),
});

test('CRM export: admins only, filters applied, formula cells neutralised, logged', async () => {
  for (const role of ['editor', 'viewer', 'employee']) assert.equal((await request('/admin/inquiries/export.csv', role)).status, 403, role);
  assert.equal((await request('/admin/inquiries/export.csv', '')).status, 302);
  await db.query(`INSERT INTO srca.inquiries (submission_key, inquiry_type, first_name, last_name, email, country, message, consent_to_contact, source_page)
    VALUES ($1, 'donor', '=cmd', 'Formula', 'formula@example.test', 'Fiji', '+SUM(A1)', true, 'inquiry')`, [randomUUID()]);
  const response = await request('/admin/inquiries/export.csv?type=donor');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/csv/);
  assert.match(response.headers.get('content-disposition'), /^attachment; filename="srca-inquiries-\d{4}-\d{2}-\d{2}\.csv"$/);
  const lines = (await response.text()).replace(/^﻿/, '').trim().split(/\r\n/);
  assert.equal(lines.length, 2, 'header + the one donor inquiry');
  assert.ok(lines[1].includes(`"'=cmd"`) && lines[1].includes(`"'+SUM(A1)"`));
  const logged = await db.query(`SELECT detail FROM srca.audit_log WHERE action = 'crm_exported' ORDER BY audit_id DESC LIMIT 1`);
  assert.deepEqual(logged.rows[0].detail, { rows: 1, filters: { type: 'donor' } });
});

test('CRM notes and contacts: admins and editors add, viewers cannot, input checked', async () => {
  const url = `/admin/inquiries/${contactId}`;
  assert.equal((await post(`${url}/notes`, 'viewer', { _csrf: 'test-session-token', note: 'hi' })).status, 403);
  assert.equal((await post(`${url}/notes`, 'editor', { _csrf: 'wrong', note: 'hi' })).status, 403);
  assert.equal((await post(`${url}/notes`, 'editor', { _csrf: 'test-session-token', note: '   ' })).status, 422);
  assert.equal((await post(`${url}/notes`, 'editor', { _csrf: 'test-session-token', note: 'Called <b>them</b>' })).status, 302);
  assert.equal((await post('/admin/inquiries/999999/notes', 'admin', { _csrf: 'test-session-token', note: 'x' })).status, 404);
  assert.equal((await post(`${url}/contacts`, 'admin', { _csrf: 'test-session-token', full_name: 'No Way To Reach' })).status, 422);
  assert.equal((await post(`${url}/contacts`, 'admin', { _csrf: 'test-session-token', full_name: 'Bad Email', email: 'nope' })).status, 422);
  assert.equal((await post(`${url}/contacts`, 'admin', { _csrf: 'test-session-token', full_name: 'Second Person', phone: '+677 555 1234' })).status, 302);
  const html = await (await request(url, 'viewer')).text();
  assert.ok(html.includes('Called &lt;b&gt;them&lt;/b&gt;') && html.includes('Second Person'));
  assert.ok(!html.includes('name="note"'), 'viewers get no note form');
  const audits = await db.query(`SELECT action FROM srca.audit_log WHERE action IN ('inquiry_note_added', 'inquiry_contact_added')`);
  assert.equal(audits.rowCount, 2);
});

test('CRM overdue flag counts business days; repeat submitters are matched by email', async () => {
  await db.query(`INSERT INTO srca.inquiries (submission_key, inquiry_type, first_name, last_name, email, country, message, consent_to_contact, source_page, received_at)
    VALUES ($1, 'funder', 'Slow', 'Reply', 'CONTACT@example.test', 'Fiji', 'Waiting', true, 'inquiry', now() - interval '10 days')`, [randomUUID()]);
  const overdue = await inquiryList(db, inquiryFilters({ overdue: 'yes' }));
  assert.equal(overdue.total, 1);
  assert.equal(overdue.overdueTotal, 1);
  assert.equal(overdue.inquiries[0].first_name, 'Slow');
  assert.equal(overdue.inquiries[0].same_email, 5, 'four fixtures + this one share the address, case-insensitively');
  const html = await (await request(`/admin/inquiries/${contactId}`)).text();
  assert.ok(html.includes('Other inquiries from contact@example.test'));
});

const postConsentForm = (url, body, role = 'admin') => request(url, role, {
  method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token', ...body }),
});


test('an approved field story can be shared from Field Entries and the Site Content dashboard', async () => {
  await db.query('SAVEPOINT share_story');
  try {
    const { rows: [entry] } = await db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status, story, story_consent_by, story_consent_at)
      VALUES ($1, 1, 2, 'story', current_date, now(), 'Approved', 'A shareable story', 'Consent giver', now()) RETURNING entry_id`, [randomUUID()]);
    const count = (html) => html.split('Make a Public Story').length - 1;
    assert.equal(count(await (await request('/admin/field-entries', 'editor')).text()), 1);
    assert.equal(count(await (await request(`/admin/field-entries/${entry.entry_id}`, 'admin')).text()), 1);
    assert.equal(count(await (await request('/admin/field-entries', 'viewer')).text()), 0);
    const dashboard = await (await request('/admin/site', 'editor')).text();
    assert.ok(dashboard.includes('Ready to Share from the Field') && dashboard.includes('A shareable story'));
    assert.ok(!(await (await request('/admin/site', 'viewer')).text()).includes('Ready to Share from the Field'));
  } finally { await db.query('ROLLBACK TO SAVEPOINT share_story'); }
});

test('field entry photos appear in the Site Content photo picker and are copied into the library with consent', async () => {
  await db.query('SAVEPOINT field_gallery');
  try {
    const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 7), Buffer.from([0xff, 0xd9])]);
    const { rows: [entry] } = await db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status, people_served)
      VALUES ($1, 1, 2, 'people_served', current_date, now(), 'Pending review', 4) RETURNING entry_id`, [randomUUID()]);
    const { rows: [photo] } = await db.query(`INSERT INTO srca.field_photos
      (client_id, entry_id, photo_num, file_name, consent_by, consent_at, shows_children, guardian_consent, bytes)
      VALUES ($1, $2, 1, 'gallery-test.jpg', 'Gallery consent giver', now(), TRUE, TRUE, $3) RETURNING photo_id`,
    [randomUUID(), entry.entry_id, JPEG]);
    const made = await request('/admin/site/new/story', 'editor', {
      method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token', title: 'Gallery test story' }) });
    assert.equal(made.status, 303);
    const editorUrl = made.headers.get('location');
    const page = await (await request(editorUrl, 'editor')).text();
    assert.ok(page.includes('From field entries') && page.includes(`field:${photo.photo_id}`));
    const rev = /name="rev" value="(\d+)"/.exec(page)[1];
    const save = () => request(editorUrl, 'editor', { method: 'POST', headers: { Accept: 'application/json' },
      body: new URLSearchParams({ _csrf: 'test-session-token', rev, title: 'Gallery test story', photo: `field:${photo.photo_id}`, photo_alt: 'Kids by the tank' }) });
    const first = await save();
    assert.equal(first.status, 200);
    const { rows: media } = await db.query(`SELECT media_id, alt_text, consent_by, shows_people, shows_children, guardian_consent
      FROM srca.site_media WHERE source_photo_id = $1`, [photo.photo_id]);
    assert.equal(media.length, 1);
    assert.deepEqual({ ...media[0], media_id: undefined }, { media_id: undefined, alt_text: 'Kids by the tank', consent_by: 'Gallery consent giver',
      shows_people: true, shows_children: true, guardian_consent: true });
    const { rows: [item] } = await db.query(`SELECT draft->>'photo' AS photo FROM srca.site_content WHERE content_id = $1`, [editorUrl.split('/').pop()]);
    assert.equal(item.photo, `media:${media[0].media_id}`);
    // Saving again (autosave still holds field:N) reuses the same library photo, and the picker now lists it under the library.
    const again = await request(editorUrl, 'editor', { method: 'POST', headers: { Accept: 'application/json' },
      body: new URLSearchParams({ _csrf: 'test-session-token', rev: String(Number(rev) + 1), title: 'Gallery test story', photo: `field:${photo.photo_id}`, photo_alt: 'Kids by the tank' }) });
    assert.equal(again.status, 200);
    assert.equal((await db.query('SELECT 1 FROM srca.site_media WHERE source_photo_id = $1', [photo.photo_id])).rowCount, 1);
    const after = await (await request(editorUrl, 'editor')).text();
    assert.ok(!after.includes(`field:${photo.photo_id}`) && after.includes(`media:${media[0].media_id}`));
    // A withdrawn field photo is never offered.
    await db.query('UPDATE srca.field_photos SET withdrawn_at = now() WHERE photo_id = $1', [photo.photo_id]);
    await db.query('DELETE FROM srca.site_media WHERE source_photo_id = $1', [photo.photo_id]);
    assert.ok(!(await (await request(editorUrl, 'editor')).text()).includes(`field:${photo.photo_id}`));
  } finally { await db.query('ROLLBACK TO SAVEPOINT field_gallery'); }
});

test('home page field activity counts only approved reports from the last 30 days', async () => {
  await db.query('SAVEPOINT field_activity');
  try {
    const { getFieldActivity } = require('../db/store');
    const before = await getFieldActivity(db);
    const { rows: [second] } = await db.query(`INSERT INTO srca.projects (project_id, pillar_id, slug, name, kind, summary, body, image)
      SELECT max(project_id) + 1, 1, 'activity-test', 'Activity test', 'project', 'S', 'B', 'hero.jpg' FROM srca.projects RETURNING project_id`);
    const add = (status, daysAgo, people, project = 1) => db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status, people_served)
      VALUES ($1, $2, 2, 'people_served', current_date - $3::int, now(), $4, $5)`, [randomUUID(), project, daysAgo, status, people]);
    await add('Approved', 2, 12);
    await add('Approved', 5, 8, second.project_id);
    await add('Pending review', 1, 50);
    await add('Rejected', 1, 50);
    await add('Approved', 45, 50);
    const after = await getFieldActivity(db);
    assert.equal(after.visits - before.visits, 2);
    assert.equal(after.people - before.people, 20);
    assert.ok(after.projects >= 2 && after.days === 30);
  } finally { await db.query('ROLLBACK TO SAVEPOINT field_activity'); }
});

test('admins and editors can withdraw story and photo consent; viewers cannot', async () => {
  await db.query('SAVEPOINT withdraw_consent');
  try {
    const { rows: [entry] } = await db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, story, story_consent_by, story_consent_at)
      VALUES ($1, 1, 2, 'story', current_date, now(), 'A private story', 'Consent giver', now()) RETURNING entry_id, client_id`, [randomUUID()]);
    const { rows: [photo] } = await db.query(`INSERT INTO srca.field_photos (client_id, entry_id, photo_num, file_name, consent_by, consent_at)
      VALUES ($1, $2, 1, 'withdraw-test.jpg', 'Photo consent giver', now()) RETURNING photo_id`, [randomUUID(), entry.entry_id]);
    const page = await (await request(`/admin/field-entries/${entry.entry_id}`, 'editor')).text();
    assert.ok(page.includes('Withdraw Story Consent') && page.includes('Withdraw Photo Consent'));
    assert.ok(!(await (await request(`/admin/field-entries/${entry.entry_id}`, 'viewer')).text()).includes('Withdraw Story Consent'));
    assert.equal((await postConsentForm(`/admin/field-entries/${entry.entry_id}/withdraw`, {}, 'viewer')).status, 403);
    assert.equal((await postConsentForm(`/admin/field-entries/${entry.entry_id}/withdraw`, { photo_id: String(photo.photo_id) }, 'editor')).status, 302);
    assert.equal((await postConsentForm(`/admin/field-entries/${entry.entry_id}/withdraw`, {}, 'admin')).status, 302);
    const { rows: [state] } = await db.query(`SELECT e.story_withdrawn_at IS NOT NULL AS story, f.withdrawn_at IS NOT NULL AS photo
      FROM srca.field_entries e JOIN srca.field_photos f USING (entry_id) WHERE e.entry_id = $1`, [entry.entry_id]);
    assert.deepEqual(state, { story: true, photo: true });
    assert.equal((await request('/admin/photos/withdraw-test.jpg')).status, 404);
    const after = await (await request(`/admin/field-entries/${entry.entry_id}`)).text();
    assert.ok(after.includes('Story consent withdrawn') && after.includes('consent withdrawn') && !after.includes('A private story'));
    const actions = (await db.query(`SELECT action FROM srca.audit_log WHERE action LIKE '%consent_withdrawn' ORDER BY audit_id`)).rows.map(r => r.action);
    assert.deepEqual(actions, ['photo_consent_withdrawn', 'story_consent_withdrawn']);
  } finally { await db.query('ROLLBACK TO SAVEPOINT withdraw_consent'); }
});


test('the Impact Map uses only approved field reports, rounds GPS, and serves only consented photos', async () => {
  const { mapFeed, mapPhoto, mapRegions } = require('../lib/publicWork');
  const { listProjects } = require('../lib/projects');
  await db.query('SAVEPOINT impact_map');
  try {
    await db.query("UPDATE srca.field_entries SET status = 'Rejected'"); // start from a clean map
    await db.query(`INSERT INTO srca.projects (project_id, pillar_id, slug, name, kind, summary, body, image)
      SELECT id, pillar_id, slug, slug, 'project', '', '', '' FROM srca.pillars,
        (VALUES (901, 'water-shelter'), (902, 'cafe'), (903, 'farming')) AS s(id, slug) WHERE pillar_key = 'education'`);
    const add = async (slug, status, lat, lng) => (await db.query(`INSERT INTO srca.field_entries
        (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status, latitude, longitude, people_served)
      SELECT $1, project_id, 2, 'visit', current_date, now(), $2, $3, $4, 10 FROM srca.projects WHERE slug = $5 RETURNING entry_id`,
    [randomUUID(), status, lat, lng, slug])).rows[0].entry_id;
    const photo = async (entryId, withdrawn) => (await db.query(`INSERT INTO srca.field_photos
        (client_id, entry_id, photo_num, file_name, consent_by, consent_at, bytes, withdrawn_at)
      VALUES ($1, $2, (SELECT count(*) + 1 FROM srca.field_photos WHERE entry_id = $2), $3, 'Consent giver', now(), '\xffd8'::bytea, $4)
      RETURNING photo_id`, [randomUUID(), entryId, randomUUID() + '.jpg', withdrawn ? new Date() : null])).rows[0].photo_id;

    const approved = await add('water-shelter', 'Approved', -9.432187, 160.047114);
    const shown = await photo(approved, false);
    const withdrawn = await photo(approved, true);
    await add('cafe', 'Approved', 40.25, -111.65);                // outside the Solomon Islands: GPS ignored
    const pending = await photo(await add('farming', 'Pending review', -9.43, 160.1), false);

    const feed = await mapFeed(db);
    assert.deepEqual([...feed.keys()].sort(), ['cafe', 'water-shelter']);
    assert.deepEqual(feed.get('water-shelter').gps, { lat: -9.43, lng: 160.05 }, 'rounded to about 1 km');
    assert.deepEqual(feed.get('water-shelter').photos, [String(shown)]);
    assert.equal(feed.get('cafe').gps, null);

    const { regions } = mapRegions(await listProjects(db), feed);
    const placed = regions.flatMap(r => r.projects.map(p => p.slug)).sort();
    assert.deepEqual(placed, ['cafe', 'water-shelter'], 'farming has no approved report, so it is not on the map');

    assert.ok(await mapPhoto(db, shown));
    assert.equal(await mapPhoto(db, withdrawn), null);
    assert.equal(await mapPhoto(db, pending), null);
  } finally { await db.query('ROLLBACK TO SAVEPOINT impact_map'); }
});

test('S3 photo uploads can retry safely, retain consent checks and preserve legacy photos', async (t) => {
  const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const { hashToken } = require('../lib/passwords');
  const site = require('../lib/siteContent');
  const { mapFeed, mapPhoto } = require('../lib/publicWork');
  const images = new Map();
  let interrupt = true;
  for (const [key, value] of Object.entries({ PHOTO_S3_BUCKET: 'synthetic-photo-bucket', PHOTO_S3_REGION: 'ap-southeast-2', PHOTO_S3_WRITE: 'true' })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  t.mock.method(S3Client.prototype, 'send', async (command) => {
    const { Bucket, Key, Body, IfNoneMatch } = command.input;
    assert.equal(Bucket, 'synthetic-photo-bucket');
    if (command instanceof PutObjectCommand) {
      assert.equal(IfNoneMatch, '*');
      if (images.has(Key)) throw Object.assign(new Error('already uploaded'), { $metadata: { httpStatusCode: 412 } });
      images.set(Key, Buffer.from(Body));
      // Simulate S3 persisting the file but the request timing out before the app sees success.
      if (interrupt) { interrupt = false; throw new Error('simulated interruption'); }
      return {};
    }
    assert.ok(command instanceof GetObjectCommand);
    assert.ok(images.has(Key));
    return { Body: { transformToByteArray: async () => images.get(Key) } };
  });
  await db.query('SAVEPOINT s3_storage');
  try {
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 7)]);
    const entryId = randomUUID();
    const photoId = randomUUID();
    const deviceKey = randomUUID();
    await db.query(`INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at)
      VALUES (2, 'field_device', $1, now() + interval '3 days')`, [hashToken(deviceKey)]);
    const { rows: [entry] } = await db.query(`INSERT INTO srca.field_entries
      (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at, status)
      VALUES ($1, 1, 2, 'visit', current_date, now(), 'Approved') RETURNING entry_id`, [entryId]);

    const send = (id = photoId) => {
      const form = new FormData();
      form.set('client_id', id);
      form.set('consent_by', 'Test consent');
      form.set('consent_at', '2026-11-20T00:00:00Z');
      form.set('photo', new Blob([jpg], { type: 'image/jpeg' }), 'test.jpg');
      return request(`/api/field-entries/${entryId}/photos`, 'employee', {
        method: 'POST', body: form, headers: { Authorization: `Bearer ${deviceKey}` },
      });
    };
    // A failed S3 write falls back to PostgreSQL so the phone's queue still empties.
    const fallbackId = randomUUID();
    assert.deepEqual(await (await send(fallbackId)).json(), { ok: true, duplicate: false });
    const { rows: [kept] } = await db.query('SELECT s3_key, bytes FROM srca.field_photos WHERE client_id = $1', [fallbackId]);
    assert.equal(kept.s3_key, null);
    assert.deepEqual(kept.bytes, jpg);
    assert.deepEqual(await (await send()).json(), { ok: true, duplicate: false });
    assert.deepEqual(await (await send()).json(), { ok: true, duplicate: true });
    assert.equal(images.size, 2);
    const { rows: [photo] } = await db.query('SELECT * FROM srca.field_photos WHERE client_id = $1', [photoId]);
    assert.equal(photo.bytes, null);
    assert.equal(photo.s3_byte_size, jpg.length);
    assert.deepEqual(Buffer.from(await (await request(`/admin/photos/${photo.file_name}`)).arrayBuffer()), jpg);
    assert.ok((await mapFeed(db)).get('test-project').photos.includes(photo.photo_id));
    assert.deepEqual(await mapPhoto(db, photo.photo_id), jpg);
    assert.ok((await site.fieldPhotoChoices(db)).some((row) => row.photo_id === photo.photo_id));

    const copied = await site.importFieldPhoto(pool, photo.photo_id, { userId: 1, alt: 'Test import' });
    assert.deepEqual((await site.mediaFile(db, copied)).bytes, jpg);
    const { rows: [media] } = await db.query('SELECT bytes, s3_key FROM srca.site_media WHERE media_id = $1', [copied]);
    assert.equal(media.bytes, null);
    assert.ok(images.has(media.s3_key));
    const libraryUpload = await site.addMedia(pool, { buffer: jpg, originalname: 'test.jpg' },
      site.readMediaForm({ alt_text: 'Test upload', shows_people: 'no' }).values, 1);
    assert.deepEqual((await site.mediaFile(db, libraryUpload.id)).bytes, jpg);

    await db.query('UPDATE srca.field_photos SET withdrawn_at = now() WHERE photo_id = $1', [photo.photo_id]);
    assert.equal((await request(`/admin/photos/${photo.file_name}`)).status, 404);
    assert.equal(await mapPhoto(db, photo.photo_id), null);
    assert.equal(await site.mediaFile(db, copied), null);

    await db.query(`INSERT INTO srca.field_photos (client_id, entry_id, photo_num, file_name, consent_by, consent_at, bytes)
      VALUES ($1, $2, 3, 'legacy.jpg', 'Test consent', now(), $3)`, [randomUUID(), entry.entry_id, jpg]);
    assert.deepEqual(Buffer.from(await (await request('/admin/photos/legacy.jpg')).arrayBuffer()), jpg);
  } finally { await db.query('ROLLBACK TO SAVEPOINT s3_storage'); }
});

// ---- AI inquiry triage and donor update drafts ----
const aiPost = (url, body, role = 'admin') => request(url, role, { method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token', ...body }) });

test('AI triage: unavailable without a key, suggestion shown, overrides logged and accuracy reported', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const page = async () => (await request(`/admin/inquiries/${contactId}`)).text();
  assert.match(await page(), /No AI triage yet\./);
  assert.equal((await aiPost(`/admin/inquiries/${contactId}/triage/run`, {}, 'editor')).status, 403);
  assert.equal((await request(`/admin/inquiries/${contactId}/triage/run`, 'admin', { method: 'POST', body: new URLSearchParams({ _csrf: 'wrong' }) })).status, 403);

  triageKey = '';
  const unavailable = await aiPost(`/admin/inquiries/${contactId}/triage/run`, {});
  assert.equal(unavailable.status, 302);
  assert.match(await page(), /AI triage unavailable\./);
  assert.equal((await db.query('SELECT status FROM srca.inquiry_triage WHERE inquiry_id = $1', [contactId])).rows[0].status, 'unavailable');

  triageKey = 'synthetic-test-key';
  assert.equal((await aiPost(`/admin/inquiries/${contactId}/triage/run`, {})).status, 302);
  const sent = JSON.stringify(triageInput);
  for (const secret of ['contact@example.test', '+677 12345', 'Example', 'staff@example.test', 'Contact</script>']) assert.ok(!sent.includes(secret), secret);
  assert.deepEqual(triageInput.staff.map(person => [person.first_name, person.role]), [['Staff', 'admin']]);
  assert.equal(triageInput.inquiry.chosen_type, 'partner');
  const suggested = await page();
  assert.match(suggested, /Awaiting review/);
  assert.match(suggested, /Investor or institutional funder/);
  assert.match(suggested, /Handles funders\./);
  assert.ok(!(await (await request(`/admin/inquiries/${contactId}`, 'viewer')).text()).includes('Accept Suggestion'));

  // Staff change the type: one override is logged, the chosen owner is assigned.
  const review = await aiPost(`/admin/inquiries/${contactId}/triage`, { type: 'partner', pillars: 'education', value: 'high', spam: 'no', owner_id: '1' });
  assert.equal(review.status, 302);
  const overrides = await db.query('SELECT field, ai_value, staff_value, overridden_by FROM srca.inquiry_triage_overrides WHERE inquiry_id = $1', [contactId]);
  assert.deepEqual(overrides.rows.map(row => [row.field, row.ai_value, row.staff_value, String(row.overridden_by)]), [['type', 'funder', 'partner', '1']]);
  assert.equal(String((await db.query('SELECT owner_id FROM srca.inquiries WHERE inquiry_id = $1', [contactId])).rows[0].owner_id), '1');
  const logged = await db.query(`SELECT detail FROM srca.audit_log WHERE action = 'inquiry_triage_reviewed' ORDER BY audit_id DESC LIMIT 1`);
  assert.deepEqual(logged.rows[0].detail.overrides, ['type']);
  assert.match(await (await request('/admin/inquiries')).text(), /AI triage suggestions accepted: 0 of 1/);
  assert.ok(!(await (await request('/admin/inquiries', 'viewer')).text()).includes('AI triage suggestions accepted'));
  assert.ok((await aiPost(`/admin/inquiries/${contactId}/triage`, { type: 'sponsor', value: 'high', spam: 'no' })).status === 302);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM srca.inquiry_triage_overrides')).rows[0].n, 1, 'invalid review is not saved');

  // Accepting the suggestion as-is counts as accepted.
  assert.equal((await aiPost(`/admin/inquiries/${contactId}/triage`, { accept: 'yes' })).status, 302);
  assert.match(await (await request('/admin/inquiries')).text(), /AI triage suggestions accepted: 1 of 1/);
  assert.match(await page(), /Reviewed by/);

  await db.query('DELETE FROM srca.inquiry_triage_overrides; DELETE FROM srca.inquiry_triage');
  await db.query('UPDATE srca.inquiries SET owner_id = NULL WHERE inquiry_id = $1', [contactId]);
});

test('donor update: approved, consented, published figures only, each linked to its entries; AI optional', async (t) => {
  t.mock.method(console, 'warn', () => {});
  await db.query(`INSERT INTO srca.projects (project_id, pillar_id, slug, name, kind, summary, body, image, published)
    SELECT 99, pillar_id, 'hidden-project', 'Hidden project', 'project', '', '', '', false FROM srca.pillars WHERE pillar_key = 'basic-needs'`);
  const entry = async (values) => (await db.query(`INSERT INTO srca.field_entries (client_id, project_id, recorded_by, entry_type, entry_date, recorded_at,
      status, people_served, story, story_consent_by, story_consent_at, story_withdrawn_at, latitude, longitude)
    VALUES ($1, $2, 2, $3, $4, now(), $5, $6, $7, $8, $9, $10, -9.43, 159.95) RETURNING entry_id`,
  [randomUUID(), values.project || 1, values.type || 'visit', values.date || '2026-06-10', values.status || 'Approved', values.served ?? null,
    values.story || null, values.story ? 'Consent Giver Name' : null, values.story ? new Date() : null, values.withdrawn || null])).rows[0].entry_id;
  const visit = await entry({ served: 25 });
  const story = await entry({ type: 'story', story: 'The new water tank means Mary no longer walks to the river.' });
  await entry({ served: 99, status: 'Pending review' });
  await entry({ type: 'story', story: 'Withdrawn story text', withdrawn: new Date() });
  await entry({ served: 500, project: 99 });
  await entry({ served: 7, date: '2026-07-02' });

  const url = '/admin/donor-update?from=2026-06-01&to=2026-06-30';
  assert.equal((await request(url, 'viewer')).status, 403);
  assert.ok(!(await (await request('/admin', 'viewer')).text()).includes('/admin/donor-update'));
  assert.ok((await (await request('/admin', 'editor')).text()).includes('href="/admin/donor-update"'));
  const html = await (await request(url, 'editor')).text();
  assert.match(html, /People served \(sum of approved visit and people-served reports\)<\/td><td><strong>25<\/strong>/);
  assert.ok(html.includes(`href="/admin/field-entries/${visit}"`) && html.includes(`href="/admin/field-entries/${story}"`));
  for (const hidden of ['Withdrawn story text', 'Hidden project', 'Consent Giver Name']) assert.ok(!html.includes(hidden), hidden);
  assert.equal((await request('/admin/donor-update?from=2026-06-30&to=2026-06-01', 'editor')).status, 422);

  const draft = await aiPost('/admin/donor-update', { from: '2026-06-01', to: '2026-06-30' }, 'editor');
  assert.equal(draft.status, 200);
  const drafted = await draft.text();
  assert.match(drafted, new RegExp(`we served <span class="donor-figure"><a href="#figure-F\\d+"[^>]*>25</a><sup><a href="/admin/field-entries/${visit}">#${visit}</a></sup></span> people`));
  assert.ok(drafted.includes(`(story <a href="/admin/field-entries/${story}">#${story}</a>)`));
  assert.match(drafted, /This month we served 25 people\./);
  const sent = JSON.stringify(donorInput);
  for (const secret of ['Consent Giver Name', '-9.43', '159.95', 'field@example.test', 'Withdrawn story text', 'Hidden project', `"${visit}"`]) assert.ok(!sent.includes(secret), secret);
  assert.ok(sent.includes('Mary no longer walks'));
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM srca.audit_log WHERE action = 'donor_update_drafted'`)).rows[0].n, 1);
  assert.equal((await request('/admin/donor-update', 'editor', { method: 'POST', body: new URLSearchParams({ _csrf: 'wrong', from: '2026-06-01', to: '2026-06-30' }) })).status, 403);

  donorKey = '';
  const fallback = await (await aiPost('/admin/donor-update', { from: '2026-06-01', to: '2026-06-30' }, 'editor')).text();
  assert.match(fallback, /AI drafting unavailable/);
  assert.ok(fallback.includes(`href="/admin/field-entries/${visit}"`));
  donorKey = 'synthetic-test-key';
  assert.equal((await aiPost('/admin/donor-update', { from: '2025-01-01', to: '2025-01-31' }, 'editor')).status, 422);

  await db.query(`DELETE FROM srca.field_entries WHERE entry_date IN ('2026-06-10', '2026-07-02'); DELETE FROM srca.projects WHERE project_id = 99`);
});


// ---- Site Content: contact details, partners, Accountability and Founders pages ----------------
const siteLib = require('../lib/siteContent');
const siteTypes = require('../lib/siteTypes');

// The editor form for an item, as a browser would post it (every field, with `changes` applied).
async function siteForm(contentId, changes = {}) {
  const page = await (await request(`/admin/site/${contentId}`, 'editor')).text();
  const rev = /name="rev" value="(\d+)"/.exec(page)[1];
  const item = await siteLib.getItem(db, contentId);
  const values = {};
  for (const [k, v] of Object.entries(item.current)) if (!k.startsWith('__')) values[k] = v == null ? '' : v === true ? 'yes' : v === false ? '' : String(v);
  return new URLSearchParams({ _csrf: 'test-session-token', rev, ...values, ...changes });
}
const fixedId = async (type, key) => {
  await request('/admin/site', 'editor'); // creates the fixed items on first visit
  return (await db.query('SELECT content_id FROM srca.site_content WHERE content_type = $1 AND content_key = $2', [type, key])).rows[0].content_id;
};

test('contact and organization details: defaults match today, a published change reaches the footer', async () => {
  await db.query('SAVEPOINT site_contact');
  try {
    const content = require('../site-content');
    const { org, contact } = siteLib.orgDetails(await siteLib.publishedSite(db));
    assert.deepEqual(org.address, content.org.address);
    assert.equal(org.phones, content.org.phones);
    assert.equal(contact.email, content.contact.email);
    const id = await fixedId('page', 'contact');
    // A badly formed email is refused and nothing is published.
    const bad = await request(`/admin/site/${id}/publish`, 'editor', { method: 'POST', body: await siteForm(id, { contact_email: 'not-an-email' }) });
    assert.equal(bad.status, 422);
    assert.ok((await bad.text()).includes('Enter an email address'));
    // Viewers can't publish.
    assert.equal((await request(`/admin/site/${id}/publish`, 'viewer', { method: 'POST', body: await siteForm(id, { contact_name: 'X' }) })).status, 403);
    const published = await request(`/admin/site/${id}/publish`, 'editor', { method: 'POST', body: await siteForm(id, {
      contact_name: 'Grace <b>Tester</b>', contact_email: 'grace@example.org', org_email: 'office@example.org',
      phones: '+677 111 2222 or +677 333 4444', mailing_line1: 'PO Box 9', legal: 'Registered under test law',
    }) });
    assert.equal(published.status, 303);
    const after = siteLib.orgDetails(await siteLib.publishedSite(db));
    assert.equal(after.contact.name, 'Grace <b>Tester</b>');
    assert.equal(after.contact.email, 'grace@example.org');
    assert.deepEqual(after.org.phoneList, ['+677 111 2222', '+677 333 4444']);
    // The footer and Organization Details show the published values (escaped).
    const html = await (await request(`/admin/site/${id}/preview`, 'viewer')).text();
    assert.ok(html.includes('mailto:office@example.org') && html.includes('tel:+6771112222') && html.includes('PO Box 9'));
    assert.ok(html.includes('Registered under test law') && !html.includes(content.org.legal));
  } finally { await db.query('ROLLBACK TO SAVEPOINT site_contact'); siteLib.invalidate(); }
});

test('partners: only http(s) websites, on /about only once published, hidden ones disappear', async () => {
  await db.query('SAVEPOINT site_partner');
  try {
    const fields = siteTypes.fieldsFor('partner');
    for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hi', 'ftp://example.org', 'example.org']) {
      assert.ok(siteLib.readForm(fields, { name: 'P', summary: 'S', website: url }).errors.website, url);
    }
    assert.deepEqual(siteLib.readForm(fields, { name: 'P', summary: 'S', website: 'https://example.org/about' }).errors, {});
    const made = await request('/admin/site/new/partner', 'editor', { method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token', title: 'Island Uni <i>' }) });
    assert.equal(made.status, 303);
    const id = made.headers.get('location').split('/').pop();
    const aboutHtml = async () => (await request(`/admin/site/${await fixedId('page', 'about')}/preview`, 'viewer')).text();
    // Saved as a draft: not on the About page.
    assert.equal((await request(`/admin/site/${id}`, 'editor', { method: 'POST', body: await siteForm(id, { summary: 'Student projects in Honiara.', website: 'https://uni.example.org' }) })).status, 303);
    assert.ok(!(await aboutHtml()).includes('Our Partners'));
    // A javascript: website can't be saved or published.
    const evil = await request(`/admin/site/${id}/publish`, 'editor', { method: 'POST', body: await siteForm(id, { website: 'javascript:alert(1)' }) });
    assert.equal(evil.status, 422);
    assert.ok(!(await aboutHtml()).includes('Our Partners'));
    // Published: listed, escaped, linked.
    assert.equal((await request(`/admin/site/${id}/publish`, 'editor', { method: 'POST', body: await siteForm(id, { website: 'https://uni.example.org' }) })).status, 303);
    let html = await aboutHtml();
    assert.ok(html.includes('Our Partners') && html.includes('Island Uni &lt;i&gt;') && html.includes('href="https://uni.example.org"'));
    assert.ok(!html.includes('<i>'));
    // Hidden: gone again; it can then be deleted.
    assert.equal((await request(`/admin/site/${id}/hide`, 'editor', { method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token' }) })).status, 303);
    html = await aboutHtml();
    assert.ok(!html.includes('Our Partners'));
    assert.equal((await request(`/admin/site/${id}/delete`, 'editor', { method: 'POST', body: new URLSearchParams({ _csrf: 'test-session-token' }) })).status, 303);
    assert.equal((await db.query('SELECT 1 FROM srca.site_content WHERE content_id = $1', [id])).rowCount, 0);
  } finally { await db.query('ROLLBACK TO SAVEPOINT site_partner'); siteLib.invalidate(); }
});

test('Accountability and Founders pages: today’s text by default, published edits shown', async () => {
  await db.query('SAVEPOINT site_pages');
  try {
    const acct = await fixedId('page', 'accountability');
    let html = await (await request(`/admin/site/${acct}/preview`, 'viewer')).text();
    for (const text of ['Field-Verified Results', 'Reviewed by Staff', 'Request Our Governance Documents', 'Financial statements']) assert.ok(html.includes(text), text);
    // An accountability item created before these fields existed still opens with today's wording.
    await db.query(`UPDATE srca.site_versions SET data = '{"lead":"Old lead"}' WHERE content_id = $1`, [acct]);
    siteLib.invalidate();
    const editor = await (await request(`/admin/site/${acct}`, 'editor')).text();
    assert.ok(editor.includes('Giving You Can See') && editor.includes('Annual and program reports'));
    assert.equal((await request(`/admin/site/${acct}/publish`, 'editor', { method: 'POST', body: await siteForm(acct, {
      commit2_heading: 'A Registered <Charity>', docs_list: 'Audit report\nBoard minutes' }) })).status, 303);
    html = await (await request(`/admin/site/${acct}/preview`, 'viewer')).text();
    assert.ok(html.includes('A Registered &lt;Charity&gt;') && html.includes('Board minutes') && !html.includes('Financial statements'));
    assert.ok(html.includes('Old lead'));

    const founders = await fixedId('page', 'founders');
    html = await (await request(`/admin/site/${founders}/preview`, 'viewer')).text();
    assert.ok(html.includes('Corey and Janis Lindley') && html.includes('founders-water-tank.jpg') && html.includes('Why They Serve'));
    assert.equal((await request(`/admin/site/${founders}/publish`, 'editor', { method: 'POST', body: await siteForm(founders, { why_heading: 'Why We Serve' }) })).status, 303);
    assert.ok((await (await request(`/admin/site/${founders}/preview`, 'viewer')).text()).includes('Why We Serve'));
  } finally { await db.query('ROLLBACK TO SAVEPOINT site_pages'); siteLib.invalidate(); }
});

test('paper records: past dates only, no location, duplicates caught, photos need consent; same rules from the field app', async () => {
  await db.query('SAVEPOINT paper_records');
  try {
    await db.query(`INSERT INTO srca.projects (project_id, pillar_id, slug, name, kind, summary, body, image)
      SELECT 2, pillar_id, 'education-support', 'Education Support', 'project', '', '', '' FROM srca.pillars WHERE pillar_key = 'education'`);
    assert.equal((await request('/admin/field-entries/paper', 'viewer')).status, 403);
    assert.equal((await request('/admin/field-entries/paper', 'editor')).status, 200);
    assert.ok((await (await request('/admin/field-entries', 'editor')).text()).includes('Add Paper Records'));
    assert.ok(!(await (await request('/admin/field-entries', 'viewer')).text()).includes('Add Paper Records'));

    const post = (fields, photos = []) => {
      const form = new FormData();
      Object.entries(fields).forEach(([k, v]) => form.append(k, v));
      photos.forEach((bytes, i) => form.append('photos', new Blob([bytes], { type: 'image/jpeg' }), `p${i}.jpg`));
      return request('/admin/field-entries/paper', 'editor', { method: 'POST', body: form });
    };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal' }).format(new Date());
    const base = { _csrf: 'test-session-token', entry_type: 'people_served', project: 'education-support', entry_date: '2025-06-14',
      people_served: '37', paper_recorded_by: 'Mary <b>Tome</b>', paper_ref: 'Notebook 3, p. 12', next: 'done' };

    let response = await post({ ...base, entry_date: today });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /before today/);
    assert.equal((await post({ ...base, entry_date: '2024-12-31' })).status, 422);

    response = await post(base);
    assert.equal(response.status, 303);
    const { rows: [saved] } = await db.query("SELECT * FROM srca.field_entries WHERE paper_ref = 'Notebook 3, p. 12'");
    assert.equal(saved.source, 'paper');
    assert.equal(saved.latitude, null);
    assert.equal(saved.status, 'Pending review');
    assert.equal(saved.people_served, 37);
    assert.equal(String(saved.recorded_by), '1');

    // the same sheet again: asks first, then saves when told it's different
    response = await post(base);
    assert.equal(response.status, 409);
    assert.ok((await response.text()).includes(`entry #${saved.entry_id}`));
    assert.equal((await post({ ...base, add_anyway: 'yes' })).status, 303);
    const html = await (await request(`/admin/field-entries/${saved.entry_id}`)).text();
    for (const text of ['Paper record, typed in later', 'Mary &lt;b&gt;Tome&lt;/b&gt;', 'Possible duplicate', 'Paper record: no location.']) assert.ok(html.includes(text), text);
    assert.ok(!html.includes('<b>Tome</b>'));

    // photos: consent required, and only real JPEGs
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const photoBase = { ...base, entry_type: 'visit', people_served: '', paper_ref: 'Photo sheet' };
    assert.match(await (await post(photoBase, [jpeg])).text(), /who gave consent/);
    assert.match(await (await post({ ...photoBase, consent_by: 'Village chief', consent_ok: 'yes' }, [Buffer.from('\x89PNG')])).text(), /must be JPEG/);
    assert.equal((await post({ ...photoBase, consent_by: 'Village chief', consent_ok: 'yes' }, [jpeg, jpeg])).status, 303);
    const { rows: photos } = await db.query(`SELECT f.consent_by, f.consent_at FROM srca.field_photos f JOIN srca.field_entries e USING (entry_id)
      WHERE e.paper_ref = 'Photo sheet'`);
    assert.equal(photos.length, 2);
    assert.equal(photos[0].consent_by, 'Village chief');

    // the field app: a paper record drops any GPS and needs a past date
    const token = 'paper-test-device-key-0123456789abcdef';
    await db.query(`INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (2, 'field_device', $1, now() + interval '1 day')`,
      [require('../lib/passwords').hashToken(token)]);
    const phone = (body) => request('/api/field-entries', 'none', { method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ client_id: randomUUID(), entry_type: 'visit', project: 'education-support', pillar: 'education',
        source: 'paper', latitude: -9.43, longitude: 159.95, recorded_at: new Date().toISOString(), ...body }) });
    response = await phone({ entry_date: today });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /before today/);
    response = await phone({ entry_date: '2025-07-01', paper_recorded_by: 'John' });
    assert.equal(response.status, 200);
    const { entry } = await response.json();
    assert.equal(entry.source, 'paper');
    assert.equal(entry.has_location, false);
    assert.equal(entry.paper_recorded_by, 'John');
  } finally { await db.query('ROLLBACK TO SAVEPOINT paper_records'); }
});
