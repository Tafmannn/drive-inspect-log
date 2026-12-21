import { createRef } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JobVehicleLookup } from "@/features/jobs/components/JobVehicleLookup";
import { VehicleComplianceCard, VehicleComplianceSummary } from "@/features/jobs/components/VehicleComplianceCard";
import { lookupVehicle } from "@/lib/vehicleLookupApi";
import { toast } from "@/hooks/use-toast";
import type { VehicleLookupResult } from "@/lib/vehicleLookupApi";

vi.mock("@/lib/vehicleLookupApi", () => ({ lookupVehicle: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
const lookup = vi.mocked(lookupVehicle);
const valid: VehicleLookupResult = { success: true, registration: "AB21CDE", make: "Ford", colour: "Blue", motStatus: "Valid", motExpiryDate: "2099-01-01", taxStatus: "Taxed", taxDueDate: "2099-02-01", checkedAt: new Date().toISOString() };
function form(initialRegistration = "AB21 CDE", disabled = false) {
  const formRef = createRef<HTMLFormElement>();
  const onFound = vi.fn();
  render(<form ref={formRef}><JobVehicleLookup formRef={formRef} initialRegistration={initialRegistration} disabled={disabled} onFound={onFound}><span>Other fields</span></JobVehicleLookup></form>);
  return onFound;
}
beforeEach(() => { vi.clearAllMocks(); lookup.mockReset(); });
describe("DVLA lookup on the job form", () => {
  it("requires a registration before invoking the service", () => {
    form(""); fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    expect(lookup).not.toHaveBeenCalled(); expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Enter a registration first." }));
  });
  it("fills the form only for the matching vehicle and clears results when edited", async () => {
    lookup.mockResolvedValue(valid); const found = form();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    await waitFor(() => expect(found).toHaveBeenCalledWith(valid));
    expect(screen.getByText("Valid")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: "ZZ99ZZZ" } });
    expect(screen.queryByText("Valid")).toBeNull();
  });
  it("rejects a mismatched vehicle", async () => {
    lookup.mockResolvedValue({ ...valid, registration: "ZZ99ZZZ" }); const found = form();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "DVLA could not verify this registration." })));
    expect(found).not.toHaveBeenCalled();
  });
  it("ignores a response after the registration changes in flight", async () => {
    let finish!: (value: VehicleLookupResult) => void;
    lookup.mockReturnValue(new Promise(resolve => { finish = resolve; })); const found = form();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: "ZZ99ZZZ" } });
    await act(async () => { finish(valid); });
    expect(found).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Check vehicle" })).toBeTruthy();
  });
  it("surfaces service errors without filling the form", async () => {
    lookup.mockRejectedValue(new Error("offline")); const found = form();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "DVLA lookup failed" })));
    expect(found).not.toHaveBeenCalled();
  });
  it("disables lookup when the form is disabled", () => {
    form("AB21CDE", true);
    expect((screen.getByRole("button", { name: "Check vehicle" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
describe("manual pre-pickup compliance", () => {
  it("starts unverified and displays matching DVLA data", async () => {
    lookup.mockResolvedValue(valid);
    render(<VehicleComplianceCard registration="AB21 CDE" />);
    expect(screen.getByText("No verified timestamp", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    await screen.findByText("Valid"); expect(screen.getByText("Taxed")).toBeTruthy();
  });
  it("shows an actionable warning on service rejection", async () => {
    lookup.mockRejectedValue(new Error("offline"));
    render(<VehicleComplianceCard registration="AB21CDE" />);
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    expect((await screen.findByRole("alert")).textContent).toContain("verify manually");
  });
  it("rejects mismatched results", async () => {
    lookup.mockResolvedValue({ ...valid, registration: "ZZ99ZZZ" });
    render(<VehicleComplianceCard registration="AB21CDE" />);
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not verify");
  });
  it("shows a stop warning for invalid MOT", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, motStatus: "Not valid" }} />);
    expect(screen.getByText(/Do not drive — MOT not valid/)).toBeTruthy();
  });
  it("treats untaxed as a normal trade plate movement, never as dispatch clearance", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, taxStatus: "Untaxed" }} />);
    expect(screen.getByText("Untaxed")).toBeVisible();
    expect(screen.getByText("Trade plate movement")).toBeVisible();
    expect(screen.queryByText("Review required")).toBeNull();
    expect(screen.queryByText("Do not dispatch")).toBeNull();
    expect(screen.getByText(/Always verify insurance/)).toBeVisible();
  });
  it("prioritises an expired MOT over the trade plate message", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, taxStatus: "Untaxed", motExpiryDate: "2020-01-01" }} />);
    expect(screen.getByText("Expired")).toBeVisible();
    expect(screen.getByText("Do not dispatch")).toBeVisible();
    expect(screen.queryByText("Valid")).toBeNull();
  });
  it("does not label a malformed MOT expiry as valid", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, motExpiryDate: "2099-02-31" }} />);
    expect(screen.getByText("Unverified")).toBeVisible();
    expect(screen.getByText("Review required")).toBeVisible();
    expect(screen.queryByText("Valid")).toBeNull();
  });
  it("does not display a stale vehicle's status", () => {
    render(<VehicleComplianceSummary registration="ZZ99ZZZ" result={valid} />);
    expect(screen.queryByText("Valid")).toBeNull();
    expect(screen.getByText(/MOT or expiry unverified/)).toBeTruthy();
  });
});

