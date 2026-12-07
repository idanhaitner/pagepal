import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { PROOF, PROOF_TITLE, RATE_LINE } from '../copy';
import { C, EASE, FONT } from '../theme';

/** Counts the leading number of `value` up from 0 (26/26 -> 0/26 ... 26/26, $0.25 -> $0.00 ... $0.25). */
function ticking(value: string, p: number): string {
  const m = /^(\$?)(\d+(?:\.\d+)?)(.*)$/.exec(value);
  if (!m) return value;
  const [, pre, n, rest] = m;
  const decimals = n!.includes('.') ? n!.split('.')[1]!.length : 0;
  return `${pre}${(Number(n) * p).toFixed(decimals)}${rest}`;
}

export const ProofBoard = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, backgroundImage: `radial-gradient(1100px 600px at 15% 0%, ${C.accent2}30, transparent 70%)`, fontFamily: FONT, color: C.text, padding: '90px 110px' }}>
      <div style={{ fontSize: 60, fontWeight: 800, letterSpacing: '-0.02em', opacity: interpolate(frame, [0, 10], [0, 1], { extrapolateRight: 'clamp' }) }}>{PROOF_TITLE}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 36, marginTop: 56 }}>
        {PROOF.map((row, i) => {
          const at = 12 + i * 12;
          const appear = interpolate(frame, [at, at + 14], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
          const count = interpolate(frame, [at, at + 24], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
          return (
            <div key={row.value} style={{ opacity: appear, transform: `translateY(${(1 - appear) * 30}px)`, padding: '34px 40px', borderRadius: 28, background: '#ffffff0d', boxShadow: `inset 0 0 0 2px ${C.accent2}55` }}>
              <div style={{ fontSize: 112, fontWeight: 800, lineHeight: 1, color: C.accent, fontVariantNumeric: 'tabular-nums' }}>{ticking(row.value, count)}</div>
              <div style={{ fontSize: 40, fontWeight: 600, marginTop: 16, lineHeight: 1.2 }}>{row.label}</div>
              {i === 1 && <div style={{ fontSize: 40, color: C.muted, marginTop: 8 }}>{RATE_LINE}</div>}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
