// Small display helpers shared by all views (added to app.locals in index.js).
// Dollar formats: whole dollars ("$250") and with cents ("$250.50").
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// Amounts are stored as integer cents so there is never floating-point rounding in the books.
// Shows cents only when there are some: 25000 -> "$250", 25050 -> "$250.50".
function money(cents) {
  const value = Number(cents) / 100;
  return Number.isInteger(value) ? usd.format(value) : usdCents.format(value);
}

// Formats a date like "Dec 3, 2026". Accepts a Date or a "2026-12-03" string. A plain date string
// gets "T00:00:00" added so it's read as local midnight, not UTC (which could shift it a day).
function dateLong(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(`${value}T00:00:00`);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// Site Content photos are either a file shipped in public/images or one uploaded to the
// library ("media:12", served from the database at /media/12). Turns either into the URL to use
// in <img src>, falling back to the hero photo when nothing is set.
const imageSrc = (value) => (/^media:\d+$/.test(value || '') ? `/media/${value.slice(6)}` : `/assets/images/${value || 'hero.jpg'}`);

// Text typed in Site Content keeps its paragraphs: a blank line starts a new one.
// Returns an array of paragraph strings (empty ones removed) for the view to wrap in <p> tags.
const paragraphs = (text) => String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

// A photo's framing, chosen in Site Content: "c x y zoom". The photo is fitted whole inside its
// box (object-fit: contain), moved x% across and y% down (of the box), then scaled by zoom%.
// Boxes that show it all have the same shape (16:10), so it looks the same everywhere.
// Missing or malformed means the default: the photo fills the box, centred.
const FRAME_RE = /^c (-?\d{1,3}) (-?\d{1,3}) (\d{2,3})$/;
// Reads a framing string into { x, y, zoom }, or null if it's missing or out of range
// (x and y within ±500%, zoom 20%–800%).
function parseFrame(value) {
  const m = FRAME_RE.exec(String(value || ''));
  if (!m) return null;
  const [x, y, zoom] = m.slice(1).map(Number);
  return Math.abs(x) <= 500 && Math.abs(y) <= 500 && zoom >= 20 && zoom <= 800 ? { x, y, zoom } : null;
}
// Inline style for an <img> that fills a 16:10 box which clips it.
// Returns '' (no style, so the CSS default applies) when there is no valid framing.
function photoStyle(value) {
  const fr = parseFrame(value);
  return fr ? `object-fit:contain;transform:translate(${fr.x}%,${fr.y}%) scale(${fr.zoom / 100})` : '';
}

module.exports = { money, dateLong, imageSrc, paragraphs, parseFrame, photoStyle };
