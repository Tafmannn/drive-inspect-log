import { beforeEach, describe, expect, it, vi } from "vitest";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
import { completeJobWithOverride } from "@/lib/api";
import { isReopenedInspection } from "@/lib/inspectionTransitions";
import { overrideWarnings } from "@/lib/jobStatusOverride";
import { readableState } from "@/features/driver-pay/workspaceApi";

beforeEach(() => rpc.mockReset());
describe("closing a job with an admin override", () => {
  it("sends the reason, and says whether driver pay accepted it", async () => {
    rpc.mockResolvedValue({ data: { status: "completed", deliveryConfirmed: true }, error: null });
    expect(await completeJobWithOverride("j1", " Confirmed by phone ")).toEqual({ deliveryConfirmed: true });
    expect(rpc).toHaveBeenCalledWith("complete_job_with_override", { p_job_id: "j1", p_reason: "Confirmed by phone" });
  });
  it("explains a refusal", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "ADMIN_OR_SUPER_ADMIN_ONLY" } });
    await expect(completeJobWithOverride("j1", "Confirmed")).rejects.toThrow("Only an admin");
  });
});
describe("a reopened inspection", () => {
  it("can be sent again only at its own step", () => {
    expect(isReopenedInspection("delivery", "delivery_in_progress")).toBe(true);
    expect(isReopenedInspection("pickup", "pickup_in_progress")).toBe(true);
    for (const status of ["pod_ready", "delivery_complete", "completed", "pickup_in_progress"]) expect(isReopenedInspection("delivery", status)).toBe(false);
  });
  it("is explained before and after the change", () => {
    expect(overrideWarnings("completed", "delivery_in_progress").join(" ")).toContain("sent again");
    expect(overrideWarnings("pod_ready", "completed").join(" ")).toContain("in place of them");
    expect(readableState("held:DRIVER_PAY_STATUS_OVERRIDE_REVIEW_REQUIRED")).toContain("close it");
  });
});
