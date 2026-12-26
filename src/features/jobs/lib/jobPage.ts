/** Rules both layouts of the Job page share: the next inspection step, delivery restrictions, and when MOT still matters. Pure. */
import type { JobWithRelations } from "@/lib/types";

export function derivePrimaryCta(
  status: string,
  hasPickup: boolean,
  hasDelivery: boolean,
): { label: string; route: (id: string) => string } {
  if (!hasPickup) return { label: "Start Pickup", route: (id) => `/inspection/${id}/pickup` };
  switch (status) {
    case "ready_for_pickup":
    case "assigned":
      return { label: "Start Pickup", route: (id) => `/inspection/${id}/pickup` };
    case "pickup_in_progress":
      // Collection already submitted: the only step left is delivery.
      return hasPickup && !hasDelivery
        ? { label: "Start Delivery", route: (id) => `/inspection/${id}/delivery` }
        : { label: "Continue Pickup", route: (id) => `/inspection/${id}/pickup` };
    case "pickup_complete":
    case "in_transit":
      return hasDelivery
        ? { label: "View POD", route: (id) => `/jobs/${id}/pod` }
        : { label: "Start Delivery", route: (id) => `/inspection/${id}/delivery` };
    case "delivery_in_progress":
      return { label: "Confirm Delivery", route: (id) => `/inspection/${id}/delivery` };
    default:
      return { label: "View POD", route: (id) => `/jobs/${id}/pod` };
  }
}

/** Jobs whose vehicle may still be dispatched or moved; MOT compliance is shown to admins for these. */
export const MOT_ACTIVE_STATUSES: ReadonlySet<string> = new Set(["draft", "pending", "incomplete", "new", "ready_for_pickup", "assigned", "pickup_in_progress", "pickup_complete", "in_transit", "delivery_in_progress"]);

export function deliveryRestrictions(job: Pick<JobWithRelations, "earliest_delivery_date" | "caz_ulez_flag" | "caz_ulez_cost">): string[] {
  const restrictions: string[] = [];
  if (job.earliest_delivery_date) {
    const date = new Date(job.earliest_delivery_date + "T00:00:00Z");
    const label = Number.isFinite(date.getTime()) ? date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : job.earliest_delivery_date;
    restrictions.push(`Do not deliver before ${label}`);
  }
  if (job.caz_ulez_flag) {
    const cazCost = typeof job.caz_ulez_cost === "number" ? ` (est. £${job.caz_ulez_cost.toFixed(2)})` : "";
    restrictions.push(`CAZ/ULEZ: ${job.caz_ulez_flag}${cazCost}`);
  }
  return restrictions;
}
