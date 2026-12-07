import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { CAPTIONS } from '../copy';
import type { Manifest } from '../manifest';
import { C, EASE, FONT } from '../theme';

const SITES = ['bike-hire', 'kirihama', 'pagestack'] as const;
const W = 540;
const H = 600;
const S = 0.75; // the 1920x1080 still at 1440x810, right-bottom aligned so the open widget fills the card

export const Montage = ({ stills }: { stills: Manifest['stills'] }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, fontFamily: FONT, color: C.text, alignItems: 'center' }}>
      <div style={{ marginTop: 90, textAlign: 'center', opacity: interpolate(frame, [0, 10], [0, 1], { extrapolateRight: 'clamp' }) }}>
        <span style={{ fontSize: 68, fontWeight: 800 }}>{CAPTIONS.montage[0]} </span>
        <span style={{ fontSize: 68, fontWeight: 800, color: C.accent }}>{CAPTIONS.montage[1]}</span>
      </div>
      <div style={{ display: 'flex', gap: 40, marginTop: 70 }}>
        {SITES.map((site, i) => {
          const p = interpolate(frame, [6 + i * 6, 26 + i * 6], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
          return (
            <div key={site} style={{ width: W, height: H, borderRadius: 30, overflow: 'hidden', position: 'relative', opacity: p, transform: `translateY(${(1 - p) * 80}px)`, boxShadow: '0 40px 80px -30px #000c' }}>
              <Img src={staticFile(stills.montage[site])} style={{ position: 'absolute', width: 1920 * S, height: 1080 * S, right: -12, bottom: -12 }} />
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
