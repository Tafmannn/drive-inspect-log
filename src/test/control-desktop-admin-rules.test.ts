/** The rules behind the desktop Admin pages: what each person and each onboarding form needs, and the words used for it. */
import { describe, expect, it } from "vitest";
import { assessForm, byStage, canEditForm, findForms, formsHeadline } from "@/features/control/desktop/admin/onboarding";
import { driverHref, inAdmin } from "@/features/control/desktop/admin/paths";
import { assessPerson, byNeed, findPeople, lockedFor, onboardingFor, peopleHeadline, personHeading, personName, type DriverDetails, type PeopleSources } from "@/features/control/desktop/admin/people";
import { groupPermissions } from "@/features/users/lib/permissionGroups";
import type { OnboardingRecord } from "@/lib/onboardingApi";
import type { PermissionsData, UserProfile } from "@/lib/userLifecycleApi";

const TODAY = "2026-11-20";
const NO_JARGON = /[→—·_{}[\]]|undefined|null|NaN|pending|profile/i;

const record = (over = {}) => ({ id: "d1", user_id: "u2", is_active: true, archived_at: null, archive_reason: null, full_name: "Sam Reed", display_name: null, licence_expiry: "2029-05-01", ...over });
const user = (over: Record<string, unknown> = {}, driver: Record<string, unknown> | null = {}) => ({
  id: "p2", auth_user_id: "u2", email: "sam@example.com", first_name: "Sam", last_name: "Reed", display_name: null, phone: null, role: "driver", account_status: "active", org_id: "o1", is_protected: false,
  profile_photo_path: null, created_at: "2026-03-02T09:00:00Z", updated_at: "2026-03-02T09:00:00Z", activated_at: "2026-03-03T09:00:00Z", suspended_at: null, suspension_reason: null, driver_profiles: driver ? [record(driver)] : [], ...over,
}) as unknown as UserProfile;
const details = (over: Partial<DriverDetails> = {}): DriverDetails => ({ user_id: "u2", full_name: "Sam Reed", phone: "0113 496 0002", licence_number: "REED123", licence_expiry: "2029-05-01", right_to_work: "verified", home_postcode: "LS1 1AA", trade_plate_number: "123 AB", bank_captured: true, ...over });
const form = (over: Partial<OnboardingRecord> = {}) => ({
  id: "f1", org_id: "o1", linked_user_id: null, full_name: "Sam Reed", display_name: null, phone: null, email: "sam@example.com", employment_type: "contractor", trade_plate_number: null, licence_expiry: "2029-05-01", notes: null, status: "pending_review",
  reviewed_by: null, reviewed_at: null, review_notes: null, headshot_url: "h", licence_front_url: "f", licence_back_url: null, created_at: "2026-11-10T09:00:00Z", updated_at: "2026-11-10T09:00:00Z", ...over,
}) as OnboardingRecord;
const from = (over: Partial<PeopleSources> = {}): PeopleSources => ({ drivers: new Map([["u2", details()]]), onboarding: [], superAdmin: false, ...over });
const assess = (u = user(), sources = from()) => assessPerson(u, sources, TODAY);
const keys = (l: ReturnType<typeof assess>) => l.needs.map((n) => n.key);
const said = (l: { facts: { text: string }[] }) => l.facts.map((f) => f.text).join(" | ");