describe("independent DVSA history", () => {
  const history = { status:"available" as const, registration:"AB21CDE", checkedAt:new Date().toISOString(), model:"Focus", make:"Ford", tests:[{completedDate:"2026-12-01", result:"PASSED", expiryDate:"2099-12-01", mileage:50000, unit:"mi" as const, defects:[{type:"ADVISORY",text:"Tyre wear",dangerous:false}]}] };
  it("shows history even if DVLA fails, without claiming tax verification", async () => {
    lookup.mockResolvedValue({success:false,registration:"AB21CDE",error:"DVLA unavailable",motHistory:history});
    render(<VehicleComplianceCard registration="AB21CDE"/>);
    fireEvent.click(screen.getByRole("button",{name:"Check vehicle"}));
    expect(await screen.findByText("50,000 mi")).toBeTruthy();
    expect(screen.getByText("Valid")).toBeVisible();
    expect(screen.getByText("Unverified")).toBeVisible();
    expect(screen.queryByText("Review required")).toBeNull();
  });
  it("keeps DVLA valid when DVSA is unavailable", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{...valid,motHistory:{status:"unavailable"}}}/>);
    expect(screen.getByText("Valid")).toBeTruthy();
    expect(screen.getByText(/MOT history temporarily unavailable/)).toBeTruthy();
  });
  it("clearly labels previous results when offline and prevents new network calls", async () => {
    lookup.mockResolvedValue({...valid,motHistory:history});
    render(<VehicleComplianceCard registration="AB21CDE"/>);
    fireEvent.click(screen.getByRole("button",{name:"Check vehicle"}));
    await screen.findByText("50,000 mi");
    const online = vi.spyOn(navigator,"onLine","get").mockReturnValue(false);
    try {
      fireEvent(window,new Event("offline"));
      expect(screen.getByText(/Offline — displayed information/)).toBeTruthy();
      expect(screen.getByRole("button",{name:"Check vehicle"})).toBeDisabled();
      expect(screen.getByText("50,000 mi")).toBeTruthy();
    } finally {
      online.mockRestore();
      fireEvent(window,new Event("online"));
    }
  });
  it("warns about a lower collection reading and never labels it fraud", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{...valid,motHistory:history}} collectionMiles="40000"/>);
    expect(screen.getByText(/Collection mileage is below/)).toBeTruthy();
    expect(screen.queryByText(/fraud/i)).toBeNull();
  });
});

