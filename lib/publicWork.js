const { pillars } = require('../site-content');
const { homeStats } = require('./results');
const { projectPhotos } = require('./projectPhotos');

const REGIONS = [
  { key: 'guadalcanal', name: 'Guadalcanal', x: 48.8, y: 54.5 },
  { key: 'makira', name: 'Makira', x: 65.3, y: 67.6 },
];

// Locations are public program areas. Use the existing SR&C profile first and
// the reference site's public map only where the matching profile lacks a place.
const referenceMap = 'https://solomon-rise.org/impact-map';
const LOCATIONS = {
  'education-support': { region: 'guadalcanal', label: 'White River, Honiara', source: referenceMap },
  'water-shelter': { region: 'guadalcanal', label: 'Burns Creek and Henderson, Guadalcanal', source: referenceMap },
  cafe: { region: 'guadalcanal', label: 'Point Cruz, Honiara', source: referenceMap },
  farming: { region: 'guadalcanal', label: 'Tenaru, Guadalcanal', source: referenceMap },
  her: { region: 'makira', label: 'Makira Province', source: '/our-work/projects/her' },
};

async function publishedImpact(pool) {
  if (!pool) return homeStats({}).stats;
  try {
    const { getPublishedResults } = require('../db/store');
    return homeStats(await getPublishedResults(pool)).stats;
  } catch (error) {
    console.error('Could not load public results', error.code || error.name);
    return homeStats({}).stats;
  }
}

function buildPillars(projects, stats) {
  return pillars.map(pillar => ({
    ...pillar,
    projects: projects.filter(project => project.pillar === pillar.key)
      .map(project => ({ ...project, photo: projectPhotos(project)[0] })),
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
