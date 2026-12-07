import { AbsoluteFill, Composition, Still, staticFile, type CalculateMetadataFunction } from 'remotion';
import { parseManifest } from './manifest';
import { Portfolio, type PortfolioProps } from './Portfolio';
import { FPS, TOTAL_FRAMES } from './timeline';

// The capture manifest (video/capture.ts) is validated before anything renders.
const withManifest: CalculateMetadataFunction<PortfolioProps> = async ({ props }) => {
  const res = await fetch(staticFile('footage/manifest.json'));
  if (!res.ok) throw new Error('video/public/footage/manifest.json is missing: run npx tsx video/capture.ts from the repo root first');
  return { props: { ...props, manifest: parseManifest(await res.json()) } };
};

const Placeholder = () => <AbsoluteFill style={{ backgroundColor: '#0c2f33' }} />;

export const RemotionRoot = () => (
  <>
    <Composition
      id="Portfolio"
      component={Portfolio}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
      defaultProps={{ manifest: null, music: false } satisfies PortfolioProps}
      calculateMetadata={withManifest}
    />
    <Still id="Poster" component={Placeholder} width={1920} height={1080} />
  </>
);
