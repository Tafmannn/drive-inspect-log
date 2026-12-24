import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgreementHistory, AgreementRecord, CompletedJob, UpcomingJob } from "./workspaceApi";

const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), download: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc, from: mock.from } }));
vi.mock("./agreementPdf", () => ({ downloadAgreement: mock.download }));
import { AgreementsPanel } from "./components/AgreementsPanel";
import { blankForm, chooseMethod, draftPayload } from "./agreementModel";

const drivers = [{ id: "driver-1", name: "Sam Driver", active: true }, { id: "driver-2", name: "Jamie Driver", active: true }, { id: "driver-3", name: "Old Driver", active: false }];
const rules = (rate: string) => ({ schema_version: 1, base_stack: "single", rounding: "half_up_per_component", partial_day: "full_day", hourly_breaks: "approved_net_hours", abort: { mode: "full_agreed" }, expense_policy: { allowed_categories: ["Fuel"], receipt_required: true }, components: [{ kind: "per_mile", unit: "mile", rate }] });
const version = (n: number, state: AgreementRecord["state"], rate: string, from: string, more: Partial<AgreementRecord> = {}): AgreementRecord => ({ id: "v" + n, version_no: n, state, effective_from: from, settlement_cycle: "weekly", currency: "GBP", currency_exponent: 2, vat_mode: "none", vat_rate: 0, verified_reference: "AGR-000" + n, reason: "Reason " + n, rules: rules(rate), activated_at: "2026-12-01T09:14:00Z", activated_by_name: "Example Admin", ...more });
const v1 = version(1, "active", "0.28", "2026-12-01T00:00:00Z"), empty: AgreementHistory = { versions: [], cancelled: [], draft: null };
let histories: Record<string, AgreementHistory>, jobs: UpcomingJob[], done: CompletedJob[], fail: Record<string, string>;
const future = `${new Date().getUTCFullYear() + 1}-01-04T00:00`;
beforeEach(() => {
  vi.clearAllMocks(); histories = { "driver-1": { versions: [v1], cancelled: [], draft: null }, "driver-2": empty, "driver-3": empty }; jobs = []; done = []; fail = {};
  const result = { data: [{ id: "11111111-1111-4111-8111-111111111111", name: "Example Customer" }], error: null }, chain: Record<string, unknown> = {}; Object.assign(chain, { select: () => chain, eq: () => chain, order: async () => result }); mock.from.mockReturnValue(chain);
  mock.rpc.mockImplementation(async (name: string, a: Record<string, unknown>) => {
    if (fail[name]) return { data: null, error: { message: fail[name] } };
    if (name === "driver_pay_agreement_history") return { data: histories[a.p_driver_profile_id as string], error: null };
    if (name === "driver_pay_agreement_upcoming_jobs") return { data: jobs, error: null };
    if (name === "driver_pay_completed_jobs") return { data: done, error: null };
    if (name === "driver_pay_plan_completed_jobs") return { data: (a.p_job_ids as string[]).map(id => ({ job_id: id, issue: id === "c2" ? "DRIVER_PAY_ROUTE_MILES_REQUIRED" : null })), error: null };
    if (name === "driver_pay_save_agreement_draft") return { data: { id: "d", revision: Number(a.p_expected_revision) + 1, updated_at: "2026-12-23T12:00:00Z" }, error: null };
    if (name === "driver_pay_activate_agreement_version") return { data: { ...v1, version_no: 2, id: "v2", effective_from: a.p_effective_from ?? "2026-12-23T12:00:00Z", activated_at: "2026-12-23T12:00:00Z", rules: a.p_rules, verified_reference: a.p_verified_reference }, error: null };
    return { data: { ok: true }, error: null };
  });
});
const calls = (name: string) => mock.rpc.mock.calls.filter(c => c[0] === name).map(c => c[1]);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const focus = vi.fn();
function Host() { const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } })); return <QueryClientProvider client={client}><AgreementsPanel org="org-1" orgName="Axentra Fixture" drivers={drivers} setFocus={focus} refresh={() => { void client.invalidateQueries({ queryKey: ["driver-pay"] }); }}/></QueryClientProvider>; }
async function open(driver = "driver-1", wait: string | RegExp = "Version history") { render(<Host/>); type("Driver", driver); await screen.findByText(wait); }
async function toReview() { click("Continue to rates"); await screen.findByRole("heading", { name: "Set the rates" }); click("Continue to expenses"); await screen.findByRole("heading", { name: "Choose expenses" }); click("Review agreement"); await screen.findByRole("heading", { name: "Review agreement" }); }
function verify(reference = "AGR-0002") { type("Signed agreement reference", reference); type("Reason for this version", "Agreed increase"); screen.getAllByRole("checkbox").forEach(c => fireEvent.click(c)); }

