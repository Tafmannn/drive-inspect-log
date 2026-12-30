import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useAdminMissingEvidence } from "@/hooks/useAdminDashboardData";

const db = vi.hoisted(() => ({ range: vi.fn(), statuses: vi.fn(), after: vi.fn(), dismissed: vi.fn() }));
vi.mock("@/lib/evidenceAckApi", () => ({ listAcknowledgedEvidenceJobIds: db.dismissed }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({
    select() { return this; },
    eq() { return this; },
    in(key: string, values: string[]) { db.statuses(key, values); return this; },
    gt(key: string, value: string) { db.after(key, value); return this; },
    or() { return this; },
    order() { return this; },
    range: db.range,
  }) },
}));

function countHook() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(useAdminMissingEvidence, {
    wrapper: ({ children }: { readonly children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  }).result;
}

beforeEach(() => { vi.resetAllMocks(); });

it("counts undismissed jobs from every page of the seven-day dashboard query", async () => {
  const start = Date.now();
  const week = 7 * 86400_000;
  const rows = Array.from({ length: 205 }, (_, i) => ({ id: String(i) }));
  db.range.mockImplementation((first: number, last: number) => ({
    data: rows.slice(first, last + 1), count: rows.length, error: null,
  }));
  db.dismissed.mockResolvedValue(new Set(["1", "204", "unrelated"]));
  const result = countHook();
  await waitFor(() => expect(result.current.data).toBe(203));
  expect(db.range).toHaveBeenLastCalledWith(200, 399);
  expect(db.statuses).toHaveBeenCalledWith("status", ["completed", "pod_ready", "delivery_complete"]);
  const [field, cutoff] = db.after.mock.calls[0];
  expect(field).toBe("updated_at");
  expect(Date.parse(cutoff)).toBeGreaterThanOrEqual(start - week);
  expect(Date.parse(cutoff)).toBeLessThanOrEqual(Date.now() - week);
});

it("returns zero without a dismissal read when there are no candidates", async () => {
  db.range.mockResolvedValue({ data: [], count: 0, error: null });
  const result = countHook();
  await waitFor(() => expect(result.current.data).toBe(0));
  expect(db.dismissed).not.toHaveBeenCalled();
});

it("leaves the count unknown when dismissals cannot be loaded", async () => {
  db.range.mockResolvedValue({ data: [{ id: "1" }], count: 1, error: null });
  db.dismissed.mockRejectedValue(new Error("Unavailable"));
  const result = countHook();
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.data).toBeUndefined();
});
