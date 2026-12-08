// Building blocks of the launch film: light keynote look, real footage in a browser frame, a smooth camera.
import { Audio, Video } from '@remotion/media';
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, Freeze, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Rect } from '../manifest';
import { VIEW } from '../manifest';
import { EASE, FONT } from '../theme';
import type { LaunchTake } from './data';

/** Launch palette: cream ground, deep teal ink, mint accent; red only for the attack. */
export const L = { ground: '#f7f1e6', ground2: '#fffdf8', ink: '#0c2f33', sub: '#4a6467', mint: '#9be0d3', teal: '#2f9e8f', red: '#e5484d', card: '#ffffff' } as const;

export const clamp01 = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const ease = (f: number, a: number, b: number, from = 0, to = 1, e: (t: number) => number = EASE) => interpolate(f, [a, b], [from, to], { ...clamp01, easing: e });
export const smooth = Easing.inOut(Easing.cubic);

export const Ground = ({ children }: { children?: ReactNode }) => (
  <AbsoluteFill style={{ background: `radial-gradient(1400px 900px at 50% 38%, ${L.ground2}, ${L.ground} 70%)`, fontFamily: FONT, color: L.ink }}>{children}</AbsoluteFill>
);

/**
 * Word-by-word blur-in headline (and optional blur-out from `out`). `mark` words get the mint shimmer.
 */
export const Headline = ({ text, at = 0, out, size = 120, mark = [], wrap = false, style }: { text: string; at?: number; out?: number; size?: number; mark?: string[]; wrap?: boolean; style?: CSSProperties }) => {
  const f = useCurrentFrame();
  const words = text.split(' ');
  const o = out === undefined ? 1 : ease(f, out, out + 10, 1, 0);
  const ob = out === undefined ? 0 : ease(f, out, out + 10, 0, 14);
  return (
    <div style={{ fontSize: size, fontWeight: 800, letterSpacing: '-0.035em', lineHeight: 1.05, whiteSpace: wrap ? 'normal' : 'nowrap', opacity: o, filter: ob ? `blur(${ob}px)` : undefined, ...style }}>
      {words.map((w, i) => {
        const p = ease(f, at + i * 4, at + i * 4 + 14);
        const shimmer = mark.includes(w);
        const sweep = interpolate(f, [at + 10, at + 55], [-60, 160], clamp01);
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              marginRight: i < words.length - 1 ? '0.24em' : 0,
              opacity: p,
              filter: `blur(${(1 - p) * 16}px)`,
              transform: `translateY(${(1 - p) * 22}px)`,
              ...(shimmer
                ? { backgroundImage: `linear-gradient(100deg, ${L.teal} ${sweep - 40}%, ${L.mint} ${sweep}%, ${L.teal} ${sweep + 40}%)`, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent', paddingBottom: '0.08em' }
                : {}),
            }}
          >
            {w}
          </span>
        );
      })}
    </div>
  );
};

export const Center = ({ children, y = 0 }: { children: ReactNode; y?: number }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', transform: `translateY(${y}px)` }}>{children}</AbsoluteFill>
);

