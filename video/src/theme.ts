import { loadFont } from '@remotion/google-fonts/Inter';
import { Easing } from 'remotion';

export const { fontFamily: FONT } = loadFont('normal', { weights: ['400', '600', '800'], subsets: ['latin', 'greek', 'cyrillic'] });

export const EASE = Easing.bezier(0.23, 1, 0.32, 1);
