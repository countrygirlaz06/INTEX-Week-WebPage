// =====================================================================
// db/field-store.js — where synced field entries are saved
// =====================================================================
// Uses the site's Postgres pool (DATABASE_URL) when there is one. With
// no database in development, entries are kept in memory so the field
// app can still be demoed (wiped on restart), same idea as the public
// site's demo mode. In production a database is required.
//
// The phone speaks in names and slugs ("cafe", "Mary Tome"); the
// database stores ids (project_id, users.user_id; see db/schema.sql).
// This file translates both ways, so the phone and the admin page see
// the same shape whichever mode is running.
// =====================================================================

const { nameMatchesSql } = require('../lib/names');
const { withTransaction } = require('../lib/db');
const photoStorage = require('../lib/photoStorage');

// the columns a phone is allowed to change when editing an entry. type,
// GPS, photos, consent and who/when it was recorded stay as recorded.
// (pillar is accepted for older phones but ignored by the database:
// it always comes from the project.)
const EDITABLE = ['project', 'pillar', 'entry_date', 'people_served', 'employees',
  'hours_worked', 'monthly_revenue_sbd', 'story', 'note'];

// phones see the last 30 days: enough to fix a mistake or notice a
// rejection, small enough to stay cheap on Solomon Islands data
const WINDOW_DAYS = 30;

// staff who can record field entries
const FIELD_ROLES = ['employee', 'admin', 'editor', 'viewer'];

// an entry as the app sees it: project slug, pillar key and people's
// names instead of ids; entry_date as plain 'YYYY-MM-DD' (pg would
// otherwise turn it into a timezone-shifted Date); how many photos it
// has. later columns override same-named ones from e.* in the row object.
const ENTRY_SELECT = `
  SELECT e.*, e.entry_id AS id, to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
         p.slug AS project, pl.pillar_key AS pillar,
         concat_ws(' ', rb.first_name, rb.middle_name, rb.last_name) AS recorded_by, concat_ws(' ', ub.first_name, ub.middle_name, ub.last_name) AS updated_by,
         concat_ws(' ', rv.first_name, rv.middle_name, rv.last_name) AS reviewed_by,
         e.story_consent_by AS consent_by, e.story_consent_at AS consent_at,
         (SELECT count(*)::int FROM srca.field_photos f WHERE f.entry_id = e.entry_id) AS photo_count
    FROM srca.field_entries e
    JOIN srca.projects p USING (project_id)
    JOIN srca.pillars pl ON pl.pillar_id = p.pillar_id
    JOIN srca.users rb ON rb.user_id = e.recorded_by
    LEFT JOIN srca.users ub ON ub.user_id = e.updated_by
    LEFT JOIN srca.users rv ON rv.user_id = e.reviewed_by`;

