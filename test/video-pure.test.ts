import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseManifest, type Manifest, type SceneId } from '../video/src/manifest.js';
import { CAPTIONS, END_URL, PROOF, RATE_LINE } from '../video/src/copy.js';
import { FPS, SCENES, TOTAL_FRAMES } from '../video/src/timeline.js';

const IDS: SceneId[] = ['bike-answer', 'bike-not-sure', 'kirihama-vegan', 'attack', 'pagestack-answer'];
const rect = { x: 1500, y: 350, w: 400, h: 640 };
const valid = (): Manifest => ({
  capturedAt: '2026-12-08T10:00:00Z',
  commit: 'abc1234',
  takes: IDS.map((id) => ({
    id,
    file: `footage/${id}.mp4`,
    durationSec: 14,
    marks: { open: 1.5, typed: 5, sent: 5.4, answer: 9, end: 12 },
    rects: { panel: rect, answer: { x: 1520, y: 600, w: 360, h: 120 } },
    answerText: 'An answer.',
    attempts: 1,
  })),
  stills: {
    montage: { 'bike-hire': 'footage/montage-bike-hire.png', kirihama: 'footage/montage-kirihama.png', pagestack: 'footage/montage-pagestack.png' },
    dashboard: 'footage/dashboard.png',
    dashboardIsSample: false,
  },
});

describe('video manifest', () => {
  it('accepts a valid manifest', () => {
    expect(parseManifest(valid()).takes).toHaveLength(5);
  });
  it('rejects marks out of order', () => {
    const m = valid();
    m.takes[2]!.marks.answer = 4;
    expect(() => parseManifest(m)).toThrow(/marks/);
  });
  it('rejects a missing scene, naming it', () => {
    const m = valid();
    m.takes = m.takes.filter((t) => t.id !== 'kirihama-vegan');
    expect(() => parseManifest(m)).toThrow(/kirihama-vegan/);
  });
  it('rejects a rect outside the 1920x1080 viewport', () => {
    const m = valid();
    m.takes[0]!.rects.panel = { x: 1800, y: 350, w: 400, h: 640 };
    expect(() => parseManifest(m)).toThrow(/rects/);
  });
  it('rejects a non-object', () => {
    expect(() => parseManifest(null)).toThrow(/manifest/);
  });
});

describe('video copy: every number traces to its source', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('has the 4 board rows from the spec', () => {
    expect(PROOF.map((p) => p.value)).toEqual(['26/26', '9/9', '0', '$0.25']);
  });
  it('26/26 attacks is in README', () => {
    expect(PROOF[0]!.source).toBe('README.md');
    expect(read('README.md')).toContain('attacks 26/26');
  });
  it('9/9 live checks: all passed with exactly 9 pass rows', () => {
    const src = read(PROOF[1]!.source);
    expect(src).toContain('Result: all passed');
    expect(src.match(/\| pass \|/g)).toHaveLength(9);
  });
  it('0 keys in 25 responses is in the live check', () => {
    expect(PROOF[2]!.label).toContain('25');
    expect(read(PROOF[2]!.source)).toContain('25 bodies scanned');
  });
  it('$0.25 per 1,000 chats is in README', () => {
    expect(read(PROOF[3]!.source)).toMatch(/\$0\.25 to \$0\.33|about \$0\.25/);
  });
  it('rate line matches the live check', () => {
    expect(RATE_LINE).toMatch(/21st message in 10 minutes/);
    expect(read('report/live-check.md')).toContain('chat 21 of 21 got 429');
  });
  it('end card URL is the bike-hire demo (bare host is 404)', () => {
    expect(END_URL).toBe('chatbot-demo.idanhaitner.dev/sites/bike-hire/');
  });
  it('has captions for every captioned scene', () => {
    for (const k of ['hook', ...IDS.filter((i) => i !== 'pagestack-answer'), 'montage', 'owner', 'end'] as const)
      expect(CAPTIONS[k].length).toBeGreaterThan(0);
  });
});

describe('video timeline', () => {
  it('runs 55-65 s', () => {
    expect(FPS).toBe(30);
    expect(TOTAL_FRAMES).toBeLessThanOrEqual(65 * FPS);
    expect(TOTAL_FRAMES).toBeGreaterThanOrEqual(55 * FPS);
  });
  it('follows the storyboard order', () => {
    expect(SCENES.map((s) => s.key)).toEqual(['hook', 'bike-answer', 'bike-not-sure', 'kirihama-vegan', 'attack', 'proof', 'montage', 'owner', 'end']);
  });
});
