// Inquiry form (/inquiry): reads and checks what the visitor sent. The same two functions are
// used when staff edit an inquiry from the Inquiry CRM, so both follow the same rules.
//   readInquiry(body)       the posted form -> a clean inquiry object (unknown choices dropped)
//   validateInquiry(inq)    -> { fieldName: error message }; empty means it can be saved
const { pillars, inquiryTypes, supportTypes } = require('./site-content');
const { regions } = require('./lib/regions');
const { phoneError } = require('./lib/phone');

// The choices in the form's dropdowns. Anything submitted that isn't on these lists is ignored.
const countries = ['Solomon Islands', 'United States', 'Australia', 'Canada', 'New Zealand', 'United Kingdom', 'Other'];
const givingRanges = ['Under $1,000', '$1,000–$4,999', '$5,000–$24,999', '$25,000 or more', 'Prefer to discuss'];
// Pages the form can be opened from (saved so staff know where the inquiry came from).
const sourcePages = ['home', 'about', 'inquiry'];
// Inquiry types that must name an organization and role. Funders may (but don't have to).
const organizationRequiredTypes = ['partner', 'university', 'business'];
const organizationTypes = ['funder', ...organizationRequiredTypes];

// A form value as trimmed text; anything that isn't text (missing, or an array) becomes ''.
function readText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Checkbox groups: keeps only the submitted values that are real options, without duplicates.
// One ticked box arrives as a string and several as an array, so both are handled.
function readChoices(value, options) {
  const submitted = Array.isArray(value) ? value : [value];
  return [...new Set(submitted.filter((item) => options.includes(item)))];
}

// Builds the inquiry from the posted form. Fields that don't apply to the chosen type are blanked
// (e.g. organization for an individual donor, giving range for a university), so hidden boxes
// on the page can't sneak values in.
function readInquiry(data) {
  const type = readText(data.type);
  const source = readText(data.source);
  const country = readText(data.country);
  const isOrganization = organizationTypes.includes(type);
  const isFunding = ['donor', 'funder'].includes(type);
  const firstName = readText(data.firstName);
  const lastName = readText(data.lastName);
  const state = country === 'Other' ? 'Not applicable' : readText(data.state);

  return {
    type: Object.hasOwn(inquiryTypes, type) ? type : '',
    source: sourcePages.includes(source) ? source : 'inquiry',
    firstName,
    lastName,
    email: readText(data.email),
    phone: readText(data.phone),
    organization: isOrganization ? readText(data.organization) : '',
    role: isOrganization ? readText(data.role) : '',
    country: countries.includes(country) ? country : '',
    otherCountry: readText(data.otherCountry), // only used when country is "Other"
    state: regions[country]?.includes(state) ? state : '', // state / province / region (required dropdown)
    program: type === 'university' ? readText(data.program) : '',
    giving: isFunding && givingRanges.includes(data.giving) ? data.giving : '',
    pillars: readChoices(data.pillars, [...pillars.map(({ key }) => key), 'not-sure']),
    support: readChoices(data.support, Object.keys(supportTypes)),
    message: readText(data.message),
    newsletter: data.newsletter === 'yes',
    consent: data.consent === 'yes',
    // optional call time (ISO string of an open slot); checked against open slots in the route
    callAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(readText(data.callAt)) ? readText(data.callAt) : '',
  };
}

// Checks an inquiry from readInquiry. Returns an error message per problem field, shown beside
// that box on the form.
function validateInquiry(inquiry) {
  const errors = {};
  if (!inquiry.type) errors.type = 'Choose an inquiry type.';
  if (!inquiry.firstName) errors.firstName = 'Enter your first name.';
  if (!inquiry.lastName) errors.lastName = 'Enter your last name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inquiry.email)) errors.email = 'Enter a valid email address.';
  if (phoneError(inquiry.phone)) errors.phone = phoneError(inquiry.phone);
  if (!inquiry.country) errors.country = 'Choose your country.';
  if (inquiry.country && !inquiry.state) errors.state = 'Choose your state, province or region.';
  if (inquiry.country === 'Other' && !inquiry.otherCountry) errors.otherCountry = 'Enter your country.';
  if (organizationRequiredTypes.includes(inquiry.type) ||
      (inquiry.type === 'funder' && (inquiry.organization || inquiry.role))) {
    if (!inquiry.organization) errors.organization = inquiry.type === 'university' ? 'Enter your university.' : 'Enter your organization.';
    if (!inquiry.role) errors.role = 'Enter your role.';
  }
  if (inquiry.type === 'university' && !inquiry.program) errors.program = 'Enter your university program.';
  if (!inquiry.pillars.length) errors.pillars = 'Choose at least one pillar of interest or “Still exploring.”';
  if (!inquiry.support.length) errors.support = 'Choose at least one type of support or “Still exploring.”';
  if (!inquiry.message) errors.message = 'Enter a message for the SR&C team.';
  if (!inquiry.consent) errors.consent = 'Confirm that SR&C may contact you about this inquiry.';

  // Length limits (matching the database columns) and no null characters, for every text field.
  for (const [field, limit] of Object.entries({
    firstName: 60, lastName: 60, email: 254, phone: 40, otherCountry: 120, organization: 160, role: 120, program: 160, message: 3000,
  })) {
    if (inquiry[field].length > limit) errors[field] = `Use ${limit.toLocaleString('en')} characters or fewer.`;
    if (inquiry[field].includes('\0')) errors[field] = 'Remove unsupported characters from this field.';
  }
  return errors;
}

module.exports = { readInquiry, validateInquiry, regions, countries, givingRanges, organizationTypes, organizationRequiredTypes };
