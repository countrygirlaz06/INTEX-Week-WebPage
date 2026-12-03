// Data for the public "Our Work" pages: the three pillar pages, the home page impact figures and
// field activity band, and the Impact Map (where projects are, with their approved field reports).
const { pillars } = require('../site-content');
const { homeStats } = require('./results');
const photoStorage = require('./photoStorage');

// The island areas shown on the Impact Map.
// x / y: marker position (%) on the static fallback picture. lat / lng: the zoomable map.
// Honiara (the capital, on Guadalcanal's north coast) is its own area; 'Guadalcanal' is the rest of
// the island. Guadalcanal's marker sits inland and Honiara's label goes on its left (labelLeft),
// so the two numbered markers don't overlap.
const REGIONS = [
  { key: 'honiara', name: 'Honiara', x: 46.9, y: 52.0, lat: -9.43, lng: 159.95, labelLeft: true },
  { key: 'guadalcanal', name: 'Guadalcanal', x: 51.2, y: 57.6, lat: -9.8, lng: 160.4 },
  { key: 'makira', name: 'Makira', x: 65.3, y: 67.6, lat: -10.6, lng: 161.85 },
];

// Locations are public program areas. Use the existing SR&C profile first and
// the reference site's public map only where the matching profile lacks a place.
const referenceMap = 'https://solomon-rise.org/impact-map';
// lat / lng are approximate centres of each named area (neighbourhood, village or province),
// not exact addresses.
const LOCATIONS = {
  'education-support': { region: 'honiara', label: 'White River, Honiara', source: referenceMap, lat: -9.4317, lng: 159.9139 },
  'water-shelter': { region: 'guadalcanal', label: 'Burns Creek and Henderson, Guadalcanal', source: referenceMap, lat: -9.428, lng: 160.044 },
  cafe: { region: 'honiara', label: 'Point Cruz, Honiara', source: referenceMap, lat: -9.4303, lng: 159.9551 },
  farming: { region: 'guadalcanal', label: 'Tenaru, Guadalcanal', source: referenceMap, lat: -9.428, lng: 160.098 },
  her: { region: 'makira', label: 'Makira Province', source: '/our-work/projects/her', lat: -10.6, lng: 161.85 },
};

// `edits`: headline figures published from Site Content (lib/siteContent.js).
// The impact figures for the public pages: live approved field results when available, otherwise
// the built-in program figures (see lib/results.js). Never throws; errors fall back to the figures.
async function publishedImpact(pool, edits = {}) {
  if (!pool) return homeStats({}, edits).stats;
  try {
    const { getPublishedResults } = require('../db/store');
    return homeStats(await getPublishedResults(pool), edits).stats;
  } catch (error) {
    console.error('Could not load public results', error.code || error.name);
    return homeStats({}, edits).stats;
  }
}

// Home page "From the field" band (db/store.js getFieldActivity). null hides the band: no database, an error,
// or no approved reports in the window.
async function fieldActivity(pool, days = 30) {
  if (!pool) return null;
  try {
    const { getFieldActivity } = require('../db/store');
    const activity = await getFieldActivity(pool, days);
    return activity.visits > 0 ? activity : null;
  } catch (error) {
    console.error('Could not load field activity', error.code || error.name);
    return null;
  }
}

// `pillarList`: the pillars with any wording and photos published from Site Content.
// Returns each pillar with its own projects (each with its map location) and its own figures,
// ready for the pillar pages.
function buildPillars(projects, stats, pillarList = pillars) {
  return pillarList.map(pillar => ({
    ...pillar,
    projects: projects.filter(project => project.pillar === pillar.key)
      .map(project => ({ ...project, location: LOCATIONS[project.slug] })),
    metrics: stats.filter(metric => metric.pillar === pillar.key),
  }));
}

// ---- Impact Map: fed by APPROVED field entries only (brief) ----
// A project or business is on the map once staff approve a field report from it. Its pin sits where
// the latest approved report was recorded, rounded to 2 decimal places (about 1 km) so no family's
// home is pinpointed. Reports recorded outside the Solomon Islands (a test from the office, say) and
// reports with no GPS fall back to the project's published area above.
// A box around the Solomon Islands (latitude, then longitude), used to ignore GPS from elsewhere.
const IN_SOLOMONS = 'BETWEEN -12.5 AND -5.5';
const IN_SOLOMONS_LNG = 'BETWEEN 155 AND 168.5';
const MAP_PHOTOS = 4; // newest photos shown per project

