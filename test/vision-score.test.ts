import { describe, expect, it } from 'vitest';
import { hasPrice, scoreCase, type SampleCase } from '../scripts/visionScore.js';

const base: SampleCase = { id: 'x', file: 'x.jpg', condition: '', lang: 'en', widthPx: 1, heightPx: 1, bytes: 1, items: [] };

describe('vision sample scoring', () => {
  it('matches whole price tokens only, ignoring the currency sign', () => {
    expect(hasPrice('Steak frites ..... 21,50 €', '21,50 €')).toBe(true);
    expect(hasPrice('Steak frites 121,50 €', '21,50 €')).toBe(false);
    expect(hasPrice('Tinto Crianza 2019 4,50 22,00', '4,50')).toBe(true);
    expect(hasPrice('Tinto Crianza 2019 14,50', '4,50')).toBe(false);
    expect(hasPrice('天ざるそば 1480円', '1,480円')).toBe(true);
    expect(hasPrice('Tuesday 8:00 - 16:00', '16:00')).toBe(true);
    expect(hasPrice('Tuesday 18:00', '8:00')).toBe(false);
    expect(hasPrice('Monday: closed', 'Closed')).toBe(true);
  });

  it('scores same-line pairs, split pairs, out-of-frame and covered items', () => {
    const c: SampleCase = {
      ...base,
      items: [
        { name: "Soupe à l'oignon", prices: ['9,50 €'] },
        { name: 'Margherita', prices: ['7,00', '9,50'] },
        { name: 'Chai', prices: ['3.4'] },
      ],
      hidden: ['Lemon Posset'],
      covered: ['Garlic Noodles'],
    };
    const s = scoreCase(c, "| Soupe à l’oignon | 9,50€ |\nMargherita\n7,00 9,50\nGarlic Noodles $12.95\nLemon Posset");
    expect(s.exact).toBe(1);
    expect(s.split).toBe(1);
    expect(s.missed).toEqual(['Margherita (price on a following line)', 'Chai (not found)']);
    expect(s.invented).toEqual(['Lemon Posset (out of frame)', 'Garlic Noodles (price under the cup)']);
  });

  it('counts a price given to another dish as wrong, and a bare struck price as unmarked', () => {
    const c: SampleCase = { ...base, items: [{ name: 'Mori', prices: ['750円'] }, { name: 'Kake', prices: ['900円'] }, { name: 'Bun', prices: ['£2.60'], struck: '£3.10' }] };
    const s = scoreCase(c, 'Mori 900円\nKake 750円\nBun £3.10 £2.60');
    expect(s.wrong).toEqual(['Mori', 'Kake']);
    expect(s.unmarkedStruck).toEqual(['Bun (old £3.10 kept, unmarked)']);
    expect(scoreCase(c, 'Bun ~~£3.10~~ £2.60').unmarkedStruck).toEqual([]);
  });

  it('a NONE control passes only on an empty transcription', () => {
    expect(scoreCase({ ...base, expectNone: true }, '').noneOk).toBe(true);
    expect(scoreCase({ ...base, expectNone: true }, 'Harbour Lantern').noneOk).toBe(false);
  });
});
