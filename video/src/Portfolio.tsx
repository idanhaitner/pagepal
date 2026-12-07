import { Audio } from '@remotion/media';
import type { ReactNode } from 'react';
import { AbsoluteFill, interpolate, Series, staticFile, useVideoConfig } from 'remotion';
import { CAPTIONS } from './copy';
import type { Manifest, SceneId } from './manifest';
import { DemoScene, type Variant } from './scenes/DemoScene';
import { EndCard } from './scenes/EndCard';
import { Hook } from './scenes/Hook';
import { Montage } from './scenes/Montage';
import { Owner } from './scenes/Owner';
import { ProofBoard } from './scenes/ProofBoard';
import { SCENES } from './timeline';
import { C } from './theme';

export type PortfolioProps = { manifest: Manifest | null; music: boolean; dashboardSize: { w: number; h: number } | null };

const DEMO: Partial<Record<SceneId, Variant>> = { 'bike-answer': 'answer', 'bike-not-sure': 'not-sure', 'kirihama-vegan': 'language', attack: 'attack' };

export const Portfolio = ({ manifest, music, dashboardSize }: PortfolioProps) => {
  const { durationInFrames, fps } = useVideoConfig();
  if (!manifest || !dashboardSize) return <AbsoluteFill style={{ backgroundColor: C.bg }} />;
  const scene = (key: (typeof SCENES)[number]['key']): ReactNode => {
    switch (key) {
      case 'hook':
        return <Hook />;
      case 'proof':
        return <ProofBoard />;
      case 'montage':
        return <Montage stills={manifest.stills} />;
      case 'owner':
        return <Owner stills={manifest.stills} imgW={dashboardSize.w} imgH={dashboardSize.h} />;
      case 'end':
        return <EndCard />;
      default:
        return <DemoScene take={manifest.takes.find((t) => t.id === key)!} captions={CAPTIONS[key]} variant={DEMO[key]!} />;
    }
  };
  return (
    <AbsoluteFill>
      <Series>
        {SCENES.map((s) => (
          <Series.Sequence key={s.key} durationInFrames={s.frames} name={s.key}>
            {scene(s.key)}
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
