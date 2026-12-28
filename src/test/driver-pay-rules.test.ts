/** What the desktop Driver Pay pages say and in what order. Amounts always come from the ledger. */
import { describe, expect, it } from "vitest";
import { byClaim, byPlanNeed, byUrgency, claimHeadline, claimText, fundedText, INBOX_LIMIT, planFacts, planHeadline, planState, sectionFor, sectionHeadline, SECTIONS, todo, todoAddress } from "@/features/control/desktop/pay/pay";
import type { Expense, JobCost, ReviewTask } from "@/features/driver-pay/workspaceApi";

const task = (code: string, over: Partial<ReviewTask> = {}): ReviewTask => ({ kind: "job", source_id: "s", driver_profile_id: "d1", service_date: "2026-12-03", code, ...over });
const part = (driver: string | null = "d1", version: string | null = "v1") => ({ driver_profile_id: driver, agreement_version_id: version });
const job = (over: Record<string, unknown> = {}) => ({ id: "j", job_date: "2026-12-03", driver_profile_id: "d1", planned_miles: "50", odometer_miles: null, segment_count: 1, segments: [part()], direct_earnings: [], logged_expenses: [], ...over }) as unknown as JobCost;
const bare = (over = {}) => job({ segments: [], segment_count: 0, ...over });
const claim = (state: string, date = "2026-12-03") => ({ state, date }) as Expense;

describe("the to-do list", () => {
  it.each([
    ["financial_plan_required", "jobs"], ["job_evidence_or_plan_required", "jobs"], ["assignment_review_required", "jobs"], ["route_review_required", "jobs"],
    ["missing_agreement", "agreements"], ["evidence_review_required", "earnings"], ["expense_approval_required", "expenses"], ["draft_exceptions", "settlements"],
    ["draft_ready_for_review", "settlements"], ["locked_source_hold", "settlements"], ["payment_overdue", "payments"], ["payment_outstanding", "payments"],
    ["paid_work_check_delayed", "settlements"],
  ])("%s is dealt with under %s", (code, go) => {
    expect(todo({ code, kind: "job" }).go).toBe(go);
    expect(todoAddress(task(code)).section).toBe(go);
  });
  it("still shows a kind of task it has never seen, and where to go", () => {
    expect(todo({ code: "new_ledger_check", kind: "expense" })).toMatchObject({ what: "New ledger check", go: "expenses", button: "Open Expense claims" });
    expect(todo({ code: "new_ledger_check", kind: "unheard_of" }).go).toBe("settlements");
  });
  it("puts urgent first, then oldest, with undated last", () => {
    const rows = [task("payment_outstanding", { source_id: "undated", service_date: null }), task("payment_outstanding", { source_id: "new" }), task("payment_outstanding", { source_id: "old", service_date: "2026-01-01" }), task("payment_overdue", { source_id: "urgent" })];
    expect(rows.sort(byUrgency).map((r) => r.source_id)).toEqual(["urgent", "old", "new", "undated"]);
  });
  it("only adds dates and the item where the section uses them", () => {
    expect(todoAddress(task("evidence_review_required", { kind: "segment" }))).toEqual({ section: "earnings", from: "2026-12-03", to: "2026-12-03", item: "" });
    expect(todoAddress(task("financial_plan_required", { service_date: null }))).toEqual({ section: "jobs", item: "s" });
    expect(todoAddress(task("expense_approval_required", { kind: "expense" }))).toEqual({ section: "expenses", item: "s" });
  });
});

