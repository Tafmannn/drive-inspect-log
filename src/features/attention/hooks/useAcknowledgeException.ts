/** Marks one alert as dealt with, or hides it for a day. Shared by every screen that lists alerts. */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { toast } from "@/hooks/use-toast";
import type { AttentionException } from "../types/exceptionTypes";

export type AckMode = "ack" | "snooze";

const SAID = { ack: "Acknowledged", snooze: "Snoozed for 24h", failed: "Failed" };

export function useAcknowledgeException(said: Record<AckMode | "failed", string> = SAID) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [submitting, setSubmitting] = useState(false);

  /** True once it is saved. A failure has already been shown to the person. */
  const acknowledge = async (exception: AttentionException, mode: AckMode, note: string): Promise<boolean> => {
    if (!user) return false;
    setSubmitting(true);
    try {
      if (!exception.jobId && !exception.orgId) {
        throw new Error("The organisation for this exception could not be verified.");
      }
      const { error } = await supabase.rpc("acknowledge_attention_exception", {
        p_exception_id: exception.id,
        p_job_id: exception.jobId,
        p_org_id: exception.orgId,
        p_note: note,
        p_snoozed_until: mode === "snooze" ? new Date(Date.now() + 24 * 3_600_000).toISOString() : undefined,
      });
      if (error) throw error;
      toast({ title: said[mode] });
      // Refetch tenant-scoped queries; do not mutate caches across organisations.
      // Then refetch every admin operational surface to ensure consistency
      // — the resolved exception may also affect Needs Action / POD review /
      // operations bucket counts.
      invalidateForEvent(qc, "evidence_resolved", [
        exception.jobId ? ["job", exception.jobId] : ["attention-center"],
      ]);
      return true;
    } catch (e) {
      toast({ title: said.failed, description: (e as { message?: string }).message, variant: "destructive" });
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  return { acknowledge, submitting };
}
