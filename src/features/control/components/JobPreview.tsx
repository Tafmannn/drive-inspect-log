import { displayJobNumber } from "@/lib/displayJobNumber";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import type { AdminJobRow } from "@/components/AdminJobCard";
import { dispatchStatus } from "@/features/jobs/selectors";
import { canReviewPod, isUnassigned, isJobStale } from "../pages/jobs/jobsUtils";

type Props = Readonly<{
  job: AdminJobRow;
  close: () => void;
  view: (job: AdminJobRow) => void;
  pod: (job: AdminJobRow) => void;
  assign: (job: AdminJobRow) => void;
}>;

export function JobPreview({ job, close, view, pod, assign }: Props) {
  const available = ["ready_for_pickup", "assigned"].includes(job.status);
  const review = canReviewPod(job);
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent side="bottom" className="mx-auto max-h-[92dvh] max-w-xl rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))] motion-reduce:!animate-none [&>button]:min-h-11 [&>button]:min-w-11">
      <SheetTitle className="pr-10">{job.vehicle_reg} · {displayJobNumber(job.external_job_number)}</SheetTitle>
      <SheetDescription>{dispatchStatus(job).label} · {job.resolvedDriverName || job.driver_name || "No driver"}</SheetDescription>
      <div className="my-4 grid gap-3 rounded-xl bg-muted p-4 text-sm sm:grid-cols-2">
        <p><span className="block text-xs text-muted-foreground">Collection</span>{job.pickup_city} · {job.pickup_postcode}</p>
        <p><span className="block text-xs text-muted-foreground">Delivery</span>{job.delivery_city} · {job.delivery_postcode}</p>
      </div>
      {isJobStale(job) && <p className="mb-3 text-sm text-warning">No recent update. Check the job before making changes.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {available && <Button type="button" className="min-h-12" onClick={() => { close(); assign(job); }}>{isUnassigned(job) ? "Assign driver" : "Change driver"}</Button>}
        {review && <Button type="button" className="min-h-12" onClick={() => pod(job)}>Review POD</Button>}
        <Button type="button" variant={available || review ? "outline" : "default"} className="min-h-12" onClick={() => view(job)}>Open job record</Button>
      </div>
    </SheetContent>
  </Sheet>;
}
