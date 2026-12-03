// =====================================================================
// field.js — the field app (offline-first PWA) and its sync API
// =====================================================================
// Kept in its own router so the public site (index.js) only needs one
// line to plug it in:
//   GET  /field                         download page (install only)
//   GET  /field/app                     the app (runs only once installed)
//   GET  /field/sw.js                   its service worker
//   POST /api/field/link                link this installed app to the signed-in employee
//   POST /api/field-entries             phone sends a new entry
//   PUT  /api/field-entries/:id         phone sends an edit (version-checked)
//   GET  /api/field-entries?since=      phone pulls what changed (last 30 days)
//   POST /api/field-entries/:id/photos  phone sends one photo
//   GET  /admin/field-entries           pending review, then approved entries (staff login)
//   GET  /admin/field-entries/:id       full entry details (staff login)
//   POST /admin/field-entries/:id/review approve / reject (admin login)
//
// The phone saves everything locally first and syncs when it has signal.
// Every entry and photo carries an id the PHONE made (client_id). If we
// already have that id we answer "OK" again without saving a second
// copy, so retries after a dropped connection are always safe.
//
// Who recorded it: each installed app is linked ONCE to one employee
// (POST /api/field/link, while they're signed in). The phone keeps a
// device key and sends it with every sync. The server records entries
// under the key's employee and ignores any name the phone sends, so the
// app works offline for good and nobody can record as someone else.
// =====================================================================

const path = require('node:path');
const express = require('express');
const multer = require('multer');
const { createFieldStore, FIELD_ROLES } = require('./db/field-store');
const passwords = require('./lib/passwords');
const fieldOptions = require('./public/field/options.json');
const fieldView = require('./lib/adminFieldEntries');
const { audit } = require('./lib/audit');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// a device key stays valid while the phone keeps syncing: each use pushes
// it a year ahead. a phone that sits unused for a year links again.
const DEVICE_DAYS = 365;
// the phone keys on this to show "link again" instead of rejecting entries
const NOT_LINKED = 'This app is not linked to an active staff account.';

// "" / undefined -> null, otherwise a number (NaN if junk, caught below)
function num(v) {
  return v === undefined || v === null || v === '' ? null : Number(v);
}

