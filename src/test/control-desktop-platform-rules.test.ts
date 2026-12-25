/** The rules behind the desktop Super Admin pages: what each organisation needs, what went wrong, what changed, and the words used for each. */
import { describe, expect, it } from "vitest";
import { alertAction, alertWords, canDealWith, findAlerts, jobReference } from "@/features/control/desktop/platform/alerts";
import { describeAudit, describeOverride, findChanges, mergeChanges, statusText, type AuditRow, type Names, type OverrideRow } from "@/features/control/desktop/platform/changes";
import { jobPattern } from "@/features/control/desktop/platform/jobSearch";
import { assessOrg, byNeed, initials, lastSevenDays, platformHeadline, setUpSteps, type OrgRow, type OrgSources, type Person } from "@/features/control/desktop/platform/orgHealth";
import { inPlatform } from "@/features/control/desktop/platform/paths";
import { groupProblems, nowText, onDayOf, problemKind, technicalText, type LogRow } from "@/features/control/desktop/platform/problems";
import { agoText, dayText, listText, momentIn, sinceText } from "@/features/control/desktop/platform/when";
import { deriveComplianceExceptions, deriveStateExceptions, deriveSyncExceptions } from "@/features/attention/engine/exceptionEngine";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { scoreOrg } from "@/features/onboarding/lib/completion";

const TODAY = "2026-11-20";
const NOW = Date.parse(`${TODAY}T11:20:00Z`);
const NO_JARGON = /[→—·_{}[\]]|undefined|null|NaN/;

const ORG = {
  id: "o1", name: "Example Logistics", legal_name: "Example Logistics Ltd", company_number: "01234567", registered_address: "1 Example Road", trading_address: null,
  main_contact_name: "Pat Lane", main_contact_email: "pat@example.com", main_contact_phone: "0113 496 0000", logo_url: "logo.png", primary_colour: "navy", billing_plan: "growth", max_users: 10,
  vat_registered: false, vat_number: null, bank_name: "Example Bank", bank_account_name: "Example Logistics Ltd", bank_sort_code: "112233", bank_account_number: "12345678", status: "active", created_at: "2026-03-02T09:00:00Z",
} as unknown as OrgRow;
const org = (over: Record<string, unknown> = {}) => ({ ...ORG, ...over }) as OrgRow;
const person = (over: Partial<Person> = {}): Person => ({ userId: "u1", name: "Pat Lane", email: "pat@example.com", orgId: "o1", role: "admin", status: "active", archived: false, ...over });
const alert = (over: Partial<AttentionException> = {}) => ({ id: "a1", title: "Completed job has no price", detail: "Add a price", severity: "high", category: "billing", orgId: "o1", orgName: "Example Logistics", jobId: "job-1", createdAt: `${TODAY}T09:00:00Z`, actionLabel: "View job", actionRoute: "/jobs/job-1", ...over }) as AttentionException;
const sources = (over: Partial<OrgSources> = {}): OrgSources => ({ people: [person(), person({ userId: "u2", name: "Sam Reed", role: "driver" })], documents: [], alerts: [], moves: [], ...over });
const assess = (o = ORG, from: Partial<OrgSources> = {}) => assessOrg(o, sources(from), TODAY);
const doc = (endsOn: string | null, over = {}) => ({ orgId: "o1", type: "operator_licence", fileName: "licence.pdf", endsOn, addedAt: "2026-01-01T00:00:00Z", ...over });
const keys = (l: ReturnType<typeof assess>) => l.needs.map((n) => n.key);

