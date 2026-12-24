import { describe, expect, it } from "vitest";
import { agreementReference, bump, fillReference, isFlatPlusMiles, methodText, payForMiles, pricesByMiles, spread, totalFor, abortClash, blankForm, changesBetween, checkForm, chooseMethod, confirmRate, draftPayload, emptyPay, exampleEarnings, exampleTable, EXTRA_KINDS, defaultTry, formFromTerms, headlineText, londonInstant, notIncluded, payText, rateText, readDraft, sameRate, termRows, toRules, toTerms, tryText, vatText, type AgreementForm, type Terms, plainDecimal } from "./agreementModel";
import { buildAgreementPdf } from "./agreementPdf";

const now = new Date("2026-12-23T12:00:00Z"), ctx = { now, latestStart: null };
const client = "11111111-1111-4111-8111-111111111111", clients = [{ id: client }];
const mileage = (rate = "0.30", change: Partial<AgreementForm> = {}): AgreementForm => { const f = chooseMethod(blankForm(), "per_mile"); return { ...f, bases: [{ ...f.bases[0], rate }], startAt: "2027-01-04T00:00", ...change }; };
const extra = (kind: typeof EXTRA_KINDS[number], rate: string, unit?: "percent" | "job") => ({ [kind]: { ...emptyPay(kind), ...(unit ? { unit } : {}), rate } });
const messages = (f: AgreementForm, c = ctx) => checkForm(f, c, clients).map(i => i.short);

describe("agreement form to stored terms", () => {
  it("builds the exact stored rules and keeps rates as typed decimals", () => {
    expect(toRules(mileage("0.30", { expenses: ["Fuel"], extras: { ...extra("waiting", "12.00") } }))).toEqual({ schema_version: 1, base_stack: "single", rounding: "half_up_per_component", partial_day: "full_day", hourly_breaks: "approved_net_hours",
      abort: { mode: "full_agreed" }, expense_policy: { allowed_categories: ["Fuel"], receipt_required: true }, components: [{ kind: "per_mile", unit: "mile", rate: "0.30" }, { kind: "waiting", unit: "hour", rate: "12.00" }] });
  });
  it("stores bands with an open last band, hybrid as additive, and special rates with their scope", () => {
    const f = mileage(); f.bases[0] = { ...f.bases[0], unit: "graduated_miles", bands: [{ upTo: "100", rate: "0.35" }, { upTo: "ignored", rate: "0.28" }] };
    const hybrid = chooseMethod(f, "hybrid"); hybrid.specials = [{ ...emptyPay("per_mile"), id: "s", rate: "0.32", client, vehicle: "  Van " }];
    const rules = toRules(hybrid);
    expect(rules.base_stack).toBe("additive");
    expect(rules.components[0]).toEqual({ kind: "per_mile", unit: "graduated_miles", bands: [{ up_to: "100", rate: "0.35" }, { up_to: null, rate: "0.28" }] });
    expect(rules.components[2]).toEqual({ kind: "per_mile", unit: "mile", rate: "0.32", client_id: client, vehicle_type: "van" });
  });
  it("round-trips every pay type, and never copies the start date, reference or reason", () => {
    const f: AgreementForm = { ...chooseMethod(mileage("0.3055"), "hybrid"), extras: Object.assign({}, ...EXTRA_KINDS.map(k => extra(k, "5"))), specials: [{ ...emptyPay("waiting"), id: "s", rate: "15", client, vehicle: "" }], abortMode: "fixed", abortRate: "40", partialDay: "approved_fraction", vat: "inclusive", vatRate: "20.00", cycle: "monthly", expenses: ["Fuel", "Old category"], receipt: false, reference: "AGR-9", reason: "x" };
    const terms = { ...toTerms(f), vat_rate: "20.00" }, back = formFromTerms(terms);
    expect(toRules(back)).toEqual(terms.rules);
    expect(back).toMatchObject({ method: "hybrid", cycle: "monthly", vat: "inclusive", vatRate: "20", startAt: "", reference: "", reason: "", receipt: false });
  });
  it("keeps the rate already entered when switching to hybrid and back", () => {
    const hybrid = chooseMethod(mileage("0.41"), "hybrid");
    expect(hybrid.bases.map(b => b.kind)).toEqual(["per_mile", "per_day"]);
    expect(chooseMethod(hybrid, "per_mile").bases).toEqual([expect.objectContaining({ kind: "per_mile", rate: "0.41" })]);
  });
});

