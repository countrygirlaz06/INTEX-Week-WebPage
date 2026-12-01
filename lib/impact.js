// Numbers for the two personalised pages.
//
//   partnerGiving(userId)   total given, each payment, and a per-project roll-up (partner portal)
//   employeeImpact(userId)  totals from THIS employee's approved field entries (Field App page)
//
// Both read the tables in db/accounts.sql. If your ERD names things differently, change only
// the SQL in this file; the pages just use the shapes returned here.
async function partnerGiving(pool, userId) {
  const payments = (
    await pool.query(
      `SELECT d.donation_id, d.donated_on, d.amount_cents, p.slug, p.name
         FROM srca_accounts.donations d JOIN srca_accounts.projects p USING (project_id)
        WHERE d.user_id = $1 ORDER BY d.donated_on DESC, d.donation_id DESC`,
      [userId],
    )
  ).rows;

  const total = payments.reduce((sum, row) => sum + Number(row.amount_cents), 0);

  const bySlug = new Map();
  for (const row of payments) {
    const entry = bySlug.get(row.slug) || { slug: row.slug, total: 0, count: 0 };
    entry.total += Number(row.amount_cents);
    entry.count += 1;
    bySlug.set(row.slug, entry);
  }
  return { total, payments, projectTotals: bySlug };
}

async function employeeImpact(pool, userId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(people_reached), 0)::int AS people,
            COALESCE(SUM(households), 0)::int     AS households,
            COALESCE(SUM(jobs_supported), 0)::int AS jobs,
            COALESCE(SUM(hours_worked), 0)::float AS hours,
            COUNT(*)::int                         AS entries
       FROM srca_accounts.field_entries WHERE user_id = $1 AND status = 'approved'`,
    [userId],
  );
  const recent = (
    await pool.query(
      `SELECT e.entry_date, e.people_reached, p.name AS project
         FROM srca_accounts.field_entries e LEFT JOIN srca_accounts.projects p USING (project_id)
        WHERE e.user_id = $1 AND e.status = 'approved' ORDER BY e.entry_date DESC LIMIT 5`,
      [userId],
    )
  ).rows;
  const pending = (await pool.query(`SELECT COUNT(*)::int AS n FROM srca_accounts.field_entries WHERE user_id = $1 AND status = 'pending'`, [userId])).rows[0].n;
  return { ...rows[0], recent, pending };
}

module.exports = { partnerGiving, employeeImpact };
