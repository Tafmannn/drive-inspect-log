import { describe, expect, it } from "vitest";
import { BASE_KINDS, EXTRA_KINDS, blankForm, checkForm, chooseMethod, emptyPay, exampleEarnings, toTerms, type AgreementForm, type BaseKind, type ExtraKind, type Terms } from "./agreementModel";
import { fitsBoundary, locksFor, neighbours, nextStarts, pastStarts, settle, specialKinds, startRule } from "./agreementLocks";
import { calculateDriverPayV1 } from "./calculationV1";

const now = new Date("2026-12-23T12:00:00Z"), client = "11111111-1111-4111-8111-111111111111";
const paid = (...kinds: BaseKind[]): AgreementForm => ({ ...blankForm(), method: kinds.length > 1 ? "hybrid" : kinds[0], bases: kinds.map(k => ({ ...emptyPay(k), rate: "100" })), startAt: "2027-01-04T00:00" });
const extra = (kind: ExtraKind, rate = "10", unit?: "percent" | "job") => ({ [kind]: { ...emptyPay(kind), ...(unit ? { unit } : {}), rate } });
const terms = (f: AgreementForm): Terms => toTerms(f), ctx = (latest: AgreementForm | null) => ({ now, latestStart: latest && "2026-12-01T00:00:00Z", latestTerms: latest && terms(latest) });

