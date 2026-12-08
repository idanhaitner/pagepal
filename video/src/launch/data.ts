// What video/capture-launch.ts writes (video/public/footage/launch.json) and the launch film reads.
import type { Rect } from '../manifest';

export type LaunchTake = {
  id: string;
  /** Relative to video/public. */
  file: string;
  durationSec: number;
  /** Seconds from clip start: open, typed, sent, answer, end (chats) or open, typed, saved, end (owner). */
  marks: Record<string, number>;
  /** CSS px in the 1920x1080 capture viewport. */
  rects: Record<string, Rect>;
  answerText: string;
  /** The visitor's question (chat takes). */
  q?: string;
};

export type LaunchData = {
  capturedAt: string;
  commit: string;
  takes: LaunchTake[];
  sampleDashboard: { file: string; cssSize: { w: number; h: number }; rects: Record<string, Rect> };
  sites: Record<'bike-hire' | 'kirihama' | 'pagestack', string>;
  /** The bike-hire page without the widget, and where the launcher appears once the tag is added. */
  install: { file: string; launcher: Rect };
};

const NEED = ['kirihama-en', 'bike-es', 'bike-ar', 'bike-answer', 'bike-dog', 'attack', 'owner-answer', 'bike-dog-learned', 'pagestack-answer', 'spam'];

export function parseLaunch(json: unknown): LaunchData {
  const d = json as LaunchData;
  if (!d || !Array.isArray(d.takes) || !d.sampleDashboard || !d.sites || !d.install) throw new Error('launch.json: not a launch capture');
  for (const id of NEED) {
    const t = d.takes.find((x) => x.id === id);
    if (!t) throw new Error(`launch.json: take ${id} is missing: run npx tsx video/capture-launch.ts`);
    if (!t.rects.panel && id !== 'owner-answer') throw new Error(`launch.json: take ${id} has no panel rect`);
  }
  return d;
}

export const take = (d: LaunchData, id: string): LaunchTake => d.takes.find((t) => t.id === id)!;
