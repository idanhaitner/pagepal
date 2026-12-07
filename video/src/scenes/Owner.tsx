import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { CAPTIONS } from '../copy';
import type { Manifest } from '../manifest';
import { C, FONT } from '../theme';
import { Caption } from '../ui/Caption';

const CARD_W = 900;

/** The owner dashboard on a card at the right, slowly panning down to the "missing information" form. */
export const Owner = ({ stills, imgW, imgH }: { stills: Manifest['stills']; imgW: number; imgH: number }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const h = (CARD_W / imgW) * imgH;
  const viewH = 960;
  const pan = interpolate(frame, [6, durationInFrames - 4], [0, Math.max(0, h - viewH)], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const zoom = interpolate(frame, [0, durationInFrames], [1, 1.04]);
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <div style={{ position: 'absolute', right: 80, top: 60, width: CARD_W, height: viewH, borderRadius: 28, overflow: 'hidden', boxShadow: '0 40px 90px -30px #000d', transform: `scale(${zoom})`, background: '#fff' }}>
        <Img src={staticFile(stills.dashboard)} style={{ width: CARD_W, height: h, transform: `translateY(${-pan}px)` }} />
        {stills.dashboardIsSample && (
          <div style={{ position: 'absolute', top: 22, right: 22, padding: '10px 20px', borderRadius: 999, background: C.bg, color: C.text, fontFamily: FONT, fontWeight: 700, fontSize: 30 }}>Sample data</div>
        )}
      </div>
      <Caption lines={CAPTIONS.owner} at={[6, 30]} scrim={false} maxWidth={760} />
    </AbsoluteFill>
  );
};
