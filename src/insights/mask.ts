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
