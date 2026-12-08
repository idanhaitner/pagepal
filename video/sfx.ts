// Synthesizes the launch film's sound effects into video/public/sfx/*.wav (48 kHz mono, 16-bit).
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

/** One-pole low-pass over white noise with a moving cutoff: a soft air swoosh. */
function swoosh(): Float32Array {
  let y = 0;
  return make(0.32, (t) => {
    const p = t / 0.32;
    const fc = 300 + 5200 * Math.sin(Math.PI * p) ** 2;
    const a = 1 - Math.exp((-2 * Math.PI * fc) / SR);
    y += a * (noise() - y);
    return y * Math.sin(Math.PI * p) ** 1.5;
  }, 0.5);
}

const decay = (t: number, k: number) => Math.exp(-t * k);
const sine = (t: number, hz: number) => Math.sin(2 * Math.PI * hz * t);

const SOUNDS: Record<string, Float32Array> = {
  // Chat bubble pop: a quick pitch drop, rounded.
  pop: make(0.12, (t) => Math.sin(2 * Math.PI * (900 * t - 2200 * t * t)) * decay(t, 38) * Math.min(1, t * 900), 0.55),
  send: swoosh(),
  // UI tap: a tiny bright tick.
  click: make(0.05, (t) => (sine(t, 2400) * 0.6 + noise() * 0.4) * decay(t, 140), 0.45),
  // The injection hitting the barrier: low thump plus a short noise burst.
  thud: make(0.5, (t) => sine(t, 58 - 20 * t) * decay(t, 9) + noise() * decay(t, 60) * 0.25, 0.8),
  // Owner answer saved: two soft bell partials.
  ding: make(1.4, (t) => (sine(t, 1318.5) + 0.5 * sine(t, 1975.5) + 0.25 * sine(t, 2637)) * decay(t, 3.2) * Math.min(1, t * 400), 0.45),
  // Counter tick.
  tink: make(0.09, (t) => (sine(t, 3200) + 0.4 * sine(t, 4800)) * decay(t, 55), 0.3),
  // Glass-like shatter: a cluster of tiny bright cracks over a short noise tail.
  shatter: make(0.7, (t) => {
    let v = noise() * decay(t, 9) * 0.35;
    for (let k = 0; k < 14; k++) {
      const at = 0.012 * k + 0.004 * ((k * 7) % 5);
      if (t > at) v += sine(t - at, 2400 + 380 * ((k * 5) % 9)) * decay(t - at, 70) * 0.5;
    }
    return v;
  }, 0.55),
  // Forcefield coming up: a rising hum with a shimmer.
  shield: make(0.55, (t) => (sine(t, 220 + 520 * t) + 0.4 * sine(t, 660 + 1300 * t)) * (0.6 + 0.4 * sine(t, 24)) * Math.sin((Math.PI * t) / 0.55), 0.4),
  // Soft whoosh for scene changes.
  whoosh: (() => { let y = 0; return make(0.6, (t) => { const p = t / 0.6; y += 0.08 * (noise() - y); return y * Math.sin(Math.PI * p) ** 2; }, 0.35); })(),
};

mkdirSync(OUT, { recursive: true });
for (const [name, s] of Object.entries(SOUNDS)) writeFileSync(join(OUT, `${name}.wav`), wav(s));
console.log(`wrote ${Object.keys(SOUNDS).length} sounds to ${OUT}`);
