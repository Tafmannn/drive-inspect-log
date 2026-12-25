import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ControlSection } from "../../control/components/shared/ControlShell";
import { useCorrectionReview } from "../hooks/useCorrectionReview";
import type { InvoiceRecord } from "../hooks/useInvoices";

export function InvoiceCorrectionQueue({ onReview }: Readonly<{ onReview: (invoice: InvoiceRecord, reason: string) => void }>) {
  const { isSuperAdmin, data, isLoading, isError, refetch, withdraw, reviewing, review, remove } = useCorrectionReview(onReview);

  if (isLoading) return null;
  if (isError) return <ControlSection title="Financial corrections"><p role="alert">Correction requests unavailable.</p><Button variant="outline" onClick={() => void refetch()}>Retry</Button></ControlSection>;
  if (!data?.length) return null;
  return <ControlSection title="Financial corrections" description="Pending review — no credit note has been authorised">
    <div className="space-y-3">
      {data.map(row => <div key={row.id} className="rounded-lg border p-3 space-y-2">
        <p className="font-medium text-sm">{row.invoice_number} · {row.abort_id ? "Abort fee correction" : "Invoice correction"}</p>
        <p className="text-xs text-muted-foreground">{row.reason}</p>
        {row.revised_fee != null && <p className="text-sm">Requested revised fee: £{Number(row.revised_fee).toFixed(2)}</p>}
        <div className="flex flex-wrap gap-2">
          {row.abort_id ? (isSuperAdmin && row.job_id && <Button asChild variant="outline"><Link to={"/jobs/" + row.job_id}>Review on job</Link></Button>)
            : <Button variant="outline" disabled={reviewing !== null} onClick={() => void review(row)}>Review invoice</Button>}
          {(!row.abort_id || isSuperAdmin) && <Button variant="ghost" disabled={withdraw.isPending} onClick={() => void remove(row.id)}>Withdraw request</Button>}
        </div>
      </div>)}
    </div>
  </ControlSection>;
}
