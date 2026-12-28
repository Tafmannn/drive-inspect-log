import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ukToday } from "@/lib/collectionDate";
import { useAdminKpis } from "@/features/control/hooks/useAdminControlData";
import { useControlJobs } from "@/features/control/hooks/useControlJobsData";
import { useDayPlan } from "@/features/control/desktop/useDayPlan";

const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: (table: string) => {
    let rows = db.tables[table];
    const filter = (test: (row: Record<string, unknown>) => boolean) => {
      rows = rows.filter(test);
      return query;
    };
    const query = {
      select() { return this; },
      order() { return this; },
      or() { return this; },
      eq(key: string, value: unknown) { return filter(r => r[key] === value); },
      is(key: string, value: unknown) { return filter(r => r[key] === value); },
      in(key: string, values: unknown[]) { return filter(r => values.includes(r[key])); },
      lt(key: string, value: string) { return filter(r => String(r[key]) < value); },
      gte(key: string, value: string) { return filter(r => String(r[key]) >= value); },
      range: async (start: number, end: number) => ({ data: rows.slice(start, end + 1), count: rows.length, error: null }),
      then(resolve: (result: unknown) => void) { resolve({ data: rows, count: rows.length, error: null }); },
    };
    return query;
  } },
}));

it("matches dispatch counts, jobs and plan at 200 drivers with active and delivered work beyond page one", async () => {
  const today = ukToday();
  const stamp = new Date().toISOString();
  const drivers = Array.from({ length: 200 }, (_, i) => ({
    id: "d" + i, user_id: "u" + i, full_name: "Driver " + i, is_active: true, archived_at: null,
  }));
  const jobs = Array.from({ length: 802 }, (_, i) => ({
    id: "job" + i, driver_id: drivers[i % 200].id, driver_name: drivers[i % 200].full_name, vehicle_reg: "REG" + i,
    job_date: today, updated_at: stamp, is_hidden: i === 801, current_run_id: "live",
    status: i < 300 ? "assigned" : i < 600 ? "pickup_complete" : "completed",
    completed_at: i >= 600 ? stamp : null,
  }));
  db.tables = {
    jobs, driver_profiles: drivers, driver_onboarding: [],
    inspections: [{ job_id: "job599", run_id: "live", type: "pickup", inspected_at: stamp, archived_at: null }],
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result } = renderHook(() => ({
    day: useDayPlan(), counts: useAdminKpis(),
    ready: useControlJobs({ status: "ready", search: "" }),
    moving: useControlJobs({ status: "moving", search: "" }),
    done: useControlJobs({ status: "today", search: "" }),
  }), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await waitFor(() => expect(result.current.day.driversChecked && result.current.day.plan?.counts.moves).toBe(801));
  const { day, counts, ready, moving, done } = result.current;
  expect(day.plan?.drivers).toHaveLength(200);
  expect(day.plan?.jobs.find(j => j.id === "job599")?.collectedAt).toEqual(stamp);
  expect(counts.data).toMatchObject({ readyToDispatch: 300, inTransit: 300, completedToday: 201 });
  expect(ready.data?.map(j => j.id)).toEqual(jobs.slice(0, 300).map(j => j.id));
  expect(moving.data?.map(j => j.id)).toEqual(jobs.slice(300, 600).map(j => j.id));
  expect(done.data?.map(j => j.id)).toEqual(jobs.slice(600, 801).map(j => j.id));
});

it.each(["all", "active", "completed", "cancelled", "stale", "unassigned", "pod_review"] as const)(
  "preserves %s list rules and job search", async status => {
    const row = { driver_id: null, driver_name: null, updated_at: "2020-01-01", is_hidden: false };
    const states = ["assigned", "cancelled", "completed", "pod_ready"];
    db.tables = { jobs: states.map((value, i) => ({ ...row, status: value, vehicle_reg: "CAR" + i, id: value })) };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useControlJobs({ status, search: "car", sort: "date" }), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const expected = { active: ["assigned"], completed: ["completed"], cancelled: ["cancelled"], stale: ["assigned"],
      unassigned: ["assigned"], pod_review: ["pod_ready"], all: states };
    expect(result.current.data?.map(row => row.id)).toEqual(expected[status]);
  });
