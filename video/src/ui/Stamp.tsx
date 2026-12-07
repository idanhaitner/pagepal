import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, FONT } from '../theme';

/** A red rubber-stamp label that thumps in at frame `at`, centred on (x, y). */
export const Stamp = ({ text, at, x, y }: { text: string; at: number; x: number; y: number }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - at, fps, config: { damping: 12, stiffness: 180 } });
  const o = interpolate(frame, [at, at + 4], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        transform: `translate(-50%, -50%) rotate(-8deg) scale(${2 - s})`,
        opacity: o,
        padding: '14px 34px',
        border: `7px solid ${C.red}`,
        borderRadius: 18,
        color: C.red,
        background: '#fff8',
        fontFamily: FONT,
        fontWeight: 800,
        fontSize: 78,
        letterSpacing: '0.08em',
      }}
    >
      {text}
    </div>
  );
};
