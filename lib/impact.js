// Numbers for the two personalised pages.
//
//   partnerGiving(userId)   total given, each payment, and a per-project roll-up (partner portal)
//   employeeImpact(userId)  totals from THIS employee's approved field entries (Field App page)
//
// Both read the tables in db/schema.sql. If your ERD names things differently, change only
// the SQL in this file; the pages just use the shapes returned here.

// A partner's giving history: every donation they made (newest first), the grand total in cents,
// and a Map from project slug to { total, count } for that project.
async function partnerGiving(pool, userId) {
  const payments = (
    await pool.query(
      `SELECT d.donation_id, d.donated_on, d.amount_cents, p.slug, p.name
         FROM srca.donations d JOIN srca.projects p USING (project_id)
        WHERE d.user_id = $1 ORDER BY d.donated_on DESC, d.donation_id DESC`,
      [userId],
    )
  ).rows;

  // Add up every payment. Number() because PostgreSQL returns big integers as strings.
  const total = payments.reduce((sum, row) => sum + Number(row.amount_cents), 0);

  // Group the payments by project and total each group.
  const bySlug = new Map();
  for (const row of payments) {
    const entry = bySlug.get(row.slug) || { slug: row.slug, total: 0, count: 0 };
    entry.total += Number(row.amount_cents);
    entry.count += 1;
    bySlug.set(row.slug, entry);
  }
  return { total, payments, projectTotals: bySlug };
}

// An employee's impact for the Field App page: totals (people served, stories, business reports,
// hours, entries) from their approved entries, their 5 most recent approved entries, and how many
// of their entries are still waiting for review.
async function employeeImpact(pool, userId) {
  // totals from the field entries this employee recorded that staff have approved.
  // COUNT(*) FILTER (WHERE ...) counts only the rows that match; COALESCE turns "no rows" into 0.
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(people_served), 0)::int                      AS people,
            COUNT(*) FILTER (WHERE entry_type = 'story')::int          AS stories,
            COUNT(*) FILTER (WHERE entry_type = 'business')::int       AS business_reports,
            COALESCE(SUM(hours_worked), 0)::float                     AS hours,
            COUNT(*)::int                                             AS entries
       FROM srca.field_entries WHERE recorded_by = $1 AND status = 'Approved'`,
    [userId],
  );
  const recent = (
    await pool.query(
      `SELECT e.entry_date, e.people_served, p.name AS project
         FROM srca.field_entries e JOIN srca.projects p USING (project_id)
        WHERE e.recorded_by = $1 AND e.status = 'Approved' ORDER BY e.entry_date DESC LIMIT 5`,
      [userId],
    )
  ).rows;
  const pending = (await pool.query(`SELECT COUNT(*)::int AS n FROM srca.field_entries WHERE recorded_by = $1 AND status = 'Pending review'`, [userId])).rows[0].n;
  return { ...rows[0], recent, pending };
}

module.exports = { partnerGiving, employeeImpact };
