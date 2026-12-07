// What video/capture.ts writes and the Remotion composition reads (video/public/footage/manifest.json).
// Pure: no React or Remotion imports, so the root vitest suite and tsc cover it.

export type SceneId = 'bike-answer' | 'bike-not-sure' | 'kirihama-vegan' | 'attack' | 'pagestack-answer';
export const SCENE_IDS: readonly SceneId[] = ['bike-answer', 'bike-not-sure', 'kirihama-vegan', 'attack', 'pagestack-answer'];

/** CSS px in the 1920x1080 capture viewport. */
export type Rect = { x: number; y: number; w: number; h: number };

export type Take = {
  id: SceneId;
  /** Relative to video/public, e.g. footage/bike-answer.mp4. */
  file: string;
  durationSec: number;
  /** Seconds from clip start. */
  marks: { open: number; typed: number; sent: number; answer: number; end: number };
  rects: { panel: Rect; answer: Rect; sources?: Rect; form?: Rect; highlight?: Rect };
  answerText: string;
  attempts: number;
};

export type Manifest = {
  capturedAt: string;
  commit: string;
  takes: Take[];
  stills: { montage: Record<'bike-hire' | 'kirihama' | 'pagestack', string>; dashboard: string; dashboardIsSample: boolean };
};

export const VIEW = { w: 1920, h: 1080 } as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown) => typeof v === 'string' && v.length > 0;

function checkRect(r: unknown, where: string): void {
  if (!isObj(r) || ![r.x, r.y, r.w, r.h].every(num)) throw new Error(`manifest: ${where} is not a rect`);
  const { x, y, w, h } = r as Rect;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > VIEW.w + 0.5 || y + h > VIEW.h + 0.5) throw new Error(`manifest: ${where} is outside the ${VIEW.w}x${VIEW.h} viewport`);
}

/** Validates the capture manifest; throws an Error naming the bad field. */
export function parseManifest(json: unknown): Manifest {
  if (!isObj(json) || !str(json.capturedAt) || !str(json.commit) || !Array.isArray(json.takes) || !isObj(json.stills))
    throw new Error('manifest: not a capture manifest (capturedAt, commit, takes, stills)');
  for (const id of SCENE_IDS) {
    const t = json.takes.find((x) => isObj(x) && x.id === id);
    if (!isObj(t)) throw new Error(`manifest: take ${id} is missing`);
    if (!str(t.file) || !num(t.durationSec) || typeof t.answerText !== 'string' || !num(t.attempts)) throw new Error(`manifest: take ${id} has a bad file, durationSec, answerText or attempts`);
    const m = t.marks;
    if (!isObj(m) || ![m.open, m.typed, m.sent, m.answer, m.end].every(num)) throw new Error(`manifest: take ${id} marks are incomplete`);
    const seq = [0, m.open, m.typed, m.sent, m.answer, m.end, t.durationSec] as number[];
    if (seq.some((v, i) => i > 0 && v < seq[i - 1]!)) throw new Error(`manifest: take ${id} marks are out of order`);
    if (!isObj(t.rects)) throw new Error(`manifest: take ${id} rects are missing`);
    checkRect(t.rects.panel, `take ${id} rects.panel`);
    checkRect(t.rects.answer, `take ${id} rects.answer`);
    for (const k of ['sources', 'form', 'highlight'] as const) if (t.rects[k] !== undefined) checkRect(t.rects[k], `take ${id} rects.${k}`);
  }
  const s = json.stills;
  if (!isObj(s.montage) || !['bike-hire', 'kirihama', 'pagestack'].every((k) => str((s.montage as Record<string, unknown>)[k])) || !str(s.dashboard) || typeof s.dashboardIsSample !== 'boolean')
    throw new Error('manifest: stills are incomplete (montage, dashboard, dashboardIsSample)');
  return json as unknown as Manifest;
}