// a problem with what the phone sent (unknown name or project). field.js
// answers 400, so the phone shows the reason instead of retrying forever.
function badInput(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Builds the store. Every function below has two branches: the database (pool) one, and an
// in-memory one for the laptop demo. Returns the functions field.js uses.
function createFieldStore(pool) {
  // In-memory "tables" for demo mode, with counters standing in for database ids.
  const mem = { entries: [], photos: [], nextEntry: 1, nextPhoto: 1 };
  const mode = pool ? 'database' : 'memory';
  // How many photos an in-memory entry has.
  const memPhotoCount = (e) => mem.photos.filter((p) => p.entry_client_id === e.client_id).length;

  // "Your name" on the phone -> the staff account with that name, typed as
  // "first last" or "first middle last" (see lib/names.js).
  // (Until the app is tied to a login, the typed name is how we know who
  // recorded an entry, so it has to match exactly one staff account.)
  async function staffId(name) {
    const { rows } = await pool.query(
      `SELECT u.user_id FROM srca.users u JOIN srca.roles r USING (role_id)
        WHERE ${nameMatchesSql('u', '$1')} AND u.status <> 'disabled' AND r.role_key = ANY($2::text[])
        LIMIT 2`,
      [name, FIELD_ROLES],
    );
    if (!rows.length) throw badInput(`"${name}" doesn't match a staff account. Check "Your name" matches your account, or ask an admin to add you.`);
    if (rows.length > 1) throw badInput(`more than one staff account is named "${name}". Ask an admin to make the names different.`);
    return rows[0].user_id;
  }

  // A project's slug from the phone ("cafe") -> its database id. Unknown slug = bad input (400).
  async function projectId(slug) {
    const { rows } = await pool.query('SELECT project_id FROM srca.projects WHERE slug = $1', [slug]);
    if (!rows.length) throw badInput(`unknown project "${slug}"`);
    return rows[0].project_id;
  }

  // One entry by the phone's own id for it (client_id, a UUID made on the phone), or null.
  async function getEntry(clientId) {
    if (pool) {
      const { rows } = await pool.query(`${ENTRY_SELECT} WHERE e.client_id = $1`, [clientId]);
      return rows[0] || null;
    }
    const e = mem.entries.find((x) => x.client_id === clientId);
    return e ? { ...e, photo_count: memPhotoCount(e) } : null;
  }

  // returns { duplicate, entry }. a duplicate (same client_id already
  // saved) is still a success, so the phone stops resending.
  async function addEntry(row) {
    if (pool) {
      if (await getEntry(row.client_id)) return { duplicate: true, entry: await getEntry(row.client_id) };
      // recorded_by_id comes from the phone's device key (field.js); the
      // typed-name lookup is only for the no-login demo mode
      const recordedBy = row.recorded_by_id ?? await staffId(row.recorded_by);
      const values = {
        client_id: row.client_id,
        project_id: await projectId(row.project),
        recorded_by: recordedBy,
        entry_type: row.entry_type,
        entry_date: row.entry_date,
        latitude: row.latitude,
        longitude: row.longitude,
        gps_accuracy_m: row.gps_accuracy_m,
        people_served: row.people_served,
        employees: row.employees,
        hours_worked: row.hours_worked,
        monthly_revenue_sbd: row.monthly_revenue_sbd,
        story: row.story,
        story_consent_by: row.consent_by,
        story_consent_at: row.consent_at,
        note: row.note,
        source: row.source || 'app',
        paper_recorded_by: row.paper_recorded_by || null,
        paper_ref: row.paper_ref || null,
        recorded_at: row.recorded_at,
        updated_by: recordedBy,
      };
      const cols = Object.keys(values);
      const { rowCount } = await pool.query(
        `INSERT INTO srca.field_entries (${cols.join(', ')})
         VALUES (${cols.map((c, i) => '$' + (i + 1)).join(', ')})
         ON CONFLICT (client_id) DO NOTHING`,
        Object.values(values),
      );
      return { duplicate: rowCount === 0, entry: await getEntry(row.client_id) };
    }
    if (mem.entries.some((e) => e.client_id === row.client_id)) {
      return { duplicate: true, entry: await getEntry(row.client_id) };
    }
    const now = new Date();
    mem.entries.push({
      id: mem.nextEntry++, ...row, received_at: now, status: 'Pending review',
      version: 1, updated_at: now, updated_by: row.recorded_by, last_edit_id: null,
    });
    return { duplicate: false, entry: await getEntry(row.client_id) };
  }

  // save an edit, but only if nobody else has changed the entry since
  // the version the phone started from. returns one of:
  //   { ok: true, entry }        saved (or this exact edit was already saved)
  //   { conflict: true, entry }  someone else got there first; entry = theirs
  //   { missing: true }          no such entry
  async function updateEntry(clientId, baseVersion, fields, editId, updatedBy) {
    const cols = EDITABLE.filter((c) => c in fields);
    if (pool) {
      // phone names -> database columns (project slug -> project_id; pillar comes from the project)
      const values = {};
      for (const c of cols) {
        if (c === 'pillar') continue;
        if (c === 'project') values.project_id = await projectId(fields.project);
        else values[c] = fields[c];
      }
      const set = Object.keys(values);
      const n = set.length;
      // version check and update in ONE statement, so two phones syncing
      // at the same moment can't both win. any edit sends the entry back
      // to review: approved numbers changed, so a person checks again.
      const { rowCount } = await pool.query(
        `UPDATE srca.field_entries
            SET ${set.map((c, i) => `${c} = $${i + 1}`).join(', ')}${n ? ', ' : ''}version = version + 1,
                updated_at = now(), updated_by = $${n + 1}, last_edit_id = $${n + 2}, status = 'Pending review',
                reviewed_by = NULL, reviewed_at = NULL
          WHERE client_id = $${n + 3} AND version = $${n + 4}`,
        [...Object.values(values), updatedBy?.id ?? await staffId(updatedBy), editId, clientId, baseVersion],
      );
      const entry = await getEntry(clientId);
      if (!entry) return { missing: true };
      if (rowCount || entry.last_edit_id === editId) return { ok: true, entry };
      return { conflict: true, entry };
    }
    const e = mem.entries.find((x) => x.client_id === clientId);
    if (!e) return { missing: true };
    if (e.last_edit_id === editId) return { ok: true, entry: await getEntry(clientId) };
    if (e.version !== baseVersion) return { conflict: true, entry: await getEntry(clientId) };
    cols.forEach((c) => { e[c] = fields[c]; });
    Object.assign(e, { version: e.version + 1, updated_at: new Date(), updated_by: updatedBy?.name ?? updatedBy, last_edit_id: editId, status: 'Pending review' });
    return { ok: true, entry: await getEntry(clientId) };
  }

  // Entries that look like the same record typed in twice: same project, type and date, and the
  // same numbers or story. Paper backlogs make this easy to do, so the admin form asks first and
  // the review page says "possible duplicate". Returns entry ids (newest first), never this one.
  async function similarEntries(e) {
    const same = [e.people_served, e.employees, e.hours_worked, e.monthly_revenue_sbd].map((v) => (v === null || v === undefined || v === '' ? null : Number(v)));
    const story = e.story || null;
    if (pool) {
      const { rows } = await pool.query(
        `SELECT e.entry_id::text AS id FROM srca.field_entries e JOIN srca.projects p USING (project_id)
          WHERE p.slug = $1 AND e.entry_type = $2 AND e.entry_date = $3::date AND e.client_id::text <> $4
            AND e.people_served IS NOT DISTINCT FROM $5::int AND e.employees IS NOT DISTINCT FROM $6::int
            AND e.hours_worked IS NOT DISTINCT FROM $7::numeric AND e.monthly_revenue_sbd IS NOT DISTINCT FROM $8::numeric
            AND e.story IS NOT DISTINCT FROM $9::text
          ORDER BY e.entry_id DESC LIMIT 5`,
        [e.project, e.entry_type, e.entry_date, String(e.client_id || ''), ...same, story],
      );
      return rows.map((r) => r.id);
    }
    const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
    return mem.entries.filter((x) => x.project === e.project && x.entry_type === e.entry_type && x.entry_date === e.entry_date
      && x.client_id !== e.client_id && [x.people_served, x.employees, x.hours_worked, x.monthly_revenue_sbd].map(n).every((v, i) => v === same[i])
      && (x.story || null) === story).map((x) => String(x.id)).reverse().slice(0, 5);
  }

  // entries changed since a phone last pulled (or all of them, first
  // time), limited to the last 30 days. serverTime becomes the phone's
  // next "since"; it's read BEFORE the query so nothing slips between.
  async function listChanged(since) {
    if (pool) {
      const { rows: [{ now }] } = await pool.query('SELECT now() AS now');
      const { rows } = await pool.query(
        `${ENTRY_SELECT}
          WHERE e.updated_at > $1 AND e.entry_date >= CURRENT_DATE - $2::int
          ORDER BY e.updated_at`,
        [since || new Date(0), WINDOW_DAYS],
      );
      return { entries: rows, serverTime: now };
    }
    const now = new Date();
    const cutoff = new Date(now - WINDOW_DAYS * 864e5).toISOString().slice(0, 10);
    const sinceDate = since ? new Date(since) : new Date(0);
    const entries = mem.entries
      .filter((e) => e.updated_at > sinceDate && e.entry_date >= cutoff)
      .map((e) => ({ ...e, photo_count: memPhotoCount(e) }));
    return { entries, serverTime: now };
  }

  // True if an entry / a photo with this phone id has already been received.
  async function entryExists(clientId) {
    if (pool) {
      const { rowCount } = await pool.query('SELECT 1 FROM srca.field_entries WHERE client_id = $1', [clientId]);
      return rowCount > 0;
    }
    return mem.entries.some((e) => e.client_id === clientId);
  }

  async function photoExists(clientId) {
    if (pool) {
      const { rowCount } = await pool.query('SELECT 1 FROM srca.field_photos WHERE client_id = $1', [clientId]);
      return rowCount > 0;
    }
    return mem.photos.some((p) => p.client_id === clientId);
  }

  // row.entry_client_id is the phone's id for the entry; the photo gets
  // the next photo_num within that entry.
  async function addPhoto(row) {
    if (pool) {
      const insert = (db, key) => db.query(
        `INSERT INTO srca.field_photos
           (client_id, entry_id, photo_num, file_name, consent_by, consent_at, shows_children, guardian_consent, bytes, s3_key, s3_byte_size)
         SELECT $1, e.entry_id,
                COALESCE((SELECT max(f.photo_num) FROM srca.field_photos f WHERE f.entry_id = e.entry_id), 0) + 1,
                $3, $4, $5, $6, $7, $8, $9, $10
           FROM srca.field_entries e WHERE e.client_id = $2
         ON CONFLICT (client_id) DO NOTHING`,
        [row.client_id, row.entry_client_id, row.file_name, row.consent_by, row.consent_at,
          row.shows_children, row.guardian_consent, key ? null : row.bytes, key, key ? row.bytes.length : null],
      );
      if (!photoStorage.writesEnabled()) {
        const { rowCount } = await insert(pool, null);
        return { duplicate: rowCount === 0 };
      }
      const key = photoStorage.photoKey('field', row.client_id, row.bytes);
      let s3Failed = null;
      try {
        return await withTransaction(pool, async (client) => {
          // Serialize photo numbering for one entry and avoid uploading a duplicate client ID.
          await client.query('SELECT entry_id FROM srca.field_entries WHERE client_id = $1 FOR UPDATE', [row.entry_client_id]);
          const { rowCount } = await insert(client, key);
          if (!rowCount) return { duplicate: true };
          try {
            await photoStorage.writeObject(key, row.bytes, 'image/jpeg');
          } catch (error) {
            s3Failed = error;
            throw error;
          }
          return { duplicate: false };
        });
      } catch (error) {
        if (!s3Failed) throw error;
        // S3 is down or misconfigured: keep the photo in PostgreSQL (the rollback path the
        // reads already support) so the phone's queue still empties.
        console.error('[field] S3 photo write failed, saved in PostgreSQL instead', error.name, error.$metadata?.httpStatusCode || '');
        const { rowCount } = await insert(pool, null);
        return { duplicate: rowCount === 0 };
      }
    }
    if (mem.photos.some((p) => p.client_id === row.client_id)) return { duplicate: true };
    mem.photos.push({ id: mem.nextPhoto++, ...row, has_file: Boolean(row.bytes), received_at: new Date() });
    return { duplicate: false };
  }

  // newest first, each entry with its photos attached (admin page)
  async function listEntries() {
    let entries;
    let photos;
    if (pool) {
      entries = (await pool.query(`${ENTRY_SELECT} ORDER BY e.received_at DESC`)).rows;
      photos = (await pool.query(
        `SELECT f.photo_id, f.client_id, f.entry_id, f.photo_num, f.file_name, f.consent_by, f.consent_at, f.shows_children,
                  f.guardian_consent, f.withdrawn_at, f.received_at, (f.s3_key IS NOT NULL OR f.bytes IS NOT NULL) AS has_file, f.photo_id AS id, e.client_id AS entry_client_id
           FROM srca.field_photos f JOIN srca.field_entries e USING (entry_id)
          ORDER BY f.entry_id, f.photo_num`,
      )).rows;
    } else {
      entries = [...mem.entries].reverse();
      photos = mem.photos;
    }
    return entries.map((e) => ({ ...e, photos: photos.filter((p) => p.entry_client_id === e.client_id) }));
  }

  // One full record for direct links and browsers without the inline More control.
  async function getAdminEntry(id) {
    if (pool) {
      const entry = (await pool.query(`${ENTRY_SELECT} WHERE e.entry_id = $1`, [id])).rows[0];
      if (!entry) return null;
      const photos = (await pool.query(`SELECT f.photo_id, f.client_id, f.entry_id, f.photo_num, f.file_name, f.consent_by, f.consent_at, f.shows_children,
                  f.guardian_consent, f.withdrawn_at, f.received_at, (f.s3_key IS NOT NULL OR f.bytes IS NOT NULL) AS has_file, f.photo_id AS id FROM srca.field_photos f
        WHERE f.entry_id = $1 ORDER BY f.photo_num`, [id])).rows;
      return { ...entry, photos };
    }
    const entry = mem.entries.find(e => String(e.id) === String(id));
    return entry ? { ...entry, photos: mem.photos.filter(p => p.entry_client_id === entry.client_id) } : null;
  }

  // Staff review: mark an entry Approved or Rejected (or back to Pending review).
  // Bumps updated_at so phones pull the new status on their next sync.
  async function reviewEntry(id, status, reviewerId) {
    if (pool) {
      const { rows } = await pool.query(
        `UPDATE srca.field_entries e SET status = $2,
                reviewed_by = CASE WHEN $2 = 'Pending review' THEN NULL ELSE $3::bigint END,
                reviewed_at = CASE WHEN $2 = 'Pending review' THEN NULL ELSE now() END,
                updated_at = now()
           FROM (SELECT status FROM srca.field_entries WHERE entry_id = $1 FOR UPDATE) old
          WHERE e.entry_id = $1
          RETURNING old.status AS old_status`,
        [id, status, reviewerId],
      );
      return rows[0] || null;
    }
    const entry = mem.entries.find((e) => String(e.id) === String(id));
    if (!entry) return null;
    const oldStatus = entry.status;
    Object.assign(entry, { status, reviewed_at: status === 'Pending review' ? null : new Date(), updated_at: new Date() });
    return { old_status: oldStatus };
  }

  // Consent withdrawn: the story or photo comes off the public site and is hidden in the admin
  // area. The consent record (who agreed and when) is kept. Returns false if nothing changed.
  async function withdrawStory(id) {
    if (pool) {
      const { rowCount } = await pool.query(`UPDATE srca.field_entries SET story_withdrawn_at = now()
        WHERE entry_id = $1 AND entry_type = 'story' AND story_withdrawn_at IS NULL`, [id]);
      return rowCount > 0;
    }
    const entry = mem.entries.find((e) => String(e.id) === String(id) && e.entry_type === 'story' && !e.story_withdrawn_at);
    if (entry) entry.story_withdrawn_at = new Date();
    return Boolean(entry);
  }

  // Consent withdrawn for one photo of an entry. Returns false if nothing changed.
  async function withdrawPhoto(entryId, photoId) {
    if (pool) {
      const { rowCount } = await pool.query(`UPDATE srca.field_photos SET withdrawn_at = now()
        WHERE photo_id = $1 AND entry_id = $2 AND withdrawn_at IS NULL`, [photoId, entryId]);
      return rowCount > 0;
    }
    const entry = mem.entries.find((e) => String(e.id) === String(entryId));
    const photo = entry && mem.photos.find((p) => String(p.id) === String(photoId) && p.entry_client_id === entry.client_id && !p.withdrawn_at);
    if (photo) photo.withdrawn_at = new Date();
    return Boolean(photo);
  }

  // True if the photo with this file name has had its consent withdrawn.
  async function photoWithdrawn(fileName) {
    if (pool) {
      const { rows } = await pool.query('SELECT withdrawn_at FROM srca.field_photos WHERE file_name = $1', [fileName]);
      return Boolean(rows[0]?.withdrawn_at);
    }
    return Boolean(mem.photos.find((p) => p.file_name === fileName)?.withdrawn_at);
  }

  // The JPEG for /admin/photos/<file>, or null (unknown, withdrawn, or received before photos
  // were kept in the database).
  async function photoBytes(fileName) {
    if (pool) {
      const { rows } = await pool.query(
        'SELECT s3_key, bytes FROM srca.field_photos WHERE file_name = $1 AND withdrawn_at IS NULL', [fileName]);
      return photoStorage.savedBytes(rows[0]);
    }
    const photo = mem.photos.find((p) => p.file_name === fileName && !p.withdrawn_at);
    return photo?.bytes || null;
  }

  return {
    reviewEntry, withdrawStory, withdrawPhoto, photoWithdrawn, photoBytes,
    getEntry, addEntry, updateEntry, similarEntries, listChanged, entryExists, photoExists, addPhoto, listEntries, getAdminEntry, mode,
  };
}

module.exports = { createFieldStore, EDITABLE, FIELD_ROLES };
