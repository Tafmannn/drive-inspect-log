// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const update = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: () => ({ update: (v: unknown) => ({ eq: () => update(v) }) }),
  },
}));
vi.mock("@/lib/vehicleLookupApi", () => ({ lookupVehicle: vi.fn() }));

import { JobMotCompliancePanel } from "@/features/jobs/components/JobMotCompliancePanel";
import { DriverMotBanner } from "@/features/jobs/components/DriverMotBanner";
import { VehicleComplianceSummary, VehicleComplianceCard } from "@/features/jobs/components/VehicleComplianceCard";
import { motErrorMessage, withMotMessage } from "@/lib/motErrors";
import { viewFromJobDecision, canResolve, lookupMotView } from "@/features/jobs/lib/motView";
import { lookupVehicle, type VehicleLookupResult } from "@/lib/vehicleLookupApi";
import { addDays, todayInUk } from "../../supabase/functions/_shared/motComplianceEngine";

const today = todayInUk();
const base = { audience: "admin", registration: "AB21CDE", source: "DVSA", verified_at: new Date().toISOString(), rule_version: "mot-v2.2026-12-19", use_category: "standard", jurisdiction: "GB", mode: "enforce", warnings: [] };
const exempt = { ...base, movement_decision: "allowed", mot_status: "exempt", reasons: [], cover_until: addDays(today, 400), first_mot_due_date: addDays(today, 401), first_registration_date: "2025-01-10" };
const review = { ...base, movement_decision: "review_required", mot_status: "unverified", reasons: ["IMPORT_UNVERIFIED"], evidence_id: "e1" };
const expired = { ...base, movement_decision: "blocked", mot_status: "expired", reasons: ["MOT_EXPIRED"], certificate_expiry: addDays(today, -2), cover_until: addDays(today, -2) };

beforeEach(() => { rpc.mockReset(); update.mockReset(); vi.mocked(lookupVehicle).mockReset(); });

