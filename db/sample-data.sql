-- OPTIONAL. Demo giving and field entries so you can see the partner portal, the employee page
-- and the home page numbers filled in before real data exists. Run schema.sql, seed-projects.sql
-- and create-admin first, then create a partner account and an employee account in the Admin
-- page, edit the two emails below and run this. Do NOT run this in production.
SET search_path TO srca;

INSERT INTO donations (user_id, project_id, reference, amount_cents, donated_on, recorded_by)
SELECT u.user_id, p.project_id, d.ref, d.amount, d.day::date, u.created_by
FROM (VALUES
  ('education-support', 'SAMPLE-1', 250000, '2026-03-14'),
  ('water-shelter',     'SAMPLE-2', 500000, '2026-05-02'),
  ('cafe',              'SAMPLE-3', 150000, '2026-08-19'),
  ('water-shelter',     'SAMPLE-4', 300000, '2026-10-07')
) AS d(slug, ref, amount, day)
JOIN projects p ON p.slug = d.slug
JOIN users u ON lower(u.email) = lower('partner@example.org')    -- <-- change me
ON CONFLICT (reference) DO NOTHING;

INSERT INTO field_entries (client_id, project_id, recorded_by, entry_type, entry_date, people_served,
                           employees, hours_worked, monthly_revenue_sbd, recorded_at, status,
                           reviewed_by, reviewed_at, updated_by)
SELECT gen_random_uuid(), p.project_id, u.user_id, e.type, e.day::date, e.people,
       e.employees, e.hours, e.revenue, e.day::date + time '10:00', 'Approved',
       u.created_by, now(), u.user_id
FROM (VALUES
  ('water-shelter',     'people_served', '2026-09-02', 64,   NULL, NULL, NULL),
  ('water-shelter',     'visit',         '2026-09-16', 40,   NULL, NULL, NULL),
  ('education-support', 'people_served', '2026-10-05', 85,   NULL, NULL, NULL),
  ('cafe',              'business',      '2026-10-21', NULL, 4,    320,  5400)
) AS e(slug, type, day, people, employees, hours, revenue)
JOIN projects p ON p.slug = e.slug
JOIN users u ON lower(u.email) = lower('employee@example.org');  -- <-- change me
