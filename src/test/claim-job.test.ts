import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ getJob: vi.fn(), mark: vi.fn(), profile: vi.fn() }));
vi.mock("@/lib/api", () => ({ getJob: h.getJob, markJobInProgressIfUnchanged: h.mark }));
vi.mock("@/integrations/supabase/client", () => {
  const q = { select: () => q, eq: () => q, maybeSingle: h.profile };
  return { supabase: { from: () => q } };
});
import { claimJob } from "@/features/inspection/claimJob";

const job = (o = {}) => ({
  status: "ready_for_pickup", updated_at: "t1", driver_id: "d1",
  has_pickup_inspection: false, has_delivery_inspection: false, ...o,
});
const driver = { isDriverOnly: true, userId: "u1" };
const admin = { isDriverOnly: false, userId: "admin" };

beforeEach(() => { vi.resetAllMocks(); h.profile.mockResolvedValue({ data: null }); });

describe("claimJob", () => {
  it("starts a leg the driver is working on", async () => {
    h.getJob.mockResolvedValue(job());
    await claimJob("j", "pickup", driver);
    expect(h.mark).toHaveBeenCalledWith("j", "pickup_in_progress", "t1");
    h.getJob.mockResolvedValue(job({ status: "pickup_complete", has_pickup_inspection: true }));
    await claimJob("j", "delivery", driver);
    expect(h.mark).toHaveBeenLastCalledWith("j", "delivery_in_progress", "t1");
  });

  it("never puts a submitted leg back in progress, whoever opens it", async () => {
    h.getJob.mockResolvedValue(job({ status: "pickup_complete", has_pickup_inspection: true }));
    await claimJob("j", "pickup", driver);
    await claimJob("j", "pickup", admin);
    await claimJob("j", "pickup", { ...admin, submitting: true });
    h.getJob.mockResolvedValue(job({ status: "in_transit", has_pickup_inspection: true, has_delivery_inspection: true }));
    await claimJob("j", "delivery", driver);
    expect(h.mark).not.toHaveBeenCalled();
  });

  it("an admin typing does not lock the driver's other jobs, but submitting claims the job", async () => {
    h.getJob.mockResolvedValue(job());
    await claimJob("j", "pickup", admin);
    expect(h.mark).not.toHaveBeenCalled();
    await claimJob("j", "pickup", { ...admin, submitting: true });
    expect(h.mark).toHaveBeenCalledTimes(1);
  });

  it("an admin who is the assigned driver works as a driver", async () => {
    h.getJob.mockResolvedValue(job());
    h.profile.mockResolvedValue({ data: { id: "d1" } });
    await claimJob("j", "pickup", admin);
    expect(h.mark).toHaveBeenCalledTimes(1);
  });
});
