/**
 * JobAdminControls — admin-only action rail extracted from JobDetail.
 *
 * Pure presentational + local UI state (status select). All mutations are
 * passed in as props so the parent retains ownership of dialog/mutation
 * lifecycles. Render INSIDE <RoleScope admin> at the call site.
 *
 * Cancellation requires explicit confirmation and never goes through the generic picker.
 */
import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Edit, RefreshCw, Trash2, Loader2, Ban, OctagonX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ADMIN_ALLOWED_TRANSITIONS, JOB_STATUS } from "@/lib/statusConfig";
import { childLink } from "@/lib/navigationUtils";

interface JobAdminControlsProps {
  jobId: string;
  jobStatus: string;
  hasInspection?: boolean;
  onChangeStatus: (newStatus: string, notes?: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
  /**
   * Opens the Abort Collection dialog. Only passed while the job can be aborted
   * (pre-collection); the generic status picker never offers 'aborted'.
   */
  onAbort?: () => void;
}

export function JobAdminControls({
  jobId,
  jobStatus,
  hasInspection,
  onChangeStatus,
  onDelete,
  onAbort,
}: Readonly<JobAdminControlsProps>) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { pathname, search } = useLocation();
  const [selectedStatus, setSelectedStatus] = useState<string>("");
  const [changingStatus, setChangingStatus] = useState(false);

  const allowed = ADMIN_ALLOWED_TRANSITIONS[jobStatus] ?? [];
  const canCancel = !hasInspection && allowed.includes(JOB_STATUS.CANCELLED);
  const transitions = allowed.filter((status) => status !== JOB_STATUS.CANCELLED);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [party, setParty] = useState("");
  const [reason, setReason] = useState("");

  function toggleCancellation(open: boolean) {
    if (changingStatus) return;
    setCancelOpen(open);
    setParty("");
    setReason("");
  }

  async function confirmCancellation() {
    if (changingStatus || !party || !canCancel) return;
    setChangingStatus(true);
    try {
      const detail = reason.trim() ? " — " + reason.trim() : "";
      await onChangeStatus(JOB_STATUS.CANCELLED, "Cancelled by " + party + detail);
      setSelectedStatus("");
      setCancelOpen(false);
    } catch {
      // The parent displays the error. Keep the form intact for retry.
    } finally {
      setChangingStatus(false);
    }
  }

  const handleChangeStatus = async () => {
    if (!selectedStatus || changingStatus) return;
    setChangingStatus(true);
    try {
      await onChangeStatus(selectedStatus);
      setSelectedStatus("");
    } catch {
      // The parent displays the error.
    } finally {
      setChangingStatus(false);
    }
  };

  return (
    <div className="space-y-2">
      {jobStatus !== JOB_STATUS.CANCELLED && <Button
        variant="outline"
        className="w-full min-h-[44px] rounded-lg"
        onClick={() => navigate(childLink(`/jobs/${jobId}/edit`, searchParams, pathname + search).to)}
      >
        <Edit className="h-4 w-4 mr-1.5" /> Edit Job
      </Button>}

      {canCancel && (
        <AlertDialog open={cancelOpen} onOpenChange={toggleCancellation}>
          <AlertDialogTrigger asChild>
            <Button variant="outline" disabled={changingStatus} className="w-full min-h-[44px] rounded-lg">
              <Ban className="h-4 w-4 mr-1.5" /> Cancel Job
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel this job?</AlertDialogTitle>
              <AlertDialogDescription>
                Customer charge £0. The job stays on record. If the driver arrived
                but could not collect the vehicle, use Abort Job instead.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <fieldset disabled={changingStatus} className="space-y-2 text-sm">
              <legend className="font-medium">Who cancelled?</legend>
              <div className="flex gap-3">
                {["Axentra", "Client"].map((name) => (
                  <label key={name} className="flex flex-1 items-center gap-2 rounded-lg border p-3">
                    <input type="radio" name="cancelledBy" checked={party === name} onChange={() => setParty(name)} />
                    {name}
                  </label>
                ))}
              </div>
              <label className="block"><span>Reason (optional)</span>
                <textarea className="mt-1 block w-full rounded-lg border bg-background p-2 text-base"
                  maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
              </label>
            </fieldset>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={changingStatus}>Keep job</AlertDialogCancel>
              <Button disabled={!party || changingStatus} onClick={confirmCancellation}>
                {changingStatus ? "Cancelling…" : "Confirm cancellation"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {jobStatus === JOB_STATUS.CANCELLED && (
        <p className="text-center text-sm text-muted-foreground">Cancelled · Customer charge £0</p>
      )}

      {onAbort && (
        <Button
          variant="outline"
          className="w-full min-h-[44px] rounded-lg border-warning/40"
          onClick={onAbort}
        >
          <OctagonX className="h-4 w-4 mr-1.5 text-warning" /> Abort Job
        </Button>
      )}

      {transitions.length > 0 && (
        <div className="flex gap-2">
          <Select value={selectedStatus} onValueChange={setSelectedStatus}>
            <SelectTrigger className="flex-1 min-h-[44px] rounded-lg">
              <SelectValue placeholder="Change status…" />
            </SelectTrigger>
            <SelectContent>
              {transitions.map((s) => (
                <SelectItem key={s} value={s}>
                  {s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            className="min-h-[44px] min-w-[44px] rounded-lg"
            disabled={!selectedStatus || changingStatus}
            onClick={handleChangeStatus}
          >
            {changingStatus ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
          </Button>
        </div>
      )}

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            variant="outline"
            className="w-full min-h-[44px] rounded-lg text-destructive border-destructive/30 hover:bg-destructive/10"
          >
            <Trash2 className="h-4 w-4 mr-1.5" /> Delete Job
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this job?</AlertDialogTitle>
            <AlertDialogDescription>
              This will archive the job and remove it from all active lists. This action can be undone by a super admin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void onDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
