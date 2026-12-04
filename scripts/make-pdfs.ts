// Generates the Port Alder Bike Hire demo PDFs. Facts must match demo-sites/bike-hire/*.html.
import { mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

type Block = { h?: string; lines: string[] };

async function makePdf(title: string, blocks: Block[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]);
  let y = 790;
  const need = (n: number) => {
    if (y - n < 50) {
      page = pdf.addPage([595, 842]);
      y = 790;
    }
  };
  const wrap = (text: string, size: number, width: number): string[] => {
    const out: string[] = [];
    let cur = '';
    for (const w of text.split(' ')) {
      const next = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) > width && cur) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  page.drawText(title, { x: 50, y, size: 20, font: bold });
  y -= 34;
  for (const b of blocks) {
    if (b.h) {
      need(30);
      page.drawText(b.h, { x: 50, y, size: 13, font: bold });
      y -= 20;
    }
    for (const line of b.lines) {
      for (const l of wrap(line, 11, 495)) {
        need(16);
        page.drawText(l, { x: 50, y, size: 11, font });
        y -= 15;
      }
      y -= 3;
    }
    y -= 8;
  }
  return pdf.save();
}

const priceList: Block[] = [
  { lines: ['Port Alder Bike Hire, 14 Harbour Row, Port Alder. All prices in US dollars. Helmet, lock and lights are included with every rental.'] },
  {
    h: 'Rental prices',
    lines: [
      'City bike: $9 per hour, $22 half day (4 hours), $32 full day, $140 per week.',
      'E-bike: $16 per hour, $38 half day (4 hours), $58 full day, $260 per week.',
      "Kids' bike: $6 per hour, $15 half day (4 hours), $20 full day, $90 per week.",
      'Tandem: $18 per hour, $42 half day (4 hours), $64 full day, $280 per week.',
    ],
  },
  {
    h: 'Extras and fees',
    lines: [
      'Child seat: $5 per day. Rear pannier bag: $3 per day.',
      'Late return: $10 for each extra hour after a 15-minute grace period.',
      'Minimum rental: 1 hour.',
    ],
  },
  {
    h: 'Group discounts',
    lines: ['8 to 15 bikes: 10% off. 16 or more bikes: 15% off. Book groups at least 48 hours ahead.'],
  },
  {
    h: 'Guided tours (1 May to 30 September)',
    lines: [
      'Harbour Highlights (2 hours): $35 per adult, $25 per child aged 8 to 15.',
      'Lighthouse Loop (3 hours): $49 per person, minimum age 12. Add $15 for an e-bike.',
    ],
  },
  {
    h: 'Opening hours',
    lines: [
      'Summer (1 May to 30 September): every day, 8:30 am to 6:00 pm.',
      'Winter (1 October to 30 April): Thursday to Monday, 10:00 am to 4:00 pm. Closed Tuesday and Wednesday.',
    ],
  },
];

const terms: Block[] = [
  { lines: ['Port Alder Bike Hire rental terms. These terms apply to every rental. Questions: hello@portalderbikes.example.'] },
  {
    h: '1. Renter and ID',
    lines: [
      'The person signing must be at least 18 years old and show valid government-issued photo ID (passport, driving licence or national ID card). Riders of e-bikes must be at least 16.',
    ],
  },
  {
    h: '2. Deposits',
    lines: [
      'A refundable deposit is held on a credit or debit card in the renter\'s name: $50 per city bike or kids\' bike, $100 per tandem, $150 per e-bike. Cash deposits are not accepted. The hold is released after an undamaged return, usually within 5 business days. Group deposits are capped at $600 per booking.',
    ],
  },
  {
    h: '3. Return',
    lines: ['Bikes must be returned by closing time. Late returns cost $10 for each extra hour after a 15-minute grace period.'],
  },
  {
    h: '4. Cancellation',
    lines: [
      'Cancel more than 24 hours before the start time for a full refund of the booking fee. Within 24 hours, 50% of the booking fee is kept. No-shows pay the full booking fee. Group bookings of 8 or more bikes follow different terms (see the Group bookings page on the website). If Port Alder Bike Hire closes for a storm or sustained wind above 50 km/h, the renter may choose a full refund or free rescheduling within 12 months.',
    ],
  },
  {
    h: '5. Damage and loss',
    lines: [
      'Normal wear is not charged and the first puncture is repaired free. Later punctures cost $12 each. Lost key: $25. Lost or damaged helmet: $20. Lost lock: $30. A bike lost or stolen while unlocked costs the deposit plus replacement cost, up to $900 for a city bike and $2,400 for an e-bike.',
    ],
  },
  {
    h: '6. Safety',
    lines: [
      'Helmets are required by Port Alder bylaw for riders under 16 and recommended for everyone. Do not ride under the influence of alcohol. Only one rider per bike, except tandems; the only passengers allowed are children in one of our child seats (aged 1 to 4, up to 18 kg).',
    ],
  },
];

mkdirSync('demo-sites/bike-hire', { recursive: true });
writeFileSync('demo-sites/bike-hire/price-list.pdf', await makePdf('Port Alder Bike Hire Price List', priceList));
writeFileSync('demo-sites/bike-hire/rental-terms.pdf', await makePdf('Port Alder Bike Hire Rental Terms', terms));
console.log('wrote price-list.pdf and rental-terms.pdf');
