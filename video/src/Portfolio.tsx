import { Audio } from '@remotion/media';
import type { ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate, Series, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { CAPTIONS } from './copy';
import type { Manifest, SceneId } from './manifest';
import { DemoScene, type Variant } from './scenes/DemoScene';
import { EndCard } from './scenes/EndCard';
import { Hook } from './scenes/Hook';
import { Montage } from './scenes/Montage';
import { Owner } from './scenes/Owner';
import { ProofBoard } from './scenes/ProofBoard';
import { SCENES, XFADE } from './timeline';
import { C, INK, TEAL } from './theme';

export type PortfolioProps = { manifest: Manifest | null; music: boolean; dashboardSize: { w: number; h: number } | null };

const pushIn = (f: number) => interpolate(f, [0, XFADE], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });

/** Push transition: the scene slides in from the right, opaque, over the one before. */
const Enter = ({ children }: { children: ReactNode }) => {
  const p = pushIn(useCurrentFrame());
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, transform: `translateX(${(1 - p) * 100}%)`, boxShadow: p < 1 ? '-40px 0 80px #0008' : undefined }}>
      {children}
    </AbsoluteFill>
  );
};

/** ...while the outgoing scene drifts left at a third of the speed and dims (parallax). */
const Exit = ({ frames, children }: { frames: number; children: ReactNode }) => {
  const p = pushIn(useCurrentFrame() - (frames - XFADE));
  return <AbsoluteFill style={{ transform: `translateX(${-p * 33}%)`, filter: p > 0 ? `brightness(${1 - 0.5 * p})` : undefined }}>{children}</AbsoluteFill>;
};

/** A slow push on the text cards, so they keep moving after their entry animation. */
const Drift = ({ frames, children }: { frames: number; children: ReactNode }) => (
  <AbsoluteFill style={{ transform: `scale(${interpolate(useCurrentFrame(), [0, frames], [1, 1.05])})` }}>{children}</AbsoluteFill>
);

const DEMO: Partial<Record<SceneId, Variant>> = { 'bike-answer': 'answer', 'bike-not-sure': 'not-sure', 'kirihama-vegan': 'language', attack: 'attack' };

export const Portfolio = ({ manifest, music, dashboardSize }: PortfolioProps) => {
  const { durationInFrames, fps } = useVideoConfig();
  if (!manifest || !dashboardSize) return <AbsoluteFill style={{ backgroundColor: C.bg }} />;
  const scene = (key: (typeof SCENES)[number]['key'], frames: number): ReactNode => {
    const drift = (node: ReactNode) => <Drift frames={frames}>{node}</Drift>;
    switch (key) {
      case 'hook':
        return drift(<Hook />);
      case 'proof':
        return drift(<ProofBoard />);
      case 'montage':
        return drift(<Montage stills={manifest.stills} />);
      case 'owner':
        return <Owner stills={manifest.stills} imgW={dashboardSize.w} imgH={dashboardSize.h} />;
      case 'end':
        return drift(<EndCard />);
      default:
        return <DemoScene take={manifest.takes.find((t) => t.id === key)!} captions={CAPTIONS[key]} variant={DEMO[key]!} tint={key === 'kirihama-vegan' ? INK : TEAL} />;
    }
  };
  return (
    <AbsoluteFill>
      <Series>
        {SCENES.map((s, i) => (
          <Series.Sequence key={s.key} durationInFrames={s.frames} name={s.key} offset={i === 0 ? 0 : -XFADE}>
            {((node: ReactNode) => (i === 0 ? node : <Enter>{node}</Enter>))(i === SCENES.length - 1 ? scene(s.key, s.frames) : <Exit frames={s.frames}>{scene(s.key, s.frames)}</Exit>)}
          </Series.Sequence>
        ))}
      </Series>
      {music && (
        <Audio
          src={staticFile('music.mp3')}
          name="Music (optional)"
          // Quiet bed: in over 1 s, out across the end card.
          volume={(f) => 0.35 * interpolate(f, [0, fps, durationInFrames - 6 * fps, durationInFrames - 1], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })}
        />
      )}
    </AbsoluteFill>
  );
};
