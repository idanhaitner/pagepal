// Synthesizes the launch film's background music into video/public/launch-music.mp3, plus a "glitched" stem of the same
// music (launch-music-glitch.mp3, tempo-synced stutter, low-passed and crushed) that the film crossfades to while the attack
// "breaks" the screen, so that moment stays inside the music. No samples, no licence needed.
// Run from the repo root: npx tsx video/music.ts [seconds]   Needs ffmpeg with libmp3lame.
// Style: calm, confident product-launch electronica at 100 BPM: FM electric piano, warm pumping pad, glassy arpeggio with
// echoes, sub bass, soft kick, snaps and shaker, all in a small room reverb. Gmaj7 / D/F# / Em7 / Asus4-A.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SR = 44_100;
const SEC = Number(process.argv[2] ?? 160);
const BPM = 100;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const N = Math.round(SEC * SR);
const bars = Math.ceil(SEC / BAR);
const DRUMS = 2; // drums and bass from bar 2 (the film starts the music so this lands on "Introducing")
const ARP = 4;
const OUTRO = bars - 3;

/** Stereo buses: dry mix and a reverb send. */
const L = new Float32Array(N), R = new Float32Array(N), VERB = new Float32Array(N);
let seed = 5;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
const TAU = 2 * Math.PI;
function add(i: number, v: number, pan = 0, send = 0) {
  if (i < 0 || i >= N) return;
  L[i]! += v * Math.min(1, 1 - pan);
  R[i]! += v * Math.min(1, 1 + pan);
  VERB[i]! += v * send;
}

const CHORDS = [
  { pad: [55, 59, 62, 66], bass: 43, arp: [67, 71, 74, 78] }, // Gmaj7
  { pad: [54, 57, 62, 66], bass: 42, arp: [66, 69, 74, 78] }, // D/F#
  { pad: [52, 55, 59, 62], bass: 40, arp: [67, 71, 74, 79] }, // Em7
  { pad: [57, 62, 64, 69], bass: 45, arp: [69, 74, 76, 81], resolve: [57, 61, 64, 69] }, // Asus4 -> A
];
const chordAt = (b: number) => CHORDS[b % 4]!;

// Sidechain-style pump on every beat once the drums are in.
const pump = (t: number) => {
  if (t < DRUMS * BAR || t >= OUTRO * BAR) return 1;
  const ph = (t % BEAT) / BEAT;
  return 1 - 0.32 * Math.exp(-ph * 9);
};

// Pad: soft saw-like stack, detuned left/right, one-pole low-pass, slow swells.
{
  let lpL = 0, lpR = 0;
  const a = 1 - Math.exp((-TAU * 900) / SR);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const b = Math.floor(t / BAR);
    const inBar = t - b * BAR;
    const c = chordAt(b);
    const notes = c.resolve && inBar >= BAR / 2 ? c.resolve : c.pad;
    const swell = Math.min(1, inBar / 0.6) * (0.85 + 0.15 * Math.sin((TAU * t) / (BAR * 2)));
    let vl = 0, vr = 0;
    for (const m of notes) {
      const f = hz(m);
      for (let h = 1; h <= 5; h++) {
        vl += Math.sin(TAU * f * 0.9985 * h * t) / h;
        vr += Math.sin(TAU * f * 1.0015 * h * t) / h;
      }
    }
    lpL += a * (vl - lpL);
    lpR += a * (vr - lpR);
    const g = 0.032 * swell * pump(t);
    L[i]! += lpL * g;
    R[i]! += lpR * g;
    VERB[i]! += (lpL + lpR) * g * 0.25;
  }
}

