// Password and token helpers.
//
// Decisions:
// - bcryptjs (pure JavaScript) instead of native bcrypt, so deployment to Elastic Beanstalk
//   never needs a compiler. Cost 12 is a sensible 2026 default for a small server.
// - bcrypt only reads the first 72 bytes of a password, so we reject anything longer rather
//   than silently ignoring the rest.
// - Invitation and reset tokens are random, single use, and stored only as a SHA-256 hash, so
//   a database leak does not leak working links.
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');

const COST = 12;        // bcrypt work factor: each +1 doubles the time to check (and to crack) a hash
const MAX_BYTES = 72;   // bcrypt's limit (see above)
const MIN_LENGTH = 12;  // shortest password allowed

// Turns a password into a salted bcrypt hash for storing (the password itself is never stored).
const hash = (password) => bcrypt.hash(password, COST);
// True when the password typed at log in matches the stored hash.
const verify = (password, passwordHash) => bcrypt.compare(password, passwordHash);

// A real hash of a throwaway string. We compare against it when an email is unknown so a
// wrong email and a wrong password take about the same time (no account-guessing by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', COST);

// Passwords that are long enough but too easy to guess, so they're refused outright.
const COMMON = new Set(['password1234', 'passwordpassword', 'solomonislands', 'qwertyuiopas', '123456789012', 'letmein123456', 'welcome12345']);

// Returns an error message, or '' when the password is acceptable.
function checkStrength(password, email = '') {
  if (typeof password !== 'string') return 'Enter a password.';
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (Buffer.byteLength(password) > MAX_BYTES) return `Use at most ${MAX_BYTES} bytes (about 70 characters).`;
  if (COMMON.has(password.toLowerCase())) return 'That password is too common. Choose something less guessable.';
  // Refuse passwords containing the part of their email before the @ (e.g. "jane.doe").
  const local = email.split('@')[0].toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) return 'Do not include your email name in your password.';
  // Count how many kinds of character it uses: lowercase, uppercase, digits, symbols.
  // A short password needs at least two kinds; 16+ characters is fine with just one.
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 2 && password.length < 16) return 'Mix letters with numbers or symbols, or use a longer passphrase (16+ characters).';
  return '';
}

// Words used to build temporary passwords.
const WORDS = ['Sunrise', 'Coral', 'Lagoon', 'Palm', 'Island', 'Harbor', 'Reef', 'Canoe', 'Tide', 'Frangipani', 'Papaya', 'Breeze', 'Mango', 'Banyan', 'Shell', 'Dolphin'];

// Simple, readable temporary password such as "Coral-Reef-4821". It only works until the
// person sets their own password, and failed attempts lock the account.
// crypto.randomInt is a secure random number generator (Math.random is not safe for passwords).
function generateTemporaryPassword() {
  const pick = () => WORDS[crypto.randomInt(WORDS.length)];
  return `${pick()}-${pick()}-${crypto.randomInt(1000, 10000)}`;
}

// Returns { token, tokenHash }. Email the token, store only the hash.
function newToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
// SHA-256 of a token, as hex. Used both when saving a new token and when checking a clicked link.
// (A fast hash is fine here because tokens are long and random, unlike passwords.)
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

module.exports = { hash, verify, DUMMY_HASH, checkStrength, generateTemporaryPassword, newToken, hashToken, MIN_LENGTH, MAX_BYTES };
