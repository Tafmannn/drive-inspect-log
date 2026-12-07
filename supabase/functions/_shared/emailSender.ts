// Sender identity for every Resend email. Pure and Deno-free so vitest can
// import it (src/test/email-sender.test.ts).
//
// Production sends were verified (Nov 2026) to use addresses on the
// Resend-verified domain axentravehicles.com (DKIM d=axentravehicles.com and
// SPF on send.axentravehicles.com both pass at Gmail). The old fallback,
// "onboarding@resend.dev", is Resend's shared sandbox sender: it is not an
// Axentra identity, fails DMARC alignment for Axentra, and Resend only
// delivers it to the account owner. A missing sender secret must therefore
// fail closed with a clear error instead of silently changing the From.

const ADDRESS_RE = /^[^\s@<>]+@([^\s@<>]+\.[^\s@<>]+)$/;
const BLOCKED_SENDER_DOMAINS = new Set(["resend.dev"]);

/** Error code returned when no usable sender is configured. */
export const SENDER_NOT_CONFIGURED = "EMAIL_SENDER_NOT_CONFIGURED";

/** The bare address of `Name <addr>` or `addr`, or null if malformed. */
export function senderAddress(from: string): string | null {
  const s = from.trim();
  const m = s.match(/^[^<>]*<([^<>]+)>$/);
  const addr = (m ? m[1] : s).trim();
  return ADDRESS_RE.test(addr) ? addr : null;
}

/**
 * First configured sender (in priority order) that is a well-formed address
 * on a non-sandbox domain; null when none is. Never invents a default.
 */
export function resolveSender(candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (typeof c !== "string" || !c.trim()) continue;
    const addr = senderAddress(c);
    if (!addr) continue;
    const domain = addr.slice(addr.lastIndexOf("@") + 1).toLowerCase();
    if (BLOCKED_SENDER_DOMAINS.has(domain)) continue;
    return c.trim();
  }
  return null;
}

/** First well-formed reply-to address, or null. */
export function resolveReplyTo(candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (typeof c !== "string") continue;
    const addr = senderAddress(c);
    if (addr) return addr;
  }
  return null;
}

/** Sender env var priority per email kind (first set one wins). */
export const SENDER_ENV: Record<"invoice" | "pod" | "customer" | "auth", string[]> = {
  invoice: ["INVOICE_EMAIL_FROM", "POD_EMAIL_FROM"],
  pod: ["POD_EMAIL_FROM"],
  customer: ["CUSTOMER_EMAIL_FROM", "POD_EMAIL_FROM", "INVOICE_EMAIL_FROM"],
  auth: ["INVITE_EMAIL_FROM", "POD_EMAIL_FROM"],
};

/** Deno wrapper: resolve the sender for `kind` from the function's env. */
export function senderFor(kind: keyof typeof SENDER_ENV): string | null {
  const env = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env;
  return resolveSender(SENDER_ENV[kind].map((k) => env?.get(k)));
}