// One summary per project with approved reports, as a Map from project slug to:
//   reports (how many), last_report (date), people_served (total), employees (latest business
//   report), gps (latest location, rounded) and photos (ids of the newest MAP_PHOTOS photos).
// Returns an empty Map with no database or on an error, so the map page still loads.
async function mapFeed(pool) {
  if (!pool) return new Map();
  try {
    // "approved" (the WITH clause) is a temporary list of approved entries on published projects,
    // which the main query and its sub-queries all read from.
    const { rows } = await pool.query(`
      WITH approved AS (
        SELECT e.*, p.slug FROM srca.field_entries e JOIN srca.projects p USING (project_id)
         WHERE e.status = 'Approved' AND p.published)
      SELECT a.slug, count(*)::int AS reports, max(a.entry_date)::text AS last_report,
        sum(a.people_served) FILTER (WHERE a.entry_type IN ('visit', 'people_served'))::int AS people_served,
        (SELECT b.employees FROM approved b WHERE b.slug = a.slug AND b.entry_type = 'business' AND b.employees IS NOT NULL
          ORDER BY b.entry_date DESC, b.entry_id DESC LIMIT 1) AS employees,
        (SELECT json_build_object('lat', round(g.latitude, 2), 'lng', round(g.longitude, 2)) FROM approved g
          WHERE g.slug = a.slug AND g.latitude ${IN_SOLOMONS} AND g.longitude ${IN_SOLOMONS_LNG}
          ORDER BY g.entry_date DESC, g.entry_id DESC LIMIT 1) AS gps,
        (SELECT coalesce(json_agg(ph.id ORDER BY ph.entry_date DESC, ph.id DESC), '[]') FROM (
           SELECT f.photo_id::text AS id, b.entry_date FROM srca.field_photos f JOIN approved b USING (entry_id)
            WHERE b.slug = a.slug AND f.withdrawn_at IS NULL AND (f.s3_key IS NOT NULL OR f.bytes IS NOT NULL)
            ORDER BY b.entry_date DESC, f.photo_id DESC LIMIT ${MAP_PHOTOS}) ph) AS photos
      FROM approved a GROUP BY a.slug`);
    // Turn the rows into the Map; GPS values come back as text from JSON, so make them numbers.
    return new Map(rows.map(row => [row.slug, {
      ...row, gps: row.gps && { lat: Number(row.gps.lat), lng: Number(row.gps.lng) },
    }]));
  } catch (error) {
    console.error('Could not load the Impact Map reports', error.code || error.name);
    return new Map();
  }
}

// A photo for the public map: only from an approved report on a published project, with its
// consent still in place. Anything else (pending, rejected, withdrawn) is null, so a 404.
async function mapPhoto(pool, photoId) {
  if (!pool) return null;
  const { rows } = await pool.query(`SELECT f.s3_key, f.bytes FROM srca.field_photos f
      JOIN srca.field_entries e USING (entry_id) JOIN srca.projects p USING (project_id)
     WHERE f.photo_id = $1 AND f.withdrawn_at IS NULL AND (f.s3_key IS NOT NULL OR f.bytes IS NOT NULL)
       AND e.status = 'Approved' AND p.published`, [photoId]);
  return photoStorage.savedBytes(rows[0]);
}

// The REGIONS entry closest to a point (straight-line distance on the map is close enough here).
const nearestRegion = (lat, lng) => REGIONS.reduce((best, r) =>
  ((r.lat - lat) ** 2 + (r.lng - lng) ** 2 < (best.lat - lat) ** 2 + (best.lng - lng) ** 2 ? r : best));

// Only projects with approved reports. Returns { regions, unplaced }; unplaced projects have
// approved reports but no usable GPS and no published area.
function mapRegions(projects, feed = new Map()) {
  // Each project with reports gets its report summary and a location: its published area,
  // moved to the GPS of its latest report when there is one. A project with GPS but no published
  // area is put in whichever island area is nearest.
  const reported = projects.filter(project => feed.has(project.slug)).map(project => {
    const report = feed.get(project.slug);
    const home = LOCATIONS[project.slug];
    let location = home && { ...home };
    if (report.gps) {
      const region = home?.region || nearestRegion(report.gps.lat, report.gps.lng).key;
      const label = home?.label || REGIONS.find(r => r.key === region).name;
      location = { ...home, region, label, lat: report.gps.lat, lng: report.gps.lng };
    }
    return { ...project, report, location };
  });
  // Group the projects under their island area, leaving out areas with no projects.
  return {
    regions: REGIONS.map(region => ({ ...region, projects: reported.filter(p => p.location?.region === region.key) }))
      .filter(region => region.projects.length),
    unplaced: reported.filter(project => !project.location),
  };
}

module.exports = { LOCATIONS, publishedImpact, fieldActivity, buildPillars, mapRegions, mapFeed, mapPhoto };
