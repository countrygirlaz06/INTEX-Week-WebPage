const pillars = [
  { key: 'education', label: 'Education', text: 'Help learners access education and build practical skills for their futures.' },
  { key: 'basic-needs', label: 'Basic human needs', text: 'Support community access to clean water and safe shelter.' },
  { key: 'job-creation', label: 'Job creation', text: 'Create paid work and help people build the experience to run businesses of their own.' },
];

const audiences = [
  { type: 'donor', label: 'Donors', text: 'Ask how your giving can support education, clean water, shelter, or jobs.', action: 'Explore giving', icon: 'heart' },
  { type: 'funder', label: 'Investors & funders', text: 'Discuss institutional funding, project priorities, and how results are reported.', action: 'Discuss funding', icon: 'trend' },
  { type: 'partner', label: 'Partners', text: 'Bring an idea, expertise, or resources from your organization.', action: 'Propose a partnership', icon: 'people' },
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
  email: process.env.SRCA_CONTACT_EMAIL?.trim() || '',
  responseTime: process.env.SRCA_RESPONSE_TIME?.trim() || '',
};

module.exports = { pillars, audiences, inquiryTypes, supportTypes, contact };