describe("aborted jobs", () => {
  it.each([["daily", paid("per_day")], ["retainer", paid("retainer")], ["hybrid with a day rate", paid("per_mile", "per_day")], ["a daily guarantee", { ...paid("per_mile"), extras: extra("daily_guarantee", "90") }]])("locks the full agreed fee for %s and requires a fixed one", (_, f) => {
    const { form, notes } = settle(f, null); expect(form.abortMode).toBe("fixed"); expect(form.abortRate).toBe(""); expect(notes.join()).toContain("Aborted jobs now use a fixed fee"); expect(locksFor(form).fullAbort).toBeTruthy();
    expect(checkForm(form, ctx(null)).map(i => i.field)).toEqual(["abort"]); expect(checkForm({ ...form, abortRate: "0" }, ctx(null))).toEqual([]);
  });
  it("releases a forced fee when the clash goes, but keeps one that was typed or chosen", () => {
    const daily = settle(paid("per_day"), null).form, mile = chooseMethod(daily, "per_mile");
    expect(settle(mile, daily).form.abortMode).toBe("full_agreed"); expect(settle({ ...mile, abortRate: "40" }, { ...daily, abortRate: "40" }).form.abortMode).toBe("fixed");
    expect(settle({ ...paid("per_mile"), abortMode: "fixed" }, paid("per_mile")).form.abortMode).toBe("fixed");
  });
});
describe("extra pay", () => {
  it("switches off a job minimum with no job pay, and never carries a percentage over as money", () => {
    const f = { ...paid("per_mile"), extras: { ...extra("minimum_job", "25"), ...extra("urgent", "15", "percent"), ...extra("waiting", "12") } };
    const { form, notes } = settle(chooseMethod(f, "per_day"), f);
    expect(form.extras.minimum_job).toBeUndefined(); expect(form.extras.urgent).toMatchObject({ unit: "job", rate: "" }); expect(form.extras.waiting?.rate).toBe("12"); expect(notes).toHaveLength(3);
  });
  it("locks only the extras that cannot do anything", () => {
    const locked = (f: AgreementForm) => Object.keys(locksFor(f).extras).sort();
    expect(locked(blankForm())).toEqual([]); expect(locked(paid("per_mile"))).toEqual([]); expect(locked(paid("per_job"))).toEqual(["minimum_job"]); expect(locked(paid("per_day"))).toEqual(["daily_guarantee", "minimum_job"]); expect(locked(paid("retainer"))).toEqual(["minimum_job"]); expect(locked(paid("per_mile", "per_day"))).toEqual([]);
    expect(locked({ ...paid("per_job"), specials: [{ ...emptyPay("per_job"), id: "s", rate: "5", client, vehicle: "" }] })).toEqual([]);
  });
  it("refuses a top-up that is not above the pay it tops up", () => {
    const f = settle({ ...paid("per_mile", "per_day"), extras: extra("daily_guarantee", "100.00"), abortRate: "40", abortMode: "fixed" }, null).form;
    expect(checkForm(f, ctx(null)).map(i => i.field)).toEqual(["daily_guarantee"]); expect(checkForm({ ...f, extras: extra("daily_guarantee", "100.01") }, ctx(null))).toEqual([]);
  });
  it("removes special rates for pay that has gone, and never offers one for a retainer", () => {
    const f = { ...paid("per_mile", "retainer"), specials: [{ ...emptyPay("per_mile"), id: "a", rate: "1", client, vehicle: "" }, { ...emptyPay("retainer"), id: "b", rate: "1", client, vehicle: "" }] };
    expect(settle(f, null).form.specials.map(s => s.id)).toEqual(["a"]); const alone = settle(chooseMethod(f, "retainer"), f); expect(alone.form.specials).toEqual([]); expect(alone.notes.join()).toContain("Removed 2 special rates");
    expect(specialKinds(f, locksFor(f), EXTRA_KINDS)).not.toContain("retainer");
  });
});
describe("start dates", () => {
  const needs = (a: AgreementForm | null, b: AgreementForm) => startRule(b, a && terms(a))?.needs ?? null;
  const monthly = (): AgreementForm => { const f = paid("retainer"); return { ...f, bases: [{ ...f.bases[0], unit: "month" }] }; };
  it("only restricts a change that could mix two agreements", () => {
    expect(needs(null, paid("per_day"))).toBeNull(); expect(needs(paid("per_mile"), paid("per_job"))).toBeNull(); expect(needs(paid("per_mile"), paid("per_day"))).toEqual(["day"]); expect(needs(paid("per_day"), paid("per_mile"))).toEqual(["day"]);
    expect(needs(paid("retainer"), paid("per_mile"))).toEqual(["week"]); expect(needs(paid("per_mile"), monthly())).toEqual(["month"]); expect(needs(paid("per_mile"), { ...paid("per_mile"), cycle: "monthly" })).toEqual(["week", "month"]);
    expect(needs(paid("per_mile"), { ...paid("per_mile"), currency: "EUR" })).toEqual(["week"]); expect(needs(paid("per_mile"), { ...paid("per_mile"), vat: "exclusive" })).toBeNull();
  });
  it("lists the next valid UK dates, across clock changes and strictly in the future", () => {
    expect(nextStarts(["week"], now, 2)).toEqual(["2026-12-28T00:00", "2027-01-04T00:00"]); expect(nextStarts(["month"], now, 2)).toEqual(["2027-01-01T00:00", "2027-02-01T00:00"]); expect(nextStarts(["week", "month"], now, 3)).toEqual(["2027-02-01T00:00", "2027-03-01T00:00", "2027-11-01T00:00"]);
    expect(nextStarts(["day"], new Date("2027-06-30T23:00:00Z"), 1)).toEqual(["2027-07-02T00:00"]); expect(nextStarts(["day"], new Date("2027-06-30T22:59:00Z"), 1)).toEqual(["2027-07-01T00:00"]);
    expect(fitsBoundary("2027-01-04T09:00", ["day"])).toBe(false);
  });
  it("moves an unsafe start to the next safe one, and leaves a safe or empty one alone", () => {
    const go = (f: AgreementForm, latest = paid("retainer")) => settle({ ...f, abortMode: "fixed" }, null, ctx(latest)).form;
    expect(go({ ...paid("per_mile"), starts: "now" })).toMatchObject({ starts: "date", startAt: "2026-12-28T00:00" }); expect(go({ ...paid("per_mile"), startAt: "2027-01-05T09:00" }).startAt).toBe("2027-01-11T00:00"); expect(go(paid("per_mile")).startAt).toBe("2027-01-04T00:00"); expect(go({ ...paid("per_mile"), startAt: "" }).startAt).toBe("");
    expect(settle({ ...paid("per_mile"), starts: "now" }, null, ctx(paid("per_mile"))).form.starts).toBe("now");
    expect(checkForm({ ...paid("per_mile"), startAt: "2027-01-05T00:00" }, ctx(paid("retainer"))).map(i => i.field)).toEqual(["startAt"]);
  });
});
it("leaves every combination of options either calculable or flagged, and is stable", () => {
  const extras: (Partial<AgreementForm["extras"]>)[] = [{}, ...EXTRA_KINDS.map(k => extra(k, "150")), Object.assign({}, ...EXTRA_KINDS.map(k => extra(k, "150")))];
  let calculated = 0;
  for (let mask = 1; mask < 1 << BASE_KINDS.length; mask++) for (const e of extras) for (const abortMode of ["full_agreed", "fixed"] as const) {
    const f = settle({ ...paid(...BASE_KINDS.filter((_, i) => mask & 1 << i)), extras: { ...e }, abortMode, abortRate: "40" }, null, ctx(null)).form;
    expect(settle(f, f, ctx(null))).toEqual({ form: f, notes: [] });
    for (const pay of Object.values(f.extras)) if (!pay!.rate) pay!.rate = "5";
    expect(checkForm(f, ctx(null))).toEqual([]); expect(exampleEarnings(terms(f))).not.toBeNull();
    const t = terms(f); expect(() => calculateDriverPayV1(t.rules, { ...t, vat_rate: String(t.vat_rate) }, { event: "abort", planned_miles: "10", approved_hours: "1", agreed_abort_hours: "1" })).not.toThrow(); calculated++;
  }
  expect(calculated).toBe(31 * 10 * 2);
});

