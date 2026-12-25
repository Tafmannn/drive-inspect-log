/** Closes a delivered job after its POD has been reviewed. */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { invalidateForEvent } from "@/lib/mutationEvents";
import type { ClosureReviewRow } from "./useClosureReview";

export function useConfirmReview(done = "Review confirmed — job completed", failed = "Couldn't confirm") {
  const qc = useQueryClient();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const onConfirm = useCallback(
    async (row: Pick<ClosureReviewRow, "id">) => {
      setConfirmingId(row.id);
      try {
        // Validated server-side completion — never write status directly.
        const { completeJobRpc } = await import("@/lib/api");
        await completeJobRpc(row.id, "Confirmed via POD review");
        toast({ title: done, variant: "success" });
        invalidateForEvent(qc, "pod_approved", [["job", row.id]]);
      } catch (e) {
        toast({ title: failed, description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
      } finally {
        setConfirmingId(null);
      }
    },
    [qc, done, failed],
  );
  return { onConfirm, confirmingId };
}
