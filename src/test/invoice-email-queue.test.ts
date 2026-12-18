import { beforeEach, describe, expect, it, vi } from "vitest";
import { queueDispatchEnabled, queuePackPath, queueProviderOutcome, queueRecipients } from "../../supabase/functions/_shared/invoiceEmailQueue";
import { activeInvoiceEmail, canQueueInvoice, invoiceEmailQueueLabel, invoiceEmailQueueAvailable, enqueueInvoiceEmail, listInvoiceEmailRequests, kickInvoiceEmail, cancelInvoiceEmail } from "@/features/invoicing/api/invoiceEmailQueue";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

describe("durable invoice delivery safety", () => {
  it("deduplicates recipients across To, CC and BCC, without losing intended copies", () => {
    expect(queueRecipients({ to:"A@example.com", cc:["a@example.com","b@example.com"], bcc:["B@example.com","c@example.com"] }))
      .toEqual({ to:"A@example.com", cc:["b@example.com"], bcc:["c@example.com"] });
  });
  it("rejects unvalidated recipients and oversized copy lists", () => {
    expect(queueRecipients({ to:"bad address" })).toBeNull();
    expect(queueRecipients({ to:"a@example.com",cc:["bad"] })).toBeNull();
    expect(queueRecipients({ to:"a@example.com",bcc:Array(11).fill("b@example.com") })).toBeNull();
  });
  it("validates the invoice and organisation encoded in the frozen PDF path", () => {
    const suffix = "pack-v1-invoice/00000000-0000-4000-8000-000000000000/AXENTRA_INV_AX26-1000.pdf";
    expect(queuePackPath("org/"+suffix,"org","invoice")).toBe("org/"+suffix.replace(".pdf",".zip"));
    expect(queuePackPath("other/"+suffix,"org","invoice")).toBeNull();
    expect(queuePackPath("org/"+suffix,"org","other")).toBeNull();
    expect(queuePackPath("org/"+suffix.replace("INV_","CN_"),"org","invoice")).toBeNull();
  });
  it("does not confuse acceptance, rejection or an ambiguous outcome", () => {
    expect(queueProviderOutcome(200,"provider-123",false)).toBe("accepted");
    expect(queueProviderOutcome(200,null,false)).toBe("retry_wait");
    expect(queueProviderOutcome(429,null,false)).toBe("retry_wait");
    expect(queueProviderOutcome(502,null,true)).toBe("retry_wait");
    expect(queueProviderOutcome(409,null,true)).toBe("review_required");
    expect(queueProviderOutcome(422,null,true)).toBe("review_required");
    expect(queueProviderOutcome(422,null,false)).toBe("failed");
  });
  it("requires the explicit switch and a configured worker secret", () => {
    expect(queueDispatchEnabled("true","x".repeat(32))).toBe(true);
    expect(queueDispatchEnabled("false","x".repeat(32))).toBe(false);
    expect(queueDispatchEnabled("true","short")).toBe(false);
  });
  it("prevents a duplicate request during review but permits deliberate resend after acceptance", () => {
    expect(activeInvoiceEmail("review_required")).toBe(true);
    expect(activeInvoiceEmail("awaiting_pack")).toBe(true);
    expect(activeInvoiceEmail("accepted")).toBe(false);
    expect(invoiceEmailQueueLabel.accepted).toBe("Email accepted");
  });
  it("leaves credit notes and self-billed records on their existing pathways", () => {
    const inv = { id:"id",status:"draft",document_type:"invoice" } as InvoiceRecord;
    expect(canQueueInvoice(inv)).toBe(true);
    expect(canQueueInvoice({ ...inv,document_type:"credit_note" })).toBe(false);
    expect(canQueueInvoice({ ...inv,self_billed:true })).toBe(false);
    expect(canQueueInvoice({ ...inv,status:"sent",pdf_url:"legacy.pdf" })).toBe(false);
  });
});

