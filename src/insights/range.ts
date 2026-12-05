export type Range = 7 | 30 | 90;
export const DEFAULT_RANGE: Range = 30;
export const MAX_RANGE_DAYS = 90;

/** The time range from untrusted input: exactly 7, 30 or 90 (number or digit string); anything else is 30. */
export function parseRange(raw: unknown): Range {
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw : '';
  return s === '7' ? 7 : s === '90' ? 90 : DEFAULT_RANGE;
}
