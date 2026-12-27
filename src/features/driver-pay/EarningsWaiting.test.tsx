/**
 * A finished job waiting for its evidence review must stay in Earnings until it is recorded.
 * The rest of Earnings goes by date, so it used to disappear when the month changed.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ rpc: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: server.rpc } }));
import { EarningsPanel } from "./components/EarningsPanel";
import type { JobCost } from "./workspaceApi";

const job = (id: string, job_date: string | null, extra: Partial<JobCost> = {}) => ({
  id, run_id: `${id}-run`, reference: id.toUpperCase(), vehicle_reg: "SAMPLE", job_date, status: "completed", driver_profile_id: "driver-1",
  planned_miles: "100", planned_source: "locked_segments", odometer_miles: null, segment_count: 1, direct_earnings: [], logged_expenses: [],
  segments: [{ id: `${id}-leg`, segment_no: 1, planned_miles: "100", pickup_address: "A", delivery_address: "B", route_source: "job_validated", driver_profile_id: "driver-1", agreement_version_id: "v1" }], ...extra,
}) as unknown as JobCost;
const old = job("old", "2025-08-04"), undated = job("undated", null), current = job("current", "2026-12-10"), recorded = job("recorded", "2026-12-09"), unplanned = job("unplanned", "2026-12-08", { segments: [], segment_count: 0 });
const missing = { __error: { message: "Could not find the function public.driver_pay_jobs_to_review" } };

function open(waiting: unknown, dated: JobCost[] = [current, recorded, unplanned]) {
  server.answers = {
    driver_pay_jobs_to_review: waiting, driver_pay_list_work_records: [], driver_pay_list_earnings: [], driver_pay_standard_review: [],
    driver_pay_review_segment_evidence: { fingerprint: "hash", event: "segment", planned_miles: 100, work_date: "2025-08-04", driver_profile_id: "driver-1" },
    driver_pay_preview_segment: { currency: "GBP", currency_exponent: 2, gross_minor: "6250", lines: [] }, driver_pay_record_segment_work: { id: "work-1" },
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><EarningsPanel org="org-1" drivers={[{ id: "driver-1", name: "Sample Driver", active: true }]} jobs={dated} refresh={() => void client.invalidateQueries()} /></QueryClientProvider></MemoryRouter>);
}
const picker = () => screen.getByLabelText("Job") as HTMLSelectElement;
const group = (name: RegExp) => within(within(picker()).getByRole("group", { name })).getAllByRole("option").map((o) => o.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  server.rpc.mockReset();
  server.rpc.mockImplementation(async (name: string) => {
    const answer = server.answers[name] as { __error?: unknown } | undefined;
    return answer?.__error ? { data: null, error: answer.__error } : { data: answer ?? [], error: null };
  });
});

describe("jobs waiting for review in Earnings", () => {
  it("lists every waiting job whatever its date, and each job once", async () => {
    open([old, current, undated]);
    await screen.findByRole("group", { name: "Waiting for review, any date" });
    expect(server.rpc).toHaveBeenCalledWith("driver_pay_jobs_to_review", { p_org_id: "org-1", p_limit: 1000 });
    expect(group(/Waiting for review/)).toEqual(["OLD · 04/08/2025", "CURRENT · 10/12/2026", "UNDATED · No date"]);
    expect(group(/Other jobs/)).toEqual(["RECORDED · 09/12/2026"]);
  });

  it("keeps an older job open after recording it, so its result can be read", async () => {
    open([old]);
    await screen.findByRole("group", { name: /Waiting for review/ });
    fireEvent.change(picker(), { target: { value: "old" } });
    fireEvent.change(screen.getByLabelText("Segment"), { target: { value: "old-leg" } });
    press("Review current evidence");
    fireEvent.change(await screen.findByLabelText("Reason"), { target: { value: "Checked" } });
    server.answers.driver_pay_jobs_to_review = [];
    press("Record reviewed work");
    expect(await screen.findByText(/Nothing is waiting for review/)).toBeInTheDocument();
    expect(screen.getByText("Work recorded as pending; no earning posted.")).toBeInTheDocument();
    expect(picker()).toHaveValue("old");
    expect(screen.queryByRole("group", { name: /Waiting for review/ })).toBeNull();
  });

  it("still offers the jobs on the chosen dates, and says so, when the rest can't be loaded", async () => {
    open(missing);
    expect(await screen.findByText(/Jobs from other dates couldn't be loaded/)).toBeInTheDocument();
    expect(group(/^Jobs on the dates chosen$/)).toEqual(["CURRENT · 10/12/2026", "RECORDED · 09/12/2026"]);
    expect(screen.queryByText(/Nothing is waiting/)).toBeNull();
  });

  it("says when nothing is waiting", async () => {
    open([], []);
    expect(await screen.findByText(/Nothing is waiting for review/)).toBeInTheDocument();
  });

  it("offers older jobs for review together, and never leaves the reviewer on a page that has gone", async () => {
    const many = Array.from({ length: 51 }, (_, i) => job(`j${i}`, "2025-08-04"));
    open(many);
    await screen.findByRole("group", { name: /Waiting for review/ });
    fireEvent.change(screen.getByLabelText("Standard review driver"), { target: { value: "driver-1" } });
    const asked = () => server.rpc.mock.calls.filter(([name]) => name === "driver_pay_standard_review").map(([, args]) => (args as { p_segments: string[] }).p_segments);
    await waitFor(() => expect(asked().at(-1)).toHaveLength(50));
    fireEvent.click(await screen.findByText("Next"));
    await waitFor(() => expect(asked().at(-1)).toEqual(["j50-leg"]));
    server.answers.driver_pay_jobs_to_review = many.slice(0, 3);
    await act(async () => { window.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(asked().at(-1)).toEqual(["j0-leg", "j1-leg", "j2-leg"]));
  });
});
