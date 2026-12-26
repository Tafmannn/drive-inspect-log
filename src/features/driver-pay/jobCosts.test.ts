import { describe, expect, it } from "vitest";
import { groupJobCosts } from "./jobCosts";

const row = { job_id:"j",driver_profile_id:"a",revenue_minor:"12000",remuneration_minor:"6541",expenses_minor:"0",contribution_minor:"5459",issues:[] };
describe("shared ledger amounts",()=>{
  it("counts a split and an unallocated expense once in integer pennies",()=>{
    const result = groupJobCosts([row,{...row,driver_profile_id:"b",remuneration_minor:"6412"},
      {...row,driver_profile_id:null,remuneration_minor:"0",expenses_minor:"2136"}]);
    expect(result.get("j")).toEqual({remuneration:129.53,expenses:21.36,incomplete:false,payPending:false});
  });
  it("retains approved pay when the payer is unknown",()=>{
    expect(groupJobCosts([{...row,issues:["expense_review_required"]}]).get("j"))
      .toEqual({remuneration:65.41,expenses:0,incomplete:true,payPending:false});
  });
  it("flags zero when work is unapproved",()=>{
    expect(groupJobCosts([{...row,remuneration_minor:"0",issues:["work_review_required"]}]).get("j")?.payPending).toBe(true);
  });
  it("rejects fractional minor units",()=>{
    expect(()=>groupJobCosts([{...row,expenses_minor:"10.5"}])).toThrow();
  });
});
