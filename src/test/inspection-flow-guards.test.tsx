/**
 * WORKFLOW-003 + UI-002 regression for InspectionFlow.
 *
 * WORKFLOW-003: nothing previously checked that the current driver is the
 * job's *assigned* driver before allowing inspection actions — confirmed
 * server-side too (submit_inspection read driver_id only to check for a
 * *different* active job lock, never to authorise the caller). Any active
 * driver in the org could open any other driver's job and submit a full
 * inspection against it.
 *
 * UI-002: useJob's query throws for an invalid/inaccessible job id rather
 * than resolving to null. Every field in the form is read via `job?.`, so
 * without a check the driver would sail through the entire multi-step flow
 * before discovering the problem only at final submit.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", async () => {
  const actual = await vi.importActual<typeof import("@/context/AuthContext")>(
    "@/context/AuthContext",
  );
  return { ...actual, useAuth: () => mockUseAuth() };
});

const mockUseJob = vi.fn();
vi.mock("@/hooks/useJobs", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useJobs")>("@/hooks/useJobs");
  return { ...actual, useJob: () => mockUseJob() };
});

const mockUseDriverGate = vi.fn();
vi.mock("@/hooks/useDriverGate", () => ({
  useDriverGate: () => mockUseDriverGate(),
}));

import { InspectionFlow } from "@/pages/InspectionFlow";

function job(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    external_job_number: "AX0001",
    status: "ready_for_pickup",
    vehicle_reg: "AB12CDE",
    driver_id: "driver-profile-assigned",
    inspections: [],
    photos: [],
    has_pickup_inspection: false,
    has_delivery_inspection: false,
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function renderFlow(type: "pickup" | "delivery" = "pickup") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/inspection/job-1/${type}`]}>
        <Routes>
          <Route path="/jobs" element={<p>Jobs destination</p>} />
          <Route path="/jobs/:jobId" element={<p>Job destination</p>} />
          <Route path="/inspection/:jobId/:inspectionType" element={<InspectionFlow />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("InspectionFlow guards", () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({ canUseGallery: false, user: { id: "u1" } });
  });

  it("returns from a cancelled delivery to its job without opening capture", () => {
    mockUseJob.mockReturnValue({ data: job({ status: "cancelled" }), isLoading: false });
    mockUseDriverGate.mockReturnValue({ isDriverOnly: false });
    renderFlow("delivery");
    expect(screen.getByText("Job cancelled")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Back to Job"));
    expect(screen.getByText("Job destination")).toBeInTheDocument();
  });

  it.each(["job", "driver"])("waits for the %s before allowing inspection", pending => {
    mockUseJob.mockReturnValue({ data: pending === "job" ? undefined : job(), isLoading: pending === "job" });
    mockUseDriverGate.mockReturnValue({ isDriverOnly: true, status: "loading" });
    const page = renderFlow();
    expect(page.container.querySelector(".animate-spin")).toBeTruthy();
    expect(screen.queryByText("Not your job")).toBeNull();
    expect(screen.queryByText(/Odometer/i)).toBeNull();
  });

  it('shows "Job not found" for an invalid/inaccessible job id, not an eternal spinner', () => {
    mockUseJob.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: { code: "PGRST116" } });
    mockUseDriverGate.mockReturnValue({
      status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
    });
    renderFlow();
    expect(screen.getByText("Job not found")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Back to Jobs"));
    expect(screen.getByText("Jobs destination")).toBeInTheDocument();
  });

  describe("when the job can't be read", () => {
    beforeEach(() => mockUseDriverGate.mockReturnValue({ status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true }));

    it("offers a retry on a failed load, without opening the form", () => {
      const refetch = vi.fn();
      mockUseJob.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: new Error("Failed to fetch"), refetch });
      renderFlow();
      expect(screen.queryByText("Job not found")).not.toBeInTheDocument();
      expect(screen.queryByText(/Odometer/i)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(refetch).toHaveBeenCalled();
    });

    it("carries on with an inspection when only a refresh fails", () => {
      const open = { data: job({ driver_id: "driver-profile-assigned" }), isLoading: false };
      mockUseJob.mockReturnValue({ ...open, isError: false, error: null });
      const { container, unmount } = renderFlow();
      const before = container.innerHTML.replace(/radix-[^"]+|:r[^:]+:/g, "");
      unmount();
      mockUseJob.mockReturnValue({ ...open, isError: true, error: new Error("Failed to fetch") });
      expect(renderFlow().container.innerHTML.replace(/radix-[^"]+|:r[^:]+:/g, "")).toBe(before);
      expect(before).not.toContain("Job not found");
    });
  });

  it('blocks a driver from a job assigned to someone else with "Not your job"', () => {
    mockUseJob.mockReturnValue({ data: job({ driver_id: "someone-elses-profile-id" }), isLoading: false, isError: false });
    mockUseDriverGate.mockReturnValue({
      status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
    });
    renderFlow();
    expect(screen.getByText("Not your job")).toBeInTheDocument();
    expect(screen.queryByText(/Odometer/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Back to Jobs"));
    expect(screen.getByText("Jobs destination")).toBeInTheDocument();
  });

  it("blocks a driver from an unassigned job", () => {
    mockUseJob.mockReturnValue({ data: job({ driver_id: null }), isLoading: false, isError: false });
    mockUseDriverGate.mockReturnValue({
      status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
    });
    renderFlow();
    expect(screen.getByText("Not your job")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Back to Jobs"));
    expect(screen.getByText("Jobs destination")).toBeInTheDocument();
  });

  it.each(["pickup", "delivery"] as const)("shows the vehicle and plate on the first %s step", (kind) => {
    vi.stubEnv("VITE_APP_ENV", "production");
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", "true");
    try {
      mockUseJob.mockReturnValue({
        data: job({
          vehicle_make: "Ford", vehicle_model: "TRANSIT CUSTOM", has_pickup_inspection: kind === "delivery",
          status: kind === "delivery" ? "pickup_complete" : "ready_for_pickup",
        }), isLoading: false, isError: false,
      });
      mockUseDriverGate.mockReturnValue({
        status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
      });
      renderFlow(kind);
      expect(screen.getByText("Ford Transit Custom")).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "Vehicle registration AB12 CDE" })).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows the assigned driver through", () => {
    mockUseJob.mockReturnValue({ data: job({ driver_id: "driver-profile-assigned" }), isLoading: false, isError: false });
    mockUseDriverGate.mockReturnValue({
      status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
    });
    renderFlow();
    expect(screen.queryByText("Not your job")).not.toBeInTheDocument();
    expect(screen.queryByText("Job not found")).not.toBeInTheDocument();
  });

  it.each(["pickup", "delivery"] as const)("blocks a direct %s inspection for an aborted job, including admin routes", (kind) => {
    mockUseJob.mockReturnValue({ data: job({ status: "aborted" }), isLoading: false, isError: false });
    mockUseDriverGate.mockReturnValue({
      status: "ungated", driverProfileId: null, onboardingStatus: null, isDriverOnly: false,
    });
    renderFlow(kind);
    expect(screen.getByText("Collection aborted")).toBeInTheDocument();
    expect(screen.getByText(/cannot be started or submitted/i)).toBeInTheDocument();
    expect(screen.queryByText("Start Pickup")).not.toBeInTheDocument();
  });

  it("never blocks an admin regardless of job assignment — useDriverGate reports ungated", () => {
    mockUseJob.mockReturnValue({ data: job({ driver_id: "someone-elses-profile-id" }), isLoading: false, isError: false });
    mockUseDriverGate.mockReturnValue({
      status: "ungated", driverProfileId: null, onboardingStatus: null, isDriverOnly: false,
    });
    renderFlow();
    expect(screen.queryByText("Not your job")).not.toBeInTheDocument();
  });

  it('blocks a driver from starting delivery before pickup is complete ("Pickup not complete")', () => {
    mockUseJob.mockReturnValue({
      data: job({ driver_id: "driver-profile-assigned", has_pickup_inspection: false, status: "ready_for_pickup" }),
      isLoading: false,
      isError: false,
    });
    mockUseDriverGate.mockReturnValue({
      status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
    });
    renderFlow("delivery");
    expect(screen.getByText("Pickup not complete")).toBeInTheDocument();
    expect(screen.getByText("Start Pickup")).toBeInTheDocument();
  });

  it("allows delivery once pickup is complete", () => {
    mockUseJob.mockReturnValue({
      data: job({ driver_id: "driver-profile-assigned", has_pickup_inspection: true, status: "pickup_complete" }),
      isLoading: false,
      isError: false,
    });
    mockUseDriverGate.mockReturnValue({
      status: "active", driverProfileId: "driver-profile-assigned", onboardingStatus: null, isDriverOnly: true,
    });
    renderFlow("delivery");
    expect(screen.queryByText("Pickup not complete")).not.toBeInTheDocument();
  });

  it("never blocks an admin from a delivery-only completion even without pickup", () => {
    mockUseJob.mockReturnValue({
      data: job({ driver_id: "someone-elses-profile-id", has_pickup_inspection: false, status: "ready_for_pickup" }),
      isLoading: false,
      isError: false,
    });
    mockUseDriverGate.mockReturnValue({
      status: "ungated", driverProfileId: null, onboardingStatus: null, isDriverOnly: false,
    });
    renderFlow("delivery");
    expect(screen.queryByText("Pickup not complete")).not.toBeInTheDocument();
  });
});
