BEGIN;

CREATE SCHEMA IF NOT EXISTS srca_public;

CREATE TABLE IF NOT EXISTS srca_public.inquiries (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_key uuid NOT NULL UNIQUE,
  received_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  inquiry_type text NOT NULL CHECK (inquiry_type IN ('donor', 'funder', 'partner', 'university', 'business', 'volunteer', 'other')),
  source_page text NOT NULL CHECK (source_page IN ('home', 'about', 'inquiry')),
  contact_name varchar(120) NOT NULL,
  email varchar(254) NOT NULL,
  phone varchar(40),
  organization varchar(160),
  role varchar(120),
  country varchar(120) NOT NULL,
  region varchar(120),
  university_program varchar(160),
  giving_range text,
  message varchar(3000) NOT NULL,
  newsletter_opt_in boolean NOT NULL DEFAULT false,
  consent_to_contact boolean NOT NULL CHECK (consent_to_contact),
  status text NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed')),
  assigned_contact text
);

CREATE TABLE IF NOT EXISTS srca_public.inquiry_pillars (
  inquiry_id integer REFERENCES srca_public.inquiries(id) ON DELETE CASCADE,
  pillar text CHECK (pillar IN ('education', 'basic-needs', 'job-creation', 'not-sure')),
  PRIMARY KEY (inquiry_id, pillar)
);

CREATE TABLE IF NOT EXISTS srca_public.inquiry_support (
  inquiry_id integer REFERENCES srca_public.inquiries(id) ON DELETE CASCADE,
  support_type text CHECK (support_type IN ('funding', 'student-projects', 'mentoring', 'expertise', 'in-kind', 'not-sure')),
  PRIMARY KEY (inquiry_id, support_type)
);

-- The field app team can replace the results query with its approved-entry source.
-- Each row records an incremental count, not a running total or a repeated headcount.
CREATE TABLE IF NOT EXISTS srca_public.field_results (
  entry_id text NOT NULL,
  metric text NOT NULL CHECK (metric IN ('learning_sessions', 'water_shelter_projects', 'paid_work_hours')),
  amount integer NOT NULL CHECK (amount >= 0),
  recorded_on date NOT NULL,
  approved_for_publication boolean NOT NULL DEFAULT false,
  PRIMARY KEY (entry_id, metric)
);

COMMIT;
