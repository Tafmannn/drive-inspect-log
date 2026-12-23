const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
export const formatGbp = (amount: number): string => gbp.format(amount);

/** "2026-12-24" (or any ISO timestamp's date part) → "24/12/2026". Anything else is returned as it is. */
export function ukDate(value: string): string;
export function ukDate(value: string | null | undefined): string | null | undefined;
export function ukDate(value: string | null | undefined): string | null | undefined {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

/**
 * A typed UK date → "YYYY-MM-DD", or "" when it is not a complete, real date.
 * Accepts 24/12/2026, 24-12-2026, 24.12.2026, 24 12 2026, 24122026 and a pasted ISO date.
 */
export function parseUkDate(text: string): string {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const uk = /^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{4})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  const parts = iso ? [iso[1], iso[2], iso[3]] : uk ? [uk[3], uk[2], uk[1]] : null;
  if (!parts || Number(parts[0]) < 1000) return "";
  const day = parts.map((p) => p.padStart(2, "0")).join("-");
  const d = new Date(`${day}T00:00:00Z`);
  // Rejects dates that roll over, such as 31/02/2026.
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : "";
}
