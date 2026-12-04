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
  it("does not display a stale vehicle's status", () => {
    render(<VehicleComplianceSummary registration="ZZ99ZZZ" result={valid} />);
    expect(screen.queryByText("Valid")).toBeNull();
    expect(screen.getByText(/DVLA status unverified/)).toBeTruthy();
  });
});

describe("independent DVSA history", () => {
  const history = { status:"available" as const, registration:"AB21CDE", checkedAt:"2026-12-04T09:00:00Z", model:"Focus", make:"Ford", tests:[{completedDate:"2026-12-01", result:"PASSED", expiryDate:"2027-12-01", mileage:50000, unit:"mi" as const, defects:[{type:"ADVISORY",text:"Tyre wear",dangerous:false}]}] };
  it("shows history even if DVLA fails, without claiming tax verification", async () => {
    lookup.mockResolvedValue({success:false,registration:"AB21CDE",error:"DVLA unavailable",motHistory:history});
    render(<VehicleComplianceCard registration="AB21CDE"/>);
    fireEvent.click(screen.getByRole("button",{name:"Check vehicle"}));
    expect(await screen.findByText("50,000 mi")).toBeTruthy();
    expect(screen.getAllByText("Unverified")).toHaveLength(2);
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
