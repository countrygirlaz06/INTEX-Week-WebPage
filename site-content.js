// Public wording shared by the page templates and the inquiry form.
// `pillars` keeps the same `key` values as before because inquiries.js and the database use them.
const pillars = [
  { key: 'education', label: 'Education', image: 'education-classroom.webp', alt: 'Students in green uniforms gathered inside a classroom',
    text: 'Tuition, uniforms, books and mentoring for children from nursery through Form 7, helping families keep children in school.' },
  { key: 'basic-needs', label: 'Basic Human Needs', image: 'water-tank-installed.webp', alt: 'A rainwater tank raised on a block platform beside a home',
    text: 'Water tanks, toilets, showers and sinks, home repairs, and food support that bring safe water and shelter to families.' },
  { key: 'job-creation', label: 'Job Creation', image: 'water-project-crew.webp', alt: 'A local work crew gathered beside a water tank',
    text: 'Paid work for local crews and new SR&C-owned businesses, with practical training for people who want to run a business of their own.' },
];

// Vision follows the company profile. Mission is condensed for the homepage,
// and Purpose draws on the profile’s core values and approach to service.
const missionStatements = [
  { title: 'Vision', text: 'To uplift families in the Solomon Islands by bridging the gap between need and opportunity, empowering lives of dignity, faith, and self-reliance.' },
  { title: 'Mission', text: 'We serve families through education from nursery to Form 7, housing repairs, clean water and sanitation, and humanitarian aid. We work with The Church of Jesus Christ of Latter-day Saints and charitable donors.' },
  { title: 'Purpose', text: 'Through faith and practical service, we help families build the skills and resources to sustain their own progress. We listen to local communities and work with them one family at a time.' },
];

// The three "Get Involved" cards on Home and on the Donate page.
const audiences = [
  { type: 'donor', label: 'Become a Donor', icon: 'heart', action: 'Request a payment link', href: '/donate/quick',
    text: 'Your gift keeps children in school, puts clean water in family homes, repairs unsafe shelters, and creates paid work for local crews. Choose where your donation goes, and follow the results through approved field updates that show how it was used.' },
  { type: 'funder', label: 'Fund Our Work', icon: 'trend', action: 'Discuss funding', href: '/inquiry?type=funder&source=home',
    text: 'Foundations, family offices, and institutional funders can support SR&C’s programs over several years. We share our governance documents, annual reports, and field-verified results so you can review how funds are used, and we connect you with a named SR&C contact to discuss priorities and submit a proposal.' },
  { type: 'partner', label: 'Partner With Us', icon: 'users', action: 'Propose a partnership', href: '/inquiry?type=partner&source=home',
    text: 'Universities, NGOs, and businesses can offer expertise, student projects, mentoring, or in-kind support that helps Solomon Islanders learn, earn, and grow where they live. Tell us about your idea and we will explore how it fits our programs and local conditions.' },
];

const inquiryTypes = {
  donor: 'Individual donor',
  funder: 'Investor or institutional funder',
  partner: 'Community or nonprofit partner',
  university: 'University partner',
  business: 'Business partner',
  volunteer: 'Volunteer or mentor',
  other: 'Other inquiry',
};

const supportTypes = {
  funding: 'Funding',
  'student-projects': 'Student projects',
  mentoring: 'Mentoring',
  expertise: 'Professional expertise',
  'in-kind': 'In-kind support',
  'not-sure': 'Still exploring',
};

const contact = {
  name: process.env.SRCA_CONTACT_NAME?.trim() || '',
  role: process.env.SRCA_CONTACT_ROLE?.trim() || 'Donor & partner inquiries',
  email: process.env.SRCA_CONTACT_EMAIL?.trim() || 'solomonriseandcare@gmail.com',
  responseTime: process.env.SRCA_RESPONSE_TIME?.trim() || '',
};

// Footer details taken from the SR&C company profile.
const org = {
  name: 'Solomon Rise & Care Association',
  tagline: 'Rising Together, Caring Forever',
  address: ['Unit F, Ace Compound, Kukum Highway', 'Honiara, Solomon Islands', 'PO Box 739'],
  phones: '+677 715 0132 or +677 756 6868',
  legal: 'Registered under CT 134 of 2026, Charitable Trust Act',
};

module.exports = { pillars, missionStatements, audiences, inquiryTypes, supportTypes, contact, org };
