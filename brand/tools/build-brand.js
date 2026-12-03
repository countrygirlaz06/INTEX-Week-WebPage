#!/usr/bin/env node
// Builds every SR&C logo file and the brand guide from brand/tools/mark.js.
//
//   cd brand/tools && npm install        (once: installs opentype.js, used to outline the lettering)
//   node build-brand.js                  (writes everything into brand/)
//   node build-brand.js --install        (also updates the website logo, favicon and Field App icons)
//
// Needs Google Chrome (or Chromium/Edge) for the PNG and PDF exports. Set CHROME=/path/to/chrome if it
// is not found automatically. Fonts (Lora, Inter) are downloaded from Google Fonts on first run.

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');
const opentype = require('opentype.js');
const { COLORS, VARIANTS, markBody } = require('./mark');

const BRAND = path.resolve(__dirname, '..');
const SITE = path.resolve(BRAND, '..');
const OUT = { source: 'logo/source', svg: 'logo/svg', png: 'logo/png', pdf: 'logo/pdf' };
const INSTALL = process.argv.includes('--install');
const NAME = 'Solomon Rise & Care Association';

// ---------- helpers ----------
const write = (rel, data) => {
  const file = path.join(BRAND, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};
// Makes text safe inside SVG/HTML.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// Finds Google Chrome (used headless to turn SVGs into PNGs and PDFs). $CHROME overrides.
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('Chrome not found. Set CHROME=/path/to/chrome and run again.');
  return hit;
}
const CHROME = findChrome();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srca-brand-'));
// Runs headless Chrome with a throwaway profile folder.
const chrome = (args, opts = {}) => execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--user-data-dir=${path.join(TMP, 'profile')}`, ...args], { maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], ...opts });

// ---------- fonts (outlined into the logo so printers never need them installed) ----------
const FONT_DIR = path.join(__dirname, 'fonts');
const FONTS = { lora700: 'Lora:wght@700', inter600: 'Inter:wght@600' };
// Downloads a URL into a Buffer, following redirects.
function get(url) {
  return new Promise((resolve, reject) => https.get(url, (res) => {
    if (res.statusCode >= 300 && res.headers.location) return resolve(get(res.headers.location));
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve(Buffer.concat(chunks)));
  }).on('error', reject));
}
// Downloads the brand fonts from Google Fonts once (kept in FONT_DIR) and loads them, so the
// lettering can be turned into outlines.
async function loadFonts() {
  fs.mkdirSync(FONT_DIR, { recursive: true });
  const out = {};
  for (const [key, family] of Object.entries(FONTS)) {
    const file = path.join(FONT_DIR, key + '.ttf');
    if (!fs.existsSync(file)) {
      const css = (await get(`https://fonts.googleapis.com/css2?family=${family}`)).toString();
      const url = (css.match(/https:[^)]+\.ttf/) || [])[0];
      if (!url) throw new Error('Could not find a TTF for ' + family);
      fs.writeFileSync(file, await get(url));
    }
    out[key] = opentype.loadSync(file);
  }
  return out;
}

// Text -> SVG path data, with optional letter spacing (tracking, in user units).
function textPath(font, str, x, y, size, tracking = 0) {
  if (!tracking) return font.getPath(str, x, y, size, { kerning: true }).toPathData(2);
  let d = ''; let cx = x;
  for (const g of font.stringToGlyphs(str)) {
    d += g.getPath(cx, y, size).toPathData(2);
    cx += (g.advanceWidth / font.unitsPerEm) * size + tracking;
  }
  return d;
}
// How wide a piece of text is at a given size, including letter spacing (tracking).
function textWidth(font, str, size, tracking = 0) {
  if (!tracking) return font.getAdvanceWidth(str, size, { kerning: true });
  return font.stringToGlyphs(str).reduce((w, g) => w + (g.advanceWidth / font.unitsPerEm) * size + tracking, 0) - tracking;
}

