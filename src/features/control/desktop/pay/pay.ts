/** The words and order of the desktop Driver Pay pages. Every amount and rule comes from the pay ledger; nothing is worked out here. */
import type { Tab } from "@/features/driver-pay/PayNavigation";
import { readableState, type Expense, type JobCost, type ReviewTask } from "@/features/driver-pay/workspaceApi";
import type { OrgFact } from "../platform/orgHealth";
import { countWord, plural } from "../planTime";

export interface Section { key: string; tab: Tab; label: string; detail: string }
export const SECTIONS: Section[] = [
  { key: "", tab: "Review inbox", label: "To do", detail: "Drivers join this list once they have a first pay date. Checking something here never pays anyone." },
  { key: "jobs", tab: "Overview", label: "Pay plans", detail: "A plan fixes who drove which part of a job, and the agreed rate." },
  { key: "earnings", tab: "Earnings", label: "Earnings", detail: "Check the evidence for finished work, then approve what the driver earned." },
  { key: "expenses", tab: "Expenses", label: "Expense claims", detail: "Only money a driver paid out of their own pocket is paid back." },
  { key: "settlements", tab: "Settlements", label: "Settlements", detail: "Prepare what a driver is owed for a week or month, check it, then lock it." },
  { key: "payments", tab: "Payment History", label: "Payments", detail: "Record bank transfers you have already made. Nothing is paid from here." },
  { key: "agreements", tab: "Agreements", label: "Agreements", detail: "What each driver has agreed to be paid, and from when." },
  { key: "leavers", tab: "Final settlement", label: "Leavers", detail: "The last settlement for a driver who is leaving." },
  { key: "reports", tab: "Reports", label: "Reports", detail: "What is owed, closed months and files for the accounts." },
  { key: "margin", tab: "Profitability", label: "Margin", detail: "What jobs left after driver pay and expenses in the pay ledger." },
];
export const sectionFor = (key: string | null): Section => SECTIONS.find((s) => s.key === key) ?? SECTIONS[0];

/** The list stops at 500, so a full one means at least that many. */
export const INBOX_LIMIT = 500;

type Where = "jobs" | "earnings" | "expenses" | "settlements" | "payments" | "agreements";
interface Todo { what: string; why: string; go: Where; button: string; tone: "danger" | "warning" }
const TODO: Record<string, Todo> = {
  financial_plan_required: { what: "Job needs a pay plan", why: "Make the plan before the driver starts, so the rate is fixed.", go: "jobs", button: "Make the plan", tone: "warning" },
  job_evidence_or_plan_required: { what: "Job started without a pay plan", why: "The driver can't earn on this job until it has one.", go: "jobs", button: "Make the plan", tone: "danger" },
  assignment_review_required: { what: "Driver changed after the plan was made", why: "The plan still names the earlier driver.", go: "jobs", button: "Check the plan", tone: "danger" },
  missing_agreement: { what: "No agreed rate for this job", why: "The driver had no agreement in force, so no rate could be fixed.", go: "agreements", button: "Open Agreements", tone: "danger" },
  route_review_required: { what: "Route miles are missing", why: "Pay by the mile can't be worked out without them.", go: "jobs", button: "Check the plan", tone: "warning" },
  evidence_review_required: { what: "Finished work to check", why: "Check the evidence, then approve what the driver earned.", go: "earnings", button: "Check the evidence", tone: "warning" },
  expense_approval_required: { what: "Expense claim to check", why: "Check the receipt and who paid before it is added to their pay.", go: "expenses", button: "Check the claim", tone: "warning" },
  draft_exceptions: { what: "Draft settlement has problems", why: "Some work in this period can't be settled yet.", go: "settlements", button: "Open Settlements", tone: "danger" },
  draft_ready_for_review: { what: "Draft settlement ready to check", why: "Check every item before you lock it.", go: "settlements", button: "Open Settlements", tone: "warning" },
  locked_source_hold: { what: "Settlement on hold", why: "Something it was based on changed after it was approved. Correct it before you pay any more.", go: "settlements", button: "Open Settlements", tone: "danger" },
  payment_overdue: { what: "Payment is overdue", why: "It was approved but not fully paid. Record the transfer once the money has gone.", go: "payments", button: "Record a payment", tone: "danger" },
  payment_outstanding: { what: "Approved, not fully paid", why: "Record the transfer once the money has gone.", go: "payments", button: "Record a payment", tone: "warning" },
  paid_work_check_delayed: { what: "Checks on paid work are behind", why: "Fully paid work is checked again every two hours. Some of it has waited more than a day, so a late change to old evidence might not show here yet.", go: "settlements", button: "Open Settlements", tone: "warning" },
};
const KIND: Record<string, Where> = { job: "jobs", segment: "earnings", expense: "expenses", draft: "settlements", settlement: "settlements" };
/** What a task means and where it is dealt with. A code added later still shows, in the ledger's own words. */
export function todo(task: Pick<ReviewTask, "code" | "kind">): Todo {
  const said = readableState(task.code);
  return TODO[task.code] ?? { what: said.charAt(0).toUpperCase() + said.slice(1), why: "", go: KIND[task.kind] ?? "settlements", button: `Open ${sectionFor(KIND[task.kind] ?? "settlements").label}`, tone: "warning" };
}
export const taskKey = (t: ReviewTask) => `${t.kind}:${t.source_id}:${t.code}`;
export const byUrgency = (a: ReviewTask, b: ReviewTask) =>
  Number(todo(b).tone === "danger") - Number(todo(a).tone === "danger") || (a.service_date ?? "9999").localeCompare(b.service_date ?? "9999");

