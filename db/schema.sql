-- =====================================================================
-- SR&C database: the 24 tables below (ERD: db/erd.png; the CRM notes/contacts and site management tables are newer), including
-- online gifts and call scheduling, plus the login session table
-- express-session needs.
-- =====================================================================
-- Run once against your database (safe to re-run: IF NOT EXISTS /
-- ON CONFLICT DO NOTHING everywhere):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/schema.sql
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/seed-projects.sql
--   node scripts/create-admin.js
--
-- Everything lives in the "srca" schema. Tables, in ERD order:
--   lookups            roles, pillars, support_types
--   accounts/security  users, auth_tokens, audit_log
--   projects/donations projects, donations
--   field data         field_entries, field_photos
--   inquiries / CRM    inquiries, inquiry_pillars, inquiry_support_types, inquiry_views,
--                      inquiry_notes, inquiry_contacts, inquiry_triage, inquiry_triage_overrides
--   online giving      donation_pledges
--   scheduling         schedule_hours, appointments
--   site management    site_media, site_content, site_versions
-- =====================================================================


BEGIN;

CREATE SCHEMA IF NOT EXISTS srca;
SET LOCAL search_path TO srca;

-- ---------------------------------------------------------------------
-- LOOKUPS (fixed lists; the *_key values are what the code uses)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  role_id   SMALLSERIAL PRIMARY KEY,
  role_key  TEXT NOT NULL UNIQUE,
  label     TEXT NOT NULL
);
INSERT INTO roles (role_key, label) VALUES
  ('admin', 'Admin'), ('editor', 'Editor'), ('viewer', 'Viewer'),
  ('employee', 'Employee'), ('partner', 'Partner'), ('funder', 'Funder'), ('donor', 'Donor')
ON CONFLICT (role_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS pillars (
  pillar_id   SMALLSERIAL PRIMARY KEY,
  pillar_key  TEXT NOT NULL UNIQUE,
  label       TEXT NOT NULL
);
-- 'not-sure' exists for the inquiry form ("which pillar interests you?").
-- Projects always belong to one of the three real pillars.
INSERT INTO pillars (pillar_key, label) VALUES
  ('education', 'Education'), ('basic-needs', 'Basic Human Needs'),
  ('job-creation', 'Job Creation'), ('not-sure', 'Not sure')
ON CONFLICT (pillar_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS support_types (
  support_type_id  SMALLSERIAL PRIMARY KEY,
  support_key      TEXT NOT NULL UNIQUE,
  label            TEXT NOT NULL
);
INSERT INTO support_types (support_key, label) VALUES
  ('funding', 'Funding'), ('student-projects', 'Student projects'), ('mentoring', 'Mentoring'),
  ('expertise', 'Professional expertise'), ('in-kind', 'In-kind support'), ('not-sure', 'Still exploring')
ON CONFLICT (support_key) DO NOTHING;

-- ---------------------------------------------------------------------
-- ACCOUNTS & SECURITY
-- ---------------------------------------------------------------------
-- Staff (admin / editor / viewer / employee) and partner, funder and
-- donor accounts. Names are split (first, optional middle, last) so they
-- can be sorted and greeted properly; the app joins them for display.
-- The field app matches "Your name" against "first last" or
-- "first middle last", so enter names the way staff type them.
-- phone is optional (contact only: SR&C never uses SMS for logins).
CREATE TABLE IF NOT EXISTS users (
  user_id              BIGSERIAL PRIMARY KEY,
  role_id              SMALLINT NOT NULL REFERENCES roles (role_id),
  email                TEXT NOT NULL,
  first_name           VARCHAR(60) NOT NULL,
  middle_name          VARCHAR(60),
  last_name            VARCHAR(60) NOT NULL,
  phone                VARCHAR(40),
  organization         TEXT,
  password_hash        TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  failed_attempts      INTEGER NOT NULL DEFAULT 0,
  locked_until         TIMESTAMPTZ,
  last_login_at        TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by           BIGINT REFERENCES users (user_id)
);
-- one account per email, whatever the capital letters
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));
-- Emailed sign-in code (MFA) for this person. On by default; an admin can turn it off per
-- account on Users & Roles (never their own). MFA_EMAIL still decides which roles are covered
-- at all, and MFA_EMAIL=off turns codes off everywhere (see lib/mfa.js).
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_required BOOLEAN NOT NULL DEFAULT TRUE;