describe("admin MOT panel", () => {
  it("collapses a clear admin decision and restores its details on demand", async () => {
    rpc.mockResolvedValue({ data: exempt, error: null });
    const card = render(<JobMotCompliancePanel jobId="j1" collapseClear />);
    await waitFor(() => expect(card.container.querySelector("section")).toBeNull());
    card.rerender(<JobMotCompliancePanel jobId="j1" />);
    expect(screen.getByText("Axentra MOT cutoff (end of day)")).toBeTruthy();
  });

  it.each([expired, review])("keeps exceptions visible when collapsed ($mot_status)", async decision => {
    rpc.mockResolvedValue({ data: decision, error: null });
    render(<JobMotCompliancePanel jobId="j1" collapseClear />);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText("First MOT due")).toBeNull();
    if (decision === expired) expect(screen.getByText("Blocked — do not dispatch or move")).toBeVisible();
  });

  it("shows the approved exemption wording and the first MOT due date for admins", async () => {
    rpc.mockResolvedValue({ data: exempt, error: null });
    render(<JobMotCompliancePanel jobId="j1" />);
    expect(await screen.findByText("Exempt — MOT not yet required")).toBeVisible();
    expect(screen.getByText("MOT requirement satisfied")).toBeVisible();
    const [y, m, d] = exempt.first_mot_due_date.split("-");
    expect(screen.getByText(`${d}/${m}/${y}`)).toBeVisible();
    expect(screen.getByText("mot-v2.2026-12-19")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Resolve review/ })).toBeNull();
    expect(rpc).toHaveBeenCalledWith("get_job_mot_compliance", { p_job_id: "j1" });
  });

  it("never offers resolution for an expired MOT (no generic override)", async () => {
    rpc.mockResolvedValue({ data: expired, error: null });
    render(<JobMotCompliancePanel jobId="j1" />);
    expect(await screen.findByText("Blocked — do not dispatch or move")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Resolve/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /override/i })).toBeNull();
  });

  it("resolves a review-only result with evidence through the audited RPC", async () => {
    rpc.mockImplementation(async (fn: string) => fn === "get_job_mot_compliance"
      ? { data: review, error: null }
      : { data: { ...review, movement_decision: "allowed", reasons: [], resolution_id: "r1", cover_until: addDays(today, 30) }, error: null });
    render(<JobMotCompliancePanel jobId="j1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Resolve review with evidence" }));
    const submit = screen.getByRole("button", { name: "Record resolution" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Evidence type"), { target: { value: "import_documentation" } });
    fireEvent.change(screen.getByLabelText("Document reference"), { target: { value: "NOVA-12345" } });
    fireEvent.change(screen.getByLabelText("What the evidence shows"), { target: { value: "First registered abroad on 01/03/2024 per NOVA" } });
    fireEvent.change(screen.getByLabelText("Evidence covers until (inclusive)"), { target: { value: addDays(today, 30) } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("resolve_job_mot_review", {
      p_job_id: "j1", p_evidence_type: "import_documentation", p_evidence_reference: "NOVA-12345",
      p_reason: "First registered abroad on 01/03/2024 per NOVA", p_cover_until: addDays(today, 30),
    }));
    expect(await screen.findByText("MOT requirement satisfied (admin-verified evidence)")).toBeVisible();
  });

  it("explains a server refusal in plain English", async () => {
    rpc.mockImplementation(async (fn: string) => fn === "get_job_mot_compliance"
      ? { data: review, error: null } : { data: null, error: { message: "MOT_NOT_RESOLVABLE" } });
    render(<JobMotCompliancePanel jobId="j1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Resolve review with evidence" }));
    fireEvent.change(screen.getByLabelText("Evidence type"), { target: { value: "import_documentation" } });
    fireEvent.change(screen.getByLabelText("Document reference"), { target: { value: "NOVA-12345" } });
    fireEvent.change(screen.getByLabelText("What the evidence shows"), { target: { value: "Import paperwork checked" } });
    fireEvent.change(screen.getByLabelText("Evidence covers until (inclusive)"), { target: { value: addDays(today, 30) } });
    fireEvent.click(screen.getByRole("button", { name: "Record resolution" }));
    expect((await screen.findAllByRole("alert")).some(a => /cannot be resolved/.test(a.textContent ?? ""))).toBe(true);
  });

  it("changes the MOT category and reloads the decision", async () => {
    rpc.mockResolvedValue({ data: exempt, error: null });
    update.mockResolvedValue({ error: null });
    render(<JobMotCompliancePanel jobId="j1" />);
    fireEvent.change(await screen.findByLabelText("MOT category"), { target: { value: "one_year" } });
    await waitFor(() => expect(update).toHaveBeenCalledWith({ mot_use_category: "one_year" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
  });

  it("only treats review results with resolvable reasons as resolvable", () => {
    expect(canResolve(viewFromJobDecision(review))).toBe(true);
    expect(canResolve(viewFromJobDecision({ ...review, reasons: ["EVIDENCE_STALE"] }))).toBe(false);
    expect(canResolve(viewFromJobDecision({ ...review, reasons: ["IMPORT_UNVERIFIED", "NO_LOOKUP"] }))).toBe(false);
    expect(canResolve(viewFromJobDecision(expired))).toBe(false);
  });
});

describe("driver MOT banner", () => {
  const driver = (decision: string, mode = "enforce") => ({ data: { audience: "driver", movement_decision: decision, mot_status: "unverified", registration: "AB21CDE", mode }, error: null });
  it("tells the driver not to drive when movement is not allowed in enforce mode", async () => {
    rpc.mockResolvedValue(driver("review_required"));
    render(<DriverMotBanner jobId="j1" />);
    expect(await screen.findByText("Do not drive — contact admin")).toBeVisible();
    expect(screen.getByText(/still complete the inspection/)).toBeVisible();
  });
  it("shows nothing when movement is allowed or the lookup fails", async () => {
    rpc.mockResolvedValue(driver("allowed"));
    const { unmount } = render(<DriverMotBanner jobId="j1" />);
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(screen.queryByText("Do not drive — contact admin")).toBeNull();
    unmount();
    rpc.mockResolvedValue({ data: null, error: { message: "JOB_ACCESS_DENIED" } });
    render(<DriverMotBanner jobId="j1" />);
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Do not drive — contact admin")).toBeNull();
  });
});

describe("lookup view and redaction", () => {
  const valid: VehicleLookupResult = { success: true, registration: "AB21CDE", motStatus: "Valid", motExpiryDate: "2099-01-01", taxStatus: "Taxed", taxDueDate: "2099-02-01", checkedAt: new Date().toISOString() };
  it("keeps the combined driver row read-only even when details are requested", async () => {
    rpc.mockResolvedValue({ data: { ...exempt, audience: "driver" }, error: null });
    vi.mocked(lookupVehicle).mockResolvedValueOnce({ ...valid, taxStatus: "Untaxed",
      jobCompliance: { ...exempt, audience: "driver" } } as VehicleLookupResult);
    render(<VehicleComplianceCard jobId="j1" registration="AB21CDE" autoCheck compact detailsOpen />);
    expect(await screen.findByText("MOT Exempt")).toBeVisible();
    expect(screen.getByText("Road Tax · Untaxed")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/2099/)).toBeNull();
  });

  it("keeps a single driver stop when both checks block", async () => {
    rpc.mockResolvedValue({ data: { ...expired, audience: "driver" }, error: null });
    vi.mocked(lookupVehicle).mockResolvedValueOnce({ ...valid, jobCompliance: expired } as VehicleLookupResult);
    render(<VehicleComplianceCard jobId="j1" registration="AB21CDE" autoCheck compact />);
    expect(await screen.findByText("MOT Expired")).toBeVisible();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Do not drive — contact admin")).toBeVisible();
  });

  it("uses the redacted server decision for drivers and never shows dates", () => {
    const driverResult = { ...valid, motExpiryDate: null, compliance: { movementDecision: "review_required", motStatus: "unverified", needsRefresh: false } } as VehicleLookupResult;
    expect(lookupMotView(driverResult, "AB21CDE").audience).toBe("driver");
    render(<VehicleComplianceSummary registration="AB21CDE" result={driverResult} />);
    expect(screen.getByText("Do not drive — contact admin.")).toBeVisible();
    expect(screen.queryByText(/First MOT due/)).toBeNull();
    expect(screen.queryByText(/Do not drive — Do not drive/)).toBeNull();
  });
  it("prefers the stored job decision over the raw lookup", () => {
    const r = { ...valid, jobCompliance: expired } as VehicleLookupResult;
    expect(lookupMotView(r, "AB21CDE").motStatus).toBe("expired");
  });
  it("keeps a driver's job decision in the driver audience", () => {
    const r = { ...valid, jobCompliance: { audience: "driver", movement_decision: "review_required", mot_status: "unverified", mode: "enforce" } } as VehicleLookupResult;
    const view = lookupMotView(r, "AB21CDE");
    expect(view.audience).toBe("driver");
    render(<VehicleComplianceSummary registration="AB21CDE" result={r} />);
    expect(screen.queryByText("Do not dispatch")).toBeNull();
    expect(screen.getByText("Do not drive — contact admin.")).toBeVisible();
  });
  it("ignores server decisions for a different registration", () => {
    const r = { ...valid, registration: "ZZ99ZZZ", jobCompliance: exempt } as VehicleLookupResult;
    expect(lookupMotView(r, "AB21CDE").reasons).toContain("REGISTRATION_MISMATCH");
  });
  it("labels cached evidence after a failed live refresh with its original time", () => {
    const r = { success: false, registration: "AB21CDE", dvlaStatus: "unavailable", complianceSource: "cached_evidence",
      compliance: { motStatus: "valid", movementDecision: "allowed", reasons: [], warnings: [], source: "DVSA", coverUntil: "2099-01-01", certificateExpiry: "2099-01-01", firstMotDueDate: null, firstRegistrationDate: null, verifiedAt: new Date(Date.now() - 3_600_000).toISOString(), jurisdiction: "GB", useCategory: "standard" } } as VehicleLookupResult;
    render(<VehicleComplianceSummary registration="AB21CDE" result={r} />);
    expect(screen.getByText(/Live check failed — showing the last verified check/)).toBeVisible();
    expect(screen.getByText("Valid")).toBeVisible();
  });
  it("binds automatic checks to the job when a job is given", async () => {
    vi.mocked(lookupVehicle).mockResolvedValue(valid);
    const onResult = vi.fn();
    render(<VehicleComplianceCard registration="AB21CDE" autoCheck jobId="j1" onResult={onResult} />);
    await waitFor(() => expect(lookupVehicle).toHaveBeenCalledWith("AB21CDE", { reuseRecent: true, jobId: "j1" }));
    await waitFor(() => expect(onResult).toHaveBeenCalled());
  });
});

describe("MOT error messages", () => {
  it("maps each gate to a plain-English message", () => {
    expect(motErrorMessage({ message: "MOT_COMPLIANCE_BLOCKED", details: JSON.stringify({ gate: "driver_assignment" }) })).toMatch(/driver cannot be assigned.*fresh vehicle check/);
    expect(motErrorMessage({ message: "MOT_COMPLIANCE_BLOCKED", details: JSON.stringify({ gate: "movement" }) })).toMatch(/cannot be moved/);
    expect(motErrorMessage({ message: "MOT_COMPLIANCE_BLOCKED", details: "not json" })).toMatch(/does not allow this yet/);
    expect(motErrorMessage({ message: "duplicate key" })).toBeNull();
  });
  it("wraps only MOT refusals", () => {
    const other = { message: "something else" };
    expect(withMotMessage(other)).toBe(other);
    const wrapped = withMotMessage({ message: "MOT_COMPLIANCE_BLOCKED", details: JSON.stringify({ gate: "dispatch" }) });
    expect(wrapped).toBeInstanceOf(Error);
    expect((wrapped as Error).message).toMatch(/cannot be dispatched/);
  });
});
