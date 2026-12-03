// Donation form (/donate): reads and checks what the visitor sent.
// Saved as a PLEDGE in srca.donation_pledges. No money moves on this site yet; staff follow up
// (or, once Stripe is connected, the visitor is sent to Stripe Checkout after saving).
const { pillars } = require('./site-content');
const { countries } = require('./inquiries');
const { phoneError } = require('./lib/phone');

const presetAmounts = [50, 100, 250, 500];          // dollars, shown as buttons
const frequencies = { 'one-time': 'One Time', monthly: 'Monthly' };
// Where a gift can go: one of the three pillars, or "where it's needed most".
const designations = [...pillars.map(({ key, label }) => ({ key, label })), { key: 'needed-most', label: 'Where it’s needed most' }];
const MIN_CENTS = 100;            // $1
const MAX_CENTS = 10_000_000;     // $100,000: larger gifts go through the inquiry form

// A form value as trimmed text; anything that isn't text becomes ''.
function readText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// "$1,250.50" -> 125050 cents. Returns null for anything that isn't a plain amount.
function toCents(text) {
  const cleaned = text.replace(/[$,\s]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

// Builds the pledge from the posted form. The amount is either a preset button ($50, $100, ...)
// or "other" with a typed amount; either way it's stored in cents. Unknown frequency or
// designation values fall back to one-time / needed most.
function readPledge(data) {
  const amountChoice = readText(data.amount);
  const customAmount = readText(data.customAmount);
  const frequency = readText(data.frequency);
  const designation = readText(data.designation);
  const country = readText(data.country);
  const preset = presetAmounts.map(String).includes(amountChoice);

  return {
    amountChoice: preset || amountChoice === 'other' ? amountChoice : '',
    customAmount,
    amountCents: preset ? Number(amountChoice) * 100 : amountChoice === 'other' ? toCents(customAmount) : null,
    frequency: Object.hasOwn(frequencies, frequency) ? frequency : 'one-time',
    designation: designations.some(({ key }) => key === designation) ? designation : 'needed-most',
    firstName: readText(data.firstName),
    middleName: readText(data.middleName),
    lastName: readText(data.lastName),
    email: readText(data.email),
    phone: readText(data.phone),
    country: countries.includes(country) ? country : '',
    otherCountry: readText(data.otherCountry),
    state: readText(data.state),
    note: readText(data.note),
    newsletter: data.newsletter === 'yes',
    consent: data.consent === 'yes',
  };
}

// Checks a pledge from readPledge. Returns { fieldName: error message }; empty means it can be saved.
function validatePledge(pledge) {
  const errors = {};
  if (!pledge.amountChoice) errors.amount = 'Choose an amount.';
  else if (pledge.amountCents === null) errors.amount = 'Enter an amount in dollars, like 40 or 40.00.';
  else if (pledge.amountCents < MIN_CENTS) errors.amount = 'The smallest gift we can take is $1.';
  else if (pledge.amountCents > MAX_CENTS) errors.amount = 'For gifts over $100,000, please use the inquiry form so we can talk with you directly.';
  if (!pledge.firstName) errors.firstName = 'Enter your first name.';
  if (!pledge.lastName) errors.lastName = 'Enter your last name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pledge.email)) errors.email = 'Enter a valid email address.';
  if (phoneError(pledge.phone)) errors.phone = phoneError(pledge.phone);
  if (pledge.country === 'Other' && !pledge.otherCountry) errors.otherCountry = 'Enter your country.';
  if (!pledge.consent) errors.consent = 'Confirm that SR&C may email you about this gift.';

  // Length limits (matching the database columns) and no null characters, for every text field.
  for (const [field, limit] of Object.entries({
    firstName: 60, middleName: 60, lastName: 60, email: 254, phone: 40, otherCountry: 120, state: 120, note: 500, customAmount: 20,
  })) {
    if (pledge[field].length > limit) errors[field] = `Use ${limit.toLocaleString('en')} characters or fewer.`;
    if (pledge[field].includes('\0')) errors[field] = 'Remove unsupported characters from this field.';
  }
  return errors;
}

module.exports = { readPledge, validatePledge, presetAmounts, frequencies, designations };
