import { lazy } from "react";
import { expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AdminJobRow } from "@/components/AdminJobCard";
import { JobPreview } from "@/features/control/components/JobPreview";
import { CompactTable } from "@/features/control/components/shared/CompactTable";
import { BySize } from "@/features/control/desktop/BySize";
import { useControlDrivers } from "@/features/control/hooks/useControlDriversData";

vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => false }));
vi.mock("@/lib/driverPayLegacyTerms", () => ({ fetchLegacyPayTermsOrUnknown: async () => new Map() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from(table: string) {
    const people = table === "driver_profiles";
    const count = people ? 201 : 501;
    const rows = Array.from({ length: count }, (_, i) => people
      ? { id: String(i), full_name: "Driver " + i, is_active: true }
      : { id: String(i), driver_id: i === 500 ? "200" : "1", status: "assigned", updated_at: new Date().toISOString(), vehicle_reg: "REG" + i });
    return {
      select() { return this; }, order() { return this; }, eq() { return this; }, in() { return this; },
      range: async (start: number, end: number) => ({ data: rows.slice(start, end + 1), count, error: null }),
    };
  },
} }));

it("includes driver 201 and workload job 501 in search", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result } = renderHook(() => useControlDrivers("Driver 200", "with-workload"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.data).toEqual([expect.objectContaining({ id: "200", latestJobReg: "REG500" })]));
});

function preview(status: string) {
  const job = { status, id: "abcdefgh", vehicle_reg: "AB12 CDE", pickup_city: "Leeds", delivery_city: "York", updated_at: new Date().toISOString() } as AdminJobRow;
  const actions = { close: vi.fn(), view: vi.fn(), pod: vi.fn(), assign: vi.fn() };
  render(<JobPreview job={job} {...actions} />);
  return { job, ...actions };
}

it("closes preview before selecting a driver", () => {
  const a = preview("ready_for_pickup");
  fireEvent.click(screen.getByText("Assign driver"));
  expect(a.close.mock.invocationCallOrder[0]).toBeLessThan(a.assign.mock.invocationCallOrder[0]);
  expect(a.assign).toHaveBeenCalledWith(a.job);
});

it("routes pending evidence to review without reassignment", () => {
  const a = preview("pod_ready");
  expect(screen.queryByText(/Assign driver|Change driver/)).toBeNull();
  fireEvent.click(screen.getByText("Review POD"));
  expect(a.pod).toHaveBeenCalledWith(a.job);
});

it("keeps closed job records accessible", () => {
  const a = preview("completed");
  expect(screen.queryByText("Review POD")).toBeNull();
  fireEvent.click(screen.getByText("Open job record"));
  expect(a.view).toHaveBeenCalledWith(a.job);
});

it("isolates nested controls and preserves keyboard row navigation", () => {
  const open = vi.fn(), edit = vi.fn();
  render(<CompactTable data={[{ id: "one" }]} onRowClick={open} columns={[
    { key: "operations", header: "Actions", render: () => <button onClick={edit}>Edit</button> },
  ]} />);
  expect(screen.getAllByText("Actions")).toHaveLength(2);
  const target = screen.getByText("Edit");
  fireEvent.keyDown(target, { key: "Enter" });
  fireEvent.click(target);
  expect(edit).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  fireEvent.keyDown(target.closest("tr")!, { key: " " });
  expect(open).toHaveBeenCalledWith({ id: "one" });
});

it("announces loading while touch content resolves", async () => {
  const Page = lazy(async () => ({ default: () => <p>Mobile list</p> }));
  render(<BySize touch={<Page />} desktop="Desktop" />);
  expect(screen.getByLabelText("Loading screen")).toHaveAttribute("aria-busy", "true");
  expect(await screen.findByText("Mobile list")).toBeInTheDocument();
  expect(screen.queryByText("Desktop")).toBeNull();
});
