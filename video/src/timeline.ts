// Scene order and length (docs/specs/portfolio-video.md storyboard), about 56 s at 30 fps.
// Each scene after the first overlaps the one before by XFADE frames (a push transition).
import type { CAPTIONS } from './copy.js';

export const FPS = 30;
export const XFADE = 16;

export const SCENES: { key: keyof typeof CAPTIONS | 'proof'; frames: number }[] = [
  { key: 'hook', frames: 4 * FPS },
  { key: 'bike-answer', frames: 9 * FPS },
  { key: 'bike-not-sure', frames: 7 * FPS },
  { key: 'kirihama-vegan', frames: 9 * FPS },
  { key: 'attack', frames: 7 * FPS },
  { key: 'proof', frames: 8 * FPS },
  { key: 'montage', frames: 5 * FPS },
  { key: 'owner', frames: 5 * FPS },
  { key: 'end', frames: 6 * FPS },
];

export const TOTAL_FRAMES = SCENES.reduce((n, s) => n + s.frames, 0) - XFADE * (SCENES.length - 1);
