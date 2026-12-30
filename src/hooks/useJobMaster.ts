/** Every job on record, or every archived one, with archiving and putting back. Shared by the phone and desktop screens. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { archiveJob, restoreJob } from "@/lib/api";
import { withPricing } from "@/lib/jobPricingApi";
import { withAbortFees } from "@/features/abort/api/abortApi";
import type { Job } from "@/lib/types";

export function useJobMaster(showArchived: boolean, onArchived?: () => void) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["jobs-master", showArchived],
    queryFn: async () => {
      let jobs = supabase.from("jobs").select("*");
      if (showArchived) {
        jobs = jobs.eq("is_hidden", true);
      } else {
        jobs = jobs.eq("is_hidden", false);
      }
      jobs = jobs.order("sort_order", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: false });
      const { data, error } = await jobs;
      if (error) throw error;
      return withAbortFees(await withPricing((data ?? []) as Job[]));
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (jobId: string) => archiveJob(jobId),
    onSuccess: () => {
      toast({ title: "Job archived" });
      void queryClient.invalidateQueries({ queryKey: ["jobs-master"] });
      onArchived?.();
    },
    onError: (e: Error) => toast({ title: "Archive failed", description: e.message, variant: "destructive" }),
  });

  const restoreMutation = useMutation({
    mutationFn: (jobId: string) => restoreJob(jobId),
    onSuccess: () => {
      toast({ title: "Job restored" });
      void queryClient.invalidateQueries({ queryKey: ["jobs-master"] });
    },
    onError: (e: Error) => toast({ title: "Restore failed", description: e.message, variant: "destructive" }),
  });

  return { query, archiveMutation, restoreMutation };
}
