/** The desktop Driver Pay page: what is waiting first, plans and claims dealt with beside their list, and the same server calls as the phone. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { address, openDesk } from "./helpers/openDesk";
import { db } from "./helpers/deskDb";

const who = vi.hoisted(() => ({ isAdmin: true, isSuperAdmin: false }));
const flag = vi.hoisted(() => ({ enabled: true, loading: false }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, ...who }) }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlag: () => flag, useFeatureFlags: () => ({}) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));

let Desk: typeof import("@/features/control/desktop/pay").DriverPayDesk;
beforeAll(async () => { ({ DriverPayDesk: Desk } = await import("@/features/control/desktop/pay")); }, 60_000);

const seg = (id: string, driver: string, version: string | null = "v1") => ({ id, segment_no: 1, planned_miles: "50", pickup_address: "Leeds", delivery_address: "York", driver_profile_id: driver, agreement_version_id: version });
const job = (id: string, reg: string, o = {}) => ({ id, run_id: `r-${id}`, reference: `AX-${id}`, vehicle_reg: reg, job_date: "2026-12-03", status: "completed", driver_profile_id: "d1", planned_miles: "50", planned_source: "", odometer_miles: null, segment_count: 0, segments: [], direct_earnings: [], logged_expenses: [], ...o });
const claim = (id: string, o = {}) => ({ id, job_id: "j1", driver_profile_id: "d1", date: "2026-12-03", category: "Fuel", currency: "GBP", amount: "42.10", funded_by: "driver_personal", receipt_count: 1, segment_ids: ["s1"], state: "pending_review", ...o });
let answers: Record<string, unknown>;
const down = new Set<string>();
const calls = (name: string) => db.rpc.mock.calls.filter(([n]) => n === name).map(([, a]) => a);
const open = (query = "") => openDesk(`/control/driver-pay${query}`, { "/control/driver-pay": <Desk /> });
const panel = () => screen.getByRole("complementary", { name: "Selected" });

beforeEach(() => {
  db.reset(); down.clear();
  Object.assign(who, { isAdmin: true, isSuperAdmin: false }); flag.enabled = true;
  db.tables = { user_profiles: [{ auth_user_id: "me", org_id: "o1" }], organisations: [{ id: "o1", name: "Sample Org" }, { id: "o2", name: "Other Org" }] };
  answers = {
    driver_pay_workspace_drivers: [{ id: "d1", name: "Ana Costa", active: true }, { id: "d2", name: "Sam Okoro", active: true }],
    driver_pay_workspace_jobs: [job("j1", "AB12 CDE", { segment_count: 1, segments: [seg("s1", "d1")] }), job("j2", "BX22 KLM"), job("j3", "CV19 PQR", { segment_count: 1, segments: [seg("s3", "d1", null)] })],
    driver_pay_review_inbox: [
      { kind: "job", source_id: "j2", driver_profile_id: "d1", service_date: "2026-12-03", code: "financial_plan_required" },
      { kind: "settlement", source_id: "l1", driver_profile_id: "d2", service_date: "2026-12-08", code: "payment_overdue" },
    ],
    driver_pay_list_expense_reviews: [claim("e2", { state: "not_reimbursable", category: "Tolls" }), claim("e1")],
    driver_pay_review_expense: { currency: "GBP", currency_exponent: 2, gross_minor: "4210", fingerprint: "fp", receipts: [{ id: "x" }] },
  };
  db.rpc.mockImplementation(async (name: string) => down.has(name) ? { data: null, error: { message: "offline" } } : { data: answers[name] ?? [], error: null });
});

describe("Driver Pay on a desktop", () => {
  it("puts the overdue payment above the routine work", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "Two things to do in Driver Pay" })).toBeInTheDocument();
    const rows = screen.getAllByRole("row").filter((r) => within(r).queryByText(/Payment is overdue|Job needs a pay plan/));
    expect(rows[0]).toHaveTextContent("Payment is overdue");
    expect(within(panel()).getByText("Sam Okoro")).toBeInTheDocument();
  });

  it("opens the job's plan on its own day, and Back returns", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Job needs a pay plan, Ana Costa" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "Make the plan" }));
    expect(address()).toBe("/control/driver-pay?section=jobs&from=2026-12-03&to=2026-12-03&item=j2");
    await waitFor(() => expect(calls("driver_pay_workspace_jobs")).toContainEqual({ p_org_id: "o1", p_from: "2026-12-03", p_to: "2026-12-03", p_limit: 1000 }));
    expect(await within(panel()).findByText("Job AX-j2")).toBeInTheDocument();
  });

  it("makes a plan with the same call as the phone, only once a reason is given", async () => {
    open("?section=jobs&item=j2");
    const make = await screen.findByRole("button", { name: "Create financial plan" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("One of 3 jobs needs a pay plan");
    expect(make).toBeDisabled();
    fireEvent.change(within(panel()).getByLabelText("Reason"), { target: { value: "Agreed by phone" } });
    fireEvent.click(make);
    await waitFor(() => expect(calls("driver_pay_plan_job_segments")).toEqual([expect.objectContaining({ p_org_id: "o1", p_job_id: "j2", p_expected_run_id: "r-j2", p_reason: "Agreed by phone", p_split: null })]));
  });

  it("lists a job with no agreed rate first", async () => {
    open("?section=jobs");
    expect(await screen.findByRole("heading", { name: "No agreed rate" })).toBeInTheDocument();
    expect(within(panel()).getByText("Job AX-j3")).toBeInTheDocument();
  });

  it("checks a claim beside the list and never approves it by itself", async () => {
    open("?section=expenses");
    expect(await screen.findByRole("heading", { level: 1, name: "One expense claim to check" })).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("button", { name: "Review eligibility" }));
    const approve = await within(panel()).findByRole("button", { name: "Approve reimbursement" });
    expect(approve).toBeDisabled();
    expect(calls("driver_pay_approve_expense")).toEqual([]);
  });

  it("never says nothing is waiting when the list didn't load", async () => {
    down.add("driver_pay_review_inbox");
    open();
    expect(await screen.findByText(/Unable to load what is waiting/i)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is waiting/)).toBeNull();
  });

  it("keeps the other sections working when only the waiting list failed", async () => {
    down.add("driver_pay_review_inbox");
    open("?section=settlements");
    expect(await screen.findByText("Approved and locked settlements")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Settlements" })).toBeInTheDocument();
    expect(screen.getByText(/What is waiting couldn't be loaded/)).toBeInTheDocument();
  });

  it("makes a super admin choose whose pay to open", async () => {
    who.isSuperAdmin = true;
    open();
    fireEvent.click(await screen.findByRole("link", { name: "Other Org" }));
    await waitFor(() => expect(calls("driver_pay_review_inbox")).toContainEqual({ p_org_id: "o2" }));
    expect(calls("driver_pay_review_inbox")).not.toContainEqual({ p_org_id: "o1" });
  });

  it("ignores another organisation in an admin's address", async () => {
    open("?org=o2");
    await screen.findByRole("heading", { level: 1, name: /things to do/ });
    expect(calls("driver_pay_review_inbox")).toEqual([{ p_org_id: "o1" }]);
  });

  it("reads nothing while Driver Pay is switched off", async () => {
    flag.enabled = false;
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "Driver Pay is switched off" })).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe("each Driver Pay section", () => {
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("narrows the to-do list by kind and by driver", async () => {
    open();
    await screen.findByRole("button", { name: "Payment is overdue, Sam Okoro" });
    change("Which things", "Job needs a pay plan");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Payment is overdue/ })).toBeNull());
    change("Which things", "");
    change("Find a driver", "okoro");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Ana Costa/ })).toBeNull());
    expect(screen.getByRole("button", { name: "Payment is overdue, Sam Okoro" })).toBeInTheDocument();
  });

  it("says nothing is waiting only once the list has loaded empty", async () => {
    answers.driver_pay_review_inbox = [];
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "Nothing is waiting in Driver Pay" })).toBeInTheDocument();
  });

  it("shows only the plans asked for, and finds one by registration without its space", async () => {
    open("?section=jobs&show=ready");
    expect(await screen.findByRole("link", { name: "Pay plan for AB12 CDE" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Pay plan for BX22 KLM" })).toBeNull();
    change("Which jobs", "");
    change("Find a job", "bx22klm");
    expect(await screen.findByRole("link", { name: "Pay plan for BX22 KLM" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("link", { name: "Pay plan for AB12 CDE" })).toBeNull());
    change("Find a job", "zzz");
    expect(await screen.findByText("No job matches “zzz”.")).toBeInTheDocument();
  });

  it("shows approved pay and expenses exactly as the ledger has them", async () => {
    answers.driver_pay_workspace_jobs = [job("j1", "AB12 CDE", { segment_count: 1, segments: [seg("s1", "d1")], direct_earnings: [{ currency: "GBP", currency_exponent: 2, gross_minor: "123405" }], logged_expenses: [{ currency: "GBP", amount: "42.10" }, { currency: "EUR", amount: "9.00" }] })];
    open("?section=jobs");
    expect(await screen.findByRole("heading", { level: 1, name: "Every job has a pay plan" })).toBeInTheDocument();
    expect(within(panel()).getByText("£1,234.05")).toBeInTheDocument();
    expect(within(panel()).getByText("£42.10")).toBeInTheDocument();
    expect(within(panel()).getByText("EUR 9.00")).toBeInTheDocument();
  });

  it("sends a job with no driver to the job first, and one with no rate to Agreements", async () => {
    answers.driver_pay_workspace_jobs = [job("j9", "CV19 PQR", { driver_profile_id: null })];
    const first = open("?section=jobs");
    expect(await screen.findByText("Choose a driver first")).toBeInTheDocument();
    first.unmount();
    answers.driver_pay_workspace_jobs = [job("j3", "CV19 PQR", { segment_count: 1, segments: [seg("s3", "d1", null)] })];
    open("?section=jobs&item=j3");
    fireEvent.click(await screen.findByRole("button", { name: "Open Agreements" }));
    await waitFor(() => expect(address()).toBe("/control/driver-pay?section=agreements"));
  });

  it("asks for dates that make sense and reads no jobs until they do", async () => {
    open("?section=jobs&from=2026-12-10&to=2026-12-01");
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a start date that is on or before the end date.");
    expect(calls("driver_pay_workspace_jobs")).toEqual([]);
  });

  it("pays a claim back only after it is checked, with a reason and a reference", async () => {
    answers.driver_pay_approve_expense = { id: "approved" };
    open("?section=expenses");
    fireEvent.click(await within(await screen.findByRole("complementary", { name: "Selected" })).findByRole("button", { name: "Review eligibility" }));
    const approve = await within(panel()).findByRole("button", { name: "Approve reimbursement" });
    const [reason, reference] = [within(panel()).getByLabelText(/reason/i), within(panel()).getByLabelText(/reference/i)];
    fireEvent.change(reason, { target: { value: "Receipt checked" } });
    expect(approve).toBeDisabled();
    fireEvent.change(reference, { target: { value: "RC-1" } });
    fireEvent.click(approve);
    await waitFor(() => expect(calls("driver_pay_approve_expense")).toEqual([expect.objectContaining({ p_org_id: "o1", p_expense_id: "e1", p_segment_id: "s1", p_fingerprint: "fp", p_reason: "Receipt checked", p_review_reference: "RC-1" })]));
  });

  it("warns about a claim with no receipt, no payer or no pay plan", async () => {
    answers.driver_pay_list_expense_reviews = [claim("e1", { receipt_count: 0, funded_by: "unknown", segment_ids: [] })];
    open("?section=expenses");
    expect(await screen.findByText("No receipt on file")).toBeInTheDocument();
    expect(screen.getByText("Who paid is not recorded")).toBeInTheDocument();
    expect(screen.getByText("The job has no pay plan, so this can't be approved yet")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Review eligibility" })).toBeDisabled();
  });

  it("offers no approval on a claim already dealt with", async () => {
    answers.driver_pay_list_expense_reviews = [claim("e2", { state: "approved", funded_by: "company_card", approval: { id: "a", eligibility: "eligible", currency: "GBP", currency_exponent: 2, gross_minor: "4210" } })];
    open("?section=expenses&show=other");
    expect(await screen.findByRole("heading", { level: 1, name: "Every expense claim has been checked" })).toBeInTheDocument();
    expect(within(panel()).getByText("Paid by: company card")).toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Review eligibility" })).toBeNull();
  });

  it.each([["driver_pay_workspace_drivers", "", /Unable to load drivers/i], ["driver_pay_workspace_jobs", "?section=jobs", /Unable to load jobs/i], ["driver_pay_list_expense_reviews", "?section=expenses", /Unable to load expense claims/i]])("says so when %s fails, and tries again when asked", async (name, query, text) => {
    down.add(name);
    open(query);
    expect(await screen.findByText(text)).toBeInTheDocument();
    down.delete(name);
    fireEvent.click(screen.getByRole("button", { name: /try again|retry/i }));
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
  });

  it("opens nothing for someone outside the office", async () => {
    who.isAdmin = false;
    open();
    expect(await screen.findByText("Only office staff can open this.")).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
