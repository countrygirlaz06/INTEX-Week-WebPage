// Database reads (and a few writes) behind the admin Overview page and the Inquiry CRM: the
// dashboard counts, the inquiry list and its filters, one inquiry's details, editing an inquiry,
// the notifications bell, and the list of possible owners.
const { fullNameSql } = require('./names');
const { countries } = require('../inquiries');
// Read models for the staff overview. Keep inquiry contact details on the inquiry pages.
// The stages an inquiry moves through, in order.
const INQUIRY_STATUSES = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'];

// The count cards at the top of the Overview page, all in one query: new inquiries, open ones
// with no owner, overdue ones, field entries waiting for review, and active employees.
async function overviewTotals(pool) {
  const { rows } = await pool.query(`SELECT
      (SELECT count(*)::int FROM srca.inquiries WHERE status = 'New') AS new_inquiries,
      (SELECT count(*)::int FROM srca.inquiries WHERE owner_id IS NULL AND status <> 'Closed') AS unassigned_inquiries,
      (SELECT count(*)::int FROM srca.inquiries i WHERE ${overdueSql('i')}) AS overdue_inquiries,
      (SELECT count(*)::int FROM srca.field_entries WHERE status = 'Pending review') AS pending_entries,
      (SELECT count(*)::int FROM srca.users u JOIN srca.roles r USING (role_id)
        WHERE r.role_key = 'employee' AND u.status = 'active') AS active_employees`);
  return rows[0];
}

// Everything on the Overview page, loaded at the same time (Promise.all):
//   totals     the count cards above
//   inquiries  5 open inquiries needing attention: unassigned first, then New, then oldest
//   entries    the 5 most recent field entries
//   employees  up to 10 employees, most recently synced first, with entries this week and pending
async function overview(pool) {
  const [totals, inquiries, entries, employees] = await Promise.all([
    overviewTotals(pool),
    // "(i.owner_id IS NULL) DESC" sorts true before false, so unassigned inquiries come first.
    pool.query(`SELECT i.inquiry_id, ${fullNameSql('i')} AS contact_name, i.organization, i.inquiry_type,
        i.status, i.received_at, NULLIF(${fullNameSql('u')}, '') AS owner
      FROM srca.inquiries i LEFT JOIN srca.users u ON u.user_id = i.owner_id
      WHERE i.status <> 'Closed'
      ORDER BY (i.owner_id IS NULL) DESC, (i.status = 'New') DESC, i.received_at, i.inquiry_id LIMIT 5`),
    pool.query(`SELECT e.entry_id, e.entry_type, e.status, e.received_at, p.name AS project,
        ${fullNameSql('u')} AS employee
      FROM srca.field_entries e JOIN srca.projects p USING (project_id)
      LEFT JOIN srca.users u ON u.user_id = e.recorded_by
      ORDER BY e.received_at DESC, e.entry_id DESC LIMIT 5`),
    pool.query(`SELECT ${fullNameSql('u')} AS full_name, u.status, max(e.received_at) AS last_sync,
        count(e.entry_id) FILTER (WHERE e.received_at >= now() - interval '7 days')::int AS recent_entries,
        count(e.entry_id) FILTER (WHERE e.status = 'Pending review')::int AS pending_entries
      FROM srca.users u JOIN srca.roles r USING (role_id)
      LEFT JOIN srca.field_entries e ON e.recorded_by = u.user_id
      WHERE r.role_key = 'employee' AND u.status <> 'disabled'
      GROUP BY u.user_id, u.status
      ORDER BY max(e.received_at) DESC NULLS LAST, full_name, u.user_id LIMIT 10`),
  ]);
  return { totals, inquiries: inquiries.rows, entries: entries.rows, employees: employees.rows };
}

