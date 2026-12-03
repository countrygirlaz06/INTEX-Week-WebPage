// Site Content: drafts, publishing, version history and the photo library behind /admin/site,
// plus the loader the public pages use to show what is published.
//
// The model (see db/schema.sql, "SITE MANAGEMENT"), borrowed from the CMSs staff may know:
//  - Contentful/Sanity: an item is Draft (never published), Live, Live with unpublished changes,
//    or Hidden. Each publish is a saved version; any two can be compared field by field.
//  - WordPress: restoring an old version never overwrites anything. It copies that version into the
//    draft, which still has to be published (and the version it replaced stays in history).
//  - Ghost's known gap (you can't save edits to a live post without publishing them) is avoided:
//    a live item keeps a separate draft until someone publishes it.
//  - Confluence: the unpublished state is always visible, and discarding it asks first.
const { withTransaction } = require('./db');
const { randomUUID } = require('node:crypto');
const photoStorage = require('./photoStorage');
const types = require('./siteTypes');
const content = require('../site-content');
const format = require('./format');

// Largest photo that can be uploaded to the library: 1.5 MB.
const MEDIA_MAX_BYTES = 1.5 * 1024 * 1024;
// The first bytes ("magic numbers") that start each allowed image format. The file's real type is
// read from these rather than trusting its name or what the browser says it is.
const MEDIA_TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// A reference to an uploaded library photo, e.g. "media:12".
const MEDIA_RE = /^media:([1-9]\d{0,17})$/;
// An email address with no characters that could break out of a mailto: link.
const EMAIL_RE = /^[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}$/i;

// Web addresses staff type (partner websites): only http and https, so a link can never run script.
function validUrl(value) {
  if (!/^https?:\/\//i.test(value)) return false;
  try { const u = new URL(value); return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname) && u.hostname.includes('.'); } catch { return false; }
}

