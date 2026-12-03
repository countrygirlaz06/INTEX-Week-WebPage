// Phone numbers on the public forms: digits only, with an optional leading + for the country code.
// Spaces, dashes, dots and brackets are allowed as separators (people type "+677 715-0132"), but
// letters and other symbols are not. public/js/phone-input.js filters the same set as people type.
const PHONE_CHARS = /^\+?[\d\s().-]+$/;

// Returns an error message for a bad phone number, or '' when it's fine (or left blank).
function phoneError(phone) {
  if (!phone) return ''; // optional on every form
  const digits = phone.replace(/\D/g, '').length;
  if (!PHONE_CHARS.test(phone)) return 'Use numbers only (you can start with + for the country code).';
  if (digits < 5 || digits > 15) return 'Enter a phone number with 5 to 15 digits.';
  return '';
}

module.exports = { phoneError };