describe("combined DVLA + DVSA presentation (mocked responses)", () => {
  const history = { status: "available" as const, registration: "AB21CDE", checkedAt: new Date().toISOString(), make: "FORD", model: "FOCUS", colour: "Blue",
    tests: [{ completedDate: "2026-02-09T10:00:00Z", result: "PASSED", expiryDate: "2099-02-08", mileage: 51000, unit: "mi" as const, defects: [{ type: "MAJOR", text: "Brake hose", dangerous: false }] }] };
  it("shows identity with sources, UK dates and both providers' verification", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, dvlaStatus: "available", motHistory: history }} />);
    const identity = screen.getByRole("group", { name: "Vehicle identity" });
    expect(identity.textContent).toContain("Ford"); expect(identity.textContent).toContain("Focus");
    expect(screen.getByText("Expires 08/02/2099")).toBeTruthy();
    expect(screen.getByText("Due 01/02/2099")).toBeTruthy();
    const providers = screen.getByRole("list", { name: "Independent verification" });
    expect(providers.textContent).toContain("Verified"); expect(providers.textContent).toContain("History retrieved");
  });
  it("labels each DVLA failure state and never shows tax as verified", () => {
    for (const dvlaStatus of ["not_configured", "auth_failed", "rate_limited", "unavailable", "not_found"] as const) {
      const { unmount } = render(<VehicleComplianceSummary registration="AB21CDE" result={{ success: false, dvlaStatus, registration: "AB21CDE", taxStatus: "Taxed", motHistory: history }} />);
      expect(screen.queryByText("Taxed")).toBeNull();
      expect(screen.getByText("Valid")).toBeVisible();
      expect(screen.getByText("Unverified")).toBeVisible();
      expect(screen.queryByText("Review required")).toBeNull();
      unmount();
    }
  });
  it("warns about contradictory providers instead of treating them as verified", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, make: "VAUXHALL", motHistory: history }} />);
    expect(screen.getByText(/DVLA reports make VAUXHALL but DVSA reports FORD/)).toBeTruthy();
  });
  it("presents historical defects as historical, and states recall uncertainty", () => {
    render(<VehicleComplianceSummary registration="AB21CDE" result={{ ...valid, motHistory: { ...history, outstandingRecall: "unknown" } }} />);
    expect(screen.getByText(/may since have been repaired/)).toBeTruthy();
    expect(screen.getByText(/Recall status unverified/)).toBeTruthy();
    expect(screen.getByText("Major")).toBeTruthy();
  });
  it("calls onFound for a DVSA-only identification so the model can fill", async () => {
    const dvsaOnly: VehicleLookupResult = { success: false, dvlaStatus: "unavailable", registration: "AB21CDE", error: "DVLA is not responding.", motHistory: history };
    lookup.mockResolvedValue(dvsaOnly); const found = form();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    await waitFor(() => expect(found).toHaveBeenCalledWith(dvsaOnly));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Found: Ford Focus (DVSA)" }));
  });
  it("does not call onFound when neither provider matched", async () => {
    lookup.mockResolvedValue({ success: false, dvlaStatus: "not_found", registration: "AB21CDE", error: "No record", motHistory: { status: "not_found" } }); const found = form();
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "No record", variant: "destructive" })));
    expect(found).not.toHaveBeenCalled();
  });
  it("signals stale data once when the registration changes, and offers to replace kept entries", async () => {
    lookup.mockResolvedValue({ ...valid, motHistory: history });
    const formRef = createRef<HTMLFormElement>(); const onFound = vi.fn(() => ["model" as const]); const onStale = vi.fn();
    render(<form ref={formRef}><JobVehicleLookup formRef={formRef} initialRegistration="AB21CDE" disabled={false} onFound={onFound} onStale={onStale} /></form>);
    fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use lookup details" }));
    expect(onFound).toHaveBeenLastCalledWith(expect.objectContaining({ registration: "AB21CDE" }), true);
    fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: "AB21CD" } });
    fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: "AB21C" } });
    expect(onStale).toHaveBeenCalledTimes(1);
  });
});

describe("automatic DVSA-first job details check", () => {
  it("reuses the booking lookup and does not show a DVLA MOT review while loading", async () => {
    lookup.mockResolvedValue({ success: false, registration: "AB21CDE", dvlaStatus: "unavailable",
      motHistory: { status: "available", registration: "AB21CDE", checkedAt: new Date().toISOString(),
        tests: [{ completedDate: "2026-01-01", result: "PASSED", expiryDate: "2099-01-01", mileage: null, unit: null, defects: [] }] } });
    render(<VehicleComplianceCard registration="AB21CDE" autoCheck />);
    await screen.findByText("Valid");
    expect(lookup).toHaveBeenCalledWith("AB21CDE", { reuseRecent: true });
    expect(screen.queryByText("Review required")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/MOT status · DVSA/i)).toBeVisible();
    expect(screen.getByText(/Tax status unverified/)).toBeVisible();
  });
});

describe("compact job workspace compliance", () => {
  it("shows DVSA validity and unverified DVLA tax independently and expands the same result", async () => {
    lookup.mockResolvedValue({ success: false, registration: "AB21CDE", dvlaStatus: "unavailable",
      motHistory: { status: "available", registration: "AB21CDE", checkedAt: new Date().toISOString(),
        tests: [{ completedDate: "2026-01-01", result: "PASSED", expiryDate: "2099-01-01", mileage: null, unit: null, defects: [] }] } });
    render(<VehicleComplianceCard registration="AB21CDE" compact allowDetails autoCheck />);
    const details = await screen.findByRole("button", { name: /MOT Valid.*Road Tax · Unverified/i });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByText("Review required")).toBeNull();
    fireEvent.click(details);
    expect(screen.getByText("Valid")).toBeVisible();
    expect(lookup).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Hide compliance details" }));
    expect(screen.getByRole("button", { name: /MOT Valid.*Road Tax · Unverified/i })).toBeVisible();
  });
});