describe("checks", () => {
  it("passes a complete agreement and asks for what is missing", () => {
    expect(checkForm(mileage(), ctx, clients)).toEqual([]);
    expect(messages(blankForm())).toEqual(["Choose how this driver is paid", "Choose a start date"]);
  });
  it.each([["", "Enter the mileage rate"], ["12.33333", "Shorten the mileage rate"], ["1,2", "Correct the mileage rate"], ["-1", "Correct the mileage rate"], ["1e3", "Correct the mileage rate"], ["0.00", "Enter the mileage rate"]])("refuses the rate %j", (rate, short) => { expect(messages(mileage(rate))).toEqual([short]); });
  it("refuses daily, guaranteed or retainer pay with the full agreed abort fee, and accepts a fixed fee", () => {
    for (const f of [chooseMethod(mileage(), "hybrid"), chooseMethod(mileage(), "per_day"), chooseMethod(mileage(), "retainer"), mileage("0.3", { extras: extra("daily_guarantee", "90") })]) {
      expect(abortClash(f)).toBe(true); expect(messages(f)).toContain("Set a fixed fee for aborted jobs");
      expect(messages({ ...f, abortMode: "fixed", abortRate: "40" })).not.toContain("Set a fixed fee for aborted jobs");
    }
    expect(messages(mileage("0.3", { abortMode: "fixed" }))).toEqual(["Enter the aborted job fee"]);
  });
  it("refuses extras that could never be calculated without job pay", () => {
    const daily = (extras: AgreementForm["extras"]) => { const f = chooseMethod(blankForm(), "per_day"); return { ...f, bases: [{ ...f.bases[0], rate: "90" }], abortMode: "fixed" as const, abortRate: "0", startAt: "2027-01-04T00:00", extras }; };
    expect(messages(daily(extra("minimum_job", "25")))).toEqual(["Switch off the minimum job payment"]);
    expect(messages(daily(extra("urgent", "10", "percent")))).toEqual(["Switch off the urgent job premium"]);
    expect(messages(daily(extra("urgent", "10", "job")))).toEqual([]);
  });
  it("checks band order, special rate scope, overlap and missing customers", () => {
    const f = mileage(); f.bases[0] = { ...f.bases[0], unit: "graduated_miles", bands: [{ upTo: "100", rate: "0.4" }, { upTo: "100.0", rate: "0.3" }, { upTo: "", rate: "" }] };
    expect(messages(f)).toEqual(["Set where band 2 ends", "Enter the band 3 rate"]);
    const s = (id: string, scope: { client?: string; vehicle?: string }) => ({ ...emptyPay("per_mile"), id, rate: "0.4", client: "", vehicle: "", ...scope });
    expect(messages(mileage("0.3", { specials: [s("a", {})] }))).toEqual(["Say who the special rate is for"]);
    expect(messages(mileage("0.3", { specials: [s("a", { client }), s("b", { vehicle: "van" })] }))).toEqual(["Remove an overlapping special rate"]);
    expect(messages(mileage("0.3", { specials: [s("a", { client }), s("b", { client, vehicle: "van" })] }))).toEqual([]);
    expect(messages(mileage("0.3", { specials: [s("a", { client: "gone" })] }))).toEqual(["Remove a special rate"]);
    expect(messages({ ...chooseMethod(mileage("0.3", { specials: [s("a", { client })] }), "per_job"), bases: [{ ...emptyPay("per_job"), rate: "40" }] })).toEqual(["Remove a special rate"]);
  });
  it("requires a future start after any version that is already scheduled", () => {
    expect(messages(mileage("0.3", { startAt: "2026-12-23T11:59" }))).toEqual(["Choose a later start date"]);
    const scheduled = { now, latestStart: "2027-02-01T00:00:00Z", latestVersion: 3 };
    expect(checkForm(mileage(), scheduled)[0].message).toBe("Version 3 starts 1 Feb 2027, 00:00. Choose a later date, or cancel it first.");
    expect(messages(mileage("0.3", { starts: "now" }), scheduled)).toEqual(["Choose a later start date"]);
    expect(messages(mileage("0.3", { starts: "now" }))).toEqual([]);
  });
  it("checks VAT and currency", () => {
    expect(messages(mileage("0.3", { vat: "exclusive", vatRate: "101" }))).toEqual(["Enter the VAT rate"]);
    expect(messages(mileage("0.3", { currency: "GB" }))).toEqual(["Correct the currency"]);
    expect(messages(mileage("0.3", { exponent: 3 }))).toEqual(["Correct the currency"]);
    expect(toTerms(mileage("0.3", { vatRate: "20" })).vat_rate).toBe("0");
  });
});

