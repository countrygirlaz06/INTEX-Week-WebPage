// What staff can edit in Site Content, and how. One definition per kind of item ("content type"),
// in the spirit of Contentful/Sanity content models: the editor form, validation, the version
// comparison and the public pages all read these field lists, so adding a field is one line here.
//
// Field kinds:
//   text        one line                      paragraphs  several paragraphs (blank line between)
//   number      whole number                  select      one of `options` (or a list loaded at runtime)
//   image       a site photo or an uploaded   checkbox    yes / no
//               one, with its description     date        YYYY-MM-DD
// Text fields may set `format: 'email'` or `format: 'url'` (http/https only); checked on every save.
// `required` is only enforced when publishing: drafts can be saved half-finished, like any CMS.
const fs = require('node:fs');
const path = require('node:path');
const { pillars, org, contact } = require('../site-content');
const { STATS } = require('./results');

// Field definition keys used below:
//   name     the key the value is saved under      label    the text beside the box
//   max      most characters (or highest number)   min      lowest number
//   required must be filled in before publishing   default  the starting value (today's wording)
//   section  starts a new headed group in the form hint     help text under the box
//   showIf   only show this field when another field has that value (e.g. businesses only)
//   title    this field is the item's name in lists
//   adjust   the photo can be repositioned / zoomed (see photoStyle in lib/format.js)

