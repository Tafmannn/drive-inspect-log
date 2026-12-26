/** Recording a self-billing client's own paid invoice: the form, its checks and the save. */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { invalidateForEvent } from "@/lib/mutationEvents";
import type { Client } from "@/lib/clientApi";
import type { EligibleJob } from "./useInvoicePrepData";
import { recordSelfBilledInvoice, validateSelfBill } from "../api/selfBilledInvoice";

function gbp(n: number): string {
  return `£${n.toFixed(2)}`;
}

export function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Our expected amount for a job: the approved Abort fee for an abort, else the agreed price. */
export function expectedAmount(job: Pick<EligibleJob, "status" | "abort_fee" | "total_price">): number | null {
  const v = job.status === "aborted" ? job.abort_fee : job.total_price;
  return v != null && Number(v) > 0 ? Number(v) : null;
}

export interface RecordSelfBillProps {
  client: Client;
  jobs: EligibleJob[];
  orgId: string;
  onRecorded: (invoiceNumber: string) => void;
}

export function useRecordSelfBill({ client, jobs, orgId, onRecorded }: RecordSelfBillProps) {
  const queryClient = useQueryClient();
  const clientLabel = (client.company || client.name).trim();
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso());
  const [paidAt, setPaidAt] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  // New jobs ticked start at our price; amounts already typed are kept.
  useEffect(() => {
    setAmounts((prev) => {
      const next: Record<string, string> = {};
      for (const j of jobs) next[j.id] = prev[j.id] ?? (expectedAmount(j)?.toFixed(2) ?? "");
      return next;
    });
  }, [jobs]);

  const lines = jobs.map((j) => ({ jobId: j.id, amount: Number(amounts[j.id]) }));
  const total = lines.reduce((s, l) => s + (Number.isFinite(l.amount) ? l.amount : 0), 0);
  const expectedTotal = jobs.reduce((s, j) => s + (expectedAmount(j) ?? 0), 0);
  const unpricedCount = jobs.filter((j) => expectedAmount(j) == null).length;
  const difference = Math.round((total - expectedTotal) * 100) / 100;

  const errors = useMemo(
    () => validateSelfBill({ clientId: client.id, invoiceNumber, issueDate, paidAt, lines, pdf, paymentReference: reference }, todayIso()),
    // lines is derived from jobs + amounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client.id, invoiceNumber, issueDate, paidAt, jobs, amounts, pdf, reference],
  );

  const save = async () => {
    setShowErrors(true);
    if (errors.length || saving) return;
    setSaving(true);
    try {
      await recordSelfBilledInvoice({
        orgId, clientId: client.id, invoiceNumber, issueDate, paidAt, lines, pdf, paymentReference: reference,
      });
      invalidateForEvent(queryClient, "invoice_created");
      toast({
        title: "Their invoice is recorded",
        description: `${invoiceNumber.trim()} from ${clientLabel} — ${jobs.length} job${jobs.length === 1 ? "" : "s"}, ${gbp(total)}, paid.`,
      });
      onRecorded(invoiceNumber.trim());
    } catch (e) {
      toast({ title: "Could not record their invoice", description: (e as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return { invoiceNumber, setInvoiceNumber, issueDate, setIssueDate, paidAt, setPaidAt, reference, setReference, pdf, setPdf, amounts, setAmounts, saving, showErrors, total, expectedTotal, unpricedCount, difference, errors, save };
}
