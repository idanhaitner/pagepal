// Synthesizes the launch film's background music into video/public/launch-music.mp3 (no samples, no licence needed).
// Run from the repo root: npx tsx video/music.ts [seconds]   Needs ffmpeg with libmp3lame.
// Warm, light pop bed at 96 BPM: Cmaj9 / Am7 / Fmaj7 / G(add9), soft pad, plucked arpeggio (Karplus-Strong), round bass, light drums.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SR = 44_100;
const SEC = Number(process.argv[2] ?? 110);
const BPM = 96;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const N = Math.round(SEC * SR);
const L = new Float32Array(N), R = new Float32Array(N);

let seed = 11;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
const add = (i: number, v: number, pan = 0) => {
  if (i < 0 || i >= N) return;
  L[i]! += v * (1 - Math.max(0, pan));
  R[i]! += v * (1 + Math.min(0, pan));
};

// One bar per chord: pad voicing, arpeggio tones, bass root.
const CHORDS = [
  { pad: [55, 59, 62, 64], arp: [67, 71, 74, 76], bass: 36 }, // Cmaj9
  { pad: [57, 60, 64, 67], arp: [69, 72, 76, 79], bass: 33 }, // Am7
  { pad: [57, 60, 64, 65], arp: [69, 72, 76, 77], bass: 41 }, // Fmaj7
  { pad: [55, 59, 62, 69], arp: [67, 71, 74, 81], bass: 43 }, // G(add9)
];
const bars = Math.ceil(SEC / BAR);
const lastBars = bars - 2; // the last two bars thin out to pad and pluck

// Pad: soft three-harmonic voices, detuned left/right, slow swell per bar.
for (let b = 0; b < bars; b++) {
  const c = CHORDS[b % 4]!;
  const t0 = b * BAR;
  const len = BAR + 0.8;
  for (const m of c.pad) {
    const f = hz(m);
    for (let k = 0; k < len * SR; k++) {
      const t = k / SR;
      const env = Math.min(1, t / 0.5) * Math.min(1, (len - t) / 0.8);
      const v = (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t) + 0.08 * Math.sin(6 * Math.PI * f * t)) * env * 0.05;
      const d = Math.sin(2 * Math.PI * f * 1.004 * t) * env * 0.03;
      add(Math.round((t0 + t) * SR), v + d * 0.5, -0.15);
      add(Math.round((t0 + t) * SR), d, 0.25);
    }
  }
}

// Pluck: Karplus-Strong string, eighth-note arpeggio from bar 2.
function pluck(at: number, m: number, vel: number, pan: number) {
  const f = hz(m);
  const p = Math.round(SR / f);
  const buf = new Float32Array(p);
  let lp = 0;
  for (let i = 0; i < p; i++) buf[i] = lp += 0.5 * (noise() - lp); // a soft (low-passed) pick
  const len = Math.round(1.4 * SR);
  for (let k = 0, i = 0; k < len; k++, i = (i + 1) % p) {
    const v = buf[i]!;
    buf[i] = 0.4985 * (v + buf[(i + 1) % p]!);
    add(Math.round(at * SR) + k, v * vel * Math.min(1, k / 40), pan);
  }
}
const PATTERN = [0, 2, 1, 3, 2, 1, 3, 2];
for (let b = 2; b < bars; b++) {
  const c = CHORDS[b % 4]!;
  for (let e = 0; e < 8; e++) pluck(b * BAR + e * (BEAT / 2), c.arp[PATTERN[e]!]!, (e % 2 ? 0.16 : 0.22) * (b >= lastBars ? 0.8 : 1), e % 2 ? 0.3 : -0.3);
}

// Bass: round sine plus a little second harmonic, on 1, the "and" of 2, and 3.
for (let b = 2; b < lastBars; b++) {
  const f = hz(CHORDS[b % 4]!.bass);
  for (const [beat, len] of [[0, 1.3], [1.5, 0.45], [2, 1.8]] as const) {
    const t0 = b * BAR + beat * BEAT;
    for (let k = 0; k < len * SR; k++) {
      const t = k / SR;
      const env = Math.min(1, t / 0.01) * Math.exp(-t * 1.6) * Math.min(1, (len - t) / 0.05);
      add(Math.round((t0 + t) * SR), (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t)) * env * 0.22);
    }
  }
}

// Drums: kick from bar 2, soft snare and hats from bar 4.
const kickAt: number[] = [];
for (let b = 2; b < lastBars; b++) {
  for (const beat of [0, 2, 2.5]) kickAt.push(b * BAR + beat * BEAT);
  if (b < 4) continue;
  for (const beat of [1, 3]) {
    const t0 = b * BAR + beat * BEAT;
    let lp = 0;
    for (let k = 0; k < 0.25 * SR; k++) {
      const t = k / SR;
      const n = noise();
      lp += 0.3 * (n - lp);
      add(Math.round((t0 + t) * SR), ((n - lp) * 0.09 + Math.sin(2 * Math.PI * 190 * t) * 0.05) * Math.exp(-t * 22));
    }
  }
  for (let e = 0; e < 8; e++) {
    const t0 = b * BAR + e * (BEAT / 2) + 0.012 * (e % 2); // a touch of swing
    let lp = 0;
    for (let k = 0; k < 0.06 * SR; k++) {
      const n = noise();
      lp += 0.6 * (n - lp);
      add(Math.round((t0 + k / SR) * SR), (n - lp) * 0.035 * (e % 2 ? 0.6 : 1) * Math.exp(-(k / SR) * 70), 0.25);
    }
  }
}
for (const t0 of kickAt) {
  for (let k = 0; k < 0.4 * SR; k++) {
    const t = k / SR;
    const ph = 2 * Math.PI * (48 * t + (90 / 28) * (1 - Math.exp(-28 * t)));
    add(Math.round((t0 + t) * SR), Math.sin(ph) * Math.exp(-t * 7) * 0.32);
  }
}

// Gentle duck on every kick (pump), fade in over the first bar, soft clip, normalize to -1 dBFS.
const duck = new Float32Array(N).fill(1);
for (const t0 of kickAt) for (let k = 0; k < 0.25 * SR; k++) { const i = Math.round((t0 + k / SR) * SR); if (i < N) duck[i] = Math.min(duck[i]!, 0.75 + 0.25 * (k / (0.25 * SR))); }
let peak = 0;
for (let i = 0; i < N; i++) {
  const fade = Math.min(1, i / (BAR * SR)) * Math.min(1, (N - i) / (2 * SR));
  L[i] = Math.tanh(L[i]! * duck[i]! * 1.2) * fade;
  R[i] = Math.tanh(R[i]! * duck[i]! * 1.2) * fade;
  peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!));
}
if (!Number.isFinite(peak) || peak === 0) throw new Error('music: silent or broken render');
const g = 0.89 / peak;

const b = Buffer.alloc(44 + N * 4);
b.write('RIFF', 0); b.writeUInt32LE(36 + N * 4, 4); b.write('WAVE', 8);
b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
b.write('data', 36); b.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  b.writeInt16LE(Math.round(L[i]! * g * 32767), 44 + i * 4);
  b.writeInt16LE(Math.round(R[i]! * g * 32767), 46 + i * 4);
}
const out = resolve('video/public');
mkdirSync(out, { recursive: true });
const tmp = join(out, 'launch-music.wav');
writeFileSync(tmp, b);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-codec:a', 'libmp3lame', '-b:a', '192k', join(out, 'launch-music.mp3')]);
rmSync(tmp);
console.log(`wrote video/public/launch-music.mp3 (${SEC} s, ${bars} bars at ${BPM} BPM)`);
