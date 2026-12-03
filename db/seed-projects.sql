-- SR&C projects and businesses. Run after db/schema.sql.
-- The slugs MUST match the project ids in public/field/options.json: the field app records
-- entries against them. EDIT the names and text to match SR&C's own wording. Images are files
-- in /public/images. Safe to re-run (existing slugs are left alone).
SET search_path TO srca;

INSERT INTO projects (pillar_id, slug, name, kind, summary, body, image, sort_order)
SELECT pl.pillar_id, p.slug, p.name, p.kind, p.summary, p.body, p.image, p.sort_order
FROM (VALUES
  ('education', 'education-support', 'Education Support (School Fees)', 'project',
   'School fees, uniforms, and books, so cost never keeps a child out of school.',
   'SR&C pays school fees and provides uniforms, books, and mentoring for children from nursery through Form 7, so families are never forced to choose which child stays in school.',
   'education-classroom.jpg', 10),
  ('basic-needs', 'water-shelter', 'Clean Water & Shelter Projects', 'project',
   'Water tanks, toilets, showers, sinks, and home repairs for families.',
   'Many families depend on streams that dry up or become unsafe. SR&C builds water tanks and washing stations and repairs homes, bringing safe water and shelter to families.',
   'water-tank-family.jpg', 20),
  ('job-creation', 'cafe', 'Café & Shave Ice Shop', 'business',
   'An SR&C-owned café and shave ice shop that gives local people paid work.',
   'The café gives local people a steady job and on-the-job training, so they learn to hold a job before running a business of their own.',
   'small-business-class.jpg', 30),
  ('job-creation', 'farming', 'Farming & Gardens', 'business',
   'Farms and gardens that grow food and create paid jobs.',
   'SR&C farms and gardens grow food for local families and markets while employing community members.',
   'crew-at-work.jpg', 40),
  ('job-creation', 'her', 'HER Project (Makira)', 'business',
   'An SR&C business in Makira Province that creates paid work.',
   'The HER Project creates paid work in Makira Province. The planned work includes reusable sanitary pads and menstrual health education with World Vision.',
   'field-officers.jpg', 50)
) AS p(pillar_key, slug, name, kind, summary, body, image, sort_order)
JOIN pillars pl ON pl.pillar_key = p.pillar_key
ON CONFLICT (slug) DO NOTHING;
