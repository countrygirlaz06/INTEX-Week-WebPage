// Public wording shared by the page templates and the inquiry form.
// `pillars` keeps the same `key` values as before because inquiries.js and the database use them.
// `image` is the home page card; `pageImage` is the photo on the pillar's own page and the About page,
// chosen so it never repeats a project photo shown on the same page.
const pillars = [
  { key: 'education', label: 'Education', image: 'edu.jpg', alt: 'Children sitting and smiling in a plumeria tree',
    pageImage: 'education-students.jpg', pageAlt: 'Students in green school uniforms gathered outside their school with SR&C visitors',
    text: 'Tuition, uniforms, books, and mentoring for children from nursery through Form 7, helping families keep their children in school.' },
  { key: 'basic-needs', label: 'Basic Human Needs', image: 'girls-water-buckets.jpg', alt: 'Two smiling girls with buckets of water outside their home',
    pageImage: 'wash-station.jpg', pageAlt: 'A new water tank and washing sink, with an SR&C crew member and visitors beside it',
    text: 'Water tanks, toilets, showers, sinks, home repairs, and food support that bring safe water and shelter to families.' },
  { key: 'job-creation', label: 'Job Creation', image: 'jobs.jpg', alt: 'SR&C crew members in orange and yellow work shirts beside a water tank',
    pageImage: 'paid-local-crew.jpg', pageAlt: 'An SR&C local crew in work shirts beside a water tank and washroom they built',
    text: 'Paid work for local crews and new SR&C-owned businesses, with practical training for people who want to run a business of their own.' },
];

// The three "Get Involved" cards on Home and on the Donate page.
const audiences = [
  { type: 'donor', short: 'Keep children in school, bring clean water home, and create paid local work. Choose where your gift goes and follow the results.', label: 'Become a Donor', icon: 'heart', action: 'Give Now', href: '/donate#give',
    text: 'Your gift keeps children in school, puts clean water in family homes, repairs unsafe shelters, and creates paid work for local crews. Choose where your donation goes, and follow the results through approved field updates that show how it was used.' },
  { type: 'funder', short: 'Support multi-year programs with full access to governance documents, annual reports, and field-verified results.', label: 'Fund Our Work', icon: 'trend', action: 'Discuss Funding', href: '/inquiry?type=funder&source=home',
    text: 'Foundations, family offices, and institutional funders can support SR&C’s programs over several years. We share our governance documents, annual reports, and field-verified results so you can review how funds are used, and we connect you with a named SR&C contact to discuss priorities and submit a proposal.' },
  { type: 'partner', short: 'Universities, NGOs, and businesses can share expertise, student projects, mentoring, or in-kind support.', label: 'Partner With Us', icon: 'users', action: 'Propose a Partnership', href: '/inquiry?type=partner&source=home',
    text: 'Universities, NGOs, and businesses can offer expertise, student projects, mentoring, or in-kind support that helps Solomon Islanders learn, earn, and grow where they live. Tell us about your idea, and we will explore how it fits our programs and local conditions.' },
];

// Inquiry types: the key saved in the database, and the label shown in the form and the CRM.
const inquiryTypes = {
  donor: 'Individual donor',
  funder: 'Investor or institutional funder',
  partner: 'Community or nonprofit partner',
  university: 'University partner',
  business: 'Business partner',
  volunteer: 'Volunteer or mentor',
  other: 'Other inquiry',
};

// Kinds of support someone can offer on the inquiry form (key saved, label shown).
const supportTypes = {
  funding: 'Funding',
  'student-projects': 'Student projects',
  mentoring: 'Mentoring',
  expertise: 'Professional expertise',
  'in-kind': 'In-kind support',
  'not-sure': 'Still exploring',
};

// Footer details taken from the SR&C company profile.
const org = {
  name: 'Solomon Rise & Care Association',
  tagline: 'Rising Together, Caring Forever',
  address: ['Unit F, Ace Compound, Kukum Highway', 'Honiara, Solomon Islands', 'PO Box 739'],
  phones: '+677 715 0132 or +677 756 6868',
  email: 'solomonriseandcare@gmail.com',
  legal: 'Registered in the Solomon Islands under the Charitable Trust Act, CT 134 of 2026',
};

// The named contact for donors and partners, from environment variables (falling back to the
// general email). Staff can override these in Site Content > Contact & organization details.
const contact = {
  name: process.env.SRCA_CONTACT_NAME?.trim() || '',
  role: process.env.SRCA_CONTACT_ROLE?.trim() || 'Donor & partner inquiries',
  email: process.env.SRCA_CONTACT_EMAIL?.trim() || org.email,
  responseTime: process.env.SRCA_RESPONSE_TIME?.trim() || '',
};

module.exports = { pillars, audiences, inquiryTypes, supportTypes, contact, org };
