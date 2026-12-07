import { Video } from '@remotion/media';
import { AbsoluteFill, Easing, Freeze, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Rect, Take } from '../manifest';
import { VIEW } from '../manifest';
import { C, TEAL, type Tint } from '../theme';
import { Caption } from '../ui/Caption';
import { Highlight, type Camera } from '../ui/Highlight';
import { Stamp } from '../ui/Stamp';

export type Variant = 'answer' | 'not-sure' | 'language' | 'attack';
const ZOOM = 1.5;
const MARGIN = 60;

/** The zoomed camera: the panel at 1.5x, its right edge MARGIN px from the frame edge, vertically centred and kept in frame. */
export function targetCamera(panel: Rect): Camera {
  const s = ZOOM;
  const tx = VIEW.w - MARGIN - s * (panel.x + panel.w);
  const h = s * panel.h;
  const top = Math.min(Math.max(MARGIN / 2, VIEW.h / 2 - h / 2), VIEW.h - MARGIN / 2 - h);
  // Keep the scaled frame covering the whole viewport (no background strip at an edge).
  const clamp = (v: number, size: number) => Math.min(0, Math.max(size - size * s, v));
  return { s, tx: clamp(tx, VIEW.w), ty: clamp(top - s * panel.y, VIEW.h) };
}

/** One live-demo scene: real footage with the dead time cut (typing at 2x, the AI wait removed, answers untouched). */
export const DemoScene = ({ take, captions, variant, tint = TEAL }: { take: Take; captions: string[]; variant: Variant; tint?: Tint }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const src = staticFile(take.file);
  const f = (sec: number) => Math.round(sec * fps);
  const { typed, sent, answer, end } = take.marks;
  const a = Math.round(f(typed) / 2); // site beat + typing, at 2x
  const b = f(sent + 0.3) - f(typed); // Enter and the "thinking" dots, 1x
  const cStart = f(Math.max(sent + 0.3, answer - 0.6));
  const c = Math.min(f(end) - cStart, durationInFrames - a - b);
  const hold = durationInFrames - a - b - c; // hold the last frame for reading time
  const answerAt = a + b; // scene frame where the answer segment starts

  const target = targetCamera(take.rects.panel);
  const z = interpolate(frame, [answerAt + 2, answerAt + 42], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
  const cam: Camera = { s: 1 + (target.s - 1) * z, tx: target.tx * z, ty: target.ty * z };
  // A slow push toward the panel for the whole scene, so the picture never sits still (the last frame is held for reading time).
  const push = interpolate(frame, [0, durationInFrames], [1, 1.06]);
  const origin = `${target.tx + target.s * (take.rects.panel.x + take.rects.panel.w / 2)}px ${target.ty + target.s * (take.rects.panel.y + take.rects.panel.h / 2)}px`;
  const markAt = answerAt + 40;
  const maxWidth = Math.max(700, target.tx + target.s * take.rects.panel.x - 110 - 60);
  const video = { width: VIEW.w, height: VIEW.h } as const;

  return (
    <AbsoluteFill style={{ backgroundColor: tint.bg }}>
      <AbsoluteFill style={{ transform: `scale(${push})`, transformOrigin: origin }}>
      <AbsoluteFill style={{ transform: `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.s})`, transformOrigin: '0 0' }}>
        <Sequence durationInFrames={a} name="Site and typing (2x)">
          <Video src={src} playbackRate={2} style={video} muted />
        </Sequence>
        <Sequence from={a} durationInFrames={b} name="Send">
          <Video src={src} trimBefore={f(typed)} style={video} muted />
        </Sequence>
        <Sequence from={a + b} durationInFrames={c} name="Answer (real time)">
          <Video src={src} trimBefore={cStart} style={video} muted />
        </Sequence>
        {hold > 0 && (
          <Sequence from={a + b + c} durationInFrames={hold} name="Hold">
            <Freeze frame={cStart + c - 1}>
              <Video src={src} style={video} muted />
            </Freeze>
          </Sequence>
        )}
      </AbsoluteFill>
      {variant === 'attack' && (
        <AbsoluteFill style={{ boxShadow: `inset 0 0 160px 30px ${C.red}`, opacity: interpolate(frame, [a * 0.3, a * 0.5, answerAt, answerAt + 10], [0, 0.75, 0.75, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }} />
      )}
      {variant === 'answer' && take.rects.sources && <Highlight rect={take.rects.sources} cam={cam} at={markAt} color={tint.mark} />}
      {variant === 'not-sure' && take.rects.form && <Highlight rect={take.rects.form} cam={cam} at={markAt} color={tint.mark} />}
      {variant === 'language' && take.rects.highlight && <Highlight rect={take.rects.highlight} cam={cam} at={markAt} color={tint.mark} underline />}
      {variant === 'attack' && (
        <Stamp text="BLOCKED" at={markAt} x={target.tx + target.s * (take.rects.answer.x + take.rects.answer.w / 2)} y={target.ty + target.s * (take.rects.answer.y + take.rects.answer.h) + 120} />
      )}
      </AbsoluteFill>
      <Caption lines={captions} at={[10, markAt]} maxWidth={maxWidth} tint={tint} />
    </AbsoluteFill>
  );
};
