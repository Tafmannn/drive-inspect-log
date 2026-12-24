import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Download, Loader2, MessageSquare, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { invoiceRecordToPdfData } from "@/features/invoicing/hooks/useInvoices";
import { usePortalContext, usePortalInvoice, usePortalJobs, type PortalInvoiceDetail } from "../api";
import { PortalInvoiceBadge } from "../components/PortalInvoiceBadge";
import { supabase } from "@/integrations/supabase/client";
import { fmtDate, fmtGbp } from "../lib/format";
import { daysBetween, invoicePaymentLabel, invoicePaymentState, localDay } from "../lib/invoiceStatus";
import { askAboutInvoiceMailto } from "../lib/contact";
import { usePortalTitle } from "../lib/usePortalTitle";
import { cn } from "@/lib/utils";
import { issuedPackPath } from "@/features/invoicing/api/invoicePackPath";

/**
 * Fallback for invoices issued before PDFs were stored: the same mapper the
 * operator's own "Download PDF" uses, fed from the same stored invoice row.
 * (Invoices issued since are served as the exact stored file — see
 * handleDownload — which also carries the receipt copies.)
 */
function toPdfData(inv: PortalInvoiceDetail) {
  const base = invoiceRecordToPdfData({
    id: inv.id,
    invoice_number: inv.invoice_number,
    client_name: inv.client_name,
    client_company: inv.client_company,
    client_email: inv.client_email,
    client_address: inv.client_address,
    issue_date: inv.issue_date,
    due_date: inv.due_date,
    payment_terms: inv.payment_terms,
    line_items: inv.line_items,
    subtotal: inv.subtotal,
    vat_rate: inv.vat_rate,
    vat_amount: inv.vat_amount,
    total: inv.total,
    notes: inv.notes,
    status: inv.status ?? null,
    created_at: inv.issue_date ?? inv.sent_at,
    client_ref: inv.client_ref ?? null,
    vat_registered: inv.vat_registered ?? null,
    document_type: inv.document_type ?? null,
  });
  return {
    ...base,
    brand: { name: inv.operator.name, logoUrl: inv.operator.logo_url },
    business: {
      name: inv.operator.legal_name || inv.operator.name,
      address: inv.operator.registered_address,
      companyNumber: inv.operator.company_number,
      vatNumber: inv.vat_registered ? inv.operator.vat_number : null,
    },
    bank: {
      bankName: inv.operator.bank_name,
      accountName: inv.operator.bank_account_name,
      sortCode: inv.operator.bank_sort_code,
      accountNumber: inv.operator.bank_account_number,
    },
    ...(inv.operator.late_payment_notice !== false ? { latePaymentNotice: true } : {}),
  };
}