describe("what a person needs", () => {
  it("asks nothing for a driver who is set up", () => {
    const l = assess();
    expect(l).toMatchObject({ needs: [], checked: true, access: "in", name: "Sam Reed", roleText: "Driver", phone: "0113 496 0002" });
    expect(personHeading(l)).toBe("Nothing needs you here");
    expect(said(l)).toContain("Driving licence runs to 1 May 2029");
  });
  it("asks for driver details when a driver has none, because the app holds them out", () => {
    const l = assess(user({}, null));
    expect(l.needs[0]).toMatchObject({ key: "driver-details", tone: "danger", advice: { action: "open", to: "/admin/drivers/u2/complete" } });
    expect(l.hasRecord).toBe(false);
  });
  it("asks for someone invited to be let in, and nothing else until then", () => {
    const l = assess(user({ account_status: "pending_activation", activated_at: null }, null));
    expect(keys(l)).toEqual(["activate"]);
    expect(l.needs[0].advice.action).toBe("activate");
    expect(said(l)).toContain("An invite link works for 24 hours");
  });
  it.each([
    ["2026-11-19", "licence-ended", "danger", "Their driving licence ended yesterday"], ["2026-11-20", "licence-ending", "warning", "Their driving licence ends today"],
    ["2026-12-20", "licence-ending", "warning", "Their driving licence ends on Sun 20 Dec"],
  ])("speaks up for a licence that ends %s", (licence_expiry, key, tone, headline) => { expect(assess(user({}, { licence_expiry })).needs[0]).toMatchObject({ key, tone, headline }); });
  it("leaves a licence with more than 30 days alone, and never treats a missing date as fine", () => {
    expect(keys(assess(user({}, { licence_expiry: "2026-12-21" })))).toEqual([]);
    expect(keys(assess(user({}, { licence_expiry: null })))).toEqual(["licence-date"]);
  });
  it("points at the onboarding form that is holding a driver out", () => {
    expect(assess(user(), from({ onboarding: [form()] })).needs[0]).toMatchObject({ key: "onboarding", tone: "danger", text: "Check their onboarding", advice: { to: "/admin/onboarding?record=f1" } });
    expect(assess(user(), from({ onboarding: [form({ status: "draft" })] })).needs[0].text).toBe("Finish their onboarding");
    expect(assess(user(), from({ onboarding: [form({ status: "approved" })] })).needs).toEqual([]);
    const down = assess(user(), from({ onboarding: [form({ status: "rejected" })] }));
    expect(down.needs).toEqual([]);
    expect(said(down)).toContain("Their onboarding was turned down");
  });
  it("matches a form the way the app does: by account, else by one email match", () => {
    const u = user();
    expect(onboardingFor(u, [form(), form({ id: "f2", linked_user_id: "u2", email: null })])?.id).toBe("f2");
    expect(onboardingFor(u, [form(), form({ id: "f2" })])).toBeUndefined();
    expect(onboardingFor(user({ email: "" }), [form({ email: "" })])).toBeUndefined();
  });
  it("won't say nothing is needed when the onboarding list didn't load", () => {
    const l = assess(user(), from({ onboarding: null }));
    expect(l.checked).toBe(false);
    expect(personHeading(l)).toBe("Nothing found so far");
    expect(assess(user({ role: "admin" }, null), from({ onboarding: null })).checked).toBe(true);
  });
  it("says what is still blank only when it was loaded, and never mentions pay", () => {
    expect(said(assess(user(), from({ drivers: new Map([["u2", details({ licence_number: null, trade_plate_number: null })]]) })))).toMatch(/Still to add: .*licence number/i);
    expect(said(assess(user(), from({ drivers: null })))).not.toMatch(/Still to add|filled in/);
    expect(said(assess())).not.toMatch(/pay/i);
  });
  it("asks nothing for people who can't get in on purpose, and says why", () => {
    const off = assess(user({ account_status: "suspended", suspended_at: "2026-11-18T09:00:00Z", suspension_reason: "Waiting for insurance" }, { licence_expiry: "2020-01-01" }));
    expect(off.needs).toEqual([]);
    expect(said(off)).toContain("Suspended on Wed 18 Nov: Waiting for insurance");
    const gone = assess(user({ account_status: "suspended" }, { archived_at: "2026-11-01T09:00:00Z", archive_reason: "Moved away" }));
    expect(gone).toMatchObject({ access: "archived", needs: [] });
    expect(personHeading(gone)).toBe("No longer working with you");
  });
  it("puts the blocking thing first and lists the rest as facts", () => {
    const l = assess(user({}, { licence_expiry: null }), from({ onboarding: [form()] }));
    expect(keys(l)).toEqual(["onboarding", "licence-date"]);
    expect(l.facts[0].text).toBe("No end date is saved for their licence");
  });
  it("asks nothing of an admin about an account only a super admin can change", () => {
    const boss = user({ role: "super_admin", account_status: "pending_activation" }, null);
    expect(assess(boss)).toMatchObject({ needs: [], accessText: "Waiting" });
    expect(said(assess(boss))).toMatch(/Waiting for a super admin to let them in.*Only a super admin can change this account/);
    expect(assess(user({ is_protected: true }, { licence_expiry: "2020-01-01" })).needs).toEqual([]);
    expect(keys(assess(boss, from({ superAdmin: true })))).toEqual(["activate"]);
  });
  it("uses plain words, whatever is wrong", () => {
    const every = [assess(), assess(user({}, null)), assess(user({ account_status: "pending_activation" })), assess(user({}, { licence_expiry: null, is_active: false })), assess(user({ org_id: null, is_protected: true, role: "admin" }, null)), assess(user({ role: "client", org_id: null }, null)), assess(user(), from({ onboarding: [form()] }))];
    for (const l of every) for (const t of [personHeading(l), l.accessText, l.roleText, ...l.facts.map((f) => f.text), ...l.needs.flatMap((n) => [n.text, n.headline, n.because, n.advice.title, n.advice.reason ?? "", n.advice.button])]) expect(t).not.toMatch(NO_JARGON);
  });
  it("falls back to a name people will recognise", () => {
    expect(personName({ display_name: " ", first_name: null, last_name: null, email: "pat.lane@example.com" })).toBe("pat.lane");
  });
});