// Builds the field app's router. auth and csrf come from the main site; `production` turns off
// the developer shortcut that lets the app run in a normal browser tab.
function fieldApp({ pool, auth, csrf, production }) {
  const router = express.Router();
  const store = createFieldStore(pool);

  // the site's security headers turn GPS off everywhere
  // (Permissions-Policy geolocation=()). the field app captures location
  // automatically (brief), so its pages allow it for this site only.
  router.use(['/field', '/assets/field'], (req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    next();
  });

  // staff-only pages use the site's login (routes/account.js). with no
  // database there are no accounts, so on a laptop they stay open.
  const staffOnly = pool && auth ? auth.requireRole('admin', 'editor', 'viewer') : (req, res, next) => next();

  if (store.mode === 'memory') {
    console.warn('[field] no DATABASE_URL: synced field entries are kept in MEMORY only (wiped on restart).');
  }

  // in production, never pretend to save into memory
  function storeReady(res) {
    if (store.mode === 'memory' && production) {
      res.status(503).json({ error: 'database not configured, try again later' });
      return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------
  // THE APP
  // ---------------------------------------------------------------------
  // /field is ONLY a download page. the app is /field/app, and it sends
  // anyone using it in a plain browser tab back here (see views/field.ejs).
  // allowBrowser lets developers use /field/app?dev=1 on a laptop.
  const canRecord = (user) => !!user && FIELD_ROLES.includes(user.role_key) && !user.must_change_password;
  // The install page. Shows whether the visitor is signed in with an account that can record.
  router.get('/field', (req, res) => res.render('field-install', {
    signedIn: !!req.user, linkName: canRecord(req.user) ? req.user.full_name : null,
  }));
  // The app itself.
  router.get('/field/app', (req, res) => res.render('field', { allowBrowser: !production }));

  // the service worker lives under /field but needs to control the page
  // at "/field" itself, which is one level up from /field/sw.js. the
  // Service-Worker-Allowed header permits that. no-cache so phones never
  // get stuck on an old version after we deploy.
  router.get('/field/sw.js', (req, res) => {
    res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/field' });
    res.sendFile(path.join(__dirname, 'public', 'field', 'sw.js'));
  });

  // the first draft registered a service worker at /sw.js covering the
  // WHOLE site. anyone who installed that draft gets this replacement,
  // which removes itself and its cache so the public site loads normally.
  // (only the draft's caches: the current field app's cache is shared
  // storage and must survive.)
  router.get('/sw.js', (req, res) => {
    res.set({ 'Cache-Control': 'no-cache', 'Content-Type': 'text/javascript' });
    res.send(`self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  Promise.all(['field-v1', 'field-v2'].map((k) => caches.delete(k)))
    .then(() => self.registration.unregister())
    .then(() => self.clients.matchAll())
    .then((clients) => clients.forEach((c) => c.navigate(c.url)))
));`);
  });

  // ---------------------------------------------------------------------
  // LINK AN INSTALLED APP TO ITS EMPLOYEE
  // ---------------------------------------------------------------------
  // The app calls this on first launch. It uses the website login (the
  // installed app shares it on Android; otherwise the app sends them to
  // sign in once), and hands back a device key the phone keeps for good.
  // JSON with a same-site session cookie: a cross-site page can't send the
  // cookie with this POST (SameSite=Lax) or read the reply, and we check
  // the Origin header too.
  router.post('/api/field/link', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!pool) return res.json({ key: 'demo-device', name: 'Field demo', user_id: null }); // laptop demo, no accounts
    const origin = req.get('origin');
    let sameHost = true;
    try { sameHost = !origin || new URL(origin).host === req.get('host'); } catch { sameHost = false; }
    if (!sameHost) return res.status(403).json({ error: 'bad origin' });
    if (!req.user) return res.status(401).json({ error: 'Sign in to link this app.', code: 'sign_in' });
    if (!canRecord(req.user)) return res.status(403).json({ error: 'Your account type cannot record field entries.', code: 'not_field' });
    try {
      const { token, tokenHash } = passwords.newToken();
      await pool.query(
        `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'field_device', $2, now() + make_interval(days => $3))`,
        [req.user.user_id, tokenHash, DEVICE_DAYS],
      );
      await audit(pool, req, 'field_app_linked', req.user.user_id, {});
      return res.json({ key: token, name: req.user.full_name, user_id: String(req.user.user_id) });
    } catch (error) {
      console.error('[field] link failed', error.code || error.name);
      return res.status(500).json({ error: 'server error, try again' });
    }
  });

  // every sync request carries the device key. no key, a revoked or
  // expired key, or a disabled account -> 401, and the phone keeps its
  // entries and asks to be linked again (it never drops them).
  async function deviceUser(req, res, next) {
    if (!pool) { req.fieldUser = null; return next(); } // laptop demo: names come from the phone
    const match = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(req.get('authorization') || '');
    try {
      if (match) {
        const { rows } = await pool.query(
          `SELECT t.token_id, u.user_id, concat_ws(' ', u.first_name, u.middle_name, u.last_name) AS name
             FROM srca.auth_tokens t
             JOIN srca.users u ON u.user_id = t.user_id
             JOIN srca.roles r ON r.role_id = u.role_id
            WHERE t.token_hash = $1 AND t.purpose = 'field_device' AND t.used_at IS NULL AND t.expires_at > now()
              AND u.status = 'active' AND r.role_key = ANY($2::text[])`,
          [passwords.hashToken(match[1]), FIELD_ROLES],
        );
        if (rows[0]) {
          // slide the expiry (at most one write a day per phone)
          await pool.query(
            `UPDATE srca.auth_tokens SET expires_at = now() + make_interval(days => $2)
              WHERE token_id = $1 AND expires_at < now() + make_interval(days => $2 - 1)`,
            [rows[0].token_id, DEVICE_DAYS],
          );
          req.fieldUser = { id: rows[0].user_id, name: rows[0].name };
          return next();
        }
      }
    } catch (error) {
      console.error('[field] device check failed', error.code || error.name);
      return res.status(500).json({ error: 'server error, try again' }); // phone retries later
    }
    res.set('Cache-Control', 'no-store');
    return res.status(401).json({ error: NOT_LINKED, code: 'not_linked' });
  }
  // Every sync request must come from a linked app.
  router.use('/api/field-entries', deviceUser);

  // ---------------------------------------------------------------------
  // SYNC API
  // ---------------------------------------------------------------------
  // fields a phone can set when creating AND editing an entry. checked
  // the same way both times. type decides which numbers apply.
  // returns { errors, fields }.
  function readFields(b, type) {
    const errors = [];

    // fields follow the brief's "Field entries" table
    const project = fieldOptions.projects.find((p) => p.id === b.project);
    if (!project) errors.push('bad project');
    else if (type === 'business' && !project.business) errors.push('business metrics need a business');
    if (!fieldOptions.pillars.some((p) => p.id === b.pillar)) errors.push('bad pillar');

    // date can't be in the future. +1 day of slack because Honiara is
    // UTC+11 and the server runs on UTC.
    const date = new Date(b.entry_date + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.entry_date || '') || Number.isNaN(date.getTime()) || date - Date.now() > 864e5) {
      errors.push('bad entry_date');
    }

    const people = num(b.people_served);
    const employees = num(b.employees);
    const hours = num(b.hours_worked);
    const revenue = num(b.monthly_revenue_sbd);
    const isWhole = (n) => Number.isInteger(n) && n >= 0 && n <= 1e6;
    const isAmount = (n) => Number.isFinite(n) && n >= 0 && n <= 1e9;
    // people served: required for that entry type, optional on a visit
    if (type === 'people_served' && !isWhole(people)) errors.push('people_served must be a whole number');
    if (type === 'visit' && people !== null && !isWhole(people)) errors.push('people_served must be a whole number');
    if (type === 'business') {
      if (!isWhole(employees)) errors.push('employees must be a whole number');
      if (!isAmount(hours)) errors.push('hours_worked must be a number');
      if (!isAmount(revenue)) errors.push('monthly_revenue_sbd must be a number');
    }

    const story = String(b.story || '').trim();
    if (type === 'story' && (!story || story.length > 3000)) errors.push('story required (max 3000 characters)');

    const note = String(b.note || '').trim();
    if (note.length > 500) errors.push('note too long');

    // only keep the fields that apply to this kind of entry (collect only
    // what SRCA needs)
    const isBusiness = type === 'business';
    const fields = {
      project: b.project,
      pillar: b.pillar,
      entry_date: b.entry_date,
      people_served: ['visit', 'people_served'].includes(type) ? people : null,
      employees: isBusiness ? employees : null,
      hours_worked: isBusiness ? hours : null,
      monthly_revenue_sbd: isBusiness ? revenue : null,
      story: type === 'story' ? story : null,
      note: note || null,
    };
    return { errors, fields };
  }

  // what the phone gets back about an entry: everything it shows, plus
  // version (for editing) and review status. never other people's GPS
  // or consent names: the phone doesn't need them.
  function forPhone(e) {
    return {
      client_id: e.client_id,
      entry_type: e.entry_type,
      project: e.project,
      pillar: e.pillar,
      entry_date: e.entry_date,
      people_served: e.people_served,
      employees: e.employees,
      hours_worked: e.hours_worked,
      monthly_revenue_sbd: e.monthly_revenue_sbd,
      story: e.story,
      note: e.note,
      has_location: e.latitude !== null && e.latitude !== undefined,
      recorded_by: e.recorded_by,
      recorded_at: e.recorded_at,
      status: e.status,
      version: e.version,
      updated_by: e.updated_by,
      updated_at: e.updated_at,
      photo_count: e.photo_count,
    };
  }

  // ---- phone sends a NEW entry ----
  router.post('/api/field-entries', express.json({ limit: '20kb' }), async (req, res) => {
    if (!storeReady(res)) return;
    const b = req.body || {};
    const type = b.entry_type;
    const errors = [];
    if (!UUID.test(b.client_id || '')) errors.push('bad client_id');
    if (!fieldOptions.types.some((t) => t.id === type)) errors.push('bad entry_type');
    const { errors: fieldErrors, fields } = readFields(b, type);
    errors.push(...fieldErrors);

    const lat = num(b.latitude);
    const lng = num(b.longitude);
    const acc = num(b.gps_accuracy_m);
    const hasGps = lat !== null && lng !== null;
    if (hasGps && !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) errors.push('bad location');

    // a story needs consent (who, and a guardian for children)
    const isStory = type === 'story';
    const consentBy = String(b.consent_by || '').trim();
    const children = b.involves_children === true;
    const guardian = b.guardian_consent === true;
    const consentAt = new Date(b.consent_at);
    if (isStory) {
      if (!consentBy || consentBy.length > 100) errors.push('story consent name required');
      if (children && !guardian) errors.push('guardian consent required for children');
      if (Number.isNaN(consentAt.getTime())) errors.push('bad consent_at');
    }

    // who: the device key's employee. (laptop demo with no accounts: the phone's name)
    const recordedBy = req.fieldUser ? req.fieldUser.name : String(b.recorded_by || '').trim();
    if (!recordedBy || recordedBy.length > 100) errors.push('recorded_by required');
    const recordedAt = new Date(b.recorded_at);
    if (Number.isNaN(recordedAt.getTime())) errors.push('bad recorded_at');

    // 400 = the phone sent something wrong; it won't retry this one
    if (errors.length) return res.status(400).json({ error: errors.join(', ') });

    const row = {
      client_id: b.client_id.toLowerCase(),
      entry_type: type,
      ...fields,
      consent_by: isStory ? consentBy : null,
      consent_at: isStory ? consentAt : null,
      involves_children: isStory && children,
      guardian_consent: isStory && guardian,
      latitude: hasGps ? lat : null,
      longitude: hasGps ? lng : null,
      gps_accuracy_m: hasGps && Number.isFinite(acc) ? Math.round(acc) : null,
      recorded_by: recordedBy,
      recorded_by_id: req.fieldUser ? req.fieldUser.id : undefined,
      recorded_at: recordedAt,
    };
    if (pool) row.updated_by = recordedBy;

    try {
      const { duplicate, entry } = await store.addEntry(row);
      return res.json({ ok: true, duplicate, entry: forPhone(entry) });
    } catch (error) {
      // unknown name or project: tell the phone why (400 = don't retry as-is)
      if (error.status === 400) return res.status(400).json({ error: error.message });
      console.error('[field] entry failed', error.code || error.name);
      return res.status(500).json({ error: 'server error, try again' }); // 500 = phone retries later
    }
  });

  // ---- phone sends an EDIT to an entry the server already has ----
  // base_version = the version the phone started editing from. if the
  // server's copy has moved on since (someone else edited it), nothing
  // is overwritten: we answer 409 with the server's copy, and the phone
  // shows both versions so the staff member chooses (brief: "nothing is
  // lost silently; staff see both versions and choose").
  router.put('/api/field-entries/:entryId', express.json({ limit: '20kb' }), async (req, res) => {
    if (!storeReady(res)) return;
    const entryId = String(req.params.entryId).toLowerCase();
    const b = req.body || {};
    const editId = String(b.edit_id || '').toLowerCase();
    const baseVersion = Number(b.base_version);
    // who: the device key's employee. (laptop demo with no accounts: the phone's name)
    const updatedBy = req.fieldUser || String(b.updated_by || '').trim();
    if (!UUID.test(entryId) || !UUID.test(editId)) return res.status(400).json({ error: 'bad id' });
    if (!Number.isInteger(baseVersion) || baseVersion < 1) return res.status(400).json({ error: 'bad base_version' });
    if (!req.fieldUser && (!updatedBy || updatedBy.length > 100)) return res.status(400).json({ error: 'updated_by required' });

    try {
      const current = await store.getEntry(entryId);
      if (!current) return res.status(404).json({ error: 'no such entry' });

      // type can't change in an edit; it decides which fields apply
      const { errors, fields } = readFields(b, current.entry_type);
      if (errors.length) return res.status(400).json({ error: errors.join(', ') });

      const result = await store.updateEntry(entryId, baseVersion, fields, editId, updatedBy);
      if (result.missing) return res.status(404).json({ error: 'no such entry' });
      if (result.conflict) return res.status(409).json({ error: 'conflict', server: forPhone(result.entry) });
      return res.json({ ok: true, entry: forPhone(result.entry) });
    } catch (error) {
      // unknown name or project: tell the phone why (400 = don't retry as-is)
      if (error.status === 400) return res.status(400).json({ error: error.message });
      console.error('[field] edit failed', error.code || error.name);
      return res.status(500).json({ error: 'server error, try again' });
    }
  });

  // ---- phone pulls what changed since its last sync ----
  // the team's entries from the last 30 days, text only (no photos: too
  // much data), so staff see review status (approved / rejected) and can
  // edit each other's entries. ?since= is the server_time from last pull.
  // linked field apps only (deviceUser above).
  router.get('/api/field-entries', async (req, res) => {
    if (!storeReady(res)) return;
    const since = req.query.since ? new Date(String(req.query.since)) : null;
    if (since && Number.isNaN(since.getTime())) return res.status(400).json({ error: 'bad since' });
    try {
      const { entries, serverTime } = await store.listChanged(since);
      res.set('Cache-Control', 'no-store');
      return res.json({ entries: entries.map(forPhone), server_time: serverTime });
    } catch (error) {
      console.error('[field] pull failed', error.code || error.name);
      return res.status(500).json({ error: 'server error, try again' });
    }
  });

  // photos come one per request, so a dropped connection only costs the
  // one photo in flight (~200 KB), not the whole batch. that's the
  // "resume if interrupted" part of the brief.
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

  // ---- phone sends ONE photo for an entry, with its consent details ----
  router.post('/api/field-entries/:entryId/photos', upload.single('photo'), async (req, res) => {
    if (!storeReady(res)) return;
    const entryId = String(req.params.entryId).toLowerCase();
    const b = req.body || {};
    const photoId = String(b.client_id || '').toLowerCase();

    if (!UUID.test(entryId) || !UUID.test(photoId)) return res.status(400).json({ error: 'bad id' });

    try {
      // already have it: answer OK so the phone stops resending
      if (await store.photoExists(photoId)) return res.json({ ok: true, duplicate: true });

      // entry hasn't arrived yet: 409 tells the phone "try again later"
      if (!(await store.entryExists(entryId))) return res.status(409).json({ error: 'entry not synced yet' });

      // consent rules from the brief: a name, and a guardian for children
      const consentBy = String(b.consent_by || '').trim();
      const children = b.shows_children === 'yes';
      const guardian = b.guardian_consent === 'yes';
      if (!consentBy || consentBy.length > 100) return res.status(400).json({ error: 'consent name required' });
      if (children && !guardian) return res.status(400).json({ error: 'guardian consent required for children' });
      const consentAt = new Date(b.consent_at);
      if (Number.isNaN(consentAt.getTime())) return res.status(400).json({ error: 'bad consent_at' });

      // must really be a JPEG (the phone converts every photo to one).
      // check the file's first bytes, not just what it claims to be.
      const buf = req.file && req.file.buffer;
      if (!buf || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
        return res.status(400).json({ error: 'photo must be a JPEG' });
      }

      const fileName = photoId + '.jpg'; // our name, never the phone's

      // saved in the database with its consent record (the server's disk is wiped on every deploy)
      const { duplicate } = await store.addPhoto({
        bytes: buf,
        client_id: photoId,
        entry_client_id: entryId,
        file_name: fileName,
        consent_by: consentBy,
        consent_at: consentAt,
        shows_children: children,
        guardian_consent: guardian,
      });
      return res.json({ ok: true, duplicate });
    } catch (error) {
      console.error('[field] photo failed', error.code || error.name);
      return res.status(500).json({ error: 'server error, try again' });
    }
  });

  // photo too big etc. -> a JSON 400 instead of an HTML error page
  router.use('/api/field-entries', (error, req, res, next) => {
    res.status(400).json({ error: error.message });
  });

  // ---------------------------------------------------------------------
  // Staff field-entry list and expandable details.
  // ---------------------------------------------------------------------
  // Admin / editor / viewer login required (open on a laptop with no db).
  router.use(['/admin/field-entries', '/admin/photos'], (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // Photos come from the database. A photo whose consent was withdrawn is never served, even
  // from an old link. Photos received before they were kept in the database are gone (404).
  router.get('/admin/photos/:file', staffOnly, async (req, res) => {
    try {
      const bytes = await store.photoBytes(req.params.file);
      if (!bytes) return res.status(404).send('Not found');
      return res.type('image/jpeg').send(bytes);
    } catch (error) {
      console.error('[field] photo read failed', error.code || error.name);
      return res.status(500).send('Could not load the photo.');
    }
  });

  // The Field Entries page: pending review, approved and rejected lists.
  router.get('/admin/field-entries', staffOnly, async (req, res) => {
    try {
      const entries = await store.listEntries();
      res.render('admin-field-entries', {
        page: 'admin', section: 'field-entries', title: 'Field Entries | SR&C Admin',
        ...fieldView, ...fieldView.groups(entries),
        canReview: !pool || req.user?.role_key === 'admin',
      });
    } catch (error) {
      console.error('[field] list failed', error.code || error.name);
      res.status(503).send('Could not load field entries.');
    }
  });

  // One entry's full details, with review and consent-withdrawal buttons for those allowed.
  router.get('/admin/field-entries/:id', staffOnly, async (req, res) => {
    const entry = fieldView.validId(req.params.id) ? await store.getAdminEntry(req.params.id) : null;
    if (!entry) return res.status(404).render('error', {
      page: 'admin', title: 'Field entry not found', message: 'This field entry could not be found.',
    });
    res.render('admin/field-entry', {
      page: 'admin', section: 'field-entries', title: 'Field Entry | SR&C Admin', entry, ...fieldView,
      canReview: !pool || req.user?.role_key === 'admin',
      canWithdraw: !pool || ['admin', 'editor'].includes(req.user?.role_key),
    });
  });

  // Admins approve or reject an entry. Only Approved entries count toward public results.
  const adminOnly = pool && auth ? auth.requireRole('admin') : (req, res, next) => next();
  const verifyCsrf = csrf ? csrf.verify : (req, res, next) => next();
  // The review buttons' values -> the status they set.
  const REVIEW = { approve: 'Approved', reject: 'Rejected', reopen: 'Pending review' };
  // used from the full entry page AND straight from the list (from=list),
  // so a reviewer can go down the pending list approving and rejecting.
  // the list's script sends X-Requested-With: fetch and gets JSON back, so
  // the page doesn't reload between decisions; without JavaScript it's a
  // normal form post that comes back to the list.
  // Withdraw consent for a story or one photo (admins and editors). It comes off the public site
  // straight away; this can't be undone from the admin area, so the page asks first.
  const editorsOnly = pool && auth ? auth.requireRole('admin', 'editor') : (req, res, next) => next();
  router.post('/admin/field-entries/:id/withdraw', editorsOnly, verifyCsrf, async (req, res) => {
    const id = req.params.id;
    const photoId = String(req.body.photo_id || '');
    if (!fieldView.validId(id) || (photoId && !fieldView.validId(photoId))) return res.redirect('/admin/field-entries');
    try {
      const changed = photoId ? await store.withdrawPhoto(id, photoId) : await store.withdrawStory(id);
      if (changed && pool) {
        await audit(pool, req, photoId ? 'photo_consent_withdrawn' : 'story_consent_withdrawn', null,
          photoId ? { entry_id: id, photo_id: photoId } : { entry_id: id });
      }
      req.session.flash = { type: 'ok', text: !changed ? 'No change.' : photoId
        ? 'Photo consent withdrawn. The photo is hidden and no longer used on the public site.'
        : 'Story consent withdrawn. The story is hidden and no longer used on the public site.' };
    } catch (error) {
      console.error('[field] withdraw failed', error.code || error.name);
      req.session.flash = { type: 'err', text: 'Could not withdraw consent. Try again.' };
    }
    return res.redirect(`/admin/field-entries/${id}`);
  });

  // Approve, reject or reopen an entry, from the list or the entry's own page. A click from the
  // list can come from the page's script (x-requested-with: fetch) and get JSON back, so the list
  // updates without reloading.
  router.post('/admin/field-entries/:id/review', adminOnly, verifyCsrf, async (req, res) => {
    const id = req.params.id;
    const status = REVIEW[req.body.decision];
    const fromList = req.body.from === 'list';
    const quick = req.get('x-requested-with') === 'fetch';
    const back = fromList ? `/admin/field-entries#${status === 'Pending review' ? 'pending-review' : 'entry-' + id}` : `/admin/field-entries/${id}`;
    if (!fieldView.validId(id) || !status) {
      return quick ? res.status(400).json({ error: 'bad request' }) : res.redirect('/admin/field-entries');
    }
    try {
      const result = await store.reviewEntry(id, status, req.user?.user_id ?? null);
      if (!result) return quick ? res.status(404).json({ error: 'That entry no longer exists.' }) : res.redirect('/admin/field-entries');
      if (pool && result.old_status !== status) {
        await audit(pool, req, 'field_entry_reviewed', null, { entry_id: id, status: { from: result.old_status, to: status } });
      }
      const text = result.old_status === status ? 'No change.' : `Entry #${id} marked ${status}.`;
      if (quick) return res.json({ ok: true, id, status, old_status: result.old_status, message: text });
      req.session.flash = { type: 'ok', text };
    } catch (error) {
      console.error('[field] review failed', error.code || error.name);
      if (quick) return res.status(500).json({ error: 'Could not save the review. Try again.' });
      req.session.flash = { type: 'err', text: 'Could not save the review. Try again.' };
    }
    return res.redirect(back);
  });

  return router;
}

module.exports = fieldApp;
