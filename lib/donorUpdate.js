// Donor update drafts from field data (brief: turn approved field entries and stories for a period
// into a draft donor update; every figure links back to its source entry).
// The server computes every figure here, from APPROVED entries on published projects whose story
// consent hasn't been withdrawn. The AI only sees these figures (by id), project names/pillars and
// consented story text, never names of who consented, GPS, photos or staff details. Its draft
// cites figures as [F1]; renderDraft() swaps in the server's own numbers and source links.
const { REF_RE } = require('./adminAi');

const MAX_DAYS = 366;
const MAX_STORIES = 8;
const STORY_CHARS = 1200;
const MAX_ENTRIES = 3000;

const isoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const solomonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Date range from the form. Defaults to the last full calendar month.
function readRange(source = {}) {
  const from = String(source.from || ''), to = String(source.to || '');
  if (!from && !to) {
    const [y, m] = solomonToday().split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 2, 1)), end = new Date(Date.UTC(y, m - 1, 0));
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10), chosen: false };
  }
  if (!isoDate(from) || !isoDate(to)) return { from, to, error: 'Enter a start and end date.' };
  if (from > to) return { from, to, error: 'The start date must be on or before the end date.' };
  if ((Date.parse(to) - Date.parse(from)) / 86400000 >= MAX_DAYS) return { from, to, error: `Choose a period of ${MAX_DAYS} days or fewer.` };
  return { from, to, chosen: true };
}

const number = (value) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 });
const sbd = (value) => `SBD ${Number(value).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// Approved entries in the period, then the figures and stories built from them.
async function gather(pool, { from, to }) {
  const { rows } = await pool.query(`SELECT e.entry_id::text AS entry_id, e.entry_type, e.entry_date::text AS entry_date,
      e.people_served, e.employees, e.hours_worked::float8 AS hours_worked, e.monthly_revenue_sbd::float8 AS monthly_revenue_sbd,
      CASE WHEN e.story_consent_by IS NOT NULL AND e.story_consent_at IS NOT NULL THEN e.story END AS story,
      p.project_id, p.name AS project, pl.label AS pillar
    FROM srca.field_entries e JOIN srca.projects p USING (project_id) JOIN srca.pillars pl USING (pillar_id)
    WHERE e.status = 'Approved' AND p.published AND e.story_withdrawn_at IS NULL
      AND e.entry_date BETWEEN $1::date AND $2::date
    ORDER BY p.sort_order, p.name, e.entry_date, e.entry_id LIMIT ${MAX_ENTRIES}`, [from, to]);
  return { ...build(rows), entryCount: rows.length, truncated: rows.length === MAX_ENTRIES };
}

// figures: [{ id: 'F1', label, value (display text), amount, project, pillar, entries: [ids] }]
// stories: [{ id: 'S1', entry_id, project, pillar, entry_date, text }]
function build(rows) {
  const figures = [];
  const add = (label, amount, entries, format = number, scope = {}) => {
    if (!entries.length) return;
    figures.push({ id: `F${figures.length + 1}`, label, amount, value: format(amount), entries: entries.map((e) => e.entry_id), project: scope.project || '', pillar: scope.pillar || '' });
  };
  const served = (list) => list.filter((e) => ['visit', 'people_served'].includes(e.entry_type) && e.people_served !== null);
  const sum = (list, key) => list.reduce((total, e) => total + Number(e[key] || 0), 0);
  // Employees: each business's latest approved report in the period (not a sum of months).
  const latestStaff = (list) => {
    const byProject = new Map();
    for (const e of list) if (e.entry_type === 'business' && e.employees !== null) byProject.set(e.project_id, e); // rows are date-ordered
    return [...byProject.values()];
  };
  const figureSet = (list, scope) => {
    const suffix = scope.project ? ` at ${scope.project}` : '';
    add(`People served${suffix} (sum of approved visit and people-served reports)`, sum(served(list), 'people_served'), served(list), number, scope);
    const visits = list.filter((e) => e.entry_type === 'visit');
    add(`Site visits recorded${suffix}`, visits.length, visits, number, scope);
    const staff = latestStaff(list);
    add(`People employed${suffix} (latest report from each business)`, sum(staff, 'employees'), staff, number, scope);
    const hours = list.filter((e) => e.entry_type === 'business' && e.hours_worked !== null);
    add(`Hours worked${suffix} (sum of business reports)`, sum(hours, 'hours_worked'), hours, number, scope);
    const revenue = list.filter((e) => e.entry_type === 'business' && e.monthly_revenue_sbd !== null);
    add(`Business revenue${suffix} (sum of monthly reports)`, sum(revenue, 'monthly_revenue_sbd'), revenue, sbd, scope);
  };

  add('Approved field reports in this period', rows.length, rows);
  const projects = [...new Set(rows.map((e) => e.project_id))];
  add('Projects and businesses with approved reports', projects.length, rows);
  figureSet(rows, {});
  if (projects.length > 1) {
    for (const id of projects) {
      const list = rows.filter((e) => e.project_id === id);
      figureSet(list, { project: list[0].project, pillar: list[0].pillar });
    }
  }
  const stories = rows.filter((e) => e.story && e.story.trim()).slice(-MAX_STORIES).map((e, index) => ({
    id: `S${index + 1}`, entry_id: e.entry_id, project: e.project, pillar: e.pillar, entry_date: e.entry_date,
    text: e.story.trim().slice(0, STORY_CHARS),
  }));
  return { figures, stories };
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const entryLink = (id) => `<a href="/admin/field-entries/${encodeURIComponent(id)}">#${escapeHtml(id)}</a>`;
const SOURCE_LINKS = 5;

