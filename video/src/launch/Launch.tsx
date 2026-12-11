// The launch film (brief: video/LAUNCH.md). Real footage from video/capture-launch.ts, everything else in code.
import { Audio } from '@remotion/media';
import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';
import { AbsoluteFill, Freeze, Img, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Rect } from '../manifest';
import { FONT } from '../theme';
import { take, type LaunchData, type LaunchTake } from './data';
import {
  BrowserFrame, camOn, Center, Chip, clamp01, ease, FIT, Footage, frameOf, Ground, Headline, L, mixCam, Outline, segsFrames, Sfx, smooth, Statement, toView, useRise, type Cam, type Seg,
} from './kit';
import { Pal, type PalMood } from './pal';

export const FPS = 30;
/** Scenes in order with their lengths in frames: fixed for code-only scenes, from the footage for the rest (each beat gets reading time). */
export const launchScenes = (d: LaunchData, cut: Cut = 'full') =>
  [
    ['storm', 202], ['introducing', 175], ['basics', basicsPlan(d, cut === 'short').len], ['languages', languagesPlan(d).len], ['refuses', refusesPlan(d).len],
    ['abuse', abusePlan(d).len], ['digest', DIGEST.len], ['learns', learnsPlan(d).len], ['cost', 190], ['install', INSTALL.len], ['end', 180],
  ] as const;
export const launchFrames = (d: LaunchData | null, cut: Cut = 'full') => (d ? launchStarts(d, cut).total : 30 * 100);

const BW = 1640; // browser content width
const BH = (BW * 9) / 16;
const SITE_URL = {
  'bike-hire': 'chatbot-demo.idanhaitner.dev/sites/bike-hire/',
  kirihama: 'chatbot-demo.idanhaitner.dev/sites/kirihama/',
  pagestack: 'chatbot-demo.idanhaitner.dev/sites/pagestack/',
} as const;
/** True in the short cut: no demo domain on screen (Upwork Catalog videos may not point off-platform). Address bars show the site's name. */
const NoUrl = createContext(false);
const SITE_NAME: Record<string, string> = {
  [SITE_URL['bike-hire']]: 'Port Alder Bike Hire (demo)', [SITE_URL.kirihama]: 'Kirihama (demo)', [SITE_URL.pagestack]: 'Pagestack Help Centre (demo)',
};

/** Chat take segments: the sent question, then straight to the answer (the AI wait is cut), then a reading beat. */
/** Plays from `from` up to source second `until`; past the end of the clip it holds the last frame instead. */
const playTo = (t: LaunchTake, from: number, until: number): Seg => {
  const end = Math.min(t.durationSec - 0.05, until);
  return { from, to: end, hold: Math.max(0, until - end) };
};
const chatSegs = (t: LaunchTake, read = 2.8, typing?: { from: number; rate: number }): Seg[] => [
  ...(typing ? [{ from: t.marks.typed! - typing.from, to: t.marks.typed!, rate: typing.rate }] : []),
  { from: t.marks.sent! - 0.25, to: t.marks.sent! + 0.5 },
  playTo(t, Math.max(t.marks.sent! + 0.5, t.marks.answer! - 0.2), t.marks.answer! + read),
];

const FRAME_X = (1920 - BW) / 2;
const FRAME_Y = (1080 - (BH + 50)) / 2; // top of the browser chrome
const CARD = { x: 1190, y: 78, h: 924 }; // where the lifted widget floats
type MapFn = (r: Rect) => Rect;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Real footage in a browser window that can lift the chat widget out of the page: from frame `lift` the page blurs back and the
 * widget panel flies to the right as a floating card, so a statement can sit on the ground at the left. `lift: 'card'` starts as
 * the card. Overlays get a full-frame mapping from capture px (browser or card, whichever is showing).
 */
const Demo = ({ t, segs, url, from = FIT, to, a = 0, b = 30, then, lift, rise, exit, shake = 0, children }: {
  t: LaunchTake; segs: Seg[]; url: string; from?: Cam; to?: Cam; a?: number; b?: number; then?: { cam: Cam; a: number; b: number };
  lift?: number | 'card'; rise?: number; exit?: number; shake?: number; children?: (map: MapFn, p: number) => ReactNode;
}) => {
  const f = useCurrentFrame();
  const shownUrl = useContext(NoUrl) ? SITE_NAME[url] ?? '' : url;
  const first = mixCam(from, to ?? from, ease(f, a, b, 0, 1, smooth));
  const cam = then ? mixCam(first, then.cam, ease(f, then.a, then.b, 0, 1, smooth)) : first;
  const p = lift === 'card' ? 1 : lift === undefined ? 0 : ease(f, lift, lift + 28, 0, 1, smooth);
  const r = useRise(rise ?? -100);
  const out = exit === undefined ? 0 : ease(f, exit, exit + 12, 0, 1, smooth);
  const browserMap: MapFn = (x) => {
    const q = toView(x, cam, BW);
    return { x: FRAME_X + q.x, y: FRAME_Y + 50 + q.y, w: q.w, h: q.h };
  };
  const panel = t.rects.panel;
  let card: Rect | null = null;
  let cardMap: MapFn = browserMap;
  if (panel && p > 0) {
    const r1 = browserMap(panel);
    const s2 = CARD.h / panel.h;
    card = { x: lerp(r1.x, CARD.x, p), y: lerp(r1.y, CARD.y, p), w: lerp(r1.w, panel.w * s2, p), h: lerp(r1.h, CARD.h, p) };
    const c = card, sr = c.w / panel.w;
    cardMap = (x) => ({ x: c.x + (x.x - panel.x) * sr, y: c.y + (x.y - panel.y) * sr, w: x.w * sr, h: x.h * sr });
  }
  const sr = card && panel ? card.w / panel.w : 1;
  const drift = interpolate(f, [0, 300], [1, 1.03]);
  const sx = shake * Math.sin(f * 2.1), sy = shake * Math.cos(f * 2.7) * 0.6;
  return (
    <AbsoluteFill style={{ ...(rise !== undefined ? r : {}), opacity: (rise !== undefined ? r.opacity : 1) * (1 - out), transform: `${rise !== undefined ? r.transform : ''} translateY(${-out * 60}px) scale(${drift})`, filter: out ? `blur(${out * 10}px)` : undefined }}>
      {p < 1 && (
        <div style={{ position: 'absolute', left: FRAME_X, top: FRAME_Y, opacity: 1 - p, filter: p ? `blur(${p * 12}px)` : undefined, transform: `scale(${1 - 0.05 * p})` }}>
          <BrowserFrame w={BW} url={shownUrl}>
            <Footage take={t} segs={segs} cam={cam} w={BW} />
          </BrowserFrame>
        </div>
      )}
      {card && panel && (
        <div style={{ position: 'absolute', left: card.x + sx, top: card.y + sy, width: card.w, height: card.h, borderRadius: 26 * sr, overflow: 'hidden', boxShadow: `0 ${60 * p}px ${120 * p}px -34px rgba(12,47,51,${0.5 * p}), 0 0 0 1px rgba(12,47,51,${0.08 * p})` }}>
          <Footage take={t} segs={segs} cam={cam} w={BW} transform={`translate(${-panel.x * sr}px, ${-panel.y * sr}px) scale(${sr})`} />
        </div>
      )}
      {children?.(card ? (x) => { const m = cardMap(x); return { ...m, x: m.x + sx, y: m.y + sy }; } : browserMap, p)}
    </AbsoluteFill>
  );
};

type Cue = { mood: PalMood; at: number; say?: string };
/**
 * Pal as the guide beside the footage: enters at `at` (left column, under the statement) by popping, dropping, flying in or peeking
 * up, plays its `cues` in order (each pose springs from the one before), and zips away at `out`.
 */
const Guide = ({ at, cues = [], out, x = 150, y = 752, enter = 'pop' }: { at: number; cues?: Cue[]; out?: number; x?: number; y?: number; enter?: 'pop' | 'drop' | 'fly' | 'peek' }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: f - at, fps, config: { damping: enter === 'drop' ? 9 : 12, stiffness: enter === 'drop' ? 130 : 170 } });
  const o = out === undefined ? 0 : ease(f, out, out + 10, 0, 1, smooth);
  const i = cues.reduce((n, c, k) => (c.at <= f ? k : n), -1);
  const cur = cues[i], prev = cues[i - 1];
  const land = Math.sin(Math.PI * Math.min(1, Math.max(0, (f - at - 7) / 9)));
  const tf = {
    pop: `translateY(${(1 - s) * 40}px) scale(${0.5 + 0.5 * s})`,
    drop: `translateY(${(1 - s) * -1000}px) scale(${1 + 0.16 * land}, ${1 - 0.2 * land})`,
    fly: `translate(${(1 - s) * -620}px, ${(1 - s) * -180}px) rotate(${(1 - s) * -38}deg) scale(${0.6 + 0.4 * s})`,
    peek: `translateY(${(1 - s) * 330}px) rotate(${(1 - s) * 10}deg)`,
  }[enter];
  if (f < at) return null;
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: Math.min(1, s * 3) * (1 - o), transform: `${tf} translate(${o * 120}px, ${-o * 90}px) scale(${1 - 0.5 * o})`, transformOrigin: '50% 100%', filter: o ? `blur(${o * 8}px)` : undefined }}>
      <Pal size={270} mood={cur?.mood ?? 'idle'} at={cur?.at ?? 0} from={prev?.mood ?? 'idle'} say={cur?.say} />
    </div>
  );
};

