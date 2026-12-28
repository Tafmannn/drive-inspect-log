import { describe,expect,it } from "vitest";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { renderDriverStatement,statementDate,statementLine,statementMoney,statementPeriod,statementProviderOutcome,statementSendEnabled,statementText,type DriverStatementPdf,type StatementLineDetail } from "../../../supabase/functions/_shared/driverStatementPdf";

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

const job=(n:number):StatementLineDetail=>({kind:"segment",job_ref:"AX26-"+n,vehicle_reg:"AB12 CDE",from_town:"Leeds",to_town:"York",leg:1,legs:1});
function sample(over:Partial<DriverStatementPdf["payload"]>={},presentation:DriverStatementPdf["presentation"]={business:{legal_name:"Synthetic Trader",address:"1 Test Street, Leeds",phone:"07000000000",email:"pay@example.test"},items:[job(1001),{kind:"expense",category:"fuel",job_ref:"AX26-1001"}]}):DriverStatementPdf {
 return {id:"3f8a21c4-0000-4000-8000-000000000000",issued_at:"2026-12-21T09:00:00Z",presentation,payload:{
  organisation:"Axentra Vehicles",driver_name:"Sam Driver",kind:"regular",currency:"GBP",currency_exponent:2,period:{starts_on:"2026-12-14",ends_before:"2026-12-21",cycle:"weekly"},
  net_minor:"15240",vat_minor:"0",gross_minor:"15240",summary:{cash_minor:"5000",credit_minor:"1000",reduction_minor:"2000",due_minor:"7240"},
  items:[{description:"Driver earnings",service_date:"2026-12-14",net_minor:"12000",vat_minor:"0",gross_minor:"12000"},{description:"Expense reimbursement",service_date:"2026-12-15",net_minor:"3240",vat_minor:"0",gross_minor:"3240"}],
  corrections:[{date:"2026-12-21",gross_minor:"-2000",applied_minor:"2000"}],payments:[{date:"2026-12-21",amount_minor:"5000",reversed:false}],...over}};
}
/** Uncompressed, so the drawn text can be read back from the page streams. */
function drawn(statement:DriverStatementPdf) {
 const doc=renderDriverStatement(new jsPDF({unit:"mm",format:"a4"}),autoTable,statement);
 const text=Array.from(doc.output().matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g),m=>m[1].replace(/\\(.)/g,"$1"));
 return {text,pages:doc.getNumberOfPages()};
}

