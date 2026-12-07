import { AbsoluteFill, Img, staticFile } from 'remotion';
import { CAPTIONS, PROOF } from './copy';
import type { Manifest } from './manifest';
import { C, FONT } from './theme';

export type PosterProps = { manifest: Manifest | null };

/** Upwork thumbnail: the title on the left, the real open widget (Port Alder answer, cited) on the right. */
export const Poster = ({ manifest }: PosterProps) => {
  if (!manifest) return <AbsoluteFill style={{ backgroundColor: C.bg }} />;
  const panel = manifest.takes.find((t) => t.id === 'bike-answer')!.rects.panel;
  const s = 1.45;
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, backgroundImage: `radial-gradient(1100px 700px at 80% 30%, ${C.accent2}45, transparent 70%)`, fontFamily: FONT, color: C.text }}>
      <div style={{ position: 'absolute', left: 110, top: 150, width: 960 }}>
        <div style={{ fontSize: 112, fontWeight: 800, lineHeight: 1.02, letterSpacing: '-0.02em' }}>{CAPTIONS.end[0]}</div>
        <div style={{ fontSize: 56, fontWeight: 700, color: C.accent, marginTop: 28 }}>{CAPTIONS.end[1]}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 56 }}>
          {PROOF.slice(0, 2).map((p) => (
            <div key={p.value} style={{ padding: '12px 26px', borderRadius: 999, border: `3px solid ${C.accent2}`, fontSize: 36, fontWeight: 600 }}>
              {p.value} {p.label.split(' (')[0]}
            </div>
          ))}
        </div>
      </div>
      <div style={{ position: 'absolute', right: 90, top: (1080 - panel.h * s) / 2, width: panel.w * s, height: panel.h * s, borderRadius: 26 * s, overflow: 'hidden', boxShadow: '0 50px 100px -30px #000e' }}>
        <Img src={staticFile(manifest.stills.montage['bike-hire'])} style={{ position: 'absolute', width: 1920 * s, height: 1080 * s, left: -panel.x * s, top: -panel.y * s }} />
      </div>
    </AbsoluteFill>
  );
};
