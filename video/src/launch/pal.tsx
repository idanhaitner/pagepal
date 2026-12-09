// Pal, the PagePal mascot: a glossy floating robot with an LED face on a dark visor, long thin arms, and a body that is a page
// with a folded corner. Drawn in SVG with gradients, a glow and a ground shadow for depth; every gesture is a pose it springs into.
import type { ReactNode } from 'react';
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT } from '../theme';
import { ease, L, smooth } from './kit';

export type PalMood =
  | 'idle' | 'wave' | 'nod' | 'point' | 'cite' | 'handoff' | 'speak' | 'flip' | 'brace' | 'shield' | 'suspect' | 'stop' | 'proud' | 'idea' | 'coin' | 'celebrate' | 'wink' | 'gulp';

type Hand = readonly [x: number, y: number, rot: number, scale: number];
type Eyes = 'open' | 'happy' | 'wink' | 'wide' | 'firm' | 'flat' | 'squeeze';
type Mouth = 'smile' | 'grin' | 'flat' | 'o';
type Pose = { l: Hand; r: Hand; eyes: Eyes; mouth: Mouth; tilt: number; lean: number; look: readonly [number, number] };

const REST: Pose = { l: [26, 188, -10, 1], r: [174, 188, 10, 1], eyes: 'open', mouth: 'smile', tilt: 0, lean: 0, look: [0, 0] };
const POSES: Record<PalMood, Partial<Pose>> = {
  idle: {},
  wave: { r: [190, 78, 18, 1.15], eyes: 'happy', mouth: 'grin', tilt: -5 },
  nod: { eyes: 'happy', mouth: 'grin' },
  point: { r: [204, 128, 78, 1.3], l: [34, 176, -22, 1], lean: 6, look: [1, 0.15], mouth: 'grin' },
  cite: { r: [166, 122, 8, 1.1], look: [0.8, -0.5] },
  handoff: { l: [10, 140, -55, 1.1], r: [190, 140, 55, 1.1], eyes: 'flat', mouth: 'flat', tilt: 7 },
  speak: { l: [20, 150, -32, 1.05], r: [184, 150, 30, 1.05], eyes: 'happy', mouth: 'o', look: [0.3, -0.2] },
  flip: { l: [12, 120, -34, 1.1], r: [188, 120, 34, 1.1], eyes: 'happy', mouth: 'grin' },
  brace: { l: [70, 100, 28, 1.2], r: [130, 100, -28, 1.2], eyes: 'squeeze', mouth: 'o' },
  shield: { l: [56, 164, 14, 1.1], r: [144, 164, -14, 1.1], eyes: 'firm', mouth: 'flat' },
  suspect: { r: [122, 126, -28, 1], eyes: 'firm', mouth: 'flat', look: [0.9, 0], tilt: -6 },
  stop: { r: [198, 110, 0, 1.9], l: [28, 186, -8, 1], eyes: 'firm', mouth: 'flat', lean: 4, look: [0.5, 0] },
  proud: { l: [62, 172, 42, 1], r: [138, 172, -42, 1], eyes: 'happy', mouth: 'grin' },
  idea: { r: [184, 74, 10, 1.1], eyes: 'wide', mouth: 'o', look: [0, -0.5] },
  coin: { r: [160, 140, 0, 1.1], look: [0.6, -0.3] },
  celebrate: { l: [12, 70, -30, 1.2], r: [188, 70, 30, 1.2], eyes: 'happy', mouth: 'grin' },
  wink: { r: [164, 130, -24, 1.1], eyes: 'wink', mouth: 'grin', tilt: 6 },
  gulp: { l: [22, 150, -30, 1], r: [178, 150, 30, 1], eyes: 'wide', mouth: 'o' },
};
/** Moods that are a beat, not a state: after this many frames Pal relaxes back to rest. */
const DUR: Partial<Record<PalMood, number>> = { wave: 64, nod: 40, wink: 54, idea: 84, celebrate: 96, coin: 84, flip: 84, speak: 84 };

const mixN = (a: number, b: number, t: number) => a + (b - a) * t;
const mixH = (a: Hand, b: Hand, t: number): Hand => [mixN(a[0], b[0], t), mixN(a[1], b[1], t), mixN(a[2], b[2], t), mixN(a[3], b[3], t)];
const GLOW = '#b9fff0';

