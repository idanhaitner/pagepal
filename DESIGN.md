---
name: Kirihama-tei demo site
description: A light harbour dining room in daylight. Scope is the Kirihama demo site only (demo-sites/kirihama/*.html, demo-sites/shared/kirihama.css).
colors:
  stone: "#f3ede4"
  stone-2: "#e8dfd1"
  card: "#fbf8f3"
  ink: "#1c2622"
  muted: "#545b55"
  line: "#d9cfbf"
  pine: "#22362d"
  pine-2: "#2f4a3e"
  roe: "#b8461f"
  selection: "#f0cdb9"
typography:
  display:
    fontFamily: "Hiragino Mincho ProN, Hiragino Mincho Pro, Yu Mincho, YuMincho, Noto Serif JP, Noto Serif CJK JP, serif"
    fontSize: "clamp(3rem, 6.4vw, 5.75rem)"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "0.02em"
  headline:
    fontFamily: "Hiragino Mincho ProN, Hiragino Mincho Pro, Yu Mincho, YuMincho, Noto Serif JP, Noto Serif CJK JP, serif"
    fontSize: "clamp(2.6rem, 5.4vw, 4.5rem)"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "0.04em"
  title:
    fontFamily: "Hiragino Mincho ProN, Hiragino Mincho Pro, Yu Mincho, YuMincho, Noto Serif JP, Noto Serif CJK JP, serif"
    fontSize: "clamp(1.5rem, 2.4vw, 2rem)"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.04em"
  dish:
    fontFamily: "Hiragino Mincho ProN, Hiragino Mincho Pro, Yu Mincho, YuMincho, Noto Serif JP, Noto Serif CJK JP, serif"
    fontSize: "1.15rem"
    fontWeight: 600
    letterSpacing: "0.05em"
  wordmark:
    fontFamily: "Hiragino Mincho ProN, Hiragino Mincho Pro, Yu Mincho, YuMincho, Noto Serif JP, Noto Serif CJK JP, serif"
    fontSize: "1.55rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.22em"
  body:
    fontFamily: "Hiragino Sans, Hiragino Kaku Gothic ProN, Yu Gothic, YuGothic, Noto Sans JP, Noto Sans CJK JP, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.95
    letterSpacing: "0.03em"
    fontFeature: "\"palt\" 1"
  label:
    fontFamily: "Hiragino Sans, Hiragino Kaku Gothic ProN, Yu Gothic, YuGothic, Noto Sans JP, Noto Sans CJK JP, sans-serif"
    fontSize: "0.9rem"
    fontWeight: 400
    letterSpacing: "0.08em"
  tag:
    fontFamily: "Hiragino Sans, Hiragino Kaku Gothic ProN, Yu Gothic, YuGothic, Noto Sans JP, Noto Sans CJK JP, sans-serif"
    fontSize: "0.72rem"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0.1em"
rounded:
  focus: "4px"
  note: "1rem"
  photo: "1.25rem"
  panel: "1.5rem"
  pill: "999px"
spacing:
  wrap: "78rem"
  gutter: "clamp(1.25rem, 4vw, 3.5rem)"
  row: "2rem"
  item: "1.25rem"
  section: "clamp(3.5rem, 9vh, 6rem)"
  section-end: "clamp(4rem, 10vh, 6.5rem)"
components:
  button-primary:
    backgroundColor: "{colors.pine}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: ".85rem 1.7rem"
  button-primary-hover:
    backgroundColor: "{colors.pine-2}"
  button-primary-lg:
    backgroundColor: "{colors.pine}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "1.15rem 2.2rem"
  button-primary-on-photo:
    backgroundColor: "{colors.card}"
    textColor: "{colors.pine}"
    rounded: "{rounded.pill}"
    padding: ".85rem 1.7rem"
  text-link:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
  text-link-hover:
    textColor: "{colors.roe}"
  tag:
    textColor: "{colors.pine}"
    typography: "{typography.tag}"
    rounded: "{rounded.pill}"
    padding: ".05rem .6rem"
  note-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.muted}"
    rounded: "{rounded.note}"
    padding: "1.4rem 1.8rem"
  prose-panel:
    backgroundColor: "{colors.card}"
    textColor: "{colors.muted}"
    rounded: "{rounded.panel}"
    padding: "clamp(2rem, 4vw, 3.5rem)"
  nav-link:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
  nav-link-hover:
    textColor: "{colors.roe}"
---

# Design System: Kirihama-tei demo site

Scope: this file describes only the Kirihama-tei (霧浜亭) demo site: `demo-sites/kirihama/{index,menu,access,reservation,photo-menu}.html`, `demo-sites/shared/kirihama.css`, the photos in `demo-sites/shared/kirihama/` and the specials card `demo-sites/kirihama/seasonal-board.png`. The other demo sites (bike-hire, pagestack) and the chat widget have their own looks and are not covered here. Everything is scoped under `body.kh`.

## Overview

**Creative North Star: "The Harbour Dining Room in Daylight"**

Kirihama-tei is the upscale-restaurant category standard, executed with care: a light, warm, photo-led page with one big plated-dish hero, a large Mincho headline carrying one coloured word, a calm top nav and a dark pill reserve button. The owner chose this standard from his own reference screenshot, and that choice (recorded in PRODUCT.md) wins over the earlier direction contract wherever they differ. The site must read as a believable neighbourhood restaurant that a prospect would want to own. It is also the backdrop the chat widget is shown on.

The ground is warm limestone, the text is pine ink, and one salmon-roe orange is held back for a few marks. Photographs set the mood and type sets the order. Generous air, hairline rules and soft photographic shadows do the rest. The build rejects the "Japanese theme" costume of the old site: no washi texture, no seigaiha wave fills, no red hanko stamps, and no Rising Sun rays or other loaded symbols.

Two content rules sit under the whole look. Text inside `<main>` is the bot's knowledge base and its eval sets depend on it, so a redesign changes look, layout and decoration only. Every sentence and price stays verbatim. Photos carry no facts and are set as CSS backgrounds, so the ingest, which reads `<img>` tags as menu images, never sees them.

**Key Characteristics:**
- Light limestone ground, pine ink text, one roe accent used sparingly.
- Every page opens on a full-bleed photograph that fades into the stone ground through gradient masks.
- Mincho (serif) for headings, dish names, prices and the wordmark; Gothic (sans) for body, nav and labels.
- One primary action everywhere: the pine pill ご予約.
- Hairline rules (1px `line`) structure lists and rows; cards are rare and quiet.
- Motion happens once on load: the photo settles, the headline rises.

## Colors

A warm, low-chroma neutral world with one dark green and one restrained orange-red.

### Primary
- **Pine** (`pine`): the colour of action. It fills the pill button, outlines the vegan and vegetarian tags, sets `accent-color`, is the link hover colour, and is the widget's `data-accent` and the `theme-color`. **Pine Lift** (`pine-2`) is its hover only.

### Secondary
- **Salmon Roe** (`roe`): the accent. Its value was deepened from the contract's #c4532d, which reached only 3.97:1 on the limestone ground. At #b8461f, links reach 4.59:1 on `stone` and 5.04:1 on `card`, so inline body links pass WCAG AA as body text. Do not lighten it.

### Neutral
- **Limestone** (`stone`): the page ground, the hero and page-head gradient washes, the mobile header bar.
- **Wet Limestone** (`stone-2`): the placeholder colour behind every photo while it loads.
- **Rice Paper** (`card`): the note card, the prose panel and the inverted footer pill.
- **Pine Ink** (`ink`): headings, the wordmark, nav links, prices, the text link. It is darker and more neutral than the contract's #1f2e28. That keeps it clearly distinct from the pine button colour while holding 13.37:1 on `stone`.
- **Driftwood Grey** (`muted`): all running body text in lists, rows, page-head and hero copy (6.01:1 on `stone`, 6.6:1 on `card`).
- **Hairline Sand** (`line`): every 1px rule, card border, course-title rule and the scrollbar.
- **Roe Blush** (`selection`): text selection only.

### Named Rules
**The Three Places Rule.** Roe appears only on the hero headline's accent word (霧浜亭), the 5px dot under the current nav item, and links, plus their interaction echoes: the brand mark, the focus ring, the caret and link or nav hover. It never fills a button, a background or a block of text. Its rarity is the point.

**The Pine Acts Rule.** Pine is the colour that you press. Anything filled with pine is the reservation call to action. On the dark footer photograph, the pill inverts to Rice Paper with pine text.

## Typography

**Display Font:** Mincho stack (Hiragino Mincho ProN, Yu Mincho, Noto Serif JP, then serif)
**Body Font:** Gothic stack (Hiragino Sans, Hiragino Kaku Gothic ProN, Yu Gothic, Noto Sans JP, then sans-serif)

**Character:** A tall, calm Mincho at weight 600 sets the restaurant's voice. A quiet, widely tracked Gothic with proportional kana (`palt`) and a very open line height (1.95) carries the notices and descriptions.

### Hierarchy
- **Display** (600, `clamp(3rem, 6.4vw, 5.75rem)`, 1.12): the home hero headline only, set in two block lines, the first in roe. On phones it uses `clamp(2.6rem, 12vw, 3.4rem)`.
- **Headline** (600, `clamp(2.6rem, 5.4vw, 4.5rem)`, 1.15): the single h1 of each inner page, set over its photo.
- **Title** (600, `clamp(1.5rem, 2.4vw, 2rem)`, 1.3): section and course headings. It is 1.4rem inside the prose panel and 1.3rem as a row label.
- **Dish** (600, 1.15rem): dish names. Prices use the same Mincho at 1.1rem in ink with tabular numerals.
- **Wordmark** (600, 1.55rem, 0.22em tracking): 霧浜亭 beside the wave mark. The footer repeats it as a giant `aria-hidden` mark (`clamp(3.2rem, 9vw, 6rem)`, 0.2em) in white over the harbour photo.
- **Body** (400, 1rem, 1.95, 0.03em, `palt`): all running text. Measure is capped at about 44 to 46em.
- **Label** (400, 0.9rem, 0.08em): nav links. The text link uses 0.98rem with 0.1em tracking, and the pill uses 0.95rem with 0.12em tracking.
- **Tag** (400, 0.72rem, 0.1em): diet tags such as ヴィーガン.

### Named Rules
**The Serif Speaks For The House Rule.** Mincho is reserved for things the restaurant would print: headings, dish names, prices and the wordmark. Everything functional is Gothic.

## Layout

There is one content column with a maximum width of `wrap`, inset by the fluid `gutter`. Every page follows the same order: a floating header over a photographic opening, content sections, then the harbour footer.

- **Home hero:** full-bleed, `min(100svh, 62rem)` tall. The bowl sits in the right third, and a left-to-right limestone wash (92% to 0 by 58%) keeps the text legible. Text is capped at 34rem.
- **Inner page head:** `clamp(26rem, 64vh, 40rem)` tall. The photo starts 36% from the left and is masked in from both the left and bottom edges. The h1 and lead sit bottom-left, capped at 36rem.
- **Home intro:** a two-column grid of notices beside a tall 4:4.4 photo, with a gap of `clamp(2.5rem, 6vw, 6rem)`.
- **Menu:** each course is a heading with a trailing hairline over a two-column list of dishes. Each dish is a name, an optional tag, a dotted leader and a right-aligned price, with the description underneath.
- **Access and reservation:** label and detail rows (`minmax(10rem, 16rem)` label column) separated by hairlines, with `row` vertical padding.
- **Rhythm:** sections open with `section` padding and close with `section-end` padding. List items breathe at `item` padding.
- **Responsive:** at 960px or below, the header stops floating and becomes a limestone bar with a hairline bottom border. The nav wraps to its own left-aligned row, and the intro and menu collapse to one column. At 720px or below, the hero photo becomes a 44svh block above the text with no wash. The page-head mask becomes bottom-only. Rows stack, and tags drop below the dish name.

## Elevation & Depth

Depth comes from photographs and washes, not from raised surfaces. Pages are flat limestone. Only things that are a photograph or the primary action cast a shadow, and the shadows are long, soft, negative-spread and pine-tinted, like daylight on a table.

### Shadow Vocabulary
- **Table shadow** (`box-shadow: 0 40px 70px -40px rgba(28, 38, 34, .45)`): the home intro photo and the specials card image.
- **Pill rest** (`box-shadow: 0 10px 24px -12px rgba(28, 38, 34, .55)`): the primary pill at rest.
- **Pill lift** (`box-shadow: 0 14px 28px -12px rgba(28, 38, 34, .6)`): the primary pill on hover, with a 1px rise.

### Named Rules
**The Only Photos Cast Shadows Rule.** Cards, the note card and the prose panel are flat with a 1px Hairline Sand border. A shadow means "a real object or the reservation button".

## Shapes

The form language is soft and round. Pills (`pill`) are used for the button, the tags, the skip link and the nav dot. Photos are generously rounded (`photo`). The note card uses `note` and the prose panel uses `panel`. Focus rings get a 4px corner. Full-bleed photographs are never boxed: gradient masks dissolve them into the ground instead of using a hard edge. Rules are always 1px solid `line`, except the menu leader, which is a 1px dotted warm-grey line.

## Components

### Buttons
- **Character:** a single, confident pine pill with a small arrow.
- **Shape:** fully round (`pill`).
- **Primary:** pine fill, white text, Gothic at 0.95rem with 0.12em tracking, and an inline 20px stroke arrow SVG. The same pill appears in the header, the hero (large variant) and the footer.
- **Hover / Focus:** fills Pine Lift, rises 1px and deepens its shadow. The arrow slides 3px right over 0.25 to 0.3s on `cubic-bezier(.16, 1, .3, 1)`. When pressed it scales to 0.98. Focus shows a 2px roe outline offset 3px.
- **On photo:** in the footer, the pill inverts to Rice Paper with pine text, and turns white on hover.
- **Text link (secondary):** ink text with a 1px ink underline border and 0.1em tracking. It turns roe on hover. It sits beside the large pill in the hero.

### Chips
- **Style:** diet tags are small outline pills: a 1px pine border, pine text and the tag type. They sit on the dish name's baseline.

### Cards / Containers
- **Note card:** Rice Paper fill, 1px `line` border, `note` radius, muted list text. It holds the menu's labelling notes.
- **Prose panel:** Rice Paper fill, 1px `line` border, `panel` radius and fluid padding. It holds longer prose blocks.
- **Shadow Strategy:** none (see Elevation).

### Navigation
- **Header:** absolutely positioned over each page's photograph. A three-column grid holds the brand (roe wave mark and ink Mincho wordmark), the centred nav and the pill.
- **Links:** ink Gothic labels at 0.9rem. They turn roe on hover. The current page is weight 600 with a 5px roe dot centred beneath it.
- **Mobile:** the header becomes a static limestone bar, the nav wraps beneath the brand, and the pill shrinks and drops its arrow.

### Menu row (signature)
The menu row reads like a printed お品書き: a Mincho dish name, an optional diet tag, a dotted leader that fills the gap, and a Mincho price in ink. The muted description sits below, and a hairline closes each row. Two columns on desktop, one on tablet and below.

### Notices list
A hairline-ruled list. Each item is indented 3rem behind a short 1.3rem muted dash drawn in CSS. There are no glyph bullets.

### Photo page head and harbour footer
Every page opens on its own dish or harbour photo, loaded as a CSS background on an `aria-hidden` element. The footer is the misty harbour at dawn. It is washed in limestone at the top so it continues the page, and darkened at the bottom for white text. It carries the giant wordmark, the address and the fictional-business notice.

### Specials card (photo-menu)
`seasonal-board.png` is rendered by `scripts/make-menu-image.ts` as a printed card on a table photograph. It uses the same Mincho and Gothic, ink text, the roe wave mark and dot, and the dotted leader. It is the one image on the site that the ingest is meant to read, so it is a real `<img>` with alt text.

## Do's and Don'ts

### Do:
- **Do** keep every sentence, price and list item inside `<main>` verbatim; it is the bot's knowledge base and the evals depend on it. Change look, layout and decoration only.
- **Do** set every photograph as a CSS `background-image` on an `aria-hidden` element, so the ingest (which reads `<img>` as menu images) never reads it. Only the specials card is an `<img>`.
- **Do** make every decorative addition `aria-hidden` and fact-free. Every pictured dish must be on the menu.
- **Do** keep roe to the Three Places (headline accent word, current-nav dot, links) and their hover and focus echoes.
- **Do** keep roe at #b8461f or darker, so links hold at least 4.5:1 on `stone`.
- **Do** use the pine pill for the reservation action and nothing else.
- **Do** dissolve full-bleed photos into the limestone with gradient masks and washes, and keep text over them on the washed side.
- **Do** respect `prefers-reduced-motion`: all animation and transition is switched off.
- **Do** keep the footer's fictional-business notice on every page.

### Don't:
- **Don't** use roe as a fill, a button colour, a price colour or a section background on the web pages.
- **Don't** add the "Japanese theme" costume: washi paper texture, seigaiha wave fills, red hanko stamps, or Rising Sun rays or any other loaded symbol.
- **Don't** add ratings, review counts, testimonials or any fact not already in the knowledge base.
- **Don't** put a photograph in an `<img>` tag on these pages.
- **Don't** add shadows to cards or panels; only photos and the pill cast shadows.
- **Don't** add eyebrow or kicker labels above headings.
