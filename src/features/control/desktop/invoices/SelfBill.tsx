/** Recording the invoice a self-billing client sent and paid, against the ticked jobs. */
import { useId } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatGbp } from "@/lib/formatDisplay";
import { expectedAmount, useRecordSelfBill, type RecordSelfBillProps } from "@/features/invoicing/hooks/useRecordSelfBill";
import { jobRef } from "@/features/invoicing/lib/invoiceMath";
import { Field } from "../admin/fields";
import { Act, Card } from "../job/parts";
import { plural } from "../planTime";

export function SelfBill(props: RecordSelfBillProps) {
  const f = useRecordSelfBill(props);
  const file = useId();
  return (
    <Card title="Their invoice" side={<span className="text-[13px] text-muted-foreground">{plural(props.jobs.length, "job")}, <span className="font-semibold tabular-nums text-foreground">{formatGbp(f.total)}</span></span>}>
      <div className="space-y-4">
        <ul className="divide-y rounded-[10px] border">
          {props.jobs.map((j) => {
            const expected = expectedAmount(j);
            return (
              <li key={j.id} className="flex items-center justify-between gap-4 px-3 py-2 text-[13px] leading-[18px]">
                <span className="min-w-0"><span className="font-semibold">{j.vehicle_reg}</span> <span className="text-muted-foreground">{jobRef(j)}</span><span className="block text-xs text-muted-foreground">{expected != null ? `Your price is ${formatGbp(expected)}` : "No price on the job"}{j.status === "aborted" ? ", an abort fee" : ""}</span></span>
                <label className="flex shrink-0 items-center gap-1.5"><span className="sr-only">Amount they paid for {j.vehicle_reg}, {jobRef(j)}</span><span aria-hidden className="text-muted-foreground">£</span>
                  <input type="number" inputMode="decimal" min={0} step="0.01" disabled={f.saving} value={f.amounts[j.id] ?? ""} onChange={(e) => f.setAmounts((a) => ({ ...a, [j.id]: e.target.value }))}
                    className="h-[34px] w-[104px] rounded-md border border-input bg-card px-2.5 text-right text-[13px] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                </label>
              </li>
            );
          })}
        </ul>
        {f.difference !== 0 && f.expectedTotal > 0 && (
          <p role="status" className="rounded-[10px] bg-warning-soft px-3 py-2 text-[13px] leading-[18px]">
            This is {formatGbp(Math.abs(f.difference))} {f.difference < 0 ? "less" : "more"} than your prices for these jobs ({formatGbp(f.expectedTotal)}){f.unpricedCount ? `, and ${plural(f.unpricedCount, "job")} ${f.unpricedCount === 1 ? "has" : "have"} no price` : ""}. Check it matches what they paid.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Their invoice number" value={f.invoiceNumber} onChange={f.setInvoiceNumber} disabled={f.saving} required />
          <Field label="Payment reference" value={f.reference} onChange={f.setReference} disabled={f.saving} />
          <Field label="Date on their invoice" type="date" value={f.issueDate} onChange={f.setIssueDate} disabled={f.saving} required />
          <Field label="Date you were paid" type="date" value={f.paidAt} onChange={f.setPaidAt} disabled={f.saving} required />
          <div className="col-span-2 min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Their invoice as a PDF *</p>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[13px]">
              <label htmlFor={file} className={cn("inline-flex h-[34px] cursor-pointer items-center rounded-md border border-foreground/40 bg-card px-3 font-semibold hover:bg-muted focus-within:ring-2 focus-within:ring-ring", f.saving && "pointer-events-none opacity-60")}>
                {f.pdf ? "Choose a different PDF" : "Choose PDF"}
                <input id={file} type="file" accept="application/pdf,.pdf" disabled={f.saving} className="sr-only" onChange={(e) => f.setPdf(e.target.files?.[0] ?? null)} />
              </label>
              <span className="min-w-0 break-all text-muted-foreground">{f.pdf?.name ?? "No file chosen"}</span>
            </div>
          </div>
        </div>
        {f.showErrors && f.errors.length > 0 && <ul role="alert" className="space-y-0.5 text-[13px] text-destructive">{f.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        <Act main disabled={f.saving || !props.jobs.length} onClick={() => void f.save()}>{f.saving && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{f.saving ? "Saving" : "Record it as paid"}</Act>
      </div>
    </Card>
  );
}