const eye = (kind: Eyes, side: -1 | 1, blink: number, wide: number) => {
  const k = kind === 'wink' ? (side === 1 ? 'happy' : 'open') : kind;
  const stroke = { fill: 'none', stroke: GLOW, strokeWidth: 5.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  if (k === 'happy') return <path d="M-8 4Q0 -9 8 4" {...stroke} />;
  if (k === 'squeeze') return <path d="M-6 -8L5 0L-6 8" {...stroke} transform={`scale(${-side} 1)`} />;
  if (k === 'flat') return <rect x={-8} y={-2.5} width={16} height={5} rx={2.5} fill={GLOW} />;
  if (k === 'firm') return <path d="M-6 -9L6 -2V7a6 5 0 0 1-12 0z" fill={GLOW} transform={`scale(${-side} 1)`} />;
  if (k === 'wide') return <circle r={9 + 2 * wide} fill={GLOW} />;
  return <rect x={-5.5} y={-12 * blink} width={11} height={24 * blink} rx={5.5} fill={GLOW} transform={`scale(${1 + 0.25 * wide})`} />;
};

const Defs = () => (
  <defs>
    <radialGradient id="pal-shell" cx="0.32" cy="0.24" r="0.95"><stop offset="0" stopColor="#ffffff" /><stop offset="0.5" stopColor="#deefea" /><stop offset="1" stopColor="#86bdb1" /></radialGradient>
    <linearGradient id="pal-visor" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stopColor="#1c4d53" /><stop offset="1" stopColor="#051a1d" /></linearGradient>
    <linearGradient id="pal-ear" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4fb9a9" /><stop offset="1" stopColor="#1d6e63" /></linearGradient>
    <radialGradient id="pal-ball" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor="#f0fffb" /><stop offset="0.5" stopColor={L.mint} /><stop offset="1" stopColor={L.teal} /></radialGradient>
    <radialGradient id="pal-ball-red" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor="#ffe3e3" /><stop offset="0.5" stopColor="#ff7b7f" /><stop offset="1" stopColor={L.red} /></radialGradient>
    <linearGradient id="pal-page" x1="0" y1="0" x2="0.5" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#cfe8e1" /></linearGradient>
    <linearGradient id="pal-fold" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#5fb8aa" /><stop offset="1" stopColor="#c9efe6" /></linearGradient>
    <linearGradient id="pal-shield" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d9f8f0" /><stop offset="0.5" stopColor={L.mint} /><stop offset="1" stopColor={L.teal} /></linearGradient>
    <filter id="pal-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
    <clipPath id="pal-shield-clip"><path d="M0 -26l22 8v16c0 14-9 24-22 30-13-6-22-16-22-30v-16z" /></clipPath>
  </defs>
);

/**
 * From frame `at` Pal springs from the `from` pose into `mood`. `say` fills the speech bubble (speak, flip). `head` crops to the head
 * (app icon); `wide` 0..1 opens the eyes and mouth; `ground` draws the floor shadow.
 */
export const Pal = ({ size = 200, mood = 'idle', at = 0, from = 'idle', say, head = false, wide = 0, ground = true }: {
  size?: number; mood?: PalMood; at?: number; from?: PalMood; say?: string; head?: boolean; wide?: number; ground?: boolean;
}) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = Math.max(0, f - at);
  const raw = mood === from ? 1 : spring({ frame: f - at, fps, config: { damping: 13, stiffness: 150 } });
  const dur = DUR[mood];
  const hold = dur === undefined ? 1 : ease(t, dur, dur + 14, 1, 0);
  const A: Pose = { ...REST, ...(DUR[from] === undefined ? POSES[from] : {}) }, B: Pose = { ...REST, ...POSES[mood] };
  const w = Math.min(1.15, raw);
  const rest = 1 - hold; // 0 while the mood holds, 1 once it has relaxed
  const num = (a: number, b: number, r: number) => mixN(mixN(a, b, w), r, rest);
  let l = mixH(mixH(A.l, B.l, w), REST.l, rest), r = mixH(mixH(A.r, B.r, w), REST.r, rest);
  const on = raw > 0.3 && hold > 0.5;
  const eyes = on ? B.eyes : raw <= 0.3 ? A.eyes : REST.eyes, mouth = on ? B.mouth : raw <= 0.3 ? A.mouth : REST.mouth;
  const act = on ? mood : 'idle'; // which extras (props, motion) are live
  const pop = Math.max(0, raw) * hold;

  // Motion every pose shares: float, blink, a drifting glance; each part lags the one above it.
  const bob = (lag: number, amp = 4) => (head ? 0 : Math.sin((f - lag) / 15) * amp);
  const blink = f % 110 < 4 || (f + 40) % 173 < 3 ? 0.12 : 1;
  const hop = act === 'celebrate' ? -18 * Math.abs(Math.sin(t / 5)) * Math.exp(-t / 45) : act === 'idea' ? -16 * Math.sin(Math.min(Math.PI, t / 5)) : 0;
  const shake = act === 'brace' ? Math.sin(f * 2.3) * 3 : 0;
  const nod = mood === 'nod' ? 8 * Math.abs(Math.sin(t / 5)) * Math.exp(-t / 22) : 0;
  const lookX = num(A.look[0], B.look[0], 0) + Math.sin(f / 47) * 0.22, lookY = num(A.look[1], B.look[1], 0) + Math.sin(f / 61) * 0.12;
  const tilt = num(A.tilt, B.tilt, 0) + Math.sin(f / 33) * 1.2, lean = num(A.lean, B.lean, 0);
  const spin = act === 'flip' || (mood === 'flip' && t < 30) ? Math.cos(2 * Math.PI * ease(t, 2, 28, 0, 1, smooth)) : 1;
  if (act === 'wave') r = [r[0] + Math.sin(t / 3) * 5, r[1], r[2] + Math.sin(t / 3) * 24, r[3]];
  if (act === 'celebrate') { l = [l[0], l[1] + Math.sin(t / 3) * 5, l[2], l[3]]; r = [r[0], r[1] - Math.sin(t / 3) * 5, r[2], r[3]]; }
  const coinUp = act === 'coin' ? 78 * Math.abs(Math.sin((Math.PI * Math.min(t, 72)) / 36)) : 0;
  const red = act === 'stop';
  const sway = Math.sin((f - 5) / 9) * 2 - tilt * 0.35;

  const hand = (h: Hand, side: -1 | 1, lag: number) => (
    <g transform={`translate(${h[0]} ${h[1] + bob(lag, 5)}) rotate(${h[2]}) scale(${h[3] * side} ${h[3]})`}>
      <circle cx={-8} cy={-5} r={5.5} fill="url(#pal-shell)" />
      <ellipse rx={12} ry={15} fill="url(#pal-shell)" stroke="rgba(12,47,51,.2)" strokeWidth={1} />
      {red && side === 1 && <path d="M-4 -6v9M0 -8v11M4 -6v9" stroke="rgba(12,47,51,.25)" strokeWidth={1.4} strokeLinecap="round" />}
    </g>
  );
  /** A long thin arm from the shoulder to the hand, sagging a little. */
  const arm = (h: Hand, side: -1 | 1, lag: number) => {
    const sx = 100 + side * 30, sy = 152 + bob(6), hx = h[0], hy = h[1] + bob(lag, 5);
    return <path d={`M${sx} ${sy}Q${(sx + hx) / 2 + side * 12} ${(sy + hy) / 2 + 14} ${hx} ${hy}`} fill="none" stroke={L.ink} strokeWidth={5} strokeLinecap="round" />;
  };
  const bubble = (text: string) => {
    const bw = 36 + [...text].length * (/[^\u0000-\u024f]/.test(text) ? 28 : 19);
    return (
      <g transform={`translate(156 ${14 + bob(14, 3)}) scale(${pop})`}>
        <path d="M8 34l-10 16 24-14z" fill={L.ink} />
        <rect x={0} y={-18} width={bw} height={56} rx={28} fill={L.ink} />
        <text x={bw / 2} y={20} textAnchor="middle" fontSize={29} fontWeight={800} fill="#fff" fontFamily={`${FONT}, 'Geeza Pro', 'Hiragino Sans', sans-serif`}>{text}</text>
      </g>
    );
  };
  let extra: ReactNode = null;
  if (act === 'shield') {
    const glint = ease(t, 16, 38, -40, 40);
    extra = (
      <g transform={`translate(100 ${166 + bob(6)}) scale(${1.45 * pop})`}>
        <path d="M0 -26l22 8v16c0 14-9 24-22 30-13-6-22-16-22-30v-16z" fill="url(#pal-shield)" stroke={L.ink} strokeWidth={3} strokeLinejoin="round" />
        <g clipPath="url(#pal-shield-clip)">
          <path d="M0 -26v54c-13-6-22-16-22-30v-16z" fill="#fff" opacity={0.22} />
          <rect x={glint - 5} y={-34} width={10} height={70} fill="#fff" opacity={0.75} transform="skewX(-20)" />
        </g>
        <path d="M-9 1l6 7 13-14" fill="none" stroke={L.ink} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  } else if (act === 'stop') {
    const ring = (t % 30) / 30;
    extra = <circle cx={r[0]} cy={r[1]} r={24 + 30 * ring} fill="none" stroke={L.red} strokeWidth={4 * (1 - ring)} opacity={1 - ring} />;
  } else if (act === 'cite') {
    extra = (
      <g transform={`translate(168 ${82 + bob(12, 5)}) rotate(8) scale(${pop})`}>
        <path d="M-17 -22h24l10 10v30a4 4 0 0 1-4 4h-30a4 4 0 0 1-4-4v-36a4 4 0 0 1 4-4z" fill="url(#pal-page)" stroke={L.ink} strokeWidth={2.5} strokeLinejoin="round" />
        <path d="M7 -22v7a3 3 0 0 0 3 3h7z" fill="url(#pal-fold)" stroke={L.ink} strokeWidth={2} strokeLinejoin="round" />
        <path d="M-10 -4h16M-10 4h20" stroke={L.teal} strokeWidth={3.5} strokeLinecap="round" />
        <circle cx={12} cy={18} r={9} fill={L.teal} stroke="#fff" strokeWidth={2} />
        <path d="M8 18l3 3 6-6" fill="none" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  } else if (act === 'handoff') {
    const go = ease(t, 16, 46, 0, 1, smooth);
    extra = (
      <g transform={`translate(${100 + 104 * go} ${150 - 56 * Math.sin(Math.PI * go * 0.7) + bob(10, 4)}) rotate(${-10 + 14 * go}) scale(${Math.min(1, t / 14) * (0.7 + 0.5 * go)})`}>
        <rect x={-18} y={-13} width={36} height={26} rx={4} fill="#fff" stroke={L.ink} strokeWidth={2.5} />
        <path d="M-17 -11l17 13 17-13" fill="none" stroke={L.ink} strokeWidth={2.5} strokeLinejoin="round" />
        <circle cx={16} cy={-12} r={6} fill={L.teal} />
      </g>
    );
  } else if ((act === 'speak' || act === 'flip') && say) {
    extra = bubble(say);
  } else if (act === 'idea') {
    extra = (
      <g transform={`translate(${100 + sway} ${8 + hop})`}>
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i * Math.PI) / 4, k = ease(t, 2 + i, 14 + i), o = 14 + 12 * k;
          return <line key={i} x1={Math.cos(a) * 14} y1={Math.sin(a) * 14} x2={Math.cos(a) * o} y2={Math.sin(a) * o} stroke={L.teal} strokeWidth={3.5} strokeLinecap="round" opacity={hold * (1 - 0.5 * k)} />;
        })}
      </g>
    );
  } else if (act === 'coin') {
    extra = (
      <g transform={`translate(${r[0]} ${r[1] - 22 - coinUp + bob(10, 5)}) scale(${Math.cos(t * 0.45) * (coinUp > 2 ? 1 : 0) + (coinUp > 2 ? 0 : 1)} 1)`}>
        <circle r={12} fill="url(#pal-shield)" stroke={L.ink} strokeWidth={2.5} />
        <text y={6} textAnchor="middle" fontSize={16} fontWeight={800} fill={L.ink} fontFamily={FONT}>$</text>
      </g>
    );
  } else if (act === 'celebrate') {
    extra = (
      <>
        {Array.from({ length: 14 }, (_, i) => {
          const a = -Math.PI / 2 + (i - 6.5) * 0.36, v = 5 + (i % 4) * 1.4, x = 100 + Math.cos(a) * v * t, y = 70 + Math.sin(a) * v * t + 0.11 * t * t;
          return <rect key={i} x={x} y={y} width={7} height={11} rx={2} fill={[L.mint, L.teal, L.red, L.ink][i % 4]} opacity={Math.max(0, 1 - t / 60)} transform={`rotate(${t * (8 + i)} ${x + 3} ${y + 5})`} />;
        })}
      </>
    );
  } else if (act === 'wink') {
    const s = Math.sin(Math.min(Math.PI, t / 9));
    extra = <path d="M0 -13Q2 -2 13 0Q2 2 0 13Q-2 2 -13 0Q-2 -2 0 -13z" fill={L.teal} transform={`translate(178 44) scale(${s}) rotate(${t * 4})`} />;
  }

  const fx = 100 + lookX * 7, fy = 78 + lookY * 5; // the face slides inside the visor: the head seems to turn
  return (
    <svg width={size} height={head ? size : size * 1.14} viewBox={head ? '30 0 140 132' : '0 0 200 228'} style={{ display: 'block', overflow: 'visible', filter: head ? undefined : 'drop-shadow(0 12px 14px rgba(12,47,51,.26))' }}>
      <Defs />
      {ground && !head && <ellipse cx={100} cy={220} rx={36 + bob(0, 3) + hop * 0.5} ry={5} fill={L.ink} opacity={0.16 + hop * 0.004} />}
      <g transform={`translate(${100 + shake} ${hop}) scale(${spin} 1) translate(-100 0)`}>
        {!head && (
          <>
            {arm(l, -1, 10)}
            {arm(r, 1, 12)}
            {hand(l, -1, 10)}
            <g transform={`translate(${-lookX * 1.5} ${bob(6)}) rotate(${lean - tilt * 0.3} 100 164)`}>
              <path d="M76 132h40l16 16v44a8 8 0 0 1-8 8H76a8 8 0 0 1-8-8v-52a8 8 0 0 1 8-8z" fill="url(#pal-page)" stroke="rgba(12,47,51,.16)" strokeWidth={1.2} />
              <path d="M116 132v10a6 6 0 0 0 6 6h10z" fill="url(#pal-fold)" />
              <path d="M116 148h16l-4 5h-9z" fill={L.ink} opacity={0.1} />
              <path d="M80 160h28M80 171h38M80 182h22" stroke={L.teal} strokeWidth={5} strokeLinecap="round" opacity={0.8} />
              <ellipse cx={98} cy={134} rx={22} ry={4} fill={L.ink} opacity={0.12} />
            </g>
          </>
        )}
        <g transform={`translate(${lookX * 2} ${bob(0) + nod}) rotate(${tilt} 100 126)`}>
          <line x1={100} y1={30} x2={100 + sway} y2={12} stroke={L.ink} strokeWidth={4} strokeLinecap="round" />
          <circle cx={100 + sway} cy={8} r={12} fill={red ? L.red : L.mint} opacity={0.28 + 0.14 * Math.sin(f / 7) + (act === 'idea' ? 0.4 : 0)} />
          <circle cx={100 + sway} cy={8} r={7 * (act === 'idea' ? 1.3 : 1)} fill={red ? 'url(#pal-ball-red)' : 'url(#pal-ball)'} stroke={L.ink} strokeWidth={2} />
          <rect x={26 - lookX * 3} y={62} width={16} height={30} rx={8} fill="url(#pal-ear)" />
          <rect x={158 - lookX * 3} y={62} width={16} height={30} rx={8} fill="url(#pal-ear)" />
          <rect x={36} y={28} width={128} height={98} rx={47} fill="url(#pal-shell)" stroke="rgba(12,47,51,.24)" strokeWidth={1.2} />
          <rect x={52 + lookX * 4} y={46 + lookY * 2} width={96} height={64} rx={27} fill="url(#pal-visor)" />
          <path d={`M${64 + lookX * 4} ${66 + lookY * 2}q3 -11 17 -13`} fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" opacity={0.32} />
          <ellipse cx={126 + lookX * 4} cy={98 + lookY * 2} rx={14} ry={4} fill="#fff" opacity={0.06} />
          <g filter="url(#pal-glow)">
            <g transform={`translate(${fx - 18} ${fy})`}>{eye(eyes, -1, blink, wide)}</g>
            <g transform={`translate(${fx + 18} ${fy})`}>{eye(eyes, 1, blink, wide)}</g>
            <g transform={`translate(${fx} ${fy + 17})`}>
              {mouth === 'o' ? <ellipse rx={4.5 + 3 * wide} ry={5.5 + 5 * wide} fill={GLOW} />
                : mouth === 'grin' ? <path d="M-9 -2Q0 11 9 -2z" fill={GLOW} />
                : <path d={mouth === 'flat' ? 'M-6 0h12' : 'M-7 -1Q0 6 7 -1'} fill="none" stroke={GLOW} strokeWidth={3.5} strokeLinecap="round" />}
            </g>
          </g>
        </g>
        {!head && extra}
        {!head && hand(r, 1, 12)}
      </g>
    </svg>
  );
};
