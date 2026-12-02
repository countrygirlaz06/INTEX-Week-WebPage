const options = require('../public/field/options.json');
const label = Object.fromEntries([...options.projects, ...options.pillars, ...options.types].map(o => [o.id, o.name]));
const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Pacific/Guadalcanal', dateStyle: 'medium', timeStyle: 'short',
});
const fieldWhen = (value) => value ? formatter.format(new Date(value)) : 'Not recorded';
const validId = (id) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
const projectName = (entry) => entry.project_name || label[entry.project] || entry.project;

function summary(entry) {
  if (entry.entry_type === 'business') {
    return entry.employees == null ? 'Business report' : `${entry.employees} employees`;
  }
  if (entry.entry_type === 'story') return 'Story submitted';
  return entry.people_served == null ? 'Project visit' : `${entry.people_served} people served`;
}

function newestFirst(a, b) {
  const difference = new Date(b.received_at) - new Date(a.received_at);
  if (difference) return difference;
  return BigInt(a.id) > BigInt(b.id) ? -1 : BigInt(a.id) < BigInt(b.id) ? 1 : 0;
}

function groups(entries) {
  return {
    pending: entries.filter(e => e.status === 'Pending review').sort((a, b) => newestFirst(b, a)),
    approved: entries.filter(e => e.status === 'Approved').sort(newestFirst),
    rejected: entries.filter(e => e.status === 'Rejected').sort(newestFirst),
  };
}

module.exports = { label, fieldWhen, validId, projectName, summary, groups };
