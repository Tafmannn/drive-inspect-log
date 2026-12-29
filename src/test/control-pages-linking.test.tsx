// @vitest-environment jsdom
// KPI tiles and table rows on the Control Centre pages must do something:
// filter the list they summarise, or open the record they describe.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";

import { SuperAdminRedirect } from "@/pages/SuperAdminDashboard";
vi.mock("@/features/health/SystemHealth", () => ({
  SystemHealth: () => <section aria-label="System health" />,
}));

const drivers = vi.hoisted(() => ({ filter: vi.fn(), perfFailed: false, retryPerf: vi.fn() }));

vi.mock("@/features/control/hooks/useControlDriversData", async (orig) => {
  const actual = await orig<typeof import("@/features/control/hooks/useControlDriversData")>();
  return {
    ...actual,
    useControlDrivers: (_search: string, filter: string) => {
      drivers.filter(filter);
      return {
        data: [
          {
            id: "dp1", user_id: "user-1", full_name: "Sam Driver", display_name: null, phone: null,
            is_active: true, licence_expiry: null, trade_plate_number: "TP1", employment_type: null,
            created_at: "2026-01-01T00:00:00Z", activeJobCount: 0, latestJobReg: null,
            latestJobStatus: null, hasStaleJob: false, workloadLinkType: null,
            licence_number: null, right_to_work: null, home_postcode: null, payout_terms: null, bank_captured: false,
            missingPhone: true, missingTradePlate: false,
          },
        ],
        isLoading: false,
        error: null,
      };
    },
    useDriversKpis: () => ({
      data: { total: 5, active: 4, licenceExpiring: 1, missingPlate: 2 },
      isLoading: false,
    }),
  };
});

vi.mock("@/hooks/useDriverPerformance", () => ({
  useDriverPerformance: () => drivers.perfFailed ? { data: undefined, isError: true, refetch: drivers.retryPerf } : ({
    data: {
      // Keyed by the driver's record, as jobs are, not by their sign-in account.
      dp1: {
        totalJobs: 4, completedJobs: 3, cancelledJobs: 1, completionRate: 0.75, latePickupCount: 1, lateDeliveryCount: 2, podRejectionCount: 0,
        riskLevel: "medium", riskReasons: ["3 late events"],
      },
    },
  }),
}));

vi.mock("@/features/control/hooks/useSuperAdminControlData", () => ({
  useSuperAdminKpis: () => ({ data: { totalOrgs: 3, totalUsers: 12, activeJobs: 7, auditEventsToday: 4 }, isLoading: false }),
  useOrganisations: () => ({ data: [{ id: "org-1", name: "Acme Movers", created_at: "2026-01-01T00:00:00Z" }], isLoading: false }),
  useRecentAuditLogs: () => ({
    data: [{ id: "a1", created_at: "2026-09-01T00:00:00Z", performed_by_email: "boss@x.test", action: "org_update", after_state: null, target_org_id: "org-2" }],
    isLoading: false,
  }),
  useRecentErrors: () => ({
    data: [
      { id: "e1", created_at: "2026-09-01T00:00:00Z", severity: "error", event: "upload_failed", message: "boom", job_id: "job-9" },
      { id: "e2", created_at: "2026-09-01T00:00:00Z", severity: "warn", event: "orphan_warn", message: "hmm", job_id: null },
    ],
    isLoading: false,
  }),
}));

vi.mock("@/hooks/useEvidenceAckRealtime", () => ({ useEvidenceAckRealtime: vi.fn() }));
vi.mock("@/features/attention/hooks/useAttentionData", () => ({
  useAttentionData: () => ({ data: { exceptions: [], acknowledgedCount: 0 }, isLoading: false, isFetching: false, refetch: vi.fn() }),
}));
vi.mock("@/features/attention/components/AttentionQueue", () => ({ AttentionQueue: () => null }));

import { ControlDrivers } from "@/features/control/pages/ControlDrivers";
import { ControlSuperAdmin } from "@/features/control/pages/ControlSuperAdmin";

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location" data-create={String(loc.state?.openCreate)}>{loc.pathname + loc.search + loc.hash}</div>;
}

