// SR&C logo mark: a line-drawn palm tree on a beach, with the sun and a wave, inside a circle.
// The six drooping palm branches come from SR&C's original logo.
// Drawn on a 48 x 48 grid. Every logo file, the website logo and the app icons are generated
// from this one definition: change it here, then run `node brand/tools/build-brand.js`.

const COLORS = {
  green: '#123f35',      // Reef Green: primary brand colour, logo lines on light backgrounds
  deep: '#0d3029',       // Deep Lagoon: header, footer, dark backgrounds
  gold: '#f2c879',       // Sunrise Gold: the sun, accents and links on dark backgrounds
  teal: '#2f8aa0',       // Lagoon Teal: the wave on light backgrounds
  lightTeal: '#8fd0d4',  // Light Lagoon: the wave on dark backgrounds
  sand: '#ecd08c',       // Beach Sand: warm accent
  shell: '#f8f4e8',      // Shell White: page background
  sage: '#e3eee4',       // Sage: soft panels
};

const PATHS = {
  ring: '<circle cx="24" cy="24" r="22"/>',
  sun: '<circle cx="34.5" cy="13" r="4.8"/>',
  trunk: 'M16.5 37C17.5 31 16.2 25 18.5 18.5',
  fronds: 'M18.5 18.5C15.02 15.02 10.38 15.6 6.32 19.66M18.5 18.5C15.6 13.86 11.54 12.7 8.06 13.86' +
    'M18.5 18.5C17.92 14.44 19.08 11.54 21.98 9.8M18.5 18.5C21.98 15.02 26.04 15.02 28.94 17.34' +
    'M18.5 18.5C22.56 17.34 26.62 19.66 28.36 23.72M18.5 18.5C14.44 17.92 10.96 19.66 8.64 23.72',
  beach: 'M8 37.5C16 34 30 34 40 37.5',
  wave: 'M26 30q2.5-1.8 5 0t5 0',
};

// Colour sets for each version of the logo.
const VARIANTS = {
  color: { line: COLORS.green, sun: COLORS.gold, wave: COLORS.teal, label: 'Full colour, for light backgrounds' },
  reverse: { line: '#ffffff', sun: COLORS.gold, wave: COLORS.lightTeal, label: 'Full colour, for dark backgrounds' },
  black: { line: '#000000', sun: '#000000', wave: '#000000', label: 'One colour black, for printing' },
  white: { line: '#ffffff', sun: '#ffffff', wave: '#ffffff', label: 'One colour white, for dark backgrounds' },
};

// Inner SVG for the 48 x 48 mark (no <svg> wrapper), in the given variant.
function markBody(variant = 'color') {
  const v = VARIANTS[variant];
  return `<g id="mark" fill="none" stroke-linecap="round">` +
    `<circle cx="24" cy="24" r="22" stroke="${v.line}" stroke-width="1.39"/>` +
    `<circle cx="34.5" cy="13" r="4.8" fill="${v.sun}"/>` +
    `<path d="${PATHS.trunk}" stroke="${v.line}" stroke-width="2"/>` +
    `<path d="${PATHS.fronds}" stroke="${v.line}" stroke-width="1.93"/>` +
    `<path d="${PATHS.beach}" stroke="${v.line}" stroke-width="2"/>` +
    `<path d="${PATHS.wave}" stroke="${v.wave}" stroke-width="1.85"/>` +
    `</g>`;
}

module.exports = { COLORS, PATHS, VARIANTS, markBody };
