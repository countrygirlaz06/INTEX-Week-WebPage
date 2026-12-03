// Helpers for the admin "Field Entries" pages, which list the reports staff send in from the
// Field app (project visits, business reports, stories) so an admin can approve or reject them.
// Nothing here touches the database; it only formats and sorts entries the route already loaded.

// The Field app's dropdown choices (projects, pillars, entry types), shared with the phone app.
const options = require('../public/field/options.json');
// Lookup from a choice's id to its display name, e.g. { 'cafe': 'Riverside Café', ... }.
const label = Object.fromEntries([...options.projects, ...options.pillars, ...options.types].map(o => [o.id, o.name]));
// Shows dates in Solomon Islands time (UTC+11), where the field staff work, e.g. "3 Dec 2026, 14:05".
const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Pacific/Guadalcanal', dateStyle: 'medium', timeStyle: 'short',
});
// Formats a date for display, or "Not recorded" when it's missing.
const fieldWhen = (value) => value ? formatter.format(new Date(value)) : 'Not recorded';
// True when `id` from the URL is a positive whole number that fits a PostgreSQL BIGINT
// (the largest is 9223372036854775807). Stops bad ids before they reach a query.
const validId = (id) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
// The project's name: the saved name first, then the name for its id, then the raw id.
const projectName = (entry) => entry.project_name || label[entry.project] || entry.project;

// One-line summary of an entry for the list, based on what kind of report it is.
function summary(entry) {
  if (entry.entry_type === 'business') {
    return entry.employees == null ? 'Business report' : `${entry.employees} employees`;
  }
  if (entry.entry_type === 'story') return 'Story submitted';
  return entry.people_served == null ? 'Project visit' : `${entry.people_served} people served`;
}

// Sort comparator: newest received first. Entries received at the same moment fall back to the
// higher id first. Ids are compared as BigInt because they can be larger than a JS number holds.
function newestFirst(a, b) {
  const difference = new Date(b.received_at) - new Date(a.received_at);
  if (difference) return difference;
  return BigInt(a.id) > BigInt(b.id) ? -1 : BigInt(a.id) < BigInt(b.id) ? 1 : 0;
}

// Splits entries into the three review lists. Pending is oldest first (so the longest-waiting
// entry is reviewed first); approved and rejected are newest first.
function groups(entries) {
  return {
    pending: entries.filter(e => e.status === 'Pending review').sort((a, b) => newestFirst(b, a)),
    approved: entries.filter(e => e.status === 'Approved').sort(newestFirst),
    rejected: entries.filter(e => e.status === 'Rejected').sort(newestFirst),
  };
}

// Flags entries that look like the same record typed in twice (same project, type, date, numbers
// and story): each gets `similar`, the other entries' ids. Mostly paper records entered twice.
function markSimilar(entries) {
  const key = (e) => JSON.stringify([e.project, e.entry_type, e.entry_date,
    ...[e.people_served, e.employees, e.hours_worked, e.monthly_revenue_sbd].map((v) => (v === null || v === undefined ? null : Number(v))), e.story || null]);
  const byKey = new Map();
  entries.forEach((e) => byKey.set(key(e), [...(byKey.get(key(e)) || []), String(e.id)]));
  return entries.map((e) => ({ ...e, similar: byKey.get(key(e)).filter((id) => id !== String(e.id)) }));
}

module.exports = { label, fieldWhen, validId, projectName, summary, groups, markSimilar };
