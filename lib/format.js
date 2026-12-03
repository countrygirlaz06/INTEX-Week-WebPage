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

// A photo's framing, chosen in Site Content: "x y zoom" = the focus point (percent across, percent
// down) and zoom (100 = none). Missing or malformed means centred with no zoom.
const FRAME_RE = /^(\d{1,3}) (\d{1,3}) (\d{3})$/;
function parseFrame(value) {
  const m = FRAME_RE.exec(String(value || ''));
  if (!m) return null;
  const [x, y, zoom] = m.slice(1).map(Number);
  return x <= 100 && y <= 100 && zoom >= 100 && zoom <= 250 ? { x, y, zoom } : null;
}
// Inline style for an <img> shown with object-fit: cover inside a box that clips it.
function photoStyle(value) {
  const fr = parseFrame(value);
  if (!fr || (fr.x === 50 && fr.y === 50 && fr.zoom === 100)) return '';
  const at = `${fr.x}% ${fr.y}%`;
  return `object-position:${at}${fr.zoom > 100 ? `;transform:scale(${fr.zoom / 100});transform-origin:${at}` : ''}`;
}

module.exports = { money, dateLong, imageSrc, paragraphs, parseFrame, photoStyle };
