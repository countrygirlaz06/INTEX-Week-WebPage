// Site Content (/admin/site): staff edit the public site without a developer (brief: "Site
// management"). Admins and editors edit and publish; viewers can look, preview and read history.
// Model and decisions: lib/siteContent.js. Content types and fields: lib/siteTypes.js.
const { Router } = require('express');
const multer = require('multer');
const { audit } = require('../lib/audit');
const site = require('../lib/siteContent');
const types = require('../lib/siteTypes');
const publicRenderers = require('../lib/publicRender');
const { STATS } = require('../lib/results');

// An id from the URL: a positive whole number.
const ID_RE = /^[1-9]\d{0,17}$/;

module.exports = function siteRoutes({ pool, auth, csrf }) {
  const router = Router();
  if (!pool) return router; // demo mode: no database, so no Site Content

  // Who may do what: viewers can look; editors and admins can change things.
  const viewers = auth.requireRole('admin', 'editor', 'viewer');
  const editors = auth.requireRole('admin', 'editor');
  const canEdit = (user) => ['admin', 'editor'].includes(user.role_key);
  const render = publicRenderers({ pool });
  // Photo uploads (multer reads multipart form posts): one file, kept in memory, up to 1.5 MB.
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: site.MEDIA_MAX_BYTES, files: 1, fields: 20 } });
  // True when the page's script (autosave, in-editor upload) asked for a JSON answer instead of a page.
  const wantsJson = (req) => (req.get('accept') || '').includes('application/json');

  const notFound = (res) => res.status(404).render('error', { page: 'admin', title: 'Not found', message: 'That Site Content item could not be found.' });

  // Every project as [slug, name], for the "Project" dropdown on stories.
  async function projectOptions() {
    const { rows } = await pool.query(`SELECT slug, name FROM srca.projects ORDER BY name`);
    return rows.map((r) => [r.slug, r.name]);
  }

  // Loads the item named by :id in the URL, or shows the 404 page and returns null.
  async function loadItem(req, res) {
    if (!ID_RE.test(req.params.id)) { notFound(res); return null; }
    const item = await site.getItem(pool, req.params.id);
    if (!item) { notFound(res); return null; }
    return item;
  }

  // "5 minutes ago" for lists and the editor (exact time in the tooltip, Solomon Islands time).
  router.use('/admin/site', (req, res, next) => {
    res.locals.ago = (value) => {
      if (!value) return '';
      const s = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
      if (s < 60) return 'just now';
      const [n, unit] = s < 3600 ? [Math.floor(s / 60), 'minute'] : s < 86400 ? [Math.floor(s / 3600), 'hour'] : s < 86400 * 30 ? [Math.floor(s / 86400), 'day'] : [0, ''];
      if (!unit) return new Date(value).toLocaleDateString('en-GB', { timeZone: 'Pacific/Guadalcanal', day: 'numeric', month: 'short', year: 'numeric' });
      return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
    };
    // A readable name for a photo value: the description of an uploaded photo, or the file name.
    res.locals.imageLabel = (value, media) => {
      const m = /^media:(\d+)$/.exec(value || '');
      if (!m) return value || '';
      const found = (media || []).find((x) => String(x.media_id) === m[1]);
      return found ? found.alt_text : 'Uploaded photo';
    };
    next();
  });

  // The item's editor page (where most actions return to), and its live version with defaults filled in.
  const back = (item, hash = '') => `/admin/site/${item.content_id}${hash}`;
  const liveData = (item) => site.withDefaults(item.fields, item.live_data || {});

  // ---- List ----------------------------------------------------------------------------------
  // The Site Content list, filtered by ?type=, ?state= and ?q= (search).
  router.get('/admin/site', viewers, async (req, res) => {
    await site.ensureItems(pool); // makes sure every fixed page, program and figure has a row
    const type = types.TYPES[req.query.type] ? req.query.type : '';
    const state = ['waiting', ...site.LIST_STATES].includes(req.query.state) ? req.query.state : '';
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
    const { items, counts } = await site.listItems(pool, { type, state, q });
    // Approved field stories nobody has turned into a public story yet (editors and admins only).
    const fieldReady = canEdit(req.user) && !type && !state && !q ? await site.fieldStories(pool) : [];
    res.render('admin/site', {
      page: 'admin', section: 'site', title: 'Site Content | SR&C Admin', items, counts, filters: { type, state, q }, fieldReady,
      types: types.TYPES, typeOrder: types.TYPE_ORDER, canEdit: canEdit(req.user), tab: 'content',
    });
  });

  // ---- Photo library ---------------------------------------------------------------------------
  // The library: uploaded photos (with where each is used) and the photos built into the site.
  router.get('/admin/site/photos', viewers, async (req, res) => {
    res.render('admin/site-photos', {
      page: 'admin', section: 'site', title: 'Photo Library | SR&C Admin', media: await site.listMedia(pool),
      builtIn: types.BUILT_IN_IMAGES, canEdit: canEdit(req.user), errors: {}, values: {}, tab: 'photos',
    });
  });

  // Uploading a photo. multer runs first (inside our own callback, so a too-big file gets a
  // friendly message), then the CSRF check, then the description and consent checks. Answers with
  // JSON when uploaded from inside the editor, or a page when uploaded from the library.
  router.post('/admin/site/photos', editors, (req, res, next) => upload.single('photo')(req, res, (error) => {
    if (error) {
      const message = error.code === 'LIMIT_FILE_SIZE' ? 'That photo is too large. Photos up to 1.5 MB can be uploaded.' : 'The upload could not be read. Try again.';
      return wantsJson(req) ? res.status(413).json({ errors: { photo: message } }) : res.status(413).render('error', { page: 'admin', title: 'Upload failed', message });
    }
    return next();
  }), csrf.verify, async (req, res) => {
    const { values, errors } = site.readMediaForm(req.body || {});
    let added = null;
    if (!Object.keys(errors).length) {
      added = await site.addMedia(pool, req.file, values, req.user.user_id);
      if (added.error) errors.photo = added.error;
    } else if (!req.file) errors.photo = 'Choose a photo to upload.';
    if (Object.keys(errors).length) {
      if (wantsJson(req)) return res.status(422).json({ errors });
      return res.status(422).render('admin/site-photos', {
        page: 'admin', section: 'site', title: 'Photo Library | SR&C Admin', media: await site.listMedia(pool),
        builtIn: types.BUILT_IN_IMAGES, canEdit: true, errors, values, tab: 'photos',
      });
    }
    await audit(pool, req, 'site_photo_uploaded', null, { media_id: added.id, shows_people: values.shows_people, shows_children: values.shows_children });
    if (wantsJson(req)) return res.json({ id: added.id, value: `media:${added.id}`, src: `/media/${added.id}`, alt: values.alt_text });
    req.session.flash = { type: 'ok', text: 'Photo added to the library.' };
    return res.redirect(303, '/admin/site/photos');
  });

  // Consent withdrawn for a photo: it disappears from the public site everywhere at once.
  router.post('/admin/site/photos/:mediaId/withdraw', editors, csrf.verify, async (req, res) => {
    if (!ID_RE.test(req.params.mediaId)) return notFound(res);
    const done = await site.withdrawMedia(pool, req.params.mediaId);
    if (done) await audit(pool, req, 'site_photo_withdrawn', null, { media_id: req.params.mediaId });
    req.session.flash = done ? { type: 'ok', text: 'Photo withdrawn. It no longer appears anywhere on the public site.' } : { type: 'err', text: 'That photo was already withdrawn.' };
    return res.redirect(303, '/admin/site/photos');
  });

  // ---- New story / update / project ----------------------------------------------------------
  // True for the types staff can add (projects, stories, news, partners).
  const creatable = (type) => types.TYPES[type]?.canCreate;

  // "New ..." page: asks only for a title (stories can instead start from an approved field story).
  router.get('/admin/site/new/:type', editors, async (req, res) => {
    const { type } = req.params;
    if (!creatable(type)) return notFound(res);
    res.render('admin/site-new', {
      page: 'admin', section: 'site', title: `New ${types.TYPES[type].label} | SR&C Admin`, type, meta: types.TYPES[type],
      fieldStories: type === 'story' ? await site.fieldStories(pool) : [], error: '', value: '',
      fromEntry: ID_RE.test(String(req.query.entry || '')) ? String(req.query.entry) : '',
    });
  });

  // Creating the new item as a draft, then opening it in the editor.
  router.post('/admin/site/new/:type', editors, csrf.verify, async (req, res) => {
    const { type } = req.params;
    if (!creatable(type)) return notFound(res);
    // Starting a story from a field entry copies its text, consent and photo in.
    const entryId = String(req.body.entry_id || '');
    if (type === 'story' && ID_RE.test(entryId)) {
      const made = await site.storyFromEntry(pool, entryId, req.user.user_id);
      if (!made) {
        req.session.flash = { type: 'err', text: 'That field story is no longer available (not approved, or consent was withdrawn).' };
        return res.redirect(303, '/admin/site/new/story');
      }
      if (!made.existed) await audit(pool, req, 'site_item_created', null, { content_id: made.id, type, from_field_entry: entryId });
      req.session.flash = { type: 'ok', text: made.existed ? 'This field story already has a draft. Here it is.' : 'Draft story started from the field entry. Give it a title, check the wording, then publish.' };
      return res.redirect(303, `/admin/site/${made.id}`);
    }
    // Otherwise a title is needed, within that type's length limit.
    const title = String(req.body.title || '').replace(/\s+/g, ' ').trim();
    const titleField = types.TYPES[type].fields.find((f) => f.title);
    if (!title || title.length > titleField.max) {
      return res.status(422).render('admin/site-new', {
        page: 'admin', section: 'site', title: `New ${types.TYPES[type].label} | SR&C Admin`, type, meta: types.TYPES[type],
        fieldStories: type === 'story' ? await site.fieldStories(pool) : [], fromEntry: '', value: title.slice(0, 200),
        error: title ? `Keep the ${titleField.label.toLowerCase()} to ${titleField.max} characters.` : `Give the ${types.TYPES[type].label.toLowerCase()} a ${titleField.label.toLowerCase()}.`,
      });
    }
    const draft = site.withDefaults(types.TYPES[type].fields, { [titleField.name]: title, ...(type === 'project' ? { kind: 'project', sort_order: 100 } : {}) });
    const id = await site.createItem(pool, type, draft, { userId: req.user.user_id });
    await audit(pool, req, 'site_item_created', null, { content_id: id, type });
    return res.redirect(303, `/admin/site/${id}`);
  });

  // ---- Editor ----------------------------------------------------------------------------------
  // Shows the editor for one item: its fields (or the values just submitted, when re-showing with
  // errors), the last 6 versions, the photo choices, and a list of what differs from the live
  // version ("pending" changes). Read-only for viewers and for stories whose consent was withdrawn.
  async function renderEditor(req, res, item, { status = 200, values, errors = {}, notice = '', conflict = null, note = '' } = {}) {
    const [history, choices, projects] = await Promise.all([site.versions(pool, item.content_id), site.imageChoices(pool), projectOptions()]);
    let current = values || item.current;
    if (!values) {
      // A photo without a description blocks publishing. Suggest the item's name so staff aren't stopped on a
      // field they didn't touch (photos that came with the site had none); they can improve it.
      const missing = item.fields.filter((f) => f.kind === 'image' && current[f.name] && !current[`${f.name}_alt`]);
      if (missing.length) current = { ...current, ...Object.fromEntries(missing.map((f) => [`${f.name}_alt`, item.title])) };
    }
    const pending = item.status === 'draft' ? [] : site.compare(item.fields, liveData(item), current, { projects }).filter((c) => c.changed);
    const editable = canEdit(req.user) && !item.withdrawn_at && !item.entry_withdrawn_at;
    return res.status(status).render('admin/site-edit', {
      page: 'admin', section: 'site', title: `${item.title} | Site Content`, item, values: current, errors, notice, conflict, note,
      history: history.slice(0, 6), versionCount: history.length, pending, choices, projects, meta: types.TYPES[item.content_type],
      editable, canEdit: canEdit(req.user), restoredFrom: current.__restored_from || null,
      errorCount: Object.keys(errors).length, resultInfo: item.content_type === 'result' ? STATS.find((s) => s.id === item.content_key) : null,
    });
  }

  // Opening the editor.
  router.get('/admin/site/:id', viewers, async (req, res) => {
    const item = await loadItem(req, res);
    if (item) await renderEditor(req, res, item);
  });

  // Read the editor form: values, format errors, and the rev the person started from.
  async function readEditor(req, item) {
    // A photo picked from field entries arrives as "field:N": copy it into the library (with its consent) first.
    const body = req.body || {};
    for (const f of item.fields.filter((x) => x.kind === 'image')) {
      const picked = /^field:([1-9]\d{0,17})$/.exec(body[f.name] || '');
      if (!picked) continue;
      const mediaId = await site.importFieldPhoto(pool, picked[1], { userId: req.user.user_id, alt: body[`${f.name}_alt`] });
      if (mediaId) body[f.name] = `media:${mediaId}`; // otherwise readForm reports it as an unknown photo
    }
    const [choices, projects] = await Promise.all([site.imageChoices(pool), projectOptions()]);
    const { values, errors } = site.readForm(item.fields, req.body || {}, { projects, images: choices.allowed });
    const restored = Number(req.body.restored_from);
    if (Number.isInteger(restored) && restored > 0) values.__restored_from = restored;
    const rev = Number(req.body.rev);
    return { values, errors, rev: Number.isInteger(rev) ? rev : -1, projects };
  }

  // Same content as the live version? (then there's nothing to publish and the draft is dropped)
  const matchesLive = (item, values, projects) => item.status !== 'draft' && item.live_data
    && site.compare(item.fields, liveData(item), values, { projects }).every((c) => !c.changed);

  // Save draft: the Save button (form post) and autosave (fetch, JSON reply).
  router.post('/admin/site/:id', editors, csrf.verify, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    if (item.withdrawn_at || item.entry_withdrawn_at) return res.status(409).json({ error: 'Consent for this story was withdrawn, so it can no longer be edited.' });
    const { values, errors, rev, projects } = await readEditor(req, item);
    if (Object.keys(errors).length) {
      if (wantsJson(req)) return res.status(422).json({ errors });
      return renderEditor(req, res, item, { status: 422, values, errors, notice: 'Some fields need fixing before this draft can be saved.' });
    }
    // `rev` is the draft version the editor started from. If someone else saved since, saveDraft
    // reports a conflict instead of overwriting their work.
    const same = matchesLive(item, values, projects);
    const saved = await site.saveDraft(pool, item.content_id, same ? null : values, rev, req.user.user_id);
    if (saved.conflict) {
      const conflict = { by: saved.conflict.by || 'Someone', at: saved.conflict.draft_at };
      if (wantsJson(req)) return res.status(409).json({ conflict });
      return renderEditor(req, res, await site.getItem(pool, item.content_id), { status: 409, values, conflict });
    }
    if (saved.missing) return wantsJson(req) ? res.status(404).json({ error: 'missing' }) : notFound(res);
    if (wantsJson(req)) {
      const fresh = await site.getItem(pool, item.content_id);
      const pending = fresh.status === 'draft' ? [] : site.compare(fresh.fields, liveData(fresh), fresh.current, { projects }).filter((c) => c.changed);
      return res.json({ rev: saved.rev, savedAt: saved.at, state: fresh.state, pending: pending.map((c) => c.label), title: fresh.title });
    }
    req.session.flash = { type: 'ok', text: same ? 'No changes from the live version, so there is nothing to publish.' : 'Draft saved. It isn’t on the public site until it’s published.' };
    return res.redirect(303, back(item));
  });

  // Publishing: save the draft, check every required field is filled in, then make it a new
  // version on the public site. The optional note ("what changed") is kept in the history.
  router.post('/admin/site/:id/publish', editors, csrf.verify, async (req, res) => {
    let item = await loadItem(req, res);
    if (!item) return undefined;
    if (item.withdrawn_at || item.entry_withdrawn_at) {
      req.session.flash = { type: 'err', text: 'Consent for this story was withdrawn, so it can’t be published.' };
      return res.redirect(303, back(item));
    }
    const note = String(req.body.note || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const { values, errors, rev, projects } = await readEditor(req, item);
    if (Object.keys(errors).length) return renderEditor(req, res, item, { status: 422, values, errors, note, notice: 'Fix the fields marked below, then publish again.' });
    // Keep the work first, then check it's complete enough to go live.
    const unchanged = matchesLive(item, values, projects) && item.status === 'live';
    if (unchanged) {
      await site.saveDraft(pool, item.content_id, null, rev, req.user.user_id);
      req.session.flash = { type: 'ok', text: 'Nothing has changed since the last publish.' };
      return res.redirect(303, back(item));
    }
    const saved = await site.saveDraft(pool, item.content_id, values, rev, req.user.user_id);
    if (saved.conflict) return renderEditor(req, res, await site.getItem(pool, item.content_id), { status: 409, values, note, conflict: { by: saved.conflict.by || 'Someone', at: saved.conflict.draft_at } });
    item = await site.getItem(pool, item.content_id);
    const missing = site.checkPublish(item.content_type, item.fields, values);
    if (Object.keys(missing).length) {
      return renderEditor(req, res, item, { status: 422, values, errors: missing, note, notice: 'Your draft is saved. A few things are needed before it can go live:' });
    }
    const result = await site.publish(pool, item, values, { note, userId: req.user.user_id, rev: saved.rev });
    if (result.conflict) return renderEditor(req, res, await site.getItem(pool, item.content_id), { status: 409, values, note, conflict: { by: 'Someone', at: new Date() } });
    await audit(pool, req, 'site_published', null, { content_id: item.content_id, type: item.content_type, key: item.content_key, version: result.version, note: note || undefined });
    req.session.flash = { type: 'ok', text: `Published. Version ${result.version} is now on the public site.` };
    return res.redirect(303, back(item));
  });

  // Discarding unpublished changes (back to the live version).
  router.post('/admin/site/:id/discard', editors, csrf.verify, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    const done = await site.discardDraft(pool, item.content_id);
    if (done) await audit(pool, req, 'site_draft_discarded', null, { content_id: item.content_id, type: item.content_type, key: item.content_key });
    req.session.flash = done ? { type: 'ok', text: 'Unpublished changes discarded. The editor shows the live version again.' } : { type: 'err', text: 'There were no unpublished changes to discard.' };
    return res.redirect(303, back(item));
  });

  // Hide / Show: two routes made by one loop (/admin/site/:id/hide and /admin/site/:id/show).
  for (const [action, hidden] of [['hide', true], ['show', false]]) {
    router.post(`/admin/site/:id/${action}`, editors, csrf.verify, async (req, res) => {
      const item = await loadItem(req, res);
      if (!item) return undefined;
      if (!types.TYPES[item.content_type].canHide) return notFound(res);
      const done = await site.setHidden(pool, item, hidden);
      if (done) await audit(pool, req, hidden ? 'site_hidden' : 'site_shown', null, { content_id: item.content_id, type: item.content_type, key: item.content_key });
      req.session.flash = done ? { type: 'ok', text: hidden ? 'Hidden. It’s off the public site; its history is kept.' : 'It’s back on the public site.' } : { type: 'err', text: 'Nothing changed.' };
      return res.redirect(303, back(item));
    });
  }

  // Consent withdrawn for a story: off the site now, and it can never be published again.
  router.post('/admin/site/:id/withdraw', editors, csrf.verify, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    if (item.content_type !== 'story') return notFound(res);
    const done = await site.withdrawStory(pool, item);
    if (done) await audit(pool, req, 'site_story_consent_withdrawn', null, { content_id: item.content_id, key: item.content_key });
    req.session.flash = done ? { type: 'ok', text: 'Consent withdrawn. The story is off the public site and can’t be published again.' } : { type: 'err', text: 'Consent was already withdrawn.' };
    return res.redirect(303, back(item));
  });

  // Deleting a story, news post or partner that isn't live (live ones must be hidden first).
  router.post('/admin/site/:id/delete', editors, csrf.verify, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    const done = types.TYPES[item.content_type].canDelete && await site.deleteItem(pool, item);
    if (!done) {
      req.session.flash = { type: 'err', text: 'Only drafts and hidden stories or updates can be deleted. Hide it first.' };
      return res.redirect(303, back(item));
    }
    await audit(pool, req, 'site_item_deleted', null, { content_id: item.content_id, type: item.content_type, key: item.content_key, title: item.title });
    req.session.flash = { type: 'ok', text: `“${item.title}” was deleted.` };
    return res.redirect(303, `/admin/site?type=${item.content_type}`);
  });

  // Changing the web address of an item that has never been published.
  router.post('/admin/site/:id/address', editors, csrf.verify, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    const result = await site.renameKey(pool, item, String(req.body.address || ''));
    req.session.flash = result.error ? { type: 'err', text: result.error } : { type: 'ok', text: `Web address set to ${types.publicUrl(item.content_type, result.key)}.` };
    return res.redirect(303, back(item));
  });

  // ---- Preview: the real public page with this draft in place ----------------------------------
  router.get('/admin/site/:id/preview', viewers, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    const data = item.current;
    const siteData = await site.previewSite(pool, item, data);
    const label = item.status === 'draft' ? `Draft of “${item.title}”, not published yet`
      : item.has_draft ? `Unpublished changes to “${item.title}”` : `“${item.title}” as it is now`;
    const preview = { label, back: back(item) };
    res.set('Cache-Control', 'no-store');
    const t = item.content_type; const k = item.content_key;
    // Contact details show on every page; Accountability has them all (Organization Details and the footer).
    if (t === 'page') return ({ home: render.home, about: render.about, founders: render.founders }[k] || render.accountability)(res, siteData, preview);
    if (t === 'partner') return render.about(res, siteData, preview);
    if (t === 'pillar') return render.pillar(res, siteData, k, preview);
    if (t === 'result') return render.pillar(res, siteData, STATS.find((s) => s.id === k)?.pillar || 'education', preview);
    if (t === 'project') return render.project(res, siteData, k, { ...preview, project: { slug: k, data } });
    if (t === 'story') return (await render.story(res, siteData, k, preview)) || notFound(res);
    if (t === 'update') return (await render.newsItem(res, siteData, k, preview)) || notFound(res);
    return notFound(res);
  });

  // ---- History: every published version, compare any two, restore one into the draft ----------
  router.get('/admin/site/:id/history', viewers, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    const [list, projects] = await Promise.all([site.versions(pool, item.content_id), projectOptions()]);
    // Which version to show (?v=, a number or 'draft'), defaulting to the draft, else the newest.
    const nums = list.map((v) => v.version_num);
    const draftData = item.draft ? site.withDefaults(item.fields, item.draft) : null;
    const selected = req.query.v === 'draft' && draftData ? 'draft' : nums.includes(Number(req.query.v)) ? Number(req.query.v) : (draftData ? 'draft' : nums[0]);
    const dataOf = (v) => (v === 'draft' ? draftData : v === 'none' ? {} : site.withDefaults(item.fields, list.find((x) => x.version_num === v)?.data || {}));
    // Compare with: the version before it (default), the live version, or the current draft.
    const live = nums[0];
    const prevOf = (v) => (v === 'draft' ? live : nums.find((n) => n < v));
    let against = req.query.with === 'live' ? live : req.query.with === 'draft' && draftData ? 'draft' : prevOf(selected);
    if (against === selected) against = prevOf(selected);
    const rows = site.compare(item.fields, against == null ? {} : dataOf(against), dataOf(selected), { projects });
    res.render('admin/site-history', {
      page: 'admin', section: 'site', title: `History: ${item.title} | Site Content`, item, versions: list, selected, against,
      rows, changedCount: rows.filter((r) => r.changed).length, hasDraft: Boolean(draftData), live,
      canEdit: canEdit(req.user) && !item.withdrawn_at && !item.entry_withdrawn_at,
      selectedVersion: selected === 'draft' ? null : list.find((v) => v.version_num === selected),
    });
  });

  // Restoring an old version: it's copied into the draft (nothing goes live until published).
  router.post('/admin/site/:id/restore', editors, csrf.verify, async (req, res) => {
    const item = await loadItem(req, res);
    if (!item) return undefined;
    const version = Number(req.body.version);
    const done = Number.isInteger(version) && await site.restoreVersion(pool, item, version, req.user.user_id);
    if (done) await audit(pool, req, 'site_version_restored', null, { content_id: item.content_id, type: item.content_type, key: item.content_key, version });
    req.session.flash = done
      ? { type: 'ok', text: `Version ${version} copied into the draft. Check it, then publish to put it back on the site.` }
      : { type: 'err', text: 'That version could not be restored.' };
    return res.redirect(303, back(item));
  });

  return router;
};
