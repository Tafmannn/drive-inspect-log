import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc } }));
import { CorrectionHistory, FinanceAlertsPanel, PartialCorrectionForm, SplitLegCheck } from "./components/Batch05Controls";

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const driver = { id: "driver-1", name: "Sam Driver", active: true };
const settlement = {
  id: "lock-1", driver_profile_id: driver.id, kind: "regular", approved_at: "2026-12-15T10:00:00Z", currency: "GBP", currency_exponent: 2,
  net_minor: "10000", vat_minor: "2000", gross_minor: "12000", due_minor: "12000", cash_minor: "0", credit_minor: "0", reduction_minor: "0",
  payment_status: "unpaid", has_hold: false, period: null,
  lines: [
    { id: "line-expense", source_kind: "expense", source_date: "2026-12-10", event_kind: "reimbursement", gross_minor: "12000", net_minor: "12000", vat_minor: "0", state: "payable" },
    { id: "line-plain", source_kind: "expense", source_date: "2026-12-11", event_kind: "segment", gross_minor: "5000", net_minor: "5000", vat_minor: "0", state: "payable" },
    { id: "line-earning", source_kind: "earning", source_date: "2026-12-12", event_kind: "segment", gross_minor: "100", net_minor: "100", vat_minor: "0", state: "held" },
    { id: "line-done", source_kind: "earning", source_date: "2026-12-12", event_kind: "segment", gross_minor: "100", net_minor: "100", vat_minor: "0", state: "corrected" },
  ],
  corrections: [] as { id: string; gross_delta: string; reduction_minor: string; created_at: string; reason: string }[],
};
const review = {
  currency: "GBP", currency_exponent: 2, correction_kind: "partial", fingerprint: "partial-hash",
  original: { net_minor: "10000", vat_minor: "2000", gross_minor: "12000" }, corrected: { net_minor: "7500", vat_minor: "1500", gross_minor: "9000" },
  gross_minor: "-3000", net_minor: "-2500", vat_minor: "-500", settlement_due_minor: "12000", reduction_minor: "3000", credit_minor: "0", additional_payable_minor: "0", source_state: "payable",
};
const args = (name: string) => mock.rpc.mock.calls.filter(c => c[0] === name).map(c => c[1]);
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { mock.rpc.mockReset(); });

