/**
 * Approving an earning posts money that only a correction can change, so the person
 * must see the amount first. If it can't be worked out, approval has to wait.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ rpc: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: server.rpc } }));
import { EarningsPanel } from "./components/EarningsPanel";

const gbp = { currency: "GBP", currency_exponent: 2 };
const work = { id: "work-1", job_id: "job-1", job_reference: "SAMPLE-1", segment_id: "leg-1", driver_profile_id: "driver-1", work_date: "2026-12-10", evidence_fingerprint: "hash", review_state: "pending", source_state: "current", agreement_version_id: "version-7", calculation_context: { event: "segment", planned_miles: "175" } };
const posting = { ...gbp, vat_mode: "none", net_minor: "6250", vat_minor: "0", gross_minor: "6250", lines: [{ kind: "per_job", amount_minor: "2500" }, { kind: "per_mile", amount_minor: "3750" }], deferred_components: [] };
const refused = (message: string) => ({ __error: { message } });

function open(answers: Record<string, unknown> = {}) {
  server.answers = { driver_pay_list_work_records: [work], driver_pay_list_earnings: [], driver_pay_preview_agreement: posting, ...answers };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><EarningsPanel org="org-1" drivers={[{ id: "driver-1", name: "Sample Driver", active: true }]} jobs={[]} refresh={() => void client.invalidateQueries()} /></QueryClientProvider></MemoryRouter>);
}
const sent = (name: string) => server.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const approve = () => screen.getByRole("button", { name: /^Approve earning/ });

beforeEach(() => {
  server.rpc.mockReset();
  server.rpc.mockImplementation(async (name: string) => {
    const answer = await (server.answers[name] ?? []) as { __error?: unknown };
    return answer.__error ? { data: null, error: answer.__error } : { data: answer, error: null };
  });
});

describe("approving one job's earning", () => {
  it("shows what will be posted and how it is made up, from the saved inputs the server posts", async () => {
    open();
    type(await screen.findByLabelText("Evidence approval reason"), "Checked");
    const button = await screen.findByRole("button", { name: "Approve earning · £62.50" });
    const cell = button.closest("td")!;
    expect(cell).toHaveTextContent(/per job£25\.00/);
    expect(cell).toHaveTextContent(/per mile£37\.50/);
    expect(sent("driver_pay_preview_agreement")).toEqual([{ p_org_id: "org-1", p_agreement_version_id: "version-7", p_context: work.calculation_context }]);
    expect(sent("driver_pay_approve_segment_evidence")).toEqual([]);
    fireEvent.click(button);
    await waitFor(() => expect(sent("driver_pay_approve_segment_evidence")).toHaveLength(1));
  });

  it("can't be approved while the amount is still being worked out", async () => {
    open({ driver_pay_preview_agreement: new Promise(() => {}) });
    type(await screen.findByLabelText("Evidence approval reason"), "Checked");
    expect(screen.getByText("Working out the amount…")).toBeInTheDocument();
    expect(approve()).toBeDisabled();
  });

  it.each([
    ["the check fails", refused("TypeError: Failed to fetch"), /connection was lost/i],
    ["a pay fact is missing", refused("DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:approved_wait_hours"), /Total waiting hours/],
    ["the person may not preview pay", refused("PERMISSION_DENIED: driver_pay.calculation.preview"), /Ask a super admin/],
    ["the answer has no amount", { ...gbp, lines: [] }, /no amount/i],
  ])("can't be approved, says why and offers another go when %s", async (_when, answer, why) => {
    open({ driver_pay_preview_agreement: answer });
    type(await screen.findByLabelText("Evidence approval reason"), "Checked");
    expect(await screen.findByRole("alert")).toHaveTextContent(why);
    expect(approve()).toBeDisabled();
    expect(screen.queryByText(/£0\.00/)).toBeNull();
    server.answers.driver_pay_preview_agreement = posting;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Approve earning · £62.50" })).toBeEnabled();
    expect(screen.getByLabelText("Evidence approval reason")).toHaveValue("Checked");
  });

  it("shows a genuine zero as £0.00, and VAT when there is any", async () => {
    open({ driver_pay_preview_agreement: { ...posting, net_minor: "0", gross_minor: "0", lines: [{ kind: "abort", amount_minor: "0" }] } });
    type(await screen.findByLabelText("Evidence approval reason"), "Checked");
    expect(await screen.findByRole("button", { name: "Approve earning · £0.00" })).toBeEnabled();
  });

  it("shows VAT so the parts add up to the total", async () => {
    open({ driver_pay_preview_agreement: { ...posting, vat_mode: "exclusive", vat_minor: "1250", gross_minor: "7500" } });
    const button = await screen.findByRole("button", { name: "Approve earning · £75.00" });
    expect(button.closest("td")).toHaveTextContent(/VAT£12\.50/);
  });
});

describe("approving a day or retainer", () => {
  const review = { fingerprint: "period-hash", agreement_version_id: "version-7", context: { event: "day", scope_confirmed: true, day_other_base_minor: "0" } };
  async function reviewDay() {
    const section = within(screen.getByText("Daily / retainer entitlement").closest("section")!);
    type(section.getByLabelText("Driver"), "driver-1");
    type(section.getByLabelText("Period start"), "2026-12-10");
    fireEvent.click(section.getByRole("button", { name: "Review period" }));
    await section.findByText("Source set reviewed.");
    type(section.getByLabelText("Evidence / agreement reference"), "Agreement");
    type(section.getByLabelText("Reason"), "Checked");
    return section;
  }

  it("shows the amount, works it out again when the day fraction changes, and posts what was shown", async () => {
    open({ driver_pay_list_work_records: [], driver_pay_review_aggregate: review, driver_pay_preview_agreement: { ...posting, gross_minor: "15000", lines: [{ kind: "per_day", amount_minor: "15000" }] } });
    const section = await reviewDay();
    expect(await section.findByRole("button", { name: "Approve entitlement · £150.00" })).toBeEnabled();
    server.answers.driver_pay_preview_agreement = new Promise((done) => setTimeout(() => done({ ...posting, gross_minor: "7500", lines: [{ kind: "per_day", amount_minor: "7500" }] }), 30));
    type(section.getByLabelText("Approved day fraction"), "0.5");
    expect(section.getByRole("button", { name: /^Approve entitlement/ })).toBeDisabled();
    const button = await section.findByRole("button", { name: "Approve entitlement · £75.00" });
    expect(sent("driver_pay_preview_agreement").at(-1)).toMatchObject({ p_agreement_version_id: "version-7", p_context: { ...review.context, day_fraction: "0.5" } });
    fireEvent.click(button);
    await waitFor(() => expect(sent("driver_pay_approve_aggregate")).toEqual([expect.objectContaining({ p_day_fraction: "0.5", p_source_fingerprint: "period-hash" })]));
  });

  it("can't be approved when the fraction isn't one the agreement allows", async () => {
    open({ driver_pay_list_work_records: [], driver_pay_review_aggregate: review, driver_pay_preview_agreement: refused("DRIVER_PAY_CALC_INVALID_DAY_FRACTION") });
    const section = await reviewDay();
    expect(await section.findByRole("alert")).toHaveTextContent(/above 0 and up to 1/);
    expect(section.getByRole("button", { name: /^Approve entitlement/ })).toBeDisabled();
  });

  const part = { fingerprint: "week-hash", agreement_version_id: "version-7", period_start: "2026-12-02", context: { event: "retainer", retainer_period: "week", retainer_days: "5", retainer_period_days: "7" } };
  async function reviewWeek(answers: Record<string, unknown>) {
    open({ driver_pay_list_work_records: [], driver_pay_preview_agreement: { ...posting, gross_minor: "42857", lines: [{ kind: "retainer", amount_minor: "42857" }] }, ...answers });
    const section = within(screen.getByText("Daily / retainer entitlement").closest("section")!);
    type(section.getByLabelText("Period kind"), "week");
    type(section.getByLabelText("Driver"), "driver-1");
    type(section.getByLabelText("Period start"), "2026-11-30");
    fireEvent.click(section.getByRole("button", { name: "Review period" }));
    await section.findByRole("button", { name: "Approve entitlement · £428.57" });
    return section;
  }

  it("says why a retainer pays only part of its week, and posts the reviewed share", async () => {
    const section = await reviewWeek({ driver_pay_review_aggregate: { ...part, replaces: [] } });
    expect(section.getByText(/first pay date is/)).toHaveTextContent("This driver's first pay date is 02/12/2026, so this week pays 5 of its 7 days. Jobs before that date aren't counted.");
    expect(section.queryByText(/This replaces/)).toBeNull();
    type(section.getByLabelText("Evidence / agreement reference"), "Agreement");
    type(section.getByLabelText("Reason"), "Checked");
    fireEvent.click(section.getByRole("button", { name: /^Approve entitlement/ }));
    await waitFor(() => expect(sent("driver_pay_approve_aggregate")).toEqual([expect.objectContaining({ p_period_kind: "week", p_period_start: "2026-11-30", p_day_fraction: null, p_source_fingerprint: "week-hash" })]));
    expect(sent("driver_pay_preview_agreement").at(-1)).toMatchObject({ p_context: part.context });
  });

  it("says what a new approval replaces after the first pay date changed", async () => {
    const section = await reviewWeek({ driver_pay_review_aggregate: { ...part, replaces: [{ ...gbp, gross_minor: "60000", adjustments_minor: "2500" }] } });
    expect(section.getByText(/This replaces/)).toHaveTextContent("This replaces the £600.00 approved before the first pay date changed. That amount won't be paid. Its adjustments of £25.00 won't be either, so add them again if they still apply.");
  });

  it("leaves a whole week or month unexplained, and tells the ledger's reader what a replaced one needs", async () => {
    const earning = { ...gbp, id: "earning-1", driver_profile_id: "driver-1", event_kind: "retainer", period_start: "2026-11-30", period_end: "2026-12-06", net_minor: "60000", vat_minor: "0", gross_minor: "60000", settled: false, to_settle: false, eligibility: "held:DRIVER_PAY_RETAINER_START_CHANGED" };
    const section = await reviewWeek({ driver_pay_list_earnings: [earning], driver_pay_review_aggregate: { ...part, context: { event: "retainer", retainer_period: "week" }, replaces: [] } });
    expect(section.queryByText(/first pay date/)).toBeNull();
    expect((await screen.findByText(/The first pay date changed after this retainer was approved/)).closest("tr")).toHaveTextContent("£600.00");
    expect(screen.getByText(/0 payable/)).toBeInTheDocument();
  });
});
