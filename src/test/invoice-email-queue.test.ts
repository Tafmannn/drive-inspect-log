import { describe, expect, it } from "vitest";
import { queueDispatchEnabled, queuePackPath, queueProviderOutcome, queueRecipients } from "../../supabase/functions/_shared/invoiceEmailQueue";
import { activeInvoiceEmail, canQueueInvoice, invoiceEmailQueueLabel } from "@/features/invoicing/api/invoiceEmailQueue";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";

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
