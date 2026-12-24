import { describe, expect, it } from "vitest";
import { deliveryState, invoiceEmailIdempotencyKey, summariseDeliveries } from "../../supabase/functions/_shared/invoiceDelivery";
import { renderInvoiceEmailText } from "../../supabase/functions/_shared/invoiceEmail";

describe("invoice email delivery visibility", () => {
  it("builds an idempotency key only from a well-formed attempt id", () => {
    expect(invoiceEmailIdempotencyKey("inv-1", "3f0e6c1a-8d1b-4c5e-9d1a-2b3c4d5e6f70"))
      .toBe("invoice-email/inv-1/3f0e6c1a-8d1b-4c5e-9d1a-2b3c4d5e6f70");
    expect(invoiceEmailIdempotencyKey("inv-1", undefined)).toBeNull();
    expect(invoiceEmailIdempotencyKey("inv-1", "short")).toBeNull();
    expect(invoiceEmailIdempotencyKey("inv-1", "bad key/with spaces")).toBeNull();
  });

  it("distinguishes provider acceptance from delivery and failure", () => {
    expect(deliveryState("sent").state).toBe("pending");
    expect(deliveryState("delivered").state).toBe("delivered");
    expect(deliveryState("delivered").hint).toMatch(/does not guarantee inbox/i);
    expect(deliveryState("bounced").state).toBe("failed");
    expect(deliveryState("bounced").hint).toMatch(/address/i);
    expect(deliveryState("suppressed").state).toBe("failed");
    expect(deliveryState("complained").state).toBe("failed");
    expect(deliveryState(null).state).toBe("unknown");
  });

  it("keeps records in order and adds state", () => {
    const out = summariseDeliveries([
      { sentAt: "2026-11-30T11:57:44Z", recipient: "a@example.com", providerId: "x", lastEvent: "delivered" },
      { sentAt: "2026-11-30T11:26:57Z", recipient: "b@example.com", providerId: "y", lastEvent: "bounced" },
    ]);
    expect(out.map((r) => r.state)).toEqual(["delivered", "failed"]);
  });
});

describe("invoice plain-text alternative", () => {
  const base = {
    invoiceNumber: "AX26-1011", clientName: "Revillo Automotive ", total: 1290.85, issueDate: "2026-11-27",
    dueDate: "2026-12-04", downloadHref: "https://x.supabase.co/a.pdf?token=t&amp;download=", packHref: "https://x.supabase.co/a.zip?token=t&amp;download=",
  };
  it("carries the same facts and raw (unescaped) links", () => {
    const t = renderInvoiceEmailText(base);
    expect(t).toContain("Dear Revillo Automotive,");
    expect(t).toContain("Amount due: £1290.85");
    expect(t).toContain("Due date: 4 December 2026");
    expect(t).toContain("https://x.supabase.co/a.pdf?token=t&download=");
    expect(t).toContain("https://x.supabase.co/a.zip?token=t&download=");
    expect(t).not.toContain("&amp;");
    expect(t).not.toMatch(/<[a-z]/i);
  });
  it("words credit notes as credits with no due date", () => {
    const t = renderInvoiceEmailText({ ...base, documentType: "credit_note", total: -50 });
    expect(t).toContain("Total credit: £50.00");
    expect(t).not.toContain("Due date");
    expect(t).toContain("No payment is requested");
  });
});
