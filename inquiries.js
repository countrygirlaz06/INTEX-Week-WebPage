const { pillars, inquiryTypes, supportTypes } = require('./site-content');

const countries = ['Solomon Islands', 'United States', 'Australia', 'Canada', 'New Zealand', 'United Kingdom', 'Other'];
const givingRanges = ['Under $1,000', '$1,000–$4,999', '$5,000–$24,999', '$25,000 or more', 'Prefer to discuss'];
const sourcePages = ['home', 'about', 'inquiry'];
const organizationRequiredTypes = ['partner', 'university', 'business'];
const organizationTypes = ['funder', ...organizationRequiredTypes];

function readText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function readChoices(value, options) {
  const submitted = Array.isArray(value) ? value : [value];
  return [...new Set(submitted.filter((item) => options.includes(item)))];
}

function readInquiry(data) {
  const type = readText(data.type);
  const source = readText(data.source);
  const country = readText(data.country);
  const isOrganization = organizationTypes.includes(type);
  const isFunding = ['donor', 'funder'].includes(type);

  return {
    type: Object.hasOwn(inquiryTypes, type) ? type : '',
    source: sourcePages.includes(source) ? source : 'inquiry',
    name: readText(data.name),
    email: readText(data.email),
    phone: readText(data.phone),
    organization: isOrganization ? readText(data.organization) : '',
    role: isOrganization ? readText(data.role) : '',
    country: countries.includes(country) ? country : '',
    location: readText(data.location),
    program: type === 'university' ? readText(data.program) : '',
    giving: isFunding && givingRanges.includes(data.giving) ? data.giving : '',
    pillars: readChoices(data.pillars, [...pillars.map(({ key }) => key), 'not-sure']),
    support: readChoices(data.support, Object.keys(supportTypes)),
    message: readText(data.message),
    newsletter: data.newsletter === 'yes',
    consent: data.consent === 'yes',
  };
}

function validateInquiry(inquiry) {
  const errors = {};
  if (!inquiry.type) errors.type = 'Choose an inquiry type.';
  if (!inquiry.name) errors.name = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inquiry.email)) errors.email = 'Enter a valid email address.';
  if (!inquiry.country) errors.country = 'Choose your country.';
  if (inquiry.country === 'Other' && !inquiry.location) errors.location = 'Enter your country.';
  if (organizationRequiredTypes.includes(inquiry.type) ||
      (inquiry.type === 'funder' && (inquiry.organization || inquiry.role))) {
    if (!inquiry.organization) errors.organization = 'Enter your organization.';
    if (!inquiry.role) errors.role = 'Enter your role.';
  }
  if (inquiry.type === 'university' && !inquiry.program) errors.program = 'Enter your university program.';
  if (!inquiry.pillars.length) errors.pillars = 'Choose an area of interest or “Still exploring.”';
  if (!inquiry.support.length) errors.support = 'Choose a kind of support or “Still exploring.”';
  if (!inquiry.message) errors.message = 'Enter a message for the SR&C team.';
  if (!inquiry.consent) errors.consent = 'Confirm that SR&C may contact you about this inquiry.';

  for (const [field, limit] of Object.entries({
    name: 120, email: 254, phone: 40, location: 120, organization: 160, role: 120, program: 160, message: 3000,
  })) {
    if (inquiry[field].length > limit) errors[field] = `Use ${limit.toLocaleString('en')} characters or fewer.`;
    if (inquiry[field].includes('\0')) errors[field] = 'Remove unsupported characters from this field.';
  }
  return errors;
}

module.exports = { readInquiry, validateInquiry, countries, givingRanges, organizationTypes, organizationRequiredTypes };
