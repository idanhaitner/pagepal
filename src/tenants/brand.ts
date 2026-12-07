import type { TenantBrand } from './types.js';

/** A plain font family name: no quotes, commas, semicolons or braces, so it is safe inside CSS and attributes. */
export const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/;
const HEX = /^#[0-9a-f]{6}$/;

/** Validate a stored brand field by field. Anything invalid is dropped, never thrown: the values came from a website. */
export function cleanBrand(x: unknown): TenantBrand {
  const o = (x && typeof x === 'object' && !Array.isArray(x) ? x : {}) as Record<string, unknown>;
  const out: TenantBrand = {};
  if (typeof o.accent === 'string' && HEX.test(o.accent)) out.accent = o.accent;
  if (typeof o.font === 'string' && FONT_NAME.test(o.font)) out.font = o.font;
  if (typeof o.headingFont === 'string' && FONT_NAME.test(o.headingFont)) out.headingFont = o.headingFont;
  if (o.fontFromGoogle === true && out.font) out.fontFromGoogle = true;
  if (o.headingFontFromGoogle === true && out.headingFont) out.headingFontFromGoogle = true;
  if (o.fontGeneric === 'sans' || o.fontGeneric === 'serif' || o.fontGeneric === 'mono') out.fontGeneric = o.fontGeneric;
  if (o.corners === 'square' || o.corners === 'soft' || o.corners === 'round') out.corners = o.corners;
  if (o.hasLogo === true) out.hasLogo = true;
  return out;
}