describe("UK start time", () => {
  it("sends an explicit offset, whatever timezone the browser is in", () => {
    expect(londonInstant("2027-01-04T00:00")).toBe("2027-01-04T00:00:00+00:00");
    expect(londonInstant("2027-07-04T00:00")).toBe("2027-07-04T00:00:00+01:00");
  });
  it("refuses a time skipped by the clocks and uses the first of a repeated one", () => {
    expect(londonInstant("2027-03-28T01:30")).toBeNull();
    expect(londonInstant("2027-10-31T01:30")).toBe("2027-10-31T01:30:00+01:00");
    expect(londonInstant("2027-02-30T09:00")).toBeNull(); expect(londonInstant("")).toBeNull();
    expect(checkForm(mileage("0.3", { startAt: "2027-03-28T01:30" }), ctx)[0].message).toMatch(/does not exist/);
  });
});

describe("drafts", () => {
  it("restores exactly what was saved, including unfinished rates", () => {
    const f = chooseMethod(mileage(""), "hybrid"), saved = JSON.parse(JSON.stringify(draftPayload(f, 1)));
    expect(readDraft(saved)).toEqual({ form: f, step: 1 });
  });
  it("refuses anything it cannot open safely", () => {
    const good = JSON.parse(JSON.stringify(draftPayload(mileage(), 3))), bad = (change: (d: typeof good) => void) => { const d = structuredClone(good); change(d); return readDraft(d); };
    expect(readDraft(null)).toBeNull(); expect(readDraft({})).toBeNull();
    expect(bad(d => { d.v = 2; })).toBeNull(); expect(bad(d => { d.step = 9; })).toBeNull(); expect(bad(d => { delete d.form.cycle; })).toBeNull();
    expect(bad(d => { d.form.bases[0].kind = "toString"; })).toBeNull(); expect(bad(d => { d.form.bases[0].rate = 0.3; })).toBeNull(); expect(bad(d => { d.form.vat = "maybe"; })).toBeNull();
    expect(bad(d => { d.form.extras = { waiting: d.form.bases[0] }; })).toBeNull();
  });
});

