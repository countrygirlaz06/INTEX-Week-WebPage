# SR&C brand

Logo, colours, fonts and photo guidance for Solomon Rise & Care Association (SRCA), for the website, the Field app and printed materials.

**Start with [brand-guide.pdf](brand-guide.pdf)** (also [brand-guide.html](brand-guide.html)). It covers which logo to use where, clear space and minimum sizes, the colour palette with tested contrast, typography, and photo style.

## Which file do I need?

| I need… | Use |
| --- | --- |
| The logo for a website, slides or a document | `logo/png/srca-logo-color-1200.png`, or `logo/svg/srca-logo-color.svg` for sharp scaling |
| The logo on a dark background | `logo/png/srca-logo-white-1200.png` or `logo/svg/srca-logo-white.svg` |
| The logo for a printer or sign maker | `logo/pdf/srca-logo-color.pdf`, or `srca-logo-black.pdf` for one-colour printing |
| A rubber stamp, photocopy or fax | `logo/pdf/srca-logo-black.pdf` or `srca-icon-black.pdf` |
| A social media profile picture | `logo/png/srca-app-icon-512.png` (the green square icon) |
| A small round icon on its own | `logo/png/srca-icon-color-512.png` or `logo/svg/srca-icon-color.svg` |
| A different size | Open the SVG in a browser, Inkscape or Figma and export the size you need |
| To edit the logo | `logo/source/srca-logo-master.svg`, or change `tools/mark.js` and rebuild (below) |

The logo comes as a **full logo** (palm mark and name) and a compact **icon** (mark only), each in **colour**, **one-colour black** and **one-colour white**, as SVG, PNG and PDF. SVG and PDF files are vectors with the lettering converted to outlines, so no fonts are needed to print them. (`logo/pdf/` also has a colour-on-dark `reverse` version of each.)

## Folders

- `logo/source/`: the editable master, `srca-logo-master.svg`, with every version on one artboard in named layers.
- `logo/svg/`, `logo/png/`, `logo/pdf/`: the full logo and icon in colour, black and white. PNGs are 1200 px wide (full logo) and 512 px (icon).
- Website and Field app files (also in `svg/` and `png/`): `favicon.ico` and `srca-favicon.svg` (browser tab), `srca-icon-reverse.svg` (faded mark in the admin sidebar), `srca-app-icon-180.png` (Apple home screen) and `srca-app-icon-192.png` / `-512.png` (Field app install icons).
- `tools/`: regenerates every file from one drawing.

## Changing the logo

All shapes and colours live in `tools/mark.js`. After editing it:

```
cd brand/tools
npm install            # first time only
node build-brand.js    # rebuilds every file in brand/
node build-brand.js --install   # also updates the website favicon and Field app icons
```

The build needs Google Chrome (or Chromium/Edge); set `CHROME=/path/to/chrome` if it is not found. Lora and Inter are downloaded from Google Fonts on first run.

## Ownership

The SR&C logo, icon, wordmark, all logo files and the brand guide were created for, and are owned by, Solomon Rise & Care Association. SRCA holds all rights to use, change, license and register them. The typefaces Lora and Inter remain under the free SIL Open Font License, which permits their use in the logo.