describe("what an organisation needs", () => {
  it("needs nothing when every check loaded and came back clear", () => {
    const line = assess();
    expect(line.needs).toEqual([]);
    expect(line.checked).toBe(true);
    expect(line.facts.map((f) => f.text)).toEqual(["VAT is off, so invoices carry no VAT", "No urgent alerts are open", "Set-up is complete", "2 people can sign in, one is an admin", "Bank details are on its invoices"]);
  });
  it("puts a missing VAT number first, and only when VAT is on", () => {
    expect(keys(assess(org({ vat_registered: true, billing_plan: null })))).toEqual(["vat-number", "set-up"]);
    expect(keys(assess(org({ vat_registered: true, vat_number: "GB123" })))).toEqual([]);
    expect(keys(assess(org({ vat_registered: true, vat_number: "  " })))).toEqual(["vat-number"]);
  });
  it("counts only that organisation's urgent alerts, and groups the same ones", () => {
    const line = assess(ORG, { alerts: [alert(), alert({ id: "a2" }), alert({ id: "a3", title: "Driving licence expired" }), alert({ id: "a4", severity: "medium" }), alert({ id: "a5", orgId: "o2" })] });
    expect(line.needs[0]).toMatchObject({ key: "alerts", tone: "danger", text: "Check 3 urgent alerts", headline: "Three urgent alerts are open" });
    expect(line.needs[0].advice).toMatchObject({ reason: "Completed job has no price (2) and Driving licence has ended.", to: "/super-admin/attention?org=o1" });
    expect(assess(ORG, { alerts: [alert()] }).needs[0]).toMatchObject({ text: "Check 1 urgent alert", headline: "One urgent alert is open" });
  });
  it("does not count its own document twice when an alert covers it too", () => {
    const line = assess(ORG, { documents: [doc("2026-11-10")], alerts: [alert({ jobId: undefined, category: "compliance", actionRoute: "/super-admin/orgs/o1" })] });
    expect(keys(line)).toEqual(["licence-ended"]);
  });
  it.each([
    ["2026-11-19", "licence-ended", "The operator licence ended yesterday", "Ended yesterday"],
    ["2026-11-20", "licence-ending", "The operator licence ends today", "Ends today"],
    ["2026-11-21", "licence-ending", "The operator licence ends tomorrow", "1 day left"],
    ["2026-12-20", "licence-ending", "The operator licence ends on Sun 20 Dec", "30 days left"],
  ])("reads an operator licence with an end date of %s", (endsOn, key, headline, text) => {
    const line = assess(ORG, { documents: [doc(endsOn)] });
    expect(line.needs[0]).toMatchObject({ key, headline });
    expect(line.documents!.find((d) => d.label === "Operator licence")!.text).toBe(text);
  });
  it("leaves a document with plenty of time alone, uses the newest one, and says when a date was never entered", () => {
    expect(assess(ORG, { documents: [doc("2026-12-21")] }).needs).toEqual([]);
    expect(assess(ORG, { documents: [doc("2026-10-01"), doc("2027-10-01", { addedAt: "2026-10-02T00:00:00Z" })] }).needs).toEqual([]);
    const states = assess(ORG, { documents: [doc(null)] }).documents!;
    expect(states.map((d) => d.text)).toEqual(["Not on file", "Not on file", "No end date"]);
  });
  it("tells an organisation with nobody in it from one with no admin", () => {
    expect(assess(ORG, { people: [] }).needs[0]).toMatchObject({ key: "people", advice: { to: "/super-admin/users", state: { openCreate: true } } });
    expect(keys(assess(ORG, { people: [person({ role: "driver" })] }))).toEqual(["admin"]);
    expect(keys(assess(ORG, { people: [person({ status: "pending_activation" })] }))).toEqual([]);
    expect(keys(assess(ORG, { people: [person({ role: "client" })] }))).toEqual(["people"]);
    expect(assess(ORG, { people: [person(), person({ role: "driver", archived: true }), person({ role: "driver", status: "suspended" })] }).users).toBe(1);
  });
  it("asks for bank details when invoices don't say where to pay", () => {
    expect(assess(org({ bank_account_number: null })).needs[0]).toMatchObject({ key: "bank", advice: { to: "/super-admin/orgs/o1#invoicing" } });
  });
  it("names the next set-up step, then what is left after it", () => {
    const line = assess(org({ logo_url: null, primary_colour: null, billing_plan: null }));
    expect(line.needs[0]).toMatchObject({ extra: "Still to add after that: billing plan", advice: { title: "Add the logo and brand colour", reason: "One of the three steps is done." } });
  });
  it("covers every detail the set-up score asks for, so a gap can never read as complete", () => {
    const blank = { id: "o1", name: "" } as unknown as OrgRow;
    const missing = scoreOrg(blank).missing;
    expect(missing.length).toBeGreaterThan(5);
    expect(setUpSteps(blank).flatMap((s) => s.missing).sort()).toEqual([...missing].sort());
  });
});