describe("wording and comparison", () => {
  const t = toTerms(mileage("0.3055", { extras: extra("minimum_job", "1250") }));
  it("shows exact rates without rounding", () => {
    expect(headlineText(t)).toBe("£0.3055 per mile"); expect(rateText("0.3", "mile", t)).toBe("£0.30"); expect(rateText("1250", "job", t)).toBe("£1,250.00"); expect(rateText("12.50", "percent", t)).toBe("12.5%"); expect(rateText("", "mile", t)).toBe("—");
    expect(rateText("500", "job", { currency: "JPY", currency_exponent: 0 })).toBe("JPY 500");
    expect(payText({ kind: "per_mile", unit: "graduated_miles", bands: [{ up_to: "100", rate: "0.35" }, { up_to: null, rate: "0.28" }] }, t)).toBe("£0.35 for the first 100 miles, £0.28 after");
    expect(vatText({ vat_mode: "exclusive", vat_rate: 20 })).toBe("20% added");
  });
  it("lists only real differences", () => {
    expect(changesBetween(toTerms(mileage("0.3")), toTerms(mileage("0.30")))).toEqual([]);
    expect(changesBetween(toTerms(mileage("0.28", { extras: extra("overnight", "30") })), toTerms(mileage("0.30", { extras: extra("minimum_job", "25"), cycle: "monthly", expenses: ["Fuel"] })))).toEqual([
      { label: "Mileage rate", before: "£0.28 per mile", after: "£0.30 per mile" }, { label: "Minimum job payment", before: null, after: "£25.00 per job" },
      { label: "Settlement cycle", before: "Weekly", after: "Monthly" }, { label: "Expenses", before: "Nothing", after: "Fuel" }, { label: "Overnight allowance", before: "£30.00 per night", after: null }]);
  });
  it("lists what is not included and names special-rate customers", () => {
    expect(notIncluded(t)).toHaveLength(7);
    const s = toTerms(mileage("0.3", { specials: [{ ...emptyPay("per_mile"), id: "s", rate: "0.32", client, vehicle: "van" }] }));
    expect(termRows(s, () => "Example Ltd")[1]).toMatchObject({ label: "Mileage rate (Example Ltd, van)", value: "£0.32 per mile" });
  });
  it("matches the retyped rate by value", () => { expect(confirmRate(t)).toEqual({ rate: "0.3055", name: "mileage rate" }); expect(sameRate("0.30", "0.3")).toBe(true); expect(sameRate("", "")).toBe(false); expect(sameRate("0.3", "0.31")).toBe(false); });
});

describe("example earnings", () => {
  it("uses the payable calculation: base, waiting and minimum top-up", () => {
    const t = toTerms(mileage("0.30", { extras: { ...extra("minimum_job", "25"), ...extra("waiting", "12") } }));
    expect(exampleEarnings(t)).toMatchObject({ total: "£72.00", vat: null, lines: [{ label: "200 miles at £0.30", amount: "£60.00" }, { label: "1 hour waiting", amount: "£12.00" }] });
    expect(exampleTable(t).map(r => r.total)).toEqual(["£25.00", "£30.00", "£60.00", "£90.00"]);
    expect(exampleTable(t)[0].note).toBe("Includes £10.00 to reach the job minimum"); expect(tryText(t, defaultTry)).toBe("200 miles, 1 hour waiting");
  });
  it("adds a full day for hybrid pay and tops up a guarantee from job pay once", () => {
    const hybrid = { ...chooseMethod(mileage("0.15"), "hybrid"), abortMode: "fixed" as const, abortRate: "40" }; hybrid.bases[1].rate = "90";
    expect(exampleEarnings(toTerms(hybrid))?.total).toBe("£120.00");
    expect(exampleEarnings(toTerms(mileage("0.30", { extras: extra("daily_guarantee", "90") })))).toMatchObject({ total: "£90.00", lines: [{ amount: "£60.00" }, { label: "Top-up to the daily guarantee", amount: "£30.00" }] });
  });
  it("applies a special rate instead of the standard one, and VAT", () => {
    const t: Terms = toTerms(mileage("0.30", { vat: "exclusive", specials: [{ ...emptyPay("per_mile"), id: "s", rate: "0.32", client, vehicle: "" }] }));
    expect(exampleEarnings(t)).toMatchObject({ total: "£72.00", vat: "£12.00" }); expect(exampleEarnings(t, { ...defaultTry, special: "0" })?.total).toBe("£76.80");
  });
  it("never reports an unknown amount as zero", () => {
    expect(exampleEarnings(toTerms(mileage("")))).toBeNull(); expect(exampleEarnings(toTerms(mileage()), { ...defaultTry, miles: "" })).toBeNull(); expect(exampleEarnings(toTerms(blankForm()))).toBeNull();
    const retainer = chooseMethod(blankForm(), "retainer"); expect(exampleEarnings(toTerms(retainer))).toBeNull(); expect(exampleTable(toTerms(mileage("")))).toEqual([]);
  });
});

