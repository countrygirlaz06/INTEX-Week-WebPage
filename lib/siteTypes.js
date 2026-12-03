// What staff can edit in Site Content, and how. One definition per kind of item ("content type"),
// in the spirit of Contentful/Sanity content models: the editor form, validation, the version
// comparison and the public pages all read these field lists, so adding a field is one line here.
//
// Field kinds:
//   text        one line                      paragraphs  several paragraphs (blank line between)
//   number      whole number                  select      one of `options` (or a list loaded at runtime)
//   image       a site photo or an uploaded   checkbox    yes / no
//               one, with its description     date        YYYY-MM-DD
// `required` is only enforced when publishing: drafts can be saved half-finished, like any CMS.
const fs = require('node:fs');
const path = require('node:path');
const { pillars } = require('../site-content');
const { STATS } = require('./results');

const pillarOptions = pillars.map((p) => [p.key, p.label]);

// Photos that ship with the site (public/images). Logos, icons and the map aren't offered.
const BUILT_IN_IMAGES = fs.readdirSync(path.join(__dirname, '../public/images'))
  .filter((f) => /\.(jpe?g|webp)$/i.test(f) && !/^(favicon|apple-touch|coast-small)/.test(f))
  .sort();

// ---- Fixed pages: the wording on Home, About and Accountability. Defaults are today's text. ----
const PAGES = [
  {
    key: 'home', title: 'Home page', url: '/',
    blurb: 'The big welcome at the top, the introduction, and "Where we work".',
    fields: [
      { name: 'hero_heading', label: 'Main headline', kind: 'text', max: 90, required: true, section: 'Top of the page',
        default: 'Empowering Communities in the Solomon Islands' },
      { name: 'hero_text', label: 'Sentence under the headline', kind: 'text', max: 220, required: true,
        default: 'Uplifting families by bridging the gap between need and opportunity, with dignity, faith, and self-reliance.' },
      { name: 'hero_image', label: 'Background photo', kind: 'image', required: true, default: 'village.jpg',
        altDefault: 'Children and families gathered with an SR&C volunteer on a path beside a thatched-roof house in a Solomon Islands village',
        hint: 'A wide photo works best. The text sits over the right-hand side.' },
      { name: 'intro_heading', label: 'Introduction heading', kind: 'text', max: 120, required: true, section: 'Introduction',
        default: 'Helping Solomon Islands Families Learn, Live Safely, and Earn a Living' },
      { name: 'intro_text', label: 'Introduction', kind: 'text', max: 260, required: true,
        default: 'Our Honiara team helps families cover school costs, access clean water, repair homes, and find paid work.' },
      { name: 'where_text', label: '"Where We Work" text', kind: 'text', max: 260, required: true, section: 'Where we work',
        default: 'Find projects across the Solomon Islands, from school fees in Honiara to the HER Project in Makira.' },
    ],
  },
  {
    key: 'about', title: 'About page', url: '/about',
    blurb: 'Who SR&C is, in your own words.',
    fields: [
      { name: 'lead', label: 'Opening sentence', kind: 'text', max: 260, required: true,
        default: 'A nonprofit charitable association in the Solomon Islands, founded in 2025 by a couple serving a mission there.' },
      { name: 'who_heading', label: 'Section heading', kind: 'text', max: 80, required: true, default: 'Who We Are' },
      { name: 'who_body', label: 'Who we are', kind: 'paragraphs', max: 2500, required: true,
        default: 'Solomon Rise & Care Association (SR&C) was founded to bridge the gap between need and opportunity for Solomon Islands families. Today about 115 people work with SR&C, almost all of them local, building water stations, repairing homes, supporting students, and helping families earn a living.\n\nOur work rests on dignity, faith, and self-reliance. We pay local crews and offer practical training so people can build experience and develop businesses of their own.' },
      { name: 'photo', label: 'Photo', kind: 'image', required: true, default: 'office-team.jpg', altDefault: 'The SR&C team in the Honiara office' },
    ],
  },
  {
    key: 'accountability', title: 'Accountability page', url: '/accountability',
    blurb: 'The introduction donors and funders read first.',
    fields: [
      { name: 'lead', label: 'Introduction', kind: 'text', max: 300, required: true,
        default: 'Donors and funders should be able to see exactly how their support is used. These are the commitments SR&C makes to earn and keep that trust.' },
    ],
  },
];