describe("a start in the past", () => {
  const mile: AgreementForm = { ...chooseMethod(blankForm(), "per_mile"), bases: [{ ...emptyPay("per_mile"), rate: "0.35" }], starts: "date" }, at = new Date("2026-12-24T21:00:00Z");
  const v = (version: number, start: string, form = mile) => ({ version, start, terms: toTerms(form) }), midDay = v(1, "2026-12-23T20:21:00Z");
  const check = (form: AgreementForm, versions = [midDay]) => checkForm({ ...form, reference: "R", reason: "R" }, { now: at, latestStart: versions[versions.length - 1]?.start ?? null, latestTerms: versions[versions.length - 1]?.terms, latestVersion: 1, versions }).filter(i => i.field === "startAt").map(i => i.message);
  it("covers the time before a version that already started, back to a year", () => {
    expect(check({ ...mile, startAt: "2026-12-01T00:00" })).toEqual([]); expect(check({ ...mile, startAt: "2026-12-01T00:00" }, [])).toEqual([]);
    expect(check({ ...mile, startAt: "2025-12-01T00:00" })).toEqual(["Choose a date within the last year."]);
    expect(check({ ...mile, startAt: "2026-12-23T20:21" })).toEqual(["Version 1 already starts then. Choose another date."]);
    expect(neighbours({ now: at, versions: [midDay, v(2, "2026-12-01T00:00:00Z")] }, "2026-12-10T00:00:00Z")).toMatchObject({ before: { version: 2 }, after: { version: 1 } });
  });
  it("refuses terms that would change part-way through a day or period", () => {
    const daily: AgreementForm = { ...chooseMethod(mile, "per_day"), bases: [{ ...emptyPay("per_day"), rate: "90" }], startAt: "2026-12-01T00:00" };
    expect(check(daily)[0]).toMatch(/run until version 1 starts, 23 Dec 2026, 20:21, which is part-way/); expect(check({ ...mile, cycle: "monthly", startAt: "2026-12-01T00:00" })).toHaveLength(1);
    expect(check(daily, [v(1, "2026-12-23T00:00:00Z")])).toEqual([]);
  });
  it("keeps a chosen past date, and offers only usable ones", () => {
    const weekly: AgreementForm = { ...chooseMethod(mile, "retainer"), bases: [{ ...emptyPay("retainer"), rate: "300" }], startAt: "2026-12-07T00:00" }, ctx = { now: at, latestStart: "2026-11-02T00:00:00Z", latestTerms: toTerms(mile), versions: [v(1, "2026-11-02T00:00:00Z")] };
    expect(settle(weekly, null, ctx).form.startAt).toBe("2026-12-07T00:00"); expect(settle({ ...weekly, startAt: "2026-12-08T00:00" }, null, ctx).form.startAt).toBe("2026-12-14T00:00");
    expect(pastStarts(["week"], at, 3)).toEqual(["2026-12-21T00:00", "2026-12-14T00:00", "2026-12-07T00:00"]); expect(pastStarts(["month"], at, 99)).toHaveLength(12);
  });
});
it("switches off a job minimum when a flat fee already sets one", () => {
  const f = { ...paid("per_mile"), extras: extra("minimum_job", "35") }, { form, notes } = settle(chooseMethod(f, "flat"), f);
  expect(form.extras.minimum_job).toBeUndefined(); expect(notes.join()).toContain("already pays the flat fee"); expect(settle(form, form)).toEqual({ form, notes: [] });
});
