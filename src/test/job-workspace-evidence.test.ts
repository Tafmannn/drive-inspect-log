import { describe, expect, it } from "vitest";
import { evidenceStageLabel, jobWorkspaceEvidenceRequirements } from "@/lib/jobWorkspaceEvidence";
import { evaluateEvidenceHealth } from "@/lib/evidenceHealth";

describe("job workspace stage-aware evidence (presentation only)", () => {
  it.each(["ready_for_pickup", "assigned", "pickup_in_progress", "draft"])("does not report future evidence as overdue for %s", status => {
    expect(jobWorkspaceEvidenceRequirements(status, false, false)).toEqual({ requirePickup: false, requireDelivery: false });
  });
  it.each(["pickup_complete", "in_transit", "delivery_in_progress"])("requires pickup but not delivery for %s", status => {
    expect(jobWorkspaceEvidenceRequirements(status, false, false)).toEqual({ requirePickup: true, requireDelivery: false });
  });
  it.each(["completed", "pod_ready", "delivery_complete"])("requires both stages for %s", status => {
    expect(jobWorkspaceEvidenceRequirements(status, false, false)).toEqual({ requirePickup: true, requireDelivery: true });
  });
  it("retains strict default closure/invoice gate", () => {
    const evidence = { currentRunId: null, photos: [], inspections: [] };
    const preview = evaluateEvidenceHealth({ ...evidence, ...jobWorkspaceEvidenceRequirements("ready_for_pickup", false, false) });
    expect(preview.blockers).toHaveLength(0);
    expect(evaluateEvidenceHealth(evidence).canCloseJob).toBe(false);
    expect(evaluateEvidenceHealth(evidence).canInvoice).toBe(false);
  });
  it("distinguishes pending, active, missing, and recorded", () => {
    expect(evidenceStageLabel(false, false, false)).toBe("Not yet due");
    expect(evidenceStageLabel(false, false, true)).toBe("In progress");
    expect(evidenceStageLabel(false, true, false)).toBe("Missing");
    expect(evidenceStageLabel(true, true, false)).toBe("Recorded");
  });
});
