// The agreed subcontractor terms, from the form to the stored rules, wording,
// example pay and the two staff review screens.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { EXPENSE_CATEGORIES, expenseCategoryOptions } from "@/lib/expenseApi";
import { buildCategorySlices } from "@/features/control/lib/financeBreakdown";
import { buildAgreementPdf } from "./agreementPdf";
import { locksFor } from "./agreementLocks";
import { abortText, blankForm, changesBetween, checkForm, chooseMethod, draftPayload, emptyPay, exampleEarnings, expenseText, formFromTerms, defaultTry, payText, priorApprovalText, readDraft, termRows, toRules, toTerms, type AgreementForm } from "./agreementModel";
import { ExpensesStep, RatesStep } from "./components/agreements/AgreementSteps";
import type { Agreement } from "./workspaceApi";

afterEach(cleanup);
const ctx = { now: new Date("2026-12-24T12:00:00Z"), latestStart: null };
const agreed = (change: Partial<AgreementForm> = {}): AgreementForm => {
  const f = chooseMethod(blankForm(), "flat");
  return { ...f, bases: [{ ...emptyPay("per_job"), rate: "25.00" }, { ...emptyPay("per_mile", "graduated_miles"), bands: [{ upTo: "50", rate: "0" }, { upTo: "", rate: "0.30" }] }],
    extras: { waiting: { ...emptyPay("waiting"), rate: "10", freeMinutes: "30" }, overnight: { ...emptyPay("overnight"), rate: "20" } },
    abortMode: "fixed", abortRate: "25", abortStage: "collection", expenses: ["Fuel", "Train", "Coach", "Tolls", "Taxi"], repaid: { Train: "50", Coach: "50" }, priorApproval: ["Tolls", "Taxi"], startAt: "2027-01-04T00:00", ...change };
};
const problems = (f: AgreementForm) => checkForm(f, ctx).map(i => i.short);

describe("agreed subcontractor terms", () => {
  it("stores only the rules that were agreed, and reads them back unchanged", () => {
    const rules = toRules(agreed());
    expect(checkForm(agreed(), ctx)).toEqual([]);
    expect(rules.abort).toEqual({ mode: "fixed", rate: "25", stage: "collection" });
    expect(rules.expense_policy).toEqual({ allowed_categories: ["Fuel", "Train", "Coach", "Tolls", "Taxi"], receipt_required: true, repaid_percent: { Train: "50", Coach: "50" }, prior_approval: ["Tolls", "Taxi"] });
    expect(rules.components[2]).toEqual({ kind: "waiting", unit: "hour", rate: "10", free_minutes: "30" });
    expect(toRules(formFromTerms(toTerms(agreed())))).toEqual(rules);
  });
  it("leaves the stored shape alone when none of the new answers are used", () => {
    const rules = toRules(agreed({ abortStage: "any", repaid: { Train: "100.00", Parking: "10" }, priorApproval: ["Parking"], extras: { waiting: { ...emptyPay("waiting"), rate: "10", freeMinutes: " " } } }));
    expect(rules.abort).toEqual({ mode: "fixed", rate: "25" });
    expect(Object.keys(rules.expense_policy)).toEqual(["allowed_categories", "receipt_required"]);
    expect(rules.components[2]).toEqual({ kind: "waiting", unit: "hour", rate: "10" });
  });
  it("refuses shares and minutes that cannot be applied", () => {
    for (const share of ["", "0", "100.01", "half"]) expect(problems(agreed({ repaid: { Train: share } }))).toEqual(["Set how much of Train is repaid"]);
    expect(problems(agreed({ repaid: { Parking: "" } }))).toEqual([]);
    for (const freeMinutes of ["0", "30.5", "1441", "x"]) expect(problems(agreed({ extras: { waiting: { ...emptyPay("waiting"), rate: "10", freeMinutes } } }))).toEqual(["Correct the unpaid waiting minutes"]);
  });
  it("words every rule in plain English, on screen and in the PDF", () => {
    const t = toTerms(agreed());
    expect(expenseText(t)).toBe("Fuel, Train 50%, Coach 50%, Tolls, Taxi"); expect(priorApprovalText(t)).toBe("Tolls, Taxi"); expect(abortText(t)).toBe("£25.00 at collection, nothing if earlier");
    expect(payText(t.rules.components[2], t)).toBe("£10.00 per hour after the first 30 minutes");
    expect(termRows(t).map(r => r.value)).toContain("£25.00 at collection, nothing if earlier");
    const pdf = buildAgreementPdf({ agreement: { ...t, id: "v", version_no: 1, effective_from: "2027-01-04T00:00:00Z", activated_at: "2026-12-24T00:00:00Z", verified_reference: "AGR", reason: "x" } as unknown as Agreement, organisation: "Test", driverName: "Driver", clientName: () => "" }).output();
    expect(pdf).toContain("Train 50%"); expect(pdf).toContain("Must be agreed before spending");
  });
  it("lists each changed rule before activation", () => {
    const before = toTerms(agreed({ abortStage: "any", repaid: {}, priorApproval: [], extras: { waiting: { ...emptyPay("waiting"), rate: "10" }, overnight: { ...emptyPay("overnight"), rate: "20" } } }));
    expect(changesBetween(before, toTerms(agreed())).map(c => c.label)).toEqual(["Waiting time", "Aborted jobs", "Expenses", "Agreed before spending"]);
  });
  it("takes the unpaid minutes off the example, never below nothing", () => {
    const pay = (wait: string) => exampleEarnings(toTerms(agreed()), { ...defaultTry, miles: "100.25", nights: "1", wait });
    expect(pay("1.5")!.total).toBe("£70.08"); expect(pay("0.5")!.total).toBe("£60.08"); expect(pay("0.25")!.total).toBe("£60.08");
    expect(pay("1.5")!.lines.find(l => l.kind === "waiting")!.label).toBe("1.5 hours waiting, first 30 minutes unpaid");
  });
  it("opens drafts saved before these answers existed, and refuses damaged ones", () => {
    const old = JSON.parse(JSON.stringify(draftPayload(agreed(), 2))); delete old.form.abortStage; delete old.form.repaid; delete old.form.priorApproval;
    expect(readDraft(old)!.form).toMatchObject({ abortStage: "any", repaid: {}, priorApproval: [] });
    expect(readDraft(JSON.parse(JSON.stringify(draftPayload(agreed(), 2))))!.form).toEqual(agreed());
    for (const bad of [{ abortStage: "delivery" }, { repaid: { Train: 50 } }, { repaid: [] }, { priorApproval: [1] }]) expect(readDraft({ v: 1, step: 2, form: { ...agreed(), ...bad } })).toBeNull();
  });
});

