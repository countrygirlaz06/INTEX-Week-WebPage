// "Measurable Impact" numbers on the home page.
//
// getPublishedResults(pool) in your db/store.js returns the approved, summed field results.
// Its exact shape was not available when this package was written, so this file accepts either
//   { metricKey: { total, asOf } }   or   [{ metric|key|name, total|value, as_of|asOf }]
// and falls back to the figures from the SR&C slide deck for any metric it cannot find.
// To wire your real data, add your metric keys to the `keys` lists below.
//
// Each stat: id, which pillar it belongs to, the built-in figure (fallback), the metric names
// that can supply live data (keys), its label, and optionally a different label for live data.
const STATS = [
  { id: 'school', pillar: 'education', fallback: 977, keys: ['school', 'children_in_school', 'students', 'education'], label: 'children and youth supported with school fees', liveLabel: 'people served in approved education reports' },
  { id: 'wash', pillar: 'basic-needs', fallback: 105, keys: ['wash', 'wash_stations', 'water_tanks'], label: 'water and sanitation stations built' },
  { id: 'jobs', pillar: 'job-creation', fallback: 110, keys: ['employees', 'jobs', 'local_employees'], label: 'local people employed by SR&C', liveLabel: 'employees across the latest approved business reports' },
  { id: 'food', pillar: 'basic-needs', fallback: 65, keys: ['food', 'food_support', 'widows'], label: 'widows and single mothers receiving food support' },
  { id: 'loans', pillar: 'job-creation', fallback: 600, suffix: '+', keys: ['microloans', 'loans'], label: 'microloans provided to start small businesses' },
];

// Finds the live figure for one stat in `results`, trying each of its metric names. Handles both
// shapes described above. Returns { value, asOf } or null when there's no live figure.
function lookup(results, keys) {
  if (!results) return null;
  // Shape 2: a list of rows. Match the row whose metric/key/name is one of ours.
  if (Array.isArray(results)) {
    const row = results.find((r) => keys.includes(String(r.metric || r.key || r.name || '').toLowerCase()));
    return row ? { value: Number(row.total ?? row.value), asOf: row.as_of || row.asOf } : null;
  }
  // Shape 1: an object keyed by metric. The value may be { total, asOf } or just a number.
  for (const key of keys) {
    const v = results[key];
    if (v == null) continue;
    return typeof v === 'object' ? { value: Number(v.total ?? v.value), asOf: v.as_of || v.asOf } : { value: Number(v) };
  }
  return null;
}

// `edits` are the headline figures staff publish from Site Content ({ school: { figure, suffix,
// label, period } }). They replace the built-in program figure, label and period.
//
// Figures with a liveLabel (school fees, employees) measure something different from what the
// field app records: "977 children supported with school fees" is SR&C's program count, while
// field reports count people served at visits. So the live figure is shown NEXT TO the program
// figure, each with its own source and date, instead of quietly replacing it (which used to make
// the Education page read 80 where the program has 977). Figures without a liveLabel are still
// replaced by matching field data.
//
// Returns { stats, live }: the list of figures to show, and whether any came from live field data.
// flatMap is used because a stat with a liveLabel can produce two figures (program + field).
function homeStats(results, edits = {}) {
  let live = false;
  const stats = STATS.flatMap((base) => {
    const edit = edits[base.id] || {};
    // The stat with any staff edits applied (a typed figure replaces the built-in one).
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
    // The program figure, formatted with commas and its suffix, e.g. "600+".
    const program = {
      ...s, display: `${s.fallback.toLocaleString('en-US')}${s.suffix || ''}`,
      source: 'SR&C program figures', asOf: null, period: s.period,
    };
    // Stats with a liveLabel: show the program figure, plus the field figure beside it if there is one.
    if (s.liveLabel) {
      return reported && found.value > 0
        ? [program, { ...s, id: `${s.id}-field`, label: s.liveLabel, display: found.value.toLocaleString('en-US'),
          source: 'Approved field reports', asOf: found.asOf, period: null }]
        : [program];
    }
    // Other stats: one figure, the live one if reported, otherwise the program figure.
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
