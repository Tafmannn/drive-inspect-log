/** Job Details presentation only. POD/closure/invoice checks keep their strict defaults. */
export function jobWorkspaceEvidenceRequirements(status: string, hasPickup: boolean, hasDelivery: boolean) {
  const pickupDue = hasPickup || hasDelivery || ["pickup_complete", "in_transit", "delivery_in_progress", "delivery_complete", "pod_ready", "completed"].includes(status);
  const deliveryDue = hasDelivery || ["delivery_complete", "pod_ready", "completed"].includes(status);
  return { requirePickup: pickupDue, requireDelivery: deliveryDue };
}

export function evidenceStageLabel(recorded: boolean, required: boolean, inProgress: boolean, aborted = false) {
  return recorded ? "Recorded" : aborted ? "Not applicable" : required ? "Missing" : inProgress ? "In progress" : "Not yet due";
}
