import { Composition, Still, staticFile, type CalculateMetadataFunction } from 'remotion';
import { parseManifest, type Manifest } from './manifest';
import { Portfolio, type PortfolioProps } from './Portfolio';
import { Poster, type PosterProps } from './Poster';
import { FPS, TOTAL_FRAMES } from './timeline';
import { parseLaunch } from './launch/data';
import { Launch, launchFrames, type LaunchProps } from './launch/Launch';

// The capture manifest (video/capture.ts) is validated before anything renders.
async function loadManifest(): Promise<Manifest> {
  const res = await fetch(staticFile('footage/manifest.json'));
  if (!res.ok) throw new Error('video/public/footage/manifest.json is missing: run npx tsx video/capture.ts from the repo root first');
  return parseManifest(await res.json());
}

const withManifest: CalculateMetadataFunction<PortfolioProps> = async ({ props }) => {
  const manifest = await loadManifest();
  const img = new Image();
  img.src = staticFile(manifest.stills.dashboard);
  await img.decode();
  return { props: { ...props, manifest, dashboardSize: { w: img.naturalWidth, h: img.naturalHeight } } };
};
// The launch film reads video/public/footage/launch.json (npx tsx video/capture-launch.ts); its length follows the footage.
// Music only if launch-music.mp3 is there (npx tsx video/music.ts).
const withLaunch: CalculateMetadataFunction<LaunchProps> = async ({ props }) => {
  const res = await fetch(staticFile('footage/launch.json'));
  if (!res.ok) throw new Error('video/public/footage/launch.json is missing: run npx tsx video/capture-launch.ts from the repo root first');
  const music = (await fetch(staticFile('launch-music.mp3'), { method: 'HEAD' }).catch(() => null))?.ok ?? false;
  const data = parseLaunch(await res.json());
  return { props: { ...props, data, music }, durationInFrames: launchFrames(data) };
};
const posterManifest: CalculateMetadataFunction<PosterProps> = async ({ props }) => ({ props: { ...props, manifest: await loadManifest() } });

export const RemotionRoot = () => (
  <>
    <Composition
      id="Portfolio"
      component={Portfolio}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
      defaultProps={{ manifest: null, music: false, dashboardSize: null } satisfies PortfolioProps}
      calculateMetadata={withManifest}
    />
    <Composition
      id="Launch"
      component={Launch}
      durationInFrames={launchFrames(null)}
      fps={FPS}
      width={1920}
      height={1080}
      defaultProps={{ data: null, music: false } satisfies LaunchProps}
      calculateMetadata={withLaunch}
    />
    <Still id="Poster" component={Poster} width={1920} height={1080} defaultProps={{ manifest: null } satisfies PosterProps} calculateMetadata={posterManifest} />
  </>
);
