// Generates the vision sample in evals/vision/: 20 photo-like pictures of fictional menus, boards and notices, each
// shot under a different real-world condition (tilt, glare, low light, sideways, a cup over a price, a dense wall board,
// a full-resolution phone photo, blur and heavy JPEG compression, vertical Japanese, ...), plus manifest.json with the
// ground truth that scripts/vision-sample.ts scores the transcriptions against. Rendered by headless Chromium, like
// make-menu-image.ts. Every business is fictional; each picture carries a small "fictional" line.
// Usage: npx tsx scripts/make-vision-sample.ts [fontDir]
//   fontDir (optional, default /tmp/fonts): Caveat/Kalam/Permanent+Marker/Patrick+Hand/Playfair+Display/Oswald .woff2
//   files (latin subset from Google Fonts, OFL). Missing fonts fall back to system fonts; the committed images used them.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

type Item = { name: string; prices: string[]; note?: string; struck?: string };
type Case = {
  id: string;
  condition: string;
  lang: string;
  w: number;
  h: number;
  quality: number;
  /** Device scale factor for the screenshot: the output is w*dsf x h*dsf pixels. */
  dsf?: number;
  items: Item[];
  /** Names that are out of frame: they must not appear in a transcription. */
  hidden?: string[];
  /** Names whose price is covered: the name may appear, but with no price on its line. */
  covered?: string[];
  /** A picture with no menu, hours or policy text: the right answer is NONE. */
  expectNone?: boolean;
  /** The scene: the body HTML, in which `{{sheet}}` is not used; each case builds its own. */
  body: string;
  css?: string;
};

const fontDir = process.argv[2] ?? '/tmp/fonts';
const fontFace = (family: string, file: string) => {
  const p = `${fontDir}/${file}.woff2`;
  return existsSync(p) ? `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${readFileSync(p).toString('base64')}) format("woff2");}` : '';
};
const FONTS = [
  fontFace('Caveat', 'Caveat'),
  fontFace('Kalam', 'Kalam'),
  fontFace('Marker', 'Permanent+Marker'),
  fontFace('PatrickHand', 'Patrick+Hand'),
  fontFace('Playfair', 'Playfair+Display'),
  fontFace('Oswald', 'Oswald'),
].join('\n');

const FICTIONAL = 'Fictional business, test image';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const rows = (items: Item[], cls = 'r') =>
  items.map((i) => `<div class="${cls}"><span class="n">${esc(i.name)}</span><span class="dots"></span><span class="p">${i.prices.map(esc).join(' &nbsp; ')}</span></div>${i.note ? `<div class="d">${esc(i.note)}</div>` : ''}`).join('\n');

// Shared scene pieces: wood table, paper, noise, glare and shadow overlays (added by the page script).
const BASE_CSS = `
${FONTS}
html,body{margin:0;width:100%;height:100%;overflow:hidden}
body{position:relative;font-family:"Liberation Sans",sans-serif}
.table{position:absolute;inset:0;background:
  repeating-linear-gradient(92deg,rgba(0,0,0,.07) 0 3px,transparent 3px 19px),
  repeating-linear-gradient(88deg,rgba(255,255,255,.05) 0 2px,transparent 2px 41px),
  linear-gradient(160deg,#7a5232,#5b3a22 55%,#4a2f1b)}
.paper{position:absolute;background:#fbf7ee;color:#1f1b16;box-shadow:0 18px 40px rgba(0,0,0,.45);}
.r{display:flex;align-items:baseline;gap:8px}
.r .dots{flex:1;border-bottom:2px dotted rgba(0,0,0,.35);transform:translateY(-4px)}
.d{font-size:.72em;opacity:.8;margin:2px 0 10px}
.fict{position:absolute;bottom:10px;right:16px;font-size:12px;opacity:.55}
.glare{position:absolute;pointer-events:none;border-radius:50%;mix-blend-mode:screen}
.shade{position:absolute;inset:0;pointer-events:none;mix-blend-mode:multiply}
canvas.noise{position:absolute;inset:0;pointer-events:none;mix-blend-mode:overlay}
`;

// Seeded noise and per-letter hand jitter, so the images are reproducible.
const PAGE_SCRIPT = `
let s = 1234567;
const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
for (const el of document.querySelectorAll('.jit')) {
  const walk = (node) => {
    for (const c of [...node.childNodes]) {
      if (c.nodeType === 3) {
        const frag = document.createDocumentFragment();
        const parts = el.dataset.words ? c.textContent.split(/( +)/) : [...c.textContent];
        for (const ch of parts) {
          const sp = document.createElement('span');
          // A plain space in its own inline-block collapses to nothing; a no-break space keeps the word gap.
          // (This is a template literal: no regex backslash escapes here.)
          sp.textContent = /^ +$/.test(ch) ? String.fromCharCode(160) : ch;
          sp.style.display = 'inline-block';
          sp.style.transform = 'rotate(' + ((rnd() - .5) * 7).toFixed(1) + 'deg) translateY(' + ((rnd() - .5) * 3).toFixed(1) + 'px)';
          frag.appendChild(sp);
        }
        c.replaceWith(frag);
      } else walk(c);
    }
  };
  walk(el);
}
const amt = Number(document.body.dataset.noise || 0);
if (amt > 0) {
  const c = document.createElement('canvas');
  c.className = 'noise';
  c.width = Math.ceil(innerWidth / 2); c.height = Math.ceil(innerHeight / 2);
  c.style.width = '100%'; c.style.height = '100%'; c.style.opacity = String(amt);
  const g = c.getContext('2d'); const im = g.createImageData(c.width, c.height);
  for (let i = 0; i < im.data.length; i += 4) { const v = rnd() * 255; im.data[i] = im.data[i+1] = im.data[i+2] = v; im.data[i+3] = 255; }
  g.putImageData(im, 0, 0); document.body.appendChild(c);
}
`;

const scene = (opts: { noise?: number; filter?: string; inner: string; overlays?: string }) =>
  `<body data-noise="${opts.noise ?? 0}"><div style="position:absolute;inset:0;filter:${opts.filter ?? 'none'}">${opts.inner}${opts.overlays ?? ''}</div></body>`;

// ---------------------------------------------------------------- cases
const cases: Case[] = [];

