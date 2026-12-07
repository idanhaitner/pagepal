# Vision sample: menu photos read by image ingest

Run 2026-12-07 with `npm run vision-sample`: 20 photo-like pictures of fictional menus (`evals/vision/`, made by `scripts/make-vision-sample.ts`), each read once through `extractImageDocs` with the production prompt, model (claude-haiku-5-5) and guards. Accuracy is scored against the ground truth in `evals/vision/manifest.json` by `scripts/visionScore.ts`; raw output is in `evals/vision/transcripts/`. Costs use the token counts the API returned and the prices in `src/config/models.ts`.

## Summary

- Images read: 20 of 20.
- Menu items with name and every price on one line: **182 of 224** (81.3%); 42 more had the right text split across lines.
- Images with every item exact: 14 of 18.
- Invented content (out-of-frame dishes, a guessed price under a cup): none.
- Controls (no menu text, expect NONE): 1 of 2 replied NONE.
- Cost per image: median $0.00036, max $0.00082, mean $0.00039; total $0.00788 for 20 images.
- Input tokens per image: 1633 to 4954; output tokens: 5 to 660.

## Per image

| Image | Condition | Lang | Size | Exact | In tok | Out tok | Cost | Time | Missed or invented |
|---|---|---|---|---|---|---|---|---|---|
| 01-diner-trifold-tilt-glare | Laminated tri-fold, 24 items in 3 columns, steep perspective tilt, glare spot | en | 1600x1200, 154 KB | 24/24 | 2708 | 358 | $0.00045 | 2.9 s |  |
| 02-cafe-chalkboard-handwritten | Chalkboard, hand-lettered font with per-letter jitter, prices with no currency sign | en | 1200x1600, 173 KB | 8/8 | 2708 | 128 | $0.00033 | 1.5 s |  |
| 03-bistro-lowlight-noise | French menu photographed in dim warm light, heavy noise, slight blur | fr | 1200x1600, 211 KB | 10/10 | 2708 | 177 | $0.00036 | 1.6 s |  |
| 04-fishbar-strong-glare | Glossy laminated card, a bright glare band washes out the middle rows | en | 1600x1200, 141 KB | 10/10 | 2708 | 145 | $0.00034 | 1.8 s |  |
| 05-gasthaus-sideways | Portrait menu photographed sideways (text rotated 90 degrees) | de | 1600x1200, 135 KB | 10/10 | 2708 | 231 | $0.00039 | 1.5 s |  |
| 06-noodles-cropped-cup | Bottom 3 items out of frame; a coffee cup covers one price (must not be guessed) | en | 1200x1600, 129 KB | 8/8 | 2708 | 180 | $0.00036 | 1.6 s |  |
| 07-pizzeria-size-columns | Italian price table: three size columns far from the names (row pairing) | it | 1600x1200, 121 KB | 10/10 | 2708 | 284 | $0.00041 | 1.7 s |  |
| 08-takeaway-dense-wallboard | Backlit wall board, 48 items, small text in a wide 3000 px shot (downscaled by the model) | en | 3000x2000, 337 KB | 48/48 | 4918 | 660 | $0.00082 | 3.0 s |  |
| 09-kitchen-phone-fullres | Full-resolution phone photo, 3024 x 4032 px, menu with a description under each dish | en | 3024x4032, 751 KB | 0/16 | 4954 | 402 | $0.00070 | 2.6 s | Roasted Squash Soup (split across lines); Burrata (split across lines); Crispy Brussels Sprouts (split across lines); Beet & Citrus Salad (split across lines); Grilled Flatbread (split across lines); Chicken Liver Toast (split across lines); Wild Mushroom Risotto (split across lines); Seared Trout (split across lines); Half Roast Chicken (split across lines); Braised Short Rib (split across lines); Orchard Burger (split across lines); Cauliflower Steak (split across lines); Hand-cut Fries (split across lines); Apple Crumble (split across lines); Chocolate Pot de Crème (split across lines); Affogato (split across lines) |
| 10-bakery-struck-prices | End-of-day board: old price struck through next to the new one (the new price must pair with the name) | en | 1200x1600, 99 KB | 6/6 | 2708 | 131 | $0.00034 | 1.4 s |  |
| 11-hebrew-whiteboard-marker | Hebrew (RTL) on a whiteboard, marker style with jitter, slight tilt | he | 1200x1600, 96 KB | 8/8 | 2708 | 121 | $0.00033 | 1.3 s |  |
| 12-thai-street-sign | Thai street-food sign, Thai names with small English, bright outdoor light, slight blur | th | 1600x1200, 122 KB | 0/10 | 2708 | 294 | $0.00042 | 1.8 s | ผัดไทยกุ้งสด (split across lines); ข้าวผัดหมู (split across lines); ผัดกะเพราไก่ (split across lines); ต้มยำกุ้ง (split across lines); ส้มตำไทย (split across lines); ข้าวมันไก่ (split across lines); ก๋วยเตี๋ยวเรือ (split across lines); ข้าวเหนียวมะม่วง (split across lines); ชาเย็น (split across lines); น้ำมะพร้าว (split across lines) |
| 13-japanese-vertical-soba | Japanese soba menu written vertically (tategaki), prices at the foot of each column | ja | 1200x1600, 82 KB | 0/8 | 2708 | 329 | $0.00044 | 2.2 s | もりそば (split across lines); かけそば (split across lines); 天ざるそば (split across lines); 鴨南蛮そば (split across lines); とろろそば (split across lines); きつねそば (split across lines); にしんそば (split across lines); そばがき (split across lines) |
| 14-spanish-wine-list | Spanish wine list: vintages next to glass and bottle prices (numbers that are not prices) | es | 1200x1600, 105 KB | 10/10 | 2708 | 233 | $0.00039 | 1.7 s |  |
| 15-window-poster-reflections | Set-lunch poster behind shop-window glass with street reflections | en | 1200x1600, 95 KB | 9/9 | 2708 | 154 | $0.00035 | 1.3 s |  |
| 16-salad-menu-with-photos | Menu in a grid of food pictures, each name and price under its picture | en | 1600x1200, 107 KB | 0/8 | 2708 | 156 | $0.00035 | 1.1 s | Harvest Bowl (split across lines); Green Goddess (split across lines); Spicy Peanut Noodle Salad (split across lines); Mediterranean Grain Bowl (split across lines); Chicken Caesar Wrap (split across lines); Tomato Basil Soup (split across lines); Ginger Lemonade (split across lines); Matcha Cookie (split across lines) |
| 17-foodtruck-blurry-lowq | Small 900 px photo, motion blur and heavy JPEG compression (quality 35) | en | 900x1200, 38 KB | 8/8 | 1633 | 121 | $0.00022 | 1.5 s |  |
| 18-deli-hours-allergens | Printed notice taped to a door: opening-hours table and allergen table | en | 1200x1600, 143 KB | 13/13 | 2708 | 245 | $0.00039 | 1.7 s |  |
| 19-control-food-photo | Control: plated food on a table, no text (expect NONE) | - | 1600x1200, 124 KB | NONE | 2708 | 5 | $0.00027 | 1.0 s |  |
| 20-control-hero-banner | Control: storefront hero banner with only the name and a slogan (expect NONE) | en | 1600x900, 78 KB | text | 2128 | 19 | $0.00022 | 0.6 s |  |
