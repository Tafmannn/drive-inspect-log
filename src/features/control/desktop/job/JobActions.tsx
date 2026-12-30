/** Edit, and everything less common behind More. Nothing here is new: the same dialogs and guards as the touch page. */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/context/AuthContext";
import { isAbortEligible, abortErrorMessage } from "@/features/abort/lib/abortRules";
import { JobAdminControls } from "@/features/jobs/components/JobAdminControls";
import { derivePrimaryCta } from "@/features/jobs/lib/jobPage";
import { useActiveJobs, useAdminChangeStatus, useDeleteJob } from "@/hooks/useJobs";
import { toast } from "@/hooks/use-toast";
import { evaluateExecutableState } from "@/lib/executionRanking";
import { canOverrideFrom } from "@/lib/jobStatusOverride";
import { JOB_STATUS, isNonMovement } from "@/lib/statusConfig";
import { quiet } from "../JobAdvice";
import type { DeskJob } from "./jobFacts";
import { statusWords } from "./story";

const LABEL: Record<string, string> = { "Start Pickup": "Do the pickup inspection", "Continue Pickup": "Continue the pickup inspection", "Start Delivery": "Do the delivery inspection", "Confirm Delivery": "Finish the delivery inspection" };

export function JobActions({ job, here, editHref, podHref, backTo, onAbort }: { job: DeskJob; here: string; editHref: string; podHref: string; backTo: string; onAbort: () => void }) {
  const navigate = useNavigate();
  const { isSuperAdmin } = useAuth();
  const { data: active } = useActiveJobs();
  const remove = useDeleteJob();
  const changeStatus = useAdminChangeStatus();
  const [admin, setAdmin] = useState(false);
  const from = `from=${encodeURIComponent(here)}`;

  // An admin can carry on while the driver has another job in progress, but is told about it.
  const can = evaluateExecutableState(job, (active ?? []).filter((j) => j.driver_id !== null && j.driver_id === job.driver_id));
  const cta = derivePrimaryCta(job.status, job.has_pickup_inspection, job.has_delivery_inspection);
  const inspect = !isNonMovement(job.status) && (can.state === "executable" || !!can.activeJobRef) && LABEL[cta.label] ? cta : null;
  const hasPod = !isNonMovement(job.status) && (job.has_pickup_inspection || job.has_delivery_inspection);

  const onDelete = async () => {
    try {
      await remove.mutateAsync(job.id);
      toast({ title: "Job deleted" });
      void navigate(backTo, { replace: true });
    } catch (e) {
      toast({ title: "Delete failed", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    }
  };
  const onChangeStatus = async (newStatus: string, notes?: string) => {
    try {
      await changeStatus.mutateAsync({ jobId: job.id, newStatus, ...(notes ? { notes, expectedUpdatedAt: job.updated_at } : {}) });
      toast({ title: `Status changed to ${statusWords(newStatus)}` });
      setAdmin(false);
    } catch (e) {
      toast({ title: "Status change failed", description: abortErrorMessage(e), variant: "destructive" });
      throw e;
    }
  };

  return (
    <div className="flex shrink-0 gap-2">
      {job.status !== JOB_STATUS.CANCELLED && <Button asChild variant="outline" size="sm" className={`${quiet} bg-card`}><Link to={editHref}>Edit job</Link></Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className={`${quiet} gap-1 bg-card`}>More <ChevronDown aria-hidden className="h-3.5 w-3.5" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[264px] rounded-[10px] p-1.5 [&_[role=menuitem]:focus]:bg-primary-soft [&_[role=menuitem]:focus]:text-foreground [&_[role=menuitem]]:rounded-md [&_[role=menuitem]]:py-2 [&_[role=menuitem]]:text-[13px]">
          {inspect && (
            <DropdownMenuItem asChild>
              <Link to={`${inspect.route(job.id)}?${from}`} className="flex-col !items-start">
                {LABEL[inspect.label]}
                {can.activeJobRef && <span className="text-xs text-warning-strong">This driver still has job {can.activeJobRef} in progress</span>}
              </Link>
            </DropdownMenuItem>
          )}
          {hasPod && <DropdownMenuItem asChild><Link to={podHref}>Open POD</Link></DropdownMenuItem>}
          <DropdownMenuItem asChild><Link to={`/expenses?jobId=${job.id}&${from}`}>Expenses</Link></DropdownMenuItem>
          {job.status !== JOB_STATUS.CANCELLED && <DropdownMenuItem asChild><Link to="/control/invoice-prep">Invoice preparation</Link></DropdownMenuItem>}
          <DropdownMenuSeparator />
          {/* Opened after the menu has closed, so the two never fight over focus. */}
          <DropdownMenuItem onSelect={() => window.setTimeout(() => setAdmin(true), 0)}>Change status, cancel, abort or delete</DropdownMenuItem>
          {isSuperAdmin && canOverrideFrom(job.status) && <DropdownMenuItem asChild><Link to={`/super-admin/jobs/${job.id}/corrections`}>Advanced corrections</Link></DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={admin} onOpenChange={setAdmin}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Change {job.vehicle_reg}</DialogTitle><DialogDescription>This job is marked {statusWords(job.status)}.</DialogDescription></DialogHeader>
          <JobAdminControls key={job.id + job.updated_at} hasInspection={job.has_pickup_inspection || job.has_delivery_inspection} jobId={job.id} jobStatus={job.status} onChangeStatus={onChangeStatus} onDelete={onDelete} onAbort={isAbortEligible(job) ? () => { setAdmin(false); onAbort(); } : undefined} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
