// Public projects and the partner portal links.
// If the database is unavailable the site still works using these built-in copies.
// Each project: slug (its URL name), name, kind ('project' or 'business'), which pillar it
// belongs to, card photo, a one-line summary, and the longer description (body).
const FALLBACK = [
  { slug: 'education-support', name: 'Education Support (School Fees)', kind: 'project', pillar: 'education', image: 'education-classroom.jpg',
    summary: 'School fees, uniforms, and books, so cost never keeps a child out of school.',
    body: 'SR&C pays school fees and provides uniforms, books, and mentoring for children from nursery through Form 7, so families are never forced to choose which child stays in school.' },
  { slug: 'water-shelter', name: 'Clean Water & Shelter Projects', kind: 'project', pillar: 'basic-needs', image: 'water-tank-family.jpg',
    summary: 'Water tanks, toilets, showers, sinks, and home repairs for families.',
    body: 'Many families depend on streams that dry up or become unsafe. SR&C builds water tanks and washing stations and repairs homes, bringing safe water and shelter to families.' },
  { slug: 'cafe', name: 'Café & Shave Ice Shop', kind: 'business', pillar: 'job-creation', image: 'small-business-class.jpg',
    summary: 'An SR&C-owned café and shave ice shop that gives local people paid work.',
    body: 'The café gives local people a steady job and on-the-job training, so they learn to hold a job before running a business of their own.' },
  { slug: 'farming', name: 'Farming & Gardens', kind: 'business', pillar: 'job-creation', image: 'crew-at-work.jpg',
    summary: 'Farms and gardens that grow food and create paid jobs.',
    body: 'SR&C farms and gardens grow food for local families and markets while employing community members.' },
  { slug: 'her', name: 'HER Project (Makira)', kind: 'business', pillar: 'job-creation', image: 'field-officers.jpg',
    summary: 'An SR&C business in Makira Province that creates paid work.',
    body: 'The HER Project creates paid work in Makira Province. The planned work includes reusable sanitary pads and menstrual health education with World Vision.' },
];

// The extra columns (photo descriptions, page photo, business profile) are edited in Site Content.
const PROJECT_COLUMNS = `p.slug, p.name, p.kind, pl.pillar_key AS pillar, p.summary, p.body, p.image`;
const PROFILE_COLUMNS = `, p.image_alt, p.page_image, p.page_image_alt, p.started, p.employees, p.self_sustaining_pct, p.progress_note`;

// All published projects in display order. Falls back to the built-in list when there is no
// database, the query fails, or no projects are published.
async function listProjects(pool) {
  if (!pool) return FALLBACK;
  // `extra` is either the profile columns or '' (see the retry below).
  const query = (extra) => pool.query(
    `SELECT ${PROJECT_COLUMNS}${extra} FROM srca.projects p JOIN srca.pillars pl USING (pillar_id)
      WHERE p.published ORDER BY p.sort_order, p.name`);
  try {
    let rows;
    try {
      ({ rows } = await query(PROFILE_COLUMNS));
    } catch (error) {
      if (error.code !== '42703') throw error; // columns not added yet (db/schema.sql not re-run): plain list
      ({ rows } = await query(''));
    }
    return rows.length ? rows : FALLBACK;
  } catch (error) {
    console.error('Could not load projects', error.code || error.name);
    return FALLBACK;
  }
}

// Old project URL names that were renamed, mapped to the new ones so old links still work.
const legacySlugs = { 'classroom-support': 'education-support', 'water-tanks': 'water-shelter' };

// One project by its slug (old slugs are translated first), or null if there's no such project.
async function getProject(pool, slug) {
  slug = Object.hasOwn(legacySlugs, slug) ? legacySlugs[slug] : slug;
  return (await listProjects(pool)).find((p) => p.slug === slug) || null;
}

// Project pages use a different photo from the project's card, so no photo repeats more than twice across the site.
const DETAIL_IMAGES = {
  'education-support': { src: 'village-families.jpg', alt: 'SR&C visitors with village children and families' },
  'water-shelter': { src: 'completed-sink.jpg', alt: 'A child beside a newly built concrete washing sink' },
  cafe: { src: 'home-kitchen.jpg', alt: 'A woman standing in her home kitchen and storefront' },
  farming: { src: 'garden-woman.jpg', alt: 'A woman standing in a flowering home garden' },
  her: { src: 'woman-wash-basins.jpg', alt: 'A woman standing beside washing basins outside her home' },
};

module.exports = { listProjects, getProject, DETAIL_IMAGES };
