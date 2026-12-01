-- SR&C accounts, roles, giving history and field entries.
-- Run once in pgAdmin (Query Tool) against your database. Safe to re-run: every statement is
-- "IF NOT EXISTS" or "ON CONFLICT DO NOTHING". It lives in its own schema so it cannot collide
-- with your existing ERD tables. If your ERD already has users/partners/donations tables,
-- see INSTRUCTIONS.md ("Reconciling with your ERD") before running.

CREATE SCHEMA IF NOT EXISTS srca_accounts;
SET search_path TO srca_accounts, public;

CREATE TABLE IF NOT EXISTS roles (
  role_id   SMALLSERIAL PRIMARY KEY,
  role_key  TEXT NOT NULL UNIQUE,
  label     TEXT NOT NULL
);

INSERT INTO roles (role_key, label) VALUES
  ('admin', 'Admin'), ('editor', 'Editor'), ('viewer', 'Viewer'),
  ('employee', 'Employee'), ('partner', 'Partner'), ('funder', 'Funder'), ('donor', 'Donor')
ON CONFLICT (role_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  user_id              BIGSERIAL PRIMARY KEY,
  email                TEXT NOT NULL,
  full_name            TEXT NOT NULL,
  organization         TEXT,
  role_id              SMALLINT NOT NULL REFERENCES roles(role_id),
  password_hash        TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  failed_attempts      INTEGER NOT NULL DEFAULT 0,
  locked_until         TIMESTAMPTZ,
  last_login_at        TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by           BIGINT REFERENCES users(user_id)
);
-- One account per email, regardless of capital letters.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

-- Invitation and password-reset links. Only the SHA-256 hash of the token is stored.
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_id    BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('invite', 'reset')),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id       BIGSERIAL PRIMARY KEY,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_user_id  BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
  action         TEXT NOT NULL,
  target_user_id BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip             TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_time_idx ON audit_log (occurred_at DESC);

-- Businesses and projects shown under "Our Businesses" and linked from the partner portal.
CREATE TABLE IF NOT EXISTS projects (
  project_id  SERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('business', 'project')),
  pillar      TEXT NOT NULL CHECK (pillar IN ('education', 'basic-needs', 'job-creation')),
  summary     TEXT NOT NULL,
  body        TEXT NOT NULL,
  image       TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 100,
  published   BOOLEAN NOT NULL DEFAULT TRUE
);

-- Payments received. Amounts are integer cents. A donation belongs to the partner/funder/donor
-- account that gave it and to the project or business it supported.
CREATE TABLE IF NOT EXISTS donations (
  donation_id  BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(user_id),
  project_id   INTEGER NOT NULL REFERENCES projects(project_id),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  donated_on   DATE NOT NULL,
  reference    TEXT,
  recorded_by  BIGINT REFERENCES users(user_id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS donations_user_idx ON donations (user_id, donated_on DESC);

-- Entries submitted from the offline field app and approved by staff. The employee page totals
-- the APPROVED rows for that employee. Replace with your ERD's field-entry table if you have one.
CREATE TABLE IF NOT EXISTS field_entries (
  entry_id        BIGSERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(user_id),
  project_id      INTEGER REFERENCES projects(project_id),
  entry_date      DATE NOT NULL,
  people_reached  INTEGER NOT NULL DEFAULT 0 CHECK (people_reached >= 0),
  households      INTEGER NOT NULL DEFAULT 0 CHECK (households >= 0),
  jobs_supported  INTEGER NOT NULL DEFAULT 0 CHECK (jobs_supported >= 0),
  hours_worked    NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (hours_worked >= 0),
  notes           TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  approved_by     BIGINT REFERENCES users(user_id),
  approved_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS field_entries_user_idx ON field_entries (user_id, status);

-- Login sessions (used by connect-pg-simple so every Elastic Beanstalk instance shares them).
CREATE TABLE IF NOT EXISTS session (
  sid    VARCHAR NOT NULL PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expire_idx ON session (expire);
