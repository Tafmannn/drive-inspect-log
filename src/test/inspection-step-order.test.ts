import { describe, expect, it } from "vitest";
import { INSPECTION_STEP_ORDER_VERSION, restoreInspectionStep } from "@/features/inspection/inspectionFormConfig";

describe("photos before damage migration", () => {
  it.each([
    ["pickup", 3, 3], ["pickup", 4, 3],
    ["delivery", 2, 2], ["delivery", 3, 2],
    ["pickup", 5, 5], ["delivery", 4, 4],
  ] as const)("restores old %s step %i as %i", (type, oldStep, expected) => {
    expect(restoreInspectionStep(type, oldStep, undefined)).toBe(expected);
    expect(restoreInspectionStep(type, oldStep, INSPECTION_STEP_ORDER_VERSION)).toBe(oldStep);
  });
  it("rejects an invalid saved step", () => {
    expect(restoreInspectionStep("pickup", 7, 2)).toBeNull();
    expect(restoreInspectionStep("delivery", 2.5, 2)).toBeNull();
  });
});