// FM electric piano: chord stabs on 1, the "and" of 2, and 4.
function ep(at: number, m: number, vel: number, pan: number) {
  const f = hz(m);
  const len = 2.2;
  for (let k = 0; k < len * SR; k++) {
    const t = k / SR;
    const idx = 1.8 * Math.exp(-t * 5);
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 1.6) * Math.min(1, (len - t) / 0.1);
    const v = (Math.sin(TAU * f * t + idx * Math.sin(TAU * f * t)) + 0.06 * Math.sin(TAU * f * 14 * t) * Math.exp(-t * 25)) * env * vel;
    add(Math.round((at + t) * SR), v * (1 + 0.08 * Math.sin(TAU * 4.5 * t)), pan, 0.35);
  }
}
for (let b = 0; b < bars; b++) {
  const c = chordAt(b);
  for (const [beat, vel] of [[0, 0.075], [1.5, 0.05], [3, 0.06]] as const) {
    const notes = c.resolve && beat >= 2 ? c.resolve : c.pad;
    notes.forEach((m, j) => ep(b * BAR + beat * BEAT + j * 0.006, m + 12, vel, (j - 1.5) * 0.2));
  }
}

// Glass arpeggio (FM bell) on a dotted-eighth grid, with a ping-pong echo.
const arpL: number[] = [];
function bell(at: number, m: number, vel: number, pan: number) {
  const f = hz(m);
  for (let k = 0; k < 1.2 * SR; k++) {
    const t = k / SR;
    const v = Math.sin(TAU * f * t + 1.1 * Math.exp(-t * 7) * Math.sin(TAU * f * 3.5 * t)) * Math.exp(-t * 5) * Math.min(1, t / 0.002) * vel;
    add(Math.round((at + t) * SR), v, pan, 0.3);
  }
}
for (let b = ARP; b < bars; b++) {
  const c = chordAt(b);
  const steps = [0, 0.75, 1.5, 2.25, 3, 3.5];
  steps.forEach((s, j) => {
    const at = b * BAR + s * BEAT;
    const m = c.arp[[0, 2, 1, 3, 2, 1][j]!]!;
    const vel = (j === 0 ? 0.06 : 0.045) * (b >= OUTRO ? 0.8 : 1);
    bell(at, m, vel, j % 2 ? 0.35 : -0.35);
    arpL.push(at);
    bell(at + BEAT * 0.75, m, vel * 0.35, j % 2 ? -0.5 : 0.5); // echo
  });
}

// Sub bass: rounded eighths on the root, with the pump.
for (let b = DRUMS; b < OUTRO; b++) {
  const f = hz(chordAt(b).bass);
  for (let e = 0; e < 8; e++) {
    if (e === 1 || e === 5) continue; // leave air after the kick
    const t0 = b * BAR + e * (BEAT / 2);
    const len = BEAT / 2 - 0.02;
    for (let k = 0; k < len * SR; k++) {
      const t = k / SR;
      const env = Math.min(1, t / 0.008) * Math.min(1, (len - t) / 0.03) * (e % 2 ? 0.7 : 1);
      add(Math.round((t0 + t) * SR), (Math.sin(TAU * f * t) + 0.18 * Math.sin(TAU * 2 * f * t)) * env * 0.1 * pump(t0 + t));
    }
  }
}

// Drums: soft kick on 1 and 3, snaps on 2 and 4 (into the reverb), a quiet shaker on sixteenths.
for (let b = DRUMS; b < OUTRO; b++) {
  const fill = b % 8 === 7; // every eighth bar the kick drops out for a breath
  if (!fill) {
    for (const beat of [0, 2]) {
      const t0 = b * BAR + beat * BEAT;
      for (let k = 0; k < 0.35 * SR; k++) {
        const t = k / SR;
        add(Math.round((t0 + t) * SR), Math.sin(TAU * (46 * t + (70 / 32) * (1 - Math.exp(-32 * t)))) * Math.exp(-t * 9) * 0.17);
      }
    }
  }
  for (const beat of [1, 3]) {
    const t0 = b * BAR + beat * BEAT;
    let a1 = 0, a2 = 0;
    for (let k = 0; k < 0.18 * SR; k++) {
      const t = k / SR;
      const n = noise();
      a1 += 0.45 * (n - a1);
      a2 += 0.08 * (n - a2);
      const env = Math.exp(-t * 38) + (t > 0.008 ? 0.5 * Math.exp(-(t - 0.008) * 45) : 0);
      add(Math.round((t0 + t) * SR), (a1 - a2) * env * 0.08, 0.1, 0.6);
    }
  }
  if (b < 4) continue;
  for (let s = 0; s < 16; s++) {
    const t0 = b * BAR + s * (BEAT / 4) + (s % 2 ? 0.01 : 0);
    let lp = 0;
    const acc = s % 4 === 2 ? 1 : 0.55;
    for (let k = 0; k < 0.05 * SR; k++) {
      const n = noise();
      lp += 0.7 * (n - lp);
      add(Math.round((t0 + k / SR) * SR), (n - lp) * 0.022 * acc * Math.exp(-(k / SR) * 80), -0.3);
    }
  }
}

