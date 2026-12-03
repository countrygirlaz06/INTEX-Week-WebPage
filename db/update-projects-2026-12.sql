-- One-time update (December 2026): clearer project names and text, and sharper, better-matched photos.
-- db/seed-projects.sql leaves existing projects alone, so run this once against a database that was
-- seeded before this change:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/update-projects-2026-12.sql
-- Safe to re-run. The image files are in public/images.
UPDATE srca.projects AS p
SET name = v.name, summary = v.summary, body = v.body, image = v.image
FROM (VALUES
  ('education-support', 'Education Support (School Fees)',
   'School fees, uniforms, and books, so cost never keeps a child out of school.',
   'SR&C pays school fees and provides uniforms, books, and mentoring for children from nursery through Form 7, so families are never forced to choose which child stays in school.',
   'education-classroom.jpg'),
  ('water-shelter', 'Clean Water & Shelter Projects',
   'Water tanks, toilets, showers, sinks, and home repairs for families.',
   'Many families depend on streams that dry up or become unsafe. SR&C builds water tanks and washing stations and repairs homes, bringing safe water and shelter to families.',
   'water-tank-family.jpg'),
  ('cafe', 'Café & Shave Ice Shop',
   'An SR&C-owned café and shave ice shop that gives local people paid work.',
   'The café gives local people a steady job and on-the-job training, so they learn to hold a job before running a business of their own.',
   'small-business-class.jpg'),
  ('farming', 'Farming & Gardens',
   'Farms and gardens that grow food and create paid jobs.',
   'SR&C farms and gardens grow food for local families and markets while employing community members.',
   'crew-at-work.jpg'),
  ('her', 'HER Project (Makira)',
   'An SR&C business in Makira Province that creates paid work.',
   'The HER Project creates paid work in Makira Province. The planned work includes reusable sanitary pads and menstrual health education with World Vision.',
   'field-officers.jpg')
) AS v(slug, name, summary, body, image)
WHERE p.slug = v.slug;
