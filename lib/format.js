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

// A photo's framing, chosen in Site Content: "c x y zoom". The photo is fitted whole inside its
// box (object-fit: contain), moved x% across and y% down (of the box), then scaled by zoom%.
// Boxes that show it all have the same shape (16:10), so it looks the same everywhere.
// Missing or malformed means the default: the photo fills the box, centred.
const FRAME_RE = /^c (-?\d{1,3}) (-?\d{1,3}) (\d{2,3})$/;
function parseFrame(value) {
  const m = FRAME_RE.exec(String(value || ''));
  if (!m) return null;
  const [x, y, zoom] = m.slice(1).map(Number);
  return Math.abs(x) <= 500 && Math.abs(y) <= 500 && zoom >= 20 && zoom <= 800 ? { x, y, zoom } : null;
}
// Inline style for an <img> that fills a 16:10 box which clips it.
function photoStyle(value) {
  const fr = parseFrame(value);
  return fr ? `object-fit:contain;transform:translate(${fr.x}%,${fr.y}%) scale(${fr.zoom / 100})` : '';
}

module.exports = { money, dateLong, imageSrc, paragraphs, parseFrame, photoStyle };