-- Invitation links, password-reset links, emailed MFA codes (never SMS)
-- and field app device keys. Only a hash of the token or code is stored.
-- field_device: the key an installed field app holds once it is linked to
-- one employee. It signs every sync, so entries are always recorded under
-- that employee and nobody can sync as someone else. It slides forward a
-- year each time it is used; used_at set = revoked. Disabling the user
-- stops it working too.
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_id    BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('invite', 'reset', 'mfa', 'field_device')),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- databases created before field_device existed: widen the check (safe to re-run)
ALTER TABLE auth_tokens DROP CONSTRAINT IF EXISTS auth_tokens_purpose_check;
ALTER TABLE auth_tokens ADD CONSTRAINT auth_tokens_purpose_check
  CHECK (purpose IN ('invite', 'reset', 'mfa', 'field_device'));

-- Who changed or exported what (brief: security).
CREATE TABLE IF NOT EXISTS audit_log (
  audit_id       BIGSERIAL PRIMARY KEY,
  actor_user_id  BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  action         TEXT NOT NULL,
  target_user_id BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip             TEXT,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The Activity Log page lists newest first.
CREATE INDEX IF NOT EXISTS audit_log_time_idx ON audit_log (occurred_at DESC);

-- ---------------------------------------------------------------------
-- PROJECTS & DONATIONS
-- ---------------------------------------------------------------------
-- SR&C projects and businesses: the "Our Businesses" pages, what field
-- entries are recorded against, and what donations support. slug is the
-- id the field app sends (public/field/options.json must match).
CREATE TABLE IF NOT EXISTS projects (
  project_id  SERIAL PRIMARY KEY,
  pillar_id   SMALLINT NOT NULL REFERENCES pillars (pillar_id),
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('business', 'project')),
  summary     TEXT NOT NULL,
  body        TEXT NOT NULL,
  image       TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 100,
  published   BOOLEAN NOT NULL DEFAULT TRUE
);
-- Set from Site Content (admin). Photo descriptions, a second photo for the project's own page,
-- and the business profile the brief asks for: when it started, people employed, and progress
-- toward paying for itself.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS image_alt VARCHAR(250);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS page_image TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS page_image_alt VARCHAR(250);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS started VARCHAR(40);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS employees INTEGER CHECK (employees >= 0);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS self_sustaining_pct SMALLINT CHECK (self_sustaining_pct BETWEEN 0 AND 100);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS progress_note VARCHAR(300);