// ---------------------------------------------------------------------------------------------
// Reading a form into clean values. Drafts accept half-finished work (only lengths and formats are
// checked); publishing additionally needs every required field (checkPublish).
// ---------------------------------------------------------------------------------------------
// Tidies typed text: normalises line endings and strips invisible control characters. With
// keepParagraphs, line breaks are kept (at most one blank line in a row); otherwise all
// whitespace becomes single spaces.
const cleanText = (v, keepParagraphs) => {
  let s = typeof v === 'string' ? v : '';
  s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  if (keepParagraphs) return s.split('\n').map((l) => l.replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.replace(/\s+/g, ' ').trim();
};

// True for a real YYYY-MM-DD date (one that looks right but doesn't exist, like 2026-02-31, is refused).
function validDate(value) {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// options: { projects: [[slug, name]], images: Set of allowed image values }
function readForm(fields, body, options = {}) {
  const values = {};
  const errors = {};
  for (const f of fields) {
    const raw = body[f.name];
    if (f.kind === 'text' || f.kind === 'paragraphs') {
      const v = cleanText(raw, f.kind === 'paragraphs');
      values[f.name] = v;
      if (f.max && v.length > f.max) errors[f.name] = `Keep this to ${f.max.toLocaleString('en-US')} characters (it has ${v.length.toLocaleString('en-US')}).`;
      else if (v && f.format === 'email' && !EMAIL_RE.test(v)) errors[f.name] = 'Enter an email address, like name@example.org.';
      else if (v && f.format === 'url' && !validUrl(v)) errors[f.name] = 'Enter a full web address starting with https:// (or http://).';
    } else if (f.kind === 'number') {
      const s = cleanText(raw).replace(/,/g, '');
      if (s === '') values[f.name] = null;
      else if (!/^\d{1,9}$/.test(s)) { values[f.name] = null; errors[f.name] = 'Enter a whole number, like 120.'; }
      else {
        values[f.name] = Number(s);
        if ((f.min != null && values[f.name] < f.min) || (f.max != null && values[f.name] > f.max)) {
          errors[f.name] = `Enter a number from ${f.min ?? 0} to ${Number(f.max).toLocaleString('en-US')}.`;
        }
      }
    } else if (f.kind === 'select') {
      const opts = f.optionsFrom === 'projects' ? [['', 'None'], ...(options.projects || [])] : f.options;
      const v = typeof raw === 'string' ? raw : '';
      values[f.name] = opts.some(([k]) => k === v) ? v : '';
      if (v && values[f.name] !== v) errors[f.name] = 'Choose one of the options.';
    } else if (f.kind === 'checkbox') {
      values[f.name] = raw === 'yes' || raw === 'on' || raw === true;
    } else if (f.kind === 'date') {
      const v = cleanText(raw);
      values[f.name] = validDate(v) ? v : '';
      if (v && !validDate(v)) errors[f.name] = 'Enter a real date.';
      else if (v && v > new Date().toISOString().slice(0, 10)) errors[f.name] = 'This date can’t be in the future.';
    } else if (f.kind === 'image') {
      const v = typeof raw === 'string' ? raw.trim() : '';
      const ok = !v || (options.images ? options.images.has(v) : (types.BUILT_IN_IMAGES.includes(v) || MEDIA_RE.test(v)));
      values[f.name] = ok ? v : '';
      if (!ok) errors[f.name] = 'That photo is no longer available. Choose another one.';
      const alt = cleanText(body[`${f.name}_alt`]);
      values[`${f.name}_alt`] = alt;
      if (alt.length > 250) errors[`${f.name}_alt`] = 'Keep the description to 250 characters.';
      if (f.adjust) {
        // framing: only kept when it parses, and dropped with the photo
        const fr = format.parseFrame(body[`${f.name}_frame`]);
        values[`${f.name}_frame`] = v && fr ? `c ${fr.x} ${fr.y} ${fr.zoom}` : '';
      }
    }
  }
  return { values, errors };
}

// The extra checks before publishing: every required field filled in (fields hidden by showIf
// are skipped). Returns { fieldName: message } for each problem; empty means OK to publish.
function checkPublish(type, fields, values) {
  const errors = {};
  for (const f of fields) {
    if (f.showIf && !Object.entries(f.showIf).every(([k, v]) => values[k] === v)) continue;
    const v = values[f.name];
    const empty = v == null || v === '' || v === false;
    if (f.required && empty && f.kind !== 'checkbox') errors[f.name] = f.kind === 'image' ? 'Choose a photo.' : `${f.label} is needed before publishing.`;
    if (f.kind === 'image' && v && !values[`${f.name}_alt`]) {
      errors[`${f.name}_alt`] = 'Describe the photo for people who can’t see it (e.g. “Two girls carrying water buckets”).';
    } else if (f.kind === 'image' && v && /\(add a description\)/i.test(values[`${f.name}_alt`])) {
      // Field photos arrive with a placeholder description; it must be replaced before going public (WCAG 1.1.1).
      errors[`${f.name}_alt`] = 'Replace “(add a description)” with what the photo shows.';
    }
  }
  if (type === 'story' && values.shows_children && !values.guardian_consent) {
    errors.guardian_consent = 'A story about a child needs a parent’s or guardian’s consent before it can be published.';
  }
  return errors;
}

// Fill in any field a stored version predates, so old versions still open in today's editor. Page fields
// added later start from their default (today's wording), which is also what the public page shows.
function withDefaults(fields, data = {}) {
  const out = { ...data };
  for (const f of fields) {
    if (!(f.name in out)) out[f.name] = 'default' in f ? f.default : f.kind === 'checkbox' ? false : f.kind === 'number' ? null : '';
    if (f.kind === 'image' && !(`${f.name}_alt` in out)) out[`${f.name}_alt`] = 'default' in f && out[f.name] === f.default ? f.altDefault || '' : '';
    if (f.adjust && !(`${f.name}_frame` in out)) out[`${f.name}_frame`] = '';
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Status shown to staff
// ---------------------------------------------------------------------------------------------
function itemState(row) {
  if (row.withdrawn_at || row.entry_withdrawn_at) return { key: 'withdrawn', label: 'Consent withdrawn', help: 'Off the public site for good.' };
  if (row.status === 'draft') return { key: 'draft', label: 'Draft', help: 'Not on the public site yet.' };
  if (row.status === 'hidden') return { key: 'hidden', label: 'Hidden', help: 'Taken off the public site.' };
  if (row.has_draft) return { key: 'changed', label: 'Unpublished changes', help: 'The site shows the last published version.' };
  return { key: 'live', label: 'Live', help: 'On the public site.' };
}

// ---------------------------------------------------------------------------------------------
// Making sure every fixed item (pages, programs, figures) and every project has a row, with
// today's content as version 1, so history starts from what was already on the site.
// ---------------------------------------------------------------------------------------------
async function ensureItems(pool) {
  const { rows: have } = await pool.query(`SELECT content_type, content_key, project_id FROM srca.site_content`);
  const known = new Set(have.map((r) => `${r.content_type}:${r.content_key}`));
  const knownProjects = new Set(have.filter((r) => r.project_id != null).map((r) => String(r.project_id)));
  const missing = types.fixedItems().filter((i) => !known.has(`${i.type}:${i.key}`));
  const { rows: projects } = await pool.query(
    `SELECT p.project_id, p.slug, p.name, p.kind, pl.pillar_key AS pillar, p.summary, p.body, p.image, p.image_alt,
            p.page_image, p.page_image_alt, p.started, p.employees, p.self_sustaining_pct, p.progress_note, p.sort_order, p.published
       FROM srca.projects p JOIN srca.pillars pl USING (pillar_id)`);
  const newProjects = projects.filter((p) => !knownProjects.has(String(p.project_id)) && !known.has(`project:${p.slug}`));
  if (!missing.length && !newProjects.length) return;
  await withTransaction(pool, async (client) => {
    const add = async (type, key, data, { projectId = null, status = 'live' } = {}) => {
      const { rows } = await client.query(
        `INSERT INTO srca.site_content (content_type, content_key, project_id, status, first_published_at)
         VALUES ($1, $2, $3, $4, now()) ON CONFLICT DO NOTHING RETURNING content_id`, [type, key, projectId, status]);
      if (rows[0]) {
        await client.query(`INSERT INTO srca.site_versions (content_id, version_num, data, note) VALUES ($1, 1, $2, 'Original website content')`,
          [rows[0].content_id, JSON.stringify(data)]);
      }
    };
    for (const i of missing) await add(i.type, i.key, i.data);
    for (const p of newProjects) {
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)) continue;
      await add('project', p.slug, projectData(p), { projectId: p.project_id, status: p.published ? 'live' : 'hidden' });
    }
  });
}

// A row from srca.projects in the shape of a Site Content project item.
const projectData = (p) => ({
  name: p.name, kind: p.kind, pillar: p.pillar, summary: p.summary, body: p.body,
  // The original project photos had no descriptions; the project name is a fair start that staff can improve.
  image: p.image, image_alt: p.image_alt || p.name, page_image: p.page_image || '', page_image_alt: p.page_image_alt || (p.page_image ? p.name : ''),
  started: p.started || '', employees: p.employees ?? null, self_sustaining_pct: p.self_sustaining_pct ?? null,
  progress_note: p.progress_note || '', sort_order: p.sort_order ?? 100,
});

// ---------------------------------------------------------------------------------------------
// Lists and single items
// ---------------------------------------------------------------------------------------------
// The base query for items: each item with its latest published version (the LATERAL join picks
// the highest version number), who published it and who last edited the draft, whether the story's
// consent was withdrawn, and how many versions it has. Callers add WHERE / ORDER BY.
const ITEM_SQL = `
  SELECT c.*, (c.draft IS NOT NULL) AS has_draft,
         lv.data AS live_data, lv.version_num AS live_version, lv.published_at, lv.published_by,
         concat_ws(' ', pub.first_name, pub.last_name) AS published_by_name,
         concat_ws(' ', dr.first_name, dr.last_name) AS draft_by_name,
         e.story_withdrawn_at AS entry_withdrawn_at,
         (SELECT count(*)::int FROM srca.site_versions v WHERE v.content_id = c.content_id) AS version_count
    FROM srca.site_content c
    LEFT JOIN LATERAL (SELECT data, version_num, published_at, published_by FROM srca.site_versions v
                        WHERE v.content_id = c.content_id ORDER BY version_num DESC LIMIT 1) lv ON true
    LEFT JOIN srca.users pub ON pub.user_id = lv.published_by
    LEFT JOIN srca.users dr ON dr.user_id = c.draft_by
    LEFT JOIN srca.field_entries e ON e.entry_id = c.source_entry_id`;

// Adds what the pages need to a raw item row: its field list, current values (the draft if there
// is one, otherwise the live version, with defaults filled in), title, state, public link,
// thumbnail, and who edited it last and when (draft or publish, whichever is newer).
function decorate(row) {
  const fields = types.fieldsFor(row.content_type, row.content_key);
  const current = withDefaults(fields, row.draft || row.live_data || {});
  const imageField = fields.find((f) => f.kind === 'image');
  return {
    ...row,
    fields,
    current,
    title: types.itemTitle(row.content_type, row.content_key, current),
    state: itemState(row),
    url: types.publicUrl(row.content_type, row.content_key, current),
    thumb: imageField ? current[imageField.name] : '',
    edited_at: row.draft_at && (!row.published_at || row.draft_at > row.published_at) ? row.draft_at : row.published_at,
    edited_by: row.draft_at && (!row.published_at || row.draft_at > row.published_at) ? row.draft_by_name : row.published_by_name,
  };
}

// The states the Site Content list can be filtered by.
const LIST_STATES = ['live', 'changed', 'draft', 'hidden', 'withdrawn'];

// The Site Content list: every item, filtered by type, state and search text, plus counts for
// the filter tabs. "waiting" means items with unpublished work (new drafts or changed live items).
async function listItems(pool, { type = '', state = '', q = '' } = {}) {
  const { rows } = await pool.query(`${ITEM_SQL} ORDER BY c.content_type, c.content_id`);
  // Sort position within a type: pages in their set order, projects and partners by their
  // "order on the page", stories and news newest first, everything else by id.
  const order = (r) => {
    if (r.content_type === 'page') return types.PAGES.findIndex((p) => p.key === r.content_key);
    if (r.content_type === 'project' || r.content_type === 'partner') return Number((r.draft || r.live_data || {}).sort_order ?? 100);
    if (r.content_type === 'story' || r.content_type === 'update') return -new Date(r.draft_at || r.published_at || r.created_at).getTime();
    return Number(r.content_id);
  };
  let items = rows.map(decorate);
  const counts = { all: items.length, waiting: items.filter((i) => ['changed', 'draft'].includes(i.state.key)).length };
  for (const t of types.TYPE_ORDER) counts[t] = items.filter((i) => i.content_type === t).length;
  if (type) items = items.filter((i) => i.content_type === type);
  if (state === 'waiting') items = items.filter((i) => ['changed', 'draft'].includes(i.state.key));
  else if (state) items = items.filter((i) => i.state.key === state);
  // Search looks in the title, web address name and every field's text.
  const needle = q.trim().toLowerCase();
  if (needle) items = items.filter((i) => `${i.title} ${i.content_key} ${JSON.stringify(i.current)}`.toLowerCase().includes(needle));
  items.sort((a, b) => types.TYPE_ORDER.indexOf(a.content_type) - types.TYPE_ORDER.indexOf(b.content_type) || order(a) - order(b));
  return { items, counts };
}

// One item by id, decorated, or null if not found.
async function getItem(pool, id) {
  const { rows } = await pool.query(`${ITEM_SQL} WHERE c.content_id = $1`, [id]);
  return rows[0] ? decorate(rows[0]) : null;
}

// An item's version history (every publish), for the history and compare views.
async function versions(pool, id) {
  const { rows } = await pool.query(
    `SELECT v.version_num, v.data, v.note, v.restored_from, v.published_at, concat_ws(' ', u.first_name, u.last_name) AS published_by_name
       FROM srca.site_versions v LEFT JOIN srca.users u ON u.user_id = v.published_by
      WHERE v.content_id = $1 ORDER BY v.version_num DESC`, [id]);
  return rows;
}

// Waiting-to-publish count for the Overview card.
async function waitingCount(pool) {
  try {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM srca.site_content WHERE draft IS NOT NULL AND withdrawn_at IS NULL`);
    return rows[0].n;
  } catch { return 0; }
}

// ---------------------------------------------------------------------------------------------
// Changing things. Every write that a reader could see goes through publish(), in one transaction.
// ---------------------------------------------------------------------------------------------

// Save the draft only if nobody else saved since this person loaded it (rev). Returns the new rev,
// or { conflict } naming who saved in between. `values` null clears the draft (the edits matched
// the live version again).
async function saveDraft(pool, id, values, rev, userId) {
  const { rows } = await pool.query(
    `UPDATE srca.site_content SET draft = $2, draft_rev = draft_rev + 1, draft_by = CASE WHEN $2::jsonb IS NULL THEN NULL ELSE $4::bigint END,
            draft_at = CASE WHEN $2::jsonb IS NULL THEN NULL ELSE now() END
      WHERE content_id = $1 AND draft_rev = $3 RETURNING draft_rev, draft_at`, [id, values == null ? null : JSON.stringify(values), rev, userId]);
  if (rows[0]) return { rev: rows[0].draft_rev, at: rows[0].draft_at };
  const { rows: cur } = await pool.query(
    `SELECT c.draft_rev, c.draft_at, concat_ws(' ', u.first_name, u.last_name) AS by FROM srca.site_content c
       LEFT JOIN srca.users u ON u.user_id = c.draft_by WHERE c.content_id = $1`, [id]);
  return cur[0] ? { conflict: cur[0] } : { missing: true };
}

// Publish `values` as the next version. Projects also update the srca.projects row the public
// pages and the field app read.
async function publish(pool, item, input, { note = '', userId, rev }) {
  const { __restored_from: restoredFrom = null, ...values } = input;
  const result = await withTransaction(pool, async (client) => {
    const { rows: lock } = await client.query(`SELECT draft_rev, status, withdrawn_at FROM srca.site_content WHERE content_id = $1 FOR UPDATE`, [item.content_id]);
    if (!lock[0]) return { missing: true };
    if (rev != null && lock[0].draft_rev !== rev) return { conflict: true };
    if (lock[0].withdrawn_at) return { withdrawn: true };
    const { rows: [{ next }] } = await client.query(
      `SELECT COALESCE(max(version_num), 0) + 1 AS next FROM srca.site_versions WHERE content_id = $1`, [item.content_id]);
    let projectId = item.project_id;
    if (item.content_type === 'project') projectId = await writeProject(client, item, values, projectId);
    await client.query(
      `INSERT INTO srca.site_versions (content_id, version_num, data, note, published_by, restored_from)
       VALUES ($1, $2, $3, NULLIF($4, ''), $5, $6)`,
      [item.content_id, next, JSON.stringify(values), note.slice(0, 200), userId, Number.isInteger(restoredFrom) ? restoredFrom : null]);
    await client.query(
      `UPDATE srca.site_content SET status = 'live', draft = NULL, draft_rev = draft_rev + 1, draft_by = NULL, draft_at = NULL,
              first_published_at = COALESCE(first_published_at, now()), project_id = $2
        WHERE content_id = $1`, [item.content_id, projectId]);
    return { version: next };
  });
  invalidate(); // after COMMIT, so the public cache can't refill with the old version
  return result;
}

// Publishing a project also writes it to srca.projects (which the public pages and field app read).
// Updates the existing row, or inserts a new one for a first publish. Returns the project id.
async function writeProject(client, item, v, projectId) {
  const cols = [v.name, v.kind, v.pillar, v.summary, v.body, v.image, v.image_alt || null, v.page_image || null,
    v.page_image_alt || null, v.started || null, v.employees, v.self_sustaining_pct, v.progress_note || null, v.sort_order ?? 100];
  if (projectId) {
    await client.query(
      `UPDATE srca.projects SET name = $2, kind = $3, pillar_id = (SELECT pillar_id FROM srca.pillars WHERE pillar_key = $4),
              summary = $5, body = $6, image = $7, image_alt = $8, page_image = $9, page_image_alt = $10, started = $11,
              employees = $12, self_sustaining_pct = $13, progress_note = $14, sort_order = $15, published = TRUE
        WHERE project_id = $1`, [projectId, ...cols]);
    return projectId;
  }
  const { rows } = await client.query(
    `INSERT INTO srca.projects (slug, name, kind, pillar_id, summary, body, image, image_alt, page_image, page_image_alt,
            started, employees, self_sustaining_pct, progress_note, sort_order, published)
     VALUES ($1, $2, $3, (SELECT pillar_id FROM srca.pillars WHERE pillar_key = $4), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, TRUE)
     RETURNING project_id`, [item.content_key, ...cols]);
  return rows[0].project_id;
}

// Hides a live item from the public site, or shows it again. Never-published drafts and
// withdrawn stories can't be changed this way. Returns true if something changed.
async function setHidden(pool, item, hidden) {
  const changed = await withTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE srca.site_content SET status = $2 WHERE content_id = $1 AND status <> 'draft' AND withdrawn_at IS NULL`,
      [item.content_id, hidden ? 'hidden' : 'live']);
    if (rowCount && item.project_id) await client.query(`UPDATE srca.projects SET published = $2 WHERE project_id = $1`, [item.project_id, !hidden]);
    return rowCount > 0;
  });
  invalidate();
  return changed;
}

