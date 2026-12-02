const { fullNameSql } = require('./names');
const { countries } = require('../inquiries');
// Read models for the staff overview. Keep inquiry contact details on the inquiry pages.
const INQUIRY_STATUSES = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'];

async function overviewTotals(pool) {
  const { rows } = await pool.query(`SELECT
      (SELECT count(*)::int FROM srca.inquiries WHERE status = 'New') AS new_inquiries,
      (SELECT count(*)::int FROM srca.inquiries WHERE owner_id IS NULL AND status <> 'Closed') AS unassigned_inquiries,
      (SELECT count(*)::int FROM srca.field_entries WHERE status = 'Pending review') AS pending_entries,
      (SELECT count(*)::int FROM srca.users u JOIN srca.roles r USING (role_id)
        WHERE r.role_key = 'employee' AND u.status = 'active') AS active_employees`);
  return rows[0];
}

async function overview(pool) {
  const [totals, inquiries, entries, employees] = await Promise.all([
    overviewTotals(pool),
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

function inquiryFilters(query) {
  return {
    status: INQUIRY_STATUSES.includes(query.status) ? query.status : '',
    owner: query.owner === 'unassigned' ? 'unassigned' : '',
    open: query.open === 'yes',
  };
}

async function inquiryList(pool, filters) {
  const where = `WHERE ($1 = '' OR i.status = $1)
    AND ($2 = '' OR i.owner_id IS NULL) AND (NOT $3::boolean OR i.status <> 'Closed')`;
  const params = [filters.status, filters.owner, filters.open];
  const [list, count] = await Promise.all([
    pool.query(`SELECT i.*, ${fullNameSql('i')} AS contact_name,
        NULLIF(${fullNameSql('u')}, '') AS owner,
        ARRAY(SELECT p.label FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
          WHERE ip.inquiry_id = i.inquiry_id ORDER BY p.pillar_id) AS pillars,
        ARRAY(SELECT s.label FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
          WHERE ist.inquiry_id = i.inquiry_id ORDER BY s.support_type_id) AS support
      FROM srca.inquiries i LEFT JOIN srca.users u ON u.user_id = i.owner_id
      ${where} ORDER BY i.received_at DESC, i.inquiry_id DESC LIMIT 100`, params),
    pool.query(`SELECT count(*)::int AS total FROM srca.inquiries i ${where}`, params),
  ]);
  return { inquiries: list.rows, total: count.rows[0].total };
}

async function inquiryDetail(pool, id) {
  const { rows } = await pool.query(`SELECT i.*, ${fullNameSql('i')} AS contact_name, NULLIF(${fullNameSql('u')}, '') AS owner,
      ARRAY(SELECT p.label FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
        WHERE ip.inquiry_id = i.inquiry_id ORDER BY p.label) AS pillars,
      ARRAY(SELECT s.label FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
        WHERE ist.inquiry_id = i.inquiry_id ORDER BY s.label) AS support_types,
      a.starts_at AS call_at, a.status AS call_status
    FROM srca.inquiries i LEFT JOIN srca.users u ON u.user_id = i.owner_id
    LEFT JOIN srca.appointments a ON a.inquiry_id = i.inquiry_id
    WHERE i.inquiry_id = $1`, [id]);
  return rows[0];
}

// Sidebar notifications: inquiries still marked New that THIS staff member has not opened yet
// (srca.inquiry_views). Opening one takes it off your bell only; everyone else still sees it.
const UNSEEN = `i.status = 'New' AND NOT EXISTS (
    SELECT 1 FROM srca.inquiry_views v WHERE v.inquiry_id = i.inquiry_id AND v.user_id = $1)`;

async function newInquiries(pool, userId, limit) {
  const { rows } = await pool.query(`SELECT i.inquiry_id, ${fullNameSql('i')} AS contact_name, i.inquiry_type, i.received_at,
      a.starts_at AS call_at
    FROM srca.inquiries i LEFT JOIN srca.appointments a ON a.inquiry_id = i.inquiry_id AND a.status = 'Booked'
    WHERE ${UNSEEN}
    ORDER BY i.received_at DESC, i.inquiry_id DESC LIMIT $2`, [userId, limit]);
  return rows;
}

// An inquiry as the form's values (same shape as readInquiry in inquiries.js), for the edit page.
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
async function updateInquiryDetails(client, id, before, v) {
  const next = {
    inquiry_type: v.type, first_name: v.firstName, last_name: v.lastName, email: v.email, phone: v.phone || null,
    organization: v.organization || null, role: v.role || null,
    country: v.country === 'Other' ? v.otherCountry : v.country,
    state_province: v.state || null, // same as the public form saves ("Not applicable" for Other)
    university_program: v.program || null, giving_range: v.giving || null, message: v.message,
    newsletter_opt_in: v.newsletter,
  };
  const changed = Object.keys(next).filter((k) => (before.row[k] ?? null) !== next[k]);
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const pillarsChanged = !sameSet(before.values.pillars, v.pillars);
  const supportChanged = !sameSet(before.values.support, v.support);
  if (pillarsChanged) changed.push('pillars');
  if (supportChanged) changed.push('support_types');
  if (!changed.length) return changed;
  const cols = Object.keys(next);
  await client.query(`UPDATE srca.inquiries SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE inquiry_id = $1`,
    [id, ...cols.map((c) => next[c])]);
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

module.exports = { inquiryFormValues, updateInquiryDetails, newInquiries, unseenInquiryCount, markInquirySeen, inquiryOwners, overview, overviewTotals, inquiryFilters, inquiryList, inquiryDetail, INQUIRY_STATUSES };
