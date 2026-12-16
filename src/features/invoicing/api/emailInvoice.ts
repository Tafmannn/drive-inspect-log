/**
 * emailInvoice — generate the invoice PDF, store it in the private
 * org-scoped `invoice-pdfs` bucket, and send the client a branded email
 * with a 30-day signed download link via the send-invoice-email edge
 * function. Mirrors the POD email pipeline (podPdf.ts emailPodPdf), but
 * with no share/mailto fallback: invoicing is an admin-only surface with
 * a confirm dialog in front of it, so a failure is surfaced as an error
 * for the admin to retry rather than silently degrading.
 */
import { supabase } from "@/integrations/supabase/client";
import { generateInvoicePdf, invoicePdfFileName, type InvoiceData } from "@/lib/invoicePdf";

import { issuedPackPath } from "./invoicePackPath";

const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days, matching the email copy

export interface EmailInvoiceInput {
  invoiceId: string;
  invoiceNumber: string;
  orgId: string;
  /** Required only for a legacy/new standalone invoice without a stored PDF. */
  pdfData?: InvoiceData;
  to: string;
  /** Optional copies; validated again by the edge function. */
  cc?: string[];
  bcc?: string[];
  /**
   * Path of the PDF frozen when this invoice was issued. When set, that
   * exact file is emailed and nothing is re-rendered or overwritten.
   */
  storedPdfPath?: string | null;
  /**
   * One ID per confirm-dialog opening. The edge function uses it as a Resend
   * idempotency key so a retried request cannot email the client twice.
   */
  sendAttemptId?: string;
}

export async function emailInvoice({
  invoiceId,
  invoiceNumber,
  orgId,
  pdfData,
  to,
  cc,
  bcc,
  storedPdfPath,
  sendAttemptId,
}: EmailInvoiceInput): Promise<{ recipient: string; pdfPath: string; providerId: string | null }> {
  let path = storedPdfPath || "";
  if (!path) {
    if (!pdfData) throw new Error("Invoice PDF data is required when no stored PDF exists.");
    const blob = await generateInvoicePdf(pdfData);
    path = `${orgId}/${invoicePdfFileName(invoiceNumber)}`;

    const { error: uploadError } = await supabase.storage
      .from("invoice-pdfs")
      .upload(path, blob, { contentType: "application/pdf", upsert: true });
    if (uploadError) {
      throw new Error(`Could not store the invoice PDF: ${uploadError.message}`);
    }

    // Record the frozen copy before sending: the send stamps sent_at, which
    // issues the invoice. Best-effort — a failure here must not block the
    // email, and the copy is still in storage at its deterministic path.
    try {
      await supabase.from("invoices").update({ pdf_url: path }).eq("id", invoiceId);
    } catch {
      /* non-fatal */
    }
  }

  const packPath = issuedPackPath(path, invoiceId);
  if (packPath) {
    const readiness = await supabase.functions.invoke("send-invoice-email", { body: { action: "invoice-pack-capability" } });
    if (readiness.error || readiness.data?.invoicePackVersion !== 1) throw new Error("Invoice pack email delivery is unavailable.");
  }
  const { data: signed, error: signError } = await supabase.storage
    .from("invoice-pdfs")
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (signError || !signed?.signedUrl) {
    throw new Error("Could not create the invoice download link");
  }

  const { data, error } = await supabase.functions.invoke("send-invoice-email", {
    body: {
      to,
      invoiceId,
      downloadUrl: signed.signedUrl,
      ...(cc?.length ? { cc } : {}),
      ...(bcc?.length ? { bcc } : {}),
      ...(packPath ? { expectedPdfPath: path } : {}),
      ...(sendAttemptId ? { sendAttemptId } : {}),
    },
  });
  if (error || !data?.sent) {
    throw new Error(
      error?.message || (data as { error?: string } | null)?.error || "Email failed to send"
    );
  }

  if (packPath && data.packIncluded !== true) throw new Error("Email delivery did not confirm the invoice pack. Check delivery before retrying.");
  return { recipient: to, pdfPath: path, providerId: typeof data.id === "string" ? data.id : null };
}

export interface InvoiceEmailDelivery {
  sentAt: string;
  recipient: string;
  providerId: string | null;
  lastEvent: string | null;
  state: "delivered" | "pending" | "failed" | "unknown";
  hint: string;
}

/**
 * Read-only: what the email provider reports for this invoice's recorded
 * sends, newest first. Separate from (and never changes) the invoice status.
 */
export async function fetchInvoiceEmailDelivery(invoiceId: string): Promise<InvoiceEmailDelivery[]> {
  const { data, error } = await supabase.functions.invoke("send-invoice-email", {
    body: { action: "delivery-status", invoiceId },
  });
  if (error) throw new Error(error.message || "Could not check email delivery");
  return Array.isArray(data?.deliveries) ? (data.deliveries as InvoiceEmailDelivery[]) : [];
}

