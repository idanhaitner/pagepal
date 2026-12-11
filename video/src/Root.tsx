import { Composition, staticFile, type CalculateMetadataFunction } from 'remotion';
import { parseLaunch } from './launch/data';
import { FPS, Launch, launchFrames, type LaunchProps } from './launch/Launch';

// The launch film reads video/public/footage/launch.json (npx tsx video/capture-launch.ts); its length follows the footage.
// Music only if launch-music.mp3 is there (npx tsx video/music.ts).
const withLaunch: CalculateMetadataFunction<LaunchProps> = async ({ props }) => {
  const res = await fetch(staticFile('footage/launch.json'));
  if (!res.ok) throw new Error('video/public/footage/launch.json is missing: run npx tsx video/capture-launch.ts from the repo root first');
  const music = (await fetch(staticFile('launch-music.mp3'), { method: 'HEAD' }).catch(() => null))?.ok ?? false;
  const data = parseLaunch(await res.json());
  return { props: { ...props, data, music }, durationInFrames: launchFrames(data, props.cut) };
};

export const RemotionRoot = () => (
  <>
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
    {/* Under 60 s for the Upwork Catalog video: basics, refuses, cost, install. */}
    <Composition
      id="LaunchShort"
      component={Launch}
      durationInFrames={launchFrames(null)}
      fps={FPS}
      width={1920}
      height={1080}
      defaultProps={{ data: null, music: false, cut: 'short' } satisfies LaunchProps}
      calculateMetadata={withLaunch}
    />
  </>
);
