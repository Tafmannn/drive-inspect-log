// Driver-facing MOT instruction for a job. The database returns only the operational status to
// drivers (no dates, evidence or audit data). Inspection stays available: recording the vehicle's
// condition is always allowed; moving it is not.
import { useEffect, useState } from "react";
import { XCircle } from "lucide-react";
import { fetchJobMotCompliance } from "../api/motCompliance";
import { viewFromJobDecision, isMovementAllowed, type MotView } from "../lib/motView";

export function DriverMotBanner({ jobId, refreshKey = 0, lookupStop = false }: Readonly<{ jobId: string; refreshKey?: number; lookupStop?: boolean }>) {
  const [view, setView] = useState<MotView | null>(null);
  useEffect(() => {
    let live = true;
    fetchJobMotCompliance(jobId).then(d => { if (live) setView(viewFromJobDecision(d)); }).catch(() => { if (live) setView(null); });
    return () => { live = false; };
  }, [jobId, refreshKey]);
  // Shadow mode records decisions without enforcing them, so drivers are not instructed until enforcement is on.
  if (!lookupStop && (!view || isMovementAllowed(view) || view.mode !== "enforce")) return null;
  return <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-destructive">
    <XCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
    <div className="space-y-0.5">
      <p className="text-sm font-semibold">Do not drive — contact admin</p>
      <p className="text-xs text-foreground">MOT compliance is not confirmed for this vehicle. You can still complete the inspection; do not move the vehicle until admin confirms.</p>
    </div>
  </div>;
}
