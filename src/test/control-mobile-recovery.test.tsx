import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useEvidenceAckRealtime } from "@/hooks/useEvidenceAckRealtime";
import { useComplianceKpis } from "@/features/control/hooks/useControlComplianceData";
import { loadInspections } from "@/features/attention/hooks/useAttentionData";
import { isGenuineUploadFailure } from "@/features/attention/engine/exceptionEngine";

const h = vi.hoisted(() => ({
  status: (_status: string) => {},
  remove: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: h.from,
    channel: () => ({ on: () => ({ subscribe: (fn: typeof h.status) => { h.status = fn; return "test"; } }) }),
    removeChannel: h.remove,
  },
}));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  h.from.mockReset();
});

describe("controller recovery", () => {
  it("refreshes on rejoin, polls only while disconnected and ignores late callbacks", () => {
    vi.useFakeTimers();
    const { client, wrapper } = setup();
    const key = ["attention-center", "org"];
    const reset = () => client.setQueryData(key, []);
    const stale = () => client.getQueryState(key)?.isInvalidated;
    reset();
    const hook = renderHook(() => useEvidenceAckRealtime(), { wrapper });
    const tick = () => act(() => { vi.advanceTimersByTime(30_000); });
    tick();
    expect(stale()).toBe(true);
    reset();
    h.status("SUBSCRIBED");
    expect(stale()).toBe(true);
    reset();
    tick();
    expect(stale()).toBe(false);
    h.status("CHANNEL_ERROR");
    h.status("TIMED_OUT");
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    tick();
    expect(stale()).toBe(false);
    network.mockReturnValue(true);
    tick();
    expect(stale()).toBe(true);
    reset();
    hook.unmount();
    h.status("SUBSCRIBED");
    tick();
    expect(stale()).toBe(false);
    expect(h.remove).toHaveBeenCalledWith("test");
  });

  it.each([[2500, 2250, 90], [0, 0, null], [1, 2, "error"]] as const)(
    "uses exact server counts for %i completed and %i compliant jobs", async (total, both, expected) => {
      const { wrapper } = setup();
      const selections = vi.fn();
      h.from.mockImplementation((table: string) => {
        const filters = new Map<string, unknown>();
        const builder = {
          select(cols: string, options: object) { selections(cols, options); return builder; },
          is() { return builder; },
          not() { return builder; },
          gte() { return builder; },
          eq(key: string, value: unknown) { filters.set(key, value); return builder; },
          get count() {
            if (table !== "jobs") return 10;
            expect(filters.get("status")).toBe("completed");
            expect(filters.get("is_hidden")).toBe(false);
            return filters.get("has_pickup_inspection") && filters.get("has_delivery_inspection") ? both : total;
          },
        };
        return builder;
      });
      const { result } = renderHook(() => useComplianceKpis("12m"), { wrapper });
      await waitFor(() => expect(result.current.isPending).toBe(false));
      expect(selections).toHaveBeenCalledTimes(4);
      for (const call of selections.mock.calls) expect(call).toEqual(["id", { count: "exact", head: true }]);
      if (expected === "error") expect(result.current.isError).toBe(true);
      else expect(result.current.data).toMatchObject({ completedCount: total, nonCompliantCount: total - both, complianceRate: expected });
    },
  );

  it("propagates a failed evidence lookup instead of fabricating missing inspections", async () => {
    h.from.mockReturnValue({ select: () => ({ in: () => ({ is: () => ({ error: new Error("read failed") }) }) }) });
    await expect(loadInspections([{ id: "job" }] as Parameters<typeof loadInspections>[0])).rejects.toThrow("read failed");
  });

  it("recognises retired runs even with mixed log shapes", () => {
    expect(isGenuineUploadFailure({ event: "upload_failed", context: { reason: "stale_run_purged" } })).toBe(false);
    expect(isGenuineUploadFailure({ event: "upload_failed", context: null })).toBe(true);
    expect(isGenuineUploadFailure({ event: "upload_failed", context: { reason: 1 } })).toBe(true);
  });
});
