/**
 * "Mark resolved" for a job in the missing evidence queue: asks first, records
 * the admin acknowledgement, and refreshes the queues. It does not change the
 * job's status or any evidence on file.
 */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { toast } from "@/hooks/use-toast";
import { acknowledgeMissingEvidence } from "@/lib/evidenceAckApi";
import { invalidateAdminOperationalQueues } from "@/lib/mutationEvents";

export function useResolveEvidence() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const resolveEvidence = useCallback(
    async (job: { id: string; external_job_number: string | null }) => {
      const ref = job.external_job_number || `Job ${job.id.slice(0, 8)}`;
      const ok = await confirm({
        title: `Remove ${ref} from Missing Evidence queue?`,
        description:
          "This records an admin acknowledgement and hides the job from this queue. It does not change the job status or evidence on file.",
        confirmLabel: "Confirm Removal",
        cancelLabel: "Cancel",
        tone: "danger",
      });
      if (!ok) return;
      setResolvingId(job.id);
      try {
        await acknowledgeMissingEvidence(job.id);
        invalidateAdminOperationalQueues(qc, job.id);
        toast({ title: `${ref} removed from Missing Evidence queue.` });
      } catch (err) {
        toast({
          title: "Couldn't dismiss this job.",
          description: err instanceof Error ? err.message : "Please try again.",
          variant: "destructive",
        });
      } finally {
        setResolvingId(null);
      }
    },
    [confirm, qc],
  );

  return { resolveEvidence, resolvingId };
}
