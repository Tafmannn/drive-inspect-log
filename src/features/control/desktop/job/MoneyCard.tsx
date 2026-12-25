/** What the job made, with every gap named. Price changes use the same editor, guide and history as the rest of the app. */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { JobPriceEditor } from "@/components/JobPriceEditor";
import { PricingAuditTimeline } from "@/components/PricingAuditTimeline";
import { PricingSuggestionPanel } from "@/components/PricingSuggestionPanel";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { plural } from "../planTime";
import { routeMilesOf } from "./handover";
import type { DeskJob, DeskStage } from "./jobFacts";
import { Act, Card, Go } from "./parts";
import type { useJobMoney } from "./useJobMoney";

const pounds = (n: number) => `${n < 0 ? "-" : ""}£${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function PriceDialog({ job, onClose }: { job: DeskJob; onClose: () => void }) {
  const qc = useQueryClient();
  const [revision, setRevision] = useState(0);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Price for {job.vehicle_reg}</DialogTitle><DialogDescription>Nothing changes until you save a price.</DialogDescription></DialogHeader>
        <JobPriceEditor jobId={job.id} initialTotalPrice={job.total_price ?? null} initialRatePerMile={job.rate_per_mile ?? null} />
        <PricingSuggestionPanel
          compact jobId={job.id} orgId={job.org_id ?? null} clientId={job.client_id ?? null} currentTotalPrice={job.total_price ?? null}
          onAccepted={() => { void qc.invalidateQueries({ queryKey: ["job", job.id] }); setRevision((n) => n + 1); }}
          inputs={{ routeMiles: routeMilesOf(job), urgency: job.priority?.toLowerCase() === "urgent" ? "urgent" : "standard", ratePerMileOverride: job.rate_per_mile ?? null }}
        />
        <details>
          <summary className="cursor-pointer text-[13px] font-semibold text-primary">Price history</summary>
          <div className="pt-3"><PricingAuditTimeline key={`${job.id}:${revision}`} jobId={job.id} /></div>
        </details>
      </DialogContent>
    </Dialog>
  );
}

export function MoneyCard({ job, stage, money: loaded, here }: { job: DeskJob; stage: DeskStage; money: ReturnType<typeof useJobMoney>; here: string }) {
  const [pricing, setPricing] = useState(false);
  const { money, billing, expenseCount } = loaded;
  const from = `from=${encodeURIComponent(here)}`;
  const finished = stage === "review" || stage === "closed";
  const addFuel = finished && money.fuelMissing;
  const noPrice = money.lines[0].amount == null;
  return (
    <Card title={finished ? "What this job made" : "Price and costs"}>
      <dl className="text-[13px] leading-[19px]">
        {money.lines.map((l) => (
          <div key={l.key} className="flex items-baseline justify-between gap-3 border-t py-2 first:border-t-0 first:pt-0">
            <dt className="min-w-0"><span className="break-words">{l.label}</span>{l.note && <span className="block text-xs text-muted-foreground">{l.note}</span>}</dt>
            <dd className={cn("shrink-0 text-right tabular-nums", l.amount == null && (l.key === "price" || (l.key === "fuel" && finished) ? "font-semibold text-warning-strong" : "text-muted-foreground"))}>{l.amount == null ? l.blank : pounds(l.amount)}</dd>
          </div>
        ))}
        {money.left != null && (
          <div className="flex items-baseline justify-between gap-3 border-t pt-2.5 text-[15px] font-semibold">
            <dt>{finished ? "Left after costs" : "Left after costs so far"}</dt><dd className={cn("tabular-nums", money.left < 0 && "text-destructive")}>{pounds(money.left)}</dd>
          </div>
        )}
      </dl>
      {money.why && <p className="mt-2 text-xs leading-[17px] text-muted-foreground">{money.why}</p>}
      {loaded.billingFailed && <p role="alert" className="mt-2 text-xs leading-[17px]">Whether it has been invoiced couldn't be checked.</p>}
      <div className="mt-3.5 flex flex-wrap gap-2">
        {loaded.failed && <Act onClick={loaded.retry}>Try again</Act>}
        {billing === "not-invoiced" && <Go to="/control/invoice-prep" main>Prepare invoice</Go>}
        <Act main={noPrice && billing !== "not-invoiced"} onClick={() => setPricing(true)}>{noPrice ? "Set a price" : "Edit price"}</Act>
        {addFuel && <Go to={`/expenses/new?jobId=${job.id}&${from}`} main={!noPrice && billing !== "not-invoiced"}>Add fuel cost</Go>}
        {expenseCount ? <Go to={`/expenses?jobId=${job.id}&${from}`}>{plural(expenseCount, "expense")}</Go> : !addFuel && <Go to={`/expenses/new?jobId=${job.id}&${from}`}>Add expense</Go>}
      </div>
      {pricing && <PriceDialog job={job} onClose={() => setPricing(false)} />}
    </Card>
  );
}
