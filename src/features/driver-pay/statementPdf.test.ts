import { describe,expect,it } from "vitest";
import { statementMoney,statementProviderOutcome,statementSendEnabled } from "../../../supabase/functions/_shared/driverStatementPdf";

describe("statement delivery and exact PDF amounts",()=>{
 it("formats signed, large, zero-exponent and four-decimal totals without floating point",()=>{
  expect(statementMoney("GBP",2,"-1")).toBe("-£0.01");
  expect(statementMoney("JPY",0,"900719925474099399")).toBe("JPY 900,719,925,474,099,399");
  expect(statementMoney("BHD",4,"123")).toBe("BHD 0.0123");
  expect(statementMoney("GBP",2,"0")).toBe("£0.00");
  for(const [code,exp,amount] of [["GBP",2,"1e2"],["gbp",2,"100"],["GBP",5,"10"],["GBP",-1,"10"],["GBP",1.5,"10"]] as const)expect(()=>statementMoney(code,exp,amount)).toThrow("INVALID_STATEMENT_AMOUNT");
 });
 it("requires explicit enable flag, sender and secret",()=>{
  expect(statementSendEnabled("true","pay@example.test","secret")).toBe(true);
  expect(statementSendEnabled(undefined,"pay@example.test","secret")).toBe(false);
  expect(statementSendEnabled("false","pay@example.test","secret")).toBe(false);
  expect(statementSendEnabled("true",null,"secret")).toBe(false);
  expect(statementSendEnabled("true","pay@example.test"," ")).toBe(false);
 });
 it("accepts only an explicit provider identifier; all ambiguous outcomes are held",()=>{
  expect(statementProviderOutcome(200,"provider-test")).toEqual({status:"accepted",providerId:"provider-test",error:null});
  for(const [code,id] of [[200,null],[200,""],[200,"a".repeat(201)],[400,"id"],[429,null],[503,null]] as const)expect(statementProviderOutcome(code,id)).toEqual({status:"review_required",providerId:null,error:"PROVIDER_"+code});
 });
});
