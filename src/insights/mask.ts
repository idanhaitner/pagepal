const EMAIL = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+([A-Za-z]{2,})/g;
// An ISO date is matched first (and kept) so it is never read as a phone number; then digit groups joined by one space, dot or dash.
const PHONE = /\d{4}-\d{2}-\d{2}(?!\d)|\+?(?:\(\d+\)|\d+)(?:[ .-]?(?:\(\d+\)|\d+))*/g;

/** Hide personal details in visitor text shown to the owner. Output is plain text: escape it in the view. */
export function maskPersonal(s: string): string {
  const noMail = s.replace(EMAIL, (m, tld: string) => `${m[0]}***@***.${tld}`);
  return noMail.replace(PHONE, (m) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(m)) return m;
    const digits = m.replace(/\D/g, '');
    if (digits.length < 7) return m;
    return (m.startsWith('+') ? '+' : '') + '•'.repeat(digits.length - 3) + digits.slice(-3);
  });
}

/**
 * Mask a visitor page path for display. Percent-decodes first (so `jane%40example.com` is seen as an email), masks
 * personal details, then replaces opaque token segments with an ellipsis: 16+ hex characters, or 24+ of [A-Za-z0-9_-]
 * that contain a digit or capital (lowercase hyphenated slugs such as `/our-mountain-bike-rental-prices` stay readable).
 */
export function maskPath(p: string): string {
  let d = p;
  try {
    d = decodeURIComponent(p);
  } catch {
    // malformed escapes: keep the raw path
  }
  // tokens first: maskPersonal would otherwise chew the digit runs inside them
  const tokens = d
    .split('/')
    .map((seg) => (/^[0-9a-fA-F]{16,}$/.test(seg) || (/^[A-Za-z0-9_-]{24,}$/.test(seg) && /[0-9A-Z]/.test(seg)) ? '…' : seg))
    .join('/');
  return maskPersonal(tokens);
}