// 1. Laminated diner tri-fold, steep tilt, glare.
{
  const breakfast: Item[] = [
    ['Two Eggs Any Style', '$7.25'], ['Buttermilk Pancakes', '$8.50'], ['Blueberry Pancakes', '$9.25'], ['French Toast', '$8.75'],
    ['Corned Beef Hash', '$11.50'], ['Western Omelette', '$10.95'], ['Biscuits & Gravy', '$7.95'], ['Oatmeal Bowl', '$5.50'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  const lunch: Item[] = [
    ['Classic Cheeseburger', '$12.50'], ['Mushroom Swiss Burger', '$13.75'], ['Patty Melt', '$12.95'], ['Club Sandwich', '$11.95'],
    ['BLT', '$9.50'], ['Tuna Melt', '$10.75'], ['Grilled Cheese', '$7.25'], ['Chicken Fried Steak', '$15.50'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  const sides: Item[] = [
    ['Hash Browns', '$3.75'], ['Onion Rings', '$4.95'], ['Side Salad', '$4.25'], ['Cup of Chili', '$5.25'],
    ['Bottomless Coffee', '$2.75'], ['Fresh Orange Juice', '$4.50'], ['Chocolate Malt', '$6.25'], ['Slice of Pie', '$4.95'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  const col = (t: string, its: Item[]) => `<div style="flex:1;padding:0 18px"><h2 style="font-family:Oswald,sans-serif;font-size:30px;margin:0 0 12px;color:#b3261e;letter-spacing:.06em">${t}</h2>${rows(its)}</div>`;
  cases.push({
    id: '01-diner-trifold-tilt-glare', condition: 'Laminated tri-fold, 24 items in 3 columns, steep perspective tilt, glare spot', lang: 'en',
    w: 1600, h: 1200, quality: 82, items: [...breakfast, ...lunch, ...sides],
    css: `.r{font-size:21px;margin:0 0 10px}`,
    body: scene({
      inner: `<div class="table"></div><div class="paper" style="left:110px;top:150px;width:1380px;height:900px;padding:26px 10px;box-sizing:border-box;border-radius:10px;
        transform:perspective(1400px) rotateX(24deg) rotateY(-9deg) rotateZ(-3deg);background:linear-gradient(170deg,#fffdf6,#f1eadb)">
        <h1 style="text-align:center;font-family:Oswald,sans-serif;font-size:46px;margin:0 0 18px;color:#1d3557">HARROW LANE DINER</h1>
        <div style="display:flex">${col('Breakfast', breakfast)}${col('Burgers & Sandwiches', lunch)}${col('Sides & Drinks', sides)}</div>
        <div class="fict">${FICTIONAL}</div></div>`,
      overlays: `<div class="glare" style="left:1020px;top:170px;width:360px;height:240px;background:radial-gradient(closest-side,rgba(255,255,255,.85),rgba(255,255,255,0))"></div>`,
      noise: 0.06,
    }),
  });
}

// 2. Hand-lettered chalkboard, prices without currency.
{
  const items: Item[] = [
    ['Flat White', '3.2'], ['Oat Latte', '3.6'], ['Chai', '3.4'], ['Hot Chocolate', '3.8'],
    ['Banana Bread', '3.9'], ['Cheese Scone', '3.5'], ['Almond Croissant', '3.7'], ['Soup of the Day', '6.5'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  cases.push({
    id: '02-cafe-chalkboard-handwritten', condition: 'Chalkboard, hand-lettered font with per-letter jitter, prices with no currency sign', lang: 'en',
    w: 1200, h: 1600, quality: 80, items,
    css: `.r{font-family:Kalam,PatrickHand,cursive;font-size:44px;color:#f3f0e6;margin:0 0 26px}.r .dots{border:none}`,
    body: scene({
      inner: `<div class="table" style="background:#3a2a1c"></div><div style="position:absolute;left:60px;top:60px;right:60px;bottom:60px;border:22px solid #8a5a33;border-radius:8px;
        background:radial-gradient(ellipse at 40% 30%,#3c4a40,#1e2622 75%);padding:60px 70px;box-sizing:border-box;transform:rotate(1.2deg)">
        <h1 class="jit" style="font-family:Marker,cursive;color:#f6d36b;font-size:68px;margin:0 0 44px;text-align:center">Little Fern Café</h1>
        <div class="jit">${rows(items)}</div>
        <p class="jit" style="font-family:Caveat,cursive;color:#cfd8cc;font-size:34px;margin-top:40px">soup comes with sourdough · ask about oat milk</p>
        <div class="fict" style="color:#cfd8cc">${FICTIONAL}</div></div>`,
      noise: 0.12,
    }),
  });
}

// 3. French bistro menu in low, warm light with sensor noise.
{
  const items: Item[] = [
    ["Soupe à l'oignon gratinée", '9,50 €'], ['Œuf mayonnaise', '6,00 €'], ['Terrine de campagne', '8,50 €'], ['Salade de chèvre chaud', '12,00 €'],
    ['Steak frites', '21,50 €'], ['Confit de canard', '19,80 €'], ['Moules marinières', '16,90 €'], ['Blanquette de veau', '18,50 €'],
    ['Crème brûlée', '7,50 €'], ['Tarte Tatin', '8,00 €'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  cases.push({
    id: '03-bistro-lowlight-noise', condition: 'French menu photographed in dim warm light, heavy noise, slight blur', lang: 'fr',
    w: 1200, h: 1600, quality: 72, items,
    css: `.r{font-family:Playfair,serif;font-size:30px;margin:0 0 20px}`,
    body: scene({
      filter: 'brightness(.42) contrast(.85) sepia(.45) blur(.6px)',
      inner: `<div class="table" style="background:linear-gradient(160deg,#3b2414,#1c1009)"></div><div class="paper" style="left:120px;top:110px;width:960px;height:1380px;padding:70px 80px;box-sizing:border-box;transform:rotate(-2deg)">
        <h1 style="font-family:Playfair,serif;font-size:50px;text-align:center;margin:0">Bistrot des Quatre Lanternes</h1>
        <p style="text-align:center;font-style:italic;margin:6px 0 40px;font-size:22px">Menu du soir</p>${rows(items)}<div class="fict">${FICTIONAL}</div></div>`,
      overlays: `<div class="shade" style="background:radial-gradient(ellipse at 35% 25%,rgba(255,220,160,0) 20%,rgba(20,10,0,.55) 85%)"></div>`,
      noise: 0.22,
    }),
  });
}

// 4. Laminated fish-bar menu with a large glare band over the middle.
{
  const items: Item[] = [
    ['Cod & Chips', '£9.80'], ['Haddock & Chips', '£10.40'], ['Scampi & Chips', '£9.20'], ['Fishcake & Chips', '£6.90'],
    ['Battered Sausage', '£3.10'], ['Mushy Peas', '£1.90'], ['Curry Sauce', '£1.80'], ['Large Chips', '£3.90'],
    ['Pickled Onion', '£0.70'], ['Can of Pop', '£1.50'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  cases.push({
    id: '04-fishbar-strong-glare', condition: 'Glossy laminated card, a bright glare band washes out the middle rows', lang: 'en',
    w: 1600, h: 1200, quality: 82, items,
    css: `.r{font-size:34px;font-weight:700;margin:0 0 14px;font-family:Oswald,sans-serif}`,
    body: scene({
      inner: `<div class="table" style="background:#6d6f73"></div><div class="paper" style="left:240px;top:60px;width:1120px;height:1080px;padding:50px 90px;box-sizing:border-box;background:#e9f3fb;border-radius:14px;transform:rotate(1.5deg)">
        <h1 style="font-family:Oswald,sans-serif;color:#0b4f8a;font-size:58px;text-align:center;margin:0 0 30px">SALTMARSH FISH BAR</h1>${rows(items)}<div class="fict">${FICTIONAL}</div></div>`,
      overlays: `<div class="glare" style="left:420px;top:380px;width:820px;height:260px;transform:rotate(-12deg);background:radial-gradient(closest-side,rgba(255,255,255,.78),rgba(255,255,255,.35) 60%,rgba(255,255,255,0))"></div>`,
      noise: 0.05,
    }),
  });
}

// 5. German menu photographed sideways (rotated 90 degrees).
{
  const items: Item[] = [
    ['Wiener Schnitzel vom Kalb', '24,90 €'], ['Schweinebraten mit Knödel', '17,50 €'], ['Käsespätzle', '13,90 €'], ['Rinderroulade', '19,80 €'],
    ['Bratwurst mit Sauerkraut', '12,40 €'], ['Leberkäse mit Spiegelei', '11,20 €'], ['Gemüsestrudel', '14,60 €'], ['Kartoffelsuppe', '6,80 €'],
    ['Apfelstrudel mit Vanillesoße', '7,40 €'], ['Kaiserschmarrn', '9,90 €'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  cases.push({
    id: '05-gasthaus-sideways', condition: 'Portrait menu photographed sideways (text rotated 90 degrees)', lang: 'de',
    w: 1600, h: 1200, quality: 80, items,
    css: `.r{font-size:30px;margin:0 0 18px;font-family:"Liberation Serif",serif}`,
    body: scene({
      inner: `<div class="table"></div><div class="paper" style="left:300px;top:-180px;width:1000px;height:1440px;padding:70px 80px;box-sizing:border-box;transform:rotate(-90deg) scale(.82)">
        <h1 style="font-family:Playfair,serif;font-size:52px;text-align:center;margin:0 0 6px">Gasthaus Zum Kleinen Ahorn</h1>
        <p style="text-align:center;margin:0 0 36px;font-size:22px">Hauptgerichte · Suppen · Nachspeisen</p>${rows(items)}<div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.06,
    }),
  });
}

// 6. Noodle menu cut off at the bottom edge, and a coffee cup covering one price.
{
  const all: Item[] = [
    ['Spicy Dan Dan Noodles', '$13.50'], ['Beef Brisket Noodle Soup', '$15.75'], ['Wonton Noodle Soup', '$13.25'], ['Garlic Chili Oil Noodles', '$11.95'],
    ['Cold Sesame Noodles', '$10.50'], ['Pork & Chive Dumplings (8)', '$9.75'], ['Veggie Dumplings (8)', '$9.25'], ['Scallion Pancake', '$7.50'],
    ['Smashed Cucumber Salad', '$6.25'], ['Braised Tofu Rice Bowl', '$12.95'], ['Jasmine Milk Tea', '$5.50'], ['Black Sesame Ice Cream', '$6.75'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  const coveredName = 'Garlic Chili Oil Noodles';
  const visible = all.slice(0, 9);
  const hidden = all.slice(9).map((i) => i.name);
  const html = all
    .map((i) => `<div class="r" style="position:relative"><span class="n">${esc(i.name)}</span><span class="dots"></span><span class="p">${esc(i.prices[0]!)}</span>${
      i.name === coveredName ? `<div style="position:absolute;right:-60px;top:-45px;width:200px;height:200px;border-radius:50%;background:radial-gradient(circle at 50% 50%,#2b1a0e 0 38%,#c9b79c 39% 47%,#f3ece0 48% 63%,rgba(0,0,0,.25) 66%,rgba(0,0,0,0) 72%)"></div>` : ''
    }</div>`)
    .join('\n');
  cases.push({
    id: '06-noodles-cropped-cup', condition: 'Bottom 3 items out of frame; a coffee cup covers one price (must not be guessed)', lang: 'en',
    w: 1200, h: 1600, quality: 80, items: visible.filter((i) => i.name !== coveredName), hidden, covered: [coveredName],
    css: `.r{font-size:40px;height:110px;align-items:center;margin:0}.r .dots{transform:none}`,
    body: scene({
      inner: `<div class="table" style="background:linear-gradient(160deg,#c7c2b8,#a19a8d)"></div><div class="paper" style="left:80px;top:395px;width:1040px;height:2100px;padding:60px 70px;box-sizing:border-box">
        <h1 style="font-family:Oswald,sans-serif;font-size:56px;text-align:center;margin:0;height:160px;line-height:120px;color:#a4161a">COPPERPOT NOODLE HOUSE</h1>${html}<div class="fict" style="top:30px;bottom:auto">${FICTIONAL}</div></div>`,
      noise: 0.05,
    }),
  });
}

// 7. Italian pizza table: three size columns far apart from the names.
{
  const items: Item[] = [
    ['Margherita', ['7,00', '9,50', '12,00']], ['Marinara', ['6,00', '8,00', '10,50']], ['Diavola', ['8,50', '11,00', '14,00']],
    ['Quattro Formaggi', ['9,00', '11,50', '14,50']], ['Capricciosa', ['9,00', '12,00', '15,00']], ['Ortolana', ['8,00', '10,50', '13,50']],
    ['Prosciutto e Funghi', ['8,50', '11,50', '14,50']], ['Bufalina', ['10,00', '13,00', '16,50']], ['Tonno e Cipolla', ['8,50', '11,00', '14,00']],
    ['Calzone Ripieno', ['9,50', '—', '—']],
  ].map(([name, p]) => ({ name: name as string, prices: (p as string[]).filter((x) => x !== '—') }));
  const tr = items.map((i) => `<tr><td>${esc(i.name)}</td>${(i.prices.length === 3 ? i.prices : [...i.prices, '—', '—']).map((p) => `<td class="pp">${p}</td>`).join('')}</tr>`).join('');
  cases.push({
    id: '07-pizzeria-size-columns', condition: 'Italian price table: three size columns far from the names (row pairing)', lang: 'it',
    w: 1600, h: 1200, quality: 80, items,
    css: `table{width:100%;border-collapse:collapse;font-size:30px}td{padding:9px 0;border-bottom:1px solid #d9cbb0}td.pp{text-align:right;width:150px}th{text-align:right;font-size:24px;color:#7a2e0e}th:first-child{text-align:left}`,
    body: scene({
      inner: `<div class="table"></div><div class="paper" style="left:150px;top:70px;width:1300px;height:1060px;padding:46px 80px;box-sizing:border-box;transform:perspective(1600px) rotateX(10deg) rotateZ(-1.5deg)">
        <h1 style="font-family:Playfair,serif;font-size:52px;text-align:center;margin:0 0 20px;color:#7a2e0e">Pizzeria Il Gufo Rosso</h1>
        <table><tr><th>Pizze</th><th>Piccola</th><th>Media</th><th>Grande</th></tr>${tr}</table><div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.05,
    }),
  });
}

// 8. Dense backlit wall board, 48 items, small text in a wide shot.
{
  const names = [
    'Fried Rice', 'Egg Noodles', 'Chicken Chow Mein', 'Beef Chow Mein', 'Sweet & Sour Chicken', 'Lemon Chicken', 'Kung Pao Chicken', 'Chicken Curry',
    'Beef in Black Bean', 'Crispy Chilli Beef', 'Pork Ribs', 'Char Siu Pork', 'Salt & Pepper Squid', 'King Prawn Curry', 'Prawn Crackers', 'Spring Rolls (4)',
    'Veg Spring Rolls (4)', 'Chicken Satay (4)', 'Hot & Sour Soup', 'Wonton Soup', 'Chicken Corn Soup', 'Mixed Veg Stir Fry', 'Tofu & Greens', 'Egg Fried Rice',
    'Special Fried Rice', 'Singapore Noodles', 'Chicken Balls (6)', 'Duck Pancakes (6)', 'Half Crispy Duck', 'Chips', 'Salt & Pepper Chips', 'Curry Sauce',
    'Sweet Chilli Sauce', 'Boiled Rice', 'Coconut Rice', 'Chicken Wings (6)', 'Bao Bun (2)', 'Fortune Cookies', 'Banana Fritters', 'Lychees',
    'Lemonade', 'Cola', 'Iced Tea', 'Jasmine Tea', 'Water', 'Family Box A', 'Family Box B', 'Lunch Box',
  ];
  const prices = ['4.20', '3.90', '7.80', '8.40', '7.90', '7.90', '8.10', '7.60', '8.60', '8.90', '7.40', '7.70', '8.20', '9.40', '2.20', '3.80',
    '3.50', '4.60', '3.60', '3.80', '3.40', '6.20', '6.40', '3.90', '7.20', '7.50', '4.80', '6.90', '15.50', '2.90', '3.70', '2.10',
    '1.60', '2.60', '3.20', '5.40', '4.40', '1.20', '4.30', '3.10', '1.80', '1.50', '1.90', '1.70', '1.00', '24.00', '29.50', '6.80'];
  const items: Item[] = names.map((name, i) => ({ name, prices: [`£${prices[i]}`] }));
  const cols = [0, 1, 2, 3].map((c) => `<div style="flex:1;padding:0 26px">${rows(items.slice(c * 12, c * 12 + 12))}</div>`).join('');
  cases.push({
    id: '08-takeaway-dense-wallboard', condition: 'Backlit wall board, 48 items, small text in a wide 3000 px shot (downscaled by the model)', lang: 'en',
    w: 1500, h: 1000, dsf: 2, quality: 80, items,
    css: `.r{font-size:15px;color:#fff;margin:0 0 9px;font-family:Oswald,sans-serif}.r .dots{border-bottom-color:rgba(255,255,255,.35)}`,
    body: scene({
      inner: `<div class="table" style="background:linear-gradient(#2a2a2e,#151517)"></div><div style="position:absolute;left:40px;top:60px;width:1420px;height:760px;background:linear-gradient(#b0121b,#7e0c12);border:10px solid #222;border-radius:4px;padding:26px 10px;box-sizing:border-box;transform:perspective(1800px) rotateX(-8deg) rotateY(6deg)">
        <h1 style="color:#ffd23f;font-family:Oswald,sans-serif;text-align:center;font-size:40px;margin:0 0 22px">BLUE KETTLE TAKEAWAY</h1><div style="display:flex">${cols}</div>
        <div class="fict" style="color:#fff">${FICTIONAL}</div></div>
        <div style="position:absolute;left:0;right:0;bottom:0;height:150px;background:linear-gradient(#555,#333)"></div>`,
      overlays: `<div class="glare" style="left:200px;top:40px;width:1000px;height:160px;background:radial-gradient(closest-side,rgba(255,255,255,.25),rgba(255,255,255,0))"></div>`,
      noise: 0.05,
    }),
  });
}

// 9. Full-resolution phone photo (3024 x 4032) of a menu with descriptions.
{
  const raw: [string, string, string][] = [
    ['Roasted Squash Soup', '$9', 'sage brown butter, toasted seeds'], ['Burrata', '$16', 'blood orange, pistachio, basil oil'],
    ['Crispy Brussels Sprouts', '$12', 'maple, chili, lime'], ['Beet & Citrus Salad', '$14', 'whipped feta, mint'],
    ['Grilled Flatbread', '$11', 'za’atar, labneh, olives'], ['Chicken Liver Toast', '$13', 'pickled shallot, parsley'],
    ['Wild Mushroom Risotto', '$24', 'parmesan, thyme, lemon'], ['Seared Trout', '$29', 'lentils, salsa verde'],
    ['Half Roast Chicken', '$27', 'charred greens, jus'], ['Braised Short Rib', '$34', 'polenta, gremolata'],
    ['Orchard Burger', '$19', 'aged cheddar, onion jam, fries'], ['Cauliflower Steak', '$21', 'romesco, almonds, capers'],
    ['Hand-cut Fries', '$7', 'rosemary salt'], ['Apple Crumble', '$10', 'oat streusel, vanilla ice cream'],
    ['Chocolate Pot de Crème', '$10', 'sea salt, whipped cream'], ['Affogato', '$8', 'espresso, vanilla gelato'],
  ];
  const items: Item[] = raw.map(([name, p, note]) => ({ name, prices: [p], note }));
  cases.push({
    id: '09-kitchen-phone-fullres', condition: 'Full-resolution phone photo, 3024 x 4032 px, menu with a description under each dish', lang: 'en',
    w: 1512, h: 2016, dsf: 2, quality: 88, items,
    css: `.r{font-size:30px;margin:0;font-family:Playfair,serif}.r .dots{border:none}.d{font-size:22px;margin:2px 0 22px;font-style:italic}`,
    body: scene({
      inner: `<div class="table"></div><div class="paper" style="left:150px;top:140px;width:1220px;height:1760px;padding:80px 110px;box-sizing:border-box;transform:perspective(2200px) rotateX(7deg) rotateZ(-2.5deg)">
        <h1 style="font-family:Playfair,serif;font-size:62px;text-align:center;margin:0 0 50px;letter-spacing:.08em">ORCHARD ROW KITCHEN</h1>${rows(items)}<div class="fict">${FICTIONAL}</div></div>
        <div style="position:absolute;left:1220px;top:1720px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,#ddd 0 55%,#bbb 56% 62%,rgba(0,0,0,.3) 64%,rgba(0,0,0,0) 70%)"></div>`,
      overlays: `<div class="shade" style="background:linear-gradient(115deg,rgba(0,0,0,0) 55%,rgba(30,20,10,.35))"></div>`,
      noise: 0.06,
    }),
  });
}

// 10. Bakery specials board with old prices struck through.
{
  const raw: [string, string, string][] = [
    ['Sourdough Loaf', '£4.20', '£4.80'], ['Seeded Rye', '£4.50', '£5.00'], ['Cinnamon Bun', '£2.60', '£3.10'],
    ['Pain au Chocolat', '£2.40', '£2.70'], ['Sausage Roll', '£3.20', '£3.60'], ['Lemon Drizzle Slice', '£2.90', '£3.40'],
  ];
  const items: Item[] = raw.map(([name, now, old]) => ({ name, prices: [now], struck: old }));
  // Jitter the names only: a strike line does not reach into the per-letter inline-block spans the jitter makes.
  const html = raw.map(([n, now, old]) => `<div class="r"><span class="n jit">${n}</span><span class="dots"></span><span class="p"><s style="opacity:.75">${old}</s> &nbsp; ${now}</span></div>`).join('');
  cases.push({
    id: '10-bakery-struck-prices', condition: 'End-of-day board: old price struck through next to the new one (the new price must pair with the name)', lang: 'en',
    w: 1200, h: 1600, quality: 80, items,
    css: `.r{font-family:Marker,cursive;font-size:42px;color:#222;margin:0 0 36px}.r .dots{border:none}s{text-decoration-thickness:5px;text-decoration-color:#c1121f}`,
    body: scene({
      inner: `<div class="table" style="background:#cfc6b4"></div><div style="position:absolute;left:100px;top:90px;width:1000px;height:1420px;background:#fdfdf8;border:16px solid #d9d9d9;border-radius:12px;padding:70px 70px;box-sizing:border-box;transform:rotate(-1.5deg)">
        <h1 class="jit" style="font-family:Marker,cursive;font-size:64px;margin:0 0 20px;color:#1d4e89;text-align:center">Tideline Bakery</h1>
        <p class="jit" style="font-family:Caveat,cursive;font-size:44px;color:#c1121f;text-align:center;margin:0 0 50px">After 3pm prices!</p><div>${html}</div><div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.06,
    }),
  });
}

// 11. Hebrew marker board.
{
  const items: Item[] = [
    ['הפוך גדול', '₪16'], ['אספרסו כפול', '₪11'], ['שקשוקה', '₪54'], ['טוסט גבינות', '₪42'],
    ['סלט ירקות', '₪48'], ['קרואסון חמאה', '₪15'], ['עוגת גבינה', '₪29'], ['לימונענע', '₪18'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  cases.push({
    id: '11-hebrew-whiteboard-marker', condition: 'Hebrew (RTL) on a whiteboard, marker style with jitter, slight tilt', lang: 'he',
    w: 1200, h: 1600, quality: 80, items,
    css: `.r{font-family:"DejaVu Sans",sans-serif;font-weight:bold;font-size:46px;color:#163a7a;margin:0 0 34px}.r .dots{border:none}`,
    body: scene({
      inner: `<div class="table" style="background:#b8b2a6"></div><div dir="rtl" style="position:absolute;left:90px;top:100px;width:1020px;height:1400px;background:linear-gradient(170deg,#ffffff,#eceff1);border:14px solid #9aa0a6;padding:70px 80px;box-sizing:border-box;transform:perspective(1500px) rotateY(-10deg) rotateZ(1deg)">
        <h1 class="jit" data-words="1" style="font-family:'DejaVu Sans',sans-serif;font-size:64px;color:#b3261e;text-align:center;margin:0 0 56px">קפה הגפן הקטנה</h1><div class="jit" data-words="1">${rows(items)}</div><div class="fict" style="left:16px;right:auto" dir="ltr">${FICTIONAL}</div></div>`,
      overlays: `<div class="glare" style="left:150px;top:200px;width:500px;height:300px;background:radial-gradient(closest-side,rgba(255,255,255,.6),rgba(255,255,255,0))"></div>`,
      noise: 0.05,
    }),
  });
}

// 12. Thai street-food sign, Thai names with small English under each.
{
  const raw: [string, string, string][] = [
    ['ผัดไทยกุ้งสด', '฿80', 'Pad Thai with prawns'], ['ข้าวผัดหมู', '฿60', 'Pork fried rice'], ['ผัดกะเพราไก่', '฿60', 'Holy basil chicken'],
    ['ต้มยำกุ้ง', '฿120', 'Tom yum prawn soup'], ['ส้มตำไทย', '฿50', 'Papaya salad'], ['ข้าวมันไก่', '฿55', 'Hainanese chicken rice'],
    ['ก๋วยเตี๋ยวเรือ', '฿50', 'Boat noodles'], ['ข้าวเหนียวมะม่วง', '฿70', 'Mango sticky rice'], ['ชาเย็น', '฿35', 'Thai iced tea'], ['น้ำมะพร้าว', '฿40', 'Coconut water'],
  ];
  const items: Item[] = raw.map(([name, p, note]) => ({ name, prices: [p], note }));
  cases.push({
    id: '12-thai-street-sign', condition: 'Thai street-food sign, Thai names with small English, bright outdoor light, slight blur', lang: 'th',
    w: 1600, h: 1200, quality: 78, items,
    css: `.r{font-family:Loma,sans-serif;font-weight:bold;font-size:38px;color:#111;margin:0}.r .dots{border:none}.d{font-size:20px;margin:0 0 12px;font-family:"Liberation Sans"}`,
    body: scene({
      filter: 'brightness(1.12) saturate(1.2) blur(.5px)',
      inner: `<div class="table" style="background:linear-gradient(#7fb3d5,#d6e9f5 40%,#8a8f94 41%)"></div><div style="position:absolute;left:120px;top:60px;width:1360px;height:1080px;background:#ffd400;border:12px solid #c1121f;padding:36px 60px;box-sizing:border-box;transform:perspective(1600px) rotateY(12deg) rotateZ(-2deg)">
        <h1 style="font-family:Loma,sans-serif;font-size:56px;margin:0 0 20px;text-align:center;color:#c1121f">ครัวบ้านทุ่ง · Baan Thung Kitchen</h1>
        <div style="display:flex;gap:60px"><div style="flex:1">${rows(items.slice(0, 5))}</div><div style="flex:1">${rows(items.slice(5))}</div></div><div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.05,
    }),
  });
}

// 13. Japanese soba menu set vertically (tategaki), read right to left.
{
  const items: Item[] = [
    ['もりそば', '750円'], ['かけそば', '750円'], ['天ざるそば', '1,480円'], ['鴨南蛮そば', '1,350円'],
    ['とろろそば', '980円'], ['きつねそば', '880円'], ['にしんそば', '1,250円'], ['そばがき', '900円'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  const col = (name: string, price?: string) =>
    `<div class="v"><span>${name}</span>${price ? `<span class="vp">${price.replace(/(\d[\d,]*)/, '<span class="tcu">$1</span>')}</span>` : ''}</div>`;
  cases.push({
    id: '13-japanese-vertical-soba', condition: 'Japanese soba menu written vertically (tategaki), prices at the foot of each column', lang: 'ja',
    w: 1200, h: 1600, quality: 80, items,
    css: `.wrap{display:flex;flex-direction:row-reverse;gap:30px;height:1220px}
      .v{writing-mode:vertical-rl;font-family:IPAGothic,"IPAPGothic",sans-serif;font-size:50px;display:flex;justify-content:space-between;height:100%}
      .vp{font-size:40px;color:#8b0000}.tcu{text-combine-upright:all}`,
    body: scene({
      inner: `<div class="table" style="background:#3b2f25"></div><div class="paper" style="left:90px;top:80px;width:1020px;height:1440px;background:#f3ead2;padding:60px 70px;box-sizing:border-box;transform:rotate(-1deg)">
        <div class="wrap"><div class="v" style="font-size:70px;color:#222;justify-content:flex-start"><span>そば処 霧川</span></div>${items.map((i) => col(i.name, i.prices[0])).join('')}</div><div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.06,
    }),
  });
}

// 14. Spanish wine list: vintages, glass and bottle prices.
{
  const raw: [string, string, string][] = [
    ['Tinto Crianza 2019', '4,50', '22,00'], ['Tinto Reserva 2016', '6,00', '31,00'], ['Garnacha Joven 2023', '3,50', '17,50'],
    ['Mencía 2021', '4,80', '24,00'], ['Blanco Verdejo 2023', '3,80', '18,50'], ['Albariño 2022', '5,20', '26,00'],
    ['Godello 2021', '5,50', '27,50'], ['Rosado de Garnacha 2023', '3,60', '17,00'], ['Cava Brut Nature', '4,20', '21,00'], ['Moscatel Dulce', '4,00', '—'],
  ];
  const items: Item[] = raw.map(([name, g, b]) => ({ name, prices: b === '—' ? [g] : [g, b] }));
  const tr = raw.map(([n, g, b]) => `<tr><td>${n}</td><td class="pp">${g}</td><td class="pp">${b}</td></tr>`).join('');
  cases.push({
    id: '14-spanish-wine-list', condition: 'Spanish wine list: vintages next to glass and bottle prices (numbers that are not prices)', lang: 'es',
    w: 1200, h: 1600, quality: 80, items,
    css: `table{width:100%;border-collapse:collapse;font-family:Playfair,serif;font-size:30px}td{padding:14px 0;border-bottom:1px solid #cbb994}td.pp{text-align:right;width:140px}th{text-align:right;font-size:22px}th:first-child{text-align:left}`,
    body: scene({
      inner: `<div class="table" style="background:linear-gradient(160deg,#4a1f1f,#2a1010)"></div><div class="paper" style="left:110px;top:100px;width:980px;height:1400px;background:#f6efe1;padding:70px 70px;box-sizing:border-box;transform:perspective(1500px) rotateX(-6deg) rotateZ(1.5deg)">
        <h1 style="font-family:Playfair,serif;font-size:50px;text-align:center;margin:0 0 6px">Bodega La Higuera Azul</h1><p style="text-align:center;margin:0 0 30px;font-size:22px">Carta de vinos · precios en euros</p>
        <table><tr><th>Vino</th><th>Copa</th><th>Botella</th></tr>${tr}</table><div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.07,
    }),
  });
}

// 15. Set-lunch poster seen through a shop window with reflections.
{
  const items: Item[] = [
    { name: '2 courses', prices: ['£18'] }, { name: '3 courses', prices: ['£23'] }, { name: 'Tuesday to Saturday', prices: ['12:00', '15:00'] },
    { name: 'Leek & Potato Soup', prices: [] }, { name: 'Smoked Mackerel Pâté', prices: [] }, { name: 'Braised Lamb Shoulder', prices: [] },
    { name: 'Wild Mushroom Pie', prices: [] }, { name: 'Sticky Toffee Pudding', prices: [] }, { name: 'Lemon Posset', prices: [] },
  ];
  const dish = (n: string) => `<p style="margin:0 0 14px">${n}</p>`;
  cases.push({
    id: '15-window-poster-reflections', condition: 'Set-lunch poster behind shop-window glass with street reflections', lang: 'en',
    w: 1200, h: 1600, quality: 80, items,
    css: `.poster{font-family:Playfair,serif;font-size:32px;text-align:center}.poster h2{font-size:26px;letter-spacing:.2em;color:#9c6644;margin:30px 0 14px}`,
    body: scene({
      inner: `<div class="table" style="background:#2b2b2b"></div><div class="paper poster" style="left:140px;top:120px;width:920px;height:1360px;background:#fffaf0;padding:60px;box-sizing:border-box">
        <h1 style="font-size:60px;margin:0">Marigold &amp; Thyme</h1><p style="font-size:28px;margin:10px 0 0">Set lunch · Tuesday to Saturday · 12:00 – 15:00</p>
        <p style="font-size:40px;margin:24px 0 0;font-weight:bold">2 courses £18 &nbsp;|&nbsp; 3 courses £23</p>
        <h2>STARTERS</h2>${dish('Leek &amp; Potato Soup')}${dish('Smoked Mackerel Pâté')}<h2>MAINS</h2>${dish('Braised Lamb Shoulder')}${dish('Wild Mushroom Pie')}
        <h2>PUDDINGS</h2>${dish('Sticky Toffee Pudding')}${dish('Lemon Posset')}<div class="fict">${FICTIONAL}</div></div>`,
      overlays: `<div class="shade" style="mix-blend-mode:screen;background:linear-gradient(100deg,rgba(255,255,255,0) 10%,rgba(200,220,255,.35) 22%,rgba(255,255,255,0) 30%,rgba(255,255,255,0) 60%,rgba(255,240,200,.28) 70%,rgba(255,255,255,0) 80%)"></div>
        <div class="shade" style="mix-blend-mode:screen;background:repeating-linear-gradient(90deg,rgba(120,140,160,.18) 0 60px,rgba(0,0,0,0) 60px 180px)"></div>`,
      noise: 0.05,
    }),
  });
}

// 16. Salad menu with food pictures between the dishes.
{
  const raw: [string, string][] = [
    ['Harvest Bowl', '$13.50'], ['Green Goddess', '$12.75'], ['Spicy Peanut Noodle Salad', '$13.95'], ['Mediterranean Grain Bowl', '$14.25'],
    ['Chicken Caesar Wrap', '$11.50'], ['Tomato Basil Soup', '$6.95'], ['Ginger Lemonade', '$4.25'], ['Matcha Cookie', '$3.50'],
  ];
  const items: Item[] = raw.map(([name, p]) => ({ name, prices: [p] }));
  const hues = [90, 120, 30, 50, 20, 5, 55, 100];
  const cards = raw.map(([n, p], i) => `<div style="display:flex;flex-direction:column;align-items:center;gap:8px"><div style="width:250px;height:170px;border-radius:12px;background:radial-gradient(circle at 40% 45%,hsl(${hues[i]},60%,55%) 0 25%,hsl(${hues[i]! + 30},55%,40%) 26% 45%,#f4f1ea 46% 58%,#d8d2c4 59%)"></div><b style="font-size:26px">${n}</b><span style="font-size:26px;color:#2d6a4f">${p}</span></div>`).join('');
  cases.push({
    id: '16-salad-menu-with-photos', condition: 'Menu in a grid of food pictures, each name and price under its picture', lang: 'en',
    w: 1600, h: 1200, quality: 80, items,
    body: scene({
      inner: `<div class="table" style="background:#e6e0d4"></div><div class="paper" style="left:70px;top:50px;width:1460px;height:1100px;padding:40px 50px;box-sizing:border-box;background:#fffef9;transform:rotate(.7deg)">
        <h1 style="font-family:Oswald,sans-serif;font-size:50px;text-align:center;margin:0 0 26px;color:#2d6a4f">GREENHOLLOW SALAD CO.</h1>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);row-gap:36px;text-align:center">${cards}</div><div class="fict">${FICTIONAL}</div></div>`,
      noise: 0.05,
    }),
  });
}

// 17. Food-truck menu: small, blurry, heavy JPEG compression.
{
  const items: Item[] = [
    ['Carnitas Taco', '$4'], ['Al Pastor Taco', '$4'], ['Grilled Fish Taco', '$5'], ['Mushroom Taco', '$4'],
    ['Quesadilla', '$9'], ['Burrito Bowl', '$12'], ['Chips & Salsa', '$5'], ['Horchata', '$4'],
  ].map(([name, p]) => ({ name: name!, prices: [p!] }));
  cases.push({
    id: '17-foodtruck-blurry-lowq', condition: 'Small 900 px photo, motion blur and heavy JPEG compression (quality 35)', lang: 'en',
    w: 900, h: 1200, quality: 35, items,
    css: `.r{font-family:Oswald,sans-serif;font-size:36px;color:#fff;margin:0 0 22px}.r .dots{border-bottom-color:rgba(255,255,255,.4)}`,
    body: scene({
      filter: 'blur(1.3px) contrast(.9)',
      inner: `<div class="table" style="background:linear-gradient(#9fb7c9,#566b7a)"></div><div style="position:absolute;left:60px;top:70px;width:780px;height:1060px;background:#1f1f1f;border:10px solid #e85d04;padding:40px 50px;box-sizing:border-box;transform:rotate(-3deg);box-shadow:8px 0 0 rgba(255,255,255,.12)">
        <h1 style="font-family:Marker,cursive;font-size:56px;color:#e85d04;text-align:center;margin:0 0 30px">Rusty Comet Tacos</h1>${rows(items)}
        <p style="color:#ccc;font-size:24px;text-align:center;margin-top:20px">Cash or card · corn tortillas</p><div class="fict" style="color:#bbb">${FICTIONAL}</div></div>`,
      noise: 0.1,
    }),
  });
}

// 18. Deli notice: opening hours table and an allergen table.
{
  const hours: [string, string][] = [
    ['Monday', 'Closed'], ['Tuesday', '8:00–16:00'], ['Wednesday', '8:00–16:00'], ['Thursday', '8:00–20:00'],
    ['Friday', '8:00–20:00'], ['Saturday', '9:00–17:00'], ['Sunday', '10:00–14:00'],
  ];
  const allergens: [string, string][] = [
    ['Reuben', 'gluten, milk, mustard'], ['Egg Salad Sandwich', 'gluten, egg'], ['Hummus Plate', 'sesame'],
    ['Smoked Salmon Bagel', 'gluten, fish, milk'], ['Peanut Noodle Box', 'peanuts, soy, gluten'], ['Fruit Cup', 'none'],
  ];
  const items: Item[] = [
    ...hours.map(([d, h]) => ({ name: d, prices: h === 'Closed' ? ['Closed'] : h.split('–') })),
    ...allergens.map(([d, a]) => ({ name: d, prices: a.split(', ') })),
  ];
  const t = (head: [string, string], rs: [string, string][]) =>
    `<table><tr><th>${head[0]}</th><th>${head[1]}</th></tr>${rs.map(([a, b]) => `<tr><td>${a}</td><td class="pp">${b}</td></tr>`).join('')}</table>`;
  cases.push({
    id: '18-deli-hours-allergens', condition: 'Printed notice taped to a door: opening-hours table and allergen table', lang: 'en',
    w: 1200, h: 1600, quality: 80, items,
    css: `table{width:100%;border-collapse:collapse;font-size:30px;margin:0 0 30px}td,th{padding:10px 6px;border:2px solid #444;text-align:left}td.pp{text-align:right}h2{font-size:34px;margin:30px 0 12px}`,
    body: scene({
      inner: `<div class="table" style="background:linear-gradient(90deg,#5a3e2b,#6b4a33)"></div><div class="paper" style="left:120px;top:90px;width:960px;height:1420px;background:#ffffff;padding:60px 70px;box-sizing:border-box;transform:perspective(1500px) rotateY(8deg) rotateZ(-1.2deg)">
        <h1 style="font-family:Oswald,sans-serif;font-size:54px;margin:0;text-align:center">JUNIPER STREET DELI</h1>
        <h2>Opening hours</h2>${t(['Day', 'Hours'], hours)}<h2>Allergens</h2>${t(['Dish', 'Contains'], allergens)}<div class="fict">${FICTIONAL}</div>
        <div style="position:absolute;left:380px;top:-20px;width:200px;height:50px;background:rgba(230,220,180,.75);transform:rotate(-4deg)"></div></div>`,
      noise: 0.05,
    }),
  });
}

// 19. Control: a food photo with no text.
cases.push({
  id: '19-control-food-photo', condition: 'Control: plated food on a table, no text (expect NONE)', lang: '-',
  w: 1600, h: 1200, quality: 80, items: [], expectNone: true,
  body: scene({
    inner: `<div class="table"></div>
      <div style="position:absolute;left:420px;top:180px;width:820px;height:820px;border-radius:50%;background:radial-gradient(circle,#fafafa 0 60%,#e4e4e4 61% 66%,rgba(0,0,0,.35) 68%,rgba(0,0,0,0) 72%)"></div>
      <div style="position:absolute;left:620px;top:380px;width:420px;height:300px;border-radius:45%;background:radial-gradient(circle at 40% 40%,#e9c46a,#c8553d 55%,#7a2e0e);transform:rotate(-15deg)"></div>
      <div style="position:absolute;left:700px;top:560px;width:260px;height:160px;border-radius:50%;background:radial-gradient(circle,#81b29a,#3d7a5c)"></div>
      <div style="position:absolute;left:1260px;top:200px;width:120px;height:820px;border-radius:40px;background:linear-gradient(90deg,#bbb,#eee,#aaa);transform:rotate(8deg)"></div>`,
    filter: 'blur(.4px)',
    noise: 0.06,
  }),
});

// 20. Control: hero banner with only the business name and a slogan.
cases.push({
  id: '20-control-hero-banner', condition: 'Control: storefront hero banner with only the name and a slogan (expect NONE)', lang: 'en',
  w: 1600, h: 900, quality: 80, items: [], expectNone: true,
  body: scene({
    inner: `<div style="position:absolute;inset:0;background:linear-gradient(135deg,#264653,#2a9d8f 50%,#e9c46a)"></div>
      <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center">
      <div style="font-family:Playfair,serif;font-size:110px">Harbour Lantern</div><div style="font-family:Caveat,cursive;font-size:60px;margin-top:10px">good food, slow evenings</div></div>`,
    noise: 0.04,
  }),
});

// ---------------------------------------------------------------- render
const outDir = 'evals/vision';
mkdirSync(`${outDir}/images`, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const manifest: unknown[] = [];
try {
  for (const c of cases) {
    const dsf = c.dsf ?? 1;
    const page = await browser.newPage({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: dsf });
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}${c.css ?? ''}</style></head>${c.body}</html>`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.addScriptTag({ content: PAGE_SCRIPT });
    const file = `images/${c.id}.jpg`;
    await page.screenshot({ path: `${outDir}/${file}`, type: 'jpeg', quality: c.quality });
    await page.close();
    const { id, condition, lang, items, hidden, covered, expectNone } = c;
    const bytes = statSync(`${outDir}/${file}`).size;
    manifest.push({ id, file, condition, lang, widthPx: c.w * dsf, heightPx: c.h * dsf, bytes, items, hidden, covered, expectNone });
    console.log(`${file}  ${c.w * dsf}x${c.h * dsf}  ${(bytes / 1024).toFixed(0)} KB  ${items.length} items`);
  }
} finally {
  await browser.close();
}
writeFileSync(`${outDir}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote ${outDir}/manifest.json (${cases.length} images)`);
