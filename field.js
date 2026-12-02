// =====================================================================
// field.js — the field app (offline-first PWA) and its sync API
// =====================================================================
// Kept in its own router so the public site (index.js) only needs one
// line to plug it in:
//   GET  /field                         download page (install only)
//   GET  /field/app                     the app (runs only once installed)
//   GET  /field/sw.js                   its service worker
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
// =====================================================================

const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const multer = require('multer');
const { createFieldStore } = require('./db/field-store');
const fieldOptions = require('./public/field/options.json');
const fieldView = require('./lib/adminFieldEntries');
const { audit } = require('./lib/audit');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// "" / undefined -> null, otherwise a number (NaN if junk, caught below)
function num(v) {
  return v === undefined || v === null || v === '' ? null : Number(v);
}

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

  // photos land here. NOTE: Beanstalk's disk is wiped on every deploy,
  // so before launch this moves to S3. fine for the draft.
  const photoDir = path.join(__dirname, 'uploads', 'field');
  fs.mkdirSync(photoDir, { recursive: true });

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
  router.get('/field', (req, res) => res.render('field-install'));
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

    const recordedBy = String(b.recorded_by || '').trim();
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
    const updatedBy = String(b.updated_by || '').trim();
    if (!UUID.test(entryId) || !UUID.test(editId)) return res.status(400).json({ error: 'bad id' });
    if (!Number.isInteger(baseVersion) || baseVersion < 1) return res.status(400).json({ error: 'bad base_version' });
    if (!updatedBy || updatedBy.length > 100) return res.status(400).json({ error: 'updated_by required' });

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
  // !!! NO LOGIN YET: this returns staff notes and stories to anyone who
  // asks. must go behind staff login before deploying. !!!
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
      fs.writeFileSync(path.join(photoDir, fileName), buf);

      const { duplicate } = await store.addPhoto({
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
  router.use('/admin/photos', staffOnly, express.static(photoDir));

  router.get('/admin/field-entries', staffOnly, async (req, res) => {
    try {
      const entries = await store.listEntries();
      res.render('admin-field-entries', {
        page: 'admin', section: 'field-entries', title: 'Field Entries | SR&C Admin',
        ...fieldView, ...fieldView.groups(entries),
      });
    } catch (error) {
      console.error('[field] list failed', error.code || error.name);
      res.status(503).send('Could not load field entries.');
    }
  });

  router.get('/admin/field-entries/:id', staffOnly, async (req, res) => {
    const entry = fieldView.validId(req.params.id) ? await store.getAdminEntry(req.params.id) : null;
    if (!entry) return res.status(404).render('error', {
      page: 'admin', title: 'Field entry not found', message: 'This field entry could not be found.',
    });
    res.render('admin/field-entry', {
      page: 'admin', section: 'field-entries', title: 'Field Entry | SR&C Admin', entry, ...fieldView,
      canReview: !pool || req.user?.role_key === 'admin',
    });
  });

  // Admins approve or reject an entry. Only Approved entries count toward public results.
  const adminOnly = pool && auth ? auth.requireRole('admin') : (req, res, next) => next();
  const verifyCsrf = csrf ? csrf.verify : (req, res, next) => next();
  const REVIEW = { approve: 'Approved', reject: 'Rejected', reopen: 'Pending review' };
  router.post('/admin/field-entries/:id/review', adminOnly, verifyCsrf, async (req, res) => {
    const id = req.params.id;
    const status = REVIEW[req.body.decision];
    if (!fieldView.validId(id) || !status) return res.redirect('/admin/field-entries');
    try {
      const result = await store.reviewEntry(id, status, req.user?.user_id ?? null);
      if (!result) return res.redirect('/admin/field-entries');
      if (pool && result.old_status !== status) {
        await audit(pool, req, 'field_entry_reviewed', null, { entry_id: id, status: { from: result.old_status, to: status } });
      }
      req.session.flash = { type: 'ok', text: result.old_status === status ? 'No change.' : `Entry #${id} marked ${status}.` };
    } catch (error) {
      console.error('[field] review failed', error.code || error.name);
      req.session.flash = { type: 'err', text: 'Could not save the review. Try again.' };
    }
    return res.redirect(`/admin/field-entries/${id}`);
  });

  return router;
}

module.exports = fieldApp;
