/**
 * Earnings lists every finished job still waiting, and asks whether the driver has been paid for the ones
 * ticked. A job already paid must never be approved into a settlement by mistake, or shown as costing nothing.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ rpc: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: server.rpc } }));
import { EarningsPanel } from "./components/EarningsPanel";
import { FinanceReportsPanel } from "./components/FinanceReportsPanel";
import { PaymentHistoryPanel } from "./components/PaymentHistoryPanel";
import { londonDate, type JobCost } from "./workspaceApi";

const gbp = (gross_minor: string) => ({ currency: "GBP", currency_exponent: 2, gross_minor });
const job = (id: string, driver = "d1", extra: Record<string, unknown> = {}) => ({
  id, run_id: `${id}-run`, reference: id.toUpperCase(), vehicle_reg: `REG ${id}`, job_date: "2026-11-19", status: "completed", driver_profile_id: driver, planned_miles: "123.4",
  segment_count: 1, direct_earnings: [], logged_expenses: [], segments: [{ id: `${id}-leg`, segment_no: 1, planned_miles: "123.4", driver_profile_id: driver, agreement_version_id: "v1" }], ...extra,
}) as unknown as JobCost;
const priced = (id: string, pence: string) => ({ segment: `${id}-leg`, job: id, ref: id.toUpperCase(), fingerprint: `${id}-print`, amount: gbp(pence) });
const item = (id: string, pence: string) => ({ segment: `${id}-leg`, fingerprint: `${id}-print`, amount: gbp(pence) });
const unsigned = { segment: "ax3-leg", job: "ax3", ref: "AX3", issue: "DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED" };
const earning = { ...gbp("6412"), id: "e1", segment_id: "ax9-leg", paid_outside: false, driver_profile_id: "d1", event_kind: "segment", period_start: "2026-12-24", period_end: "2026-12-24", eligibility: "payable", job_reference: "AX9" };
const mark = { id: "m1", job_id: "ax8", reference: "AX8", vehicle_reg: "REG", job_date: "2026-11-19", driver_profile_id: "d1", paid_on: "2026-11-28", method: "cash", reason: "Cash in November", amount: gbp("4702") };

function open(answers: Record<string, unknown> = {}, dated: JobCost[] = []) {
  server.answers = { driver_pay_jobs_to_review: [job("ax1"), job("ax2"), job("ax3")], driver_pay_standard_review: [priced("ax1", "4702"), priced("ax2", "3043"), unsigned], ...answers };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><EarningsPanel org="o1" drivers={[{ id: "d1", name: "First Driver", active: true }, { id: "d2", name: "Second Driver", active: true }]} jobs={dated} refresh={() => void client.invalidateQueries()}/></QueryClientProvider></MemoryRouter>);
}
const section = (title: RegExp) => within(screen.getByRole("heading", { name: title }).closest("section")!);
const sent = (name: string) => server.rpc.mock.calls.filter(([n]) => n === name).map(([, args]) => args as Record<string, unknown>);
const fill = (label: string | RegExp, value: string, within_: Pick<typeof screen, "getByLabelText"> = screen) => fireEvent.change(within_.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp, within_: Pick<typeof screen, "getByRole"> = screen) => fireEvent.click(within_.getByRole("button", { name }));
const tick = async (...refs: string[]) => { for (const ref of refs) { await waitFor(() => expect(screen.getByLabelText(`Tick ${ref}`)).toBeEnabled()); fireEvent.click(screen.getByLabelText(`Tick ${ref}`)); } };

beforeEach(() => {
  server.rpc.mockReset();
  server.rpc.mockImplementation(async (name: string) => {
    const answer = server.answers[name] as { __error?: string } | undefined;
    return answer?.__error ? { data: null, error: { message: answer.__error } } : { data: answer ?? [], error: null };
  });
});

describe("finished jobs to check", () => {
  it("shows every waiting job with its registration, date, miles and pay, without opening anything", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Finished jobs to check (3)" })).toBeInTheDocument();
    const rows = section(/Finished jobs/).getAllByRole("listitem");
    await waitFor(() => expect(rows[0]).toHaveTextContent("£47.02"));
    expect(rows[0]).toHaveTextContent("AX1REG ax1£47.0219/11/2026 · 123.4 mi");
    expect(rows[2]).toHaveTextContent("Can't be approved yet. Delivery signatures are missing.");
    expect(rows[2]).not.toHaveTextContent("£");
    expect(section(/Finished jobs/).queryByText(/already been paid/)).toBeNull();
  });

  it("asks before doing anything, then approves the jobs not paid yet and leaves out the one that can't be", async () => {
    open();
    await tick("AX1", "AX2", "AX3");
    expect(screen.getByRole("group", { name: "Has First Driver already been paid for these 3 jobs?" })).toBeInTheDocument();
    for (const choice of screen.getAllByRole("radio")) expect(choice).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /^(Approve|Mark) \d/ })).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Not paid yet/));
    expect(screen.getByText("AX3 can't be approved here, so it stays on this list.")).toBeInTheDocument();
    fill("What did you check?", "Checked handover");
    click("Approve 2 jobs · £77.45");
    expect(await screen.findByText("2 jobs approved. The pay is ready for a settlement.")).toBeInTheDocument();
    expect(sent("driver_pay_approve_standard")).toEqual([expect.objectContaining({ p_org_id: "o1", p_driver_profile_id: "d1", p_items: [item("ax1", "4702"), item("ax2", "3043")], p_reason: "Checked handover" })]);
    expect(sent("driver_pay_mark_paid_outside")).toEqual([]);
  });

  it("marks jobs as already paid with the pay shown, and never invents an amount for one without", async () => {
    open();
    await tick("AX1", "AX3");
    fireEvent.click(screen.getByLabelText(/^Already paid/));
    expect(screen.getByText(/had the full £47.02/)).toBeInTheDocument();
    expect(screen.getByText(/AX3: the pay can't be approved yet, so the cost of this job stays unknown/)).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Mark 2 jobs as already paid" });
    fill("Date paid", "2026-11-28"); fill("How it was paid", "cash"); fill("Bank reference or note", "Cash");
    expect(save).toBeDisabled();
    fill("Bank reference or note", "Cash in November"); fill("Date paid", "2999-01-01");
    expect(save).toBeDisabled();
    fill("Date paid", londonDate());
    server.answers.driver_pay_jobs_to_review = [job("ax2")];
    server.answers.driver_pay_standard_review = [priced("ax2", "3043")];
    fireEvent.click(save);
    expect(await screen.findByText("2 jobs marked as already paid. Nothing more is owed for them.")).toBeInTheDocument();
    expect(sent("driver_pay_mark_paid_outside")).toEqual([expect.objectContaining({ p_org_id: "o1", p_driver_profile_id: "d1", p_items: [item("ax1", "4702"), { segment: "ax3-leg" }], p_paid_on: londonDate(), p_method: "cash", p_reason: "Cash in November" })]);
    expect(sent("driver_pay_approve_standard")).toEqual([]);
    expect(await screen.findByRole("heading", { name: "Finished jobs to check (1)" })).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("says what is still missing while a save button is grey", async () => {
    open({ driver_pay_list_paid_outside: [mark] });
    await tick("AX1");
    fireEvent.click(screen.getByLabelText(/^Not paid yet/));
    const panel = section(/Finished jobs/);
    fill("What did you check?", "Pay");
    expect(panel.getByText("Still needed: a note of at least 5 characters.")).toBeInTheDocument();
    fill("What did you check?", "Checked handover");
    expect(panel.queryByText(/^Still needed/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Already paid/));
    expect(panel.getByText("Still needed: the date paid, how it was paid, a note of at least 5 characters.")).toBeInTheDocument();
    fill("Date paid", "2999-01-01"); fill("How it was paid", "bank"); fill("Bank reference or note", "Pay");
    expect(panel.getByText("Still needed: a date that isn't in the future, a note of at least 5 characters.")).toBeInTheDocument();
    fill("Date paid", "2026-12-21"); fill("Bank reference or note", "Paid 21 Dec");
    expect(panel.queryByText(/^Still needed/)).toBeNull();
    expect(screen.getByRole("button", { name: "Mark 1 job as already paid" })).toBeEnabled();
    expect(section(/^Already paid/).getByText("Still needed: a reason of at least 5 characters.")).toBeInTheDocument();
  });

  it("drops a tick when the pay changes, so nobody approves an amount they haven't seen", async () => {
    open();
    await tick("AX1");
    fireEvent.click(screen.getByLabelText(/^Not paid yet/));
    fill("What did you check?", "Checked handover");
    server.answers.driver_pay_approve_standard = { __error: "DRIVER_PAY_BATCH_CHANGED" };
    server.answers.driver_pay_standard_review = [priced("ax1", "9999")];
    click("Approve 1 job · £47.02");
    await waitFor(() => expect(section(/Finished jobs/).getByText("£99.99")).toBeInTheDocument());
    expect(screen.getByLabelText("Tick AX1")).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /^Approve \d/ })).toBeNull();
  });

  it("keeps the jobs listed but locked when their pay can't be worked out", async () => {
    open({ driver_pay_standard_review: { __error: "Offline" } });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    for (const ref of ["AX1", "AX2", "AX3"]) expect(screen.getByLabelText(`Tick ${ref}`)).toBeDisabled();
  });

  it("never lists other jobs in its place when the server's list can't be loaded", async () => {
    open({ driver_pay_jobs_to_review: { __error: "Offline" } }, [job("ax4", "d1", { status: "in_progress" })]);
    expect(await screen.findByText(/Finished jobs waiting for pay couldn't be loaded/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Finished jobs to check/ })).toBeNull();
    expect(screen.queryByLabelText("Tick AX4")).toBeNull();
    expect(screen.getByRole("option", { name: /AX4/ })).toBeInTheDocument();
  });

  it("lists split jobs and jobs without an agreement, but doesn't offer them here", async () => {
    const leg = job("ax5").segments[0];
    open({ driver_pay_jobs_to_review: [job("ax5", "d1", { segment_count: 2, segments: [leg, { ...leg, id: "ax5-leg2" }] }), job("ax6", "d1", { segments: [{ ...leg, agreement_version_id: null }] }), job("ax7", "d1", { status: "aborted" })], driver_pay_standard_review: [] });
    expect(await screen.findByText("Split job. Use Evidence review below for each leg.")).toBeInTheDocument();
    expect(await screen.findByText("No agreement covers this job.")).toBeInTheDocument();
    expect(screen.getByLabelText("Tick AX5")).toBeDisabled();
    expect(screen.getByLabelText("Tick AX6")).toBeDisabled();
    await tick("AX7");
    expect(screen.getByLabelText(/^Not paid yet/)).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^Approve \d/ })).toBeNull();
  });

  it("keeps each driver's jobs apart", async () => {
    open({ driver_pay_jobs_to_review: [job("ax1"), job("bx1", "d2")] });
    const whose = await screen.findByLabelText("Whose jobs");
    expect(within(whose).getAllByRole("option").map(o => o.textContent)).toEqual(["First Driver (1)", "Second Driver (1)"]);
    await tick("AX1");
    server.answers.driver_pay_standard_review = [priced("bx1", "1000")];
    fill("Whose jobs", "d2");
    await tick("BX1");
    expect(screen.getByRole("group", { name: "Has Second Driver already been paid for this job?" })).toBeInTheDocument();
    expect(sent("driver_pay_standard_review").at(-1)).toMatchObject({ p_driver_profile_id: "d2", p_segments: ["bx1-leg"] });
  });

  it("points from a long list to the question, until it is answered", async () => {
    const scroll = vi.fn(); Element.prototype.scrollIntoView = scroll;
    open();
    await tick("AX1");
    click("1 job ticked · Paid or not paid?");
    expect(scroll).toHaveBeenCalled();
    expect(screen.getByRole("group", { name: /already been paid for this job/ })).toHaveFocus();
    fireEvent.click(screen.getByLabelText(/^Already paid/));
    expect(screen.queryByRole("button", { name: /Paid or not paid/ })).toBeNull();
  });

  it("ticks and clears every job at once", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Tick all 3" }));
    for (const ref of ["AX1", "AX2", "AX3"]) expect(screen.getByLabelText(`Tick ${ref}`)).toBeChecked();
    click("Clear ticks");
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("a delivery that lost its signatures", () => {
  const proof = { id: "u1", proof: "message", reason: "Emailed by the customer", confirmed_at: "2026-12-28T10:00:00Z" };
  const form = "Confirm the delivery another way for AX3";
  const opened = async (label: string) => {
    const summary = await screen.findByLabelText(label), row = summary.closest("li")!;
    fireEvent.click(summary);
    await within(row).findByRole("textbox");
    return row;
  };

  it("offers other proof only where signatures are missing, and needs a kind of proof and a note", async () => {
    open();
    const row = await opened(form);
    expect(row).toHaveTextContent("AX3");
    expect(screen.queryByLabelText(/another way for AX[12]/)).toBeNull();
    const send = within(row).getByRole("button", { name: "Confirm delivery" });
    expect(send).toBeDisabled();
    fill("What proof do you have?", "message", within(row));
    fill(/^Who confirmed it/, "ok", within(row));
    expect(send).toBeDisabled();
    fill(/^Who confirmed it/, "  Emailed by the customer ", within(row));
    fireEvent.click(send);
    expect(await screen.findByText("AX3: delivery confirmed. Now check its pay.")).toBeInTheDocument();
    expect(sent("driver_pay_record_unsigned_delivery")).toEqual([{ p_org_id: "o1", p_segment_id: "ax3-leg", p_proof: "message", p_reason: "Emailed by the customer", p_request_id: expect.any(String) }]);
    expect(sent("driver_pay_approve_standard")).toEqual([]);
  });

  it("shows the pay and the proof once confirmed, and can take the proof back", async () => {
    open({ driver_pay_standard_review: [priced("ax1", "4702"), priced("ax2", "3043"), { ...priced("ax3", "8158"), unsigned_delivery: proof }] });
    const row = await opened("Undo the proof for AX3");
    expect(row).toHaveTextContent("£81.58");
    expect(row).toHaveTextContent("No signatures. Confirmed 28/12/2026 by: message or email from the customer. “Emailed by the customer”");
    expect(row).not.toHaveTextContent("Can't be approved yet");
    expect(screen.queryByLabelText(form)).toBeNull();
    fill("Why is this being undone?", "Wrong job", within(row));
    click("Remove this proof", within(row));
    expect(await screen.findByText("The proof for AX3 was removed. Its signatures are missing again.")).toBeInTheDocument();
    expect(sent("driver_pay_record_unsigned_delivery")).toEqual([expect.objectContaining({ p_proof: null, p_reason: "Wrong job" })]);
  });

  it("keeps the note and says what happened when the server refuses", async () => {
    open({ driver_pay_record_unsigned_delivery: { __error: "DRIVER_PAY_UNSIGNED_CHANGED" } });
    const row = await opened(form);
    fill("What proof do you have?", "paper", within(row));
    fill(/^Who confirmed it/, "Signed sheet in the office", within(row));
    click("Confirm delivery", within(row));
    expect(await within(row).findByText("This delivery has been signed, confirmed or undone since you opened it. Refresh and check the list.")).toBeInTheDocument();
    expect(within(row).getByLabelText(/^Who confirmed it/)).toHaveValue("Signed sheet in the office");
  });

  it("still shows the proof when the pay needs its own review", async () => {
    open({ driver_pay_standard_review: [{ segment: "ax3-leg", job: "ax3", ref: "AX3", issue: "Review additional pay terms individually.", unsigned_delivery: proof }] });
    const row = (await screen.findByLabelText("Undo the proof for AX3")).closest("li")!;
    expect(row).toHaveTextContent("Can't be approved yet.");
    expect(row).not.toHaveTextContent("£");
  });
});

describe("jobs already paid", () => {
  it("lists them with how they were paid, and says when no pay was approved", async () => {
    open({ driver_pay_list_paid_outside: [mark, { ...mark, id: "m2", job_id: "ax3", reference: "AX3", method: "bank", amount: null }] });
    expect(await screen.findByRole("heading", { name: "Already paid (2)" })).toBeInTheDocument();
    const [, first, second] = section(/Already paid/).getAllByRole("row");
    expect(first).toHaveTextContent("AX8First Driver19/11/202628/11/2026 · Cash£47.02Cash in November");
    expect(second).toHaveTextContent("Bank transferNot approved yet");
  });

  it("undoes one with a reason", async () => {
    open({ driver_pay_list_paid_outside: [mark] });
    fireEvent.click(await screen.findByText("Undo"));
    const undo = screen.getByRole("button", { name: "Undo already paid", hidden: true });
    expect(undo).toBeDisabled();
    fill("Why is this being undone?", "Wrong job ticked");
    server.answers.driver_pay_list_paid_outside = [];
    fireEvent.click(undo);
    expect(await screen.findByText("AX8 is no longer marked as already paid.")).toBeInTheDocument();
    expect(sent("driver_pay_undo_paid_outside")).toEqual([expect.objectContaining({ p_org_id: "o1", p_entry_id: "m1", p_reason: "Wrong job ticked" })]);
  });

  it("doesn't count them as owed, and marks pay approved earlier from the ledger", async () => {
    open({ driver_pay_list_paid_outside: [mark, { ...mark, id: "m2", job_id: "older", reference: "OLDER", amount: null }], driver_pay_list_earnings: [earning, { ...earning, id: "e2", segment_id: "ax8-leg", paid_outside: true, gross_minor: "4702", job_reference: "AX8" }] });
    expect(await screen.findByText(/1 payable · not yet settled, any date · 2 already-paid records \(all dates\), excluded/)).toBeInTheDocument();
    expect(screen.getByText("Payable earnings").closest("div")).toHaveTextContent("£64.12");
    const ledger = section(/Earnings ledger/), [, owed, handed] = ledger.getAllByRole("row");
    expect(handed).toHaveTextContent("already paid");
    expect(within(handed).queryByLabelText("Date paid")).toBeNull();
    const form = within(owed);
    fill("Date paid", "2026-12-24", form); fill("How it was paid", "bank", form); fill("Bank reference or note", "FP 24 Dec", form);
    fireEvent.click(form.getByRole("button", { name: "Mark as already paid", hidden: true }));
    await waitFor(() => expect(sent("driver_pay_mark_paid_outside")).toEqual([expect.objectContaining({ p_driver_profile_id: "d1", p_items: [{ segment: "ax9-leg" }], p_method: "bank", p_reason: "FP 24 Dec" })]));
  });

  it("explains a refusal in plain words and keeps the form", async () => {
    open({ driver_pay_list_earnings: [earning], driver_pay_mark_paid_outside: { __error: "DRIVER_PAY_PAID_OUTSIDE_SETTLED" } });
    const form = within((await screen.findByText("AX9")).closest("tr")!);
    fill("Date paid", "2026-12-24", form); fill("How it was paid", "bank", form); fill("Bank reference or note", "FP 24 Dec", form);
    fireEvent.click(form.getByRole("button", { name: "Mark as already paid", hidden: true }));
    expect(await screen.findByText(/already in an approved settlement.*reverse its line under Settlements first/)).toBeInTheDocument();
    expect(form.getByLabelText("Bank reference or note")).toHaveValue("FP 24 Dec");
  });

  it("keeps a reopened job on the list, says its new pay is held, and lets the new pay be marked as already paid", async () => {
    open({ driver_pay_list_paid_outside: [{ ...mark, reopened: true }], driver_pay_list_earnings: [{ ...earning, eligibility: "held:DRIVER_PAY_PAID_BEFORE_REOPEN", job_reference: "AX8" }] });
    expect(await screen.findByText(/Reopened since\. Any new pay for this job is held/)).toBeInTheDocument();
    const [, held] = await waitFor(() => { const rows = section(/Earnings ledger/).getAllByRole("row"); expect(rows).toHaveLength(2); return rows; });
    expect(held).toHaveTextContent("held: paid before reopen");
    expect(within(held).getByRole("button", { name: "Mark as already paid", hidden: true })).toBeInTheDocument();
    expect(within(held).queryByText("Adjustment")).toBeNull();
    expect(screen.getByText("Payable earnings").closest("div")).not.toHaveTextContent("£64.12");
  });

  it("doesn't offer Mark as already paid when the earlier pay went out in a settlement", async () => {
    open({ driver_pay_list_earnings: [{ ...earning, eligibility: "held:DRIVER_PAY_SETTLED_BEFORE_REOPEN" }] });
    const [, held] = await waitFor(() => { const rows = section(/Earnings ledger/).getAllByRole("row"); expect(rows).toHaveLength(2); return rows; });
    expect(held).toHaveTextContent("held: settled before reopen");
    expect(held).toHaveTextContent("Reverse its line in that settlement under Settlements, then settle this pay.");
    expect(within(held).queryByRole("button", { name: "Mark as already paid", hidden: true })).toBeNull();
  });

  it("says so when the list can't be loaded", async () => {
    open({ driver_pay_list_paid_outside: { __error: "Offline" } });
    expect(await screen.findByText(/Jobs marked as already paid couldn't be loaded/)).toBeInTheDocument();
  });
});

describe("jobs already paid, in payment history and reports", () => {
  const drivers = [{ id: "d1", name: "First Driver", active: true }];
  const wrap = (screen_: React.ReactNode, answers: Record<string, unknown>) => {
    server.answers = answers;
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{screen_}</QueryClientProvider></MemoryRouter>);
  };
  it("shows them in payment history", async () => {
    wrap(<PaymentHistoryPanel org="o1" drivers={drivers} refresh={() => {}}/>, { driver_pay_list_paid_outside: [mark] });
    expect(await screen.findByRole("heading", { name: "Already paid (1)" })).toBeInTheDocument();
    expect(section(/Already paid/).getAllByRole("row")[1]).toHaveTextContent("AX8First Driver19/11/202628/11/2026 · Cash£47.02");
  });
  it("totals them by date paid in reports, and never counts an unknown amount as nothing", async () => {
    wrap(<FinanceReportsPanel org="o1" drivers={drivers} isSuperAdmin={false} refresh={() => {}}/>, { driver_pay_list_paid_outside: [mark, { ...mark, id: "m2", method: "bank", amount: gbp("1000") }, { ...mark, id: "m3", amount: null }, { ...mark, id: "m4", paid_on: "2026-10-01" }] });
    const report = section(/^Paid outside Axentra$/);
    fill("Paid from", "2026-11-01", report); fill("Paid to", "2026-11-30", report);
    await waitFor(() => expect(screen.getByText(/3 jobs/)).toHaveTextContent("3 jobs · £57.02 · 1 with no approved amount, not included in this total"));
    expect(report.getByRole("button", { name: "Export paid outside (3)" })).toBeEnabled();
  });
});