function renderAt(path: string, page: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={<>{page}<LocationProbe /></>} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

const loc = () => screen.getByTestId("location").textContent;

describe("ControlDrivers linking", () => {
  it("KPI tiles apply the matching roster filter", () => {
    renderAt("/control/drivers", <ControlDrivers />);
    fireEvent.click(screen.getByRole("button", { name: /missing trade plate/i }));
    expect(drivers.filter).toHaveBeenLastCalledWith("missing-plate");
    fireEvent.click(screen.getByRole("button", { name: /licence expiring \(30d\)/i }));
    expect(drivers.filter).toHaveBeenLastCalledWith("licence-expiring");
  });

  it("roster cards open the driver profile, with a way back", () => {
    renderAt("/control/drivers", <ControlDrivers />);
    fireEvent.click(screen.getByText("Sam Driver"));
    expect(loc()).toBe("/admin/drivers/user-1?from=%2Fcontrol%2Fdrivers");
  });

  it("cards keep the mobile page's performance and onboarding details", () => {
    renderAt("/control/drivers", <ControlDrivers />);
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText(/medium risk/i)).toBeInTheDocument();
    expect(screen.getByText("Late")).toBeInTheDocument();
  });

  it("says when the last 60 days didn't load, rather than showing nothing", () => {
    drivers.perfFailed = true;
    renderAt("/control/drivers", <ControlDrivers />);
    drivers.perfFailed = false;
    expect(screen.getByText(/last 60 days couldn't be loaded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(drivers.retryPerf).toHaveBeenCalled();
  });

  it("the filter lives in the URL and old /admin/drivers names are understood", () => {
    renderAt("/control/drivers", <ControlDrivers />);
    fireEvent.click(screen.getByRole("tab", { name: "Inactive" }));
    expect(loc()).toBe("/control/drivers?filter=inactive");
    expect(drivers.filter).toHaveBeenLastCalledWith("inactive");
  });

  it("keeps the search in the URL once typing pauses, along with the filter", async () => {
    renderAt("/control/drivers", <ControlDrivers />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search drivers" }), { target: { value: "sam" } });
    fireEvent.click(screen.getByRole("tab", { name: "Inactive" }));
    expect(loc()).toBe("/control/drivers?filter=inactive&search=sam");
    fireEvent.change(screen.getByRole("textbox", { name: "Search drivers" }), { target: { value: "sam d" } });
    await waitFor(() => expect(loc()).toBe("/control/drivers?filter=inactive&search=sam+d"));
  });

  it("Jobs on a card opens that driver's jobs", () => {
    renderAt("/control/drivers", <ControlDrivers />);
    fireEvent.click(screen.getByRole("button", { name: /^jobs$/i }));
    expect(loc()).toBe("/control/jobs?view=all&search=Sam%20Driver");
  });
});

describe("ControlSuperAdmin linking", () => {
  it("keeps bookmarked filters and state and renders health once", () => {
    render(<MemoryRouter initialEntries={[{ pathname: "/super-admin", search: "?org=one", hash: "#alerts", state: { openCreate: true } }]}>
      <Routes>
        <Route path="/super-admin" element={<SuperAdminRedirect />} />
        <Route path="/control/super-admin" element={<ControlSuperAdmin />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>);
    expect(loc()).toBe("/control/super-admin?org=one#alerts");
    expect(screen.getByTestId("location")).toHaveAttribute("data-create", "true");
    expect(screen.getByRole("region", { name: "System health" })).toBeVisible();
  });

  it.each([
    ["Create Org", "orgs", true], ["Create User", "users", true],
    ["Manage Users", "users", false], ["Settings", "settings", false], ["Errors", "errors", false],
  ] as const)("preserves %s", (name, destination, create) => {
    renderAt("/control/super-admin", <ControlSuperAdmin />);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(loc()).toBe("/super-admin/" + destination);
    expect(screen.getByTestId("location")).toHaveAttribute("data-create", create ? "true" : "undefined");
  });

  it("KPI tiles link to their management pages", () => {
    renderAt("/control/super-admin", <ControlSuperAdmin />);
    const hrefOf = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");
    expect(hrefOf(/organisations/i)).toBe("/super-admin/orgs");
    expect(hrefOf(/total users/i)).toBe("/super-admin/users");
    expect(hrefOf(/active jobs/i)).toBe("/control/jobs?view=active");
    expect(hrefOf(/platform exceptions/i)).toBe("/super-admin/attention");
    expect(hrefOf(/audit events/i)).toBe("/super-admin/audit");
  });

  it("Export Report is enabled and opens Exports", () => {
    renderAt("/control/super-admin", <ControlSuperAdmin />);
    const btn = screen.getByRole("button", { name: /export report/i });
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(loc()).toBe("/control/exports");
  });

  it("organisation rows open the organisation profile", () => {
    renderAt("/control/super-admin", <ControlSuperAdmin />);
    fireEvent.click(screen.getByText("Acme Movers"));
    expect(loc()).toBe("/super-admin/orgs/org-1");
  });

  it("audit rows open the targeted organisation", () => {
    renderAt("/control/super-admin", <ControlSuperAdmin />);
    fireEvent.click(screen.getByText("boss@x.test"));
    expect(loc()).toBe("/super-admin/orgs/org-2");
  });

  it("error rows open the job when linked, else the error feed", () => {
    const { unmount } = renderAt("/control/super-admin", <ControlSuperAdmin />);
    fireEvent.click(screen.getByText("upload_failed"));
    expect(loc()).toBe("/jobs/job-9?from=/control/super-admin");
    unmount();

    renderAt("/control/super-admin", <ControlSuperAdmin />);
    fireEvent.click(screen.getByText("orphan_warn"));
    expect(loc()).toBe("/super-admin/errors");
  });
});
