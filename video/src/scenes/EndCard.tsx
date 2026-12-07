import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { BYLINE, CAPTIONS, END_URL } from '../copy';
import { C, EASE, FONT } from '../theme';

export const EndCard = () => {
  const frame = useCurrentFrame();
  const show = (at: number) => {
    const p = interpolate(frame, [at, at + 14], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
    return { opacity: p, transform: `translateY(${(1 - p) * 24}px)` };
  };
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, backgroundImage: `radial-gradient(1200px 700px at 50% 0%, ${C.accent2}38, transparent 70%)`, fontFamily: FONT, color: C.text, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
      <div style={{ fontSize: 104, fontWeight: 800, letterSpacing: '-0.02em', ...show(4) }}>{CAPTIONS.end[0]}</div>
      <div style={{ fontSize: 60, fontWeight: 700, color: C.accent, marginTop: 18, ...show(14) }}>{CAPTIONS.end[1]}</div>
      <div style={{ marginTop: 64, padding: '18px 40px', borderRadius: 999, border: `3px solid ${C.accent2}`, fontSize: 44, fontWeight: 600, ...show(26) }}>{END_URL}</div>
      <div style={{ marginTop: 56, fontSize: 40, color: C.muted, ...show(36) }}>{BYLINE}</div>
    </AbsoluteFill>
  );
};
