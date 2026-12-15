/**
 * useInvoiceActions — everything that can be done to an existing invoice
 * (download, download pack, email, mark sent, record / undo payment,
 * cancel), with the confirm dialogs those actions need.
 *
 * Returned as { actions, busy, dialogs } so one set of dialogs serves both
 * the "invoice created" card and every row of the invoice list.
 */
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PodEmailConfirmDialog, type EmailCopies } from "@/components/PodEmailConfirmDialog";
import { toast } from "@/hooks/use-toast";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { invoicePdfFileName } from "@/lib/invoicePdf";
import type { InvoiceRecord } from "./useInvoices";
import { buildInvoiceDocument, type OrgInvoiceSettings } from "../api/invoiceDocument";
import { emailInvoice, fetchInvoiceEmailDelivery } from "../api/emailInvoice";
import { newSendAttemptId } from "@/lib/sendAttemptId";
import { deferInvoiceCorrection } from "../api/invoiceCorrectionRequests";
import {
  cancelInvoice,
  getInvoicePdf,
  markInvoicePaid,
  markInvoiceSent,
  markInvoiceUnpaid,
  PAYMENT_METHODS,
} from "../api/invoiceLifecycle";
import { buildInvoicePack, downloadBlob } from "../api/receiptExport";
import { buildCompleteInvoiceDelivery, markPreparedInvoiceSent } from "../api/invoiceDelivery";
import { preparePackOnce, usePackState } from "../api/packPreparation";

export type InvoiceActionKind = "pdf" | "pack" | "email" | "delivery" | "sent" | "paid" | "unpaid" | "cancel";

export interface InvoiceActions {
  downloadPdf: (inv: InvoiceRecord) => void;
  downloadPack: (inv: InvoiceRecord) => void;
  email: (inv: InvoiceRecord) => void;
  /** Read-only: show what the email provider reports for this invoice's sends. */
  checkDelivery: (inv: InvoiceRecord) => void;
  markSent: (inv: InvoiceRecord) => void;
  recordPayment: (inv: InvoiceRecord) => void;
  undoPayment: (inv: InvoiceRecord) => void;
  cancel: (inv: InvoiceRecord, initialReason?: string) => void;
}

function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function message(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong.";
}

