// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown };
  const tables: Record<string, Result> = {};
  const updates: Result[] = [];
  const update = vi.fn();
  const toast = vi.fn();
  const from = vi.fn((table: string) => {
    let isUpdate = false;
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      gte: () => builder,
      order: () => builder,
      update: (patch: unknown) => { isUpdate = true; update(table, patch); return builder; },
      then: (res: (v: Result) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(isUpdate ? (updates.shift() ?? { data: null, error: null }) : (tables[table] ?? { data: [], error: null })).then(res, rej),
    };
    return builder;
  });
  const restoreJob = vi.fn(async () => undefined);
  return { tables, updates, update, toast, from, restoreJob };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: h.from } }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/lib/jobPricingApi", () => ({ withPricing: async (rows: unknown) => rows }));
vi.mock("@/lib/api", () => ({ archiveJob: vi.fn(), restoreJob: h.restoreJob }));
vi.mock("@/components/AppHeader", () => ({
  AppHeader: ({ children }: { children?: React.ReactNode }) => <header>{children}</header>,
}));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));

import { JobMasterList } from "@/pages/JobMasterList";
import { Timesheets } from "@/pages/Timesheets";

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const job = (id: string, sort_order: number) => ({
  id, sort_order, status: "ready_for_pickup", external_job_number: `REG-${id}`, client_name: "Acme", job_date: "2026-12-01",
  pickup_city: "Leeds", delivery_city: "York", priority: "Normal", is_hidden: false,
});

