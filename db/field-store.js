// =====================================================================
// db/field-store.js — where synced field entries are saved
// =====================================================================
// Uses the site's Postgres pool (DATABASE_URL) when there is one. With
// no database in development, entries are kept in memory so the field
// app can still be demoed (wiped on restart), same idea as the public
// site's demo mode. In production a database is required.
// =====================================================================

// the columns a phone is allowed to change when editing an entry. type,
// GPS, photos, consent and who/when it was recorded stay as recorded.
const EDITABLE = ['project', 'pillar', 'entry_date', 'people_served', 'employees',
  'hours_worked', 'monthly_revenue_sbd', 'story', 'note'];

// phones see the last 30 days: enough to fix a mistake or notice a
// rejection, small enough to stay cheap on Solomon Islands data
const WINDOW_DAYS = 30;

// entry_date as plain 'YYYY-MM-DD' (pg would otherwise turn it into a
// timezone-shifted Date), plus how many photos the entry has. the later
// entry_date column overrides the one from e.* in the row object.
const ENTRY_COLS = `e.*, to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
  (SELECT count(*)::int FROM srca_public.field_photos p WHERE p.entry_client_id = e.client_id) AS photo_count`;

function createFieldStore(pool) {
  const mem = { entries: [], photos: [], nextEntry: 1, nextPhoto: 1 };
  const mode = pool ? 'database' : 'memory';
  const memPhotoCount = (e) => mem.photos.filter((p) => p.entry_client_id === e.client_id).length;

  async function getEntry(clientId) {
    if (pool) {
      const { rows } = await pool.query(`SELECT ${ENTRY_COLS} FROM srca_public.field_entries e WHERE e.client_id = $1`, [clientId]);
      return rows[0] || null;
    }
    const e = mem.entries.find((x) => x.client_id === clientId);
    return e ? { ...e, photo_count: memPhotoCount(e) } : null;
  }

  // returns { duplicate, entry }. a duplicate (same client_id already
  // saved) is still a success, so the phone stops resending.
  async function addEntry(row) {
    if (pool) {
      // column names come from the row the server built, never from the phone
      const cols = Object.keys(row);
      const { rowCount } = await pool.query(
        `INSERT INTO srca_public.field_entries (${cols.join(', ')})
         VALUES (${cols.map((c, i) => '$' + (i + 1)).join(', ')})
         ON CONFLICT (client_id) DO NOTHING`,
        Object.values(row),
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
      const sets = cols.map((c, i) => `${c} = $${i + 1}`);
      const n = cols.length;
      // version check and update in ONE statement, so two phones syncing
      // at the same moment can't both win. any edit sends the entry back
      // to review: approved numbers changed, so a person checks again.
      const { rowCount } = await pool.query(
        `UPDATE srca_public.field_entries
            SET ${sets.join(', ')}, version = version + 1, updated_at = CURRENT_TIMESTAMP,
                updated_by = $${n + 1}, last_edit_id = $${n + 2}, status = 'Pending review'
          WHERE client_id = $${n + 3} AND version = $${n + 4}`,
        [...cols.map((c) => fields[c]), updatedBy, editId, clientId, baseVersion],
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
    Object.assign(e, { version: e.version + 1, updated_at: new Date(), updated_by: updatedBy, last_edit_id: editId, status: 'Pending review' });
    return { ok: true, entry: await getEntry(clientId) };
  }

  // entries changed since a phone last pulled (or all of them, first
  // time), limited to the last 30 days. serverTime becomes the phone's
  // next "since"; it's read BEFORE the query so nothing slips between.
  async function listChanged(since) {
    if (pool) {
      const { rows: [{ now }] } = await pool.query('SELECT CURRENT_TIMESTAMP AS now');
      const { rows } = await pool.query(
        `SELECT ${ENTRY_COLS} FROM srca_public.field_entries e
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

  async function entryExists(clientId) {
    return !!(await getEntry(clientId));
  }

  async function photoExists(clientId) {
    if (pool) {
      const { rowCount } = await pool.query('SELECT 1 FROM srca_public.field_photos WHERE client_id = $1', [clientId]);
      return rowCount > 0;
    }
    return mem.photos.some((p) => p.client_id === clientId);
  }

  async function addPhoto(row) {
    if (pool) {
      // column names come from the row the server built, never from the phone
      const cols = Object.keys(row);
      const { rowCount } = await pool.query(
        `INSERT INTO srca_public.field_photos (${cols.join(', ')})
         VALUES (${cols.map((c, i) => '$' + (i + 1)).join(', ')})
         ON CONFLICT (client_id) DO NOTHING`,
        Object.values(row),
      );
      return { duplicate: rowCount === 0 };
    }
    if (mem.photos.some((p) => p.client_id === row.client_id)) return { duplicate: true };
    mem.photos.push({ id: mem.nextPhoto++, ...row, received_at: new Date() });
    return { duplicate: false };
  }

  // newest first, each entry with its photos attached (admin page)
  async function listEntries() {
    let entries;
    let photos;
    if (pool) {
      entries = (await pool.query(`SELECT ${ENTRY_COLS} FROM srca_public.field_entries e ORDER BY e.received_at DESC`)).rows;
      photos = (await pool.query('SELECT * FROM srca_public.field_photos ORDER BY id')).rows;
    } else {
      entries = [...mem.entries].reverse();
      photos = mem.photos;
    }
    return entries.map((e) => ({ ...e, photos: photos.filter((p) => p.entry_client_id === e.client_id) }));
  }

  return {
    getEntry, addEntry, updateEntry, listChanged, entryExists, photoExists, addPhoto, listEntries, mode,
  };
}

module.exports = { createFieldStore, EDITABLE };