export function useInvoiceActions(
  settings: (OrgInvoiceSettings & { orgId: string }) | null | undefined,
  opts: { onChanged?: (invoiceId: string) => void } = {},
): {
  actions: InvoiceActions;
  /** `${invoiceId}:${kind}` of the action in flight, or null. */
  busy: string | null;
  isBusy: (inv: InvoiceRecord, kind?: InvoiceActionKind) => boolean;
  dialogs: ReactNode;
} {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [emailTarget, setEmailTarget] = useState<InvoiceRecord | null>(null);
  const [sendAttemptId, setSendAttemptId] = useState("");
  const [sendProgress, setSendProgress] = useState<string | null>(null);
  // A pack may already be building in the background (started at creation): show its progress.
  const emailPack = usePackState(emailTarget?.id);
  const [payTarget, setPayTarget] = useState<InvoiceRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<InvoiceRecord | null>(null);

  const [paidAt, setPaidAt] = useState(todayIso());
  const [method, setMethod] = useState<string>(PAYMENT_METHODS[0].value);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [authoriseCredit, setAuthoriseCredit] = useState(false);

  const refresh = (invoiceId: string) => {
    // Cancelling releases jobs and expenses, so the prep lists refresh too.
    invalidateForEvent(queryClient, "invoice_created");
    opts.onChanged?.(invoiceId);
  };

  const run = async (inv: InvoiceRecord, kind: InvoiceActionKind, fn: () => Promise<void>, failTitle: string) => {
    setBusy(`${inv.id}:${kind}`);
    try {
      await fn();
    } catch (err) {
      toast({ title: failTitle, description: message(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const actions: InvoiceActions = {
    downloadPdf: (inv) => {
      void run(inv, "pdf", async () => {
        downloadBlob(await getInvoicePdf(inv, settings), invoicePdfFileName(inv.invoice_number));
        toast({ title: "Invoice PDF downloaded", description: inv.invoice_number });
      }, "Download failed");
    },

    downloadPack: (inv) => {
      void run(inv, "pack", async () => {
        const pack = inv.status === "draft" && inv.document_type !== "credit_note"
          ? await buildCompleteInvoiceDelivery(inv, settings)
          : await buildInvoicePack(inv, settings);
        downloadBlob(pack.blob, pack.fileName);
        if (pack.failed.length > 0) {
          toast({
            title: `Pack downloaded — ${pack.failed.length} receipt${pack.failed.length === 1 ? "" : "s"} missing`,
            description: pack.failed.slice(0, 4).join(", "),
            variant: "destructive",
          });
        } else {
          toast({
            title: "Invoice pack downloaded",
            description: `PDF + ${pack.succeeded} receipt file${pack.succeeded === 1 ? "" : "s"}`,
          });
        }
      }, "Pack download failed");
    },

    email: (inv) => {
      // New attempt per dialog opening: retries inside it are de-duplicated,
      // a deliberate re-send later is not.
      setSendAttemptId(newSendAttemptId());
      setEmailTarget(inv);
    },

    checkDelivery: (inv) => {
      void run(inv, "delivery", async () => {
        const deliveries = await fetchInvoiceEmailDelivery(inv.id);
        const latest = deliveries[0];
        if (!latest) {
          toast({
            title: "No email delivery recorded",
            description: `No emails for ${inv.invoice_number} have been recorded since delivery tracking was added.`,
          });
          return;
        }
        const label = { delivered: "Delivered", pending: "Not yet confirmed", failed: "Delivery failed", unknown: "Status unavailable" }[latest.state];
        toast({
          title: `${inv.invoice_number}: ${label}`,
          description: `Last sent to ${latest.recipient}${latest.lastEvent ? ` (${latest.lastEvent})` : ""}. ${latest.hint}`,
          ...(latest.state === "failed" ? { variant: "destructive" as const } : {}),
        });
      }, "Could not check email delivery");
    },

    markSent: (inv) => {
      void run(inv, "sent", async () => {
        if (!settings) throw new Error("Organisation settings are still loading. Try again in a moment.");
        if (inv.document_type === "credit_note") await markInvoiceSent(inv, settings.orgId, settings);
        else await markPreparedInvoiceSent(inv, settings.orgId, settings, preparePackOnce);
        refresh(inv.id);
        toast({
          title: "Marked as sent",
          description: `${inv.invoice_number} is now issued and locked.`,
        });
      }, "Could not mark as sent");
    },

    recordPayment: (inv) => {
      setPaidAt(todayIso());
      setMethod(PAYMENT_METHODS[0].value);
      setReference("");
      setPayTarget(inv);
    },

    undoPayment: (inv) => {
      void run(inv, "unpaid", async () => {
        await markInvoiceUnpaid(inv.id);
        refresh(inv.id);
        toast({ title: "Payment removed", description: `${inv.invoice_number} is back to sent.` });
      }, "Could not undo the payment");
    },

    cancel: (inv, initialReason) => {
      setReason(initialReason ?? "");
      setAuthoriseCredit(false);
      setCancelTarget(inv);
    },
  };

  const confirmEmail = async (to: string, copies?: EmailCopies) => {
    const inv = emailTarget;
    if (!inv) return;
    await run(inv, "email", async () => {
      if (!settings) throw new Error("Organisation settings are still loading. Try again in a moment.");
      // Once issued, the stored PDF is what gets emailed — never a re-render.
      const storedPdfPath = inv.status === "draft" && inv.document_type !== "credit_note"
        ? await preparePackOnce(inv, settings.orgId, settings)
        : inv.status !== "draft" ? inv.pdf_url : null;
      setSendProgress("Sending the email…");
      const pdfData = storedPdfPath ? undefined : await buildInvoiceDocument(inv, { settings, withReceipts: true });
      const { recipient } = await emailInvoice({
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        orgId: settings.orgId,
        pdfData,
        to,
        cc: copies?.cc,
        bcc: copies?.bcc,
        storedPdfPath,
        sendAttemptId,
      });
      setEmailTarget(null);
      refresh(inv.id);
      const copyCount = (copies?.cc.length ?? 0) + (copies?.bcc.length ?? 0);
      toast({
        title: "Invoice email accepted",
        description: `${inv.invoice_number} accepted for delivery to ${recipient}${copyCount ? ` (+${copyCount} cop${copyCount === 1 ? "y" : "ies"})` : ""}. Use "Check email delivery" to confirm it arrived.`,
      });
    }, "Invoice email failed");
    setSendProgress(null);
  };

  const confirmPayment = async () => {
    const inv = payTarget;
    if (!inv) return;
    await run(inv, "paid", async () => {
      await markInvoicePaid(inv.id, { paidAt, method, reference });
      setPayTarget(null);
      refresh(inv.id);
      toast({ title: "Payment recorded", description: `${inv.invoice_number} marked as paid.` });
    }, "Could not record the payment");
  };

  const confirmCancel = async () => {
    const inv = cancelTarget;
    if (!inv || (inv.status !== "draft" && !authoriseCredit)) return;
    await run(inv, "cancel", async () => {
      const creditNoteId = await cancelInvoice(inv.id, reason, inv.status !== "draft" && authoriseCredit, inv.status ?? undefined, inv.total ?? undefined);
      setCancelTarget(null);
      refresh(inv.id);
      toast({
        title: creditNoteId ? "Invoice cancelled — credit note raised" : "Draft invoice cancelled",
        description: `${inv.invoice_number}: its jobs and expenses can be invoiced again.`,
      });
    }, "Could not cancel the invoice");
  };

  const deferCancel = async () => {
    const inv = cancelTarget;
    if (!inv || inv.status === "draft" || !reason.trim()) return;
    await run(inv, "cancel", async () => {
      await deferInvoiceCorrection({ invoiceId: inv.id, reason: reason.trim() });
      setCancelTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["invoicing", "corrections"] });
      toast({ title: "Correction saved for review", description: "The original invoice and balances are unchanged." });
    }, "Could not save correction");
  };

  const emailing = !!emailTarget && busy === `${emailTarget.id}:email`;
  const paying = !!payTarget && busy === `${payTarget.id}:paid`;
  const cancelling = !!cancelTarget && busy === `${cancelTarget.id}:cancel`;
  const cancelIssued = !!cancelTarget && cancelTarget.status !== "draft";

  const dialogs = (
    <>
      <PodEmailConfirmDialog
        open={!!emailTarget}
        onOpenChange={(open) => {
          if (!open && !emailing) setEmailTarget(null);
        }}
        defaultEmail={emailTarget?.client_email ?? ""}
        documentLabel={`Invoice ${emailTarget?.invoice_number ?? ""}`}
        sending={emailing}
        allowCopies
        sendingNote={`${(emailPack?.state === "building" ? emailPack.message : sendProgress) ?? "Preparing the invoice pack…"} This can take a minute — keep this screen open.`}
        onConfirm={confirmEmail}
      />

      <Dialog open={!!payTarget} onOpenChange={(open) => { if (!open && !paying) setPayTarget(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record payment</DialogTitle>
            <DialogDescription>
              {payTarget?.invoice_number} · £{Number(payTarget?.total ?? 0).toFixed(2)}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="invoice-paid-at">Date received</Label>
              <Input
                id="invoice-paid-at"
                type="date"
                value={paidAt}
                max={todayIso()}
                onChange={(e) => setPaidAt(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-payment-method">Method</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger id="invoice-payment-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invoice-payment-ref">Reference (optional)</Label>
              <Input
                id="invoice-payment-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="As shown on your bank statement"
                maxLength={120}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayTarget(null)} disabled={paying}>
              Back
            </Button>
            <Button onClick={() => void confirmPayment()} disabled={paying || !paidAt}>
              {paying && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Record payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancelTarget} onOpenChange={(open) => { if (!open && !cancelling) setCancelTarget(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel invoice {cancelTarget?.invoice_number}</DialogTitle>
            <DialogDescription>
              {cancelIssued
                ? "If you authorise this correction, the issued invoice is cancelled with a credit note for the full amount. Both stay on record. Sending the credit note is a separate action."
                : "This draft was never issued, so it is cancelled without a credit note. Its number is not reused."}{" "}
              Its jobs and expenses become available to invoice again. This cannot be undone.
              {cancelTarget?.status === "paid" && " The invoice is marked as paid — refund the client separately."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="invoice-cancel-reason">Reason</Label>
            <Textarea
              id="invoice-cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Wrong PO number"
              rows={3}
              maxLength={300}
            />
          </div>
          {cancelIssued && cancelTarget?.total != null && (
            <p className="text-sm font-medium">Full credit amount: £{Number(cancelTarget.total).toFixed(2)}</p>
          )}
          {cancelIssued && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={authoriseCredit} disabled={cancelling}
                onChange={(e) => setAuthoriseCredit(e.target.checked)} />
              <span>I authorise creation of a full credit note for this invoice.</span>
            </label>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTarget(null)} disabled={cancelling}>
              Keep invoice
            </Button>
            {cancelIssued && <Button variant="outline" disabled={cancelling || !reason.trim()} onClick={() => void deferCancel()}>Review later</Button>}
            <Button variant="destructive" onClick={() => void confirmCancel()} disabled={cancelling || !reason.trim() || (cancelIssued && !authoriseCredit)}>
              {cancelling && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {cancelIssued ? "Cancel and raise credit note" : "Cancel draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  return {
    actions,
    busy,
    isBusy: (inv, kind) => (kind ? busy === `${inv.id}:${kind}` : !!busy && busy.startsWith(`${inv.id}:`)),
    dialogs,
  };
}