-- Donations RECORDED by staff (the site doesn't take payments).
-- Amounts in integer cents.
CREATE TABLE IF NOT EXISTS donations (
  donation_id  BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users (user_id),
  project_id   INTEGER NOT NULL REFERENCES projects (project_id),
  reference    TEXT UNIQUE,                 -- receipt / transfer reference, when there is one
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  donated_on   DATE NOT NULL,
  recorded_by  BIGINT REFERENCES users (user_id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The partner portal lists one person's gifts, newest first.
CREATE INDEX IF NOT EXISTS donations_user_idx ON donations (user_id, donated_on DESC);

-- ---------------------------------------------------------------------
-- FIELD DATA (offline field app)
-- ---------------------------------------------------------------------
-- client_id is a UUID the PHONE makes when the entry is saved. It's
-- UNIQUE, so a retried sync can't create a duplicate. The pillar comes
-- from the project (3NF), so it isn't stored here.
CREATE TABLE IF NOT EXISTS field_entries (
  entry_id            BIGSERIAL PRIMARY KEY,
  client_id           UUID NOT NULL UNIQUE,
  project_id          INTEGER NOT NULL REFERENCES projects (project_id),
  recorded_by         BIGINT NOT NULL REFERENCES users (user_id),
  entry_type          TEXT NOT NULL CHECK (entry_type IN ('visit', 'people_served', 'business', 'story')),
  entry_date          DATE NOT NULL,
  latitude            NUMERIC(9,6),        -- captured automatically; null only if the
  longitude           NUMERIC(9,6),        -- phone couldn't get a fix (reviewer sees that)
  gps_accuracy_m      INTEGER,
  people_served       INTEGER CHECK (people_served >= 0),               -- visit / people served
  employees           INTEGER CHECK (employees >= 0),                   -- business metrics
  hours_worked        NUMERIC(7,1) CHECK (hours_worked >= 0),           -- business, this month
  monthly_revenue_sbd NUMERIC(12,2) CHECK (monthly_revenue_sbd >= 0),   -- business
  story               VARCHAR(3000),
  story_consent_by    VARCHAR(100),        -- who agreed to the story being used, and when
  story_consent_at    TIMESTAMPTZ,
  story_withdrawn_at  TIMESTAMPTZ,         -- set when consent is withdrawn: off the public site
  note                VARCHAR(500),
  recorded_at         TIMESTAMPTZ NOT NULL,                 -- saved on the phone
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),   -- synced to the server
  status              TEXT NOT NULL DEFAULT 'Pending review'
                      CHECK (status IN ('Pending review', 'Approved', 'Rejected')),
  reviewed_by         BIGINT REFERENCES users (user_id),
  reviewed_at         TIMESTAMPTZ,
  -- editing: every saved edit bumps version. A phone's edit says which
  -- version it started from; if the server has moved on, that's a
  -- conflict and the phone shows both versions so staff can choose.
  version             INTEGER NOT NULL DEFAULT 1,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),   -- phones pull changes since their last sync
  updated_by          BIGINT REFERENCES users (user_id),
  last_edit_id        UUID,     -- the phone's id for its last edit, so a resent edit isn't a "conflict" with itself
  CHECK (entry_type <> 'story' OR (story IS NOT NULL AND story_consent_by IS NOT NULL AND story_consent_at IS NOT NULL))
);
-- Indexes: phones ask "what changed since...?" (updated_at), and the employee page totals one
-- person's approved entries (recorded_by, status).
CREATE INDEX IF NOT EXISTS field_entries_updated_idx ON field_entries (updated_at);
CREATE INDEX IF NOT EXISTS field_entries_recorded_by_idx ON field_entries (recorded_by, status);
-- Paper records: results SR&C kept on paper before the field app, typed in later from the
-- field app ("Add a Paper Record") or the admin site. They have no GPS (the phone's location
-- would be where the typing happened, not the visit), say who wrote the original sheet, and
-- where it is filed. Same review as any entry: nothing counts until it's approved.
ALTER TABLE field_entries ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'app';
ALTER TABLE field_entries ADD COLUMN IF NOT EXISTS paper_recorded_by VARCHAR(100);
ALTER TABLE field_entries ADD COLUMN IF NOT EXISTS paper_ref VARCHAR(100);
ALTER TABLE field_entries DROP CONSTRAINT IF EXISTS field_entries_source_check;
ALTER TABLE field_entries ADD CONSTRAINT field_entries_source_check
  CHECK (source IN ('app', 'paper') AND (source = 'app' OR latitude IS NULL));

-- One row per photo, each with its own consent (brief: who and when;
-- a guardian for children; can be withdrawn).
CREATE TABLE IF NOT EXISTS field_photos (
  photo_id          BIGSERIAL PRIMARY KEY,
  client_id         UUID NOT NULL UNIQUE,
  entry_id          BIGINT NOT NULL REFERENCES field_entries (entry_id) ON DELETE CASCADE,
  photo_num         SMALLINT NOT NULL,   -- 1, 2, 3... within the entry
  file_name         TEXT NOT NULL,
  consent_by        VARCHAR(100) NOT NULL,
  consent_at        TIMESTAMPTZ NOT NULL,
  shows_children    BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_consent  BOOLEAN NOT NULL DEFAULT FALSE,
  withdrawn_at      TIMESTAMPTZ,
  received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entry_id, photo_num),
  CHECK (NOT shows_children OR guardian_consent)   -- children in the photo: a guardian must have agreed
);
-- Legacy photo bytes remain readable after adding S3 storage.
ALTER TABLE field_photos
  ADD COLUMN IF NOT EXISTS bytes BYTEA,
  ADD COLUMN IF NOT EXISTS s3_key TEXT,
  ADD COLUMN IF NOT EXISTS s3_byte_size INTEGER CHECK (s3_byte_size > 0);

