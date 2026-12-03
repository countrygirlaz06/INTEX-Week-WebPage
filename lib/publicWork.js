const { pillars } = require('../site-content');
const { homeStats } = require('./results');

// x / y: marker position (%) on the static fallback picture. lat / lng: the zoomable map.
const REGIONS = [
  { key: 'guadalcanal', name: 'Guadalcanal', x: 48.8, y: 54.5, lat: -9.62, lng: 160.15 },
  { key: 'makira', name: 'Makira', x: 65.3, y: 67.6, lat: -10.6, lng: 161.85 },
];

// Locations are public program areas. Use the existing SR&C profile first and
// the reference site's public map only where the matching profile lacks a place.
const referenceMap = 'https://solomon-rise.org/impact-map';
// lat / lng are approximate centres of each named area (neighbourhood, village or province),
// not exact addresses.
const LOCATIONS = {
  'education-support': { region: 'guadalcanal', label: 'White River, Honiara', source: referenceMap, lat: -9.4317, lng: 159.9139 },
  'water-shelter': { region: 'guadalcanal', label: 'Burns Creek and Henderson, Guadalcanal', source: referenceMap, lat: -9.428, lng: 160.044 },
  cafe: { region: 'guadalcanal', label: 'Point Cruz, Honiara', source: referenceMap, lat: -9.4303, lng: 159.9551 },
  farming: { region: 'guadalcanal', label: 'Tenaru, Guadalcanal', source: referenceMap, lat: -9.428, lng: 160.098 },
  her: { region: 'makira', label: 'Makira Province', source: '/our-work/projects/her', lat: -10.6, lng: 161.85 },
};

// `edits`: headline figures published from Site Content (lib/siteContent.js).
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

// `pillarList`: the pillars with any wording and photos published from Site Content.
function buildPillars(projects, stats, pillarList = pillars) {
  return pillarList.map(pillar => ({
    ...pillar,
    projects: projects.filter(project => project.pillar === pillar.key)
      .map(project => ({ ...project, location: LOCATIONS[project.slug] })),
    metrics: stats.filter(metric => metric.pillar === pillar.key),
  }));
}

function mapRegions(projects) {
  return REGIONS.map(region => ({
    ...region,
    projects: projects.filter(project => LOCATIONS[project.slug]?.region === region.key)
      .map(project => ({ ...project, location: LOCATIONS[project.slug] })),
  })).filter(region => region.projects.length);
}

module.exports = { LOCATIONS, publishedImpact, buildPillars, mapRegions };
