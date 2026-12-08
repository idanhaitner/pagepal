// Synthesizes the launch film's UI sounds into video/public/sfx/*.wav (48 kHz mono, 16-bit).
// Run from the repo root: npx tsx video/sfx.ts   No samples, no licences: every sound is made here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SR = 48_000;
const OUT = resolve('video/public/sfx');

function wav(samples: Float32Array): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  return b;
}

/** Renders `sec` seconds of fn(t) and normalizes the peak to `peak`. */
function make(sec: number, fn: (t: number, i: number) => number, peak = 0.8): Float32Array {
  const out = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / SR, i);
  const max = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  // 3 ms fade at both ends so nothing clicks.
  const f = Math.round(0.003 * SR);
  for (let i = 0; i < f; i++) { out[i]! *= i / f; out[out.length - 1 - i]! *= i / f; }
  return out.map((v) => (v / max) * peak);
}

let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

const decay = (t: number, k: number) => Math.exp(-t * k);
const sine = (t: number, hz: number) => Math.sin(2 * Math.PI * hz * t);

// Quiet UI sounds (click, send, receive) and the soft swell/impact that carry the glitch back into the music.
const SOUNDS: Record<string, Float32Array> = {
  // Message received: a soft, low "bloop" (sine with a small pitch rise, rounded attack).
  pop: make(0.16, (t) => Math.sin(2 * Math.PI * (420 * t + 900 * t * t)) * decay(t, 26) * Math.min(1, t * 300), 0.4),
  // Message sent: a short, dark air swish.
  send: (() => {
    let y = 0;
    return make(0.22, (t) => {
      const p = t / 0.22;
      const fc = 200 + 1600 * Math.sin(Math.PI * p) ** 2;
      y += (1 - Math.exp((-2 * Math.PI * fc) / SR)) * (noise() - y);
      return y * Math.sin(Math.PI * p) ** 2;
    }, 0.3);
  })(),
  // Glitch -> snap bridge: a soft filtered swell that rises into the snap (0.9 s).
  swell: (() => {
    let y = 0;
    return make(0.9, (t) => {
      const p = t / 0.9;
      y += (1 - Math.exp((-2 * Math.PI * (150 + 2400 * p * p)) / SR)) * (noise() - y);
      return y * p * p * (p < 0.97 ? 1 : (1 - p) / 0.03);
    }, 0.25);
  })(),
  // The snap landing: a round sub thump with a short airy tail.
  impact: make(0.9, (t) => Math.sin(2 * Math.PI * (40 * t + (50 / 18) * (1 - Math.exp(-18 * t)))) * Math.exp(-t * 5) + noise() * Math.exp(-t * 30) * 0.06, 0.5),
  // Tap: a tiny wooden tick.
  click: make(0.04, (t) => (sine(t, 1500) * 0.7 + sine(t, 3100) * 0.3) * decay(t, 160) * Math.min(1, t * 2000), 0.35),
};

mkdirSync(OUT, { recursive: true });
for (const [name, s] of Object.entries(SOUNDS)) writeFileSync(join(OUT, `${name}.wav`), wav(s));
console.log(`wrote ${Object.keys(SOUNDS).length} sounds to ${OUT}`);