-- ---------------------------------------------------------------------
-- INQUIRIES & LITE CRM
-- ---------------------------------------------------------------------
-- One row per inquiry-form submission. submission_key stops a resent
-- form creating a second row. Staff move it through status and assign
-- an owner (the CRM is a view over this table).
CREATE TABLE IF NOT EXISTS inquiries (
  inquiry_id          BIGSERIAL PRIMARY KEY,
  submission_key      UUID NOT NULL UNIQUE,
  inquiry_type        TEXT NOT NULL CHECK (inquiry_type IN ('donor', 'funder', 'partner', 'university', 'business', 'volunteer', 'other')),
  first_name          VARCHAR(60) NOT NULL,
  middle_name         VARCHAR(60),
  last_name           VARCHAR(60) NOT NULL,
  email               VARCHAR(254) NOT NULL,
  phone               VARCHAR(40),
  organization        VARCHAR(160),
  role                VARCHAR(120),
  country             VARCHAR(120) NOT NULL,
  state_province      VARCHAR(120),           -- optional; e.g. Utah, Guadalcanal
  giving_range        TEXT,
  university_program  VARCHAR(160),
  message             VARCHAR(3000) NOT NULL,
  newsletter_opt_in   BOOLEAN NOT NULL DEFAULT FALSE,
  consent_to_contact  BOOLEAN NOT NULL CHECK (consent_to_contact),
  source_page         TEXT NOT NULL CHECK (source_page IN ('home', 'about', 'inquiry')),
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  status              TEXT NOT NULL DEFAULT 'New'
                      CHECK (status IN ('New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed')),
  owner_id            BIGINT REFERENCES users (user_id) ON DELETE SET NULL
);
-- Indexes for the CRM: newest-first lists, and finding every inquiry from one email address.
CREATE INDEX IF NOT EXISTS inquiries_received_idx ON inquiries (received_at DESC);
CREATE INDEX IF NOT EXISTS inquiries_email_idx ON inquiries (lower(email));

-- Link tables: an inquiry can pick several pillars and several kinds of support (many-to-many).
-- One row per choice. Deleting an inquiry deletes its choices too (ON DELETE CASCADE).
CREATE TABLE IF NOT EXISTS inquiry_pillars (
  inquiry_id  BIGINT NOT NULL REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  pillar_id   SMALLINT NOT NULL REFERENCES pillars (pillar_id),
  PRIMARY KEY (inquiry_id, pillar_id)
);

CREATE TABLE IF NOT EXISTS inquiry_support_types (
  inquiry_id       BIGINT NOT NULL REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  support_type_id  SMALLINT NOT NULL REFERENCES support_types (support_type_id),
  PRIMARY KEY (inquiry_id, support_type_id)
);

-- inquiry_views: which staff member has opened which inquiry. Drives the sidebar
-- notifications: a New inquiry stays on your bell until YOU open it (like unread
-- email), independent of everyone else. One row per person per inquiry.
CREATE TABLE IF NOT EXISTS inquiry_views (
  user_id     BIGINT NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  inquiry_id  BIGINT NOT NULL REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  viewed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, inquiry_id)
);