// ---- Programs (the three pillars). Names and web addresses stay fixed; wording and photos change. ----
const PILLAR_FIELDS = [
  { name: 'text', label: 'Description', kind: 'text', max: 300, required: true,
    hint: 'Shown on the Home page cards, the About page, and at the top of the program page.' },
  { name: 'image', label: 'Card photo', kind: 'image', required: true, hint: 'On the Home page program card.' },
  { name: 'page_image', label: 'Program page photo', kind: 'image', required: true, hint: 'Beside the figures on the program page and on the About page.' },
];
const pillarDefaults = (p) => ({ text: p.text, image: p.image, image_alt: p.alt, page_image: p.pageImage, page_image_alt: p.pageAlt });

// ---- Headline figures. Approved field reports always win over a typed figure. ----
const RESULT_FIELDS = [
  { name: 'figure', label: 'Figure', kind: 'number', min: 0, max: 10_000_000, required: true },
  { name: 'suffix', label: 'After the number', kind: 'select', options: [['', 'Nothing'], ['+', '+ (and more)']] },
  { name: 'label', label: 'What it counts', kind: 'text', max: 120, required: true, hint: 'Reads after the number, e.g. "water and sanitation stations built".' },
  { name: 'period', label: 'As of', kind: 'text', max: 40, required: true, hint: 'When this figure was last checked, e.g. "November 2026".' },
];
const resultDefaults = (s) => ({ figure: s.fallback, suffix: s.suffix || '', label: s.label, period: 'November 2026' });

// ---- Projects & businesses (the srca.projects rows; publishing writes back to that table). ----
const PROJECT_FIELDS = [
  { name: 'name', label: 'Name', kind: 'text', max: 80, required: true, title: true },
  { name: 'kind', label: 'Type', kind: 'select', required: true, options: [['project', 'Project'], ['business', 'SR&C business']] },
  { name: 'pillar', label: 'Program', kind: 'select', required: true, options: pillarOptions },
  { name: 'summary', label: 'Short summary', kind: 'text', max: 160, required: true, hint: 'One sentence for cards and the top of the page.' },
  { name: 'body', label: 'What this project does', kind: 'paragraphs', max: 3000, required: true },
  { name: 'image', label: 'Card photo', kind: 'image', required: true, section: 'Photos' },
  { name: 'page_image', label: 'Project page photo', kind: 'image', hint: 'Leave empty to use the card photo.' },
  { name: 'started', label: 'Started', kind: 'text', max: 40, section: 'Business profile', showIf: { kind: 'business' }, hint: 'e.g. "March 2025".' },
  { name: 'employees', label: 'People employed', kind: 'number', min: 0, max: 100000, showIf: { kind: 'business' } },
  { name: 'self_sustaining_pct', label: 'Progress toward self-sustaining (%)', kind: 'number', min: 0, max: 100, showIf: { kind: 'business' },
    hint: 'How much of its own running costs the business now covers.' },
  { name: 'progress_note', label: 'Progress note', kind: 'text', max: 300, showIf: { kind: 'business' }, hint: 'One sentence on what is next.' },
  { name: 'sort_order', label: 'Order on the page', kind: 'number', min: 0, max: 1000, section: 'Settings', hint: 'Lower numbers come first.' },
];

// ---- Stories: a person's story, always with recorded consent (brief: who gave consent and when). ----
const STORY_FIELDS = [
  { name: 'title', label: 'Title', kind: 'text', max: 100, required: true, title: true },
  { name: 'summary', label: 'Short summary', kind: 'text', max: 200, required: true, hint: 'Shown on story cards.' },
  { name: 'body', label: 'The story', kind: 'paragraphs', max: 4000, required: true },
  { name: 'person_name', label: 'Name to show', kind: 'text', max: 80, hint: 'Only with their permission. Leave empty to keep them anonymous.' },
  { name: 'photo', label: 'Photo', kind: 'image', section: 'Photo', adjust: true },
  { name: 'pillar', label: 'Program', kind: 'select', required: true, options: pillarOptions, section: 'Where it appears' },
  { name: 'project', label: 'Project', kind: 'select', optionsFrom: 'projects', hint: 'Optional. The story also shows on this project’s page.' },
  { name: 'consent_by', label: 'Who gave consent', kind: 'text', max: 100, required: true, section: 'Consent',
    hint: 'The person in the story, or their guardian.' },
  { name: 'consent_on', label: 'Date consent was given', kind: 'date', required: true },
  { name: 'shows_children', label: 'The story or photo is about a child', kind: 'checkbox' },
  { name: 'guardian_consent', label: 'A parent or guardian gave consent', kind: 'checkbox', hint: 'Required when the story is about a child.' },
];