// Room reverb on the send: four damped combs and two all-passes per side (Freeverb-style).
function reverb(input: Float32Array, spread: number) {
  const out = new Float32Array(N);
  for (const d0 of [1116, 1188, 1277, 1356]) {
    const d = d0 + spread;
    const buf = new Float32Array(d);
    let idx = 0, damp = 0;
    for (let i = 0; i < N; i++) {
      const y = buf[idx]!;
      damp = y * 0.6 + damp * 0.4;
      buf[idx] = input[i]! + damp * 0.8;
      out[i]! += y;
      idx = (idx + 1) % d;
    }
  }
  for (const d0 of [556, 441]) {
    const d = d0 + spread;
    const buf = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < N; i++) {
      const b = buf[idx]!;
      const y = -out[i]! + b;
      buf[idx] = out[i]! + b * 0.5;
      out[i] = y;
      idx = (idx + 1) % d;
    }
  }
  return out;
}
const vL = reverb(VERB, 0), vR = reverb(VERB, 23);
for (let i = 0; i < N; i++) {
  L[i]! += vL[i]! * 0.09;
  R[i]! += vR[i]! * 0.09;
}

// Fade in over the first bar and out over the last two seconds, gentle tanh glue.
for (let i = 0; i < N; i++) {
  const fade = Math.min(1, i / (BAR * SR)) * Math.min(1, (N - i) / (2 * SR));
  L[i] = Math.tanh(L[i]! * 1.4) * fade;
  R[i] = Math.tanh(R[i]! * 1.4) * fade;
}

// The glitched stem: the same music, stuttered on sixteenths (each eighth repeats its first sixteenth), low-passed and crushed.
function glitched(src: Float32Array) {
  const out = new Float32Array(N);
  const S = Math.round((BEAT / 4) * SR);
  let lp1 = 0, lp2 = 0, hold = 0;
  const a = 1 - Math.exp((-TAU * 650) / SR);
  for (let i = 0; i < N; i++) {
    const j = i % (2 * S);
    const from = i - j + (j % S);
    if (i % 3 === 0) hold = Math.round(src[from]! * 24) / 24;
    lp1 += a * (hold - lp1);
    lp2 += a * (lp1 - lp2);
    const gate = Math.floor(i / S) % 4 === 3 ? 0.25 : 1;
    out[i] = lp2 * gate * 1.6;
  }
  return out;
}
const GL = glitched(L), GR = glitched(R);

function write(name: string, a: Float32Array, b: Float32Array, gain: number) {
  const buf = Buffer.alloc(44 + N * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, a[i]! * gain)) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, b[i]! * gain)) * 32767), 46 + i * 4);
  }
  const dir = resolve('video/public');
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `${name}.wav`);
  writeFileSync(tmp, buf);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-codec:a', 'libmp3lame', '-b:a', '192k', join(dir, `${name}.mp3`)]);
  rmSync(tmp);
}
let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!));
if (!Number.isFinite(peak) || peak === 0) throw new Error('music: silent or broken render');
write('launch-music', L, R, 0.89 / peak);
write('launch-music-glitch', GL, GR, 0.89 / peak);
console.log(`wrote video/public/launch-music.mp3 and launch-music-glitch.mp3 (${SEC} s, ${bars} bars at ${BPM} BPM)`);