-- inquiry_notes: staff notes on a CRM record (calls, emails, next steps).
-- Internal only, never shown to the person who wrote in. inquiries 1 : 0..* notes.
CREATE TABLE IF NOT EXISTS inquiry_notes (
  note_id     BIGSERIAL PRIMARY KEY,
  inquiry_id  BIGINT NOT NULL REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  author_id   BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  body        VARCHAR(2000) NOT NULL CHECK (length(btrim(body)) > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One inquiry's notes, newest first.
CREATE INDEX IF NOT EXISTS inquiry_notes_inquiry_idx ON inquiry_notes (inquiry_id, created_at DESC);

-- inquiry_contacts: more people at the same organization (an assistant, a
-- program lead) beyond the person who filled in the form. inquiries 1 : 0..* contacts.
CREATE TABLE IF NOT EXISTS inquiry_contacts (
  contact_id  BIGSERIAL PRIMARY KEY,
  inquiry_id  BIGINT NOT NULL REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  full_name   VARCHAR(120) NOT NULL CHECK (length(btrim(full_name)) > 0),
  role        VARCHAR(120),
  email       VARCHAR(254),
  phone       VARCHAR(40),
  added_by    BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
-- One inquiry's extra contacts.
CREATE INDEX IF NOT EXISTS inquiry_contacts_inquiry_idx ON inquiry_contacts (inquiry_id);

-- inquiry_triage: the AI's triage suggestion for an inquiry (ai_*) and, once staff
-- review it, the values they confirmed (staff_*), kept side by side so accuracy can
-- be measured. status 'unavailable' = the AI service could not be reached; staff
-- can run triage again from the inquiry page. inquiries 1 : 0..1 triage.
CREATE TABLE IF NOT EXISTS inquiry_triage (
  inquiry_id       BIGINT PRIMARY KEY REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  status           TEXT NOT NULL CHECK (status IN ('done', 'unavailable')),
  ai_type          TEXT CHECK (ai_type IN ('donor', 'funder', 'partner', 'university', 'business', 'volunteer', 'other')),
  ai_pillars       TEXT[] NOT NULL DEFAULT '{}',
  ai_value         TEXT CHECK (ai_value IN ('high', 'medium', 'low')),
  ai_value_reason  VARCHAR(300),
  ai_spam          BOOLEAN,
  ai_spam_reason   VARCHAR(300),
  ai_owner_id      BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  ai_owner_reason  VARCHAR(300),
  ai_model         VARCHAR(80),
  ai_error         VARCHAR(300),
  triaged_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  staff_type       TEXT CHECK (staff_type IN ('donor', 'funder', 'partner', 'university', 'business', 'volunteer', 'other')),
  staff_pillars    TEXT[],
  staff_value      TEXT CHECK (staff_value IN ('high', 'medium', 'low')),
  staff_spam       BOOLEAN,
  staff_owner_id   BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  reviewed_by      BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  reviewed_at      TIMESTAMPTZ,
  CHECK (status = 'unavailable' OR (ai_type IS NOT NULL AND ai_value IS NOT NULL AND ai_spam IS NOT NULL))
);

-- inquiry_triage_overrides: one row each time staff set a triage value that differs
-- from the AI's suggestion (brief: overrides are logged to measure accuracy).
CREATE TABLE IF NOT EXISTS inquiry_triage_overrides (
  override_id    BIGSERIAL PRIMARY KEY,
  inquiry_id     BIGINT NOT NULL REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  field          TEXT NOT NULL CHECK (field IN ('type', 'pillars', 'value', 'spam', 'owner')),
  ai_value       TEXT,
  staff_value    TEXT,
  overridden_by  BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  overridden_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One inquiry's override history.
CREATE INDEX IF NOT EXISTS inquiry_triage_overrides_inquiry_idx ON inquiry_triage_overrides (inquiry_id);

-- ---------------------------------------------------------------------
-- ONLINE GIFTS (pledges from the /donate form)
-- ---------------------------------------------------------------------
-- One row per gift started on the Donate page. It begins as Pending; the
-- Stripe webhook (or the thank-you page) marks it Received once Stripe
-- confirms payment. Staff can later record it in donations and link it
-- here (donation_id). Visitors don't need an account, so the donor's name
-- and contact details live on this row, like inquiries.
-- pillar_id NULL means "where it's needed most".
-- payment_reference holds the Stripe Checkout session id (cs_...).
CREATE TABLE IF NOT EXISTS donation_pledges (
  pledge_id           BIGSERIAL PRIMARY KEY,
  submission_key      UUID NOT NULL UNIQUE,
  first_name          VARCHAR(60) NOT NULL,
  middle_name         VARCHAR(60),
  last_name           VARCHAR(60) NOT NULL,
  email               VARCHAR(254) NOT NULL,
  phone               VARCHAR(40),
  country             VARCHAR(120),
  state_province      VARCHAR(120),
  amount_cents        BIGINT NOT NULL CHECK (amount_cents > 0),
  frequency           TEXT NOT NULL CHECK (frequency IN ('one-time', 'monthly')),
  pillar_id           SMALLINT REFERENCES pillars (pillar_id),
  note                VARCHAR(500),
  newsletter_opt_in   BOOLEAN NOT NULL DEFAULT FALSE,
  consent_to_contact  BOOLEAN NOT NULL CHECK (consent_to_contact),
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  status              TEXT NOT NULL DEFAULT 'Pending'
                      CHECK (status IN ('Pending', 'Received', 'Cancelled')),
  payment_reference   TEXT UNIQUE,
  donation_id         BIGINT REFERENCES donations (donation_id) ON DELETE SET NULL,
  updated_by          BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  updated_at          TIMESTAMPTZ
);
-- The Donations page lists newest first; lookups by email ignore capital letters.
CREATE INDEX IF NOT EXISTS donation_pledges_received_idx ON donation_pledges (received_at DESC);
CREATE INDEX IF NOT EXISTS donation_pledges_email_idx ON donation_pledges (lower(email));

-- ---------------------------------------------------------------------
-- SCHEDULING (inquirers book a call with SR&C)
-- ---------------------------------------------------------------------
-- schedule_hours: the weekly hours staff take calls, one row per weekday
-- (1 = Monday ... 7 = Sunday, ISO numbering). Admins open/close days and
-- change the times; starts Monday-Friday 9:00-17:00, weekends closed.
CREATE TABLE IF NOT EXISTS schedule_hours (
  weekday     SMALLINT PRIMARY KEY CHECK (weekday BETWEEN 1 AND 7),
  is_open     BOOLEAN NOT NULL DEFAULT FALSE,
  start_time  TIME NOT NULL DEFAULT '09:00',
  end_time    TIME NOT NULL DEFAULT '17:00',
  CHECK (end_time > start_time)
);
INSERT INTO schedule_hours (weekday, is_open) VALUES
  (1, TRUE), (2, TRUE), (3, TRUE), (4, TRUE), (5, TRUE), (6, FALSE), (7, FALSE)
ON CONFLICT (weekday) DO NOTHING;

-- appointments: a call booked for an inquiry. At most one per inquiry
-- (UNIQUE inquiry_id, so inquiries 1 : 0..1 appointments). Cancelling keeps
-- the row (status Cancelled, who and when) as a record. The partial unique
-- index means two BOOKED calls can never share a start time, which stops
-- double-booking even if two people click the same slot at once; a
-- cancelled slot frees up for someone else.
CREATE TABLE IF NOT EXISTS appointments (
  appointment_id  BIGSERIAL PRIMARY KEY,
  inquiry_id      BIGINT NOT NULL UNIQUE REFERENCES inquiries (inquiry_id) ON DELETE CASCADE,
  starts_at       TIMESTAMPTZ NOT NULL,
  status          TEXT NOT NULL DEFAULT 'Booked' CHECK (status IN ('Booked', 'Cancelled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by    BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  cancelled_at    TIMESTAMPTZ
);
-- At most one BOOKED call per start time (a "partial" unique index: cancelled calls don't count,
-- so a cancelled time can be booked again). This is what stops two visitors booking the same slot.
CREATE UNIQUE INDEX IF NOT EXISTS appointments_booked_slot_idx
  ON appointments (starts_at) WHERE status = 'Booked';

-- ---------------------------------------------------------------------
-- LOGIN SESSIONS (infrastructure, not in the ERD)
-- ---------------------------------------------------------------------
-- SITE MANAGEMENT (admin "Site Content")
-- ---------------------------------------------------------------------
-- Staff edit the public site without a developer. Every item (a page, a
-- program, a headline figure, a project/business, a story, a news update)
-- is one site_content row. Edits are saved to `draft` and go live only
-- when an editor or admin publishes; each publish adds a site_versions row,
-- so the newest version is what the public sees and older ones can be
-- compared and restored (restoring copies a version back into the draft).
--   status: draft  = never published (staff only)
--           live   = on the public site (newest version)
--           hidden = taken off the public site; history kept
-- draft_rev goes up on every save, so two people editing at once can't
-- silently overwrite each other.

-- Photos uploaded from Site Content. PostgreSQL keeps metadata and legacy bytes. The browser
-- shrinks each photo before upload; 1.5 MB is the hard ceiling. Photos of
-- people record who consented and when; children need a guardian's consent.
-- Withdrawing takes the photo off the public site at once.
CREATE TABLE IF NOT EXISTS site_media (
  media_id          BIGSERIAL PRIMARY KEY,
  file_name         VARCHAR(160) NOT NULL,            -- uploader's file name, for search only
  mime_type         TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes             BYTEA,
  byte_size         INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 1572864),
  width             INTEGER CHECK (width > 0),
  height            INTEGER CHECK (height > 0),
  alt_text          VARCHAR(250) NOT NULL CHECK (length(btrim(alt_text)) > 0),
  shows_people      BOOLEAN NOT NULL DEFAULT FALSE,
  consent_by        VARCHAR(100),
  consent_on        DATE,
  shows_children    BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_consent  BOOLEAN NOT NULL DEFAULT FALSE,
  source_photo_id   BIGINT REFERENCES field_photos (photo_id) ON DELETE SET NULL,  -- copied from a field entry
  uploaded_by       BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  withdrawn_at      TIMESTAMPTZ,
  CHECK (NOT shows_people OR (consent_by IS NOT NULL AND consent_on IS NOT NULL)),
  CHECK (NOT shows_children OR (shows_people AND guardian_consent))
);

ALTER TABLE site_media
  ADD COLUMN IF NOT EXISTS s3_key TEXT,
  ALTER COLUMN bytes DROP NOT NULL;

-- site_content: one row per editable item (a page, pillar, figure, project, story, news post or
-- partner). `draft` holds unpublished changes as JSON; draft_rev counts saves so two editors
-- can't overwrite each other. What's live is the newest row in site_versions.
CREATE TABLE IF NOT EXISTS site_content (
  content_id          BIGSERIAL PRIMARY KEY,
  content_type        TEXT NOT NULL CHECK (content_type IN ('page', 'pillar', 'result', 'project', 'story', 'update')),
  content_key         VARCHAR(80) NOT NULL CHECK (content_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),  -- page key or web address
  project_id          INTEGER UNIQUE REFERENCES projects (project_id) ON DELETE CASCADE,       -- projects: the row it publishes to
  source_entry_id     BIGINT REFERENCES field_entries (entry_id) ON DELETE SET NULL,          -- stories started from a field entry
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'hidden')),
  draft               JSONB,
  draft_rev           INTEGER NOT NULL DEFAULT 0,
  draft_by            BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  draft_at            TIMESTAMPTZ,
  withdrawn_at        TIMESTAMPTZ,                     -- story consent withdrawn: off the site for good
  first_published_at  TIMESTAMPTZ,
  created_by          BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (content_type, content_key),
  CHECK (status = 'draft' OR first_published_at IS NOT NULL)
);
-- Partners (listed on /about) were added after the table was first created: widen the allowed types.
ALTER TABLE site_content DROP CONSTRAINT IF EXISTS site_content_content_type_check;
ALTER TABLE site_content ADD CONSTRAINT site_content_content_type_check
  CHECK (content_type IN ('page', 'pillar', 'result', 'project', 'story', 'update', 'partner'));

-- site_versions: every publish of an item, numbered 1, 2, 3... (the version history). Never
-- edited afterwards; restoring copies an old version into the draft instead.
CREATE TABLE IF NOT EXISTS site_versions (
  version_id     BIGSERIAL PRIMARY KEY,
  content_id     BIGINT NOT NULL REFERENCES site_content (content_id) ON DELETE CASCADE,
  version_num    INTEGER NOT NULL CHECK (version_num > 0),
  data           JSONB NOT NULL,
  note           VARCHAR(200),                       -- optional "what changed" from the publisher
  restored_from  INTEGER,                            -- version_num this one was restored from, if any
  published_by   BIGINT REFERENCES users (user_id) ON DELETE SET NULL,
  published_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (content_id, version_num)
);

-- ---------------------------------------------------------------------
-- connect-pg-simple keeps sessions here so every Elastic Beanstalk
-- instance shares them.
CREATE TABLE IF NOT EXISTS session (
  sid    VARCHAR NOT NULL PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
-- Lets expired sessions be found and cleared quickly.
CREATE INDEX IF NOT EXISTS session_expire_idx ON session (expire);

COMMIT;
