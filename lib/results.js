// "Measurable Impact" numbers on the home page.
//
// getPublishedResults(pool) in your db/store.js returns the approved, summed field results.
// Its exact shape was not available when this package was written, so this file accepts either
//   { metricKey: { total, asOf } }   or   [{ metric|key|name, total|value, as_of|asOf }]
// and falls back to the figures from the SR&C slide deck for any metric it cannot find.
// To wire your real data, add your metric keys to the `keys` lists below.
const STATS = [
  { id: 'school', icon: 'book', tint: '#e3eee4', fallback: 977, keys: ['school', 'children_in_school', 'students', 'education'], label: 'children and youth kept in school through school fees' },
  { id: 'wash', icon: 'drop', tint: '#fbe9d9', fallback: 105, keys: ['wash', 'wash_stations', 'water_tanks'], label: 'WASH stations built: water tank, toilet, shower and sink' },
  { id: 'jobs', icon: 'briefcase', tint: '#e1ecf5', fallback: 110, keys: ['employees', 'jobs', 'local_employees'], label: 'local employees, all members of the Church' },
  { id: 'food', icon: 'heart', tint: '#e3eee4', fallback: 65, keys: ['food', 'food_support', 'widows'], label: 'widows and single mothers receiving food support' },
  { id: 'loans', icon: 'dollar', tint: '#fbe9d9', fallback: 600, suffix: '+', keys: ['microloans', 'loans'], label: 'microloans provided to start small businesses' },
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

function homeStats(results) {
  let live = false;
  const stats = STATS.map((s) => {
    const found = lookup(results, s.keys);
    if (found && Number.isFinite(found.value)) live = true;
    const value = found && Number.isFinite(found.value) ? found.value : s.fallback;
    return { ...s, display: `${value.toLocaleString('en-US')}${found ? '' : s.suffix || ''}`, asOf: found?.asOf };
  });
  return { stats, live };
}

module.exports = { homeStats };
