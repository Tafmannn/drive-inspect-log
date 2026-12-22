import { expect, it } from "vitest";
import { moneyTotals } from "./financeFormat";

it("keeps currency and precision separate and totals integer minor units exactly",()=>{
  const gbp={currency:"GBP",currency_exponent:2,gross_minor:"100"};
  expect(moneyTotals([gbp,{...gbp,gross_minor:"-25"},{...gbp,currency:"EUR"}])).toBe("£0.75 · EUR 1.00");
  expect(moneyTotals([{...gbp,gross_minor:"9007199254740993"},gbp])).toBe("£90,071,992,547,410.93");
});
it("never displays unknown money as zero",()=>{
  expect(moneyTotals([])).toBe("None");
  expect(moneyTotals([{currency:"GBP",currency_exponent:2,gross_minor:""}])).toBe("Unavailable");
});
