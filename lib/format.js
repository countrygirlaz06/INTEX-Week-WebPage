// Small display helpers shared by all views (added to app.locals in index.js).
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// Amounts are stored as integer cents so there is never floating-point rounding in the books.
function money(cents) {
  const value = Number(cents) / 100;
  return Number.isInteger(value) ? usd.format(value) : usdCents.format(value);
}

function dateLong(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(`${value}T00:00:00`);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// Site Content photos are either a file shipped in public/images or one uploaded to the
// library ("media:12", served from the database at /media/12).
const imageSrc = (value) => (/^media:\d+$/.test(value || '') ? `/media/${value.slice(6)}` : `/assets/images/${value || 'hero.jpg'}`);

// Text typed in Site Content keeps its paragraphs: a blank line starts a new one.
const paragraphs = (text) => String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

module.exports = { money, dateLong, imageSrc, paragraphs };
