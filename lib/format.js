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

module.exports = { money, dateLong };