// The draft as safe HTML (figures linked to their entries, unverified numbers highlighted) and as
// plain text to copy (figures filled in, story markers removed).
function renderDraft(body, figures, stories) {
  const byId = new Map([...figures, ...stories].map((item) => [item.id, item]));
  let unverified = 0;
  const textPart = (part) => part.split(/(\d[\d,.]*)/).map((piece, i) => {
    if (i % 2 === 0) return escapeHtml(piece);
    unverified += 1;
    return `<mark class="donor-unverified" title="Not linked to a source entry">${escapeHtml(piece)}</mark>`;
  }).join('');
  const refPart = (id) => {
    const item = byId.get(id);
    if (!item) return '';
    if (item.entry_id) return ` <span class="donor-story-ref">(story ${entryLink(item.entry_id)})</span>`;
    const links = item.entries.slice(0, SOURCE_LINKS).map(entryLink).join(', ');
    const more = item.entries.length > SOURCE_LINKS ? `, <a href="#figure-${item.id}">+${item.entries.length - SOURCE_LINKS} more</a>` : '';
    return `<span class="donor-figure"><a href="#figure-${item.id}" title="${escapeHtml(item.label)}">${escapeHtml(item.value)}</a><sup>${links}${more}</sup></span>`;
  };
  const paragraphs = body.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
  const html = paragraphs.map((paragraph) => `<p>${paragraph.split(/(\[[FS]\d{1,3}\])/).map((part, i) =>
    i % 2 === 0 ? textPart(part).replace(/\n/g, '<br>') : refPart(part.slice(1, -1))).join('')}</p>`).join('\n');
  const plain = paragraphs.map((paragraph) => paragraph.replace(REF_RE, (match, id) => {
    const item = byId.get(id);
    return item && !item.entry_id ? item.value : '';
  }).replace(/[ \t]+([.,;:!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim()).join('\n\n');
  return { html, plain, unverified };
}

// What the AI receives: nothing but the period, figures and consented story text.
function aiInput({ from, to }, { figures, stories }) {
  return { period: { from, to }, figures, stories };
}

module.exports = { readRange, gather, build, renderDraft, aiInput, MAX_STORIES };