it("builds a PDF record of the activated terms", () => {
  const t = toTerms(mileage("0.30", { extras: Object.assign({}, ...EXTRA_KINDS.map(k => extra(k, "5"))), expenses: ["Fuel"] }));
  const doc = buildAgreementPdf({ organisation: "Axentra Fixture", driverName: "Sam Driver", clientName: () => "Customer", agreement: { ...t, id: "v", version_no: 2, effective_from: "2027-01-04T00:00:00Z", verified_reference: "AGR-0002", reason: "Agreed increase", activated_at: "2026-12-23T20:36:00Z", activated_by_name: "Admin", rules: t.rules as never } });
  expect(doc.getNumberOfPages()).toBe(2);
  const text = doc.output(); for (const part of ["version 2", "Sam Driver", "AGR-0002", "Mileage rate", "Weekly", "PAY AGREEMENT", "Page 2 of 2"]) expect(text).toContain(part);
});

it("drops only trailing zeros after the decimal point", () => {
  expect(["0.30", "100.00", "100", "0.0500", "0.00", "1050", "12.5"].map(plainDecimal)).toEqual(["0.3", "100", "100", "0.05", "0", "1050", "12.5"]);
});

describe("flat fee plus mileage", () => {
  const flat = (fee = "35", upTo = "30", rate = "0.35", change: Partial<AgreementForm> = {}): AgreementForm => { const f = chooseMethod({ ...blankForm(), startAt: "2027-01-04T00:00" }, "flat"); return { ...f, bases: [{ ...f.bases[0], rate: fee }, { ...f.bases[1], bands: [{ upTo, rate: "0" }, { upTo: "", rate }] }], ...change }; };
  const t = toTerms(flat());
  it.each([["10.2", "£35.00"], ["29.9", "£35.00"], ["30", "£35.00"], ["30.1", "£35.04"], ["35", "£36.75"], ["50", "£42.00"], ["100", "£59.50"], ["200", "£94.50"], ["300", "£129.50"]])("pays %s miles as %s", (miles, total) => { expect(payForMiles(t, miles)?.total).toBe(total); });
  it("stores terms the database already accepts, and reads them back as the same choice", () => {
    expect(t.rules).toMatchObject({ base_stack: "additive", components: [{ kind: "per_job", unit: "job", rate: "35" }, { kind: "per_mile", unit: "graduated_miles", bands: [{ up_to: "30", rate: "0" }, { up_to: null, rate: "0.35" }] }] });
    expect(formFromTerms(t).method).toBe("flat"); expect(toRules(formFromTerms(t))).toEqual(t.rules); expect(checkForm(flat(), ctx)).toEqual([]);
    expect(readDraft(JSON.parse(JSON.stringify(draftPayload(flat(), 1))))?.form).toEqual(flat()); expect(readDraft(draftPayload({ ...flat(), bases: mileage().bases }, 1))).toBeNull();
  });
  it("reads plainly everywhere", () => {
    expect(headlineText(t)).toBe("£35.00 per job + £0.35 per mile after 30 miles"); expect(methodText(t)).toBe("Flat fee + mileage"); expect(confirmRate(t)).toEqual({ rate: "35", name: "flat fee" });
    expect(termRows(t).slice(0, 2)).toMatchObject([{ label: "Flat fee", value: "£35.00 per job" }, { label: "Mileage rate", value: "£0.35 per mile after 30 miles" }]);
    expect(payForMiles(t, "35")?.lines.map(l => l.label)).toEqual(["Flat fee", "5 miles over 30 at £0.35"]); expect(payForMiles(t, "30")?.lines[1]).toMatchObject({ label: "No miles over 30", amount: "£0.00" });
    expect(exampleTable(t).map(r => [r.label, r.total])).toEqual([["30 miles", "£35.00"], ["35 miles", "£36.75"], ["100 miles", "£59.50"], ["200 miles", "£94.50"], ["300 miles", "£129.50"]]);
  });
  it("asks for each missing figure, and refuses zero miles or a zero rate", () => {
    const fields = (f: AgreementForm) => checkForm(f, ctx).map(i => i.field);
    expect(fields(flat("", "", ""))).toEqual(["per_job", "per_mile-upto-0", "per_mile-band-1"]); expect(fields(flat("35", "0", "0"))).toEqual(["per_mile-upto-0", "per_mile-band-1"]); expect(payForMiles(toTerms(flat("35", "30", "")), "50")).toBeNull();
  });
  it("carries the mileage rate in and out without leaving free miles behind", () => {
    const f = chooseMethod(mileage("0.35"), "flat"); expect(f.bases[1].bands).toEqual([{ upTo: "", rate: "0" }, { upTo: "", rate: "0.35" }]); expect(isFlatPlusMiles(f.bases)).toBe(true); expect(chooseMethod(f, "flat")).toBe(f);
    expect(chooseMethod(flat(), "per_mile").bases).toEqual([expect.objectContaining({ unit: "mile", rate: "0.35" })]); expect(chooseMethod(flat(), "per_job").bases).toEqual([expect.objectContaining({ rate: "35" })]);
  });
});

