/**
 * Realtime subscription on `attention_acknowledgements`.
 *
 * Why: the Admin Jobs queue and KPI counters derive "Missing Evidence"
 * visibility from this table (see `evidenceAckApi.ts`). Without a live
 * subscription, an ack made by another admin (or a backend job) only
 * surfaced after a manual refresh / refocus. This hook bridges that gap
 * by invalidating every admin operational queue the moment any row in
 * `attention_acknowledgements` changes.
 *
 * Channel scope: the table is small and admin-scoped via RLS, so we
 * subscribe to all events. The handler is debounced via React Query's
 * own invalidation coalescing — multiple rapid changes collapse into a
 * single refetch per query key.
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invalidateAdminOperationalQueues } from "@/lib/mutationEvents";


const isDev = import.meta.env.DEV;

export function useEvidenceAckRealtime(enabled: boolean = true) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let fallback: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      if (disposed) return;
      invalidateAdminOperationalQueues(qc);
    };
    const pollWhileDisconnected = () => {
      if (fallback !== undefined) return;
      fallback = setInterval(() => {
        if (document.visibilityState === "visible" && navigator.onLine) refresh();
      }, 30_000);
    };
    // Cover a stalled handshake as well as an explicit disconnect.
    pollWhileDisconnected();
    const channel = supabase
      .channel("attention-acks-admin-queues")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "attention_acknowledgements" },
        (payload) => {
          if (isDev) {
            console.debug("[useEvidenceAckRealtime] change", payload.eventType);
          }
          refresh();
        },
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          clearInterval(fallback);
          fallback = undefined;
          // Close the gap between the last read and subscription or rejoin.
          refresh();
        } else {
          pollWhileDisconnected();
        }
      });

    return () => {
      disposed = true;
      clearInterval(fallback);
      void supabase.removeChannel(channel);
    };
  }, [enabled, qc]);
}
