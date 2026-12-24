/**
 * Move a job to "in progress" when its inspection is really being worked on.
 *
 * "In progress" is not just a label: it locks the assigned driver out of
 * their other jobs. So it must never happen:
 *  - to a leg already submitted (nothing would ever move the job on again,
 *    because a second submission is refused), or
 *  - because an admin typed something into a driver's inspection. An admin
 *    claims the job only when submitting it for the driver.
 */
import * as api from "@/lib/api";
import { supabase } from "@/integrations/supabase/client";
import { JOB_STATUS } from "@/lib/statusConfig";
import type { InspectionType } from "@/lib/types";

const START_FROM: Record<InspectionType, string[]> = {
  pickup: [JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.PICKUP_COMPLETE, JOB_STATUS.IN_TRANSIT],
  delivery: [JOB_STATUS.PICKUP_COMPLETE, JOB_STATUS.IN_TRANSIT],
};

async function isAssignedDriver(driverId: string | null, userId: string | undefined): Promise<boolean> {
  if (!driverId || !userId) return false;
  const { data } = await supabase.from("driver_profiles").select("id").eq("id", driverId).eq("user_id", userId).maybeSingle();
  return !!data;
}

export async function claimJob(
  jobId: string,
  type: InspectionType,
  who: { isDriverOnly: boolean; userId?: string; submitting?: boolean },
): Promise<void> {
  // Re-read: the screen's copy may be out of date.
  const fresh = await api.getJob(jobId);
  if (type === "pickup" ? fresh.has_pickup_inspection : fresh.has_delivery_inspection) return;
  if (!START_FROM[type].includes(fresh.status)) return;
  if (!who.isDriverOnly && !who.submitting && !(await isAssignedDriver(fresh.driver_id, who.userId))) return;
  // Only applies if nothing has touched the job since it was read.
  await api.markJobInProgressIfUnchanged(
    jobId, type === "pickup" ? JOB_STATUS.PICKUP_IN_PROGRESS : JOB_STATUS.DELIVERY_IN_PROGRESS, fresh.updated_at,
  );
}