/** The product mark: a teal chat bubble with a mint shield inside. */
export const Mark = ({ size = 120 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 120 120" style={{ display: 'block', overflow: 'visible' }}>
    <path d="M60 8C30 8 8 27 8 53c0 14 7 27 18 35l-4 22 23-12c5 1 10 2 15 2 30 0 52-20 52-47S90 8 60 8z" fill={L.ink} />
    <path d="M60 30l20 7v15c0 13-8 22-20 27-12-5-20-14-20-27V37z" fill={L.mint} />
    <path d="M51 54l7 7 13-14" fill="none" stroke={L.ink} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** A real-looking browser window. Content area is w x (w * 9/16). */
export const BrowserFrame = ({ w, url, children, style }: { w: number; url: string; children: ReactNode; style?: CSSProperties }) => {
  const h = (w * 9) / 16;
  return (
    <div style={{ width: w, borderRadius: 18, overflow: 'hidden', background: '#fff', boxShadow: '0 50px 100px -30px rgba(12,47,51,.38), 0 0 0 1px rgba(12,47,51,.08)', ...style }}>
      <div style={{ height: 50, display: 'flex', alignItems: 'center', gap: 9, padding: '0 20px', background: '#f3f1ec', borderBottom: '1px solid #e4e0d8' }}>
        {['#ff5f57', '#febc2e', '#28c840'].map((c) => <i key={c} style={{ width: 13, height: 13, borderRadius: 7, background: c }} />)}
        <div style={{ margin: '0 auto', transform: 'translateX(-30px)', padding: '7px 26px', borderRadius: 10, background: '#fff', fontSize: 17, color: L.sub, fontFamily: FONT, letterSpacing: '0.01em' }}>{url}</div>
      </div>
      <div style={{ position: 'relative', width: w, height: h, overflow: 'hidden' }}>{children}</div>
    </div>
  );
};

/** Camera over the 1920x1080 capture: view centre (cx, cy) in capture px, scale s relative to "fit". */
export type Cam = { s: number; cx: number; cy: number };
export const FIT: Cam = { s: 1, cx: VIEW.w / 2, cy: VIEW.h / 2 };
export const mixCam = (a: Cam, b: Cam, t: number): Cam => ({ s: a.s + (b.s - a.s) * t, cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t });

/** Keeps the view inside the capture (no empty edge). */
export function fixCam(c: Cam): Cam {
  const hw = VIEW.w / (2 * c.s), hh = VIEW.h / (2 * c.s);
  return { s: c.s, cx: Math.min(VIEW.w - hw, Math.max(hw, c.cx)), cy: Math.min(VIEW.h - hh, Math.max(hh, c.cy)) };
}

/** A camera that frames `r` (capture px) to `fill` of the view height, optionally nudged. */
export const camOn = (r: Rect, fill = 0.9, dx = 0, dy = 0): Cam =>
  fixCam({ s: Math.max(1, Math.min((fill * VIEW.h) / r.h, (0.94 * VIEW.w) / r.w)), cx: r.x + r.w / 2 + dx, cy: r.y + r.h / 2 + dy });

/** Maps a capture rect to px inside a viewport of width w under camera c. */
export function toView(r: Rect, c: Cam, w: number): Rect {
  const k = (w / VIEW.w) * c.s, h = (w * 9) / 16;
  return { x: w / 2 + (r.x - c.cx) * k, y: h / 2 + (r.y - c.cy) * k, w: r.w * k, h: r.h * k };
}

/** One stretch of the source clip: from..to seconds, at `rate`. */
/** `hold`: seconds to stay on the segment's last frame after it plays. Only on a list's last segment (Footage holds after the last one). */
export type Seg = { from: number; to: number; rate?: number; hold?: number };
const playFrames = (s: Seg, fps: number) => Math.max(1, Math.round(((s.to - s.from) / (s.rate ?? 1)) * fps));
export const segFrames = (s: Seg, fps: number) => playFrames(s, fps) + Math.round((s.hold ?? 0) * fps);

/** Plays the segments back to back, then holds the last frame. Renders the 1920x1080 capture under camera `cam` into width w. */
export const Footage = ({ take, segs, cam, w, transform }: { take: LaunchTake; segs: Seg[]; cam: Cam; w: number; transform?: string }) => {
  const { fps } = useVideoConfig();
  const src = staticFile(take.file);
  const k = (w / VIEW.w) * cam.s, h = (w * 9) / 16;
  const style = { width: VIEW.w, height: VIEW.h } as const;
  let at = 0;
  const parts = segs.map((s, i) => {
    const d = playFrames(s, fps);
    const node = (
      <Sequence key={i} from={at} durationInFrames={d} name={`${take.id} ${s.from.toFixed(1)}-${s.to.toFixed(1)}s`} layout="none">
        <Video src={src} trimBefore={Math.round(s.from * fps)} playbackRate={s.rate ?? 1} style={style} muted />
      </Sequence>
    );
    at += d;
    return node;
  });
  const last = segs[segs.length - 1]!;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: VIEW.w, height: VIEW.h, transformOrigin: '0 0', transform: transform ?? `translate(${w / 2 - cam.cx * k}px, ${h / 2 - cam.cy * k}px) scale(${k})` }}>
      {parts}
      <Sequence from={at} name={`${take.id} hold`} layout="none">
        <Freeze frame={Math.max(0, Math.round(last.to * fps) - 1)}>
          <Video src={src} style={style} muted />
        </Freeze>
      </Sequence>
    </div>
  );
};

