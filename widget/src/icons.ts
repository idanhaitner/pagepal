// Inline SVG icons built with createElementNS (no markup strings). One stroke weight across the set.
const NS = 'http://www.w3.org/2000/svg';

export const ICONS = {
  chat: 'M7.9 20A9 9 0 1 0 4 16.1L2 22z',
  close: 'M6 6l12 12M18 6L6 18',
  send: 'M12 19V5M5.5 11.5 12 5l6.5 6.5',
  page: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
} as const;

export function icon(d: string, size = 20): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of [
    ['viewBox', '0 0 24 24'],
    ['width', String(size)],
    ['height', String(size)],
    ['fill', 'none'],
    ['stroke', 'currentColor'],
    ['stroke-width', '2'],
    ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'],
    ['aria-hidden', 'true'],
    ['focusable', 'false'],
  ]) svg.setAttribute(k!, v!);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}
