// Invoice email delivery helpers. Pure and Deno-free so vitest can import it
// (src/test/invoice-email-delivery.test.ts). Delivery status is reported
// separately from — and never changes — an invoice's financial status.

/**
 * Resend Idempotency-Key for one send attempt. The UI creates a fresh
 * attempt ID each time the confirm dialog opens, so an automatic or
 * double-submitted retry of the same attempt is de-duplicated by Resend
 * (24h window) while a deliberate re-send (new dialog) still goes out.
 * Returns null when no usable attempt ID was supplied (older clients).
 */
export function invoiceEmailIdempotencyKey(invoiceId: string, attemptId: unknown): string | null {
  if (typeof attemptId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(attemptId)) return null;
  return `invoice-email/${invoiceId}/${attemptId}`;
}

export interface DeliveryRecord {
  sentAt: string;
  recipient: string;
  providerId: string | null;
  /** Resend `last_event` (sent, delivered, bounced, complained, ...), null if unknown. */
  lastEvent: string | null;
}

export type DeliveryState = "delivered" | "pending" | "failed" | "unknown";

/** Map a Resend last_event to an admin-facing state and hint. */
export function deliveryState(lastEvent: string | null): { state: DeliveryState; hint: string } {
  switch (lastEvent) {
    case "delivered":
    case "opened":
    case "clicked":
      return { state: "delivered", hint: "Accepted by the recipient's mail server. This does not guarantee inbox (not spam) placement." };
    case "sent":
    case "queued":
    case "scheduled":
    case "delivery_delayed":
      return { state: "pending", hint: "Accepted by the email service; delivery not yet confirmed." };
    case "bounced":
      return { state: "failed", hint: "Bounced — the address is likely wrong or no longer exists. Check the spelling with the client, then send again." };
    case "complained":
      return { state: "failed", hint: "The recipient marked this email as spam." };
    case "failed":
    case "canceled":
      return { state: "failed", hint: "The email service could not send this message." };
    case "suppressed":
      return { state: "failed", hint: "Not sent: this address previously bounced or complained. Confirm the correct address with the client." };
    default:
      return { state: "unknown", hint: "Delivery status is not available for this send." };
  }
}

export function summariseDeliveries(records: DeliveryRecord[]) {
  return records.map((r) => ({ ...r, ...deliveryState(r.lastEvent) }));
}