beforeEach(() => {
  for (const k of Object.keys(h.tables)) delete h.tables[k];
  h.updates.length = 0;
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe("JobMasterList", () => {
  it("a failed load shows a retry, not 'No jobs found'", async () => {
    h.tables.jobs = { data: null, error: { message: "boom" } };
    renderWithClient(<JobMasterList />);
    expect(await screen.findByText("Unable to load jobs")).toBeInTheDocument();
    expect(screen.queryByText("No jobs found.")).toBeNull();
  });

  it("a genuinely empty list still says 'No jobs found'", async () => {
    h.tables.jobs = { data: [], error: null };
    renderWithClient(<JobMasterList />);
    expect(await screen.findByText("No jobs found.")).toBeInTheDocument();
  });

  it("reordering swaps the two jobs' sort_order", async () => {
    h.tables.jobs = { data: [job("a", 1), job("b", 2)], error: null };
    renderWithClient(<JobMasterList />);
    await screen.findAllByText("REG-a");
    fireEvent.click(screen.getAllByRole("button", { name: "Move job down" })[0]);
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(2));
    expect(h.update).toHaveBeenCalledWith("jobs", { sort_order: 2 });
    expect(h.update).toHaveBeenCalledWith("jobs", { sort_order: 1 });
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("a failed reorder is reported instead of silently looking saved", async () => {
    h.tables.jobs = { data: [job("a", 1), job("b", 2)], error: null };
    h.updates.push({ data: null, error: null }, { data: null, error: { message: "permission denied" } });
    renderWithClient(<JobMasterList />);
    await screen.findAllByText("REG-b");
    fireEvent.click(screen.getAllByRole("button", { name: "Move job up" })[1]);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Could not reorder jobs", description: "permission denied", variant: "destructive",
    })));
  });

  it("phone cards show status, client, route and price without sideways scrolling", async () => {
    h.tables.jobs = { data: [{ ...job("a", 1), priority: "Urgent", total_price: 145 }, job("b", 2)], error: null };
    renderWithClient(<JobMasterList />);
    const list = await screen.findByRole("list", { name: "Jobs" });
    expect(list.className).toMatch(/md:hidden/);
    const [first] = within(list).getAllByRole("listitem");
    expect(within(first).getByText("REG-a")).toBeInTheDocument();
    expect(within(first).getByText("Booked")).toBeInTheDocument();
    expect(within(first).getByText("Urgent")).toBeInTheDocument();
    expect(within(first).getByText("£145.00")).toBeInTheDocument();
    expect(within(first).getByText("Acme")).toBeInTheDocument();
    expect(within(first).getByText(/Leeds → York/)).toBeInTheDocument();
    // The wide table is kept for tablet and desktop only.
    const tableBox = screen.getByRole("table").closest(".md\\:block");
    expect(tableBox).not.toBeNull();
    expect(tableBox!.className).toMatch(/(^|\s)hidden(\s|$)/);
  });

  it("phone card actions reorder and ask before archiving", async () => {
    h.tables.jobs = { data: [job("a", 1), job("b", 2)], error: null };
    renderWithClient(<JobMasterList />);
    const list = await screen.findByRole("list", { name: "Jobs" });
    expect(within(list).getByRole("button", { name: "Move job REG-a up" })).toBeDisabled();
    fireEvent.click(within(list).getByRole("button", { name: "Move job REG-a down" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(2));
    fireEvent.click(within(list).getByRole("button", { name: "Move job REG-b up" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(4));
    fireEvent.click(within(list).getAllByRole("button", { name: /Archive/ })[0]);
    expect(await screen.findByText("Archive Job?")).toBeInTheDocument();
  });

  it("hides routine priority in any case, follows the status map and omits a missing price", async () => {
    h.tables.jobs = { data: [{ ...job("a", 1), priority: "normal" }, { ...job("b", 2), status: "in_transit", priority: "high" }], error: null };
    renderWithClient(<JobMasterList />);
    const list = await screen.findByRole("list", { name: "Jobs" });
    const [a, b] = within(list).getAllByRole("listitem");
    expect(within(a).queryByText(/normal/i)).toBeNull();
    expect(within(a).getByText("Booked").className).toMatch(/text-neutral/); // ready = neutral
    expect(within(b).getByText("En Route").className).toMatch(/text-info/); // moving = blue
    expect(within(b).getByText("high").className).toMatch(/text-warning/);
    expect(within(a).queryByText("—")).toBeNull();
  });

  it("a low priority gets a neutral pill", async () => {
    h.tables.jobs = { data: [{ ...job("a", 1), priority: "Low" }], error: null };
    renderWithClient(<JobMasterList />);
    const list = await screen.findByRole("list", { name: "Jobs" });
    expect(within(list).getByText("Low").className).toMatch(/text-neutral/);
  });

  it("tapping a phone card opens that job", async () => {
    h.tables.jobs = { data: [job("a", 1)], error: null };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/jobs/master"]}>
          <Routes>
            <Route path="/jobs/master" element={<JobMasterList />} />
            <Route path="/jobs/:id" element={<p>Job page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open job REG-a" }));
    expect(await screen.findByText("Job page")).toBeInTheDocument();
  });

  it("the archived view offers Restore on phone cards", async () => {
    h.tables.jobs = { data: [{ ...job("a", 1), is_hidden: true }], error: null };
    renderWithClient(<JobMasterList />);
    fireEvent.click(await screen.findByRole("button", { name: /View Archived/ }));
    const list = await screen.findByRole("list", { name: "Jobs" });
    expect(within(list).queryByRole("button", { name: /Archive/ })).toBeNull();
    fireEvent.click(await within(list).findByRole("button", { name: /Restore/ }));
    await waitFor(() => expect(h.restoreJob).toHaveBeenCalledWith("a"));
  });
});

describe("Timesheets", () => {
  it("a failed query shows a retry and dashes, never zero totals", async () => {
    h.tables.job_activity_log = { data: [], error: null };
    h.tables.inspections = { data: null, error: { message: "RLS" } };
    renderWithClient(<Timesheets />);
    expect(await screen.findByText("Unable to load timesheets")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText("£0.00")).toBeNull();
    expect(screen.getByRole("button", { name: /csv/i })).toBeDisabled();
  });

  it("loaded data shows real totals and enables CSV export", async () => {
    const today = new Date().toISOString().slice(0, 10);
    h.tables.job_activity_log = { data: [{ job_id: "j1", created_at: `${today}T09:00:00Z` }], error: null };
    h.tables.inspections = { data: [
      { job_id: "j1", type: "pickup", odometer: 1000, inspected_at: `${today}T09:00:00Z` },
      { job_id: "j1", type: "delivery", odometer: 1042, inspected_at: `${today}T11:00:00Z` },
    ], error: null };
    h.tables.expenses = { data: [{ date: today, amount: 12.5 }], error: null };
    renderWithClient(<Timesheets />);
    expect(await screen.findAllByText("42")).not.toHaveLength(0);
    expect(screen.getAllByText("£12.50").length).toBeGreaterThan(0);
    expect(screen.queryByText("Unable to load timesheets")).toBeNull();
    expect(screen.getByRole("button", { name: /csv/i })).toBeEnabled();
  });
});
