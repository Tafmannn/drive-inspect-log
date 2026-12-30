import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  current: { id: "job", status: "assigned", updated_at: "revision-1" },
  update: vi.fn(), eq: vi.fn(), saved: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "jobs") throw new Error("Unexpected table " + table);
      return {
        select() { return this; },
        eq(key: string, value: string) { mock.eq(key, value); return this; },
        single: async () => ({ data: mock.current }),
        update(values: unknown) { mock.update(values); return this; },
        maybeSingle: mock.saved,
      };
    },
  },
}));
vi.mock("@/lib/jobPricingApi", () => ({
  withPricingOne: (row: unknown) => row,
  omitPricingFields: (values: unknown) => values,
  saveJobPricing: vi.fn(),
}));
import { adminChangeStatus } from "@/lib/api";

describe("cancel booking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.saved.mockResolvedValue({ data: { ...mock.current, status: "cancelled" } });
  });
  it("writes the reason and status together against the displayed revision", async () => {
    await adminChangeStatus("job", "cancelled", "Cancelled by Axentra", "revision-1");
    expect(mock.update).toHaveBeenCalledExactlyOnceWith({ status: "cancelled", cancellation_reason: "Cancelled by Axentra" });
    expect(mock.eq).toHaveBeenCalledWith("updated_at", "revision-1");
  });
  it("refuses a stale revision or missing party without writing", async () => {
    await expect(adminChangeStatus("job", "cancelled", "Cancelled by Client", "old")).rejects.toThrow("STALE_JOB_STATE");
    await expect(adminChangeStatus("job", "cancelled", "", "revision-1")).rejects.toThrow("CANCELLATION_SOURCE_REQUIRED");
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("does not claim success if another write wins the race", async () => {
    mock.saved.mockResolvedValue({ data: null, error: null });
    await expect(adminChangeStatus("job", "cancelled", "Cancelled by Client", "revision-1")).rejects.toThrow(/booking has changed/);
  });
});