// ---------- logo artwork ----------
function wordmark(fonts, variant) {
  const ink = { color: COLORS.green, reverse: '#ffffff', black: '#000000', white: '#ffffff' }[variant];
  const small = { color: COLORS.green, reverse: COLORS.gold, black: '#000000', white: '#ffffff' }[variant];
  const x = 59;
  const L = { size: 17, l1: 18, l2: 34 }; const S = { size: 5.8, track: 1.35, y: 45.6 };
  const width = Math.max(
    textWidth(fonts.lora700, 'Solomon Rise', L.size), textWidth(fonts.lora700, '& Care', L.size),
    textWidth(fonts.inter600, 'ASSOCIATION', S.size, S.track));
  const body = `<g id="wordmark">` +
    `<path fill="${ink}" d="${textPath(fonts.lora700, 'Solomon Rise', x, L.l1, L.size)}${textPath(fonts.lora700, '& Care', x, L.l2, L.size)}"/>` +
    `<path fill="${small}" d="${textPath(fonts.inter600, 'ASSOCIATION', x, S.y, S.size, S.track)}"/></g>`;
  return { body, width: x + width };
}

// Wraps drawing code in a complete, accessible SVG file (with a title for screen readers).
const svgDoc = (vb, w, h, title, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">` +
  `<title>${esc(title)}</title>${body}</svg>\n`;

// The full logo: the mark with the name beside it.
function fullLogo(fonts, variant) {
  const wm = wordmark(fonts, variant); const pad = 1.5;
  const W = +(wm.width + pad * 2).toFixed(2); const H = 48 + pad * 2;
  return { svg: svgDoc(`${-pad} ${-pad} ${W} ${H}`, Math.round(W * 4), Math.round(H * 4), `${NAME} logo`, markBody(variant) + wm.body), W, H };
}
// The mark on its own.
const iconLogo = (variant) => ({ svg: svgDoc('0 0 48 48', 192, 192, `${NAME} icon`, markBody(variant)), W: 48, H: 48 });
// App icon: full-bleed square (the phone or browser rounds the corners), mark kept inside the safe zone.
const appIcon = (rounded) => svgDoc('0 0 48 48', 512, 512, `${NAME} app icon`,
  `<rect width="48" height="48"${rounded ? ' rx="10"' : ''} fill="${COLORS.green}"/>` +
  `<g transform="translate(5.04 5.04) scale(.79)">${markBody('reverse')}</g>`);

// ---------- exports ----------
function renderPngs(jobs) {
  // Draw each SVG onto a canvas at the exact pixel size, then read the PNGs back out of the page.
  const html = `<!doctype html><pre id="out"></pre><script>
    const jobs = ${JSON.stringify(jobs)};
    (async () => { const out = {};
      for (const j of jobs) {
        const img = new Image();
        img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(j.svg)));
        await img.decode();
        const c = document.createElement('canvas'); c.width = j.w; c.height = j.h;
        c.getContext('2d').drawImage(img, 0, 0, j.w, j.h);
        out[j.name] = c.toDataURL('image/png').split(',')[1];
      }
      document.getElementById('out').textContent = JSON.stringify(out);
    })();</script>`;
  const file = path.join(TMP, 'png.html'); fs.writeFileSync(file, html);
  const dom = chrome(['--virtual-time-budget=60000', '--dump-dom', 'file:///' + file.replace(/\\/g, '/')]).toString();
  const json = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"');
  const out = JSON.parse(json);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
}
// The same SVG with a different width and height.
const sized = (svg, w, h) => svg.replace(/width="[\d.]+" height="[\d.]+"/, `width="${w}" height="${h}"`);

// Prints an SVG to a PDF page of exactly its size (in millimetres), for printers.
function renderPdf(svg, widthMm, heightMm, rel) {
  const html = `<!doctype html><style>@page{size:${widthMm}mm ${heightMm}mm;margin:0}html,body{margin:0}
    img{display:block;width:${widthMm}mm;height:${heightMm}mm}</style>
    <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">`;
  const file = path.join(TMP, 'pdf.html'); fs.writeFileSync(file, html);
  const target = path.join(BRAND, rel); fs.mkdirSync(path.dirname(target), { recursive: true });
  chrome(['--no-pdf-header-footer', '--virtual-time-budget=5000', `--print-to-pdf=${target}`, 'file:///' + file.replace(/\\/g, '/')]);
}

function ico(pngs) { // .ico holding PNG images (16, 32, 48 px)
  const head = Buffer.alloc(6 + pngs.length * 16); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + i * 16;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

// ---------- colour contrast (WCAG 2.x) ----------
function lum(hex) {
  const c = hex.replace('#', '').match(/../g).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
// Colour maths for the brand guide: contrast ratio between two colours (accessibility needs 4.5+
// for text), hex to RGB, and an approximate CMYK for print.
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const rgb = (hex) => hex.replace('#', '').match(/../g).map((h) => parseInt(h, 16));
function cmyk(hex) { // simple conversion, a starting point for local printers (always check a proof)
  const [r, g, b] = rgb(hex).map((v) => v / 255); const k = 1 - Math.max(r, g, b);
  if (k === 1) return [0, 0, 0, 100];
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k].map((v) => Math.round(v * 100));
}

// ---------- brand guide ----------
function guide(logos) { // logos: the SVG artwork built above, keyed like "srca-logo-color"
  const PALETTE = [
    ['Reef Green', COLORS.green, 'Primary colour. Logo lines, buttons, headings.'],
    ['Deep Lagoon', COLORS.deep, 'Header, footer and other dark backgrounds.'],
    ['Sunrise Gold', COLORS.gold, 'The sun. Accents, and links on dark backgrounds.'],
    ['Lagoon Teal', COLORS.teal, 'The wave on light backgrounds. Small accents.'],
    ['Light Lagoon', COLORS.lightTeal, 'The wave on dark backgrounds.'],
    ['Beach Sand', COLORS.sand, 'Warm highlight panels and illustrations.'],
    ['Shell White', COLORS.shell, 'Page background.'],
    ['Sage', COLORS.sage, 'Soft panels and tags.'],
  ];
  const PAIRS = [
    ['Body text', '#1b2a26', COLORS.shell], ['Reef Green text', COLORS.green, COLORS.shell], ['Reef Green text', COLORS.green, '#ffffff'],
    ['White text', '#ffffff', COLORS.green], ['White text', '#ffffff', COLORS.deep], ['Sunrise Gold text', COLORS.gold, COLORS.deep],
    ['Reef Green text', COLORS.green, COLORS.sage], ['Deep Lagoon text', COLORS.deep, COLORS.gold], ['Lagoon Teal text', COLORS.teal, '#ffffff'],
    ['Sunrise Gold text', COLORS.gold, '#ffffff'],
  ];
  const rating = (r) => (r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : r >= 3 ? 'AA large text only' : 'Do not use for text');
  const img = (key) => `data:image/svg+xml;base64,${Buffer.from(logos[key].svg).toString('base64')}`;
  const photo = (name) => { const p = path.join(SITE, 'public/images', name); return fs.existsSync(p) ? `data:image/jpeg;base64,${fs.readFileSync(p).toString('base64')}` : ''; };
  const tile = (bg, src, label, h = 64) => `<figure style="background:${bg}"><img src="${img(src)}" style="height:${h}px" alt=""><figcaption>${label}</figcaption></figure>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SR&amp;C Brand Guide</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Lora:wght@600;700&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:14mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:15px/1.6 Inter,system-ui,sans-serif;color:#1b2a26;background:${COLORS.shell}}
main{max-width:980px;margin:0 auto;padding:0 28px 48px}
h1,h2,h3{font-family:Lora,Georgia,serif;color:${COLORS.green};line-height:1.2;margin:0}
h2{font-size:26px;margin:44px 0 6px;padding-top:18px;border-top:2px solid ${COLORS.green};break-after:avoid}
h3{font-size:18px;margin:22px 0 6px}
p{margin:0 0 10px}.lead{font-size:17px;color:#33443f;max-width:70ch}
header{background:${COLORS.deep};color:#fff;padding:36px 28px;margin-bottom:8px}
header .in{max-width:980px;margin:0 auto;display:flex;align-items:center;gap:28px;flex-wrap:wrap}
header h1{color:#fff;font-size:34px}header p{color:#dbe8df;margin:4px 0 0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:12px 0}
.grid.four{grid-template-columns:repeat(4,minmax(0,1fr))}
figure{margin:0;border-radius:12px;padding:22px 16px 12px;border:1px solid #ddd3bd;display:flex;flex-direction:column;align-items:center;gap:12px;break-inside:avoid}
figure img{max-width:100%}figcaption{font-size:12.5px;color:#5b6b66;text-align:center}
figure[style*="${COLORS.deep}"] figcaption,figure[style*="${COLORS.green}"] figcaption{color:#dbe8df}
.sw{border-radius:12px;overflow:hidden;border:1px solid #ddd3bd;background:#fff;break-inside:avoid}
.sw div{height:74px}.sw p{margin:0;padding:10px 12px;font-size:12.5px;line-height:1.5}.sw b{font-size:14px;display:block}
table{width:100%;border-collapse:collapse;font-size:13.5px;margin:8px 0;break-inside:avoid}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #e3dccb}th{font-weight:600;color:${COLORS.green}}
.chip{display:inline-block;padding:3px 10px;border-radius:6px;font-weight:600}
ul{margin:6px 0 12px;padding-left:20px}li{margin-bottom:4px}
.do,.dont{border-radius:12px;padding:14px 18px;break-inside:avoid}.do{background:${COLORS.sage}}.dont{background:#fbe9d9}
.do h3,.dont h3{margin-top:0}
.type{background:#fff;border:1px solid #ddd3bd;border-radius:12px;padding:18px 20px;break-inside:avoid}
.photos{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:10px 0}
.photos img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px}
.files code{font-size:12.5px;background:#fff;padding:1px 5px;border-radius:4px;border:1px solid #e3dccb}
.own{background:${COLORS.green};color:#fff;border-radius:14px;padding:22px 24px;margin-top:20px;break-inside:avoid}
.own h3{color:#fff;margin-top:0}.own p{color:#dbe8df}
@media (max-width:700px){.grid,.grid.four,.photos{grid-template-columns:1fr 1fr}}
</style></head><body>
<header><div class="in"><img src="${img('srca-logo-reverse')}" style="height:96px" alt="${NAME} logo">
<div><h1>Brand Guide</h1><p>How to use the SR&amp;C logo, colours, fonts and photos on the website, the Field app and printed materials.</p></div></div></header>
<main>
<p class="lead" style="margin-top:24px">The SR&amp;C logo shows a palm tree on a beach, with the sun and a wave, inside a circle. It reflects the islands, coast and daily life SR&amp;C serves, using everyday shapes rather than national, church or <i>kastom</i> symbols. The six drooping palm branches come from SR&amp;C’s original logo, so the new brand keeps continuity with what supporters already know.</p>

<h2>1. Logo versions</h2>
<p>There are two logos. Use the <b>full logo</b> wherever there is room. Use the <b>icon</b> where space is small (app icon, favicon, social media profile picture, stamps). Each comes in four versions.</p>
<h3>Full logo</h3>
<div class="grid">
${tile('#ffffff', 'srca-logo-color', 'Colour: light backgrounds')}
${tile(COLORS.deep, 'srca-logo-reverse', 'Colour reversed: dark backgrounds')}
${tile('#ffffff', 'srca-logo-black', 'One colour black: printing, forms, stamps')}
${tile(COLORS.green, 'srca-logo-white', 'One colour white: dark backgrounds, single-colour print')}
</div>
<h3>Icon</h3>
<div class="grid four">
${tile('#ffffff', 'srca-icon-color', 'Colour', 72)}
${tile(COLORS.deep, 'srca-icon-reverse', 'Colour reversed', 72)}
${tile('#ffffff', 'srca-icon-black', 'Black', 72)}
${tile(COLORS.green, 'srca-icon-white', 'White', 72)}
</div>

<h3>Clear space and minimum size</h3>
<ul>
<li><b>Clear space:</b> keep empty space around the logo at least as wide as the sun (one quarter of the icon’s height). No text, edges or other logos inside it.</li>
<li><b>Minimum size:</b> full logo at least <b>35&nbsp;mm</b> wide in print or <b>160&nbsp;px</b> on screen. Icon at least <b>10&nbsp;mm</b> or <b>24&nbsp;px</b>. For 16&nbsp;px favicons use the app icon files, which are drawn on a solid green square.</li>
<li><b>Low-cost printers:</b> use the one colour black version. It is made of solid lines with no shading or gradients, so it prints cleanly on photocopiers, inkjets and rubber stamps.</li>
</ul>
<div class="grid">
<div class="do"><h3>Do</h3><ul><li>Use the supplied files; never retype the name.</li><li>Pick the version that contrasts with the background.</li><li>Scale the logo evenly (lock the proportions).</li><li>On photos, place the logo over a calm, even area, or on a solid band of Deep Lagoon.</li></ul></div>
<div class="dont"><h3>Don’t</h3><ul><li>Stretch, squash, tilt or rotate the logo.</li><li>Change its colours, outline it, or add shadows or glows.</li><li>Redraw the palm, move the sun, or rearrange the words.</li><li>Put the colour logo on dark or busy backgrounds; use the reversed or white version.</li></ul></div>
</div>

<h2>2. Colour palette</h2>
<p>Colours from the coast: deep reef and lagoon greens, the gold of sunrise, and sand and shell neutrals. CMYK values are a starting point for local printers; always check a printed proof.</p>
<div class="grid four">
${PALETTE.map(([n, hex, use]) => { const [r, g, b] = rgb(hex); const [c, m, y, k] = cmyk(hex);
  return `<div class="sw"><div style="background:${hex}"></div><p><b>${n}</b>${hex.toUpperCase()} · RGB ${r} ${g} ${b}<br>CMYK ${c} ${m} ${y} ${k}<br>${use}</p></div>`; }).join('')}
</div>
<h3>Accessible colour pairs</h3>
<p>Text must meet WCAG AA contrast: at least 4.5:1 for normal text and 3:1 for large text (24&nbsp;px, or 19&nbsp;px bold). These ratios are measured from the colour values above.</p>
<table><tr><th>Example</th><th>Text</th><th>Background</th><th>Contrast</th><th>Use</th></tr>
${PAIRS.map(([n, fg, bg]) => { const r = contrast(fg, bg); return `<tr><td><span class="chip" style="color:${fg};background:${bg};border:1px solid #ddd3bd">${n}</span></td><td>${fg.toUpperCase()}</td><td>${bg.toUpperCase()}</td><td>${r.toFixed(2)}:1</td><td>${rating(r)}</td></tr>`; }).join('')}
</table>

<h2>3. Typography</h2>
<p>Both typefaces are free Google Fonts under the SIL Open Font License, so SR&amp;C can use them anywhere, including print and commercial work, at no cost. Download them from fonts.google.com.</p>
<div class="grid">
<div class="type"><p style="font:700 34px/1.1 Lora,Georgia,serif;color:${COLORS.green};margin:0 0 8px">Lora</p><p><b>Headings and the logo name.</b> Bold (700) for titles, Semibold (600) for smaller headings. Fallback: Georgia, serif.</p><p style="font:700 22px Lora,Georgia,serif;color:${COLORS.green}">Rising Together, Caring Forever</p></div>
<div class="type"><p style="font:600 34px/1.1 Inter,sans-serif;color:${COLORS.green};margin:0 0 8px">Inter</p><p><b>Body text, buttons, forms and the Field app.</b> Regular (400) for reading, Semibold (600) for labels and buttons. Fallback: Arial, system-ui, sans-serif.</p><p>Body text 15–17&nbsp;px on screen, 10–11&nbsp;pt in print, line height about 1.6.</p></div>
</div>
<ul><li>Use Title Case for headings, buttons, menu tabs and link labels (“Explore Our Work”, “Our Three Pillars”): capitalise every main word, and keep short words such as “and”, “of”, “to” and “the” lowercase unless they come first or last.</li><li>Write paragraphs, captions and messages in sentence case with full punctuation.</li><li>Use capitals with wide letter spacing only for short labels, like “ASSOCIATION” in the logo.</li></ul>

<h2>4. Photo style</h2>
<div class="photos">${['village.jpg', 'crew.jpg', 'water.jpg'].map((f) => `<img src="${photo(f)}" alt="">`).join('')}</div>
<ul>
<li><b>Real people and real places.</b> Use SR&amp;C’s own photos from its work in the Solomon Islands, not stock images.</li>
<li><b>Dignity first.</b> Show people as capable and in charge of their own lives: working, learning, building, smiling. Avoid images that suggest pity, helplessness or poverty as a spectacle.</li>
<li><b>Local people lead.</b> Feature Solomon Islanders and local crews in the foreground; visitors and missionaries in a supporting role.</li>
<li><b>Consent always.</b> Record consent for every identifiable person. Children need a parent’s or guardian’s consent, as the privacy policy requires. Remove any photo if consent is withdrawn.</li>
<li><b>Natural light, natural colour.</b> Daylight, true skin tones, no heavy filters or dramatic edits. Crop straight; keep horizons level.</li>
<li><b>Respect culture.</b> Ask before photographing church services, ceremonies, custom (kastom) sites or sacred objects, and never use them as decoration.</li>
<li><b>Captions:</b> say where and what (“Families at a new water tank, Guadalcanal”). Name people only with their permission.</li>
<li><b>Formats:</b> landscape 3:2 or 16:9 for website banners, at least 1600&nbsp;px wide; keep originals for print.</li>
</ul>

<h2>5. Files</h2>
<div class="files"><ul>
<li><code>logo/source/</code>: the editable master, <code>srca-logo-master.svg</code>, with every version on one artboard in named layers (opens in Inkscape, Illustrator, Affinity or Figma).</li>
<li><code>logo/svg/</code>, <code>logo/png/</code>, <code>logo/pdf/</code>: the full logo and the icon in colour, one colour black and one colour white. PNGs are 1200&nbsp;px wide (full logo) and 512&nbsp;px (icon); for other sizes, export from the SVG.</li>
<li>Website and Field app files: <code>favicon.ico</code>, <code>srca-favicon.svg</code>, <code>srca-icon-reverse.svg</code> and the <code>srca-app-icon-*.png</code> app icons.</li>
<li><code>tools/</code>: the script that regenerates every file from one drawing (<code>tools/mark.js</code>).</li>
</ul></div>
<div class="own"><h3>Ownership</h3>
<p>The SR&amp;C logo, icon, wordmark, all logo files and this brand guide were created for, and are owned by, Solomon Rise &amp; Care Association (SRCA). SRCA holds all rights to use, change, license and register them. The typefaces Lora and Inter are not owned by SRCA; they remain under the free SIL Open Font License, which permits their use in the logo.</p>
<p>© ${new Date().getFullYear()} Solomon Rise &amp; Care Association. All rights reserved.</p></div>
</main></body></html>`;
}

// ---------- main ----------
(async () => {
  const fonts = await loadFonts();
  const variants = Object.keys(VARIANTS);
  const logos = {};
  for (const v of variants) {
    logos[`srca-logo-${v}`] = fullLogo(fonts, v);
    logos[`srca-icon-${v}`] = iconLogo(v);
  }
  // The brief asks for a full logo and a compact icon, each in colour, one-colour black and one-colour
  // white, as SVG, PNG and PDF, plus an editable source. Those six versions are exported below; the
  // 'reverse' version (colour on dark) is only drawn live on the website from mark.js.
  const BRIEF = ['color', 'black', 'white'];

  // SVG exports: the six brief versions, plus two files only the website uses.
  for (const v of BRIEF) {
    write(`${OUT.svg}/srca-logo-${v}.svg`, logos[`srca-logo-${v}`].svg);
    write(`${OUT.svg}/srca-icon-${v}.svg`, logos[`srca-icon-${v}`].svg);
  }
  write(`${OUT.svg}/srca-favicon.svg`, appIcon(true));                       // website: browser tab icon
  write(`${OUT.svg}/srca-icon-reverse.svg`, logos['srca-icon-reverse'].svg); // website: faded mark, admin sidebar

  // Editable source: every version on one artboard, one named layer each (Inkscape, Illustrator, Affinity, Figma).
  const full = logos['srca-logo-color']; const rowH = 70; const colW = full.W + 30;
  let art = '';
  variants.forEach((v, i) => {
    const bg = (v === 'reverse' || v === 'white') ? COLORS.deep : '#ffffff';
    const y = i * rowH;
    art += `<g id="layer-${v}" inkscape:groupmode="layer" inkscape:label="${VARIANTS[v].label}">` +
      `<rect x="0" y="${y}" width="${colW + 70}" height="${rowH - 6}" fill="${bg}"/>` +
      `<g transform="translate(12 ${y + 8})">${logos[`srca-logo-${v}`].svg.replace(/^<svg[^>]*>|<\/svg>\s*$/g, '').replace(/<title>.*?<\/title>/, '').replace(/id="(mark|wordmark)"/g, `id="$1-${v}-full"`)}</g>` +
      `<g transform="translate(${colW + 8} ${y + 8})">${markBody(v).replace('id="mark"', `id="mark-${v}-icon"`)}</g></g>`;
  });
  write(`${OUT.source}/srca-logo-master.svg`, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 ${colW + 70} ${variants.length * rowH}" width="${(colW + 70) * 4}" height="${variants.length * rowH * 4}"><title>${esc(NAME)} logo master</title>${art}</svg>\n`);

  // PNG exports: the six brief versions at one useful size (full logo 1200 px wide, icon 512 px),
  // plus the website and Field app icons: 180 (Apple home screen), 192 and 512 (Field app install).
  // The 16/32/48 px favicon images are packed into favicon.ico and not kept as separate files.
  const jobs = [];
  for (const v of BRIEF) {
    const f = logos[`srca-logo-${v}`]; const h = Math.round((1200 * f.H) / f.W);
    jobs.push({ name: `srca-logo-${v}-1200`, w: 1200, h, svg: sized(f.svg, 1200, h) });
    jobs.push({ name: `srca-icon-${v}-512`, w: 512, h: 512, svg: sized(logos[`srca-icon-${v}`].svg, 512, 512) });
  }
  for (const s of [512, 192, 180]) jobs.push({ name: `srca-app-icon-${s}`, w: s, h: s, svg: sized(appIcon(false), s, s) });
  for (const s of [16, 32, 48]) jobs.push({ name: `srca-favicon-${s}`, w: s, h: s, svg: sized(appIcon(true), s, s) });
  const pngs = renderPngs(jobs);
  for (const [name, buf] of Object.entries(pngs)) if (!name.startsWith('srca-favicon-')) write(`${OUT.png}/${name}.png`, buf);
  const icoBuf = ico([16, 32, 48].map((size) => ({ size, data: pngs[`srca-favicon-${size}`] })));
  write(`${OUT.png}/favicon.ico`, icoBuf);

  // PDF exports (vector), full logo 120 mm wide, icon 50 mm
  for (const v of variants) {
    const f = logos[`srca-logo-${v}`];
    renderPdf(f.svg, 120, +(120 * f.H / f.W).toFixed(2), `${OUT.pdf}/srca-logo-${v}.pdf`);
    renderPdf(logos[`srca-icon-${v}`].svg, 50, 50, `${OUT.pdf}/srca-icon-${v}.pdf`);
  }

  // Brand guide (HTML + PDF)
  const guideFile = write('brand-guide.html', guide(logos));
  chrome(['--no-pdf-header-footer', '--virtual-time-budget=10000', `--print-to-pdf=${path.join(BRAND, 'brand-guide.pdf')}`, 'file:///' + guideFile.replace(/\\/g, '/')]);

  if (INSTALL) {
    const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(BRAND, from), to); };
    copy(`${OUT.svg}/srca-favicon.svg`, path.join(SITE, 'public/images/favicon.svg'));
    // Faded decorative marks: behind the login card (light page) and in the admin sidebar (dark).
    copy(`${OUT.svg}/srca-icon-color.svg`, path.join(SITE, 'public/images/palm.svg'));
    copy(`${OUT.svg}/srca-icon-reverse.svg`, path.join(SITE, 'public/images/palm-light.svg'));
    copy(`${OUT.png}/favicon.ico`, path.join(SITE, 'public/images/favicon.ico'));
    copy(`${OUT.png}/srca-app-icon-180.png`, path.join(SITE, 'public/images/apple-touch-icon.png'));
    copy(`${OUT.png}/srca-app-icon-192.png`, path.join(SITE, 'public/field/icons/icon-192.png'));
    copy(`${OUT.png}/srca-app-icon-512.png`, path.join(SITE, 'public/field/icons/icon-512.png'));
    copy(`${OUT.png}/srca-app-icon-180.png`, path.join(SITE, 'public/field/icons/apple-touch-icon.png'));
    console.log('Installed favicon, apple-touch icon and Field app icons. Remember to bump CACHE in public/field/sw.js.');
  }
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`Done: 9 PNG + favicon.ico, 8 SVG, ${variants.length * 2} PDF, 1 source file, brand guide.`);
})().catch((e) => { console.error(e); process.exit(1); });