/** The part of the address that opens the right section, on the right day where the section works by date. */
export function todoAddress(task: ReviewTask): Record<string, string> {
  const { go } = todo(task);
  const day = (go === "jobs" || go === "earnings") && task.service_date ? { from: task.service_date, to: task.service_date } : {};
  return { section: go, ...day, item: task.kind === "job" || task.kind === "expense" ? task.source_id : "" };
}

export type PlanState = "none" | "norate" | "changed" | "ready";
export function planState(job: JobCost): PlanState {
  if (!job.segments.length) return "none";
  if (job.segments.some((s) => !s.agreement_version_id)) return "norate";
  return job.segments[0].driver_profile_id !== job.driver_profile_id ? "changed" : "ready";
}
export const PLAN_TEXT: Record<PlanState, string> = { none: "Needs a plan", norate: "No agreed rate", changed: "Driver changed", ready: "Planned" };
export const SHOW_PLANS = [["", "All jobs"], ["none", "Needs a plan"], ["norate", "No agreed rate"], ["changed", "Driver changed"], ["ready", "Planned"]] as const;
const ORDER: PlanState[] = ["norate", "changed", "none", "ready"];
export const byPlanNeed = (a: JobCost, b: JobCost) => ORDER.indexOf(planState(a)) - ORDER.indexOf(planState(b)) || (b.job_date ?? "").localeCompare(a.job_date ?? "");

export function planHeadline(jobs: JobCost[]): string {
  if (!jobs.length) return "No jobs on these dates";
  const none = jobs.filter((j) => planState(j) === "none").length;
  if (none) return none === jobs.length ? (none === 1 ? "The one job needs a pay plan" : `None of these ${none} jobs has a pay plan`) : `${countWord(none, true)} of ${jobs.length} jobs ${none === 1 ? "needs" : "need"} a pay plan`;
  const check = jobs.filter((j) => planState(j) !== "ready").length;
  return check ? `${plural(check, "pay plan")} to check` : "Every job has a pay plan";
}

export function planFacts(job: JobCost): OrgFact[] {
  const state = planState(job);
  const plan: OrgFact = state === "none" ? { tone: "alert", text: "No pay plan yet, so nothing can be earned on this job" }
    : state === "norate" ? { tone: "alert", text: "Planned, but no agreement was in force to give a rate" }
    : state === "changed" ? { tone: "alert", text: "The plan names a different driver from the job" }
    : { tone: "ok", text: `Planned${job.segment_count > 1 ? ` in ${countWord(job.segment_count)} parts` : ""}, with the rate fixed` };
  return [
    plan,
    ...(job.driver_profile_id ? [] : [{ tone: "alert", text: "No driver on the job" } as OrgFact]),
    job.planned_miles == null ? { tone: "alert", text: "Route miles not known" } : { tone: "none", text: `Route is ${Number(job.planned_miles)} miles` },
    job.odometer_miles == null ? { tone: "none", text: "No odometer reading to compare" } : { tone: "none", text: `Odometer moved ${job.odometer_miles} miles. This is a check only and never changes pay` },
    ...(job.direct_earnings.length ? [] : [{ tone: "none", text: "No pay approved for this job yet" } as OrgFact]),
  ];
}

export const waiting = (e: Expense) => e.state === "pending_review" || e.funded_by === "unknown";
export const claimHeadline = (claims: Expense[]) => { const n = claims.filter(waiting).length; return n ? `${countWord(n, true)} expense ${n === 1 ? "claim" : "claims"} to check` : claims.length ? "Every expense claim has been checked" : "No expense claims"; };
export const byClaim = (a: Expense, b: Expense) => Number(waiting(b)) - Number(waiting(a)) || (waiting(a) ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
export const claimText = (e: Expense) => {
  if (e.funded_by === "unknown") return "Check payer";
  if (waiting(e)) return "To check";
  if (e.state === "not_reimbursable") return "Not paid back";
  const said = readableState(e.state);
  return said.charAt(0).toUpperCase() + said.slice(1);
};
const FUNDED: Record<string, string> = { driver_personal: "The driver", company_card: "Company card", unknown: "Not recorded" };
export const fundedText = (by: string) => FUNDED[by] ?? by.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** What the page is about, from the jobs waiting in it. Null while the list hasn't loaded, so nothing is said to be clear. */
export function sectionHeadline(section: Section, tasks: ReviewTask[] | undefined): string {
  if (!tasks) return section.key ? section.label : "Driver Pay";
  if (!section.key) return tasks.length >= INBOX_LIMIT ? `At least ${INBOX_LIMIT} things to do in Driver Pay` : tasks.length ? `${countWord(tasks.length, true)} ${tasks.length === 1 ? "thing" : "things"} to do in Driver Pay` : "Nothing is waiting in Driver Pay";
  const n = tasks.filter((t) => todo(t).go === section.key).length;
  if (!n) return section.label;
  const say = (many: number, one: string) => `${countWord(many, true)} ${many === 1 ? one : `${one}s`}`;
  switch (section.key) {
    case "earnings": return `${say(n, "piece")} of finished work to check`;
    case "settlements": return `${say(n, "settlement")} to check`;
    case "payments": return `${say(n, "settlement")} not fully paid`;
    case "agreements": return `${say(n, "job")} with no agreed rate`;
    default: return section.label;
  }
}