describe("who may change an account", () => {
  it.each([[false, false, "driver", false], [false, true, "driver", true], [false, false, "super_admin", true], [true, true, "super_admin", false]])("super admin %s, protected %s, %s", (superAdmin, is_protected, role, locked) => {
    expect(lockedFor({ role, is_protected }, superAdmin)).toBe(locked);
  });
  it("only shows sensitive permissions to a super admin", () => {
    const data = { role: "admin", catalog: [{ key: "a", label: "A", category: "jobs", description: null, is_sensitive: false }, { key: "b", label: "B", category: "jobs", description: null, is_sensitive: true }], role_defaults: { a: true }, overrides: { a: { grant_type: "deny" } } } as unknown as PermissionsData;
    expect(groupPermissions(data, false).jobs.map((p) => [p.key, p.roleDefault, p.effective])).toEqual([["a", true, "deny"]]);
    expect(groupPermissions(data, true).jobs).toHaveLength(2);
    expect(groupPermissions(undefined, true)).toEqual({});
  });
});

describe("the list of people", () => {
  const lines = [
    assess(user({ auth_user_id: "a", first_name: "Bea", last_name: "Lunt", role: "admin", email: "bea@example.com" }, null)), assess(user({ auth_user_id: "b", first_name: "Cal", account_status: "pending_activation" })),
    assess(user({ auth_user_id: "c", first_name: "Dev", org_id: "o2" }, null)), assess(user({ auth_user_id: "d", first_name: "Ed", account_status: "suspended" }, { archived_at: "2026-11-01T09:00:00Z" })),
  ].sort(byNeed);
  const find = (over = {}) => findPeople(lines, { show: "current", role: "", org: "", search: "", ...over }).map((l) => l.id);
  it("puts the most urgent first and archived drivers out of the way", () => {
    expect(lines.map((l) => l.id)).toEqual(["c", "b", "a", "d"]);
    expect(find()).toEqual(["c", "b", "a"]);
    expect(find({ show: "all" })).toHaveLength(4);
    expect(find({ show: "archived" })).toEqual(["d"]);
  });
  it("finds people by name, email, role, organisation and what they need", () => {
    expect(find({ search: "BEA example" })).toEqual(["a"]);
    expect(find({ role: "driver" })).toEqual(["c", "b"]);
    expect(find({ org: "o2" })).toEqual(["c"]);
    expect(find({ show: "needs" })).toEqual(["c", "b"]);
    expect(find({ show: "waiting" })).toEqual(["b"]);
  });
  it("opens with who to start with", () => {
    expect(peopleHeadline(lines, 0)).toEqual({ title: "Two of three people need something from you.", detail: "Start with Dev Reed, who has no driver details yet." });
    expect(peopleHeadline([lines[1]], 0)).toEqual({ title: "Cal Reed needs something from you.", detail: "It's Cal Reed, who can't get in until you activate their account." });
    expect(peopleHeadline([lines[1], ...Array.from({ length: 11 }, () => lines[2])], 0).title).toBe("1 of 12 people needs something from you.");
  });
  it("only says all is well when everything was checked", () => {
    expect(peopleHeadline([assess()], 0).title).toBe("Nothing needs you right now.");
    expect(peopleHeadline([assess()], 2).title).toBe("Two drivers are waiting to be checked.");
    expect(peopleHeadline([assess(user(), from({ onboarding: null }))], null).title).toBe("Nothing found so far.");
  });
});

