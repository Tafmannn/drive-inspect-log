import { createStore, get } from "idb-keyval";
import { supabase } from "@/integrations/supabase/client";
import { listAllMeta } from "@/lib/evidence/indexedDb";

export function countQueues(photos: { state?: string; status?: string }[], evidence: { uploadStatus: string }[], submissions: { status: string }[]) {
  const states = photos.map(p => p.state ?? (p.status === "done" ? "uploaded" : p.status ?? "ready"));
  const uploads = states.concat(evidence.map(e => e.uploadStatus));
  return {
    p_uploads: uploads.filter(s => ["pending", "ready", "queued", "uploading"].includes(s)).length,
    p_failed_uploads: uploads.filter(s => s === "failed" || s === "blocked").length,
    p_submissions: submissions.filter(s => s.status === "queued" || s.status === "submitting").length,
    p_failed_submissions: submissions.filter(s => s.status.startsWith("failed")).length,
  };
}

// Read metadata directly. Recovery workers can change queue state, a monitor must not.
export async function reportQueues(account: string) {
  const [photos, evidence, submissions] = await Promise.all([
    get("queue", createStore("axentra-pending-uploads", "v2")),
    listAllMeta(),
    get("submitQueue", createStore("axentra-submit-queue", "v1")),
  ]);
  const { error } = await supabase.rpc("report_queue_health" as never, {
    p_account: account, ...countQueues(photos ?? [], evidence, submissions ?? []),
  } as never);
  if (error) throw error;
}
