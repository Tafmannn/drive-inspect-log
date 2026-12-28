import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { buildDayPlan, type PlanJob } from "@/features/control/desktop/dayPlan";
import { currentImpact, following, impactText, londonInstant, project, type Report } from "@/features/control/eta";
import { readReports, saveReport } from "@/features/control/etaApi";
import { EtaUpdate } from "@/features/control/components/EtaUpdate";
import { EtaAlerts } from "@/features/control/components/EtaAlerts";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
const today = "2026-11-20";
const now = new Date(today + "T09:00:00Z");
const iso = today + "T09:55:00.000Z";
const row: PlanJob = {
  ref: "AX01", id: "one", reg: "AB26 ABC", vehicle: "", status: "assigned", driverId: "d", driverName: "Jo",
  pickupCity: "Leeds", pickupPostcode: "LS1", deliveryCity: "York", deliveryPostcode: "YO1", jobDate: today,
  collectFrom: "09:15", collectTo: null, deliverBy: null, routeMinutes: 90, routeMiles: null,
  collectedAt: null, deliveredAt: null, updatedAt: now.toISOString(),
};
const report: Report = { event_id: "event", job_id: "one", reported_eta: iso, next_job_id: "two",
  stage: "collection", transfer_minutes: 20, created_at: now.toISOString(), can_undo: true };
function sample(over: Partial<PlanJob> = {}) {
  const plan = buildDayPlan({ jobs: [{ ...row, ...over }, { ...row, id: "two", ref: "AX02", collectFrom: "11:35" },
    { ...row, id: "other", driverId: "d2", collectFrom: "11:00" }], drivers: [], today, now });
  return { plan, job: plan.jobs[0], refresh: vi.fn(), disabled: false };
}
describe("controller estimates", () => {
  it("uses London time irrespective of phone location, rejects ambiguous, skipped and invalid clocks", () => {
    expect(londonInstant(today, "09:55")).toBe(iso);
    expect(londonInstant("2026-07-14", "00:30")).toBe("2026-07-13T23:30:00.000Z");
    expect(londonInstant("2026-03-29", "01:30")).toBeNull();
    expect(londonInstant("2026-10-25", "01:30")).toBeNull();
    expect(londonInstant(today, "25:90")).toBeNull();
    expect(londonInstant("bad", "14:00")).toBeNull();
  });
  it("keeps the original booking and separates an unknown transfer from zero", () => {
    const { plan, job } = sample({ report });
    expect(currentImpact(job, plan)).toMatchObject({ arrival: 685, gap: -10, next: { id: "two" } });
    expect(impactText(project(job, plan, iso, null))).toMatch(/Transfer unknown/);
    expect(impactText(project(job, plan, iso, 0))).toMatch(/10 min spare/);
    expect(job.collectFrom).toBe("09:15");
    expect(currentImpact({ ...job, report: { ...report, next_job_id: "old" } }, plan).gap).toBeNull();
    expect(impactText(project({ ...job, routeMinutes: null }, plan, iso, 20))).toMatch(/unknown/);
    expect(following({ ...job, startMin: null }, plan)).toBeUndefined();
    expect(impactText(project(plan.jobs[1], plan, iso, 0))).toMatch(/No later/);
    expect(project({ ...job, stage: "road" }, plan, iso, 20).arrival).toBe(595);
  });
  it("reviews before writing, handles a lost response and retries with the same event id", async () => {
    const props = sample();
    rpc.mockReset().mockRejectedValueOnce(new Error("offline")).mockImplementation((_, data) => ({ data: data.p_event }));
    render(<EtaUpdate {...props} />);
    fireEvent.click(screen.getByText("Update ETA"));
    const field = screen.getByLabelText("Collection ETA");
    fireEvent.change(field, { target: { value: "08:00" } });
    expect(screen.getByText("Review")).toBeDisabled();
    fireEvent.change(field, { target: { value: "09:55" } });
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "20" } });
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByText(/10 min at risk/)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Confirm"));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(props.refresh).toHaveBeenCalledOnce());
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_eta: iso, p_previous: null, p_transfer: 20, p_next: "two" });
  });
  it("requires a second tap to undo and points to the specific version", async () => {
    const props = sample({ report });
    rpc.mockReset().mockImplementation((_, data) => ({ data: data.p_event }));
    render(<EtaUpdate {...props} />);
    fireEvent.click(screen.getByText("Update ETA"));
    fireEvent.click(screen.getByText("Undo"));
    fireEvent.click(screen.getByText("Back"));
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Undo"));
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(props.refresh).toHaveBeenCalledOnce());
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_undo: true, p_previous: "event", p_eta: null });
  });
  it("lists risk links and marks a past ETA for follow-up", () => {
    const { plan } = sample({ report });
    render(<MemoryRouter><EtaAlerts plan={{ ...plan, nowMin: 601 }} /></MemoryRouter>);
    expect(screen.getByText(/ETA has passed/)).toBeInTheDocument();
    expect(screen.getByText("Review next collection")).toHaveAttribute("href", "/jobs/two?from=/control");
  });
  it("reads every page and rejects incomplete responses", async () => {
    rpc.mockReset().mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [report] });
    const data = await readReports(Array.from({ length: 201 }, (_, i) => String(i)));
    expect(data.get("one")).toEqual(report);
    rpc.mockResolvedValue({ data: null, error: { message: "offline" } });
    await expect(readReports(["one"])).rejects.toThrow();
    await expect(saveReport({ p_job: "one", p_previous: null, p_undo: false, p_event: "a", p_version: iso, p_eta: iso, p_next: null, p_transfer: null })).rejects.toThrow();
  });
});
