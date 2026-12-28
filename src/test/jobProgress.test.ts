import { describe, expect, it } from "vitest";
import { deriveActiveStep, isStepComplete, WORKFLOW_STEPS } from "@/lib/jobProgress";

describe("job card and detail progress", () => {
  it.each([
    ["assigned", "pickup", 0], ["ready_for_pickup", "pickup", 0],
    ["pickup_in_progress", "pickup", 0], ["pickup_complete", "transit", 1],
    ["in_transit", "transit", 1], ["delivery_in_progress", "delivery", 2],
    ["delivery_complete", null, 3], ["pod_ready", null, 3], ["completed", null, 3],
    ["aborted", null, 0], ["unknown", null, 0],
  ] as const)("shows %s consistently", (status, active, done) => {
    expect(deriveActiveStep(status)).toBe(active);
    expect(WORKFLOW_STEPS.filter(step => isStepComplete(step, status)))
      .toEqual(["pickup", "transit", "delivery"].slice(0, done));
  });
});
