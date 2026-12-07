import { interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, EASE, FONT, TEAL, type Tint } from '../theme';

type Props = {
  /** Headline first, then the sub-line. */
  lines: string[];
  /** Scrim and sub-line colours (default: the brand teal). */
  tint?: Tint;
  /** Frame (within the parent sequence) at which each line starts to appear. */
  at: number[];
  /** Max width in px, so a caption never runs into the widget. */
  maxWidth?: number;
  /** Draw the left scrim (off on plain brand-colour cards). It stays dark under the whole text block, then fades before the panel. */
  scrim?: boolean;
  align?: 'left' | 'center';
  /** Bigger type for title cards. */
  size?: 'md' | 'xl';
};

/** Left-third caption, word by word in over about 0.3 s per line. One caption block on screen at a time. */
export const Caption = ({ lines, tint = TEAL, at, maxWidth = 1100, scrim = true, align = 'left', size = 'md' }: Props) => {
  const [h1, h2] = size === 'xl' ? [100, 54] : [68, 46];
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <>
      {scrim && (
        <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${tint.bg}eb 0px, ${tint.bg}d8 ${110 + maxWidth}px, ${tint.bg}00 ${220 + maxWidth}px)`, opacity: interpolate(frame, [at[0]! - 6, at[0]!], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }} />
      )}
      <div style={{ position: 'absolute', left: align === 'left' ? 110 : 0, right: align === 'center' ? 0 : undefined, top: '50%', transform: 'translateY(-50%)', maxWidth: align === 'left' ? maxWidth : undefined, textAlign: align, fontFamily: FONT, color: C.text }}>
        {lines.map((line, li) => {
          const words = line.split(' ');
          const start = at[li] ?? at[0]!;
          const per = Math.max(1, Math.round((0.3 * fps) / Math.max(1, words.length - 1)));
          return (
            <div key={li} style={li === 0 ? { fontSize: h1, fontWeight: 800, lineHeight: 1.08, letterSpacing: '-0.02em' } : { fontSize: h2, fontWeight: 600, lineHeight: 1.2, marginTop: 22, color: tint.accent }}>
              {words.map((w, wi) => {
                const p = interpolate(frame, [start + wi * per, start + wi * per + 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
                return (
                  <span key={wi} style={{ display: 'inline-block', opacity: p, transform: `translateY(${(1 - p) * 18}px)`, marginRight: '0.26em' }}>
                    {w}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
};