describe("a list that did not load", () => {
  it.each([["people"], ["documents"], ["alerts"]] as const)("never reads as all clear without %s", (key) => {
    const line = assess(ORG, { [key]: null });
    expect(line.checked).toBe(false);
    expect(platformHeadline([line]).title).toBe("Nothing found so far.");
  });
  it("never claims there are no alerts, users or documents", () => {
    const line = assess(ORG, { people: null, documents: null, alerts: null, moves: null });
    expect(line).toMatchObject({ needs: [], users: null, documents: null, moves: null });
    expect(line.facts.map((f) => f.text).join()).not.toMatch(/alert|sign in/);
  });
  it("does not say no alerts are open when only some checks loaded, but still shows the ones found", () => {
    const quiet = assess(ORG, { someAlertsMissing: true });
    expect(quiet.checked).toBe(false);
    expect(quiet.facts.some((f) => /alert/.test(f.text))).toBe(false);
    expect(keys(assess(ORG, { someAlertsMissing: true, alerts: [alert()] }))).toEqual(["alerts"]);
  });
});

describe("the order and the headline", () => {
  const vat = assess(org({ id: "o1", vat_registered: true }));
  const bank = assess(org({ id: "o2", name: "Test Movers", bank_account_number: null }), { people: [person({ orgId: "o2" })] });
  const clear = assess(org({ id: "o3", name: "Axentra" }), { people: [person({ orgId: "o3" })] });
  const unsure = assess(org({ id: "o4", name: "Sample Transport" }), { people: null });
  it("puts urgent first, then things to do, then not fully checked, then clear", () => {
    expect([clear, unsure, bank, vat].sort(byNeed).map((l) => l.id)).toEqual(["o1", "o2", "o4", "o3"]);
  });
  it("puts the busier of two alike first", () => {
    const busy = assess(org({ id: "o5", name: "Zed", vat_registered: true }), { moves: [{ orgId: "o5", day: TODAY }] });
    expect([vat, busy].sort(byNeed)[0].id).toBe("o5");
    expect(busy.moves).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });
  it.each([
    ["none at all", [], "No organisations yet."],
    ["one that needs something", [vat], "Example Logistics needs something from you."],
    ["one that is clear", [clear], "Nothing needs you right now."],
    ["both", [vat, bank], "Both organisations need something from you."],
    ["one of three", [vat, clear, clear], "One of three organisations needs something from you."],
    ["two of four", [vat, bank, clear, clear], "Two of four organisations need something from you."],
    ["all three", [vat, bank, vat], "All three organisations need something from you."],
  ])("says it plainly for %s", (_, lines, title) => expect(platformHeadline(lines).title).toBe(title));
  it("says where to start and why", () => {
    expect(platformHeadline([vat, bank]).detail).toBe("Start with Example Logistics, which charges VAT but has no VAT number saved.");
    expect(platformHeadline([clear]).detail).toBe("Every check on Axentra came back clear.");
  });
  it("makes initials from any name", () => {
    expect(["Example Logistics", "Axentra", "A & B", "Ø 12", "運輸 Logistics", "", "&&"].map(initials)).toEqual(["EL", "AX", "AB", "Ø1", "運L", "?", "?"]);
  });
  it("counts seven days ending today, across a month end", () => {
    expect(lastSevenDays("2026-12-02")).toEqual(["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  });
});

const log = (over: Partial<LogRow> = {}): LogRow => ({ id: "l1", event: "upload_failed", severity: "error", message: "x", created_at: `${TODAY}T11:00:00Z`, job_id: "job-1", user_id: "u1", context: { org_id: "o1" }, ...over });

describe("problems", () => {
  it("groups repeats by kind and organisation, and keeps when it began", () => {
    const rows = [log(), log({ id: "l2", created_at: `${TODAY}T08:40:00Z`, job_id: "job-2" }), log({ id: "l3", event: "photo_upload_failed", job_id: null }), log({ id: "l4", context: { org_id: "o2" } })];
    const [a, b] = groupProblems(rows);
    expect([a.times, b.times].sort()).toEqual([1, 3]);
    const main = [a, b].find((p) => p.orgId === "o1")!;
    expect(main).toMatchObject({ kind: { title: "Photos didn't upload", effect: "open" }, first: `${TODAY}T08:40:00Z`, last: `${TODAY}T11:00:00Z`, jobIds: ["job-1", "job-2"], userIds: ["u1"] });
  });
  it.each([
    ["ResizeObserver loop completed with undelivered notifications.", "none", "Browser layout notice"],
    ["Failed to fetch dynamically imported module: https://x/a.js", "handled", "App updated while someone had it open"],
    ["undefined is not an object (evaluating 'window.ethereum.selectedAddress')", "none", "Error from a browser add-on"],
    ["Script error.", "open", "Error with no details"],
    ["TypeError: Failed to fetch", "open", "Connection lost"],
    ["The operation was aborted.", "none", "Loading stopped part way"],
    ["Cannot read properties of undefined", "open", "Something on a page stopped working"],
  ])("reads the page error %s", (message, effect, title) => expect(problemKind(log({ event: "uncaught_error", message }))).toMatchObject({ effect, title }));
  it("says why a phone couldn't store photos, only when that was recorded", () => {
    expect(problemKind(log({ event: "storage_probe_failed", context: { kind: "quota_exceeded" } })).means).toMatch(/^The phone was full/);
    expect(problemKind(log({ event: "storage_probe_failed", context: null })).means).toMatch(/didn't say why/);
  });
  it("keeps a record it has no words for, under its own name, and claims nothing about it", () => {
    expect(problemKind(log({ event: "some_new_event" }))).toEqual({ id: "some_new_event", title: "Some new event", effect: "open", means: undefined, next: undefined });
  });
  it("puts what may need a person first", () => {
    const groups = groupProblems([log({ event: "duplicate_job_skipped" }), log({ event: "gcs_fallback_to_internal" }), log({ created_at: `${TODAY}T01:00:00Z` })]);
    expect(groups.map((p) => p.kind.effect)).toEqual(["open", "handled", "none"]);
  });
  it("says still happening or how long it has been quiet, and never fixed", () => {
    const at = (created_at: string, event = "upload_failed") => nowText(groupProblems([log({ created_at, event })])[0], NOW);
    expect(at(`${TODAY}T10:21:00Z`)).toEqual({ text: "Still happening", tone: "danger" });
    expect(at(`${TODAY}T08:20:00Z`)).toMatchObject({ text: expect.stringMatching(/^Quiet for 3 ?h/), tone: "muted" });
    expect(at(`${TODAY}T10:21:00Z`, "gcs_fallback_to_internal")).toEqual({ text: "Saved another way", tone: "success" });
    expect(at(`${TODAY}T10:21:00Z`, "blocked_status_transition")).toEqual({ text: "No effect", tone: "muted" });
  });
  it("uses the UK day, not the server's", () => {
    const summer = log({ created_at: "2026-07-09T23:30:00Z" }); // 00:30 on the 10th in the UK
    expect(onDayOf([summer], "2026-07-10")).toHaveLength(1);
    expect(onDayOf([summer], "2026-07-09")).toHaveLength(0);
  });
  it("copies technical details without names or registrations", () => {
    const text = technicalText(groupProblems([log({ context: { org_id: "o1", error: "timeout", vehicle_reg: "LN19 FTO", email: "pat@example.com" } })])[0]);
    expect(text).toContain("Error: timeout");
    expect(text).not.toMatch(/LN19|pat@/);
  });
});

const names: Names = { people: new Map([["u1", person()], ["u2", person({ userId: "u2", name: "Sam Reed", role: "driver" })]]), permissions: new Map([["jobs.delete", "Delete jobs"]]), today: TODAY };
const audit = (action: string, over: Partial<AuditRow> = {}) => describeAudit({ id: "c1", action, performed_by: "u1", performed_by_email: "pat@example.com", target_user_id: "u2", target_org_id: "o1", before_state: null, after_state: {}, created_at: `${TODAY}T09:00:00Z`, ...over } as AuditRow, names);
const override = (over: Partial<OverrideRow> = {}): OverrideRow => ({ id: "v1", actor_id: "u1", job_id: "job-1", org_id: "o1", from_status: "completed", to_status: "pod_ready", reason: "Signed POD needs checking again", created_at: `${TODAY}T10:00:00Z`, reg: "LN19 FTO", ...over });

describe("changes", () => {
  it.each([
    ["create_user", { role: "driver", email: "sam@example.com" }, "Added Sam Reed as a driver", "access"],
    ["resend_invite", {}, "Sent Sam Reed's invite again", "access"],
    ["update_profile", { phone: "1" }, "Changed Sam Reed's details", "other"],
    ["update_driver_profile", { phone: "1" }, "Changed Sam Reed's driver details", "other"],
    ["set_role", { role: "admin" }, "Made Sam Reed an admin", "access"],
    ["sync_role_from_db", { role: "admin" }, "Refreshed Sam Reed's role at sign-in", "other"],
    ["set_permission_override", { permission_key: "jobs.delete", grant_type: "allow" }, "Changed Sam Reed's permissions", "access"],
    ["activate", {}, "Switched on Sam Reed's account", "access"],
    ["reactivate", {}, "Switched Sam Reed's account back on", "access"],
    ["suspend", {}, "Suspended Sam Reed's account", "access"],
    ["archive_driver", {}, "Archived Sam Reed", "access"],
    ["restore_driver", {}, "Brought Sam Reed back from the archive", "access"],
    ["create_org", { name: "Test Movers" }, "Added the organisation Test Movers", "access"],
    ["portal_invite", {}, "Invited Sam Reed to the customer portal", "access"],
    ["portal_resend", {}, "Sent Sam Reed's customer portal invite again", "access"],
    ["portal_suspend", {}, "Suspended Sam Reed's customer portal access", "access"],
    ["portal_reactivate", {}, "Switched Sam Reed's customer portal access back on", "access"],
    ["portal_remove", {}, "Removed Sam Reed from the customer portal", "access"],
    ["assign_driver", {}, "Added Sam Reed as a driver", "access"],
    ["assign_driver_denied", {}, "Tried to add Sam Reed as a driver, and was refused", "access"],
    ["invoice_emailed", { invoice_number: "INV-0101" }, "Emailed invoice INV-0101", "money"],
    ["app_setting_update", { key: "DRIVER_PAY_ENABLED", value: true }, "Turned on Driver Pay & Settlements", "money"],
    ["app_setting_update", { key: "pricing_defaults", value: { a: 1 } }, "Changed the pricing rules", "money"],
    ["some_new_action", {}, "Some new action", "other"],
  ])("puts %s in plain words", (action, after_state, what, group) => {
    const c = audit(action, { after_state: after_state as never });
    expect(c).toMatchObject({ what, group, who: "Pat Lane", orgId: "o1" });
    expect(c.what).not.toMatch(NO_JARGON);
  });
  it("never says a permission took effect when it is only recorded", () => {
    const permission = (permission_key: string, grant_type: string) => audit("set_permission_override", { after_state: { permission_key, grant_type } });
    expect(permission("jobs.delete", "deny")).toMatchObject({ fields: [{ label: "Delete jobs", was: null, now: "Not allowed" }], effect: "This is only recorded. What they can do is still set by their role." });
    expect(permission("pod.view", "allow").effect).toMatch(/POD files follows this/);
    expect(permission("driver_pay.audit.view", "default")).toMatchObject({ fields: [{ now: "Same as others in their role" }], effect: expect.stringMatching(/Driver Pay follows this/) });
  });
  it("shows only what differs, and never guesses a value from before", () => {
    const state = { phone: "07700 900123", first_name: "Sam", updated_at: "x" };
    expect(audit("update_profile", { before_state: { ...state, phone: null, updated_at: "y" }, after_state: state }).fields).toEqual([{ label: "Phone", was: "Not set", now: "07700 900123" }]);
    expect(audit("update_profile", { after_state: { phone: "07700 900123" } }).fields).toEqual([{ label: "Phone", was: null, now: "07700 900123" }]);
  });
  it("says when who did it was not recorded", () => {
    expect(audit("activate", { performed_by: null, performed_by_email: "unknown" }).who).toBe("Not recorded");
    expect(audit("activate", { performed_by: "gone", performed_by_email: "old@example.com" }).who).toBe("old@example.com");
    expect(audit("suspend", { target_user_id: null }).what).toBe("Suspended someone's account");
  });
  it("puts job corrections in, with was, now, the reason and what it does to invoicing", () => {
    expect(describeOverride(override(), names)).toMatchObject({ what: "Corrected the status of LN19 FTO", group: "money", reason: "Signed POD needs checking again", fields: [{ label: "Job status", was: "Completed", now: "POD ready" }], open: { to: "/jobs/job-1" } });
    expect(describeOverride(override({ from_status: "assigned", to_status: "new", reg: null }), names)).toMatchObject({ what: "Corrected the status of a job", group: "other" });
    expect(statusText("pod_ready")).toBe("POD ready");
  });
  it("merges both newest first, and filters by access and money, organisation and words", () => {
    const row = (id: string, action: string, over = {}) => ({ id, action, performed_by: "u1", performed_by_email: null, target_user_id: "u2", target_org_id: "o1", before_state: null, after_state: { phone: "0113" }, created_at: `${TODAY}T09:00:00Z`, ...over }) as unknown as AuditRow;
    const all = mergeChanges([row("c1", "suspend"), row("c2", "update_profile", { target_org_id: "o2" })], [override()], names);
    const find = (over = {}) => findChanges(all, { accessAndMoney: false, orgId: null, search: "", ...over }, (id) => (id === "o2" ? "Test Movers" : "Example Logistics")).map((c) => c.id);
    expect(find()).toEqual(["override:v1", "c1", "c2"]);
    expect(find({ accessAndMoney: true })).toEqual(["override:v1", "c1"]);
    expect(find({ orgId: "o2" })).toEqual(["c2"]);
    expect(find({ search: "test sam" })).toEqual(["c2"]);
    expect(find({ search: "pod ready" })).toEqual(["override:v1"]);
  });
});

describe("alerts in plain words", () => {
  it.each([
    ["Pickup taking too long", "95m in pickup — threshold 60m", "Collection is taking a long time", "The collection was last updated 1h 35m ago. This shows after 1h."],
    ["POD generation delayed", "45m since POD_READY — threshold 30m", "POD is waiting to be reviewed", "Ready for 45m. This shows after 30m."],
    ["Missing driver signature", "All 2 inspection(s) lack driver signature", "No driver signature", "None of the job's inspections has a driver signature."],
    ["Repeated upload failures", "4 upload failures in last 24h", "Photos keep failing to upload", "4 uploads failed in the last 24 hours."],
    ["Blocked status transition", "Attempted: assigned → completed", "Status change refused", "Someone tried to move it from assigned to completed, and the app stopped it."],
    ["Blocked status transition", "Attempted: ? → ?", "Status change refused", "Someone tried to move it out of order, and the app stopped it."],
    ["Expired: operator_licence", "Organisation — operator_licence (overdue)", "Operator licence has ended", "The organisation's own document."],
    ["Expires in 0d: driving_licence", "Sam Reed — driving_licence", "Driving licence ends tomorrow", "Sam Reed"],
    ["Expires in 12d: goods_in_transit_insurance", "Sam Reed — goods_in_transit_insurance", "Goods in transit insurance ends in 13 days", "Sam Reed"],
    ["Licence expires in 5d", "Sam Reed — licence renewal due", "Driving licence ends in 6 days", "Sam Reed"],
    ["Right to work not captured", "Sam Reed — RTW status missing", "Right to work isn't recorded", "Sam Reed"],
    ["Bank details not captured", "Sam Reed — payout details missing", "Bank details aren't recorded", "Sam Reed"],
  ])("%s: %s", (title, detail, saidTitle, saidDetail) => {
    expect(alertWords({ title, detail })).toEqual({ title: saidTitle, detail: saidDetail });
  });
  it("leaves no codes or raw records in anything the shared rules raise", () => {
    const at = new Date().toISOString();
    const event = (name: string, context: unknown) => ({ event: name, job_id: null, created_at: at, context });
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    const raised = [
      ...deriveSyncExceptions([event("duplicate_job_skipped", { vehicle_reg: "LN19 FTO", source: "sheet_import" })]),
      ...deriveStateExceptions([event("blocked_status_transition", { from: "pod_ready", to: "new" }), event("blocked_status_transition", {}), event("blocked_inspection_resubmit", {})]),
      ...deriveComplianceExceptions(
        [inDays(-3), inDays(0.5), inDays(9)].flatMap((expires_at, i) => ["organisation", "driver", "client"].map((related_type) => ({ id: `${related_type}${i}`, related_type, related_id: "r1", document_type: "operator_licence", expires_at, org_id: "o1" }))),
        [{ user_id: "u2", full_name: "Sam Reed", org_id: "o1", licence_expiry: null, right_to_work: null, bank_captured: false, is_active: true, archived_at: null }, { user_id: "u3", full_name: null, org_id: "o1", licence_expiry: inDays(-2), right_to_work: "British", bank_captured: true, is_active: true, archived_at: null }],
      ),
    ];
    expect(raised.length).toBeGreaterThan(14);
    for (const e of raised) {
      const words = alertWords(e);
      expect(`${words.title} ${words.detail}`).not.toMatch(NO_JARGON);
      expect(alertAction(e).to).not.toBe("/admin/logs");
    }
  });
  it("only offers to mark an alert as dealt with when there is something to save it against", () => {
    expect(canDealWith(alert({ jobId: undefined, orgId: undefined }))).toBe(false);
    expect(canDealWith(alert({ jobId: undefined }))).toBe(true);
  });
  it("never shows the start of a job's id as its reference", () => {
    expect(jobReference(alert({ jobId: "1234567890", jobNumber: "12345678" }))).toBeNull();
    expect(jobReference(alert({ jobNumber: "AX-1" }))).toBe("AX-1");
  });
  it("filters by organisation, kind, time and words, including the registration", () => {
    const list = [alert(), alert({ id: "a2", orgId: "o2", orgName: "Test Movers", jobId: "job-2", createdAt: "2026-11-15T09:00:00Z" }), alert({ id: "a3", category: "timing", createdAt: "2026-11-01T09:00:00Z" }), alert({ id: "a4", category: "compliance", jobId: undefined })];
    const find = (over = {}) => findAlerts(list, { orgId: "", kind: "", since: "any", search: "", ...over }, NOW, new Map([["job-2", "GK18 ZEA"]])).map((e) => e.id);
    expect(find()).toEqual(["a1", "a2", "a3", "a4"]);
    expect(find({ orgId: "o2" })).toEqual(["a2"]);
    expect(find({ kind: "timing" })).toEqual(["a3"]);
    expect([find({ since: "today" }), find({ since: "week" }), find({ since: "older" })]).toEqual([["a1"], ["a1", "a2"], ["a3"]]);
    expect(find({ search: "gk18 test" })).toEqual(["a2"]);
  });
});

describe("finding a job to correct", () => {
  it.each([["LN19 FTO", "%LN19%FTO%"], ["ln19fto", "%ln19%fto%"], ["Sam Reed", "%Sam%Reed%"], ["50%, (x)*", "%50%x%"], ["  ", null], ["%_,", null]])("searches %s", (typed, pattern) => expect(jobPattern(typed)).toBe(pattern));
});

describe("times and addresses", () => {
  it("says times as a person would", () => {
    expect([agoText(`${TODAY}T11:19:40Z`, NOW, TODAY), agoText(`${TODAY}T11:14:00Z`, NOW, TODAY), agoText(`${TODAY}T08:00:00Z`, NOW, TODAY), agoText("2026-11-19T23:00:00Z", NOW, TODAY), agoText("2026-11-12T10:00:00Z", NOW, TODAY)]).toEqual(["Just now", "6 min ago", "3h ago", "Yesterday", "Thu 12 Nov"]);
    expect([sinceText(`${TODAY}T08:40:00Z`, TODAY), sinceText("2026-11-19T18:40:00Z", TODAY), momentIn(`${TODAY}T08:40:00Z`, TODAY)]).toEqual(["08:40", "Yesterday 18:40", "today at 08:40"]);
    expect([dayText("2025-12-03", TODAY), dayText("", TODAY)]).toEqual(["3 Dec 2025", "Date not recorded"]);
    expect([listText([]), listText(["a"]), listText(["a", "b"]), listText(["a", "b", "c", "d"])]).toEqual(["", "a", "a and b", "a, b and 2 more"]);
  });
  it("knows a Super Admin address from one that only looks like it", () => {
    expect(["/super-admin", "/super-admin/orgs/o1", "/control/super-admin"].every(inPlatform)).toBe(true);
    expect(["/admin", "/super-administrator", "/control", "/jobs/super-admin"].some(inPlatform)).toBe(false);
  });
});