// Throws away unpublished changes to a live item, going back to what's published. (A never-published
// item has nothing to go back to, so it's left alone; delete it instead.) draft_rev goes up so any
// editor still open on the old draft can tell it changed.
async function discardDraft(pool, id) {
  const { rowCount } = await pool.query(
    `UPDATE srca.site_content SET draft = NULL, draft_rev = draft_rev + 1, draft_by = NULL, draft_at = NULL
      WHERE content_id = $1 AND draft IS NOT NULL AND status <> 'draft'`, [id]);
  return rowCount > 0;
}

// Copy an old version into the draft. Nothing changes on the public site until it's published.
async function restoreVersion(pool, item, versionNum, userId) {
  const { rows } = await pool.query(`SELECT data FROM srca.site_versions WHERE content_id = $1 AND version_num = $2`, [item.content_id, versionNum]);
  if (!rows[0]) return null;
  const data = { ...withDefaults(item.fields, rows[0].data), __restored_from: versionNum };
  const { rows: saved } = await pool.query(
    `UPDATE srca.site_content SET draft = $2, draft_rev = draft_rev + 1, draft_by = $3, draft_at = now()
      WHERE content_id = $1 AND withdrawn_at IS NULL RETURNING draft_rev`, [item.content_id, JSON.stringify(data), userId]);
  return saved[0] ? versionNum : null;
}

