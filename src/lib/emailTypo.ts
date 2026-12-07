/**
 * Non-blocking "did you mean…?" suggestion for mistyped email domains
 * (gmial.com → gmail.com, hotmail.con → hotmail.com).
 *
 * Suggestion only: callers must never apply it without an explicit user
 * action. Only the domain is checked — a typo in the part before "@" (e.g.
 * "logisitcs@gmail.com") cannot be detected and still relies on the person
 * reading the recipient back before sending.
 */

/** Real consumer mail domains common for UK customers. Never "corrected". */
const KNOWN_DOMAINS = [
  "gmail.com", "googlemail.com",
  "hotmail.com", "hotmail.co.uk", "outlook.com", "outlook.co.uk", "live.com", "live.co.uk", "msn.com",
  "yahoo.com", "yahoo.co.uk", "ymail.com", "rocketmail.com",
  "icloud.com", "me.com", "mac.com",
  "aol.com", "aol.co.uk", "aim.com",
  "btinternet.com", "btopenworld.com", "sky.com", "talktalk.net", "virginmedia.com", "ntlworld.com",
  "blueyonder.co.uk", "tiscali.co.uk", "plus.net", "mail.com", "gmx.com", "gmx.co.uk",
  "protonmail.com", "proton.me", "zoho.com",
];
const KNOWN = new Set(KNOWN_DOMAINS);

/** Only these domains are offered as corrections (the most common providers). */
const SUGGESTABLE = [
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.co.uk", "outlook.com", "live.co.uk",
  "yahoo.com", "yahoo.co.uk", "icloud.com", "btinternet.com", "aol.com", "sky.com", "virginmedia.com",
];

/** Mistyped top-level domains → intended. Applied to any domain. */
const TLD_FIXES: Array<[RegExp, string]> = [
  [/\.(con|cmo|ocm|vom|xom|comm|cpm|om)$/, ".com"],
  [/\.(co\.uj|co\.ul|co\.k|couk|co\.uk\.com)$/, ".co.uk"],
  [/\.(nett|ner|bet)$/, ".net"],
];

/** Optimal-string-alignment edit distance (insert/delete/substitute/adjacent swap). */
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * Suggested corrected address, or null when the domain looks fine (or the
 * input is not an address). Case of the local part is preserved.
 */
export function suggestEmailCorrection(raw: string): string | null {
  const email = raw.trim();
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (KNOWN.has(domain)) return null;

  let fixed = domain;
  for (const [re, tld] of TLD_FIXES) {
    if (re.test(fixed)) { fixed = fixed.replace(re, tld); break; }
  }
  if (KNOWN.has(fixed)) return `${local}@${fixed}`;

  let best: string | null = null;
  let bestDist = Infinity;
  for (const candidate of SUGGESTABLE) {
    const dist = editDistance(fixed, candidate);
    const limit = candidate.length >= 10 ? 2 : 1;
    if (dist <= limit && dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  if (best) return `${local}@${best}`;
  return fixed !== domain ? `${local}@${fixed}` : null;
}