describe("Batch 05b partial corrections", () => {
  it("reviews an exact corrected amount, then approves the reviewed fingerprint with evidence", async () => {
    mock.rpc.mockImplementation(async (name: string) => ({ data: name === "driver_pay_review_partial_correction" ? review : { id: "c1" }, error: null }));
    const refresh = vi.fn();
    wrap(<PartialCorrectionForm org="org-1" settlement={settlement} refresh={refresh} />);
    const select = screen.getByLabelText("Locked item");
    expect(select.querySelectorAll("option")).toHaveLength(3); // corrected lines are not offered
    fireEvent.change(select, { target: { value: "line-expense" } });
    change("Corrected reimbursement amount (GBP)", "75");
    expect(screen.queryByLabelText("Corrected VAT (GBP)")).toBeNull();
    expect(select.querySelector('option[value="line-earning"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review correction" }));
    expect(await screen.findByText("Partial correction")).toBeInTheDocument();
    expect(args("driver_pay_review_partial_correction")[0]).toEqual({ p_org_id: "org-1", p_line_id: "line-expense", p_corrected_net_minor: "7500", p_corrected_vat_minor: "0" });
    const approve = screen.getByRole("button", { name: "Approve correction" });
    expect(approve).toBeDisabled();
    change("Corrected evidence reference", "Revised receipt R-2");
    change("Review reference", "Finance review 18 Dec");
    change("Reason", "Receipt was overstated");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(approve);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const sent = args("driver_pay_approve_partial_correction")[0];
    expect(sent).toMatchObject({ p_line_id: "line-expense", p_corrected_net_minor: "7500", p_corrected_vat_minor: "0", p_fingerprint: "partial-hash", p_evidence_reference: "Revised receipt R-2", p_review_reference: "Finance review 18 Dec", p_reason: "Receipt was overstated" });
    expect(sent.p_request_id).toMatch(/[0-9a-f-]{36}/);
  });

  it("sends zero VAT for a no-VAT item, rejects inexact amounts and drops a review when the amount changes", async () => {
    mock.rpc.mockResolvedValue({ data: { ...review, correction_kind: "replacement" }, error: null });
    wrap(<PartialCorrectionForm org="org-1" settlement={settlement} refresh={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Locked item"), { target: { value: "line-plain" } });
    expect(screen.queryByLabelText("Corrected VAT (GBP)")).toBeNull();
    change("Corrected reimbursement amount (GBP)", "1.234");
    expect(screen.getByText(/at most 2 decimal places/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review correction" })).toBeDisabled();
    change("Corrected reimbursement amount (GBP)", "-2.50");
    expect(screen.getByRole("button", { name: "Review correction" })).toBeDisabled();
    change("Corrected reimbursement amount (GBP)", "2.50");
    fireEvent.click(screen.getByRole("button", { name: "Review correction" }));
    expect(await screen.findByText("Replacement amount")).toBeInTheDocument();
    expect(args("driver_pay_review_partial_correction")[0]).toMatchObject({ p_corrected_net_minor: "250", p_corrected_vat_minor: "0" });
    change("Corrected reimbursement amount (GBP)", "60");
    expect(screen.queryByRole("button", { name: "Approve correction" })).toBeNull();
  });

  it("shows correction history with type and corrected amount only when corrections exist", async () => {
    mock.rpc.mockResolvedValue({ data: [{ id: "c1", created_at: "2026-12-18T09:00:00Z", reason: "Overstated", gross_delta: "-3000", reduction_minor: "3000", correction_kind: "partial", corrected_gross_minor: "9000", original_gross_minor: "12000", evidence_reference: "R-2" }], error: null });
    const { unmount } = wrap(<CorrectionHistory org="org-1" settlement={settlement} />);
    expect(mock.rpc).not.toHaveBeenCalled();
    unmount();
    wrap(<CorrectionHistory org="org-1" settlement={{ ...settlement, corrections: [{ id: "c1", gross_delta: "-3000", reduction_minor: "3000", created_at: "2026-12-18", reason: "Overstated" }] }} />);
    expect(await screen.findByText("Partial correction")).toBeInTheDocument();
    expect(screen.getByText("£120.00 → £90.00")).toBeInTheDocument();
    expect(args("driver_pay_list_correction_details")[0]).toEqual({ p_org_id: "org-1", p_settlement_id: "lock-1" });
  });
});

describe("Batch 05c split-leg checks", () => {
  const leg = { segment_id: "seg-1", segment_no: 1, status: "verification_required", planned_road_miles: "60", proof_id: "proof-1", planned_by: "a", proof_recorded_by: "b", verification: null };
  it("records an independent check against the current proof", async () => {
    mock.rpc.mockImplementation(async (name: string) => ({ data: name === "driver_pay_list_split_legs" ? [leg] : { ...leg, status: "verified" }, error: null }));
    const refresh = vi.fn();
    wrap(<SplitLegCheck org="org-1" jobId="job-1" segmentId="seg-1" refresh={refresh} />);
    expect(await screen.findByText("Waiting for an independent check")).toBeInTheDocument();
    const record = screen.getByRole("button", { name: "Record check" });
    change("Road miles you confirmed", "60.x");
    change("Route evidence reference", "Map export M-1");
    change("Reason", "Checked route");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(record).toBeDisabled();
    change("Road miles you confirmed", "60.0");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(record).not.toBeDisabled();
    fireEvent.click(record);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(args("driver_pay_verify_split_leg")[0]).toMatchObject({ p_segment_id: "seg-1", p_proof_id: "proof-1", p_confirmed_road_miles: "60.0", p_outcome: "verified", p_route_evidence_reference: "Map export M-1", p_reason: "Checked route" });
  });
  it("offers no check until handovers exist, and none once verified", async () => {
    mock.rpc.mockResolvedValue({ data: [{ segment_id: "seg-1", status: "proof_required", planned_road_miles: "60" }], error: null });
    const { unmount } = wrap(<SplitLegCheck org="org-1" jobId="job-1" segmentId="seg-1" refresh={() => undefined} />);
    expect(await screen.findByText("Register signed handovers first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record check" })).toBeNull();
    unmount();
    mock.rpc.mockResolvedValue({ data: [{ ...leg, status: "verified", verification: { id: "v", outcome: "verified", confirmed_road_miles: "60", route_evidence_reference: "M", verified_by: "c", verified_at: "2026-12-18T10:00:00Z", current: true } }], error: null });
    wrap(<SplitLegCheck org="org-1" jobId="job-1" segmentId="seg-1" refresh={() => undefined} />);
    expect(await screen.findByText("Independently checked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record check" })).toBeNull();
  });
});

describe("Batch 05d finance alerts", () => {
  it("lists alerts in readable terms for the chosen range", async () => {
    mock.rpc.mockResolvedValue({ data: [{ code: "payment_reversed", severity: "high", occurred_at: "2026-12-17T23:10:00Z", driver_profile_id: driver.id, entity_type: "payment", entity_id: "p1", currency: "GBP", currency_exponent: 2, amount_minor: "5000", detail: {} }], error: null });
    wrap(<FinanceAlertsPanel org="org-1" drivers={[driver]} />);
    expect(await screen.findByText("Bank transfer reversed")).toBeInTheDocument();
    expect(screen.getByText("Sam Driver")).toBeInTheDocument();
    expect(screen.getByText("£50.00")).toBeInTheDocument();
    const sent = args("driver_pay_finance_alerts")[0];
    expect(sent.p_org_id).toBe("org-1");
    expect(sent.p_from < sent.p_to).toBe(true);
  });
  it("does not query an inverted range and reports an empty period plainly", async () => {
    mock.rpc.mockResolvedValue({ data: [], error: null });
    wrap(<FinanceAlertsPanel org="org-1" drivers={[driver]} />);
    expect(await screen.findByText("Nothing unusual in this period.")).toBeInTheDocument();
    const calls = mock.rpc.mock.calls.length;
    change("From", "2099-01-01");
    expect(screen.getByText("Choose a start date on or before the end date.")).toBeInTheDocument();
    expect(mock.rpc.mock.calls.length).toBe(calls);
  });
});
