// "Measurable Impact" numbers on the home page.
//
// getPublishedResults(pool) in your db/store.js returns the approved, summed field results.
// Its exact shape was not available when this package was written, so this file accepts either
//   { metricKey: { total, asOf } }   or   [{ metric|key|name, total|value, as_of|asOf }]
// and falls back to the figures from the SR&C slide deck for any metric it cannot find.
// To wire your real data, add your metric keys to the `keys` lists below.
const STATS = [
  { id: 'school', pillar: 'education', fallback: 977, keys: ['school', 'children_in_school', 'students', 'education'], label: 'children and youth supported with school fees', liveLabel: 'people served in approved education reports' },
  { id: 'wash', pillar: 'basic-needs', fallback: 105, keys: ['wash', 'wash_stations', 'water_tanks'], label: 'water and sanitation stations built' },
  { id: 'jobs', pillar: 'job-creation', fallback: 110, keys: ['employees', 'jobs', 'local_employees'], label: 'local people employed by SR&C', liveLabel: 'employees across the latest approved business reports' },
  { id: 'food', pillar: 'basic-needs', fallback: 65, keys: ['food', 'food_support', 'widows'], label: 'widows and single mothers receiving food support' },
  { id: 'loans', pillar: 'job-creation', fallback: 600, suffix: '+', keys: ['microloans', 'loans'], label: 'microloans provided to start small businesses' },
];

function lookup(results, keys) {
  if (!results) return null;
  if (Array.isArray(results)) {
    const row = results.find((r) => keys.includes(String(r.metric || r.key || r.name || '').toLowerCase()));
    return row ? { value: Number(row.total ?? row.value), asOf: row.as_of || row.asOf } : null;
  }
  for (const key of keys) {
    const v = results[key];
    if (v == null) continue;
    return typeof v === 'object' ? { value: Number(v.total ?? v.value), asOf: v.as_of || v.asOf } : { value: Number(v) };
  }
  return null;
}

// `edits` are the headline figures staff publish from Site Content ({ school: { figure, suffix,
// label, period } }). They replace the built-in program figure, label and period; approved field
// reports still take priority over any typed figure.
function homeStats(results, edits = {}) {
  let live = false;
  const stats = STATS.map((base) => {
    const edit = edits[base.id] || {};
    const s = {
      ...base,
      fallback: Number.isFinite(Number(edit.figure)) && edit.figure !== '' && edit.figure != null ? Number(edit.figure) : base.fallback,
      suffix: edit.suffix ?? base.suffix,
      label: edit.label || base.label,
      period: edit.period || 'November 2026',
    };
    const found = lookup(results, s.keys);
    const reported = Boolean(found && Number.isFinite(found.value));
    if (reported) live = true;
    const value = reported ? found.value : s.fallback;
    return {
      ...s, label: reported ? s.liveLabel || s.label : s.label,
      display: `${value.toLocaleString('en-US')}${reported ? '' : s.suffix || ''}`,
      source: reported ? 'Approved field reports' : 'SR&C program figures',
      asOf: reported ? found.asOf : null,
      period: reported ? null : s.period,
    };
  });
  return { stats, live };
}

module.exports = { homeStats, STATS };
