// Public projects and the partner portal links.
// If the database is unavailable the site still works using these built-in copies.
const FALLBACK = [
  { slug: 'education-support', name: 'Education support (school fees)', kind: 'project', pillar: 'education', image: 'edu.jpg',
    summary: 'School fees, uniforms and books help students stay in class.',
    body: 'SR&C supports students from nursery through Form 7 with school fees, uniforms, books and mentoring.' },
  { slug: 'water-shelter', name: 'Clean water & shelter projects', kind: 'project', pillar: 'basic-needs', image: 'water.jpg',
    summary: 'Water tanks, washing stations and home repairs for families.',
    body: 'Local crews install water tanks and washing stations and repair homes so families have safer water and shelter.' },
  { slug: 'cafe', name: 'Café & shave ice shop', kind: 'business', pillar: 'job-creation', image: 'jobs.jpg',
    summary: 'An SR&C-owned café offering paid work and practical training.',
    body: 'The café offers local employees steady work and a place to build experience in running a business.' },
  { slug: 'farming', name: 'Farming & gardens', kind: 'business', pillar: 'job-creation', image: 'crew.jpg',
    summary: 'Farms and gardens that grow food and create paid jobs.',
    body: 'SR&C farms and gardens grow food for local families and markets and employ community members.' },
  { slug: 'her', name: 'HER Project (Makira)', kind: 'business', pillar: 'job-creation', image: 'team.jpg',
    summary: 'An SR&C project in Makira Province.',
    body: 'The HER Project creates paid work in the Makira community.' },
];

async function listProjects(pool) {
  if (!pool) return FALLBACK;
  try {
    const { rows } = await pool.query(
      `SELECT p.slug, p.name, p.kind, pl.pillar_key AS pillar, p.summary, p.body, p.image
         FROM srca.projects p JOIN srca.pillars pl USING (pillar_id)
        WHERE p.published ORDER BY p.sort_order, p.name`,
    );
    return rows.length ? rows : FALLBACK;
  } catch (error) {
    console.error('Could not load projects', error.code || error.name);
    return FALLBACK;
  }
}

const legacySlugs = { 'classroom-support': 'education-support', 'water-tanks': 'water-shelter' };

async function getProject(pool, slug) {
  slug = Object.hasOwn(legacySlugs, slug) ? legacySlugs[slug] : slug;
  return (await listProjects(pool)).find((p) => p.slug === slug) || null;
}

module.exports = { listProjects, getProject };
