import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { vehicleDisplayName } from "@/lib/vehicleDisplay";
import { dispatchStatus, isUnassigned } from "@/features/jobs/selectors";
import { JobCard } from "@/components/JobCard";
import { buildJobColumns } from "@/features/control/pages/jobs/JobsColumns";
import type { JobControlRow } from "@/features/control/hooks/useControlJobsData";

afterEach(() => vi.unstubAllEnvs());

describe("vehicle labels", () => {
  it.each([
    ["FORD", "Ford TRANSIT CUSTOM 280LIMITD EBLUE", "Ford Transit Custom 280LIMITD EBLUE"],
    ["Mercedes", "MERCEDES-BENZ E 220 d AMG", "Mercedes-Benz E 220 d AMG"],
    ["VW", "VOLKSWAGEN GOLF GTI", "Volkswagen Golf GTI"],
    ["Landrover", "Land Rover RANGE ROVER SPORT", "Land Rover Range Rover Sport"],
    ["B.M.W.", "BMW X5 xDrive40i", "BMW X5 xDrive40i"],
    ["DS Automobiles", "DS 3", "DS 3"],
    ["Fiat", "500e", "Fiat 500e"],
    ["BYD", "ATTO 3", "BYD ATTO 3"],
    ["Citroen", "C3", "Citroën C3"],
    ["Ford", "Fordson", "Ford Fordson"],
    [null, "FOCUS", "Focus"],
    ["", " ", ""],
  ])("formats %s / %s", (make, model, expected) => {
    expect(vehicleDisplayName(make, model)).toBe(expected);
  });

  it("shows a badge on a read-only completed job", () => {
    vi.stubEnv("VITE_APP_ENV", "staging");
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", "true");
    render(<JobCard jobRef="DEMO" reg="AB12 CDE" status="completed" hasPickupInspection hasDeliveryInspection vehicle={{make:"Honda", model:"CIVIC"}}
      route={{pickupAddress:"Leeds",deliveryAddress:"York"}} readOnly />);
    expect(screen.getByText("Honda Civic")).toBeTruthy();
    expect(screen.getByTestId("vehicle-brand-badge").querySelector("img")).toBeTruthy();
    expect(screen.queryByText("View POD")).toBeNull();
  });

  it("keeps the full vehicle identity in the desktop column", () => {
    vi.stubEnv("VITE_APP_ENV", "staging");
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", "true");
    const columns = buildJobColumns({ onView: vi.fn(), onAssign: vi.fn(), onReviewPod: vi.fn(), onAddExpense: vi.fn() });
    const row = { vehicle_make: "Mazda", vehicle_model: "MAZDA CX-5", vehicle_reg: "AB12 CDE" } as JobControlRow;
    render(<>{columns.find(c => c.key === "vehicle")!.render(row, 0)}</>);
    expect(screen.getByText("Mazda CX-5")).toBeTruthy();
    expect(screen.getByTestId("vehicle-brand-badge").querySelector("img")).toBeTruthy();
  });
});

describe("dispatch assignment display", () => {
  const row = { status: "assigned", updated_at: "", resolvedDriverName: null };
  it("flags missing driver references without rewriting job status", () => {
    expect(dispatchStatus(row).label).toBe("Check assignment");
    expect(row.status).toBe("assigned");
  });
  it("recognises a driver link without a visible profile and legacy name-only jobs", () => {
    expect(isUnassigned({...row,driver_id:"example"})).toBe(false);
    expect(isUnassigned({...row,driver_name:"Sample"})).toBe(false);
    expect(isUnassigned({...row,driver_name:"  "})).toBe(true);
    expect(dispatchStatus({...row,driver_id:"example"}).label).toBe("ASSIGNED");
  });
});

describe("mobile job card layout", () => {
  it("keeps the contact disclosure operable when a long title wraps", async () => {
    const { JobHeaderCard } = await import("@/components/ui-kit/JobHeaderCard");
    const view = render(<JobHeaderCard compact jobRef="AX0103" vehicleReg="LV73 NJK"
      make="Ford" model="TRANSIT CUSTOM 280LIMITD EBLUE" clientEmail="demo@example.test"
      status={{ label: "READY", backgroundColor: "#fff", color: "#111" }} />);
    const summary = view.getByText("Customer contact");
    expect(view.getByText("Ready for pickup")).toBeTruthy();
    summary.click();
    expect(summary.closest("details")?.open).toBe(true);
    expect(view.getByText("demo@example.test")).toBeTruthy();
    summary.click();
    expect(summary.closest("details")?.open).toBe(false);
  });
});
