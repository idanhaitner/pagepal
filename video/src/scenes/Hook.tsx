import { AbsoluteFill } from 'remotion';
import { CAPTIONS } from '../copy';
import { C } from '../theme';
import { Caption } from '../ui/Caption';

export const Hook = () => (
  <AbsoluteFill style={{ backgroundColor: C.bg, backgroundImage: `radial-gradient(1200px 700px at 85% 20%, ${C.accent2}40, transparent 70%)` }}>
    <Caption lines={CAPTIONS.hook} at={[8, 50]} scrim={false} maxWidth={1500} size="xl" />
  </AbsoluteFill>
);
