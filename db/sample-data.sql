-- OPTIONAL. Demo giving and field entries so you can see the partner portal and employee page
-- filled in before real data exists. Run create-admin first, then create a partner account and
-- an employee account in the Admin page, then edit the two emails below and run this.
-- Do NOT run this in production.
SET search_path TO srca_accounts, public;

INSERT INTO donations (user_id, project_id, amount_cents, donated_on, reference)
SELECT u.user_id, p.project_id, d.amount, d.day::date, 'sample'
FROM (VALUES
  ('classroom-support', 250000, '2026-03-14'),
  ('water-tanks',       500000, '2026-05-02'),
  ('repair-crew',       150000, '2026-08-19'),
  ('water-tanks',       300000, '2026-10-07')
) AS d(slug, amount, day)
JOIN projects p ON p.slug = d.slug
JOIN users u ON lower(u.email) = lower('partner@example.org');   -- <-- change me

INSERT INTO field_entries (user_id, project_id, entry_date, people_reached, households, jobs_supported, hours_worked, status, approved_at)
SELECT u.user_id, p.project_id, e.day::date, e.people, e.homes, e.jobs, e.hours, 'approved', now()
FROM (VALUES
  ('water-tanks',       '2026-09-02', 64, 12, 0, 7.5),
  ('water-tanks',       '2026-09-16', 40,  8, 2, 6.0),
  ('classroom-support', '2026-10-05', 85,  0, 0, 5.0),
  ('repair-crew',       '2026-10-21', 30,  6, 4, 8.0)
) AS e(slug, day, people, homes, jobs, hours)
JOIN projects p ON p.slug = e.slug
JOIN users u ON lower(u.email) = lower('employee@example.org');  -- <-- change me
