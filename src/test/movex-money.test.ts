import { describe, expect, it } from "vitest";
import { foldReturnCars, type ProfitabilityRow } from "@/features/control/hooks/useControlProfitabilityData";
import { movexFeeExpense } from "@/features/accounts/api/accountsData";
import { isPastUnmatched, needsFinishing, type MovexJob } from "@/features/movex/api/movexApi";
import { includedWithJobId, movexErrorText, movexFees, priceGap } from "@/features/movex/lib/movexMoney";

describe("Movex money", () => {
  it.each([[121.98, 7.32, 1.46, 113.2], [368.94, 22.14, 4.43, 342.37], [119.51, 7.17, 1.43, 110.91], [320, 19.2, 3.84, 296.96]])("£%s leaves the same as on their invoice", (agreed, fee, vat, net) => {
    expect(movexFees(agreed, 6, 20)).toEqual({ fee, vat, net });
  });
  it("counts one price for two cars", () => {
    expect(priceGap(296.96, [140, 140])).toEqual({ ours: 280, theirs: 296.96 });
    expect(priceGap(296.96, [296.96, 0])).toBeNull();
    expect(priceGap(296.96, [null, null])).toBeNull();
  });
  it("knows a return car has no price of its own, unless somebody gives it one", () => {
    const pricing_metadata = { included_with_job_id: "out" };
    expect(includedWithJobId({ total_price: 0, pricing_metadata })).toBe("out");
    expect(includedWithJobId({ total_price: 50, pricing_metadata })).toBeNull();
    expect(includedWithJobId({ total_price: 0, pricing_metadata: null })).toBeNull();
  });
  it("puts the fee in the accounts as a cost, with its VAT", () => {
    expect(movexFeeExpense({ id: "x", invoice_number: "1300001", invoice_date: "2026-12-18", regs: ["AA11AAA"], fee_amount: 22.14, fee_vat_amount: 4.43, pdf_path: "p" }))
      .toMatchObject({ amount: 26.57, vat_amount: 4.43, supplier: "Movex Logistics Ltd", date: "2026-12-18", receipt_count: 1 });
  });
  it("says what a refusal means", () => {
    expect(movexErrorText("MOVEX_JOB_INCOMPLETE: return car: make")).toBe("Still needed: return car: make.");
    expect(movexErrorText("Could not find the function public.movex_save_draft in the schema cache")).toMatch(/isn't switched on/);
  });
});

describe("profit on a job with a return car", () => {
  const row = (id: string, over: Partial<ProfitabilityRow>): ProfitabilityRow => ({ id, jobId: id, jobNumber: id, vehicleReg: id, clientName: "Movex", driverName: "Sam", completedAt: "", revenue: 0, rechargedRevenue: 0,
    loggedExpenses: 0, driverCost: 0, cost: 0, margin: 0, marginPct: null, costIncomplete: false, priceMissing: false, driverId: null, ...over });
  const out = row("out", { revenue: 300, cost: 100, margin: 200, driverCost: 100, marginPct: 66 });
  const back = row("back", { cost: 90, margin: -90, driverCost: 60, loggedExpenses: 30 });
  it("shows one row with the price once and both cars' costs", () => {
    const [r, ...rest] = foldReturnCars([out, back], new Map([["back", "out"]]));
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ revenue: 300, cost: 190, margin: 110, driverCost: 160, vehicleReg: "out and back", driverName: "Sam" });
    expect(r.marginPct).toBeCloseTo(36.67, 1);
  });
  it("never hides costs when the other car is outside the period", () => {
    expect(foldReturnCars([back], new Map([["back", "out"]]))).toEqual([back]);
  });
});

describe("what is waiting", () => {
  const m = (over: Partial<MovexJob>) => ({ job_id: null, job: null, from_postcode: "LS1 1AA", cancelled_at: null, collection_date: "2026-12-31", ...over }) as MovexJob;
  const job = (status: string) => ({ id: "j", external_job_number: "AX1", vehicle_reg: "", status, is_hidden: false });
  it("lists drafts and current jobs to match, and keeps old ones apart", () => {
    const today = "2026-12-30";
    expect(needsFinishing(m({ job_id: "j", job: job("draft") }), today)).toBe(true);
    expect(needsFinishing(m({ job_id: "j", job: job("ready_for_pickup") }), today)).toBe(false);
    expect(needsFinishing(m({}), today)).toBe(true);
    expect(needsFinishing(m({ collection_date: "2026-12-01" }), today)).toBe(false);
    expect(isPastUnmatched(m({ collection_date: "2026-12-01" }), today)).toBe(true);
    expect(needsFinishing(m({ job_id: "j", job: job("draft"), cancelled_at: "2026-12-30" }), today)).toBe(false);
  });
});
