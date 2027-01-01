# SPACE brand guidelines

How SPACE looks and is named in the app, in what it exports, and on GitHub.

## The logo

<img src="../brand/logo-full.svg" alt="SPACE: Spatial Planning Analyzer Configuration Engine" height="150">

The logo is the word **SPACE**. The opening under the A's crossbar is a **doorway**, and one dot at
its right side is the doorknob. That's all: the A stays a plain letter. The letters are drawn to
match, not typed in a font; never retype them.

| Version | Files in [`app/brand/`](../brand) | Use it for |
|---|---|---|
| Logo | `logo` | The default. The app, page headers, small places. |
| Full logo, with what the letters stand for | `logo-full` | Where a reader first meets SPACE: report covers, README, slides, posters. |
| Mark, the A alone | `mark` | Where the name is already nearby: the plan editor's top bar, report footers. |

Each comes for light backgrounds (no ending), dark ones (`-dark`), and in one colour: `-white` for
brand blue or photos, `-black` for engraving, laser cutting and stamps. Use the SVG wherever it is
accepted; `logo` and `logo-full` also come as PNG for Word, PowerPoint and email.

### Icons

<img src="../brand/icon.svg" alt="SPACE icon" height="64">

The white A on brand blue.

| File | Use it for |
|---|---|
| `icon.svg` | Any size from 64 px up |
| `icon-small.svg`, `icon-16.png`, `icon-32.png`, `icon-48.png`, `favicon.ico` | Browser tabs and lists. The knob is drawn larger so it still shows. |
| `icon-180.png` | iPhone and iPad home screen (iOS rounds the corners) |
| `icon-192.png`, `icon-512.png` | Android home screen, profile pictures, app stores |
| `icon-maskable-512.png` | Android, which cuts icons to its own shape |
| [`.github/social-preview.png`](../../.github/social-preview.png) | The picture shown when the GitHub link is shared |

### Using it

**Space around it:** at least the width of the A's opening, about half the letters' height.
**Smallest size:** logo 14 px (4 mm) high; full logo 90 px (24 mm) wide on paper and 180 px on
screen, below which the name can't be read; icon 16 px.

**Don't** move, enlarge or colour the doorknob, draw a door in the doorway, recolour the letters,
stretch or rotate the logo, add shadows or outlines, or put the light-background logo on a dark one.

## Name and wording

- **SPACE**, in capitals. It stands for **Spatial Planning Analyzer Configuration Engine**; spell that out
  once, where a reader first meets the name.
- Descriptor: **Makerspace layout & safety**.
- One sentence: "SPACE plans makerspaces: draw the rooms, place the equipment, and check the layout
  for safety and accessibility."
- Write plainly and in sentence case. Say what a check found and how to fix it.
- SPACE recommends; it doesn't approve or certify. Never write "compliant", "certified" or
  "approved" about a result, and keep the [disclaimer](DISCLAIMER.md) with any exported score.

## Colour

| Role | Light | Dark | App variable |
|---|---|---|---|
| Brand blue: icon background, the initials in the full logo, buttons, links | `#2563D8` | `#5AA9FF` | `--accent` |
| Text, and the logo's letters | `#18202E` | `#E6ECF5` | `--text` |
| Secondary text | `#465268` | `#9AA6BD` | `--text-dim` |
| Page background | `#F3F5F9` | `#0E1116` | `--bg` |
| Panel | `#FFFFFF` | `#1A2030` | `--panel` |
| Lines | `#DDE3EC` | `#2E394F` | `--line` |
| Pass | `#16804F` | `#34C98A` | `--good` |
| Check | `#9A5B00` | `#F0B441` | `--warn` |
| Fail | `#C8303F` | `#EF5D6F` | `--bad` |

- Text on brand blue is white in the light theme and `#08111F` in the dark theme and the plan editor.
- Pass, check and fail always come with their word, never colour alone.
- Paper is always the light palette, whatever theme the app is in.
- Heatmap colours carry data. They belong to the simulations, not to the brand.

## Type

- **App:** the system font (`-apple-system`, Segoe UI, Roboto), numbers and sizes in the system
  monospace.
- **PDF report:** Helvetica, which every PDF reader has.
- **Documents and slides:** Segoe UI or Arial.

## Where it applies

| Place | What it carries |
|---|---|
| App: Projects page and top bar | The logo, in the current theme's colours |
| App: plan editor | The dark mark beside "Edit plan" |
| Browser tab and home screen | The icons, listed in `app/site.webmanifest` and the page's head; title "SPACE — Makerspace layout & safety" |
| PDF report | The full logo on the cover, the mark in every footer, the light palette |
| Asset list, printed | The full logo and project name at the top, the light palette |
| JSON and CSV exports | No branding: they are data for other programs |
| GitHub | The full logo and tagline "Know your space. Test the next one." in the README, the logo in the contributing guide, the social preview, the descriptor first in the "About" text |

## Changing the logo

The logo is drawn once, in [`app/js/brand.js`](../js/brand.js). The app and the PDF report read it from
there. After a change run `npm run brand` to rewrite the files; `npm test` fails if the SVG files
don't match the drawing.
