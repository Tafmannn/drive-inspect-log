/** Display only. Transitions and inspection permissions stay server controlled. */
type WorkflowStep = "pickup" | "transit" | "delivery";

export const WORKFLOW_STEPS: WorkflowStep[] = ["pickup", "transit", "delivery"];

export const STEP_LABELS: Record<WorkflowStep, string> = {
  pickup: "Pickup",
  transit: "Transit",
  delivery: "Delivery",
};

export function deriveActiveStep(status: string): WorkflowStep | null {
  switch (status) {
    case "ready_for_pickup":
    case "assigned":
    case "pickup_in_progress":
      return "pickup";
    case "pickup_complete":
    case "in_transit":
      return "transit";
    case "delivery_in_progress":
      return "delivery";
    default:
      return null;
  }
}

export function isStepComplete(step: WorkflowStep, status: string): boolean {
  const order: Record<WorkflowStep, number> = { pickup: 0, transit: 1, delivery: 2 };
  const completedUpTo: Record<string, number> = {
    pickup_complete: 0,
    in_transit: 0,
    delivery_in_progress: 1,
    delivery_complete: 2,
    pod_ready: 2,
    completed: 2,
  };
  const threshold = completedUpTo[status];
  if (threshold === undefined) return false;
  return order[step] <= threshold;
}
