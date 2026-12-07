import type { ReactNode } from 'react';
import { AbsoluteFill, Series } from 'remotion';
import { CAPTIONS } from './copy';
import type { Manifest, SceneId } from './manifest';
import { DemoScene, type Variant } from './scenes/DemoScene';
import { Hook } from './scenes/Hook';
import { SCENES } from './timeline';
import { C } from './theme';

export type PortfolioProps = { manifest: Manifest | null; music: boolean };

const DEMO: Partial<Record<SceneId, Variant>> = { 'bike-answer': 'answer', 'bike-not-sure': 'not-sure', 'kirihama-vegan': 'language', attack: 'attack' };

export const Portfolio = ({ manifest }: PortfolioProps) => {
  if (!manifest) return <AbsoluteFill style={{ backgroundColor: C.bg }} />;
  const scene = (key: (typeof SCENES)[number]['key']): ReactNode => {
    if (key === 'hook') return <Hook />;
    const variant = DEMO[key as SceneId];
    if (variant) return <DemoScene take={manifest.takes.find((t) => t.id === key)!} captions={CAPTIONS[key as keyof typeof CAPTIONS]} variant={variant} />;
    return <AbsoluteFill style={{ backgroundColor: C.bg }} />;
  };
  return (
    <Series>
      {SCENES.map((s) => (
        <Series.Sequence key={s.key} durationInFrames={s.frames} name={s.key}>
          {scene(s.key)}
        </Series.Sequence>
      ))}
    </Series>
  );
};
