// Site Content rules that protect the public site: consent, guardian consent for children,
// photo descriptions, the status staff see, and the change comparison in Version History.
// No database needed:  npm run test:site
const test = require('node:test');
const assert = require('node:assert/strict');
const site = require('../lib/siteContent');
const types = require('../lib/siteTypes');
const { imageSrc, paragraphs, photoStyle } = require('../lib/format');

const storyFields = types.fieldsFor('story');
const storyBody = {
  title: 'Mary learns to read', summary: 'A girl in Malaita learns to read.', body: 'Mary is nine.\n\nShe reads every night.',
  pillar: 'education', consent_by: 'Ruth, her mother', consent_on: '2026-11-20',
};

test('a complete story can be published', () => {
  const { values, errors } = site.readForm(storyFields, storyBody, { projects: [] });
  assert.deepEqual(errors, {});
  assert.deepEqual(site.checkPublish('story', storyFields, values), {});
});

test('a story needs a consent record before publishing', () => {
  const { values } = site.readForm(storyFields, { ...storyBody, consent_by: '', consent_on: '' }, { projects: [] });
  const errors = site.checkPublish('story', storyFields, values);
  assert.ok(errors.consent_by);
  assert.ok(errors.consent_on);
});

test('a story about a child needs a guardian’s consent', () => {
  const child = site.readForm(storyFields, { ...storyBody, shows_children: 'yes' }, { projects: [] }).values;
  assert.ok(site.checkPublish('story', storyFields, child).guardian_consent);
  const agreed = site.readForm(storyFields, { ...storyBody, shows_children: 'yes', guardian_consent: 'yes' }, { projects: [] }).values;
  assert.equal(site.checkPublish('story', storyFields, agreed).guardian_consent, undefined);
});

test('consent dates cannot be in the future', () => {
  const { errors } = site.readForm(storyFields, { ...storyBody, consent_on: '2999-01-01' }, { projects: [] });
  assert.ok(errors.consent_on);
});

test('a chosen photo needs a description, and unknown photos are refused', () => {
  const images = new Set(['village.jpg']);
  const withPhoto = site.readForm(storyFields, { ...storyBody, photo: 'village.jpg', photo_alt: '' }, { projects: [], images }).values;
  assert.ok(site.checkPublish('story', storyFields, withPhoto).photo_alt);
  const { errors } = site.readForm(storyFields, { ...storyBody, photo: '../../etc/passwd' }, { projects: [], images });
  assert.ok(errors.photo);
});

test('the business profile is only required for businesses', () => {
  const fields = types.fieldsFor('project');
  const base = { name: 'Café', kind: 'project', pillar: 'job-creation', summary: 'A café.', body: 'It sells food.', image: 'hero.jpg', image_alt: 'The café' };
  const { values } = site.readForm(fields, { ...base, employees: 'lots' }, { projects: [] });
  assert.equal(values.employees, null);
  const pct = site.readForm(fields, { ...base, kind: 'business', self_sustaining_pct: '140' }, { projects: [] });
  assert.ok(pct.errors.self_sustaining_pct);
});

test('photo uploads record consent, and children need a guardian', () => {
  assert.ok(site.readMediaForm({ alt_text: 'Kids', shows_people: 'yes' }).errors.consent_by);
  assert.ok(site.readMediaForm({ alt_text: 'Kids', shows_people: 'yes', consent_by: 'Ruth', consent_on: '2026-11-01', shows_children: 'yes' }).errors.guardian_consent);
  assert.deepEqual(site.readMediaForm({ alt_text: 'A road', shows_people: 'no' }).errors, {});
  assert.ok(site.readMediaForm({ alt_text: '', shows_people: 'no' }).errors.alt_text);
});

test('status shown to staff', () => {
  assert.equal(site.itemState({ status: 'live', has_draft: false }).key, 'live');
  assert.equal(site.itemState({ status: 'live', has_draft: true }).key, 'changed');
  assert.equal(site.itemState({ status: 'draft' }).key, 'draft');
  assert.equal(site.itemState({ status: 'hidden' }).key, 'hidden');
  assert.equal(site.itemState({ status: 'live', withdrawn_at: new Date() }).key, 'withdrawn');
});

test('version comparison marks only the words that changed', () => {
  const parts = site.wordDiff('We built 100 stations', 'We built 105 stations');
  assert.deepEqual(parts.filter((p) => p.op !== 'eq').map((p) => [p.op, p.text]), [['del', '100'], ['ins', '105']]);
  const rows = site.compare(storyFields, storyBody, { ...storyBody, title: 'Mary reads' }, { projects: [] });
  assert.deepEqual(rows.filter((r) => r.changed).map((r) => r.field), ['title']);
});

test('photo addresses and paragraphs', () => {
  assert.equal(imageSrc('media:12'), '/media/12');
  assert.equal(imageSrc('village.jpg'), '/assets/images/village.jpg');
  assert.deepEqual(paragraphs('One.\n\n  Two.\n \nThree.'), ['One.', 'Two.', 'Three.']);
});

test('new page fields start from today’s wording; contact emails and partner websites are checked', () => {
  const acct = types.fieldsFor('page', 'accountability');
  const filled = site.withDefaults(acct, { lead: 'Our lead' });
  assert.equal(filled.lead, 'Our lead');
  assert.equal(filled.commit1_heading, 'Field-Verified Results');
  const contact = types.fieldsFor('page', 'contact');
  assert.ok(site.readForm(contact, { contact_email: 'nobody' }).errors.contact_email);
  assert.equal(site.readForm(contact, { contact_email: 'grace@example.org' }).errors.contact_email, undefined);
  const partner = types.fieldsFor('partner');
  assert.ok(site.readForm(partner, { website: 'javascript:alert(1)' }).errors.website);
  assert.equal(site.readForm(partner, { website: 'https://example.org' }).errors.website, undefined);
  // Unedited, the details are exactly today's (site-content.js).
  const { org, contact: person } = site.orgDetails({ pages: { contact: site.withDefaults(contact, {}) } });
  const content = require('../site-content');
  assert.deepEqual([org.address, org.phones, org.email, org.legal, person.email], [content.org.address, content.org.phones, content.org.email, content.org.legal, content.contact.email]);
});

test('photo framing is kept only when valid, and dropped with the photo', () => {
  const read = (extra) => site.readForm(storyFields, { ...storyBody, photo: 'girls.jpg', photo_alt: 'Two girls', ...extra }, { projects: [] }).values;
  assert.equal(read({ photo_frame: 'c -12 30 150' }).photo_frame, 'c -12 30 150');
  assert.equal(read({ photo_frame: '20 70 150' }).photo_frame, ''); // old format: back to the default
  assert.equal(read({ photo_frame: 'c 900 0 150' }).photo_frame, ''); // moved right off the card
  assert.equal(read({ photo_frame: 'c 0 0 900' }).photo_frame, ''); // too much zoom
  assert.equal(read({ photo_frame: 'c 0 0 100;color:red' }).photo_frame, '');
  assert.equal(read({ photo: '', photo_alt: '', photo_frame: 'c 0 0 150' }).photo_frame, '');
  assert.equal(photoStyle('c -12 30 150'), 'object-fit:contain;transform:translate(-12%,30%) scale(1.5)');
  assert.equal(photoStyle(''), '');
  const rows = site.compare(storyFields, { photo_frame: '' }, { photo_frame: 'c -12 30 150' });
  const row = rows.find((r) => r.field === 'photo_frame');
  assert.ok(row.changed);
  assert.equal(row.beforeText, 'Fills the card, centred');
  assert.equal(row.afterText, 'Zoom 150%, moved 12% left, 30% down');
});