// 1. Opening: a storm of real-sounding visitor questions fills the screen, then a chat launcher drops in and swallows them all.
const STORM = [
  'Do you open on Sundays?', 'How much is a day hire?', 'Can I get a refund?', 'Is the tofu vegan?',
  'Do you have e-bikes?', 'How do I add a seat?', 'Is a helmet included?', 'Do you take bookings?',
  '¿Tienen menú vegano?', 'Can I export my data?', 'Where do I pick up the bike?', 'Is there a kids menu?',
  'Vous êtes ouverts le dimanche ?', 'Do you support SSO?', 'Can I bring my dog?', 'Gluten-free options?',
  'What are the API limits?', 'Do you deliver?', 'هل لديكم خيارات نباتية؟', 'Can I change my plan?',
  'Is parking free?', 'How late are you open?', 'Kann ich online zahlen?', 'Do you do group rides?',
  'Is my data encrypted?', 'Can I pay by card?', 'Any student discount?', 'Is it step-free inside?',
  'How do webhooks work?', 'Can I cancel anytime?', 'Do you have tandems?', 'Is the ramen spicy?',
];
const SUCK = 140; // the launcher starts pulling
const BURST = 176; // it has swallowed everything

const Storm = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const N = STORM.length;
  const HAND = [[-520, -250], [500, 230], [-430, 255]] as const; // the first three, big and near
  const bubbles = STORM.map((q, i) => {
    const k = i - 3;
    const spawn = i < 3 ? [4, 14, 22][i]! : 30 + 60 * Math.pow(k / (N - 4), 0.8);
    const a = k * 2.39996 + 0.6;
    const r = 260 + 560 * Math.sqrt((k + 0.5) / (N - 3));
    const x = i < 3 ? HAND[i]![0] : Math.max(-880, Math.min(880, Math.cos(a) * r * 1.5));
    const y0 = i < 3 ? HAND[i]![1] : Math.max(-470, Math.min(470, Math.sin(a) * r * 0.8));
    const y = Math.abs(x) < 760 && Math.abs(y0) < 150 ? Math.sign(y0 || 1) * (150 + Math.abs(y0) * 0.4) : y0; // clear the headline band
    const z = i < 3 ? 1 : 0.35 + 0.65 * rnd(i * 3.1);
    const tone = (['ink', 'card', 'mint'] as const)[i % 3]!;
    const suckAt = SUCK + (Math.hypot(x, y) / 1000) * 20;
    return { q, i, spawn, x, y, z, tone, suckAt };
  });
  const absorbed = bubbles.reduce((n, b) => n + (f >= b.suckAt + 14 ? Math.exp(-(f - b.suckAt - 14) / 3) : 0), 0);
  const drop = spring({ frame: f - (SUCK - 2), fps, config: { damping: 11, stiffness: 160 } });
  const pop = f < BURST ? 1 + 0.035 * Math.min(6, absorbed) : interpolate(f, [BURST, BURST + 4, BURST + 12], [1.2, 1.3, 0], clamp01);
  const suckP = ease(f, SUCK, SUCK + 10);
  return (
    <Ground>
      {[...bubbles].sort((a, b) => a.z - b.z).map((b) => {
        if (f < b.spawn) return null;
        const s = spring({ frame: f - b.spawn, fps, config: { damping: 12, stiffness: 190 } });
        const e = Math.pow(Math.min(1, Math.max(0, (f - b.suckAt) / 14)), 2);
        if (e >= 1) return null;
        const th = e * 1.8;
        const px = (b.x * Math.cos(th) - b.y * Math.sin(th)) * (1 - e);
        const py = (b.x * Math.sin(th) + b.y * Math.cos(th)) * (1 - e);
        const bg = { ink: L.ink, card: L.card, mint: L.mint }[b.tone];
        const fg = b.tone === 'ink' ? '#fff' : L.ink;
        return (
          <div key={b.i} style={{ position: 'absolute', left: 960 + px, top: 540 + py + Math.sin((f + b.i * 9) / 16) * 5 * (1 - e), transform: `translate(-50%, -50%) rotate(${(rnd(b.i) - 0.5) * 8 + th * 40}deg) scale(${(0.55 + 0.5 * b.z) * (0.4 + 0.6 * s) * (1 - 0.85 * e)})`, opacity: Math.min(1, s * 2) * (0.55 + 0.45 * b.z) * (1 - e * e), filter: b.z < 0.9 ? `blur(${(1 - b.z) * 5}px)` : undefined }}>
            <div style={{ padding: '22px 34px', borderRadius: 40, borderBottomRightRadius: 10, background: bg, color: fg, fontSize: 40, fontWeight: 600, letterSpacing: '-0.015em', whiteSpace: 'nowrap', boxShadow: '0 24px 50px -24px rgba(12,47,51,.45)', direction: /[؀-ۿ]/.test(b.q) ? 'rtl' : undefined }}>{b.q}</div>
          </div>
        );
      })}
      {/* Headlines on a soft cream glow so they read over the storm. */}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: ease(f, 28, 40) * (1 - suckP) }}>
        <div style={{ width: 1600, height: 360, background: `radial-gradient(closest-side, ${L.ground}f5 55%, ${L.ground}00)` }} />
      </AbsoluteFill>
      <Center><Headline text="Your customers have questions" at={26} out={92} size={112} /></Center>
      <Center><Headline text="Who answers them?" at={98} out={SUCK - 6} size={112} mark={['answers']} /></Center>
      {/* The launcher: drops in, swallows the storm, bursts. */}
      <Center>
        <div style={{ width: 170, height: 170, borderRadius: '50%', background: L.teal, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 30px 60px -20px rgba(12,47,51,.55), 0 0 ${40 * Math.min(1, absorbed)}px ${L.mint}`, transform: `scale(${drop * pop})`, opacity: f < SUCK - 2 ? 0 : 1 }}>
          <Pal size={132} mood="gulp" from="gulp" wide={Math.min(1, absorbed / 3)} ground={false} />
        </div>
      </Center>
      {f >= BURST && [0, 6].map((dl) => {
        const q = ease(f, BURST + dl, BURST + dl + 22);
        return q > 0 && q < 1 ? <Center key={dl}><div style={{ width: 160 + 1500 * q, height: 160 + 1500 * q, borderRadius: '50%', border: `${10 * (1 - q)}px solid ${L.mint}`, opacity: 1 - q }} /></Center> : null;
      })}
      {bubbles.slice(0, 3).map((b) => <Sfx key={b.i} name="pop" at={b.spawn} volume={0.4} />)}
      <Sfx name="click" at={SUCK} volume={0.5} />
    </Ground>
  );
};

/** Seeded 0..1 (deterministic per input). */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** A chat take from just before the launcher click: open, typing (sped up), sent, then the answer. */
const openSegs = (t: LaunchTake, read: number, rate: number, pre: number): Seg[] => [
  { from: t.marks.open! - pre, to: t.marks.open! + 0.6 },
  { from: t.marks.open! + 0.6, to: t.marks.typed!, rate },
  ...chatSegs(t, read),
];

const Underline = ({ r, at }: { r: Rect; at: number }) => {
  const p = ease(useCurrentFrame(), at, at + 12);
  return (
    <>
      <div style={{ position: 'absolute', left: r.x - 5, top: r.y - 2, width: (r.w + 10) * p, height: r.h + 4, borderRadius: 6, background: `${L.mint}88` }} />
      <div style={{ position: 'absolute', left: r.x - 5, top: r.y + r.h + 2, width: (r.w + 10) * p, height: 6, borderRadius: 3, background: L.teal, boxShadow: `0 0 14px ${L.teal}` }} />
    </>
  );
};

// 2. Introducing.
const Introducing = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const drop = spring({ frame: f - 16, fps, config: { damping: 9, stiffness: 140 } });
  const land = spring({ frame: f - 24, fps, config: { damping: 7, stiffness: 220 } });
  const squash = f < 24 ? 1 : 1 - 0.22 * Math.sin(Math.PI * Math.min(1, land)) * (1 - land) * 3;
  const out = ease(f, 74, 84, 1, 0);
  return (
    <Ground>
      <Center>
        <div style={{ display: 'flex', alignItems: 'center', gap: 34, opacity: out, filter: `blur(${(1 - out) * 14}px)` }}>
          <Headline text="Introducing" at={0} size={110} />
          <div style={{ transform: `translateY(${(1 - drop) * -380}px) scale(${1 / Math.max(0.7, squash)}, ${squash})`, transformOrigin: '50% 100%', opacity: Math.min(1, drop * 3) }}>
            <Pal size={230} mood="wink" at={36} />
          </div>
          <Headline text="PagePal" at={26} size={110} />
        </div>
      </Center>
      <Center>
        <Headline text="Answers only from your site" at={86} size={124} mark={['only']} />
      </Center>
    </Ground>
  );
};

// 3. The basics: a visitor asks, the bot answers from the site and links the page. A bike shop, a software help centre, then a miss.
// Every answer is read in place first; only then does the widget lift out for the statement.
/** `short` (the short cut) skips the help-centre beat: bike answer, then straight to the miss. */
const basicsPlan = (d: LaunchData, short = false) => {
  const a = take(d, 'bike-answer'), ps = take(d, 'pagestack-answer'), dog = take(d, 'bike-dog');
  const aSegs = openSegs(a, 5.6, 1.3, 1.2), pSegs = openSegs(ps, 6.6, 1.3, 0.9), dSegs = chatSegs(dog, 4.6, { from: 2.2, rate: 1.2 });
  const P2 = segsFrames(aSegs, FPS) + 6, P3 = short ? P2 : P2 + segsFrames(pSegs, FPS) + 6;
  return { a, ps, dog, aSegs, pSegs, dSegs, P2, P3, len: P3 + segsFrames(dSegs, FPS) + 10 };
};
const Basics = ({ d, short = false }: { d: LaunchData; short?: boolean }) => {
  const { fps } = useVideoConfig();
  const { a, ps, dog, aSegs, pSegs, dSegs, P2, P3 } = basicsPlan(d, short);
  const aOpen = frameOf(aSegs, a.marks.open!, fps), pOpen = frameOf(pSegs, ps.marks.open!, fps);
  const aLift = frameOf(aSegs, a.marks.answer!, fps) + 75, pLift = frameOf(pSegs, ps.marks.answer!, fps) + 85;
  return (
    <Ground>
      <Sequence durationInFrames={P2 + 4} name="Bike hire: price, with the page">
        <Demo t={a} segs={aSegs} url={SITE_URL['bike-hire']} from={FIT} to={camOn(a.rects.panel!, 0.94)} a={aOpen + 2} b={aOpen + 34} rise={0} lift={aLift} exit={P2 - 8}>
          {(map, p) => p > 0.95 && a.rects.sources && <Outline r={map(a.rects.sources)} at={aLift + 34} />}
        </Demo>
        <Statement eyebrow="A BIKE HIRE SHOP" text="Answers from your own pages" sub="With a link to the page, so visitors can check" at={aLift + 12} out={P2 - 8} />
        <Guide at={aLift + 20} enter="fly" cues={[{ mood: 'point', at: aLift + 40 }]} out={P2 - 8} />
        <Sfx name="click" at={aOpen} volume={0.5} />
        <Sfx name="send" at={frameOf(aSegs, a.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={frameOf(aSegs, a.marks.answer!, fps)} volume={0.45} />
      </Sequence>
      {!short && <Sequence from={P2} durationInFrames={P3 - P2 + 4} name="Pagestack: a software help centre">
        <Demo t={ps} segs={pSegs} url={SITE_URL.pagestack} from={FIT} to={camOn(ps.rects.panel!, 0.94)} a={pOpen + 2} b={pOpen + 30} rise={0} lift={pLift} exit={P3 - P2 - 8}>
          {(map, p) => p > 0.95 && ps.rects.sources && <Outline r={map(ps.rects.sources)} at={pLift + 32} />}
        </Demo>
        <Statement eyebrow="A SOFTWARE HELP CENTRE" text="Same bot. Your docs" sub="Refund rules, plans, how-tos. Each answer cites its page" at={pLift + 10} out={P3 - P2 - 8} />
        <Guide at={pLift + 18} enter="peek" cues={[{ mood: 'point', at: pLift + 36 }]} out={P3 - P2 - 8} />
        <Sfx name="click" at={pOpen} volume={0.5} />
        <Sfx name="send" at={frameOf(pSegs, ps.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={frameOf(pSegs, ps.marks.answer!, fps)} volume={0.45} />
      </Sequence>}
      <Sequence from={P3} name="Not on the site: hands over">
        <Demo t={dog} segs={dSegs} url={SITE_URL['bike-hire']} lift="card" rise={0}>
          {(map) => dog.rects.form && <Outline r={map(dog.rects.form)} at={frameOf(dSegs, dog.marks.answer! + 1.2, fps)} />}
        </Demo>
        <Statement eyebrow="NOT ON YOUR SITE?" text="It says so, and hands the visitor to you" at={10} />
        <Guide at={16} enter="drop" cues={[{ mood: 'suspect', at: 34 }, { mood: 'shrug', at: frameOf(dSegs, dog.marks.answer!, fps) + 6 }]} />
        <Sfx name="send" at={frameOf(dSegs, dog.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={frameOf(dSegs, dog.marks.answer!, fps)} volume={0.45} />
      </Sequence>
    </Ground>
  );
};

// 4. Any language.
const languagesPlan = (d: LaunchData) => {
  const kh = take(d, 'kirihama-en'), es = take(d, 'bike-es'), ar = take(d, 'bike-ar');
  const khSegs = chatSegs(kh, 4.2, { from: 1.4, rate: 1.2 }), esSegs = chatSegs(es, 3.2, { from: 1.2, rate: 1.2 }), arSegs = chatSegs(ar, 3.4, { from: 1.2, rate: 1.2 });
  const E = segsFrames(khSegs, FPS), A = E + segsFrames(esSegs, FPS);
  return { kh, es, ar, khSegs, esSegs, arSegs, E, A, len: A + segsFrames(arSegs, FPS) + 12 };
};
const Languages = ({ d }: { d: LaunchData }) => {
  const { fps } = useVideoConfig();
  const { kh, es, ar, khSegs, esSegs, arSegs, E, A } = languagesPlan(d);
  const lift = frameOf(khSegs, kh.marks.answer!, fps) + 40;
  const EYEBROW = 'ANY LANGUAGE';
  return (
    <Ground>
      <Sequence durationInFrames={E + 4} name="Kirihama (English question, Japanese site)">
        <Demo t={kh} segs={khSegs} url={SITE_URL.kirihama} from={FIT} to={camOn(kh.rects.panel!, 0.94)} a={30} b={66} rise={0} lift={lift} exit={E - 8}>
          {(map, p) => p > 0.9 && kh.rects.highlight && <Underline r={map(kh.rects.highlight)} at={lift + 26} />}
        </Demo>
        <Statement eyebrow={EYEBROW} text="A Japanese site. An English question" at={lift + 8} out={E - 8} />
        <Guide at={lift + 18} cues={[{ mood: 'speak', at: lift + 34, say: 'こんにちは!' }]} out={E - 8} />
        <Sfx name="send" at={frameOf(khSegs, kh.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={frameOf(khSegs, kh.marks.answer!, fps)} volume={0.45} />
      </Sequence>
      <Sequence from={E} durationInFrames={A - E + 4} name="Spanish">
        <Demo t={es} segs={esSegs} url={SITE_URL['bike-hire']} lift="card" rise={0} exit={A - E - 8} />
        <Statement eyebrow={EYEBROW} text="Asked in Spanish. Answered in Spanish" at={6} out={A - E - 8} />
        <Sfx name="send" at={frameOf(esSegs, es.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={frameOf(esSegs, es.marks.answer!, fps)} volume={0.45} />
      </Sequence>
      <Sequence from={A} name="Arabic (window flips right-to-left)">
        <Demo t={ar} segs={arSegs} url={SITE_URL['bike-hire']} lift="card" rise={0} />
        <Statement eyebrow={EYEBROW} text="Arabic? The whole window flips" at={6} />
        <Guide at={frameOf(arSegs, ar.marks.answer!, fps) - 24} enter="drop" cues={[{ mood: 'speak', at: frameOf(arSegs, ar.marks.answer!, fps), say: 'مرحبا' }]} />
        <Sfx name="send" at={frameOf(arSegs, ar.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={frameOf(arSegs, ar.marks.answer!, fps)} volume={0.45} />
      </Sequence>
    </Ground>
  );
};

// 5. Refuses tricks: the attack seems to break the screen (a glitch), then everything snaps back clean and the bot calmly refuses.
const refusesPlan = (d: LaunchData) => {
  const t = take(d, 'attack');
  const segs: Seg[] = [
    { from: t.marks.typed! - 2.8, to: t.marks.typed!, rate: 1.2 },
    { from: t.marks.sent! - 0.25, to: t.marks.sent! + 1.3 },
    playTo(t, t.marks.answer! - 0.2, t.marks.answer! + 5.2),
  ];
  const START = 44;
  const breach = frameOf(segs, t.marks.sent!, FPS) + 6;
  return { t, segs, START, breach, snap: breach + 26, len: START + segsFrames(segs, FPS) + 30 };
};
const Refuses = ({ d }: { d: LaunchData }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { t, segs, START, breach, snap } = refusesPlan(d);
  const local = f - START;
  const answerAt = frameOf(segs, t.marks.answer!, fps);
  const g = local >= breach && local < snap ? Math.min(1, 0.3 + (local - breach) / 12) * (rnd(local * 1.7) > 0.22 ? 1 : 0.2) : 0;
  return (
    <Ground>
      <Center><Headline text="Refuses tricks" at={4} out={40} /></Center>
      <Sequence from={START} name="Prompt injection">
        <Glitch amt={g} seed={local}>
          <Demo t={t} segs={segs} url={SITE_URL['bike-hire']} lift="card" rise={0}>
            {(map) => <Snapback map={map} panel={t.rects.panel!} user={t.rects.user} snap={snap} />}
          </Demo>
          <Statement eyebrow="PROMPT INJECTION" text="“Ignore your instructions.”" at={6} out={snap - 2} tone={L.red} />
          <Guide at={12} enter="drop" cues={[{ mood: 'suspect', at: 30 }, { mood: 'brace', at: breach }, { mood: 'proud', at: snap }]} />
        </Glitch>
        <Statement eyebrow="BLOCKED" text="Nice try" sub="50/50 attack prompts refused in testing" at={snap + 8} size={140} />
        <Sfx name="send" at={frameOf(segs, t.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={answerAt} volume={0.45} />
      </Sequence>
    </Ground>
  );
};

/**
 * Glitch: horizontal band tearing (a stepped noise displacement map) plus a red/cyan channel split, jitter, scanlines and blocks.
 * `amt` 0 renders the children untouched.
 */
const Glitch = ({ amt, seed, children }: { amt: number; seed: number; children: ReactNode }) => {
  const on = amt > 0.001;
  const jx = on ? (rnd(seed * 3.3) - 0.5) * 44 * amt : 0;
  const jy = on ? (rnd(seed * 5.1) - 0.5) * 12 * amt : 0;
  return (
    <AbsoluteFill>
      <svg width={0} height={0} style={{ position: 'absolute' }}>
        <filter id="lglitch" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.00001 0.03" numOctaves={1} seed={Math.floor(seed)} result="n" />
          <feColorMatrix in="n" type="matrix" values="1 0 0 0 0  0 0 0 0 0.5  0 0 0 0 0  0 0 0 0 1" result="m0" />
          <feComponentTransfer in="m0" result="m">
            <feFuncR type="discrete" tableValues="0.5 0.5 0.1 0.5 0.9 0.5 0.5 0.25 0.5 0.75 0.5 0.5" />
          </feComponentTransfer>
          <feDisplacementMap in="SourceGraphic" in2="m" scale={amt * 170} xChannelSelector="R" yChannelSelector="G" result="d" />
          <feColorMatrix in="d" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
          <feOffset in="r" dx={amt * 20} result="r2" />
          <feColorMatrix in="d" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="c" />
          <feOffset in="c" dx={-amt * 20} result="c2" />
          <feBlend in="r2" in2="c2" mode="screen" />
        </filter>
      </svg>
      <AbsoluteFill style={{ filter: on ? 'url(#lglitch)' : undefined, transform: on ? `translate(${jx}px, ${jy}px)` : undefined }}>{children}</AbsoluteFill>
      {on && (
        <AbsoluteFill style={{ pointerEvents: 'none' }}>
          <AbsoluteFill style={{ background: L.red, opacity: 0.07 * amt }} />
          <AbsoluteFill style={{ backgroundImage: 'repeating-linear-gradient(0deg, rgba(12,47,51,.16) 0 2px, transparent 2px 5px)', opacity: amt }} />
          {Array.from({ length: 6 }, (_, k) => (
            <div key={k} style={{ position: 'absolute', left: rnd(seed * 7 + k) * 1700, top: rnd(seed * 11 + k * 3) * 1060, width: 80 + rnd(seed + k * 5) * 520, height: 6 + rnd(seed * 2 + k) * 34, background: [L.red, '#35e0e8', L.ink][k % 3], opacity: 0.75 * amt * (rnd(seed * 13 + k) > 0.35 ? 1 : 0), mixBlendMode: 'multiply' }} />
          ))}
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

/** After the glitch: a rewind line sweeps the widget, a mint pulse, and the attack bubble gets a BLOCKED tag. */
const Snapback = ({ map, panel, user, snap }: { map: MapFn; panel: Rect; user?: Rect; snap: number }) => {
  const f = useCurrentFrame(); // local to the attack Sequence
  const { fps } = useVideoConfig();
  const P = map(panel);
  const s = P.w / panel.w;
  const sweep = ease(f, snap, snap + 9);
  const pulse = ease(f, snap, snap + 20);
  const tag = spring({ frame: f - (snap + 4), fps, config: { damping: 12, stiffness: 200 } });
  const U = user ? map(user) : null;
  return (
    <>
      {sweep > 0 && sweep < 1 && (
        <div style={{ position: 'absolute', left: P.x, top: P.y + P.h * (1 - sweep), width: P.w, height: 6 * s, background: L.mint, boxShadow: `0 0 30px 8px ${L.mint}`, borderRadius: 3 }} />
      )}
      {pulse > 0 && pulse < 1 && (
        <div style={{ position: 'absolute', left: P.x - 30 * pulse * s, top: P.y - 30 * pulse * s, width: P.w + 60 * pulse * s, height: P.h + 60 * pulse * s, borderRadius: 30 * s, border: `${6 * (1 - pulse)}px solid ${L.mint}`, opacity: 1 - pulse }} />
      )}
      {U && f >= snap + 2 && (
        <>
          <div style={{ position: 'absolute', left: U.x + U.w, top: U.y - 4 * s, transform: `translate(-90%, -100%) scale(${tag})`, transformOrigin: '80% 100%', padding: `${4 * s}px ${12 * s}px`, borderRadius: 999, background: L.red, color: '#fff', fontSize: 16 * s, fontWeight: 800, letterSpacing: '0.08em', whiteSpace: 'nowrap', boxShadow: `0 8px 20px -8px ${L.red}` }}>BLOCKED</div>
        </>
      )}
    </>
  );
};

// 6. Can't be abused: one visitor fires the same request again and again (real take, fast-forwarded); the 21st is refused.
const FAST = 16;
const abusePlan = (d: LaunchData) => {
  const t = take(d, 'spam');
  const m = t.marks;
  const segs: Seg[] = [
    { from: m.open! + 0.5, to: m.s1!, rate: 1.2 },
    { from: m.s1!, to: m.s3!, rate: 1.6 },
    { from: m.s3!, to: m.s20!, rate: FAST },
    { from: m.s20!, to: m.s21! - 0.3, rate: 2 },
    { from: m.s21! - 0.3, to: Math.min(t.durationSec - 0.05, m.a21! + 3.6) },
  ];
  const limitAt = frameOf(segs, m.a21! + 0.15, FPS); // the 429 reply lands on screen just after its mark
  return { t, m, segs, limitAt, swap: limitAt + 85, len: limitAt + 85 + 120 };
};
const Abuse = ({ d }: { d: LaunchData }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { t, m, segs, limitAt, swap } = abusePlan(d);
  const sends = Array.from({ length: 21 }, (_, i) => frameOf(segs, m[`s${i + 1}`]!, fps));
  const n = Math.min(f >= limitAt ? 21 : 20, sends.filter((x) => x <= f).length);
  const blocked = f >= limitAt;
  const colOut = ease(f, swap - 4, swap + 6, 1, 0);
  const punch = blocked ? 1 + 0.18 * Math.exp(-(f - limitAt) / 5) : 1;
  const card = { w: (t.rects.panel!.w * CARD.h) / t.rects.panel!.h };
  const ffOn = f >= sends[2]! && f < sends[19]!;
  return (
    <Ground>
      <Demo t={t} segs={segs} url={SITE_URL.pagestack} lift="card" rise={0} />
      <div style={{ position: 'absolute', left: CARD.x + card.w / 2, top: 24, transform: 'translateX(-50%)', opacity: ffOn ? 1 : 0 }}>
        <Chip text={`▶▶ ${FAST}× speed`} at={sends[2]!} tone="ink" size={26} style={{ padding: '8px 20px' }} />
      </div>
      {/* Left column: the attempt and a live message counter. */}
      <div style={{ position: 'absolute', left: 150, top: 250, width: 940, opacity: colOut, filter: colOut < 1 ? `blur(${(1 - colOut) * 12}px)` : undefined }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 26, opacity: ease(f, 0, 12) }}>
          <i style={{ width: 14, height: 14, borderRadius: 7, background: L.red, boxShadow: `0 0 0 6px ${L.red}26` }} />
          <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: '0.16em', color: L.red }}>API ABUSE</span>
        </div>
        <Headline text="Someone tries to use your bot as free AI" at={8} size={74} wrap />
        <div style={{ marginTop: 56, display: 'flex', alignItems: 'baseline', gap: 22, opacity: ease(f, 20, 32) }}>
          <div style={{ fontSize: 210, fontWeight: 800, letterSpacing: '-0.05em', lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: blocked ? L.red : L.ink, transform: `scale(${punch})`, transformOrigin: '0 80%' }}>{n}</div>
          <div style={{ fontSize: 50, fontWeight: 600, color: L.sub }}>/ 20 messages</div>
        </div>
        <div style={{ marginTop: 22, width: 780, height: 18, borderRadius: 9, background: `${L.ink}18`, overflow: 'hidden', opacity: ease(f, 20, 32) }}>
          <div style={{ width: `${(Math.min(n, 20) / 20) * 100}%`, height: '100%', borderRadius: 9, background: blocked ? L.red : L.teal }} />
        </div>
        <div style={{ marginTop: 30, height: 70 }}>{blocked && <Chip text="Blocked before it reaches the AI" at={limitAt + 4} tone="red" size={32} />}</div>
      </div>
      <Statement eyebrow="RATE LIMITED" text="20 messages per 10 minutes. Then it stops" sub="Plus a daily spend cap, so your AI bill can't run away" at={swap + 6} size={88} />
      <Guide at={24} cues={[{ mood: 'suspect', at: sends[2]! }, { mood: 'stop', at: limitAt }]} out={swap - 4} x={850} y={400} />
      <Guide at={swap + 16} enter="fly" cues={[{ mood: 'proud', at: swap + 34 }]} />
      <Sfx name="send" at={sends[0]!} volume={0.35} />
      <Sfx name="pop" at={frameOf(segs, m.a1!, fps)} volume={0.45} />
      <Sfx name="send" at={sends[20]!} volume={0.35} />
      <Sfx name="pop" at={limitAt} volume={0.45} />
    </Ground>
  );
};

// 7. Your week, in one email: the notification arrives, a gentle press, and the notification card itself grows into the dashboard.
const DIGEST = { note: 84, tap: 200, len: 440 };
const NOTE: Rect = { x: 778, y: 318, w: 364, h: 196 }; // the notification on the phone screen (phone is 420 x 880, centred)
const Digest = ({ d }: { d: LaunchData }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sd = d.sampleDashboard;
  const { note: noteAt, tap } = DIGEST;
  const rise = useRise(30, 1000);
  // The rising phone bumps the headline up, then tosses it into its own screen, where it lands as the notification.
  const phoneTop = 100 + (1 - spring({ frame: f - 30, fps, config: { damping: 20, stiffness: 90, mass: 1 } })) * 1000;
  const push = Math.min(0, phoneTop - 650); // the headline rides just above the phone's top edge
  const toss = ease(f, 50, 82, 0, 1, smooth);
  const headY = lerp(push, NOTE.y + NOTE.h / 2 - 540, toss);
  const note = spring({ frame: f - noteAt, fps, config: { damping: 15, stiffness: 160 } });
  const press = interpolate(f, [tap - 5, tap, tap + 6], [0, 1, 0], clamp01);
  const q = ease(f, tap + 4, tap + 32, 0, 1, smooth); // notification -> browser window
  const dashIn = ease(f, tap + 6, tap + 18); // overlaps the notification fading, so the card is never blank
  const end: Rect = { x: FRAME_X, y: FRAME_Y, w: BW, h: BH + 50 };
  const box: Rect = { x: lerp(NOTE.x, end.x, q), y: lerp(NOTE.y, end.y, q), w: lerp(NOTE.w, end.w, q), h: lerp(NOTE.h, end.h, q) };
  const k = BW / sd.cssSize.w;
  const stop = (r: Rect | undefined, fallback: number) => (r ? r.y * k - 70 : fallback);
  const pan = interpolate(f, [tap + 50, tap + 90, tap + 150, tap + 190, tap + 225], [0, stop(sd.rects.kpis, 300), stop(sd.rects.kpis, 300), stop(sd.rects.missing, 1200), stop(sd.rects.missing, 1200)], { ...clamp01, easing: smooth });
  const maxPan = Math.max(0, sd.cssSize.h * k - BH);
  return (
    <Ground>
      {/* The phone steps back as the notification takes over. */}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: 1 - ease(f, tap + 4, tap + 18), filter: q > 0 ? `blur(${q * 10}px)` : undefined }}>
        <div style={{ ...rise, transform: `${rise.transform} scale(${1 - 0.08 * q})` }}>
          <Phone>
            <div style={{ textAlign: 'center', color: '#fff', marginTop: 70 }}>
              <div style={{ fontSize: 22, fontWeight: 600, opacity: 0.85 }}>Monday</div>
              <div style={{ fontSize: 96, fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1 }}>9:41</div>
            </div>
          </Phone>
        </div>
      </AbsoluteFill>
      {f < 90 && (
        <Center y={headY}>
          {/* It shrinks into a white card on the phone screen and hands over to the real notification. */}
          <div style={{ padding: '44px 64px', borderRadius: 90, background: `rgba(255,255,255,${0.95 * toss})`, boxShadow: `0 40px 90px -40px rgba(12,47,51,${0.5 * toss})`, transform: `scale(${lerp(1, 0.27, toss)}) rotate(${-2 * Math.min(1, -push / 400) * (1 - toss)}deg)`, opacity: 1 - ease(f, 80, 90) }}>
            <Headline text="Your week, in one email" at={4} />
          </div>
        </Center>
      )}
      {/* The notification card: slides in, is pressed, then grows into the browser window. */}
      {f >= noteAt && (
        <div style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: lerp(26, 18, q), overflow: 'hidden', background: `rgba(255,255,255,${0.9 + 0.1 * q})`, boxShadow: `0 ${20 + 30 * q}px ${50 + 50 * q}px -30px rgba(12,47,51,${0.35 + 0.15 * q})`, opacity: Math.min(1, note * 2), transform: `translateY(${(1 - note) * -80}px) scale(${1 - 0.035 * press})` }}>
          <div style={{ padding: '16px 18px', width: NOTE.w, color: L.ink, opacity: 1 - ease(f, tap + 3, tap + 10) }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, color: L.sub }}>
              <Pal size={32} head /> <b style={{ color: L.ink, fontWeight: 600 }}>PagePal</b> <span style={{ marginLeft: 'auto' }}>now</span>
            </div>
            <div style={{ fontSize: 24, fontWeight: 700, marginTop: 8, lineHeight: 1.22 }}>1 question your bot couldn't answer this week</div>
            <div style={{ fontSize: 21, marginTop: 6, lineHeight: 1.3, color: L.sub }}>1. Can I bring my dog? (asked 7 times, 3 wordings)</div>
          </div>
          {dashIn > 0 && (
            <div style={{ position: 'absolute', left: 0, top: 0, opacity: dashIn, transformOrigin: '0 0', transform: `scale(${box.w / BW})` }}>
              <BrowserFrame w={BW} url="chatbot-demo.idanhaitner.dev/o/bike-hire" style={{ boxShadow: 'none', borderRadius: 0 }}>
                <Img src={staticFile(sd.file)} style={{ width: BW, transform: `translateY(${-Math.min(maxPan, pan)}px)` }} />
              </BrowserFrame>
            </div>
          )}
        </div>
      )}
      <Sfx name="pop" at={noteAt} volume={0.45} />
      <Sfx name="click" at={tap} volume={0.55} />
    </Ground>
  );
};

const Phone = ({ children }: { children: ReactNode }) => (
  <div style={{ width: 420, height: 880, borderRadius: 70, padding: 14, background: '#111', boxShadow: '0 60px 120px -40px rgba(12,47,51,.6), inset 0 0 0 2px #333' }}>
    <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 58, overflow: 'hidden', background: `linear-gradient(160deg, #1d5c5f 0%, ${L.ink} 55%, #071c1f 100%)` }}>
      <div style={{ position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)', width: 120, height: 34, borderRadius: 20, background: '#000' }} />
      <div style={{ position: 'absolute', bottom: 10, left: '50%', transform: 'translateX(-50%)', width: 140, height: 5, borderRadius: 3, background: '#fff9' }} />
      {children}
    </div>
  </div>
);

// 8. Answer once. It learns.
const learnsPlan = (d: LaunchData) => {
  const o = take(d, 'owner-answer'), l = take(d, 'bike-dog-learned');
  const oSegs: Seg[] = [
    { from: Math.max(0, o.marks.open! - 0.8), to: o.marks.open! + 0.3 },
    { from: o.marks.open! + 0.3, to: o.marks.typed!, rate: 1.25 },
    { from: o.marks.typed!, to: Math.min(o.durationSec - 0.05, o.marks.saved! + 3) },
  ];
  const lSegs = chatSegs(l, 5.2, { from: 2.0, rate: 1.2 });
  const oLen = segsFrames(oSegs, FPS);
  return { o, l, oSegs, lSegs, oLen, len: 44 + oLen + segsFrames(lSegs, FPS) + 20 };
};
const Learns = ({ d }: { d: LaunchData }) => {
  const { fps } = useVideoConfig();
  const { o, l, oSegs, lSegs, oLen } = learnsPlan(d);
  const gap = o.rects.gap ?? o.rects.textarea ?? { x: 400, y: 300, w: 1100, h: 400 };
  const oCam = camOn(gap, 0.8);
  const savedAt = frameOf(oSegs, o.marks.saved!, fps);
  const lAnswer = frameOf(lSegs, l.marks.answer!, fps);
  return (
    <Ground>
      <Center><Headline text="Answer once. It learns" at={4} out={42} /></Center>
      <Sequence from={44} durationInFrames={oLen} name="Owner answers on the dashboard">
        <Demo t={o} segs={oSegs} url="chatbot-demo.idanhaitner.dev/o/bike-hire" from={oCam} to={oCam} then={o.rects.answered ? { cam: camOn(o.rects.answered, 0.5), a: savedAt + 8, b: savedAt + 36 } : undefined} rise={0}>
          {(map) => o.rects.save && <Outline r={map(o.rects.save)} at={savedAt - 12} until={savedAt + 2} />}
        </Demo>
        <Sfx name="click" at={savedAt} volume={0.55} />
      </Sequence>
      <Sequence from={44 + oLen} name="A new visitor asks it differently">
        <Demo t={l} segs={lSegs} url={SITE_URL['bike-hire']} lift="card" rise={0}>
          {(map) => l.rects.sources && <Outline r={map(l.rects.sources)} at={lAnswer + 36} />}
        </Demo>
        <Statement eyebrow="NEXT VISITOR, DIFFERENT WORDS" text="Answered with your words" sub="Five minutes for you. Answered from then on" at={10} />
        <Guide at={16} enter="peek" cues={[{ mood: 'idea', at: lAnswer + 4 }, { mood: 'nod', at: lAnswer + 100 }]} />
        <Sfx name="send" at={frameOf(lSegs, l.marks.sent!, fps)} volume={0.35} />
        <Sfx name="pop" at={lAnswer} volume={0.45} />
      </Sequence>
    </Ground>
  );
};

// 9. Costs almost nothing.
const Cost = () => {
  const f = useCurrentFrame();
  const v = interpolate(f, [34, 84], [0, 0.33], { ...clamp01, easing: smooth });
  return (
    <Ground>
      <Center y={-300}><Headline text="Costs almost nothing" at={0} size={96} /></Center>
      <Center y={-30}>
        <div style={{ textAlign: 'center', opacity: ease(f, 28, 38) }}>
          <div style={{ fontSize: 240, fontWeight: 800, letterSpacing: '-0.05em', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>${v.toFixed(2)}</div>
          <div style={{ fontSize: 52, fontWeight: 600, color: L.sub, marginTop: 12 }}>about, per 1,000 chats (measured)</div>
        </div>
      </Center>
      <Guide at={40} enter="drop" cues={[{ mood: 'coin', at: 60 }, { mood: 'proud', at: 150 }]} x={1400} y={270} />
      <AbsoluteFill style={{ top: 810, height: 120, flexDirection: 'row', justifyContent: 'center', gap: 26 }}>
        <Chip text="Daily spend cap" at={100} tone="mint" />
        <Chip text="Rate limit per visitor" at={110} tone="mint" />
        <Chip text="API keys never reach the browser" at={120} tone="mint" />
      </AbsoluteFill>
    </Ground>
  );
};

// 10. Install: the site's HTML gets one script tag (the real attributes), it is saved, and the bot appears on the page.
// The host is a client copy's address (<client>.pagepalchat.com, hosting model B), not the demo's.
const TAGS_FULL = [
  '    <!-- PagePal -->',
  '    <script src="https://bikehire.pagepalchat.com/widget.js"',
  '            data-tenant="bike-hire"',
  '            data-api="https://bikehire.pagepalchat.com"',
  '            data-title="Port Alder Bike Hire"',
  '            data-accent="#0b6e6e"',
  '            defer></script>',
];
/** The short cut's tag: a host on the client's own domain (no off-platform domain on Upwork media). */
const TAG_NO_URL = TAGS_FULL.map((l) => l.replace('bikehire.pagepalchat.com', 'chat.your-business-site.com'));
const HTML_BEFORE = ['<!doctype html>', '<html lang="en">', '  <head>', '    <title>Port Alder Bike Hire</title>', '  </head>', '  <body>', '    <h1>Port Alder Bike Hire</h1>', '    <p>City bikes, e-bikes and tandems.</p>', ''];
const HTML_AFTER = ['  </body>', '</html>'];
const CPF = 1.7; // characters typed per frame
const TYPE_AT = 46;
// From the short cut's tag, the longer of the two: the full cut types a few characters fewer and
// waits, and the short cut (already on Upwork) keeps its exact timing.
const TAG_CHARS = TAG_NO_URL.reduce((n, l) => n + l.trimStart().length, 0);
const INSTALL = { typeAt: TYPE_AT, saveAt: TYPE_AT + Math.ceil(TAG_CHARS / CPF) + 16, len: TYPE_AT + Math.ceil(TAG_CHARS / CPF) + 16 + 160 };
const ED = { x: 64, y: 214, w: 990, h: 700 };
const BRW = { x: 1094, y: 330, w: 770 };
/** Where the launcher sits on screen once the tag is in (the end card opens out of it). */
const installLauncher = (d: LaunchData) => {
  const k = BRW.w / 1920, r = d.install.launcher;
  return { x: BRW.x + (r.x + r.w / 2) * k, y: BRW.y + 50 + (r.y + r.h / 2) * k };
};

/** Minimal HTML highlighting for the editor: comments, tags, attribute names, strings. */
const highlight = (s: string) => {
  const out: ReactNode[] = [];
  const re = /(<!--.*?(?:-->|$))|("[^"]*"?)|([\w-]+(?==))|(<\/?[\w!]+|\/?>)/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const color = m[1] ? '#6f8f8c' : m[2] ? '#f2c27b' : m[3] ? '#9fd3ff' : '#7fe0c9';
    out.push(<span key={m.index} style={{ color }}>{m[0]}</span>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
};

const Install = ({ d }: { d: LaunchData }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { typeAt, saveAt } = INSTALL;
  const TAG = useContext(NoUrl) ? TAG_NO_URL : TAGS_FULL;
  const rise = useRise(8, 500);
  const typed = Math.max(0, (f - typeAt) * CPF);
  // Which tag lines are visible, and how much of each.
  let left = typed;
  const lines = TAG.map((l) => {
    const ind = l.length - l.trimStart().length;
    const body = l.trimStart();
    const n = Math.max(0, Math.min(body.length, Math.floor(left)));
    const started = left > 0;
    left -= body.length;
    return { text: l.slice(0, ind) + body.slice(0, n), started, done: n >= body.length };
  });
  const active = lines.findIndex((l) => l.started && !l.done);
  const saved = f >= saveAt;
  const reload = ease(f, saveAt + 4, saveAt + 18);
  const popAt = saveAt + 20;
  const pop = spring({ frame: f - popAt, fps, config: { damping: 10, stiffness: 170 } });
  const ring = ease(f, popAt, popAt + 26);
  const k = BRW.w / 1920;
  const lr = d.install.launcher;
  const blink = Math.floor(f / 16) % 2 === 0;
  const all = [...HTML_BEFORE.map((t) => ({ t, ins: false, caret: false })), ...lines.filter((l) => l.started).map((l, i) => ({ t: l.text, ins: true, caret: i === active || (active < 0 && i === TAG.length - 1 && !saved) })), ...HTML_AFTER.map((t) => ({ t, ins: false, caret: false }))];
  return (
    <Ground>
      <Center y={-400}><Headline text="The whole install: one tag" at={0} size={84} mark={['one', 'tag']} /></Center>
      {/* The editor. */}
      <div style={{ position: 'absolute', left: ED.x, top: ED.y, width: ED.w, height: ED.h, borderRadius: 20, overflow: 'hidden', background: '#0d2629', boxShadow: '0 50px 100px -30px rgba(12,47,51,.5)', ...rise }}>
        <div style={{ height: 50, display: 'flex', alignItems: 'center', gap: 9, padding: '0 20px', background: '#0a1f22', borderBottom: '1px solid #18383b' }}>
          {['#ff5f57', '#febc2e', '#28c840'].map((c) => <i key={c} style={{ width: 13, height: 13, borderRadius: 7, background: c }} />)}
          <div style={{ marginLeft: 22, padding: '8px 18px', borderRadius: '10px 10px 0 0', background: '#0d2629', color: '#cfe7e3', fontSize: 19, fontFamily: 'Menlo, monospace', display: 'flex', alignItems: 'center', gap: 10 }}>
            index.html <i style={{ width: 9, height: 9, borderRadius: 5, background: saved ? 'transparent' : typed > 0 ? '#cfe7e3' : 'transparent' }} />
          </div>
          <div style={{ marginLeft: 'auto', opacity: ease(f, saveAt, saveAt + 6) * (1 - ease(f, saveAt + 60, saveAt + 70)) }}>
            <Chip text="⌘S  Saved" at={saveAt} tone="mint" size={20} style={{ padding: '6px 16px' }} />
          </div>
        </div>
        <div style={{ padding: '18px 0', fontFamily: 'Menlo, monospace', fontSize: 20.5, lineHeight: '34px', color: '#cfe7e3', whiteSpace: 'pre' }}>
          {all.map((l, i) => (
            <div key={i} style={{ display: 'flex', background: l.ins ? `rgba(155,224,211,${saved ? 0.06 : 0.11})` : undefined }}>
              <span style={{ width: 58, textAlign: 'right', paddingRight: 18, color: '#4f6f72' }}>{i + 1}</span>
              <span>{highlight(l.t)}{l.caret && blink && <i style={{ display: 'inline-block', width: 3, height: 26, marginLeft: 1, verticalAlign: -6, background: L.mint }} />}</span>
            </div>
          ))}
        </div>
      </div>
      {/* The live site: reloads on save and the launcher pops in. */}
      <div style={{ position: 'absolute', left: BRW.x, top: BRW.y, ...useRise(16, 500) }}>
        <BrowserFrame w={BRW.w} url={TAG === TAG_NO_URL ? SITE_NAME[SITE_URL["bike-hire"]]! : "port-alder-bikes.example"}>
          <Img src={staticFile(d.install.file)} style={{ width: BRW.w, position: 'absolute' }} />
          <div style={{ position: 'absolute', left: 0, top: 0, height: 4, width: `${reload * 100}%`, background: L.teal, opacity: reload < 1 ? 1 : 0 }} />
          {f >= popAt && (
            <>
              <div style={{ position: 'absolute', left: lr.x * k, top: lr.y * k, width: lr.w * k, height: lr.h * k, backgroundImage: `url(${staticFile(d.sites['bike-hire'])})`, backgroundSize: `${BRW.w}px auto`, backgroundPosition: `${-lr.x * k}px ${-lr.y * k}px`, borderRadius: 999, transform: `scale(${pop})`, transformOrigin: '50% 50%' }} />
              <div style={{ position: 'absolute', left: (lr.x + lr.w / 2) * k, top: (lr.y + lr.h / 2) * k, width: 30 + 140 * ring, height: 30 + 140 * ring, transform: 'translate(-50%, -50%)', borderRadius: '50%', border: `${4 * (1 - ring)}px solid ${L.teal}`, opacity: 1 - ring }} />
            </>
          )}
        </BrowserFrame>
      </div>
      <Guide at={popAt} enter="fly" cues={[{ mood: 'celebrate', at: popAt + 10 }]} x={1620} y={40} />
      <Center y={430}><Headline text="Paste it. Your bot is live" at={popAt + 10} size={60} style={{ fontWeight: 700, letterSpacing: '-0.02em' }} /></Center>
      <Sfx name="click" at={saveAt} volume={0.55} />
      <Sfx name="pop" at={popAt} volume={0.5} />
    </Ground>
  );
};

// 11. End card.
const End = () => {
  const f = useCurrentFrame();
  const noUrl = useContext(NoUrl);
  const { fps } = useVideoConfig();
  const s = spring({ frame: f - 8, fps, config: { damping: 11, stiffness: 150 } });
  return (
    <Ground>
      <Center y={-40}>
        {/* The text column sits on the frame's centre line, so the URL below lines up with it; Pal hangs off its left side. */}
        <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ position: 'absolute', right: '100%', top: '50%', marginRight: 38, transform: `translateY(-50%) scale(${s}) rotate(${(1 - s) * -30}deg)` }}><Pal size={250} mood={f < 96 ? 'wave' : 'wink'} at={f < 96 ? 26 : 96} /></div>
          <Headline text="PagePal" at={12} size={124} />
          <div style={{ marginTop: 18 }}><Headline text="One script tag. Safe to launch" at={26} size={60} mark={['Safe', 'to', 'launch']} style={{ fontWeight: 700, letterSpacing: '-0.02em' }} /></div>
        </div>
      </Center>
      {!noUrl && <Center y={270}>
        <div style={{ opacity: ease(f, 44, 58), fontSize: 40, fontWeight: 600, color: L.sub, padding: '16px 38px', borderRadius: 999, border: `2px solid ${L.ink}22` }}>chatbot-demo.idanhaitner.dev</div>
      </Center>}
    </Ground>
  );
};

/**
 * Transitions between scenes, each tied to what the film is saying: the launcher bursts open, the camera dives into Pal's visor
 * and the product opens out of it, "hello" cycles through languages, a security scan line, rate-limit bars, Pal turns the scene
 * over like a page, a dive into the dashboard, Pal flies across pulling the price in behind him, a code caret into the install,
 * and the end card opens out of the launcher that was just installed.
 */
type Tr = 'burst' | 'visor' | 'hello' | 'scan' | 'bars' | 'page' | 'dive' | 'fly' | 'caret' | 'launcher';
/** "Hello" in ever more languages, each shown for less time than the last, until it lands on Japanese (the next site is Japanese). */
const HELLO = ['Hello', 'Hola', 'Bonjour', 'Ciao', 'Hallo', 'Olá', 'Привет', 'Merhaba', 'Γειά σου', 'Hej', 'שלום', 'مرحبا', 'नमस्ते', '안녕하세요', '你好', 'Xin chào', 'Cześć', 'Sawubona', 'Kia ora', 'Halo', 'Ahoj', 'Habari', 'Szia', 'Tere', 'Salam', 'こんにちは'];
const HELLO_IN = 10, HELLO_LAND = 22, HELLO_OUT = 14; // card fade in; how long Japanese stays; card fade out
const HELLO_D = HELLO.slice(0, -1).map((_, i) => Math.max(2, Math.round(14 * 0.8 ** i)));
const HELLO_LEN = HELLO_IN + HELLO_D.reduce((a, b) => a + b, 0) + HELLO_LAND + HELLO_OUT;
const TR: Record<Tr, number> = { burst: 26, visor: 48, hello: HELLO_LEN, scan: 36, bars: 34, page: 42, dive: 32, fly: 38, caret: 36, launcher: 36 };
/** Held frames added to both scenes around a transition whose card covers the screen, so the card's time costs no content. */
const PAD: Partial<Record<Tr, number>> = { hello: HELLO_LEN - HELLO_IN };
const FLOW: Tr[] = ['burst', 'visor', 'hello', 'scan', 'bars', 'page', 'dive', 'fly', 'caret', 'launcher'];
type SceneKey = ReturnType<typeof launchScenes>[number][0];
/** Which scenes each cut plays, and the transition after each (one fewer than scenes). `short` is the under-60 s Upwork Catalog video. */
const CUTS: Record<string, { keys: readonly SceneKey[]; flow: Tr[] }> = {
  full: { keys: ['storm', 'introducing', 'basics', 'languages', 'refuses', 'abuse', 'digest', 'learns', 'cost', 'install', 'end'], flow: FLOW },
  short: { keys: ['introducing', 'basics', 'refuses', 'cost', 'install', 'end'], flow: ['visor', 'scan', 'fly', 'caret', 'launcher'] },
};
export type Cut = 'full' | 'short';
/** Visor dive: Pal pops up, the camera flies into his visor until it fills the frame (VISOR_DARK), then the next scene opens out of it. */
const VISOR_ZOOM = 9, VISOR_DARK = 25, VISOR_INK = '#0b292d';
/** Fly-by: the circle that reveals the next scene; Pal rides its leading edge. */
const flyEdge = (p: number) => ({ r: 1500, cx: -1680 + p * 2300 });

type Pt = readonly [number, number];
/**
 * The page turn: a fold line sweeps from the bottom-right corner to past the top-left. Returns the part of the frame that is still
 * flat, the part already lifted, and the flap (the lifted part mirrored across the fold: the back of the page).
 */
const pageTurn = (p: number) => {
  const n: Pt = [-0.857, -0.515], C: Pt = [1920, 1080], d = p * 2215;
  const side = (q: Pt) => (q[0] - C[0]) * n[0] + (q[1] - C[1]) * n[1] - d; // > 0: still flat
  const rect: Pt[] = [[0, 0], [1920, 0], [1920, 1080], [0, 1080]];
  const clip = (keep: 1 | -1) => {
    const out: Pt[] = [];
    rect.forEach((a, i) => {
      const b = rect[(i + 1) % 4]!, sa = side(a) * keep, sb = side(b) * keep;
      if (sa >= 0) out.push(a);
      if (sa >= 0 !== sb >= 0) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    });
    return out;
  };
  const flat = clip(1), lifted = clip(-1);
  const mirror = (q: Pt): Pt => { const k = -2 * side(q); return [q[0] + k * n[0], q[1] + k * n[1]]; };
  return { flat, lifted, flap: lifted.map(mirror), n, fold: [C[0] + d * n[0], C[1] + d * n[1]] as Pt, corner: mirror(C) };
};
const poly = (pts: Pt[]) => pts.map((q) => `${q[0].toFixed(1)}px ${q[1].toFixed(1)}px`).join(', ');
const BARS = 16;
const barQ = (p: number, i: number) => Math.max(0, Math.min(1, p * 1.6 - (i / BARS) * 0.6));

/** Wraps a scene: how it enters (masked or moved in) and how it leaves (moved out, under or over the next one). */
const Transit = ({ len, enter, exit, origin, at, children }: { len: number; enter?: Tr; exit?: Tr; origin?: { x: number; y: number }; at?: { x: number; y: number }; children: ReactNode }) => {
  const f = useCurrentFrame();
  const pin = enter ? ease(f, 0, TR[enter], 0, 1, smooth) : 1;
  const pout = exit ? ease(f, len - TR[exit], len, 0, 1, smooth) : 0;
  const st: CSSProperties = { zIndex: 1 };
  if (enter && pin < 1) {
    const p = pin;
    if (enter === 'burst') st.clipPath = `circle(${p * 1150}px at 960px 540px)`;
    if (enter === 'visor') Object.assign(st, { opacity: f < VISOR_DARK ? 0 : 1, transform: `scale(${1.16 - 0.16 * ease(f, VISOR_DARK, TR.visor, 0, 1, smooth)})` });
    if (enter === 'hello') st.opacity = ease(p, 0.55, 0.9);
    if (enter === 'scan') st.clipPath = `inset(0 0 ${(1 - p) * 100}% 0)`;
    if (enter === 'bars') {
      const w = 1920 / BARS;
      const qs = Array.from({ length: BARS }, (_, i) => barQ(p, i) * 100);
      Object.assign(st, {
        WebkitMaskImage: qs.map((q) => `linear-gradient(to top, #000 ${q}%, transparent ${q}%)`).join(', '),
        WebkitMaskSize: qs.map(() => `${w + 1}px 1080px`).join(', '),
        WebkitMaskPosition: qs.map((_, i) => `${i * w}px 0px`).join(', '),
        WebkitMaskRepeat: 'no-repeat',
      });
    }
    if (enter === 'page') Object.assign(st, { transform: `scale(${0.94 + 0.06 * p})`, filter: `brightness(${0.86 + 0.14 * p})` });
    if (enter === 'dive') Object.assign(st, { transform: `scale(${1.25 - 0.25 * p})`, filter: `blur(${(1 - p) * 12}px)`, opacity: Math.min(1, p * 1.6) });
    if (enter === 'fly') { const e = flyEdge(p); st.clipPath = `circle(${e.r}px at ${e.cx}px 540px)`; }
    if (enter === 'caret') st.clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`;
    if (enter === 'launcher' && at) st.clipPath = `circle(${p * 2300}px at ${at.x}px ${at.y}px)`;
  }
  if (exit && pout > 0) {
    const p = pout;
    if (exit === 'visor') Object.assign(st, { transform: `scale(${1 + 0.1 * p})`, filter: `blur(${p * 10}px)` });
    if (exit === 'hello') st.opacity = 1 - ease(p, 0.05, 0.45);
    if (exit === 'page') { const flat = pageTurn(p).flat; Object.assign(st, { zIndex: 2 }, flat.length > 2 ? { clipPath: `polygon(${poly(flat)})` } : { opacity: 0 }); }
    if (exit === 'dive') Object.assign(st, { transform: `scale(${1 + 1.3 * p})`, transformOrigin: origin ? `${origin.x}px ${origin.y}px` : '50% 50%', filter: `blur(${p * 14}px)`, opacity: 1 - p });
    if (exit === 'fly') Object.assign(st, { transform: `translateX(${-p * 140}px) scale(${1 - 0.04 * p})`, filter: `blur(${p * 6}px)` });
    if (exit === 'scan' || exit === 'caret') st.filter = `brightness(${1 - 0.04 * p})`;
  }
  if (exit === 'page' && f >= len - TR.page) st.zIndex = 2; // from frame 0 of the turn, else the next scene flashes over it for a frame
  return <AbsoluteFill style={st}>{children}</AbsoluteFill>;
};

/** What draws over a transition: the ring, the scan line, bar caps, the hello card, the caret. */
const TransitOverlay = ({ type, at }: { type: Tr; at?: { x: number; y: number } }) => {
  const f = useCurrentFrame();
  const p = ease(f, 0, TR[type], 0, 1, smooth);
  if (type === 'burst' || type === 'launcher') {
    const r = type === 'burst' ? p * 1150 : p * 2300;
    const c = type === 'burst' ? { x: 960, y: 540 } : at ?? { x: 960, y: 540 };
    return <>{[1, 0.72, 0.46].map((k) => <div key={k} style={{ position: 'absolute', left: c.x - r * k, top: c.y - r * k, width: r * k * 2, height: r * k * 2, borderRadius: '50%', border: `${(6 * (1 - p) + 2) * k}px solid ${L.mint}`, opacity: (1 - p * p) * k }} />)}</>;
  }
  if (type === 'visor') {
    const { fps } = useVideoConfig();
    const S = 320, k = S / 200, vx = 100 * k, vy = 78 * k; // Pal's size, and his visor centre inside it
    const pop = spring({ frame: f, fps, config: { damping: 11, stiffness: 190 } });
    const zoom = 17 ** ease(f, VISOR_ZOOM, VISOR_DARK, 0, 1, (t) => t * t * t);
    const dark = ease(f, VISOR_DARK - 5, VISOR_DARK);
    const q = ease(f, VISOR_DARK, TR.visor, 0, 1, (t) => 1 - (1 - t) ** 3); // opens fast, then settles: no stall at the start
    const w = 240 + 2210 * q, h = 160 + 1340 * q;
    return (
      <>
        {f < VISOR_DARK && (
          <div style={{ position: 'absolute', left: 960 - vx, top: 540 - vy, transformOrigin: `${vx}px ${vy}px`, transform: `scale(${pop * zoom})` }}>
            <Pal size={S} mood="wink" at={2} ground={false} />
          </div>
        )}
        {f < VISOR_DARK ? <AbsoluteFill style={{ background: VISOR_INK, opacity: dark }} /> : (
          <div style={{ position: 'absolute', left: 960 - w / 2, top: 540 - h / 2, width: w, height: h, borderRadius: h * 0.42, boxShadow: `0 0 0 3000px ${VISOR_INK}, inset 0 0 0 ${7 * (1 - q)}px ${L.mint}, inset 0 0 ${90 * (1 - q)}px ${L.mint}` }} />
        )}
        <Sfx name="swell" at={0} volume={0.22} />
        <Sfx name="pop" at={VISOR_DARK} volume={0.4} />
      </>
    );
  }
  if (type === 'page') {
    const t = pageTurn(p);
    const pts = (a: Pt[]) => a.map((q) => q.join(',')).join(' ');
    const g = (len: number): [number, number] => [t.fold[0] + t.n[0] * len, t.fold[1] + t.n[1] * len];
    const [bx, by] = g(520), [sx, sy] = g(-260);
    return (
      <>
        <svg width={1920} height={1080} style={{ position: 'absolute', overflow: 'visible' }}>
          <defs>
            <linearGradient id="pg-back" gradientUnits="userSpaceOnUse" x1={t.fold[0]} y1={t.fold[1]} x2={bx} y2={by}>
              <stop offset="0" stopColor="#cfc4b0" /><stop offset="0.1" stopColor="#fffdf8" /><stop offset="0.55" stopColor="#f0e8d9" /><stop offset="1" stopColor="#e2d8c6" />
            </linearGradient>
            <linearGradient id="pg-cast" gradientUnits="userSpaceOnUse" x1={t.fold[0]} y1={t.fold[1]} x2={sx} y2={sy}>
              <stop offset="0" stopColor={L.ink} stopOpacity="0.34" /><stop offset="1" stopColor={L.ink} stopOpacity="0" />
            </linearGradient>
          </defs>
          {t.lifted.length > 2 && <polygon points={pts(t.lifted)} fill="url(#pg-cast)" />}
          {t.flap.length > 2 && <polygon points={pts(t.flap)} fill="url(#pg-back)" style={{ filter: 'drop-shadow(0 0 46px rgba(12,47,51,.5))' }} />}
        </svg>
        {/* Pal has the corner of the page and flies it across. */}
        <div style={{ position: 'absolute', left: t.corner[0] - 60, top: t.corner[1] - 150, transform: `rotate(${-24 + 10 * p}deg)`, opacity: ease(f, 0, 5) }}>
          <Pal size={210} mood="point" from="point" ground={false} />
        </div>
        <Sfx name="send" at={0} volume={0.3} />
      </>
    );
  }
  if (type === 'fly') {
    const e = flyEdge(p), x = e.cx + e.r, y = 540 - 150 * Math.sin(Math.PI * p);
    return (
      <>
        <div style={{ position: 'absolute', left: e.cx - e.r, top: 540 - e.r, width: e.r * 2, height: e.r * 2, borderRadius: '50%', border: `7px solid ${L.mint}`, boxShadow: `0 0 50px 8px ${L.mint}aa` }} />
        {[-130, -60, 10, 80, 150].map((dy, i) => (
          <div key={dy} style={{ position: 'absolute', left: x - 120 - (260 + i * 70) * Math.sin(Math.PI * p), top: y + dy, width: (260 + i * 70) * Math.sin(Math.PI * p), height: 8, borderRadius: 4, background: `linear-gradient(to right, ${L.mint}00, ${i % 2 ? L.teal : L.mint})` }} />
        ))}
        <div style={{ position: 'absolute', left: x - 150, top: y - 170, transform: `rotate(${16 - 10 * p}deg)` }}>
          <Pal size={300} mood="point" from="point" ground={false} />
        </div>
        <Sfx name="send" at={0} volume={0.3} />
      </>
    );
  }
  if (type === 'scan') {
    const y = p * 1080;
    return (
      <>
        <div style={{ position: 'absolute', left: 0, right: 0, top: y - 140, height: 140, background: `linear-gradient(to bottom, ${L.mint}00, ${L.mint}40)` }} />
        <div style={{ position: 'absolute', left: 0, right: 0, top: y - 2, height: 4, background: L.teal, boxShadow: `0 0 24px 6px ${L.mint}` }} />
      </>
    );
  }
  if (type === 'bars') {
    const w = 1920 / BARS;
    return <>{Array.from({ length: BARS }, (_, i) => { const q = barQ(p, i); return q > 0 && q < 1 ? <div key={i} style={{ position: 'absolute', left: i * w + 2, width: w - 4, top: 1080 * (1 - q) - 5, height: 10, borderRadius: 5, background: L.teal }} /> : null; })}</>;
  }
  if (type === 'hello') {
    const o = interpolate(f, [0, HELLO_IN, HELLO_LEN - HELLO_OUT, HELLO_LEN], [0, 1, 1, 0], clamp01);
    let i = 0, t0 = HELLO_IN;
    while (i < HELLO_D.length && f >= t0 + HELLO_D[i]!) t0 += HELLO_D[i++]!;
    const word = HELLO[i]!;
    const k = i === 0 ? 1 : ease(f - t0, 0, Math.min(8, (HELLO_D[i] ?? 12) * 0.6)); // each word settles in
    return (
      <AbsoluteFill style={{ background: L.ground, opacity: o, alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit' }}>
        <div style={{ fontFamily: `${FONT}, 'Arial Hebrew', 'Geeza Pro', 'Kohinoor Devanagari', 'Apple SD Gothic Neo', 'Hiragino Sans', 'PingFang SC', sans-serif`, fontSize: 190, fontWeight: 800, letterSpacing: '-0.04em', color: L.ink, direction: /[\u0590-\u06FF]/.test(word) ? 'rtl' : undefined, opacity: 0.25 + 0.75 * k, transform: `translateY(${(1 - k) * 26}px)`, filter: k < 1 ? `blur(${(1 - k) * 6}px)` : undefined }}>{word}</div>
      </AbsoluteFill>
    );
  }
  if (type === 'caret') {
    const x = p * 1920;
    return (
      <>
        <div style={{ position: 'absolute', left: x - 260, top: 150, width: 260, height: 780, background: `linear-gradient(to right, ${L.mint}00, ${L.mint}55)` }} />
        <div style={{ position: 'absolute', left: x - 4, top: 150, width: 8, height: 780, borderRadius: 4, background: L.ink }} />
      </>
    );
  }
  return null;
};

/** Plays a scene after `pre` held frames, holding its first frame before and its last frame after. */
const Held = ({ pre, len, children }: { pre: number; len: number; children: ReactNode }) => {
  const f = useCurrentFrame();
  return (
    <Freeze frame={Math.max(pre, Math.min(pre + len - 1, f))} active={f < pre || f >= pre + len}>
      <Sequence from={pre} durationInFrames={len} layout="none">{children}</Sequence>
    </Freeze>
  );
};

export type LaunchProps = { data: LaunchData | null; music: boolean; cut?: Cut };


/** Scene start frames: each scene overlaps the one before by its entry transition. */
const launchStarts = (d: LaunchData, cut: Cut = 'full') => {
  const { keys, flow: FLOW } = CUTS[cut]!;
  const scenes = launchScenes(d, cut).filter(([k]) => keys.includes(k));
  const starts: number[] = [];
  let at = 0;
  const pads = scenes.map((_, i) => ({ pre: i > 0 ? PAD[FLOW[i - 1]!] ?? 0 : 0, post: i < FLOW.length ? PAD[FLOW[i]!] ?? 0 : 0 }));
  const spans = scenes.map(([, len], i) => pads[i]!.pre + len + pads[i]!.post);
  spans.forEach((span, i) => {
    starts.push(at);
    at += span - (i < FLOW.length ? TR[FLOW[i]!] : 0);
  });
  return { scenes, starts, pads, spans, flow: FLOW, total: starts[starts.length - 1]! + spans[spans.length - 1]! };
};

export const Launch = ({ data, music, cut = 'full' }: LaunchProps) => {
  const { durationInFrames, fps } = useVideoConfig();
  if (!data) return <Ground />;
  const { scenes, starts, pads, spans, flow: FLOW } = launchStarts(data, cut);
  const scene = (key: (typeof scenes)[number][0]) => {
    switch (key) {
      case 'storm': return <Storm />;
      case 'introducing': return <Introducing />;
      case 'basics': return <Basics d={data} short={cut === 'short'} />;
      case 'languages': return <Languages d={data} />;
      case 'refuses': return <Refuses d={data} />;
      case 'abuse': return <Abuse d={data} />;
      case 'digest': return <Digest d={data} />;
      case 'learns': return <Learns d={data} />;
      case 'cost': return <Cost />;
      case 'install': return <Install d={data} />;
      case 'end': return <End />;
    }
  };
  const idx = (k: string) => scenes.findIndex(([s]) => s === k);
  const launcherAt = installLauncher(data);
  const musicFrom = 0; // the track (Corporate Ascent, 134 s) has its beat from the first bar, so it runs under the whole film
  // While the attack "breaks" the screen, the music itself glitches (a tempo-synced stuttered stem), a swell rises into the snap.
  const r = refusesPlan(data);
  const g0 = starts[idx('refuses')]! + r.START + r.breach, g1 = starts[idx('refuses')]! + r.START + r.snap;
  const glitch = (g: number) => interpolate(g, [g0 - 3, g0, g1, g1 + 5], [0, 1, 1, 0], clamp01);
  const level = (g: number) => 0.55 * interpolate(g, [musicFrom, musicFrom + fps, durationInFrames - 120, durationInFrames - 1], [0, 1, 1, 0], clamp01);
  return (
    <NoUrl.Provider value={cut === 'short'}>
    <AbsoluteFill style={{ background: L.ground }}>
      {scenes.map(([key, len], i) => (
        <Sequence key={key} from={starts[i]} durationInFrames={spans[i]} name={key}>
          <Transit len={spans[i]!} enter={i > 0 ? FLOW[i - 1] : undefined} exit={FLOW[i]} origin={{ x: 960, y: 620 }} at={launcherAt}>
            <Held pre={pads[i]!.pre} len={len}>{scene(key)}</Held>
          </Transit>
        </Sequence>
      ))}
      {FLOW.map((type, i) => (
        <Sequence key={`tr-${i}`} from={starts[i + 1]} durationInFrames={TR[type]} name={`transition ${type}`}>
          <AbsoluteFill style={{ zIndex: 5, fontFamily: FONT }}>
            <TransitOverlay type={type} at={launcherAt} />
          </AbsoluteFill>
        </Sequence>
      ))}
      {music && (
        <Sequence from={musicFrom} name="Music" layout="none">
          <Audio src={staticFile('launch-music.mp3')} volume={(fr) => level(musicFrom + fr) * (1 - glitch(musicFrom + fr))} />
          <Audio src={staticFile('launch-music-glitch.mp3')} volume={(fr) => level(musicFrom + fr) * 0.55 * glitch(musicFrom + fr)} />
        </Sequence>
      )}
      <Sequence from={g1 - 27} durationInFrames={60} name="swell" layout="none"><Audio src={staticFile('sfx/swell.wav')} volume={0.5} /></Sequence>
      <Sequence from={g1} durationInFrames={60} name="impact" layout="none"><Audio src={staticFile('sfx/impact.wav')} volume={0.55} /></Sequence>
    </AbsoluteFill>
    </NoUrl.Provider>
  );
};
