/** Collapse whitespace, strip control and bidi characters, trim. Same rule as widget/src/config.ts `clean` (copied, not imported). */
export const clean = (s: string): string =>
  s.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim();
