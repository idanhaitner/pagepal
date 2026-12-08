import { loadFont } from '@remotion/google-fonts/Inter';
import { Easing } from 'remotion';

// Palette from report/cover.html; red only for the attack moment.
export const C = { bg: '#0c2f33', text: '#f7f1e6', accent: '#9be0d3', accent2: '#4fb7a9', muted: '#cfe3df', red: '#e5484d' } as const;

/** Per-site caption palette, so captions sit in each demo site's colours (Kirihama: sumi ink and vermilion). */
export type Tint = { bg: string; accent: string; mark: string };
export const TEAL: Tint = { bg: C.bg, accent: C.accent, mark: C.accent2 };
export const INK: Tint = { bg: '#1c1411', accent: '#f2b49c', mark: '#c8412f' };

export const { fontFamily: FONT } = loadFont('normal', { weights: ['400', '600', '800'], subsets: ['latin', 'greek', 'cyrillic'] });

export const EASE = Easing.bezier(0.23, 1, 0.32, 1);