// A web address name for a new item that isn't taken yet: "my-story", or "my-story-2",
// "my-story-3", ... if it is. Projects are also checked against srca.projects.
async function uniqueKey(pool, type, base) {
  const root = types.slugify(base) || type;
  const { rows } = await pool.query(
    `SELECT content_key FROM srca.site_content WHERE content_type = $1 AND (content_key = $2 OR content_key LIKE $2 || '-%')
     UNION SELECT slug FROM srca.projects WHERE $1 = 'project' AND (slug = $2 OR slug LIKE $2 || '-%')`, [type, root]);
  const taken = new Set(rows.map((r) => r.content_key));
  if (!taken.has(root)) return root;
  for (let n = 2; ; n += 1) if (!taken.has(`${root}-${n}`)) return `${root}-${n}`;
}

// Creates a new item as a draft (not on the public site yet) and returns its id. sourceEntryId
// links a story to the field entry it came from.
async function createItem(pool, type, draft, { userId, sourceEntryId = null, key } = {}) {
  const contentKey = key || await uniqueKey(pool, type, draft.title || draft.name || type);
  const { rows } = await pool.query(
    `INSERT INTO srca.site_content (content_type, content_key, status, draft, draft_rev, draft_by, draft_at, created_by, source_entry_id)
     VALUES ($1, $2, 'draft', $3, 1, $4, now(), $4, $5) RETURNING content_id`,
    [type, contentKey, JSON.stringify(draft), userId, sourceEntryId]);
  return rows[0].content_id;
}

// Change the web address of something that has never been published (afterwards it's fixed, so
// shared links keep working).
async function renameKey(pool, item, wanted) {
  const slug = types.slugify(wanted);
  if (!slug) return { error: 'Use letters and numbers for the web address.' };
  if (item.status !== 'draft') return { error: 'The web address can’t change after publishing, so shared links keep working.' };
  if (slug === item.content_key) return { key: slug };
  const taken = await pool.query(
    `SELECT 1 FROM srca.site_content WHERE content_type = $1 AND content_key = $2
     UNION SELECT 1 FROM srca.projects WHERE $1 = 'project' AND slug = $2`, [item.content_type, slug]);
  if (taken.rowCount) return { error: 'Another item already uses that web address.' };
  await pool.query(`UPDATE srca.site_content SET content_key = $2 WHERE content_id = $1 AND status = 'draft'`, [item.content_id, slug]);
  return { key: slug };
}