// Inquiry CRM filters, read from the query string (or a posted form). Anything unexpected is
// dropped, so a hand-edited URL can't reach the SQL. Type and pillar are checked against the
// known keys by the caller-supplied lists when given; otherwise just by shape.
// A user id: a positive whole number of up to 19 digits.
const OWNER_ID_RE = /^[1-9]\d{0,18}$/;
// Filters: status, type, pillar, owner ('unassigned', 'me' or a user id), open only, overdue only,
// and q (search text, up to 100 characters).
function inquiryFilters(query, known = {}) {
  // A repeated parameter (?type=a&type=b) arrives as an array; only accept a single string.
  const one = (v) => (typeof v === 'string' ? v : '');
  const type = one(query.type), pillar = one(query.pillar), owner = one(query.owner);
  const q = one(query.q).trim().replace(/\s+/g, ' ').slice(0, 100);
  return {
    status: INQUIRY_STATUSES.includes(query.status) ? query.status : '',
    type: (known.types ? known.types.includes(type) : /^[a-z]{1,20}$/.test(type)) ? type : '',
    pillar: (known.pillars ? known.pillars.includes(pillar) : /^[a-z-]{1,40}$/.test(pillar)) ? pillar : '',
    owner: owner === 'unassigned' || owner === 'me' || OWNER_ID_RE.test(owner) ? owner : '',
    open: query.open === 'yes',
    overdue: query.overdue === 'yes',
    q,
  };
}

// The same filters as a query string, for links and "back to the list" redirects.
function inquiryQuery(filters) {
  const params = new URLSearchParams();
  for (const key of ['status', 'type', 'pillar', 'owner', 'q']) if (filters[key]) params.set(key, filters[key]);
  if (filters.open) params.set('open', 'yes');
  if (filters.overdue) params.set('overdue', 'yes');
  const text = params.toString();
  return text ? `?${text}` : '';
}

// "No staff response after 5 business days": the inquiry is still New and at least five
// weekdays (Mon-Fri, Solomon Islands calendar) have passed since the day it arrived.
// Moving it to Contacted (or any later status) is what counts as a response.
// Returns a piece of SQL (true/false) to drop into other queries. generate_series lists every day
// from the day after it arrived up to today; the WHERE keeps weekdays (isodow 1-5) and counts them.
const BUSINESS_DAYS = 5;
function overdueSql(alias = 'i') {
  return `(${alias}.status = 'New' AND (SELECT count(*) FROM generate_series(
      (${alias}.received_at AT TIME ZONE 'Pacific/Guadalcanal')::date + 1,
      (now() AT TIME ZONE 'Pacific/Guadalcanal')::date, interval '1 day') AS d(day)
    WHERE extract(isodow FROM d.day) < 6) >= ${BUSINESS_DAYS})`;
}

