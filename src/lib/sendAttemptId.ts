/** A fresh ID for one email send attempt (used as an idempotency key server-side). */
export function newSendAttemptId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Older browsers without randomUUID still have getRandomValues.
  const bytes = new Uint8Array(16);
  c?.getRandomValues?.(bytes);
  return `${Date.now().toString(36)}-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