describe("driver onboarding", () => {
  const line = (over: Partial<OnboardingRecord> = {}, emails: ReadonlySet<string> | null = null) => assessForm(form(over), TODAY, emails);
  it("knows what each stage needs", () => {
    expect(line().need?.text).toBe("Check and approve");
    expect(line({ licence_front_url: null }).need?.text).toBe("Check it, 1 photo missing");
    expect(line({ status: "draft" }).need?.text).toBe("Send it for checking");
    expect(line({ status: "draft", headshot_url: null, licence_front_url: null }).need).toMatchObject({ text: "Add photo of them and licence front", headline: "Two photos still to add" });
    expect(line({ status: "approved", headshot_url: null }).need).toBeNull();
    expect([canEditForm("draft"), canEditForm("pending_review"), canEditForm("approved"), canEditForm("rejected")]).toEqual([true, true, false, false]);
  });
  it("counts the back of the licence as optional", () => {
    expect(line().missing).toEqual([]);
    expect(line().photoText).toBe("2 of 3");
  });
  it("says a licence has ended, and that a blank date is blank", () => {
    expect(said(line({ licence_expiry: "2026-11-01" }))).toContain("The licence on the form ended on Sun 1 Nov");
    expect(said(line({ licence_expiry: null }))).toContain("No licence end date on the form");
  });
  it("only says what approving does when it knows whether they have an account", () => {
    expect(line({}, new Set(["sam@example.com"])).waiting).toMatch(/waiting screen until you decide/);
    expect(line({}, new Set(["other@example.com"]))).toMatchObject({ waiting: expect.stringMatching(/doesn't give them an account/) });
    expect(said(line({}, new Set()))).toContain("No user has this email yet");
    expect(said(line({ email: null }, new Set()))).toContain("No email on the form");
    expect(line().waiting).toMatch(/^If they can already sign in/);
    expect(said(line())).not.toMatch(/email/);
  });
  it("lists the oldest one to check first, then unfinished, then decided", () => {
    const lines = [line({ id: "ok", status: "approved" }), line({ id: "new" }), line({ id: "no", status: "rejected" }), line({ id: "old", full_name: "Pat Lane", created_at: "2026-11-01T09:00:00Z" }), line({ id: "draft", status: "draft" })].sort(byStage);
    expect(lines.map((l) => l.id)).toEqual(["old", "new", "draft", "no", "ok"]);
    expect(formsHeadline(lines)).toEqual({ title: "Two drivers are waiting for you to check.", detail: "Start with Pat Lane, whose form is the oldest. One form is not finished yet." });
    expect(findForms(lines, { stage: "draft", search: "" }).map((l) => l.id)).toEqual(["draft"]);
    expect(findForms(lines, { stage: "", search: "pat" }).map((l) => l.id)).toEqual(["old"]);
  });
  it("uses plain words at every stage", () => {
    expect([formsHeadline([]).title, formsHeadline([line({ status: "approved" })]).title, formsHeadline([line({ status: "draft" })]).detail]).toEqual(["No driver onboarding yet.", "Nobody is waiting for you to check.", "One form is not finished yet."]);
    for (const l of [line(), line({ status: "draft", headshot_url: null }), line({ status: "approved", reviewed_at: "2026-11-12T09:00:00Z" }), line({ status: "rejected", licence_expiry: null, email: null }, new Set())])
      for (const t of [l.statusText, l.photoText, l.waiting, l.need?.text ?? "", l.need?.headline ?? "", ...l.facts.map((f) => f.text)]) expect(t).not.toMatch(NO_JARGON);
  });
});

describe("addresses", () => {
  it.each([["/control/admin", true], ["/admin/onboarding", true], ["/admin/users", true], ["/admin/drivers/u2", false], ["/admin", false], ["/control/administration", false], ["/super-admin/users", false]])("%s", (path, yes) => { expect(inAdmin(path)).toBe(yes); });
  it("brings you back to the list you came from", () => { expect(driverHref("u2", "/control/admin?role=driver")).toBe("/admin/drivers/u2?from=%2Fcontrol%2Fadmin%3Frole%3Ddriver"); });
});
