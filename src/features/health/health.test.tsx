// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HealthReadings, SystemHealth } from "./SystemHealth";
import { countQueues, reportQueues } from "./report";
import { healthSchema, indicators, type Snapshot } from "./health";

const { auth, rpc } = vi.hoisted(() => ({ auth: { user: { id: "s1" }, isSuperAdmin: true }, rpc: vi.fn() }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("idb-keyval", () => ({ createStore: vi.fn(), get: vi.fn(async () => []) }));
vi.mock("@/lib/evidence/indexedDb", () => ({ listAllMeta: async () => [{ uploadStatus: "failed" }] }));

const sample: Snapshot = {
  observed: "2026-12-28T15:00:00+00:00", latency: 230, connections: 54, capacity: 60,
  reports: 1, pending: 3, failedUploads: 1, failedSyncs: 0, waiting: 0, missing: 1,
  readErrors: 0, errors: 2, finance: { repeatPayments: 1, unbalanced: 0, highFinance: 0 },
};
afterEach(() => { cleanup(); auth.isSuperAdmin = true; rpc.mockReset(); });
function mount() {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><MemoryRouter><SystemHealth /></MemoryRouter></QueryClientProvider>);
}
describe("system health", () => {
  it("counts each state once and excludes staged, successful and verified evidence", () => {
    expect(countQueues([{state:"staged"},{state:"blocked"},{state:"ready"},{status:"done"}],
      [{uploadStatus:"queued"},{uploadStatus:"verified"},{uploadStatus:"failed"}],
      [{status:"failed_needs_attention"},{status:"submitting"}])).toEqual({
        p_uploads:2,p_failed_uploads:2,p_submissions:1,p_failed_submissions:1,
      });
  });
  it("reports counts only", async () => {
    rpc.mockResolvedValue({error:null});
    await reportQueues("s1");
    expect(rpc).toHaveBeenCalledWith("report_queue_health",{
      p_account:"s1",p_uploads:0,p_failed_uploads:1,p_submissions:0,p_failed_submissions:0,
    });
  });
  it("distinguishes no data from verified zero", () => {
    const data = { ...sample, finance:null, reports:0, failedUploads:null, failedSyncs:null, pending:null, waiting:null };
    expect(indicators(data).filter(x=>x.level==="unknown")).toHaveLength(7);
    render(<HealthReadings data={data}/>);
    expect(screen.getAllByText("Unavailable")).toHaveLength(7);
    expect(healthSchema.safeParse({...data,connections:-1}).success).toBe(false);
  });
  it("identifies critical conditions without labelling repeat payments as duplicate transfers", () => {
    render(<HealthReadings data={sample}/>);
    const banner = within(screen.getByRole("alert"));
    for (const label of ["Database connections", "Upload failures", "Missing evidence"]) {
      expect(banner.getByRole("button", { name: new RegExp(label) })).toBeVisible();
    }
    expect(screen.getByRole("alert")).not.toHaveTextContent("Repeat payments");
    expect(indicators({...sample,latency:1800})[0].level).toBe("review");
  });
  it("does not fetch data for a non-super-admin", () => {
    auth.isSuperAdmin=false;
    mount();
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.queryByText("System health")).toBeNull();
  });
  it("loads and refreshes the guarded snapshot", async () => {
    rpc.mockResolvedValue({data:sample,error:null});
    mount();
    expect(await screen.findAllByText("54 / 60")).toHaveLength(2);
    fireEvent.click(screen.getByText("Refresh"));
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("opens all twelve readings and loads job references only when requested", { timeout: 20000 }, async () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    rpc.mockResolvedValueOnce({ data: sample }).mockResolvedValue({
      data: [{ job_id: id, reference: "AX0123", stages: ["delivery"] }],
    });
    mount();
    const banner = within(await screen.findByRole("alert"));
    expect(rpc).toHaveBeenCalledTimes(1);
    fireEvent.click(banner.getByRole("button", { name: /Missing evidence/ }));
    expect(await screen.findByRole("link", { name: /AX0123 Delivery/ })).toHaveAttribute("href", "/jobs/" + id + "?from=/control/super-admin");
    expect(rpc).toHaveBeenLastCalledWith("health_evidence_jobs");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const readings = indicators(sample);
    expect(readings).toHaveLength(12);
    for (const { label } of readings) {
      const tiles = screen.getAllByRole("button", { name: new RegExp("^" + label) });
      fireEvent.click(tiles[tiles.length - 1]);
      expect(screen.getByRole("dialog", { name: label })).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    }
  });
  it("does not mistake an unavailable job list for a clean check", async () => {
    rpc.mockResolvedValueOnce({ data: sample }).mockResolvedValue({ error: new Error("offline") });
    mount();
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: /Missing evidence/ }));
    expect(await screen.findByRole("button", { name: "Retry" }, { timeout: 3000 })).toBeVisible();
    expect(screen.getByRole("link", { name: "Review all jobs" })).toHaveAttribute("href", "/super-admin/jobs");
  });
});