describe("agreements", () => {
  it("shows the current agreement and readable history instead of raw terms", async () => {
    histories["driver-1"] = { versions: [version(3, "scheduled", "0.30", "2099-01-04T00:00:00Z"), v1], cancelled: [version(2, "cancelled", "0.35", "2099-01-01T00:00:00Z", { cancelled_at: "2026-12-02T10:00:00Z", cancel_reason: "Typed wrongly", cancelled_by_name: "Second Admin" })], draft: null };
    await open(); expect(screen.getByText("Scheduled next")).toBeInTheDocument(); expect(document.querySelector("pre")).toBeNull();
    click("Open version 2"); const sheet = await screen.findByRole("dialog"); expect(within(sheet).getByText("Typed wrongly")).toBeInTheDocument(); expect(within(sheet).getByText(/Second Admin/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" })); click("PDF"); expect(mock.download).toHaveBeenCalledWith(expect.objectContaining({ driverName: "Sam Driver", organisation: "Axentra Fixture" }));
  });
  it("creates a new version end to end and sends the exact terms once the rate is retyped", async () => {
    jobs = [{ id: "j1", reference: "AX-1042", job_date: "2027-01-05", pickup_city: "Leeds", delivery_city: "York", rate_state: "locked", version_no: 1, locked_at: "2026-12-22T09:00:00Z" }, { id: "j2", reference: "AX-1050", job_date: null, pickup_city: "Hull", delivery_city: "Derby", rate_state: "open", version_no: null, locked_at: null }];
    await open(); click("Create new version"); expect(focus).toHaveBeenLastCalledWith(true); type("Start date and time", future);
    click("Continue to rates"); await screen.findByRole("heading", { name: "Set the rates" }); expect(screen.getByText("Version 1 pays £0.28 per mile")).toBeInTheDocument(); type("Mileage rate", "0.30");
    fireEvent.click(screen.getByRole("switch", { name: "Minimum job payment" })); type("Minimum job payment amount", "25.00"); click("Continue to expenses"); await screen.findByRole("heading", { name: "Choose expenses" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tolls" })); click("Review agreement"); await screen.findByText("1 upcoming job stays on £0.28 per mile"); expect(screen.getByText(/1 upcoming job has no rate locked yet/)).toBeInTheDocument();
    const changes = screen.getByRole("table", { name: "Changes" }); expect(within(changes).getByText("£0.28 per mile")).toBeInTheDocument(); expect(within(changes).getByText("£25.00 per job")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Activate agreement" })).toBeDisabled(); verify(); click("Activate agreement");
    const sheet = await screen.findByRole("dialog", { name: "Activate version 2?" }), go = within(sheet).getByRole("button", { name: "Activate for 4 January" }); expect(go).toBeDisabled();
    type("Type the mileage rate to confirm", "0.31"); expect(go).toBeDisabled(); type("Type the mileage rate to confirm", "0.3"); expect(go).toBeEnabled(); expect(calls("driver_pay_activate_agreement_version")).toHaveLength(0); fireEvent.click(go);
    await screen.findByRole("heading", { name: "Agreement activated" });
    expect(calls("driver_pay_activate_agreement_version")).toEqual([{ p_org_id: "org-1", p_driver_profile_id: "driver-1", p_effective_from: future + ":00+00:00", p_verified_reference: "AGR-0002", p_currency: "GBP", p_currency_exponent: 2, p_vat_mode: "none", p_vat_rate: 0, p_settlement_cycle: "weekly", p_reason: "Agreed increase", p_request_id: expect.any(String),
      p_rules: { ...rules("0.30"), expense_policy: { allowed_categories: ["Fuel", "Tolls"], receipt_required: true }, components: [{ kind: "per_mile", unit: "mile", rate: "0.30" }, { kind: "minimum_job", unit: "job", rate: "25.00" }] } }]);
    expect(calls("driver_pay_discard_agreement_draft")).toHaveLength(0); click("View history"); await screen.findByText("Version history"); expect(focus).toHaveBeenLastCalledWith(false);
  });
  const finished = (id: string, day: string, more: Partial<CompletedJob> = {}): CompletedJob => ({ id, reference: "AX-" + id, vehicle_reg: "AB12 CDE", status: "completed", pickup_city: "Leeds", delivery_city: "York", started_at: day + "T09:00:00Z", version_no: 1, issue: null, ...more });
  it("covers finished jobs from before the first agreement, with the date filled in", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10), began = version(1, "active", "0.28", day(2) + "T20:21:00Z");
    histories["driver-1"] = { versions: [began], cancelled: [], draft: null }; done = [finished("c1", day(5), { version_no: null, issue: "DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION" }), finished("c3", day(20), { version_no: null, issue: "DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION" })];
    await open(); expect(await screen.findByText(/2 finished jobs were collected before any agreement started/)).toBeInTheDocument(); click(/^Add an agreement from/);
    expect(await screen.findByLabelText(/^Start date and time/)).toHaveValue(day(20) + "T00:00"); expect(screen.getByText(/Covers finished jobs collected from then until version 1 starts/)).toBeInTheDocument();
    await toReview(); expect(screen.getByText("Version 2, covers the time before version 1")).toBeInTheDocument(); expect(screen.getByText(/covers past work and cannot be edited or cancelled/)).toBeInTheDocument(); verify(); click("Activate agreement");
    await screen.findByText(/The start date has passed, so it cannot be cancelled/); type("Type the mileage rate to confirm", "0.28"); click(/^Activate from/); await screen.findByText(/covers finished jobs collected from .* until version 1 starts/);
    expect(calls("driver_pay_activate_agreement_version")[0].p_effective_from).toContain(day(20) + "T00:00"); click("Add finished jobs"); await screen.findByText("Version history");
  });
  it("adds only the ticked finished jobs, and says why one was refused", async () => {
    done = [finished("c1", "2026-12-10"), finished("c2", "2026-12-09"), finished("c4", "2026-12-08"), finished("c5", "2026-12-07", { version_no: null, started_at: null, issue: "DRIVER_PAY_COLLECTION_TIME_REQUIRED" })];
    await open(); const go = await screen.findByRole("button", { name: "Add 3 jobs to pay" }); expect(go).toBeDisabled(); expect(screen.getByText("No collection inspection time is recorded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Add AX-c4" })); type("Reason for adding finished jobs", "Earlier work"); click("Add 2 jobs to pay");
    expect(await screen.findByText(/1 finished job added/)).toBeInTheDocument(); expect(screen.getByText(/AX-c2: Route miles are missing/)).toBeInTheDocument();
    expect(calls("driver_pay_plan_completed_jobs")).toEqual([{ p_org_id: "org-1", p_driver_profile_id: "driver-1", p_job_ids: ["c1", "c2"], p_reason: "Earlier work", p_request_id: expect.any(String) }]);
  });
  it("supports rate bands", async () => {
    await open(); click("Create new version"); click("On activation"); click("Continue to rates"); await screen.findByRole("heading", { name: "Set the rates" }); click("Rate bands"); type("Band 1 ends at, miles", "50"); type("Band 1 rate per mile", "0.80"); type("Rate after the last band", "0.55");
    click("Continue to expenses"); await screen.findByRole("heading", { name: "Choose expenses" }); click("Review agreement"); await screen.findByRole("heading", { name: "Review agreement" }); expect(screen.getByText(/starts immediately and cannot be edited or cancelled/)).toBeInTheDocument(); verify(); click("Activate agreement");
    await screen.findByText(/It starts immediately and cannot be cancelled/); type("Type the first band rate to confirm", "0.80"); click("Activate now"); await screen.findByText("Version 2 is live. Jobs assigned from now on use it.");
    expect(calls("driver_pay_activate_agreement_version")[0]).toMatchObject({ p_effective_from: null, p_rules: { components: [{ kind: "per_mile", unit: "graduated_miles", bands: [{ up_to: "50", rate: "0.80" }, { up_to: null, rate: "0.55" }] }] } });
  });
  it("adds a customer rate that replaces the standard one", async () => {
    await open(); click("Create new version"); click("On activation"); click("Continue to rates"); await screen.findByRole("heading", { name: "Set the rates" }); click("Add a special rate"); const sheet = await screen.findByRole("dialog"); await within(sheet).findByText("Example Customer");
    fireEvent.change(within(sheet).getByLabelText("Customer"), { target: { value: "11111111-1111-4111-8111-111111111111" } }); fireEvent.change(within(sheet).getByLabelText("Special rate"), { target: { value: "0.32" } }); fireEvent.click(within(sheet).getByRole("button", { name: "Save special rate" }));
    expect(await screen.findByText("£64.00")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Edit special rate for Example Customer" })).toBeInTheDocument();
  });
  it("holds back on errors, and offers the fix for daily pay with the full abort fee", async () => {
    await open("driver-2", "No agreement yet"); click("Create first agreement"); click("Continue to rates"); expect(await screen.findByText("Fix 2 things to continue")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Continue to rates" })).toBeDisabled();
    click(/^Daily rate/); expect(screen.getByText("Changed to avoid a clash")).toBeInTheDocument(); type("Start date and time", future); click("Continue to rates"); await screen.findByRole("heading", { name: "Set the rates" });
    const full = screen.getByRole("button", { name: "Full agreed fee" }); expect(full).toBeDisabled(); expect(full).toHaveAccessibleDescription(/aborted jobs need a fixed fee/); expect(screen.getByRole("button", { name: "Fixed fee" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Minimum job payment", "Daily guarantee"]) expect(screen.getByRole("switch", { name })).toBeDisabled();
    type("Daily rate", "90"); fireEvent.click(screen.getByRole("switch", { name: "Urgent job premium" })); expect(screen.getByRole("button", { name: "Percentage" })).toBeDisabled(); type("Urgent job premium amount", "10");
    click("Continue to expenses"); expect(await screen.findByText("Fix 1 thing to continue")).toBeInTheDocument(); type("Fixed fee for aborted jobs", "40"); click("Continue to expenses"); await screen.findByRole("heading", { name: "Choose expenses" }); expect(screen.getByRole("switch", { name: "Receipt required" })).toBeDisabled();
  });
  it("locks the start to a pay period boundary, undoes a change, and offers a start clear of jobs on the old rate", async () => {
    const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    jobs = [{ id: "j", reference: "AX-7", job_date: day(20), pickup_city: "A", delivery_city: "B", rate_state: "locked", version_no: 1, locked_at: null }];
    await open(); click("Create new version"); click("On activation"); expect(screen.getByRole("button", { name: "On activation" })).toHaveAttribute("aria-pressed", "true");
    click(/^Retainer/); expect(screen.getByRole("button", { name: "On activation" })).toBeDisabled(); expect(screen.getByRole("button", { name: "On activation" })).toHaveAccessibleDescription(/midnight on a Monday because of the retainer/); const select = screen.getByLabelText("Start date") as HTMLSelectElement; expect(select.options).toHaveLength(39); expect(select.value).toMatch(/T00:00$/);
    click("Undo"); expect(screen.getByRole("button", { name: "On activation" })).toHaveAttribute("aria-pressed", "true"); expect(screen.queryByText("Changed to avoid a clash")).toBeNull();
    click(/^Retainer/); const first = (screen.getByLabelText("Start date") as HTMLSelectElement).value; click("Continue to rates"); await screen.findByRole("heading", { name: "Set the rates" }); type("Retainer", "300"); type("Fixed fee for aborted jobs", "0"); click("Continue to expenses"); await screen.findByRole("heading", { name: "Choose expenses" }); click("Review agreement");
    expect(await screen.findByText(/1 job on or after the start date keeps the old agreement/)).toBeInTheDocument(); click(/^Start on Monday/); expect(screen.queryByText(/keeps the old agreement/)).toBeNull(); verify(); click("Activate agreement"); await screen.findByRole("dialog"); type(/to confirm$/, "300"); click(/^Activate for/); await screen.findByRole("heading", { name: "Agreement activated" });
    const sent = calls("driver_pay_activate_agreement_version")[0]; expect(sent.p_effective_from.slice(0, 10) > day(20)).toBe(true); expect(sent.p_effective_from.slice(0, 16) > first).toBe(true); expect(new Date(sent.p_effective_from.slice(0, 10)).getUTCDay()).toBe(1); expect(sent.p_rules.abort).toEqual({ mode: "fixed", rate: "0" });
  });
  it("saves a draft to the account, resumes it at the same step and removes it after activation", async () => {
    const form = { ...chooseMethod(blankForm(), "per_mile"), starts: "now" as const }; form.bases[0].rate = "0.30";
    histories["driver-1"] = { versions: [v1], cancelled: [], draft: { revision: 4, payload: JSON.parse(JSON.stringify(draftPayload(form, 3))), updated_at: "2026-12-23T11:00:00Z", updated_by_name: "Second Admin" } };
    await open(); expect(screen.getByText("£0.30 per mile, ready to review")).toBeInTheDocument(); expect(screen.getByText(/Saved by Second Admin/)).toBeInTheDocument(); click("Continue"); await screen.findByRole("heading", { name: "Review agreement" }); verify(); click("Save draft"); await screen.findByText(/Draft saved/);
    expect(calls("driver_pay_save_agreement_draft")[0]).toMatchObject({ p_expected_revision: 4, p_payload: { v: 1, step: 3, form: { reference: "AGR-0002" } } });
    click("Activate agreement"); await screen.findByRole("dialog"); type(/Type the mileage rate/, "0.30"); click("Activate now"); await screen.findByRole("heading", { name: "Agreement activated" }); await waitFor(() => expect(calls("driver_pay_discard_agreement_draft")).toEqual([{ p_org_id: "org-1", p_driver_profile_id: "driver-1", p_expected_revision: 5 }]));
  });
  it("does not overwrite someone else's draft and warns before losing changes", async () => {
    fail.driver_pay_save_agreement_draft = "DRIVER_PAY_DRAFT_CHANGED"; await open(); click("Create new version"); click("Monthly"); click("Save draft"); expect(await screen.findByText(/changed on another screen/)).toBeInTheDocument();
    click("Agreements"); const sheet = await screen.findByRole("dialog", { name: "Save your changes?" }); fireEvent.click(within(sheet).getByRole("button", { name: "Keep editing" })); expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
    click("Agreements"); fireEvent.click(await screen.findByRole("button", { name: "Leave without saving" })); await screen.findByText("Version history");
  });
  it("keeps the same request for a retry after a failed activation", async () => {
    fail.driver_pay_activate_agreement_version = "DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING"; await open(); click("Create new version"); click("On activation"); await toReview(); verify(); click("Activate agreement"); await screen.findByRole("dialog"); type(/Type the mileage rate/, "0.28"); click("Activate now"); expect(await screen.findByText(/Another version already starts/)).toBeInTheDocument();
    fail = {}; click("Activate now"); await screen.findByRole("heading", { name: "Agreement activated" }); const [a, b] = calls("driver_pay_activate_agreement_version"); expect(a.p_request_id).toBe(b.p_request_id);
  });
  it("cancels a scheduled version only with a reason", async () => {
    histories["driver-1"] = { versions: [version(2, "scheduled", "0.30", "2099-01-04T00:00:00Z"), v1], cancelled: [], draft: null }; await open(); click("Cancel before it starts"); const sheet = await screen.findByRole("dialog", { name: "Cancel version 2?" }); expect(within(sheet).getByText(/Version 1 carries on at £0.28 per mile/)).toBeInTheDocument();
    const go = within(sheet).getByRole("button", { name: "Cancel version 2" }); expect(go).toBeDisabled(); type("Reason", " Wrong rate "); fireEvent.click(go); await waitFor(() => expect(calls("driver_pay_cancel_agreement_version")).toEqual([{ p_org_id: "org-1", p_version_id: "v2", p_reason: "Wrong rate", p_request_id: expect.any(String) }])); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("copies terms to a first agreement but not the date or reason, and gives it its own reference", async () => {
    await open("driver-2", "No agreement yet"); click("Copy terms from another driver"); fireEvent.change(await screen.findByLabelText("Copy from"), { target: { value: "driver-1" } }); await screen.findByText("Copied from version 1"); click("Use these terms");
    await screen.findByRole("heading", { name: "New agreement" }); expect(screen.getByLabelText("Start date and time")).toHaveValue(""); click("On activation"); await toReview(); expect(screen.getAllByText("£0.28").length).toBeGreaterThan(0); expect(screen.getByLabelText("Signed agreement reference")).toHaveValue("AGR-DRIVER-V1"); expect(screen.getByLabelText("Reason for this version")).toHaveValue(""); expect(screen.queryByText(/What changes from/)).toBeNull();
  });
  it("sets a flat fee plus mileage from the calculator, with a reference already filled in", async () => {
    await open("driver-2", "No agreement yet"); click("Create first agreement"); await screen.findByRole("heading", { name: "New agreement" }); fireEvent.click(screen.getByRole("button", { name: /^Flat fee \+ mileage/ })); click("On activation"); click("Continue to rates");
    type("Flat fee", "35"); type("Miles covered by the flat fee", "25"); type("Rate for each mile after", "0.34"); click("Raise miles covered"); click("Raise rate after that"); fireEvent.change(screen.getByRole("slider"), { target: { value: "35" } });
    expect(screen.getByLabelText("Miles covered by the flat fee")).toHaveValue("30"); expect(screen.getByLabelText("Rate for each mile after")).toHaveValue("0.35"); expect(screen.getAllByText("£36.75").length).toBeGreaterThan(0);
    click("Continue to expenses"); click("Review agreement"); expect(await screen.findByText("Flat fee + mileage")).toBeInTheDocument(); expect(screen.getByLabelText("Signed agreement reference")).toHaveValue("AGR-DRIVER-V1"); expect(screen.getByText("35 miles")).toBeInTheDocument();
  });
  it("keeps an inactive driver read only and warns about jobs with no agreement", async () => {
    await open("driver-3", "No agreement yet"); expect(screen.getByRole("button", { name: "Create first agreement" })).toBeDisabled(); jobs = [{ id: "j", reference: "AX-1", job_date: null, pickup_city: "A", delivery_city: "B", rate_state: "missing", version_no: null, locked_at: null }];
    type("Driver", "driver-1"); await screen.findByText("Version history"); click("Create new version"); click("On activation"); await toReview(); expect(await screen.findByText(/1 upcoming job was assigned with no agreement/)).toBeInTheDocument();
  });
  it("lets an unreadable draft be discarded but not opened", async () => {
    histories["driver-1"] = { versions: [v1], cancelled: [], draft: { revision: 2, payload: { v: 99 }, updated_at: "2026-12-23T11:00:00Z", updated_by_name: null } }; await open(); expect(screen.queryByRole("button", { name: "Continue" })).toBeNull(); click("Discard draft"); const sheet = await screen.findByRole("dialog"); fireEvent.click(within(sheet).getByRole("button", { name: "Discard draft" })); await waitFor(() => expect(calls("driver_pay_discard_agreement_draft")).toHaveLength(1));
  });
});
