import { supabase } from "@/integrations/supabase/client";
import type { InvoiceRecord } from "../hooks/useInvoices";
import { issuedPackPath } from "./invoicePackPath";

export type InvoiceEmailQueueState = "awaiting_pack" | "queued" | "sending" | "retry_wait" | "accepted" | "failed" | "review_required" | "cancelled";
export interface InvoiceEmailRequest {
  id: string;
  invoice_id: string;
  status: InvoiceEmailQueueState;
  recipient: string;
  error_code: string | null;
  created_at: string;
  updated_at: string;
}
export const activeInvoiceEmail = (state?: InvoiceEmailQueueState) =>
  state === "awaiting_pack" || state === "queued" || state === "sending" || state === "retry_wait" || state === "review_required";
export const invoiceEmailQueueLabel: Record<InvoiceEmailQueueState, string> = {
  awaiting_pack: "Preparing email pack",
  queued: "Email queued",
  sending: "Sending email",
  retry_wait: "Email retry scheduled",
  accepted: "Email accepted",
  failed: "Email failed",
  review_required: "Email needs review",
  cancelled: "Email request cancelled",
};
export const canQueueInvoice = (inv: InvoiceRecord) => !inv.self_billed && inv.document_type !== "credit_note" &&
  (inv.status === "draft" || !!issuedPackPath(inv.pdf_url, inv.id));

/** Fall back only when the endpoint has not yet been deployed or explicitly
 * advertises version zero. Never fall back after an uncertain enqueue. */
export async function invoiceEmailQueueAvailable(): Promise<boolean> {
  if (!supabase.functions?.invoke) return false;
  const { data,error } = await supabase.functions.invoke("invoice-email-queue",{ body:{ action:"capability" } });
  if (error) {
    const status = (error as { context?: Response }).context?.status;
    if (status === 404) return false;
    throw new Error("Could not verify email queue availability. Please retry.");
  }
  if (data?.version === 0) return false;
  if (data?.version !== 1) throw new Error("Unrecognised email queue capability.");
  return true;
}
async function invokeQueue(body: Record<string, unknown>) {
  const { data,error } = await supabase.functions.invoke("invoice-email-queue",{ body });
  if (error) throw new Error("Email request could not be confirmed. Check its queue status before trying again.");
  return data;
}
export async function enqueueInvoiceEmail(input: { orgId:string; invoiceId:string; attemptId:string; to:string; cc?:string[]; bcc?:string[] }): Promise<InvoiceEmailRequest> {
  const data = await invokeQueue({ action:"enqueue", ...input });
  if (!data?.request?.id) throw new Error("Email request could not be confirmed. Check its queue status before trying again.");
  return data.request;
}
export async function listInvoiceEmailRequests(orgId:string): Promise<InvoiceEmailRequest[]> {
  const data = await invokeQueue({ action:"list", orgId });
  if (!Array.isArray(data?.requests)) throw new Error("Could not read email queue.");
  return data.requests;
}
export async function kickInvoiceEmail(orgId:string,id:string) {
  await invokeQueue({ action:"kick",orgId,id });
}
export async function cancelInvoiceEmail(orgId:string,id:string) {
  const data = await invokeQueue({ action:"cancel",orgId,id });
  if (!data?.cancelled) throw new Error("Email has already started sending or could not be cancelled.");
}
