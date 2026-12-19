import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { EarningCorrectionReview, LockedSettlement } from "./workspaceApi";

const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc } }));
import { VerifiedEarningCorrection } from "./components/VerifiedEarningCorrection";

const settlement: LockedSettlement = {
  id: "lock", driver_profile_id: "driver", kind: "regular", approved_at: "2026-12-15T10:00:00Z",
  currency: "GBP", currency_exponent: 2, net_minor: "2000", vat_minor: "0", gross_minor: "2000",
  due_minor: "2000", cash_minor: "0", credit_minor: "0", reduction_minor: "0", payment_status: "unpaid",
  has_hold: false, period: null, corrections: [],
  lines: [
    { id: "earning", source_kind: "earning", event_kind: "segment", source_date: "2026-12-14", gross_minor: "2000", net_minor: "2000", vat_minor: "0", state: "payable" },
    { id: "retainer", source_kind: "earning", event_kind: "retainer", source_date: "2026-12-14", gross_minor: "2000", net_minor: "2000", vat_minor: "0", state: "payable" }
  ],
};
const initial: EarningCorrectionReview = {
  job_id: "job", agreement_version_id: "version", original_facts: { approved_hours: "2" }, documents: [{ id: "doc", filename: "timesheet.pdf", stage: "delivery", captured_at: "2026-12-14T09:00:00Z" }],
  proposal: null, preview: null, issue: null
};
const proposed = (own: boolean): EarningCorrectionReview => ({
  ...initial, proposal: { id: "proposal", document_id: "doc", approved_facts: { approved_hours: "3" }, reason: "Correct hours", recorded_by: "admin-A", recorded_at: "2026-12-15T09:00:00Z", is_own: own },
  preview: { fingerprint: "review", correction_kind: "replacement", original: { net_minor: "2000", vat_minor: "0", gross_minor: "2000" }, corrected: { net_minor: "3000", vat_minor: "0", gross_minor: "3000" }, gross_minor: "1000", net_minor: "1000", vat_minor: "0", settlement_due_minor: "2000", reduction_minor: "0", credit_minor: "0", additional_payable_minor: "1000", source_state: "payable", currency: "GBP", currency_exponent: 2 }
});
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function open(refresh = vi.fn()) {
  render(<MemoryRouter><VerifiedEarningCorrection org="org" settlement={settlement} refresh={refresh} /></MemoryRouter>);
  fireEvent.click(screen.getByText("Recalculate locked earnings", { exact: true }));
  change("Locked earning", "earning");
  fireEvent.click(screen.getByRole("button", { name: "Load earning correction" }));
  return refresh;
}
beforeEach(() => mock.rpc.mockReset());

describe("Verified earning corrections", () => {
  it("sends only corrected facts and an actual evidence reference; the proposer cannot approve", async () => {
    mock.rpc.mockImplementation(async (name: string) => ({ data: name === "driver_pay_get_earning_correction" ? initial : proposed(true), error: null }));
    open();
    await screen.findByText("Record corrected work facts");
    expect(screen.getByLabelText("Locked earning").querySelector('option[value="retainer"]')).toBeNull();
    fireEvent.click(screen.getByText("Record corrected work facts"));
    change("Supporting job document", "doc");
    change("Approved working hours", "3");
    change("Reason for correction", "Correct hours");
    expect(screen.getByRole("button", { name: "Save verified recalculation" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save verified recalculation" }));
    expect(await screen.findByText(/Waiting for a different administrator/)).toBeInTheDocument();
    expect(mock.rpc.mock.calls[1][0]).toBe("driver_pay_propose_earning_correction");
    expect(mock.rpc.mock.calls[1][1]).toEqual({ p_org_id: "org", p_line_id: "earning", p_approved_facts: { approved_hours: "3" }, p_document_id: "doc", p_reason: "Correct hours", p_request_id: expect.any(String) });
    expect(screen.queryByText("Approve recalculated difference")).toBeNull();
  });

  it("posts only the reviewed server calculation after independent confirmation", async () => {
    mock.rpc.mockImplementation(async (name: string) => ({ data: name === "driver_pay_get_earning_correction" ? proposed(false) : { id: "correction" }, error: null }));
    const refresh = open();
    const button = await screen.findByRole("button", { name: "Approve recalculated difference" });
    expect(button).toBeDisabled();
    change("Independent review reference", "Timesheet checked");
    change("Approval reason", "Verified hours");
    fireEvent.click(screen.getByRole("checkbox", { name: /independently checked/ }));
    fireEvent.click(button);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(mock.rpc.mock.calls[1][1]).toMatchObject({ p_line_id: "earning", p_corrected_net_minor: "3000", p_corrected_vat_minor: "0", p_evidence_reference: "doc", p_fingerprint: "review", p_review_reference: "Timesheet checked", p_reason: "Verified hours" });
  });

  it("blocks approval for a stale calculation", async () => {
    mock.rpc.mockResolvedValue({ data: { ...proposed(false), preview: null, issue: "DRIVER_PAY_CORRECTION_EVIDENCE_CHANGED" }, error: null });
    open();
    expect(await screen.findByText(/correction evidence changed/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve recalculated difference" })).toBeNull();
  });
});

it("shows the combined change and explicitly acknowledges the linked guarantee", async () => {
  const data = proposed(false);
  const linked = { original: { gross_minor: "500" }, corrected: { gross_minor: "0" }, gross_minor: "-500", reduction_minor: "500", credit_minor: "0", additional_payable_minor: "0" };
  mock.rpc.mockResolvedValue({ data: { ...data, preview: { ...data.preview, linked, combined_minor: "500", credit_offset_minor: "0" } }, error: null });
  const refresh = open();
  expect(await screen.findByText("Combined change to earnings £5.00")).toBeInTheDocument();
  expect(screen.getByText("Top-up £5.00 → £0.00")).toBeInTheDocument();
  change("Independent review reference", "Check");
  change("Approval reason", "Verified");
  fireEvent.click(screen.getByRole("checkbox", { name: /independently checked/ }));
  fireEvent.click(screen.getByRole("button", { name: "Approve recalculated difference" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(mock.rpc.mock.calls[1][1].p_fingerprint).toBe("linked:review");
});

it("reopens the last verified amount and locates an unlocked day's draft", async () => {
  const resolveDay = vi.fn();
  const line = { ...settlement.lines[0], state: "corrected", can_revise: true, current_gross_minor: "3000" };
  mock.rpc.mockResolvedValue({ data: { ...initial, unlocked_day: { id: "day-id", date: "2026-12-14" } }, error: null });
  render(<MemoryRouter><VerifiedEarningCorrection org="org" settlement={{ ...settlement, lines: [line] }} refresh={vi.fn()} resolveDay={resolveDay} /></MemoryRouter>);
  fireEvent.click(screen.getByText("Recalculate locked earnings"));
  expect(screen.getByRole("option", {name: /£30.00/})).toBeInTheDocument();
  change("Locked earning", "earning");
  fireEvent.click(screen.getByRole("button", {name: "Load earning correction"}));
  fireEvent.click(await screen.findByRole("button", {name: "Find original settlement draft"}));
  expect(resolveDay).toHaveBeenCalledWith("day-id");
  expect(mock.rpc).toHaveBeenCalledTimes(1);
});