// Deletes a story, news post or partner, but only one that isn't live (a draft, hidden, or
// withdrawn). Pages, programs, figures and projects can't be deleted. Returns true if deleted.
async function deleteItem(pool, item) {
  const { rowCount } = await pool.query(
    `DELETE FROM srca.site_content WHERE content_id = $1 AND content_type IN ('story', 'update', 'partner') AND (status = 'draft' OR status = 'hidden' OR withdrawn_at IS NOT NULL)`,
    [item.content_id]);
  invalidate();
  return rowCount > 0;
}

// Consent withdrawn: the story comes off the site at once and can't be published again.
async function withdrawStory(pool, item) {
  const { rowCount } = await pool.query(
    `UPDATE srca.site_content SET withdrawn_at = now(), status = CASE WHEN status = 'live' THEN 'hidden' ELSE status END
      WHERE content_id = $1 AND content_type = 'story' AND withdrawn_at IS NULL`, [item.content_id]);
  invalidate();
  return rowCount > 0;
}

// ---------------------------------------------------------------------------------------------
// Comparing versions: field by field, words added and removed (like WordPress's revisions screen).
// ---------------------------------------------------------------------------------------------
function wordDiff(a, b) {
  const A = String(a ?? '').match(/\s+|[^\s]+/g) || [];
  const B = String(b ?? '').match(/\s+|[^\s]+/g) || [];
  if (A.length * B.length > 4_000_000) return [{ op: 'del', text: A.join('') }, { op: 'ins', text: B.join('') }];
  const m = A.length; const n = B.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) for (let j = n - 1; j >= 0; j -= 1) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  const push = (op, text) => { if (out.length && out[out.length - 1].op === op) out[out.length - 1].text += text; else out.push({ op, text }); };
  let i = 0; let j = 0;
  while (i < m && j < n) {
    if (A[i] === B[j]) { push('eq', A[i]); i += 1; j += 1; } else if (dp[i + 1][j] >= dp[i][j + 1]) { push('del', A[i]); i += 1; } else { push('ins', B[j]); j += 1; }
  }
  while (i < m) { push('del', A[i]); i += 1; }
  while (j < n) { push('ins', B[j]); j += 1; }
  return out;
}