describe("rate calculator", () => {
  it("steps typed amounts exactly and never below zero", () => { expect([bump("0.35", "0.01", true), bump("0.29", "0.01", true), bump("35", "1", false), bump("0.3055", "0.01", true), bump("", "5", true), bump("3", "5", false), bump("30", "5", true)]).toEqual(["0.36", "0.30", "34", "0.3155", "5", "0", "35"]); });
  it("prices real jobs only when distance alone decides the pay", () => {
    expect(pricesByMiles(toTerms(mileage()))).toBe(true); expect(pricesByMiles(toTerms(chooseMethod(mileage(), "hybrid")))).toBe(false); expect(pricesByMiles(toTerms(blankForm()))).toBe(false);
    const job = (miles: string) => ({ id: miles, from: "A", to: "B", miles }), jobs = ["300", "20", "100", "50", "200"].map(job);
    expect(spread(jobs, 3).map(j => j.miles)).toEqual(["20", "100", "300"]); expect(spread(jobs, 9)).toHaveLength(5);
    expect(totalFor(toTerms(mileage("0.30")), jobs)).toEqual({ total: "£201.00", perMile: "£0.30" }); expect(totalFor(toTerms(mileage("")), jobs)).toBeNull(); expect(totalFor(toTerms(mileage()), [])).toBeNull();
  });
});

it("fills the signed agreement reference, renumbers its own and keeps a typed one", () => {
  const id = "7f3a19c2-0000-4000-8000-000000000001", ref = (reference: string) => fillReference({ ...blankForm(), reference }, id, 3).reference;
  expect(agreementReference(id, 2)).toBe("AGR-7F3A19-V2"); expect(ref("")).toBe("AGR-7F3A19-V3"); expect(ref("AGR-7F3A19-V2")).toBe("AGR-7F3A19-V3"); expect(ref("AGR-0007")).toBe("AGR-0007"); expect(ref("AGR-7F3A19-V2 signed")).toBe("AGR-7F3A19-V2 signed");
});
