-- Starting list of businesses/projects. EDIT the names and text to match SR&C's real programs
-- (your slides and ERD are the source of truth). Images are files in /public/images.
SET search_path TO srca_accounts, public;

INSERT INTO projects (slug, name, kind, pillar, summary, body, image, sort_order) VALUES
('classroom-support', 'Village Classroom Support', 'project', 'education',
 'School supplies, teacher support and safe learning spaces for island children.',
 'Children in remote Solomon Islands villages often walk long distances to schools with few books or materials. This project supplies classrooms, supports local teachers and repairs learning spaces so children can stay in school.',
 'edu.jpg', 10),
('water-tanks', 'Rainwater Tank Program', 'project', 'basic-needs',
 'Clean, reliable drinking water for families through community rainwater tanks.',
 'Families in many villages depend on streams that dry up or become unsafe. Community rainwater tanks give households a dependable supply of clean water and free up hours each day for school and work.',
 'water.jpg', 20),
('repair-crew', 'Island Repair Crew', 'business', 'job-creation',
 'A local crew that builds and repairs water tanks and community structures for pay.',
 'The repair crew trains and employs local workers to install and maintain tanks and village buildings. Income from contracts stays in the community and funds more work.',
 'jobs.jpg', 30),
('community-boats', 'Community Boat Services', 'business', 'job-creation',
 'Boat transport and maintenance that connects remote villages to markets and clinics.',
 'Reliable boats are how people, goods and supplies move between islands. This business keeps boats running and creates skilled work for local crews.',
 'crew.jpg', 40)
ON CONFLICT (slug) DO NOTHING;
