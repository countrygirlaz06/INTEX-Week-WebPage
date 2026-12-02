// Businesses and projects (the "Our Businesses" tab and the partner portal links).
// If the database is unavailable the site still works using these built-in copies.
const FALLBACK = [
  { slug: 'classroom-support', name: 'Village Classroom Support', kind: 'project', pillar: 'education', image: 'edu.jpg', summary: 'School supplies, teacher support and safe learning spaces for island children.', body: 'Children in remote villages often walk long distances to schools with few materials. This project supplies classrooms, supports local teachers and repairs learning spaces.' },
  { slug: 'water-tanks', name: 'Rainwater Tank Program', kind: 'project', pillar: 'basic-needs', image: 'water.jpg', summary: 'Clean, reliable drinking water for families through community rainwater tanks.', body: 'Community rainwater tanks give households a dependable supply of clean water.' },
  { slug: 'repair-crew', name: 'Island Repair Crew', kind: 'business', pillar: 'job-creation', image: 'jobs.jpg', summary: 'A local crew that builds and repairs water tanks and community structures for pay.', body: 'The repair crew trains and employs local workers; contract income stays in the community.' },
  { slug: 'community-boats', name: 'Community Boat Services', kind: 'business', pillar: 'job-creation', image: 'crew.jpg', summary: 'Boat transport and maintenance connecting remote villages to markets and clinics.', body: 'Reliable boats move people and supplies between islands and create skilled local work.' },
];

const PILLAR_LABEL = { education: 'Education', 'basic-needs': 'Basic Needs', 'job-creation': 'Job Creation' };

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

async function getProject(pool, slug) {
  return (await listProjects(pool)).find((p) => p.slug === slug) || null;
}

module.exports = { listProjects, getProject, PILLAR_LABEL };
