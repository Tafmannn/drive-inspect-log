// Pure guards shared by the worker and tests.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function queueRecipients(body: Record<string, unknown>) {
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!EMAIL.test(to) || to.length > 254) return null;
  const seen = new Set([to.toLowerCase()]);
  const copies = (input: unknown) => {
    if (input == null) return [];
    if (!Array.isArray(input) || input.length > 10) return null;
    const result: string[] = [];
    for (const el of input) {
      if (typeof el !== "string" || el.trim().length > 254 || !EMAIL.test(el.trim())) return null;
      const address = el.trim();
      if (!seen.has(address.toLowerCase())) {
        seen.add(address.toLowerCase());
        result.push(address);
      }
    }
    return result;
  };
  const cc = copies(body.cc);
  const bcc = copies(body.bcc);
  return cc && bcc ? { to, cc, bcc } : null;
}
export function queuePackPath(path: unknown, org: string, invoice: string): string | null {
  if (typeof path !== "string") return null;
  const p = path.split("/");
  return p.length === 4 && p[0] === org && p[1] === `pack-v1-${invoice}` &&
    /^[0-9a-f-]{36}$/i.test(p[2]) && /^AXENTRA_INV_[A-Za-z0-9_-]+\.pdf$/.test(p[3])
    ? path.replace(/\.pdf$/, ".zip") : null;
}
export function queueProviderOutcome(status: number, providerId: unknown, previousPossibleSend: boolean) {
  if (status >= 200 && status < 300 && typeof providerId === "string" && providerId) return "accepted";
  // Any unconfirmed earlier dispatch makes later rejection ambiguous. Never
  // unlock and allow a fresh send on the basis of that rejection alone.
  if (status === 409) return "review_required";
  if (status === 429 || status === 408 || status >= 500 || status < 200 || status < 300) return "retry_wait";
  return previousPossibleSend ? "review_required" : "failed";
}
export function queueDispatchEnabled(flag: string | undefined, secret: string | undefined) {
  return flag === "true" && !!secret && secret.length >= 32;
}

/** Reject malformed requests before they reach worker or user actions. */
export async function readQueueRequest(req: Pick<Request, "json">): Promise<Record<string, unknown> | null> {
  const value: unknown = await req.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
