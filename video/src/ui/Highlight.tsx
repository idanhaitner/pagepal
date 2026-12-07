import { interpolate, useCurrentFrame } from 'remotion';
import type { Rect } from '../manifest';
import { C, EASE } from '../theme';

export type Camera = { s: number; tx: number; ty: number };
export const toScreen = (r: Rect, cam: Camera): Rect => ({ x: r.x * cam.s + cam.tx, y: r.y * cam.s + cam.ty, w: r.w * cam.s, h: r.h * cam.s });

/** A glowing outline around `rect` (capture coordinates), drawn in from frame `at`. `underline` draws a bar under the rect instead. */
export const Highlight = ({ rect, cam, at, color = C.accent2, underline = false }: { rect: Rect; cam: Camera; at: number; color?: string; underline?: boolean }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + 12], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
  const r = toScreen(rect, cam);
  const pad = 10;
  if (underline)
    return (
      <>
        <div style={{ position: 'absolute', left: r.x - 6, top: r.y - 2, width: (r.w + 12) * p, height: r.h + 4, borderRadius: 8, background: `${color}40` }} />
        <div style={{ position: 'absolute', left: r.x - 6, top: r.y + r.h + 2, width: (r.w + 12) * p, height: 7, borderRadius: 4, background: color, boxShadow: `0 0 18px ${color}` }} />
      </>
    );
  return (
    <div
      style={{
        position: 'absolute',
        left: r.x - pad,
        top: r.y - pad,
        width: r.w + pad * 2,
        height: r.h + pad * 2,
        borderRadius: 22,
        border: `4px solid ${color}`,
        boxShadow: `0 0 0 6px ${color}33, 0 0 40px ${color}88`,
        opacity: p,
        transform: `scale(${1.06 - 0.06 * p})`,
      }}
    />
  );
};