describe("expense categories", () => {
  it("offers train, coach, bus and taxi, and keeps the old combined one only where used", () => {
    expect(EXPENSE_CATEGORIES).toEqual(expect.arrayContaining(["Train", "Coach", "Bus / Underground", "Taxi", "Public Transport"]));
    expect(expenseCategoryOptions()).not.toContain("Public Transport"); expect(expenseCategoryOptions(["Public Transport"])).toContain("Public Transport");
  });
  it("keeps one public transport slice in the spending breakdown", () => {
    expect(buildCategorySlices([{ category: "Train", amount: 10 }, { category: "Taxi", amount: 5 }, { category: "Public Transport", amount: 1 }])).toEqual([expect.objectContaining({ category: "Public Transport", amount: 16, count: 3 })]);
  });
});

function Step({ part, seen }: { part: "expenses" | "rates"; seen: { form: AgreementForm } }) {
  const [form, setForm] = useState(agreed({ expenses: ["Fuel"], repaid: {}, priorApproval: [], abortStage: "any" })), issues = checkForm(form, ctx), props = { form, change: setForm, issues, locks: locksFor(form) };
  seen.form = form;
  return part === "expenses" ? <ExpensesStep {...props}/> : <RatesStep {...props} clients={[]} clientName={() => ""}/>;
}
describe("agreement screens", () => {
  it("sets a share and prior approval for a ticked expense only", () => {
    const seen = {} as { form: AgreementForm }; render(<Step part="expenses" seen={seen}/>);
    expect(screen.queryByLabelText("Train, share repaid")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Train" }));
    const share = screen.getByLabelText("Train, share repaid"); expect(share).toHaveValue("100");
    fireEvent.change(share, { target: { value: "" } }); expect(screen.getByText(/share above 0/)).toBeInTheDocument();
    fireEvent.change(share, { target: { value: "50" } }); fireEvent.click(screen.getByRole("switch", { name: "Train, must be agreed first" }));
    expect(toRules(seen.form).expense_policy).toMatchObject({ repaid_percent: { Train: "50" }, prior_approval: ["Train"] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Train" }));
    expect(Object.keys(toRules(seen.form).expense_policy)).toEqual(["allowed_categories", "receipt_required"]);
  });
  it("sets unpaid waiting minutes and a collection-only abort fee", () => {
    const seen = {} as { form: AgreementForm }; render(<Step part="rates" seen={seen}/>);
    fireEvent.change(screen.getByLabelText("Unpaid waiting minutes"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Driver reached collection" }));
    expect(screen.getByText(/before the driver reaches collection pays nothing/)).toBeInTheDocument();
    expect(toRules(seen.form)).toMatchObject({ abort: { stage: "collection" } }); expect(toRules(seen.form).components[2].free_minutes).toBe("45");
  });
});
