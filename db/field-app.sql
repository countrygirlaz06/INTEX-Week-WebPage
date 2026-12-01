-- =====================================================================
-- field app tables (DRAFT: gets normalized properly in the IS 402 work)
-- =====================================================================
-- Run after db/public-site.sql (it creates the srca_public schema):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/field-app.sql
--
-- Columns follow the brief's "Field entries" table. client_id is a UUID
-- the PHONE makes when the entry is saved. it's UNIQUE, so if a sync is
-- interrupted and the phone sends the same entry twice, the second copy
-- is ignored ("nothing lost or duplicated").
--
-- Approved entries will feed srca_public.field_results (the home page
-- numbers) once the admin review screen exists.

BEGIN;

CREATE TABLE IF NOT EXISTS srca_public.field_entries (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id           uuid NOT NULL UNIQUE,
  entry_type          text NOT NULL CHECK (entry_type IN ('visit', 'people_served', 'business', 'story')),
  project             text NOT NULL,           -- project or business (public/field/options.json)
  pillar              text NOT NULL CHECK (pillar IN ('education', 'basic-needs', 'job-creation')),
  entry_date          date NOT NULL,
  people_served       integer CHECK (people_served >= 0),              -- visit / people served
  employees           integer CHECK (employees >= 0),                  -- business metrics
  hours_worked        numeric(7,1) CHECK (hours_worked >= 0),          -- business, this month
  monthly_revenue_sbd numeric(12,2) CHECK (monthly_revenue_sbd >= 0),  -- business
  story               varchar(3000),                                   -- story
  -- consent for a story (photos carry their own, see field_photos)
  consent_by          varchar(100),
  consent_at          timestamptz,
  involves_children   boolean NOT NULL DEFAULT false,
  guardian_consent    boolean NOT NULL DEFAULT false,
  note                varchar(500),
  latitude            numeric(9,6),             -- captured automatically; null only if the
  longitude           numeric(9,6),             -- phone couldn't get a fix (reviewer sees that)
  gps_accuracy_m      integer,
  recorded_by         varchar(100) NOT NULL,    -- becomes a staff FK once login exists
  recorded_at         timestamptz NOT NULL,     -- when it was saved on the phone
  received_at         timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,  -- when it synced
  status              text NOT NULL DEFAULT 'Pending review'
                      CHECK (status IN ('Pending review', 'Approved', 'Rejected')),
  -- editing: every saved edit bumps version. a phone's edit says which
  -- version it started from; if the server has moved on, that's a
  -- conflict and the phone shows both versions so staff can choose.
  version             integer NOT NULL DEFAULT 1,
  updated_at          timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,  -- phones pull changes since their last sync
  updated_by          varchar(100),
  last_edit_id        uuid,     -- the phone's id for its last edit, so a resent edit isn't a "conflict" with itself
  CHECK (entry_type <> 'story' OR (story IS NOT NULL AND consent_by IS NOT NULL)),
  CHECK (NOT involves_children OR guardian_consent)
);

CREATE TABLE IF NOT EXISTS srca_public.field_photos (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id        uuid NOT NULL UNIQUE,
  entry_client_id  uuid NOT NULL REFERENCES srca_public.field_entries (client_id),
  file_name        varchar(255) NOT NULL,
  consent_by       varchar(100) NOT NULL,   -- who gave consent (brief: "checkbox and name")
  consent_at       timestamptz NOT NULL,    -- when
  shows_children   boolean NOT NULL DEFAULT false,
  guardian_consent boolean NOT NULL DEFAULT false,
  received_at      timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- children in the photo means a guardian must have agreed
  CHECK (NOT shows_children OR guardian_consent)
);

CREATE INDEX IF NOT EXISTS field_entries_updated_at ON srca_public.field_entries (updated_at);

COMMIT;