describe("pay plans", () => {
  it("knows what each plan needs", () => {
    expect([bare(), job({ segments: [part("d1"), part("d2", null)] }), job({ driver_profile_id: "d2" }), job()].map(planState)).toEqual(["none", "norate", "changed", "ready"]);
  });
  it("lists the ones with a problem first, newest first within each", () => {
    const rows = [job({ id: "ready" }), bare({ id: "old", job_date: "2026-01-01" }), bare({ id: "new" }), job({ id: "changed", driver_profile_id: "d2" }), job({ id: "norate", segments: [part("d1", null)] })];
    expect(rows.sort(byPlanNeed).map((r) => r.id)).toEqual(["norate", "changed", "new", "old", "ready"]);
  });
  it.each([
    [[], "No jobs on these dates"], [[bare()], "The one job needs a pay plan"], [[bare(), bare()], "None of these 2 jobs has a pay plan"], [[bare(), bare(), job()], "Two of 3 jobs need a pay plan"],
    [[job(), job({ driver_profile_id: "d2" })], "1 pay plan to check"], [[job()], "Every job has a pay plan"],
  ])("sums them up (%#)", (jobs, text) => expect(planHeadline(jobs as JobCost[])).toBe(text));
  it("says what isn't known rather than calling it zero", () => {
    const said = planFacts(bare({ driver_profile_id: null, planned_miles: null })).map((f) => f.text);
    expect(said).toEqual(["No pay plan yet, so nothing can be earned on this job", "No driver on the job", "Route miles not known", "No odometer reading to compare", "No pay approved for this job yet"]);
  });
  it("describes a split plan, a missing rate and a changed driver", () => {
    expect(planFacts(job({ segment_count: 2, odometer_miles: "53", direct_earnings: [{}] })).map((f) => f.text)).toEqual(["Planned in two parts, with the rate fixed", "Route is 50 miles", "Odometer moved 53 miles. This is a check only and never changes pay"]);
    expect(planFacts(job({ segments: [part("d1", null)] }))[0]).toEqual({ tone: "alert", text: "Planned, but no agreement was in force to give a rate" });
    expect(planFacts(job({ driver_profile_id: "d2" }))[0].text).toBe("The plan names a different driver from the job");
  });
});

describe("expense claims", () => {
  it("counts only claims still waiting", () => {
    expect(claimHeadline([])).toBe("No expense claims");
    expect(claimHeadline([claim("approved")])).toBe("Every expense claim has been checked");
    expect(claimHeadline([claim("pending_review"), claim("pending_review"), claim("approved")])).toBe("Two expense claims to check");
  });
  it("puts the longest waiting first, then the newest dealt with", () => {
    const rows = [claim("approved", "2026-01-01"), claim("approved", "2026-02-01"), claim("pending_review", "2026-12-02"), claim("pending_review", "2026-12-01")];
    expect(rows.sort(byClaim).map((r) => r.date)).toEqual(["2026-12-01", "2026-12-02", "2026-02-01", "2026-01-01"]);
  });
  it("says plainly what happened and who paid", () => {
    expect(["pending_review", "not_reimbursable", "approved"].map((s) => claimText(claim(s)))).toEqual(["To check", "Not paid back", "Approved"]);
    expect(["driver_personal", "company_card", "unknown", "client_account"].map(fundedText)).toEqual(["The driver", "Company card", "Not recorded", "Client account"]);
  });
});

describe("section headings", () => {
  const many = (n: number) => Array.from({ length: n }, () => task("payment_overdue"));
  it("never says nothing is waiting before the list has loaded", () => {
    expect(sectionHeadline(SECTIONS[0], undefined)).toBe("Driver Pay");
    expect(sectionHeadline(sectionFor("payments"), undefined)).toBe("Payments");
    expect(sectionHeadline(SECTIONS[0], [])).toBe("Nothing is waiting in Driver Pay");
  });
  it("says at least that many when the list is full", () => {
    expect(sectionHeadline(SECTIONS[0], many(INBOX_LIMIT))).toBe("At least 500 things to do in Driver Pay");
    expect(sectionHeadline(SECTIONS[0], many(1))).toBe("One thing to do in Driver Pay");
  });
  it.each([
    ["earnings", "evidence_review_required", "Two pieces of finished work to check"], ["settlements", "draft_ready_for_review", "Two settlements to check"],
    ["payments", "payment_overdue", "Two settlements not fully paid"], ["agreements", "missing_agreement", "Two jobs with no agreed rate"], ["jobs", "financial_plan_required", "Pay plans"],
  ])("heads %s with its own work only", (key, code, text) => {
    expect(sectionHeadline(sectionFor(key), [task(code), task(code)])).toBe(text);
    expect(sectionHeadline(sectionFor(key), [])).toBe(sectionFor(key).label);
  });
  it("opens To do for an address it doesn't know", () => expect(sectionFor("nonsense")).toBe(SECTIONS[0]));
});