describe("invoice queue transport contract", () => {
  const request = { id: "queue-1", invoice_id: "inv-1", status: "queued", recipient: "client@example.invalid" };
  beforeEach(() => invoke.mockReset());

  it("uses the direct path only for an explicit disabled version or missing endpoint", async () => {
    invoke.mockResolvedValueOnce({ data: { version: 0 }, error: null });
    await expect(invoiceEmailQueueAvailable()).resolves.toBe(false);
    invoke.mockResolvedValueOnce({ data: null, error: { context: { status: 404 } } });
    await expect(invoiceEmailQueueAvailable()).resolves.toBe(false);
    invoke.mockResolvedValueOnce({ data: { version: 1 }, error: null });
    await expect(invoiceEmailQueueAvailable()).resolves.toBe(true);
    expect(invoke).toHaveBeenLastCalledWith("invoice-email-queue", { body: { action: "capability" } });
  });

  it("fails closed for unavailable or unknown queue versions", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { context: { status: 503 } } });
    await expect(invoiceEmailQueueAvailable()).rejects.toThrow("Could not verify email queue availability");
    invoke.mockResolvedValueOnce({ data: { version: 2 }, error: null });
    await expect(invoiceEmailQueueAvailable()).rejects.toThrow("Unrecognised email queue capability");
  });

  it("sends a complete immutable request and returns the confirmed queue record", async () => {
    const input = { orgId: "org-1", invoiceId: "inv-1", attemptId: "attempt-1", to: "client@example.invalid", cc: ["copy@example.invalid"], bcc: [] };
    invoke.mockResolvedValueOnce({ data: { request }, error: null });
    await expect(enqueueInvoiceEmail(input)).resolves.toEqual(request);
    expect(invoke).toHaveBeenCalledWith("invoice-email-queue", { body: { action: "enqueue", ...input } });
  });

  it("reports an uncertain enqueue including a malformed success response", async () => {
    const input = { orgId: "org-1", invoiceId: "inv-1", attemptId: "attempt-1", to: "client@example.invalid" };
    invoke.mockResolvedValueOnce({ data: null, error: { message: "timeout" } });
    await expect(enqueueInvoiceEmail(input)).rejects.toThrow("could not be confirmed");
    invoke.mockResolvedValueOnce({ data: { request: {} }, error: null });
    await expect(enqueueInvoiceEmail(input)).rejects.toThrow("could not be confirmed");
  });

  it("lists only the requested organisation and rejects malformed status results", async () => {
    invoke.mockResolvedValueOnce({ data: { requests: [request] }, error: null });
    await expect(listInvoiceEmailRequests("org-1")).resolves.toEqual([request]);
    expect(invoke).toHaveBeenCalledWith("invoice-email-queue", { body: { action: "list", orgId: "org-1" } });
    invoke.mockResolvedValueOnce({ data: { requests: null }, error: null });
    await expect(listInvoiceEmailRequests("org-1")).rejects.toThrow("Could not read email queue");
  });

  it("kicks and cancels a specific request, refusing an unconfirmed cancellation", async () => {
    invoke.mockResolvedValueOnce({ data: { queued: true }, error: null });
    await expect(kickInvoiceEmail("org-1", "queue-1")).resolves.toBeUndefined();
    expect(invoke).toHaveBeenLastCalledWith("invoice-email-queue", { body: { action: "kick", orgId: "org-1", id: "queue-1" } });
    invoke.mockResolvedValueOnce({ data: { cancelled: true }, error: null });
    await expect(cancelInvoiceEmail("org-1", "queue-1")).resolves.toBeUndefined();
    expect(invoke).toHaveBeenLastCalledWith("invoice-email-queue", { body: { action: "cancel", orgId: "org-1", id: "queue-1" } });
    invoke.mockResolvedValueOnce({ data: { cancelled: false }, error: null });
    await expect(cancelInvoiceEmail("org-1", "queue-1")).rejects.toThrow("could not be cancelled");
  });
});