describe("pay statement document",()=>{
 it("shows the balance, job details, payments and business details on one page",()=>{
  const {text,pages}=drawn(sample());
  expect(pages).toBe(1);
  for(const expected of ["PAY STATEMENT","3F8A21C4","14 - 20 December 2026","PART PAID","£72.40","£60.00 of £132.40 settled so far","Job AX26-1001 | AB12 CDE","Leeds to York","Fuel","STILL TO PAY","-£20.00","Synthetic Trader  |  1 Test Street, Leeds","Pay statement 3F8A21C4  |  Page 1 of 1"])expect(text).toContain(expected);
  expect(text).toContain("Something not right? Contact Axentra Vehicles on 07000 000000 or pay@example.test and quote 3F8A21C4.");
  for(const hidden of ["NET","VAT","Driver earnings"])expect(text).not.toContain(hidden);
 });
 it("shows VAT columns only when there is VAT",()=>{
  const {text}=drawn(sample({net_minor:"12000",vat_minor:"2400",gross_minor:"14400",summary:{cash_minor:"0",credit_minor:"0",reduction_minor:"0",due_minor:"14400"},corrections:[],payments:[],items:[{description:"Driver earnings",service_date:"2026-12-14",net_minor:"12000",vat_minor:"2400",gross_minor:"14400"}]},{items:[job(1)]}));
  for(const expected of ["NET","VAT","£24.00","Includes VAT","AWAITING PAYMENT","No payments recorded yet."])expect(text).toContain(expected);
 });
 it("explains a period that nets below zero and never shows it as payable",()=>{
  const {text}=drawn(sample({net_minor:"-5000",vat_minor:"0",gross_minor:"-5000",summary:{cash_minor:"0",credit_minor:"0",reduction_minor:"0",due_minor:"0"},corrections:[],payments:[],items:[{description:"Driver earnings",service_date:"2026-12-14",net_minor:"-5000",vat_minor:"0",gross_minor:"-5000"}]},{items:[{kind:"adjustment",job_ref:"AX26-1"}]}));
  expect(text).toContain("NOTHING TO PAY");expect(text).toContain("Carried forward to a later statement");expect(text).toContain("£50.00");
  expect(text).not.toContain("PAID IN FULL");
 });
 it("marks a reversed payment as not counted",()=>{
  const {text}=drawn(sample({payments:[{date:"2026-12-20",amount_minor:"9900",reversed:true},{date:"2026-12-21",amount_minor:"5000",reversed:false}]}));
  expect(text).toContain("Reversed, not counted");expect(text).toContain("£99.00");
 });
 it("keeps every line, payment and correction when they run over pages",()=>{
  const count=60,items=Array.from({length:count},()=>({description:"Driver earnings",service_date:"2026-12-14",net_minor:"100",vat_minor:"0",gross_minor:"100"}));
  const {text,pages}=drawn(sample({net_minor:"6000",gross_minor:"6000",items,payments:Array.from({length:45},(_,i)=>({date:"2026-12-21",amount_minor:String(50000+i),reversed:true})),corrections:Array.from({length:12},(_,i)=>({date:"2026-12-22",gross_minor:String(-70000-i),applied_minor:"0"})),summary:{cash_minor:"0",credit_minor:"0",reduction_minor:"0",due_minor:"6000"}},{items:items.map((_,i)=>job(2000+i))}));
  expect(pages).toBeGreaterThan(3);
  for(let i=0;i<count;i++)expect(text).toContain(`Job AX26-${2000+i} | AB12 CDE`);
  for(let i=0;i<45;i++)expect(text).toContain(statementMoney("GBP",2,String(50000+i)));
  for(let i=0;i<12;i++)expect(text).toContain(statementMoney("GBP",2,String(-70000-i)));
  expect(text.filter(t=>t==="CONTINUED")).toHaveLength(pages-1);
  expect(text).toContain(`Pay statement 3F8A21C4  |  Page ${pages} of ${pages}`);
 });
 it("falls back to the stored wording without display details, or when they do not line up",()=>{
  for(const presentation of [null,{items:[job(1001)]}])expect(drawn(sample({},presentation)).text).toEqual(expect.arrayContaining(["Driver earnings","Expense reimbursement"]));
 });
 it("prints another organisation's own name, never the Axentra logo",()=>{
  const statement=sample({organisation:"Other Movers Ltd"});
  expect(drawn(statement).text).toContain("Other Movers Ltd");
  const images=(s:DriverStatementPdf)=>renderDriverStatement(new jsPDF(),autoTable,s).output().includes("/Subtype /Image");
  expect(images(statement)).toBe(false);expect(images(sample())).toBe(true);
 });
 it("never cuts a long driver name short",()=>{
  const name="A Driver With An Exceptionally Long Double-Barrelled Surname";
  expect(drawn(sample({driver_name:name})).text.join(" ")).toContain(name);
 });
 it("words dates, periods, names and lines plainly",()=>{
  expect(statementDate("2026-12-01",true)).toBe("1 Dec 2026");expect(statementDate(null)).toBe("-");
  expect(statementPeriod({starts_on:"2026-12-28",ends_before:"2027-01-04"})).toBe("28 December 2026 - 3 January 2027");
  expect(statementPeriod({starts_on:"2026-11-30",ends_before:"2026-12-07"})).toBe("30 November - 6 December 2026");
  expect(statementPeriod({starts_on:"2026-12-14",ends_before:"2026-12-15"})).toBe("14 December 2026");
  expect(statementText("Łukasz Žižek – José")).toBe("Lukasz Zizek - José");
  expect(statementLine("Driver earnings",{...job(5),to_town:null,leg:1,legs:2})).toEqual({group:"earning",title:"Job AX26-5 | AB12 CDE",detail:"From Leeds, Leg 1 of 2"});
  expect(statementLine("Driver earnings",{kind:"segment"}).title).toBe("Driver earnings");
  expect(statementLine("Driver earnings",{kind:"retainer"})).toEqual({group:"earning",title:"Retainer",detail:""});
  expect(statementLine("Driver earnings",{kind:"retainer",paid_from:"2026-12-02",days:5,period_days:7}).detail).toBe("5 of 7 days, from 2 December 2026");
  expect(statementLine("Driver earnings",{kind:"abort",job_ref:"AX26-5",vehicle_reg:"AB12 CDE"}).title).toBe("Aborted job AX26-5 | AB12 CDE");
 });
});