// [{ field, label, changed, kind, before, after, parts }] for every field (and photo description).
function compare(fields, before = {}, after = {}, { projects = [] } = {}) {
  const show = (f, v) => {
    if (f.kind === 'checkbox') return v ? 'Yes' : 'No';
    if (f.kind === 'frame') {
      const fr = format.parseFrame(v);
      if (!fr) return 'Fills the card, centred';
      const dir = (n, plus, minus) => (n ? `${Math.abs(n)}% ${n > 0 ? plus : minus}` : '');
      const moved = [dir(fr.x, 'right', 'left'), dir(fr.y, 'down', 'up')].filter(Boolean).join(', ');
      return `Zoom ${fr.zoom}%${moved ? `, moved ${moved}` : ''}`;
    }
    if (f.kind === 'select') {
      const opts = f.optionsFrom === 'projects' ? [['', 'None'], ...projects] : f.options;
      return (opts.find(([k]) => k === (v ?? '')) || [null, v ?? ''])[1];
    }
    return v == null ? '' : String(v);
  };
  const rows = [];
  for (const f of fields) {
    const pairs = [[f, f.name, f.label]];
    if (f.kind === 'image') pairs.push([{ kind: 'text' }, `${f.name}_alt`, `${f.label}: description`]);
    if (f.adjust) pairs.push([{ kind: 'frame' }, `${f.name}_frame`, `${f.label}: framing`]);
    for (const [def, name, label] of pairs) {
      const b = show(def, before[name]); const a = show(def, after[name]);
      const changed = b !== a;
      rows.push({ field: name, label, kind: def.kind, before: before[name], after: after[name], changed,
        parts: changed && (def.kind === 'text' || def.kind === 'paragraphs') ? wordDiff(b, a) : null, beforeText: b, afterText: a });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Photo library
// ---------------------------------------------------------------------------------------------
function sniffType(buf) {
  for (const [mime, magic] of Object.entries(MEDIA_TYPES)) {
    if (buf.length > 12 && magic.every((b, i) => buf[i] === b)) {
      if (mime === 'image/webp' && buf.toString('ascii', 8, 12) !== 'WEBP') continue;
      return mime;
    }
  }
  return null;
}

// Reads and checks the photo upload form: a description (alt text) is always required; if people
// can be recognised, who consented and when is required too, and photos of children also need a
// parent's or guardian's consent. Returns { values, errors }.
function readMediaForm(body) {
  const errors = {};
  const alt = cleanText(body.alt_text);
  const showsPeople = body.shows_people === 'yes';
  const values = {
    alt_text: alt, shows_people: showsPeople, consent_by: showsPeople ? cleanText(body.consent_by) : '',
    consent_on: showsPeople ? cleanText(body.consent_on) : '',
    shows_children: showsPeople && body.shows_children === 'yes', guardian_consent: showsPeople && body.guardian_consent === 'yes',
    width: /^\d{1,5}$/.test(String(body.width || '')) ? Number(body.width) : null,
    height: /^\d{1,5}$/.test(String(body.height || '')) ? Number(body.height) : null,
  };
  if (!alt) errors.alt_text = 'Describe the photo for people who can’t see it.';
  else if (alt.length > 250) errors.alt_text = 'Keep the description to 250 characters.';
  if (!['yes', 'no'].includes(body.shows_people)) errors.shows_people = 'Say whether people can be recognised in the photo.';
  if (showsPeople) {
    if (!values.consent_by) errors.consent_by = 'Who agreed to this photo being used?';
    else if (values.consent_by.length > 100) errors.consent_by = 'Keep this to 100 characters.';
    if (!validDate(values.consent_on)) errors.consent_on = 'Enter the date consent was given.';
    else if (values.consent_on > new Date().toISOString().slice(0, 10)) errors.consent_on = 'This date can’t be in the future.';
    if (values.shows_children && !values.guardian_consent) errors.guardian_consent = 'Photos of children need a parent’s or guardian’s consent.';
  }
  return { values, errors };
}

// Stores a photo's bytes: in S3 when photo storage is on (the database row and the upload
// happen in one transaction, so a failed upload leaves no row), otherwise in the database.
async function storeMedia(pool, bytes, mime, insert) {
  if (!photoStorage.writesEnabled()) return insert(pool, bytes, null);
  const key = photoStorage.photoKey('site', randomUUID(), bytes);
  return withTransaction(pool, async (client) => {
    const result = await insert(client, null, key);
    await photoStorage.writeObject(key, bytes, mime);
    return result;
  });
}

// Saves an uploaded photo with its details from readMediaForm. The file goes to S3 when photo
// storage is set up (lib/photoStorage), otherwise into the database. Returns { id } or { error }
// if there's no file, it's too big, or not an image.
async function addMedia(pool, file, values, userId) {
  if (!file || !file.buffer?.length) return { error: 'Choose a photo to upload.' };
  if (file.buffer.length > MEDIA_MAX_BYTES) return { error: 'That photo is too large. Photos up to 1.5 MB can be uploaded.' };
  const mime = sniffType(file.buffer);
  if (!mime) return { error: 'Upload a JPEG, PNG or WebP photo.' };
  const name = cleanText(file.originalname || 'photo').slice(0, 160) || 'photo';
  const { rows } = await storeMedia(pool, file.buffer, mime, (db, bytes, key) => db.query(
    `INSERT INTO srca.site_media (file_name, mime_type, bytes, byte_size, width, height, alt_text, shows_people, consent_by,
            consent_on, shows_children, guardian_consent, uploaded_by, s3_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULLIF($9, ''), NULLIF($10, '')::date, $11, $12, $13, $14) RETURNING media_id`,
    [name, mime, bytes, file.buffer.length, values.width, values.height, values.alt_text, values.shows_people,
      values.consent_by, values.consent_on, values.shows_children, values.guardian_consent, userId, key]));
  return { id: rows[0].media_id };
}

// Photos in the library with where each one is used (live or draft), newest first.
async function listMedia(pool, { includeWithdrawn = true } = {}) {
  const { rows } = await pool.query(
    `SELECT m.media_id, m.file_name, m.mime_type, m.byte_size, m.width, m.height, m.alt_text, m.shows_people, m.consent_by,
            m.consent_on, m.shows_children, m.guardian_consent, m.uploaded_at, m.source_photo_id,
            COALESCE(m.withdrawn_at, fp.withdrawn_at) AS withdrawn_at, concat_ws(' ', u.first_name, u.last_name) AS uploaded_by_name
       FROM srca.site_media m
       LEFT JOIN srca.users u ON u.user_id = m.uploaded_by
       LEFT JOIN srca.field_photos fp ON fp.photo_id = m.source_photo_id
      ${includeWithdrawn ? '' : 'WHERE m.withdrawn_at IS NULL AND fp.withdrawn_at IS NULL'}
      ORDER BY m.uploaded_at DESC, m.media_id DESC`);
  if (!rows.length) return rows;
  // Find items whose draft or live version mentions any "media:N", then match each photo to them.
  const { rows: uses } = await pool.query(
    `SELECT c.content_id, c.content_type, c.content_key, c.draft, lv.data
       FROM srca.site_content c
       LEFT JOIN LATERAL (SELECT data FROM srca.site_versions v WHERE v.content_id = c.content_id ORDER BY version_num DESC LIMIT 1) lv ON true
      WHERE c.draft::text LIKE '%"media:%' OR lv.data::text LIKE '%"media:%'`);
  for (const m of rows) {
    const ref = `"media:${m.media_id}"`;
    m.used_in = uses.filter((u) => JSON.stringify(u.draft || {}).includes(ref) || JSON.stringify(u.data || {}).includes(ref))
      .map((u) => ({ id: u.content_id, title: types.itemTitle(u.content_type, u.content_key, u.draft || u.data || {}), type: u.content_type }));
  }
  return rows;
}

// One photo's file for /media/:id, or null if it doesn't exist or its consent was withdrawn
// (either in the library or on the field photo it was copied from).
async function mediaFile(pool, id) {
  const { rows } = await pool.query(
    `SELECT m.mime_type, m.s3_key, m.bytes, m.uploaded_at FROM srca.site_media m
       LEFT JOIN srca.field_photos fp ON fp.photo_id = m.source_photo_id
      WHERE m.media_id = $1 AND m.withdrawn_at IS NULL AND fp.withdrawn_at IS NULL`, [id]);
  const row = rows[0];
  if (!row) return null;
  const bytes = await photoStorage.savedBytes(row);
  return bytes ? { mime_type: row.mime_type, uploaded_at: row.uploaded_at, bytes } : null;
}

// Consent withdrawn for a photo: it stops being served everywhere straight away.
async function withdrawMedia(pool, id) {
  const { rowCount } = await pool.query(`UPDATE srca.site_media SET withdrawn_at = now() WHERE media_id = $1 AND withdrawn_at IS NULL`, [id]);
  invalidate();
  return rowCount > 0;
}

// Photos from field entries that staff can put on the site: consent not withdrawn, available, not
// from a rejected entry, small enough for the library, and not already copied into it (those show as library photos).
async function fieldPhotoChoices(pool) {
  const { rows } = await pool.query(
    `SELECT f.photo_id, f.file_name, f.consent_by, f.shows_children, e.entry_date, e.entry_type, e.status, p.name AS project
       FROM srca.field_photos f
       JOIN srca.field_entries e USING (entry_id)
       JOIN srca.projects p USING (project_id)
      WHERE f.withdrawn_at IS NULL AND COALESCE(f.s3_byte_size, octet_length(f.bytes)) <= $1 AND e.status <> 'Rejected'
        AND NOT EXISTS (SELECT 1 FROM srca.site_media m WHERE m.source_photo_id = f.photo_id AND m.withdrawn_at IS NULL)
      ORDER BY e.entry_date DESC, f.photo_id DESC LIMIT 200`, [MEDIA_MAX_BYTES]);
  return rows;
}

// Copy a field photo into the photo library, carrying its consent record (who agreed, when, children and guardian).
// Picking one in the editor sends "field:N"; this turns it into "media:N". Safe to repeat: a photo already copied
// (and not withdrawn) returns the same library photo. Withdrawing the field photo's consent later hides the copy too.
async function importFieldPhoto(pool, photoId, { userId, alt } = {}) {
  const existing = await pool.query(
    `SELECT media_id FROM srca.site_media WHERE source_photo_id = $1 AND withdrawn_at IS NULL ORDER BY media_id LIMIT 1`, [photoId]);
  if (existing.rows[0]) return existing.rows[0].media_id;
  const { rows } = await pool.query(
    `SELECT f.photo_id, f.s3_key, f.bytes, f.consent_by, f.consent_at, f.shows_children, f.guardian_consent, f.entry_id
       FROM srca.field_photos f JOIN srca.field_entries e USING (entry_id)
      WHERE f.photo_id = $1 AND f.withdrawn_at IS NULL AND (f.s3_key IS NOT NULL OR f.bytes IS NOT NULL) AND e.status <> 'Rejected'`, [photoId]);
  const photo = rows[0];
  const buf = await photoStorage.savedBytes(photo);
  if (!buf || buf.length > MEDIA_MAX_BYTES || sniffType(buf) !== 'image/jpeg') return null;
  const description = cleanText(alt).slice(0, 250) || 'Photo from a field entry (add a description)';
  const { rows: m } = await storeMedia(pool, buf, 'image/jpeg', (db, bytes, key) => db.query(
    `INSERT INTO srca.site_media (file_name, mime_type, bytes, byte_size, alt_text, shows_people, consent_by, consent_on,
            shows_children, guardian_consent, source_photo_id, uploaded_by, s3_key)
     VALUES ($1, 'image/jpeg', $2, $3, $4, TRUE, $5, $6::date, $7, $8, $9, $10, $11) RETURNING media_id`,
    [`field-entry-${photo.entry_id}-photo-${photo.photo_id}.jpg`, bytes, buf.length, description, photo.consent_by,
      new Date(photo.consent_at).toISOString().slice(0, 10), photo.shows_children, photo.guardian_consent, photo.photo_id, userId || null, key]));
  return m[0].media_id;
}

// Values the image fields may use right now: built-in photos, library photos not withdrawn, and field photos
// (a picked field photo is copied into the library when the draft is saved; see importFieldPhoto).
async function imageChoices(pool) {
  const [media, field] = await Promise.all([listMedia(pool, { includeWithdrawn: false }), fieldPhotoChoices(pool)]);
  return {
    media,
    field,
    builtIn: types.BUILT_IN_IMAGES,
    allowed: new Set([...types.BUILT_IN_IMAGES, ...media.map((m) => `media:${m.media_id}`)]),
  };
}

// ---------------------------------------------------------------------------------------------
// Stories started from an approved field story (keeps its consent; copies its first usable photo
// into the library so the public site can show it).
// ---------------------------------------------------------------------------------------------
async function fieldStories(pool) {
  const { rows } = await pool.query(
    `SELECT e.entry_id, e.entry_date, e.story, e.story_consent_by, p.name AS project, concat_ws(' ', u.first_name, u.last_name) AS recorded_by,
            (SELECT count(*)::int FROM srca.field_photos f WHERE f.entry_id = e.entry_id AND f.withdrawn_at IS NULL) AS photos
       FROM srca.field_entries e JOIN srca.projects p USING (project_id) LEFT JOIN srca.users u ON u.user_id = e.recorded_by
      WHERE e.entry_type = 'story' AND e.status = 'Approved' AND e.story_withdrawn_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM srca.site_content c WHERE c.source_entry_id = e.entry_id)
      ORDER BY e.entry_date DESC, e.entry_id DESC LIMIT 50`);
  return rows;
}

// Starts a Site Content story draft from an approved field story: the story text, consent details,
// project and pillar are copied in, and its first photo is copied to the library. Staff then add a
// title and summary and publish. If a draft was already made from this entry, returns that one
// ({ existed: true }). Returns null if the entry isn't an approved story with consent in place.
async function storyFromEntry(pool, entryId, userId) {
  const { rows } = await pool.query(
    `SELECT e.entry_id, e.story, e.story_consent_by, e.story_consent_at, p.slug, pl.pillar_key
       FROM srca.field_entries e JOIN srca.projects p USING (project_id) JOIN srca.pillars pl ON pl.pillar_id = p.pillar_id
      WHERE e.entry_id = $1 AND e.entry_type = 'story' AND e.status = 'Approved' AND e.story_withdrawn_at IS NULL`, [entryId]);
  const e = rows[0];
  if (!e) return null;
  const existing = await pool.query(`SELECT content_id FROM srca.site_content WHERE source_entry_id = $1`, [entryId]);
  if (existing.rows[0]) return { id: existing.rows[0].content_id, existed: true };
  const draft = {
    title: '', summary: '', body: e.story, person_name: '', photo: '', photo_alt: '',
    pillar: e.pillar_key, project: e.slug, consent_by: e.story_consent_by,
    consent_on: new Date(e.story_consent_at).toISOString().slice(0, 10), shows_children: false, guardian_consent: false,
  };
  const { rows: photos } = await pool.query(
    `SELECT photo_id, shows_children, guardian_consent FROM srca.field_photos
      WHERE entry_id = $1 AND withdrawn_at IS NULL AND bytes IS NOT NULL ORDER BY photo_num LIMIT 1`, [entryId]);
  const photo = photos[0];
  const mediaId = photo && await importFieldPhoto(pool, photo.photo_id, { userId, alt: 'Photo from a field story (add a description)' });
  if (mediaId) {
    draft.photo = `media:${mediaId}`;
    draft.shows_children = photo.shows_children;
    draft.guardian_consent = photo.guardian_consent;
  }
  const id = await createItem(pool, 'story', draft, { userId, sourceEntryId: entryId, key: await uniqueKey(pool, 'story', `story-${entryId}`) });
  return { id };
}

// ---------------------------------------------------------------------------------------------
// What the public site shows. Cached for a few seconds; publishing clears the cache.
// ---------------------------------------------------------------------------------------------
let cache = null;
let cacheAt = 0;
const CACHE_MS = 15_000; // keep the published site in memory for 15 seconds
// Empties the cache so the next page load reads the database again (called after every change).
function invalidate() { cache = null; }

// Everything currently published, ready for the public pages (see buildSite). Without a database,
// or if loading fails, the built-in wording is used. Items whose story consent was withdrawn are
// left out, and photos that were withdrawn are removed.
async function publishedSite(pool) {
  if (!pool) return emptySite();
  if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
  try {
    const [{ rows }, { rows: gone }] = await Promise.all([
      pool.query(
        `SELECT c.content_type, c.content_key, c.first_published_at, lv.data, lv.published_at
           FROM srca.site_content c
           JOIN LATERAL (SELECT data, published_at FROM srca.site_versions v WHERE v.content_id = c.content_id ORDER BY version_num DESC LIMIT 1) lv ON true
           LEFT JOIN srca.field_entries e ON e.entry_id = c.source_entry_id
          WHERE c.status = 'live' AND c.withdrawn_at IS NULL AND e.story_withdrawn_at IS NULL
            AND c.content_type IN ('page', 'pillar', 'result', 'story', 'update', 'partner')`),
      pool.query(`SELECT m.media_id FROM srca.site_media m LEFT JOIN srca.field_photos fp ON fp.photo_id = m.source_photo_id
                   WHERE m.withdrawn_at IS NOT NULL OR fp.withdrawn_at IS NOT NULL`),
    ]);
    cache = buildSite(rows, new Set(gone.map((g) => `media:${g.media_id}`)));
    cacheAt = Date.now();
    return cache;
  } catch (error) {
    if (error.code !== '42P01') console.error('Could not load site content', error.code || error.name);
    return emptySite(); // tables not created yet, or the database is down: show the built-in wording
  }
}

// The site with nothing published: every page uses its built-in wording.
function emptySite() { return buildSite([], new Set()); }

// rows: [{ content_type, content_key, data, first_published_at, published_at }]
function buildSite(rows, withdrawnMedia, preview = null) {
  const list = preview ? [...rows.filter((r) => !(r.content_type === preview.type && r.content_key === preview.key)), preview.row] : rows;
  const clearGone = (data) => {
    const out = { ...data };
    for (const [k, v] of Object.entries(out)) if (typeof v === 'string' && withdrawnMedia.has(v)) { out[k] = ''; out[`${k}_alt`] = ''; if (`${k}_frame` in out) out[`${k}_frame`] = ''; }
    return out;
  };
  const site = { pages: {}, pillars: {}, results: {}, stories: [], updates: [], partners: [] };
  for (const p of types.PAGES) site.pages[p.key] = withDefaults(p.fields, types.fixedItems().find((i) => i.type === 'page' && i.key === p.key).data);
  for (const r of list) {
    const data = clearGone(r.data || {});
    if (r.content_type === 'page' && site.pages[r.content_key]) site.pages[r.content_key] = { ...site.pages[r.content_key], ...data };
    else if (r.content_type === 'pillar') site.pillars[r.content_key] = data;
    else if (r.content_type === 'result') site.results[r.content_key] = data;
    else if (r.content_type === 'story' || r.content_type === 'update') {
      (r.content_type === 'story' ? site.stories : site.updates).push({ ...data, slug: r.content_key, published: r.first_published_at || r.published_at, updated: r.published_at });
    } else if (r.content_type === 'partner' && data.name) {
      site.partners.push({ ...data, slug: r.content_key, website: data.website && validUrl(data.website) ? data.website : '' });
    }
  }
  site.partners.sort((a, b) => Number(a.sort_order ?? 100) - Number(b.sort_order ?? 100) || String(a.name).localeCompare(String(b.name)));
  const newest = (a, b) => new Date(b.published) - new Date(a.published);
  site.stories.sort(newest);
  site.updates.sort(newest);
  return site;
}

// The organization and contact details every page shows (footer, Accountability, Privacy, Inquiry,
// emails), from the published "Contact & organization details" page. Same shape as site-content.js
// `org` and `contact`, which stay the fallback for anything left empty.
function orgDetails(site) {
  const d = site?.pages?.contact || {};
  const pick = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
  const optional = (v, fallback) => (typeof v === 'string' ? v.trim() : fallback);
  const address = [pick(d.office_line1, content.org.address[0]), pick(d.office_line2, content.org.address[1]), pick(d.mailing_line1, content.org.address[2])];
  const phones = pick(d.phones, content.org.phones);
  const org = {
    ...content.org,
    address,
    mailing: [address[2], pick(d.mailing_line2, content.org.address[1])],
    phones,
    phoneList: phones.split(/\s+or\s+|\s*[,;/]\s*/i).map((p) => p.trim()).filter(Boolean),
    email: pick(d.org_email, content.org.email),
    legal: pick(d.legal, content.org.legal),
    registration: pick(d.registration, 'Charitable Trust Act, CT 134 of 2026'),
  };
  const contact = {
    name: optional(d.contact_name, content.contact.name),
    role: optional(d.contact_role, content.contact.role),
    email: pick(d.contact_email, content.contact.email),
    responseTime: optional(d.response_time, content.contact.responseTime),
  };
  return { org, contact };
}

// The site as it would look with one item's draft published (for Preview).
async function previewSite(pool, item, data) {
  const { rows: gone } = await pool.query(`SELECT m.media_id FROM srca.site_media m LEFT JOIN srca.field_photos fp ON fp.photo_id = m.source_photo_id
                                            WHERE m.withdrawn_at IS NOT NULL OR fp.withdrawn_at IS NOT NULL`);
  const { rows } = await pool.query(
    `SELECT c.content_type, c.content_key, c.first_published_at, lv.data, lv.published_at
       FROM srca.site_content c
       JOIN LATERAL (SELECT data, published_at FROM srca.site_versions v WHERE v.content_id = c.content_id ORDER BY version_num DESC LIMIT 1) lv ON true
       LEFT JOIN srca.field_entries e ON e.entry_id = c.source_entry_id
      WHERE c.status = 'live' AND c.withdrawn_at IS NULL AND e.story_withdrawn_at IS NULL
        AND c.content_type IN ('page', 'pillar', 'result', 'story', 'update', 'partner')`);
  return buildSite(rows, new Set(gone.map((g) => `media:${g.media_id}`)), {
    type: item.content_type, key: item.content_key,
    row: { content_type: item.content_type, content_key: item.content_key, data, first_published_at: item.first_published_at || new Date(), published_at: new Date() },
  });
}

module.exports = {
  readForm, checkPublish, withDefaults, itemState, ensureItems, listItems, getItem, versions, waitingCount,
  saveDraft, publish, setHidden, discardDraft, restoreVersion, createItem, renameKey, deleteItem, withdrawStory,
  compare, wordDiff, readMediaForm, addMedia, listMedia, mediaFile, withdrawMedia, imageChoices, fieldPhotoChoices, importFieldPhoto,
  fieldStories, storyFromEntry, publishedSite, previewSite, invalidate, orgDetails, validUrl, projectData, LIST_STATES, MEDIA_MAX_BYTES,
};
