import { AbsoluteFill, Composition, Still } from 'remotion';
import { FPS, TOTAL_FRAMES } from './timeline';

const Placeholder = () => <AbsoluteFill style={{ backgroundColor: '#0c2f33' }} />;

export const RemotionRoot = () => (
  <>
    <Composition id="Portfolio" component={Placeholder} durationInFrames={TOTAL_FRAMES} fps={FPS} width={1920} height={1080} />
    <Still id="Poster" component={Placeholder} width={1920} height={1080} />
  </>
);