// The pillars as [value, label] pairs for dropdowns.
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
    blurb: 'The introduction, our three commitments, how a result is counted, and the governance documents.',
    fields: [
      { name: 'lead', label: 'Introduction', kind: 'text', max: 300, required: true,
        default: 'Donors and funders should be able to see exactly how their support is used. These are the commitments SR&C makes to earn and keep that trust.' },
      { name: 'commit1_heading', label: 'First commitment: heading', kind: 'text', max: 60, required: true, section: 'Our Commitments',
        default: 'Field-Verified Results' },
      { name: 'commit1_text', label: 'First commitment: text', kind: 'text', max: 300, required: true,
        default: 'Every impact figure on this site comes from an entry recorded in the field and approved by SR&C staff before it is counted.' },
      { name: 'commit2_heading', label: 'Second commitment: heading', kind: 'text', max: 60, required: true, default: 'Registered Charity' },
      { name: 'commit2_text', label: 'Second commitment: text', kind: 'text', max: 300, required: true,
        default: 'SR&C is a charitable trust registered in the Solomon Islands under the Charitable Trust Act, CT 134 of 2026.' },
      { name: 'commit3_heading', label: 'Third commitment: heading', kind: 'text', max: 60, required: true, default: 'Giving You Can See' },
      { name: 'commit3_text', label: 'Third commitment: text', kind: 'text', max: 300, required: true,
        default: 'Partners and funders can log in to view every payment they have made and the projects each one supported.' },
      { name: 'step1_heading', label: 'Step 1: heading', kind: 'text', max: 60, required: true, section: 'How a Result Is Counted',
        default: 'Recorded in the Field' },
      { name: 'step1_text', label: 'Step 1: text', kind: 'text', max: 300, required: true,
        default: 'SR&C field officers log each project activity in the SR&C Field App, including what was done and where it happened.' },
      { name: 'step2_heading', label: 'Step 2: heading', kind: 'text', max: 60, required: true, default: 'Reviewed by Staff' },
      { name: 'step2_text', label: 'Step 2: text', kind: 'text', max: 300, required: true,
        default: 'SR&C staff check each entry for accuracy, then approve it or reject it.' },
      { name: 'step3_heading', label: 'Step 3: heading', kind: 'text', max: 60, required: true, default: 'Published on This Site' },
      { name: 'step3_text', label: 'Step 3: text', kind: 'text', max: 300, required: true,
        default: 'Only approved entries are added to the totals shown on our program pages and impact map.' },
      { name: 'docs_heading', label: 'Heading', kind: 'text', max: 80, required: true, section: 'Governance documents',
        default: 'Request Our Governance Documents' },
      { name: 'docs_intro', label: 'Introduction', kind: 'text', max: 300, required: true,
        default: 'Funders and partners can request the following documents from the SR&C team:' },
      { name: 'docs_list', label: 'Documents', kind: 'paragraphs', max: 1000, required: true, lines: true,
        hint: 'One document per line.', default: 'Board and governance documents\nAnnual and program reports\nFinancial statements' },
    ],
  },
  {
    key: 'founders', title: 'Founders page', url: '/about/founders',
    blurb: 'Corey and Janis Lindley: their story, photos, and why they serve.',
    fields: [
      { name: 'lead', label: 'Opening sentence', kind: 'text', max: 260, required: true,
        default: 'Corey and Janis Lindley founded Solomon Rise & Care Association with local Solomon Islander citizens, and continue to fund its work.' },
      { name: 'intro_heading', label: 'Heading', kind: 'text', max: 80, required: true, section: 'Introduction', default: 'Corey and Janis Lindley' },
      { name: 'intro_text', label: 'Introduction', kind: 'paragraphs', max: 2000, required: true,
        default: 'Corey and Janis Lindley have spent decades helping families around the world build lives of dignity and self-reliance. Together, and with the support of local Solomon Islander citizens, they founded and continue to fund Solomon Rise & Care Association (SRCA) to solve the complex set of humanitarian issues they observed while living in the Solomon Islands on an 18-month mission for The Church of Jesus Christ of Latter-day Saints.' },
      { name: 'intro_image', label: 'Photo', kind: 'image', required: true, default: 'founders-beach.jpg',
        altDefault: 'Corey and Janis Lindley, wearing flower garlands, with a village group of adults and children on a beach in the Solomon Islands' },
      { name: 'person1_heading', label: 'First founder: name', kind: 'text', max: 60, required: true, section: 'The founders', default: 'Corey' },
      { name: 'person1_text', label: 'First founder: about', kind: 'paragraphs', max: 1500, required: true,
        default: 'Corey built his career scaling multiple billion-dollar businesses in the wellness industry, including Nu Skin Enterprises (NYSE: NUS), where he was CFO, and doTERRA International, where he served as both CFO and CEO.' },
      { name: 'person2_heading', label: 'Second founder: name', kind: 'text', max: 60, required: true, default: 'Janis' },
      { name: 'person2_text', label: 'Second founder: about', kind: 'paragraphs', max: 1500, required: true,
        default: 'Janis previously founded and supports several charities, including Bridle Up Hope Mapleton, an equine therapy nonprofit that blends the healing power of connecting with horses with the proven principles of The 7 Habits® to create life-changing experiences for girls and women.' },
      { name: 'why_heading', label: 'Heading', kind: 'text', max: 80, required: true, section: 'Why they serve', default: 'Why They Serve' },
      { name: 'why_text', label: 'Why they serve', kind: 'paragraphs', max: 2500, required: true,
        default: 'They love the people in the Solomon Islands and know that God loves them too. They feel a deep sense of stewardship over the resources that God has blessed them with and are committed to using a portion of those resources to help uplift communities in the Solomon Islands.\n\nCorey and Janis have eight children and 31 grandchildren, and they enjoy running, horse riding, golf, and spending time with their family.' },
      { name: 'why_image', label: 'Photo', kind: 'image', required: true, default: 'founders-water-tank.jpg',
        altDefault: 'Corey and Janis Lindley with local families and children beside a new water tank' },
    ],
  },
  {
    // Shown in the footer on every page, on Accountability, the Privacy Policy, the Inquiry page and in emails.
    key: 'contact', title: 'Contact & organization details', url: '/accountability',
    blurb: 'The named contact person, address, phone numbers, email and registration shown across the site.',
    fields: [
      { name: 'contact_name', label: 'Contact person’s name', kind: 'text', max: 80, section: 'Named contact for donors and partners',
        hint: 'Shown on the Inquiry page. New inquiries go to the staff account with this name, if there is one.', default: contact.name },
      { name: 'contact_role', label: 'Their role', kind: 'text', max: 80, default: contact.role },
      { name: 'contact_email', label: 'Their email', kind: 'text', max: 120, required: true, format: 'email',
        hint: 'Replies to inquiry and gift emails go here. Also shown on the Privacy Policy.', default: contact.email },
      { name: 'response_time', label: 'How soon we reply', kind: 'text', max: 60,
        hint: 'Reads after “will reply”, e.g. “within two working days”. Leave empty to say “as soon as they can”.', default: contact.responseTime },
      { name: 'org_email', label: 'General email', kind: 'text', max: 120, required: true, format: 'email', section: 'Organization details',
        hint: 'In the footer and on the Accountability page.', default: org.email },
      { name: 'phones', label: 'Phone numbers', kind: 'text', max: 120, required: true,
        hint: 'Separate numbers with “or”, e.g. “+677 715 0132 or +677 756 6868”.', default: org.phones },
      { name: 'office_line1', label: 'Office address: first line', kind: 'text', max: 100, required: true, default: org.address[0] },
      { name: 'office_line2', label: 'Office address: second line', kind: 'text', max: 100, required: true,
        hint: 'Town and country.', default: org.address[1] },
      { name: 'mailing_line1', label: 'Mailing address: first line', kind: 'text', max: 100, required: true, default: org.address[2] },
      { name: 'mailing_line2', label: 'Mailing address: second line', kind: 'text', max: 100, required: true,
        hint: 'Town and country.', default: org.address[1] },
      { name: 'registration', label: 'Registration', kind: 'text', max: 120, required: true, section: 'Legal',
        hint: 'On the Accountability page.', default: 'Charitable Trust Act, CT 134 of 2026' },
      { name: 'legal', label: 'Legal line', kind: 'text', max: 200, required: true,
        hint: 'At the bottom of every page and in the Privacy Policy.', default: org.legal },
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
// A pillar's starting content, taken from site-content.js.
const pillarDefaults = (p) => ({ text: p.text, image: p.image, image_alt: p.alt, page_image: p.pageImage, page_image_alt: p.pageAlt });

// ---- Headline figures. Approved field reports always win over a typed figure. ----
const RESULT_FIELDS = [
  { name: 'figure', label: 'Figure', kind: 'number', min: 0, max: 10_000_000, required: true },
  { name: 'suffix', label: 'After the number', kind: 'select', options: [['', 'Nothing'], ['+', '+ (and more)']] },
  { name: 'label', label: 'What it counts', kind: 'text', max: 120, required: true, hint: 'Reads after the number, e.g. "water and sanitation stations built".' },
  { name: 'period', label: 'As of', kind: 'text', max: 40, required: true, hint: 'When this figure was last checked, e.g. "November 2026".' },
];
// A headline figure's starting content, taken from the built-in figures in lib/results.js.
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

// ---- Partners: organizations SR&C works with, listed on the About page. ----
const PARTNER_FIELDS = [
  { name: 'name', label: 'Name', kind: 'text', max: 100, required: true, title: true },
  { name: 'summary', label: 'Short description', kind: 'text', max: 240, required: true, hint: 'One or two sentences on how you work together.' },
  { name: 'website', label: 'Website', kind: 'text', max: 300, format: 'url', hint: 'The full address, starting with https://' },
  { name: 'logo', label: 'Logo', kind: 'image', section: 'Logo', hint: 'Upload it to the Photo Library first.' },
  { name: 'sort_order', label: 'Order on the page', kind: 'number', min: 0, max: 1000, section: 'Settings', hint: 'Lower numbers come first.' },
];

// Every content type and what staff may do with it:
//   fixed      a set list of items (can't add or remove)   canCreate  staff can add new ones
//   canHide    can be unpublished                           canDelete  can be deleted entirely
//   icon       the icon on the Site Content home page      fields     the field list (above)
// Pages and programs have no `fields` here because each page has its own list; see fieldsFor().
const TYPES = {
  page: { label: 'Page', plural: 'Pages', fixed: true, icon: 'file', blurb: 'Wording and photos on the main pages.' },
  pillar: { label: 'Program', plural: 'Programs', fixed: true, icon: 'grid', blurb: 'The three pillars: Education, Basic Human Needs and Job Creation.' },
  project: { label: 'Project', plural: 'Projects & businesses', canCreate: true, canHide: true, icon: 'briefcase', fields: PROJECT_FIELDS,
    blurb: 'Each project and SR&C business, including the business profiles.' },
  story: { label: 'Story', plural: 'Stories', canCreate: true, canHide: true, canDelete: true, icon: 'heart', fields: STORY_FIELDS,
    blurb: 'Stories of the people SR&C works with, each with recorded consent.' },
  update: { label: 'Update', plural: 'News & updates', canCreate: true, canHide: true, canDelete: true, icon: 'mail', fields: UPDATE_FIELDS,
    blurb: 'News for donors and partners.' },
  // noPage: listed on /about, so there's no web address of its own to set.
  partner: { label: 'Partner', plural: 'Partners', canCreate: true, canHide: true, canDelete: true, noPage: true, icon: 'users', fields: PARTNER_FIELDS,
    blurb: 'Organizations SR&C works with, listed on the About page.' },
  result: { label: 'Headline figure', plural: 'Headline figures', fixed: true, icon: 'trend', fields: RESULT_FIELDS,
    blurb: 'SR&C program figures, shown beside the live numbers from approved field reports.' },
};
// The order the types are listed in on the Site Content home page.
const TYPE_ORDER = ['page', 'pillar', 'project', 'story', 'update', 'partner', 'result'];

// Every fixed item, with its starting content (today's site), so the list is complete from day one.
// For pages, each field's default becomes its starting value, and each photo also gets its
// default description (saved as "<name>_alt").
function fixedItems() {
  return [
    ...PAGES.map((p) => ({ type: 'page', key: p.key, data: Object.fromEntries(p.fields.flatMap((f) => [[f.name, f.default], ...(f.kind === 'image' ? [[`${f.name}_alt`, f.altDefault]] : [])])) })),
    ...pillars.map((p) => ({ type: 'pillar', key: p.key, data: pillarDefaults(p) })),
    ...STATS.map((s) => ({ type: 'result', key: s.id, data: resultDefaults(s) })),
  ];
}

// The field list for one item: a page's own fields, the pillar fields, or the type's fields.
function fieldsFor(type, key) {
  if (type === 'page') return (PAGES.find((p) => p.key === key) || { fields: [] }).fields;
  if (type === 'pillar') return PILLAR_FIELDS;
  return TYPES[type]?.fields || [];
}

// Display name of an item in lists and headings.
// A headline figure is named by its figure and label, e.g. "105 water and sanitation stations built".
// Projects, stories, news and partners use their name/title, or "Untitled story" etc. when blank.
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
  if (type === 'partner') return '/about';
  return null;
}

// Turns a title into a web address name: "Café & Shave Ice!" -> "cafe-and-shave-ice".
// It lowercases, removes accents (normalize splits "é" into "e" + an accent mark, which is then
// deleted), turns & into "and", replaces everything else with dashes, and keeps it to 70 characters.
const slugify = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');

module.exports = { TYPES, TYPE_ORDER, PAGES, BUILT_IN_IMAGES, fixedItems, fieldsFor, itemTitle, publicUrl, slugify };