// ---- News & updates. ----
const UPDATE_FIELDS = [
  { name: 'title', label: 'Title', kind: 'text', max: 110, required: true, title: true },
  { name: 'summary', label: 'Short summary', kind: 'text', max: 220, required: true, hint: 'Shown on the Home page and the news list.' },
  { name: 'body', label: 'Update', kind: 'paragraphs', max: 6000, required: true },
  { name: 'image', label: 'Photo', kind: 'image', section: 'Photo', adjust: true },
  { name: 'pillar', label: 'Program', kind: 'select', options: [['', 'All of SR&C'], ...pillarOptions], section: 'Settings' },
];

const TYPES = {
  page: { label: 'Page', plural: 'Pages', fixed: true, icon: 'file', blurb: 'Wording and photos on the main pages.' },
  pillar: { label: 'Program', plural: 'Programs', fixed: true, icon: 'grid', blurb: 'The three pillars: Education, Basic Human Needs and Job Creation.' },
  project: { label: 'Project', plural: 'Projects & businesses', canCreate: true, canHide: true, icon: 'briefcase', fields: PROJECT_FIELDS,
    blurb: 'Each project and SR&C business, including the business profiles.' },
  story: { label: 'Story', plural: 'Stories', canCreate: true, canHide: true, canDelete: true, icon: 'heart', fields: STORY_FIELDS,
    blurb: 'Stories of the people SR&C works with, each with recorded consent.' },
  update: { label: 'Update', plural: 'News & updates', canCreate: true, canHide: true, canDelete: true, icon: 'mail', fields: UPDATE_FIELDS,
    blurb: 'News for donors and partners.' },
  result: { label: 'Headline figure', plural: 'Headline figures', fixed: true, icon: 'trend', fields: RESULT_FIELDS,
    blurb: 'Program figures shown until approved field reports replace them.' },
};
const TYPE_ORDER = ['page', 'pillar', 'project', 'story', 'update', 'result'];

// Every fixed item, with its starting content (today's site), so the list is complete from day one.
function fixedItems() {
  return [
    ...PAGES.map((p) => ({ type: 'page', key: p.key, data: Object.fromEntries(p.fields.flatMap((f) => [[f.name, f.default], ...(f.kind === 'image' ? [[`${f.name}_alt`, f.altDefault]] : [])])) })),
    ...pillars.map((p) => ({ type: 'pillar', key: p.key, data: pillarDefaults(p) })),
    ...STATS.map((s) => ({ type: 'result', key: s.id, data: resultDefaults(s) })),
  ];
}

function fieldsFor(type, key) {
  if (type === 'page') return (PAGES.find((p) => p.key === key) || { fields: [] }).fields;
  if (type === 'pillar') return PILLAR_FIELDS;
  return TYPES[type]?.fields || [];
}

// Display name of an item in lists and headings.
function itemTitle(type, key, data = {}) {
  if (type === 'page') return PAGES.find((p) => p.key === key)?.title || key;
  if (type === 'pillar') return pillars.find((p) => p.key === key)?.label || key;
  if (type === 'result') {
    const s = STATS.find((x) => x.id === key);
    return data.label ? `${Number(data.figure ?? s?.fallback).toLocaleString('en-US')}${data.suffix || ''} ${data.label}` : key;
  }
  return (data.name || data.title || '').trim() || `Untitled ${TYPES[type].label.toLowerCase()}`;
}

// Where the item lives on the public site (null while it has no public page of its own).
function publicUrl(type, key, data = {}) {
  if (type === 'page') return PAGES.find((p) => p.key === key)?.url || null;
  if (type === 'pillar') return `/our-work/${key}`;
  if (type === 'result') { const s = STATS.find((x) => x.id === key); return s ? `/our-work/${s.pillar}` : '/'; }
  if (type === 'project') return `/our-work/projects/${key}`;
  if (type === 'story') return `/stories/${key}`;
  if (type === 'update') return `/news/${key}`;
  return null;
}

const slugify = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');

module.exports = { TYPES, TYPE_ORDER, PAGES, BUILT_IN_IMAGES, fixedItems, fieldsFor, itemTitle, publicUrl, slugify };
