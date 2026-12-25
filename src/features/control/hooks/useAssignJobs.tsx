/**
 * Gives one or more unassigned moves to a driver from a suggestion, with Undo.
 *
 * Same write, permissions, MOT check, refresh and driver notification as the
 * assign dialog. Two guards on top, because a suggestion can be a minute old:
 *  - it only takes a job that still has no driver, so it never replaces a
 *    colleague's choice;
 *  - Undo only takes the job back while that same driver still has it and has
 *    not started the collection.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ToastAction } from "@/components/ui/toast";
import { toast } from "@/hooks/use-toast";
import { AWAITING_COLLECTION_STATUSES } from "@/lib/collectionDate";
import { withMotMessage } from "@/lib/motErrors";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { notifyJobAssigned } from "@/lib/pushApi";

export interface AssignRequest {
  jobs: { id: string; reg: string }[];
  driver: { id: string; name: string };
}

/** "A", "A and B", "A, B and C". */
const list = (jobs: { reg: string }[]) => jobs.map((j) => j.reg).join(", ").replace(/, ([^,]*)$/, " and $1");
const message = (error: unknown) => (error instanceof Error ? error.message : (error as { message?: string })?.message) || "Please try again.";

/** Assigns in order. Returns what was done, and why it stopped if it did. */
async function assignInOrder({ jobs, driver }: AssignRequest) {
  const done: AssignRequest["jobs"] = [];
  for (const job of jobs) {
    const { data, error } = await supabase
      .from("jobs")
      .update({ driver_id: driver.id, driver_name: driver.name })
      .eq("id", job.id)
      .is("driver_id", null)
      .in("status", AWAITING_COLLECTION_STATUSES)
      .select("id");
    if (error) return { done, problem: message(withMotMessage(error)), stoppedAt: job };
    if (!data?.length) return { done, problem: "It has changed since this page loaded. Check who has it now.", stoppedAt: job };
    done.push(job);
  }
  return { done, problem: null, stoppedAt: null };
}

async function takeBack({ jobs, driver }: AssignRequest): Promise<number> {
  let undone = 0;
  for (const job of jobs) {
    const { data, error } = await supabase
      .from("jobs")
      .update({ driver_id: null, driver_name: null })
      .eq("id", job.id)
      .eq("driver_id", driver.id)
      .in("status", AWAITING_COLLECTION_STATUSES)
      .select("id");
    if (error) throw error;
    undone += data?.length ?? 0;
  }
  return undone;
}

export function useAssignJobs() {
  const qc = useQueryClient();
  const refresh = () => invalidateForEvent(qc, "driver_assignment_changed");

  const undo = useMutation({
    mutationFn: takeBack,
    onSuccess: (undone, request) => {
      if (undone === request.jobs.length) toast({ title: `${list(request.jobs)} ${undone === 1 ? "has" : "have"} no driver again` });
      else toast({ title: "Not undone", description: `${request.driver.name} has already started, or the job has changed. Open the job to check.`, variant: "warning" });
    },
    onError: (error) => toast({ title: "Undo failed", description: message(error), variant: "destructive" }),
    onSettled: refresh,
  });

  return useMutation({
    mutationFn: assignInOrder,
    onSuccess: ({ done, problem, stoppedAt }, { driver }) => {
      for (const job of done) notifyJobAssigned(job.id);
      if (done.length) {
        toast({
          variant: "success",
          title: `${list(done)} given to ${driver.name}`,
          duration: 10_000,
          action: <ToastAction altText="Undo" onClick={() => undo.mutate({ jobs: done, driver })}>Undo</ToastAction>,
        });
      }
      if (problem) toast({ title: `${stoppedAt?.reg} was not assigned`, description: problem, variant: "destructive" });
    },
    onError: (error) => toast({ title: "Assignment failed", description: message(error), variant: "destructive" }),
    onSettled: refresh,
  });
}
