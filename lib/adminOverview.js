const { fullNameSql } = require('./names');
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

module.exports = { newInquiries, unseenInquiryCount, markInquirySeen, inquiryOwners, overview, overviewTotals, inquiryFilters, inquiryList, inquiryDetail, INQUIRY_STATUSES };
