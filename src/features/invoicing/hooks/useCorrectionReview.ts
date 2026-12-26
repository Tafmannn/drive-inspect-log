/** Corrections saved for review: opening the invoice each is about, or withdrawing the request. */
import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { usePendingInvoiceCorrections, useWithdrawInvoiceCorrection, type CorrectionRequest } from "../api/invoiceCorrectionRequests";
import { INVOICE_LIST_COLUMNS, type InvoiceRecord } from "./useInvoices";

export function useCorrectionReview(onReview: (invoice: InvoiceRecord, reason: string) => void) {
  const { isSuperAdmin } = useAuth();
  const { data, isLoading, isError, refetch } = usePendingInvoiceCorrections();
  const withdraw = useWithdrawInvoiceCorrection();
  const [reviewing, setReviewing] = useState<string | null>(null);

  const review = async (row: CorrectionRequest) => {
    setReviewing(row.id);
    try {
      const { data: invoice, error } = await supabase.from("invoices")
        .select(INVOICE_LIST_COLUMNS).eq("id", row.invoice_id).single();
      if (error || !invoice) throw new Error(error?.message ?? "Invoice unavailable");
      const current = invoice as unknown as InvoiceRecord;
      if (current.status === "cancelled") { void refetch(); throw new Error("The original invoice is already cancelled."); }
      onReview(current, row.reason);
    } catch (err) {
      toast({ title: "Review unavailable", description: err instanceof Error ? err.message : "Could not load invoice", variant: "destructive" });
    } finally { setReviewing(null); }
  };

  const remove = async (id: string) => {
    try {
      await withdraw.mutateAsync(id);
      toast({ title: "Correction request withdrawn", description: "The original invoice is unchanged." });
    } catch (err) {
      toast({ title: "Withdrawal failed", description: err instanceof Error ? err.message : "Please retry", variant: "destructive" });
    }
  };

  return { isSuperAdmin, data, isLoading, isError, refetch, withdraw, reviewing, review, remove };
}