/** Total frames of a segment list (handy for timing overlays). */
export const segsFrames = (segs: Seg[], fps: number) => segs.reduce((n, s) => n + segFrames(s, fps), 0);
/** Scene frame at which source second `t` shows, if it is inside one of the segments. */
export function frameOf(segs: Seg[], t: number, fps: number): number {
  let at = 0;
  for (const s of segs) {
    if (t >= s.from && t <= s.to) return at + Math.round(((t - s.from) / (s.rate ?? 1)) * fps);
    at += segFrames(s, fps);
  }
  return at;
}

/** A glowing outline drawn in around a viewport rect. */
export const Outline = ({ r, at, until, color = L.teal, pad = 10, radius = 18 }: { r: Rect; at: number; until?: number; color?: string; pad?: number; radius?: number }) => {
  const f = useCurrentFrame();
  const p = ease(f, at, at + 14) * (until === undefined ? 1 : ease(f, until, until + 4, 1, 0));
  return (
    <div style={{ position: 'absolute', left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2, borderRadius: radius, border: `4px solid ${color}`, boxShadow: `0 0 0 6px ${color}2e, 0 0 36px ${color}99`, opacity: p, transform: `scale(${1.08 - 0.08 * p})` }} />
  );
};

/** A pill label that springs in. */
export const Chip = ({ text, at, tone = 'ink', style, size = 34 }: { text: ReactNode; at: number; tone?: 'ink' | 'mint' | 'red' | 'card'; style?: CSSProperties; size?: number }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: f - at, fps, config: { damping: 14, stiffness: 170 } });
  const bg = { ink: L.ink, mint: L.mint, red: L.red, card: L.card }[tone];
  const fg = tone === 'mint' || tone === 'card' ? L.ink : '#fff';
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12, padding: '16px 30px', borderRadius: 999, background: bg, color: fg, fontSize: size, fontWeight: 700, letterSpacing: '-0.01em', boxShadow: '0 20px 40px -18px rgba(12,47,51,.45)', opacity: Math.min(1, s * 1.5), transform: `translateY(${(1 - s) * 30}px) scale(${0.8 + 0.2 * s})`, whiteSpace: 'nowrap', ...style }}>
      {text}
    </div>
  );
};

/**
 * The left-column statement that sits on the ground next to the floating widget: a small eyebrow, a big line, an optional sub-line.
 * Words blur in like every headline; `out` blurs the whole block away (for swaps).
 */
export const Statement = ({ eyebrow, text, sub, at, out, size = 98, tone = L.teal }: { eyebrow?: string; text: string; sub?: string; at: number; out?: number; size?: number; tone?: string }) => {
  const f = useCurrentFrame();
  const e = ease(f, at - 6, at + 8);
  const o = out === undefined ? 1 : ease(f, out, out + 10, 1, 0);
  return (
    <div style={{ position: 'absolute', left: 150, top: 0, bottom: 0, width: 940, display: 'flex', flexDirection: 'column', justifyContent: 'center', opacity: o, filter: o < 1 ? `blur(${(1 - o) * 12}px)` : undefined }}>
      {eyebrow && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 26, opacity: e, transform: `translateX(${(1 - e) * -20}px)` }}>
          <i style={{ width: 14, height: 14, borderRadius: 7, background: tone, boxShadow: `0 0 0 ${6 * e}px ${tone}26`, transform: `scale(${e})` }} />
          <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: '0.16em', color: tone }}>{eyebrow}</span>
        </div>
      )}
      <Headline text={text} at={at} size={size} wrap />
      {sub && <div style={{ marginTop: 30 }}><Headline text={sub} at={at + 14} size={46} wrap style={{ fontWeight: 600, letterSpacing: '-0.01em', color: L.sub }} /></div>}
    </div>
  );
};

/** A sound effect at scene frame `at`. */
export const Sfx = ({ name, at, volume = 1 }: { name: 'pop' | 'send' | 'click' | 'swell' | 'impact'; at: number; volume?: number }) => (
  <Sequence from={Math.max(0, Math.round(at))} durationInFrames={60} name={`sfx ${name}`} layout="none">
    <Audio src={staticFile(`sfx/${name}.wav`)} volume={volume} />
  </Sequence>
);

/** Rises from below with a soft spring (phones, browser windows). */
export const useRise = (at: number, dist = 700) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: f - at, fps, config: { damping: 20, stiffness: 90, mass: 1 } });
  return { transform: `translateY(${(1 - s) * dist}px)`, opacity: Math.min(1, s * 3) };
};
