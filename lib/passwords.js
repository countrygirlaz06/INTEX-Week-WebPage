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

const COST = 12;
const MAX_BYTES = 72;
const MIN_LENGTH = 12;

const hash = (password) => bcrypt.hash(password, COST);
const verify = (password, passwordHash) => bcrypt.compare(password, passwordHash);

// A real hash of a throwaway string. We compare against it when an email is unknown so a
// wrong email and a wrong password take about the same time (no account-guessing by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', COST);

const COMMON = new Set(['password1234', 'passwordpassword', 'solomonislands', 'qwertyuiopas', '123456789012', 'letmein123456', 'welcome12345']);

// Returns an error message, or '' when the password is acceptable.
function checkStrength(password, email = '') {
  if (typeof password !== 'string') return 'Enter a password.';
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (Buffer.byteLength(password) > MAX_BYTES) return `Use at most ${MAX_BYTES} bytes (about 70 characters).`;
  if (COMMON.has(password.toLowerCase())) return 'That password is too common. Choose something less guessable.';
  const local = email.split('@')[0].toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) return 'Do not include your email name in your password.';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 2 && password.length < 16) return 'Mix letters with numbers or symbols, or use a longer passphrase (16+ characters).';
  return '';
}

const WORDS = ['Sunrise', 'Coral', 'Lagoon', 'Palm', 'Island', 'Harbor', 'Reef', 'Canoe', 'Tide', 'Frangipani', 'Papaya', 'Breeze', 'Mango', 'Banyan', 'Shell', 'Dolphin'];

// Simple, readable temporary password such as "Coral-Reef-4821". It only works until the
// person sets their own password, and failed attempts lock the account.
function generateTemporaryPassword() {
  const pick = () => WORDS[crypto.randomInt(WORDS.length)];
  return `${pick()}-${pick()}-${crypto.randomInt(1000, 10000)}`;
}

// Returns { token, tokenHash }. Email the token, store only the hash.
function newToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

module.exports = { hash, verify, DUMMY_HASH, checkStrength, generateTemporaryPassword, newToken, hashToken, MIN_LENGTH, MAX_BYTES };