// WHERE clause + parameters for a set of filters. userId is the signed-in person ("Mine").
// Shared by the list, its count, and the CSV export so they always agree.
// Every value goes in as a numbered parameter ($1, $2, ...), never pasted into the SQL text,
// which is what protects against SQL injection.
function inquiryWhere(filters, userId = null) {
  const params = [], clauses = [];
  // Adds a value to the parameter list and returns its placeholder, e.g. "$3".
  const p = (value) => { params.push(value); return `$${params.length}`; };
  if (filters.status) clauses.push(`i.status = ${p(filters.status)}`);
  if (filters.type) clauses.push(`i.inquiry_type = ${p(filters.type)}`);
  // Pillar: keep inquiries that chose this pillar (one of possibly several).
  if (filters.pillar) {
    clauses.push(`EXISTS (SELECT 1 FROM srca.inquiry_pillars ip JOIN srca.pillars pl USING (pillar_id)
      WHERE ip.inquiry_id = i.inquiry_id AND pl.pillar_key = ${p(filters.pillar)})`);
  }
  if (filters.owner === 'unassigned') clauses.push('i.owner_id IS NULL');
  else if (filters.owner === 'me') clauses.push(`i.owner_id = ${p(userId ?? 0)}`);
  else if (filters.owner) clauses.push(`i.owner_id = ${p(filters.owner)}`);
  if (filters.open) clauses.push(`i.status <> 'Closed'`);
  if (filters.overdue) clauses.push(overdueSql('i'));
  // Search: the text anywhere in the name, email or organization, ignoring capital letters (ILIKE).
  if (filters.q) {
    const like = p(`%${filters.q.replace(/[\\%_]/g, '\\$&')}%`);
    clauses.push(`(${fullNameSql('i')} ILIKE ${like} OR i.email ILIKE ${like} OR coalesce(i.organization, '') ILIKE ${like})`);
  }
  // All the filters must match (AND). No filters = no WHERE clause = every inquiry.
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

// The Inquiry CRM list: up to 100 matching inquiries (newest first) with owner name, pillars,
// support types, overdue flag, repeat-submitter count and note count. Also returns how many match
// in total, and how many are overdue overall (for the "overdue" filter button).
async function inquiryList(pool, filters, userId = null) {
  const { where, params } = inquiryWhere(filters, userId);
  const [list, count, overdue] = await Promise.all([
    pool.query(`SELECT i.*, ${fullNameSql('i')} AS contact_name,
        NULLIF(${fullNameSql('u')}, '') AS owner,
        ARRAY(SELECT p.label FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
          WHERE ip.inquiry_id = i.inquiry_id ORDER BY p.pillar_id) AS pillars,
        ARRAY(SELECT s.label FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
          WHERE ist.inquiry_id = i.inquiry_id ORDER BY s.support_type_id) AS support,
        ${overdueSql('i')} AS overdue,
        -- repeat submitters: how many inquiries share this email (matched case-insensitively)
        (SELECT count(*)::int FROM srca.inquiries o WHERE lower(o.email) = lower(i.email)) AS same_email,
        (SELECT count(*)::int FROM srca.inquiry_notes n WHERE n.inquiry_id = i.inquiry_id) AS note_count
      FROM srca.inquiries i LEFT JOIN srca.users u ON u.user_id = i.owner_id
      ${where} ORDER BY i.received_at DESC, i.inquiry_id DESC LIMIT 100`, params),
    pool.query(`SELECT count(*)::int AS total FROM srca.inquiries i ${where}`, params),
    pool.query(`SELECT count(*)::int AS n FROM srca.inquiries i WHERE ${overdueSql('i')}`),
  ]);
  return { inquiries: list.rows, total: count.rows[0].total, overdueTotal: overdue.rows[0].n };
}

// Everything about one inquiry for its detail page, including its booked call (if any).
// Returns undefined when there's no such inquiry.
async function inquiryDetail(pool, id) {
  const { rows } = await pool.query(`SELECT i.*, ${fullNameSql('i')} AS contact_name, NULLIF(${fullNameSql('u')}, '') AS owner,
      ARRAY(SELECT p.label FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
        WHERE ip.inquiry_id = i.inquiry_id ORDER BY p.label) AS pillars,
      ARRAY(SELECT s.label FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
        WHERE ist.inquiry_id = i.inquiry_id ORDER BY s.label) AS support_types,
      a.starts_at AS call_at, a.status AS call_status, ${overdueSql('i')} AS overdue
    FROM srca.inquiries i LEFT JOIN srca.users u ON u.user_id = i.owner_id
    LEFT JOIN srca.appointments a ON a.inquiry_id = i.inquiry_id
    WHERE i.inquiry_id = $1`, [id]);
  return rows[0];
}

// Sidebar notifications: inquiries still marked New that THIS staff member has not opened yet
// (srca.inquiry_views). Opening one takes it off your bell only; everyone else still sees it.
const UNSEEN = `i.status = 'New' AND NOT EXISTS (
    SELECT 1 FROM srca.inquiry_views v WHERE v.inquiry_id = i.inquiry_id AND v.user_id = $1)`;

// The newest `limit` unseen inquiries for the notifications dropdown, with the booked call time if any.
async function newInquiries(pool, userId, limit) {
  const { rows } = await pool.query(`SELECT i.inquiry_id, ${fullNameSql('i')} AS contact_name, i.inquiry_type, i.received_at,
      a.starts_at AS call_at
    FROM srca.inquiries i LEFT JOIN srca.appointments a ON a.inquiry_id = i.inquiry_id AND a.status = 'Booked'
    WHERE ${UNSEEN}
    ORDER BY i.received_at DESC, i.inquiry_id DESC LIMIT $2`, [userId, limit]);
  return rows;
}

// An inquiry as the form's values (same shape as readInquiry in inquiries.js), for the edit page.
// Returns { row (the raw database row), values (for the form) }, or null if not found.
async function inquiryFormValues(pool, id) {
  const { rows } = await pool.query(`SELECT i.*,
      ARRAY(SELECT p.pillar_key FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
        WHERE ip.inquiry_id = i.inquiry_id) AS pillar_keys,
      ARRAY(SELECT s.support_key FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
        WHERE ist.inquiry_id = i.inquiry_id) AS support_keys
    FROM srca.inquiries i WHERE i.inquiry_id = $1`, [id]);
  const row = rows[0];
  if (!row) return null;
  // Countries outside the form's list were typed in the "Your country" box.
  const listed = countries.includes(row.country) && row.country !== 'Other';
  return {
    row,
    values: {
      type: row.inquiry_type, source: row.source_page,
      firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone || '',
      organization: row.organization || '', role: row.role || '',
      country: listed ? row.country : 'Other', otherCountry: listed ? '' : row.country,
      state: listed ? row.state_province || '' : 'Not applicable',
      program: row.university_program || '', giving: row.giving_range || '',
      pillars: row.pillar_keys, support: row.support_keys,
      message: row.message, newsletter: row.newsletter_opt_in, consent: true,
    },
  };
}

// Save staff edits to an inquiry's details and its pillar / support choices (call inside a
// transaction). Returns the names of the fields that changed. Middle name, consent, status
// and owner are left as they are.
//   before  what inquiryFormValues() returned before the edit
//   v       the edited form values (already checked by validateInquiry)
async function updateInquiryDetails(client, id, before, v) {
  // The new value of each column, in database terms. Empty optional boxes are saved as NULL.
  const next = {
    inquiry_type: v.type, first_name: v.firstName, last_name: v.lastName, email: v.email, phone: v.phone || null,
    organization: v.organization || null, role: v.role || null,
    country: v.country === 'Other' ? v.otherCountry : v.country,
    state_province: v.state || null, // same as the public form saves ("Not applicable" for Other)
    university_program: v.program || null, giving_range: v.giving || null, message: v.message,
    newsletter_opt_in: v.newsletter,
  };
  // Columns whose value is different from before (for the audit log and to skip empty saves).
  const changed = Object.keys(next).filter((k) => (before.row[k] ?? null) !== next[k]);
  // True when two lists hold the same items, in any order.
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const pillarsChanged = !sameSet(before.values.pillars, v.pillars);
  const supportChanged = !sameSet(before.values.support, v.support);
  if (pillarsChanged) changed.push('pillars');
  if (supportChanged) changed.push('support_types');
  if (!changed.length) return changed; // nothing changed: don't touch the database
  // Builds "inquiry_type = $2, first_name = $3, ..." from the column names ($1 is the id).
  // Column names come from `next` above, never from the form, so this is safe.
  const cols = Object.keys(next);
  await client.query(`UPDATE srca.inquiries SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE inquiry_id = $1`,
    [id, ...cols.map((c) => next[c])]);
  // Pillars and support types live in link tables (one row per choice). When they change, remove
  // the old rows and add the new choices, looking up each one's id from its key.
  if (pillarsChanged) {
    await client.query('DELETE FROM srca.inquiry_pillars WHERE inquiry_id = $1', [id]);
    await client.query(`INSERT INTO srca.inquiry_pillars (inquiry_id, pillar_id)
      SELECT $1, pillar_id FROM srca.pillars WHERE pillar_key = ANY($2::text[])`, [id, v.pillars]);
  }
  if (supportChanged) {
    await client.query('DELETE FROM srca.inquiry_support_types WHERE inquiry_id = $1', [id]);
    await client.query(`INSERT INTO srca.inquiry_support_types (inquiry_id, support_type_id)
      SELECT $1, support_type_id FROM srca.support_types WHERE support_key = ANY($2::text[])`, [id, v.support]);
  }
  return changed;
}

// How many inquiries this staff member hasn't opened yet (turns the bell green when above 0).
async function unseenInquiryCount(pool, userId) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM srca.inquiries i WHERE ${UNSEEN}`, [userId]);
  return rows[0].n;
}

// Remember that this person opened this inquiry (no-op if the inquiry doesn't exist or was seen before).
async function markInquirySeen(pool, userId, inquiryId) {
  await pool.query(`INSERT INTO srca.inquiry_views (user_id, inquiry_id)
    SELECT $1, inquiry_id FROM srca.inquiries WHERE inquiry_id = $2
    ON CONFLICT (user_id, inquiry_id) DO NOTHING`, [userId, inquiryId]);
}

// Staff who can own an inquiry: active admin, editor and viewer accounts.
async function inquiryOwners(pool) {
  const { rows } = await pool.query(`SELECT u.user_id, ${fullNameSql('u')} AS full_name
    FROM srca.users u JOIN srca.roles r USING (role_id)
    WHERE r.role_key IN ('admin', 'editor', 'viewer') AND u.status = 'active'
    ORDER BY full_name, u.user_id`);
  return rows;
}

module.exports = { inquiryQuery, inquiryWhere, overdueSql, BUSINESS_DAYS, inquiryFormValues, updateInquiryDetails, newInquiries, unseenInquiryCount, markInquirySeen, inquiryOwners, overview, overviewTotals, inquiryFilters, inquiryList, inquiryDetail, INQUIRY_STATUSES };