function overdueDays(due: string | null): string {
  const n = due ? daysBetween(due.slice(0, 10), localDay(new Date())) : 0;
  return `${n} day${n === 1 ? "" : "s"}`;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function PortalInvoiceDetailPage() {
  const { invoiceId } = useParams<{ invoiceId: string }>();
  const { data: inv, isLoading, error } = usePortalInvoice(invoiceId);
  const [downloading, setDownloading] = useState(false);
  const [downloadingPack, setDownloadingPack] = useState(false);
  const { data: ctx } = usePortalContext();
  const { data: jobs } = usePortalJobs();
  usePortalTitle(inv?.invoice_number, "Invoices", ctx?.operator.name);

  if (isLoading) {
    return <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  }
  if (error || !inv) {
    return (
      <div className="py-12 text-center space-y-3">
        <p className="text-sm font-medium">This invoice couldn't be found.</p>
        <Button variant="outline" asChild><Link to="/portal/invoices">Back to invoices</Link></Button>
      </div>
    );
  }

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const { downloadInvoicePdf, invoicePdfFileName } = await import("@/lib/invoicePdf");
      // The file frozen when the invoice was issued, when there is one.
      if (inv.pdf_path) {
        const { data, error: dlError } = await supabase.storage.from("invoice-pdfs").download(inv.pdf_path);
        if (!dlError && data) {
          saveBlob(data, invoicePdfFileName(inv.invoice_number));
          return;
        }
      }
      if (issuedPackPath(inv.pdf_path, inv.id)) throw new Error("Original invoice PDF unavailable.");
      await downloadInvoicePdf(toPdfData(inv));
    } catch {
      toast({ title: "Download failed", description: "Please try again.", variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  };

  const hasPack = !!issuedPackPath(inv.pdf_path, inv.id);
  const handlePackDownload = async () => {
    setDownloadingPack(true);
    try {
      const { data, error } = await supabase.functions.invoke("portal-evidence", { body: { action: "invoice-pack", invoiceId: inv.id } });
      if (error || typeof data?.url !== "string") throw new Error("Pack unavailable");
      const response = await fetch(data.url);
      if (!response.ok) throw new Error("Pack download failed");
      const blob = await response.blob();
      if (!blob.size) throw new Error("Empty pack");
      const { invoicePdfFileName } = await import("@/lib/invoicePdf");
      saveBlob(blob, invoicePdfFileName(inv.invoice_number).replace(/\.pdf$/, ".zip"));
    } catch {
      toast({ title: "Pack download failed", description: "Please retry or contact your operator.", variant: "destructive" });
    } finally {
      setDownloadingPack(false);
    }
  };
  const isCredit = inv.document_type === "credit_note";
  const payState = invoicePaymentState(inv);
  const askHref = ctx ? askAboutInvoiceMailto(ctx, inv.invoice_number) : null;
  // The move this invoice is for, when it names one the client can see.
  const linkedJob = inv.job_ref ? (jobs ?? []).find((j) => j.job_ref === inv.job_ref) : undefined;
  const banner =
    payState === "paid"
      ? { icon: CheckCircle2, tone: "border-success/30 bg-success/10 text-success", text: `Paid${inv.paid_at ? ` on ${fmtDate(inv.paid_at)}` : ""}. Thank you.` }
      : payState === "overdue"
        ? { icon: AlertTriangle, tone: "border-destructive/30 bg-destructive/10 text-destructive", text: `This invoice is ${overdueDays(inv.due_date)} overdue: ${fmtGbp(inv.total)} was due on ${fmtDate(inv.due_date)}.` }
        : payState === "due_today"
          ? { icon: Clock, tone: "border-warning/40 bg-warning/10 text-foreground", text: `${fmtGbp(inv.total)} is due today.` }
          : payState === "due"
            ? { icon: Clock, tone: "border-border bg-muted/50 text-foreground", text: `${fmtGbp(inv.total)} due by ${fmtDate(inv.due_date)} (${invoicePaymentLabel(inv).toLowerCase()}).` }
            : null;

  return (
    <div className="space-y-4">
      {inv.status === "cancelled" && (
        <p className="rounded-md border border-border bg-muted/50 p-3 text-sm">
          This invoice has been cancelled and is not payable. A credit note has been issued for it.
        </p>
      )}
      {isCredit && !!inv.credits_invoice_number && (
        <p className="rounded-md border border-border bg-muted/50 p-3 text-sm">
          This credit note cancels invoice <span className="font-mono">{inv.credits_invoice_number}</span>.
        </p>
      )}
      {banner && (
        <p className={cn("flex items-start gap-2 rounded-md border p-3 text-sm font-medium", banner.tone)}>
          <banner.icon className="w-4 h-4 shrink-0 mt-0.5" /> {banner.text}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/portal/invoices"><ArrowLeft className="w-4 h-4 mr-1" /> All invoices</Link>
        </Button>
        <div className="flex flex-wrap gap-2">
          {linkedJob && (
            <Button variant="outline" size="sm" asChild>
              <Link to={`/portal/jobs/${linkedJob.id}`}><Truck className="w-4 h-4 mr-1.5" /> View move</Link>
            </Button>
          )}
          {askHref && (
            <Button variant="outline" size="sm" asChild>
              <a href={askHref}><MessageSquare className="w-4 h-4 mr-1.5" /> Ask about this invoice</a>
            </Button>
          )}
          {hasPack && <Button size="sm" variant="outline" onClick={handlePackDownload} disabled={downloadingPack}>
            {downloadingPack ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Download className="w-4 h-4 mr-1.5" />}
            Download invoice pack
          </Button>}
          <Button size="sm" onClick={handleDownload} disabled={downloading}>
            {downloading ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Download className="w-4 h-4 mr-1.5" />}
            Download PDF
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-4 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:justify-between gap-3">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">
                {isCredit ? "Credit note" : "Invoice"}
              </p>
              <h1 className="text-xl font-semibold font-mono flex flex-wrap items-center gap-2">
                {inv.invoice_number}
                <PortalInvoiceBadge invoice={inv} />
              </h1>
              <p className="text-sm text-muted-foreground">
                Issued {fmtDate(inv.issue_date)}{inv.due_date ? ` · Due ${fmtDate(inv.due_date)}` : ""}
              </p>
              {!!inv.payment_terms && !isCredit && <p className="text-xs text-muted-foreground">Terms: {inv.payment_terms}</p>}
              {!!inv.client_ref && <p className="text-xs text-muted-foreground">Your ref: {inv.client_ref}</p>}
            </div>
            <div className="sm:text-right text-sm">
              <p className="font-medium">{inv.operator.legal_name || inv.operator.name}</p>
              {inv.operator.registered_address && (
                <p className="text-xs text-muted-foreground whitespace-pre-line">{inv.operator.registered_address}</p>
              )}
              {!!inv.operator.vat_number && inv.vat_registered !== false && (
                <p className="text-xs text-muted-foreground">VAT {inv.operator.vat_number}</p>
              )}
              {inv.operator.company_number && <p className="text-xs text-muted-foreground">Company {inv.operator.company_number}</p>}
            </div>
          </div>

          <div className="text-sm">
            <p className="text-xs text-muted-foreground uppercase tracking-wide">Billed to</p>
            <p className="font-medium">{inv.client_company || inv.client_name}</p>
            {inv.client_company && inv.client_name && inv.client_name !== inv.client_company && (
              <p className="text-muted-foreground">{inv.client_name}</p>
            )}
            {inv.client_address && <p className="text-muted-foreground whitespace-pre-line">{inv.client_address}</p>}
            {(inv.job_ref || inv.vehicle_reg) && (
              <p className="text-xs text-muted-foreground mt-1">
                {[inv.job_ref && `Ref ${inv.job_ref}`, inv.vehicle_reg].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>

          {inv.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="text-left font-medium py-2">Description</th>
                    <th className="text-right font-medium py-2 w-14">Qty</th>
                    <th className="text-right font-medium py-2 w-24">Unit</th>
                    <th className="text-right font-medium py-2 w-24">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {inv.items.map((it, i) => (
                    <tr key={i} className="border-b border-border/60">
                      <td className="py-2 pr-2">{it.description}</td>
                      <td className="py-2 text-right tabular-nums">{it.quantity}</td>
                      <td className="py-2 text-right tabular-nums">{fmtGbp(it.unit_price)}</td>
                      <td className="py-2 text-right tabular-nums">{fmtGbp(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <dl className="ml-auto w-full sm:w-64 space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="tabular-nums">{fmtGbp(inv.subtotal)}</dd></div>
            {inv.vat_registered !== false && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">VAT{inv.vat_rate != null ? ` (${inv.vat_rate}%)` : ""}</dt>
                <dd className="tabular-nums">{fmtGbp(inv.vat_amount)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-1 font-semibold">
              <dt>Total</dt><dd className="tabular-nums">{fmtGbp(inv.total)}</dd>
            </div>
          </dl>

          {inv.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap border-t border-border pt-3">{inv.notes}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
