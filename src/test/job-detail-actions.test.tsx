// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useSearchParams } from "react-router-dom";

// ── Mocks: keep the test on JobDetail's own layout logic, not data plumbing.
let mockJob: ReturnType<typeof makeJob>;
let mockActiveJobs: Array<Record<string, unknown>> = [];
vi.mock("@/hooks/useJobs", () => ({
  useJob: () => ({ data: mockJob, isLoading: false, isError: false }),
  useActiveJobs: () => ({ data: mockActiveJobs }),
  useDeleteJob: () => ({ mutateAsync: vi.fn() }),
  useAdminChangeStatus: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/useExpenses", () => ({ useJobExpenses: () => ({ data: [] }) }));
const role = { isAdmin: false, isSuperAdmin: false };
vi.mock("@/context/AuthContext", () => ({ useAuth: () => role }));
vi.mock("@/features/abort/components/AbortPanel", () => ({ AbortPanel: () => null }));
vi.mock("@/features/abort/components/AbortJobDialog", () => ({ AbortJobDialog: () => null }));
vi.mock("@/components/JobPriceEditor", () => ({ JobPriceEditor: () => <div>Price editor</div> }));
vi.mock("@/components/PricingSuggestionPanel", () => ({ PricingSuggestionPanel: () => <div>Suggested pricing controls</div> }));
vi.mock("@/components/PricingAuditTimeline", () => ({ PricingAuditTimeline: () => <div>Pricing audit details</div> }));
const podPerm = { value: true };
vi.mock("@/hooks/useCanViewPod", () => ({ useCanViewPod: () => podPerm.value }));
vi.mock("@/hooks/useSafeBack", () => ({ useSafeBack: () => () => {} }));
vi.mock("@/hooks/useEvidenceOverrides", () => ({
  useEvidenceOverrides: () => ({ acknowledgedCodes: [], acknowledge: vi.fn(), unacknowledge: vi.fn() }),
}));
vi.mock("@/components/EvidenceStatusBadges", () => ({ EvidenceStatusBadges: () => null }));
// Abort request (driver): the data layer is stubbed; the button's own states are tested below.
const abortState: { pending: null | { requested_at: string }; requestAbort: import("vitest").Mock } = {
  pending: null,
  requestAbort: vi.fn(),
};
vi.mock("@/features/abort/hooks/useAbort", () => ({
  useDriverAbortRequest: () => ({ data: abortState.pending, isLoading: false }),
  useRequestAbort: () => ({ mutateAsync: abortState.requestAbort, isPending: false, isError: false, error: null }),
}));
vi.mock("@/lib/qrApi", () => ({
  getQrConfirmationsForJob: () => Promise.resolve([]),
  createQrConfirmation: vi.fn(),
  buildQrUrl: (t: string) => `https://x/${t}`,
}));

import { JobDetail } from "@/pages/JobDetail";

function makeJob(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    external_job_number: "AX-1001",
    status: "ready_for_pickup",
    vehicle_reg: "AB12 CDE",
    vehicle_make: "Ford", vehicle_model: "Transit", vehicle_colour: "White", vehicle_year: 2020,
    client_company: "Acme", client_name: "Acme", client_email: "acme@example.com",
    inspections: [],
    has_pickup_inspection: false,
    has_delivery_inspection: false,
    photos: [],
    driver_id: "d1",
    pickup_contact_name: "Pat Pickup", pickup_company: "Depot A",
    pickup_contact_phone: "+447700111", pickup_city: "Leeds", pickup_postcode: "LS1 1AA",
    delivery_contact_name: "Dan Delivery", delivery_company: "Depot B",
    delivery_contact_phone: "+447700222", delivery_city: "York", delivery_postcode: "YO1 1AA",
    ...overrides,
  };
}

function renderDetail() {
  return render(
    <MemoryRouter initialEntries={["/jobs/job-1"]}>
      <Routes>
        <Route path="/jobs/:jobId" element={<JobDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("JobDetail — driver action layout", () => {
  beforeEach(() => { mockJob = makeJob(); mockActiveJobs = []; role.isAdmin = false; role.isSuperAdmin = false; });

  it("surfaces the fixed primary action for an active job", () => {
    renderDetail();
    const cta = screen.getByRole("button", { name: /start pickup/i });
    expect(cta).toBeTruthy();
    expect(screen.queryByText(/next: start pickup/i)).toBeNull();
    expect(screen.getByTestId("job-primary-action-dock")).toContainElement(cta);
    // The next-step action precedes the route in keyboard navigation order.
    const collect = screen.getByText("Collect From");
    expect(cta.compareDocumentPosition(collect) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("gives each leg its own Contact and Navigate buttons", () => {
    renderDetail();
    expect(screen.getAllByRole("button", { name: /^contact$/i })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /navigate/i })).toHaveLength(2);
  });

  it("shows View POD (not a start action) for a review-only job", () => {
    mockJob = makeJob({ status: "pod_ready", has_pickup_inspection: true, has_delivery_inspection: true });
    renderDetail();
    expect(screen.getByRole("button", { name: /view pod/i })).toBeTruthy();
    expect(screen.getByText(/awaiting review/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start pickup/i })).toBeNull();
  });

  it("hides every POD button when the user's View PODs permission is off", () => {
    podPerm.value = false;
    try {
      mockJob = makeJob({ status: "pod_ready", has_pickup_inspection: true, has_delivery_inspection: true });
      renderDetail();
      expect(screen.queryByRole("button", { name: /view pod/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /pod report/i })).toBeNull();
    } finally {
      podPerm.value = true;
    }
  });

  it("shows the blocked reason and no primary CTA for a blocked job", () => {
    // "draft" is blocked but not a closed status; cancelled/archived/completed
    // show drivers the "Job closed" screen instead (see tests below).
    mockJob = makeJob({ status: "draft" });
    renderDetail();
    expect(screen.getByText(/blocked — not actionable/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start pickup/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /view pod/i })).toBeNull();
  });

  it("shows the locked screen to drivers for a completed job", () => {
    mockJob = makeJob({ status: "completed", has_pickup_inspection: true, has_delivery_inspection: true });
    renderDetail();
    expect(screen.getByText("Job completed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /view pod/i })).toBeNull();
  });

  it("shows 'Job closed' to drivers for an archived job", () => {
    mockJob = makeJob({ status: "archived" });
    renderDetail();
    expect(screen.getByText("Job closed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start pickup/i })).toBeNull();
  });

  it("renders inspections as read-only status, not action buttons", () => {
    renderDetail();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /evidence/i }), { button: 0, ctrlKey: false });
    expect(screen.getAllByText("Not yet due")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /start pickup/i })).toBeNull();
    expect(screen.queryByRole("tab", { name: /finance/i })).toBeNull();
  });

  it("keeps future delivery evidence neutral while missing pickup evidence is due", () => {
    mockJob = makeJob({ status: "in_transit", has_pickup_inspection: true });
    renderDetail();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /evidence/i }), { button: 0, ctrlKey: false });
    expect(screen.getAllByText("Missing")).toHaveLength(2);
    expect(screen.getAllByText("Not yet due")).toHaveLength(2);
  });

  it("isolates finance and admin controls from driver access even if priced data is present", () => {
    mockJob = makeJob({ total_price: 120 });
    renderDetail();
    expect(screen.queryByRole("tab", { name: /finance/i })).toBeNull();
    expect(screen.queryByText("£120.00")).toBeNull();
    expect(screen.queryByRole("button", { name: "Job actions" })).toBeNull();
    expect(screen.getByRole("button", { name: /expenses/i })).toBeVisible();
  });
  it("lets admins open finance, keeps actions separate and excludes privileged corrections", () => {
    role.isAdmin = true; mockJob = makeJob({ total_price: 120 });
    renderDetail();
    expect(screen.queryByText("£120.00")).toBeNull();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /finance/i }), { button: 0, ctrlKey: false });
    expect(screen.getByText("£120.00")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete Job" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Job actions" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit Job" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Advanced administration" })).toBeNull();
  });
  it("provides privileged correction entry only for super admins, not the inline override form", () => {
    role.isSuperAdmin = true;
    renderDetail();
    expect(screen.queryByTestId("super-admin-status-override")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Job actions" }));
    expect(screen.getByRole("button", { name: "Advanced administration" })).toBeVisible();
    expect(screen.queryByTestId("super-admin-status-override")).toBeNull();
  });

  it("keeps the request behind job options and requires deliberate confirmation", async () => {
    abortState.pending = null;
    abortState.requestAbort = vi.fn().mockResolvedValue({ requestId: "r1", duplicate: false });
    renderDetail();
    expect(screen.queryByRole("button", { name: /request abort/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Job options" }));
    fireEvent.click(screen.getByRole("button", { name: /request abort/i }));
    expect(abortState.requestAbort).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(abortState.requestAbort).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Job options" }));
    fireEvent.click(screen.getByRole("button", { name: /request abort/i }));
    fireEvent.click(screen.getByRole("button", { name: "Send abort request" }));
    await screen.findByRole("button", { name: /start pickup/i });
    expect(abortState.requestAbort).toHaveBeenCalledTimes(1);
    // The job is unchanged: the normal next step is still there.
    expect(screen.getByRole("button", { name: /start pickup/i })).toBeTruthy();
  });

  it("shows the pending request instead of the button, and keeps the job active", () => {
    abortState.pending = { requested_at: "2026-11-23T14:05:00Z" };
    try {
      renderDetail();
      expect(screen.getByText("Abort requested")).toBeTruthy();
      expect(screen.getByText(/23 Nov 2026, 14:05 GMT/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /request abort/i })).toBeNull();
      expect(screen.getByRole("button", { name: /start pickup/i })).toBeTruthy();
    } finally {
      abortState.pending = null;
    }
  });

  it("does not offer Request Abort once the vehicle has been collected", () => {
    mockJob = makeJob({ status: "pickup_complete", has_pickup_inspection: true });
    renderDetail();
    expect(screen.queryByRole("button", { name: /request abort/i })).toBeNull();
  });

  it("shows drivers 'Job aborted' and no actions once an admin has confirmed the Abort", () => {
    mockJob = makeJob({ status: "aborted" });
    renderDetail();
    expect(screen.getByText("Job aborted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start pickup/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /request abort/i })).toBeNull();
  });
});

it("opens the correct expenses after delivery and hides internal job codes", async () => {
  mockJob = makeJob({ external_job_number: null, has_pickup_inspection: true, has_delivery_inspection: true, status: "pod_ready" });
  render(<MemoryRouter initialEntries={[{ pathname: "/jobs/job-1", state: { checkExpensesFor: "job-1" } }]}>
    <Routes>
      <Route path="/jobs/:jobId" element={<JobDetail />} />
      <Route path="/expenses" element={<ExpenseDestination />} />
    </Routes>
  </MemoryRouter>);
  expect(await screen.findByText("All expenses logged?")).toBeTruthy();
  expect(screen.queryByText(/Job job-1/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add missing expenses" }));
  expect(await screen.findByText("Expenses for job-1")).toBeTruthy();
});

function ExpenseDestination() {
  const [params] = useSearchParams();
  return <p>Expenses for {params.get("jobId")}</p>;
}

describe("JobDetail — one-job-at-a-time lock", () => {
  const inProgress = { id: "job-2", external_job_number: "AX0104", status: "pickup_in_progress", driver_id: "d1" };
  beforeEach(() => {
    mockJob = makeJob();
    mockActiveJobs = [mockJob, inProgress];
    role.isAdmin = false; role.isSuperAdmin = false;
  });

  it("blocks a driver while their other job is in progress", () => {
    renderDetail();
    expect(screen.getByText("Blocked — Complete Job AX0104 first")).toBeTruthy();
    expect(screen.queryByTestId("job-primary-action-dock")).toBeNull();
    expect(screen.queryByTestId("admin-active-lock-warning")).toBeNull();
  });

  it.each([
    ["admin", { isAdmin: true, isSuperAdmin: false }],
    ["super admin", { isAdmin: false, isSuperAdmin: true }],
  ])("lets an %s continue with a warning", (_label, flags) => {
    Object.assign(role, flags);
    renderDetail();
    expect(screen.queryByText(/^Blocked/)).toBeNull();
    expect(screen.getByTestId("admin-active-lock-warning").textContent).toContain("AX0104");
    expect(screen.getByTestId("job-primary-action-dock")).toBeTruthy();
  });

  it("keeps an aborted job blocked for admins", () => {
    role.isSuperAdmin = true;
    mockJob = makeJob({ status: "aborted" });
    mockActiveJobs = [mockJob, inProgress];
    renderDetail();
    expect(screen.queryByTestId("job-primary-action-dock")).toBeNull();
    expect(screen.queryByTestId("admin-active-lock-warning")).toBeNull();
  });
});

describe("JobDetail — add missing photo", () => {
  beforeEach(() => { mockActiveJobs = []; role.isAdmin = false; role.isSuperAdmin = false; });

  const submitted = () => makeJob({
    status: "pickup_complete", has_pickup_inspection: true,
    inspections: [{ id: "i1", type: "pickup" }],
    photos: [{ id: "p1", type: "pickup_exterior_front", url: "https://x/p.jpg" }],
  });
  const openEvidence = () => {
    const tab = screen.queryByRole("tab", { name: /evidence/i });
    if (tab) { fireEvent.mouseDown(tab, { button: 0 }); fireEvent.click(tab); }
  };

  it("is offered to an admin and never to a driver", () => {
    mockJob = submitted();
    role.isAdmin = true;
    const { unmount } = renderDetail();
    openEvidence();
    expect(screen.getByRole("button", { name: "Add missing photo" })).toBeTruthy();
    expect(screen.getByText(/Missing: Collection rear, Collection driver side/)).toBeTruthy();
    unmount();
    role.isAdmin = false;
    renderDetail();
    openEvidence();
    expect(screen.queryByRole("button", { name: "Add missing photo" })).toBeNull();
  });
});

describe("JobDetail — opened from Driver Pay", () => {
  const JOB = `/jobs/job-1?from=${encodeURIComponent("/control/driver-pay?section=earnings")}`;
  function Where() { const [params] = useSearchParams(); return <output>{params.get("from")}</output>; }
  const show = () => render(<MemoryRouter initialEntries={[JOB]}><Routes><Route path="/jobs/:jobId" element={<JobDetail />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>);
  beforeEach(() => { mockJob = makeJob({ status: "pod_ready", has_pickup_inspection: true, has_delivery_inspection: true }); mockActiveJobs = []; role.isAdmin = false; role.isSuperAdmin = false; });

  it("sends the POD back to this job, not straight to Driver Pay", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /view pod/i }));
    expect(screen.getByRole("status")).toHaveTextContent(JOB);
  });
  it("sends an inspection back to this job as well, which keeps its own way back", () => {
    mockJob = makeJob();
    show();
    fireEvent.click(screen.getByRole("button", { name: /start pickup/i }));
    expect(screen.getByRole("status")).toHaveTextContent("/control/driver-pay?section=earnings");
  });
  it("sends corrections back to this job", async () => {
    role.isSuperAdmin = true; role.isAdmin = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: /actions/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Advanced administration/ }));
    expect(screen.getByRole("status")).toHaveTextContent(JOB);
  });
});
