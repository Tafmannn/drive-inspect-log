import { beforeEach,describe,it,expect,vi } from "vitest";
import { render,screen,fireEvent,waitFor,within } from "@testing-library/react";
import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter,useLocation } from "react-router-dom";

const mock=vi.hoisted(()=>({
 rpc:vi.fn(),user:{id:"admin",roles:["ADMIN"]},isAdmin:true,isSuperAdmin:false,
 from:vi.fn(),invoke:vi.fn(),
}));
vi.mock("@/context/AuthContext",()=>({useAuth:()=>({user:mock.user,isAdmin:mock.isAdmin,isSuperAdmin:mock.isSuperAdmin})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:mock.rpc,from:mock.from,functions:{invoke:mock.invoke}}}));
import { DriverPayWorkspace } from "./DriverPayWorkspace";
import { formatMinor,londonDate,mileageVariance,readableState,payRpc } from "./workspaceApi";
import { parseMoneyInput,financeCsv,moneyAmount,settlementLabel } from "./financeFormat";
import { buildStatementPdf } from "./statementPdf";
import { useAction } from "./usePayAction";
import { ActionFeedback,ActionButton } from "./components/PayShared";

const driver={id:"driver-1",name:"Sam Driver",active:true};
const second={id:"driver-2",name:"Jamie Driver",active:false};
const segment={id:"segment-1",segment_no:1,planned_miles:"100.25",pickup_address:"Leeds",delivery_address:"York",driver_profile_id:"driver-1",agreement_version_id:"version"};
const job={id:"job-1",run_id:"run-1",reference:"AX-123",vehicle_reg:"XY01 ABC",job_date:"2026-12-10",status:"delivery_complete",driver_profile_id:driver.id,planned_miles:"100.25",planned_source:"locked_segments",odometer_miles:"500",segment_count:1,segments:[segment],direct_earnings:[{currency:"GBP",currency_exponent:2,gross_minor:"6015"}],logged_expenses:[{currency:"GBP",amount:"12.34"}]};
const unplanned={...job,id:"job-2",reference:"AX-456",run_id:"run-2",status:"assigned",segment_count:0,segments:[],planned_source:"operational_route_only",odometer_miles:null,direct_earnings:[],logged_expenses:[]};
const earning={id:"earning-1",driver_profile_id:driver.id,event_kind:"segment",period_start:"2026-12-10",period_end:"2026-12-10",eligibility:"payable",currency:"GBP",currency_exponent:2,gross_minor:"6015"};
const work={id:"work-1",job_id:job.id,segment_id:segment.id,driver_profile_id:driver.id,work_date:"2026-12-10",evidence_fingerprint:"hash",review_state:"pending",source_state:"current",agreement_version_id:"version",calculation_context:{event:"segment",planned_miles:"100.25"}};
const expense={id:"expense-1",job_id:job.id,driver_profile_id:driver.id,date:"2026-12-10",category:"Fuel",currency:"GBP",amount:"12.34",funded_by:"driver_personal",receipt_count:1,segment_ids:[segment.id],state:"pending_review"};
const snapshot={fingerprint:"draft-hash",cutoff:"2026-12-01",period:{starts_on:"2026-12-07",ends_before:"2026-12-14",cycle:"weekly"},items:[{...earning,kind:"earning",source_id:earning.id,source_date:earning.period_start,carried_forward:false}],exceptions:[{kind:"expense",source_id:"expense-2",exception:"expense_approval_required"}],totals:[earning]};
const draft={id:"draft-1",revision:1,created_at:"2026-12-15",latest:true,period:{...snapshot.period,driver_profile_id:driver.id},snapshot};
const locked={id:"lock-123456789",driver_profile_id:driver.id,kind:"regular",approved_at:"2026-12-15T10:00:00Z",currency:"GBP",currency_exponent:2,net_minor:"6015",vat_minor:"0",gross_minor:"6015",due_minor:"5015",cash_minor:"1000",credit_minor:"0",reduction_minor:"0",payment_status:"partially_paid",has_hold:false,period:draft.period,lines:[{id:"line-1",source_kind:"earning",source_date:"2026-12-10",event_kind:"segment",gross_minor:"6015",net_minor:"6015",vat_minor:"0",state:"payable"}],corrections:[]};
const payment={id:"payment-1",driver_profile_id:driver.id,currency:"GBP",currency_exponent:2,amount_minor:"1000",gross_minor:"1000",paid_on:"2026-12-15",bank_reference:"BANK-TEST",advance_minor:"0",allocations:[{settlement_id:locked.id,amount_minor:"1000"}],reversal:null};
const statement={id:"statement-1",issued_at:"2026-12-15T12:00:00Z",payload:{settlement_id:locked.id,organisation:"Axentra Fixture",driver_name:driver.name,kind:"regular",approved_at:locked.approved_at,currency:"GBP",currency_exponent:2,gross_minor:"6015",net_minor:"6015",vat_minor:"0",period:draft.period,summary:{due_minor:"5015",cash_minor:"1000",credit_minor:"0",reduction_minor:"0",payment_status:"partially_paid"},items:[{description:"Driver earnings",service_date:"2026-12-10",gross_minor:"6015",net_minor:"6015",vat_minor:"0"}],corrections:[{date:"2026-12-15",gross_minor:"-5",applied_minor:"5"}],payments:[{date:"2026-12-15",amount_minor:"1000",reversed:false},{date:"2026-12-15",amount_minor:"12",reversed:true}]}};
const financeRows=[{basis:"approval_date",account:"driver_remuneration",currency:"GBP",currency_exponent:2,net_minor:"6015",vat_minor:"0",gross_minor:"6015"},{basis:"cash_date",account:"external_driver_transfers",currency:"GBP",currency_exponent:2,net_minor:null,vat_minor:null,gross_minor:"1000"}];
const contribution={revenue_minor:"10001",remuneration_minor:"6000",expenses_minor:"100",contribution_minor:"3901"};
const contributionTotal={...contribution,jobs:1,jobs_with_issues:1};
const mapping={id:"mapping-1",revision:1,destination:"xero",codes:{driver_remuneration:"0050",driver_expense_reimbursements:"0051",verified_opening_balance:"2101",external_driver_transfers:"1200"},verified_reference:"Synthetic accountant check"};
const packageReview={finance_close_id:"close-1",mapping_id:mapping.id,mapping_revision:1,destination:"xero",from:"2026-10-01",to:"2026-10-31",fingerprint:"package-hash",rows:financeRows.map(r=>({...r,account_code:r.basis==="approval_date"?"0050":"1200"}))};
const packageFixture={id:"package-1",issued_at:"2026-12-15T12:00:00Z",payload:packageReview,handoff:null};
const advanceReview={currency:"GBP",currency_exponent:2,gross_minor:"1000",fingerprint:"adv-hash",blocked:false,credit_reopened_minor:"1000",cash_reopened_minor:"0",unused_credit_cancelled_minor:"0",impacts:[{settlement_id:locked.id,due_before_minor:"5015",due_after_minor:"6015",blocked:false}]};
const responses:Record<string,unknown>={
 driver_pay_current_accounting_map:mapping,driver_pay_list_accounting_packages:[],driver_pay_configure_accounting_map:mapping,
 driver_pay_review_accounting_package:packageReview,driver_pay_issue_accounting_package:packageFixture,driver_pay_confirm_accounting_handoff:{id:"handoff"},
 driver_pay_review_advance_reversal:advanceReview,driver_pay_approve_advance_reversal:{id:payment.id},

 driver_pay_statement_delivery_status:{driver_profile_id:driver.id,account_email:"driver@example.test",verified_recipient:{id:"recipient-1",email:"driver@example.test"},files:[{statement_id:"statement-1",archived:true,current:true,status:null,pdf_sha256:"test"}]},
 driver_pay_verify_statement_recipient:{id:"recipient-1"},
 driver_pay_profitability:{from:"2026-12-01",to:"2026-12-18",currency:"GBP",currency_exponent:2,totals:contributionTotal,rows:[{...contributionTotal,driver_profile_id:driver.id}],lines:[{...contribution,job_id:"job-1",driver_profile_id:driver.id,issues:["expense_review_required"]}]},
 driver_pay_review_final_settlement:{fingerprint:"final-hash",last_service_date:"2026-12-16",items:snapshot.items,exceptions:[],totals:[earning],credit:{available_minor:"1000",offset_minor:"1000"},prior_balances:[{driver_profile_id:driver.id,currency:"GBP",currency_exponent:2,outstanding_minor:"200",available_credit_minor:"1000",difference_minor:"0"}]},
 driver_pay_approve_final_settlement:{id:"final-review"},
 driver_pay_list_final_reviews:[{id:"final-review",driver_profile_id:driver.id,last_service_date:"2026-12-16",approved_at:"2026-12-18T12:00:00Z",settlement_id:"locked-final"}],
 driver_pay_list_automation:[{id:"setting",driver_profile_id:driver.id,enabled:true,cycle:"weekly",first_starts_on:"2026-12-07",overdue_days:7,health:{status:"prepared",code:"draft_exceptions",checked_at:"2026-12-18T12:00:00Z"}}],
 driver_pay_finance_alerts:[],
 driver_pay_source_jobs:[
  {kind:"expense",source_id:"expense-2",job_reference:"AX0422",segment_no:null},
  {kind:"segment",source_id:"segment-1",job_reference:"AX0423",segment_no:3},
 ],
 driver_pay_review_inbox:[
  {kind:"segment",source_id:"1d1cbdbb-1",job_id:"job-109",job_reference:"AX0109",driver_profile_id:driver.id,service_date:"2026-12-10",code:"evidence_review_required"},
  {kind:"expense",source_id:"7ae768db-2",job_id:"job-110",job_reference:"AX0110",driver_profile_id:driver.id,service_date:"2026-12-10",code:"expense_approval_required"},
  {kind:"job",source_id:"deadbeef-3",job_reference:"AX0111",driver_profile_id:driver.id,service_date:"2026-12-10",code:"financial_plan_required"},
  {kind:"job",source_id:"fade1234-4",driver_profile_id:driver.id,service_date:null,code:"financial_plan_required"},
 ],
 driver_pay_configure_automation:{id:"setting"},
 driver_pay_list_opening_balances:[{id:"opening-1",driver_profile_id:driver.id,currency:"GBP",currency_exponent:2,signed_minor:"0",cutoff:"2026-12-01",reference:"Verified opening"}],
 driver_pay_list_locked_settlements:[locked],driver_pay_review_settlement_lock:{fingerprint:"lock-hash",snapshot,total:earning,credit:{available_minor:"1000",offset_minor:"1000"}},driver_pay_approve_settlement:{id:locked.id},
 driver_pay_review_urgent_reimbursement:{fingerprint:"urgent-hash",item:{...earning,kind:"expense",source_id:"exp-approval",source_date:expense.date,event_kind:"reimbursement",gross_minor:"1234"},credit:{available_minor:"0",offset_minor:"0"}},driver_pay_approve_urgent_reimbursement:{id:"urgent"},
 driver_pay_review_correction:{fingerprint:"cor-hash",currency:"GBP",currency_exponent:2,gross_minor:"-6015",reduction_minor:"5015",credit_minor:"1000",additional_payable_minor:"0",source_state:"payable"},driver_pay_approve_correction:{id:"correction"},
 driver_pay_list_payments:[payment],driver_pay_list_credits:[{id:"credit-1",driver_profile_id:driver.id,currency:"GBP",currency_exponent:2,gross_minor:"1000",remaining_minor:"500",source_kind:"payment",created_at:"2026-12-15"}],driver_pay_record_payment:{id:payment.id},driver_pay_apply_available_credits:{request_id:"r",driver_profile_id:driver.id,currency:"GBP",currency_exponent:2,applied_minor:"1500"},driver_pay_reverse_payment:{id:payment.id},
 driver_pay_issue_statement:statement,driver_pay_list_statements:[statement],driver_pay_verify_opening_balance:{id:"opening-1"},
 driver_pay_reconcile_finance:[{driver_profile_id:driver.id,currency:"GBP",currency_exponent:2,obligations_minor:"6015",cash_minor:"1000",outstanding_minor:"5015",available_credit_minor:"0",difference_minor:"0"}],driver_pay_finance_export:{from:"2026-12-01",to:"2026-12-18",rows:financeRows},driver_pay_list_finance_closes:[{id:"close-1",ends_before:"2026-11-01",closed_at:"2026-11-04"}],driver_pay_review_finance_close:{fingerprint:"close-hash",ends_before:"2026-12-01",unpaid_count:0,held_count:0,imbalance_count:0,rows:financeRows},driver_pay_close_finance_period:{id:"close"},

 driver_pay_workspace_drivers:[driver,second],driver_pay_workspace_jobs:[job,unplanned],driver_pay_jobs_to_review:[job],driver_pay_workspace_cutoffs:[{driver_profile_id:driver.id,starts_on:"2026-12-01"}],
 driver_pay_list_work_records:[work],driver_pay_list_earnings:[earning],driver_pay_standard_review:[],driver_pay_list_paid_outside:[],
 driver_pay_preview_segment:{currency:"GBP",currency_exponent:2,gross_minor:"6145",lines:[{kind:"per_job",amount_minor:"2500"},{kind:"per_mile",amount_minor:"3645"}]},
 driver_pay_review_segment_evidence:{fingerprint:"hash",event:"segment",planned_miles:100.25,work_date:"2026-12-10",driver_profile_id:driver.id},
 driver_pay_record_segment_work:work,driver_pay_approve_segment_evidence:{ok:true},driver_pay_preview_agreement:{currency:"GBP",currency_exponent:2,gross_minor:"6015",lines:[{kind:"per_mile",amount_minor:"6015"}]},driver_pay_review_aggregate:{fingerprint:"aggregate-hash",agreement_version_id:"version",context:{event:"retainer",retainer_period:"week"}},driver_pay_approve_aggregate:{ok:true},
 driver_pay_approve_adjustment:{ok:true},driver_pay_plan_job_segments:[segment],driver_pay_rebind_segment:{ok:true},
 driver_pay_list_expense_reviews:[expense,{...expense,id:"expense-2",state:"not_reimbursable",funded_by:"company_card",segment_ids:[]}],driver_pay_review_expense:{...earning,fingerprint:"expense-hash",expense_date:"2026-12-10",category:"Fuel",receipts:[{id:"r1"}],gross_minor:"1234"},driver_pay_approve_expense:{ok:true},
 driver_pay_list_settlement_drafts:[draft],driver_pay_review_settlement_draft:snapshot,driver_pay_prepare_settlement_draft:draft,driver_pay_set_pilot_cutoff:{ok:true},
 driver_pay_agreement_history:{versions:[],cancelled:[],draft:null},
 driver_pay_workspace_leg_documents:[{id:"document-p",stage:"pickup",captured_at:"2026-12-10T09:00:00Z",review_status:"pending"},{id:"document-d",stage:"delivery",captured_at:"2026-12-10T10:00:00Z",review_status:"pending"}],driver_pay_register_split_evidence:{ok:true},
};
function setupClient(){
 mock.from.mockImplementation((table:string)=>{
  const value=table==="user_profiles"?{org_id:"org-1"}:table==="clients"?[{id:"client-1",name:"Customer"}]:[{id:"org-1",name:"Axentra Fixture"},{id:"org-2",name:"Second Organisation"}];
  const result={data:value,error:null};
  const chain={select:()=>chain,eq:()=>chain,order:async()=>result,maybeSingle:async()=>({data:Array.isArray(value)?value[0]:value,error:null})};
  return chain;
 });
 mock.rpc.mockImplementation(async(name:string)=>({data:responses[name]??{},error:null}));
}
function Address(){const {pathname,search}=useLocation();return <output data-testid="address">{pathname+search}</output>;}
const address=()=>screen.getByTestId("address").textContent!;
function renderWorkspace(start="/control/driver-pay"){
 const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:1000}}});
 return render(<MemoryRouter initialEntries={[start]}><QueryClientProvider client={client}><DriverPayWorkspace/><Address/></QueryClientProvider></MemoryRouter>);
}
async function openTab(name:string){await screen.findByText("AX-123");fireEvent.click(screen.getByRole("button",{name}));}
function change(label:string,value:string){fireEvent.change(screen.getByLabelText(label,{exact:true}),{target:{value}});}
function click(name:string){fireEvent.click(screen.getByRole("button",{name}));}
async function called(name:string){await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith(name,expect.objectContaining({p_org_id:"org-1"})));}
beforeEach(()=>{vi.clearAllMocks();mock.isAdmin=true;mock.isSuperAdmin=false;mock.user={id:"admin",roles:["ADMIN"]};setupClient();mock.invoke.mockResolvedValue({data:{status:"accepted"},error:null});});

describe("driver pay workspace",()=>{
 it("opens the same organisation, section and dates again when the phone has closed the app",async()=>{
  mock.isSuperAdmin=true;const first=renderWorkspace();
  await screen.findByRole("option",{name:"Second Organisation"});change("Organisation","org-2");
  await openTab("Earnings");change("Jobs from","2026-12-05");change("Jobs to","2026-12-20");
  expect(address()).toBe("/control/driver-pay?org=org-2&section=earnings&from=2026-12-05&to=2026-12-20");
  const start=address();first.unmount();mock.rpc.mockClear();
  renderWorkspace(start);
  expect(await screen.findByRole("heading",{name:"Earnings"})).toBeInTheDocument();
  expect(screen.getByLabelText("Organisation")).toHaveValue("org-2");
  await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_workspace_jobs",expect.objectContaining({p_org_id:"org-2",p_from:"2026-12-05",p_to:"2026-12-20"})));
  // Another organisation starts at its own overview.
  change("Organisation","org-1");expect(address()).toBe("/control/driver-pay?org=org-1");
  expect(await screen.findByRole("heading",{name:"Overview"})).toBeInTheDocument();
 });
 it("opens nothing from an address naming an organisation the person can't open, and ignores days that don't exist",async()=>{
  mock.isSuperAdmin=true;const first=renderWorkspace("/control/driver-pay?org=org-9&section=earnings");
  expect(await screen.findByText("Select an organisation to access its driver pay workspace.")).toBeInTheDocument();
  expect(mock.rpc).not.toHaveBeenCalled();first.unmount();
  mock.isSuperAdmin=false;renderWorkspace("/control/driver-pay?org=org-2&section=nonsense&from=2026-13-45&to=soon");
  await screen.findByText("AX-123");expect(screen.getByRole("heading",{name:"Overview"})).toBeInTheDocument();
  const [,asked]=mock.rpc.mock.calls.find(([name])=>name==="driver_pay_workspace_jobs")!;
  expect(asked).toMatchObject({p_org_id:"org-1",p_from:expect.stringMatching(/^\d{4}-\d\d-01$/),p_to:expect.stringMatching(/^\d{4}-\d\d-\d\d$/)});
 });
 it("keeps every section in the address, in the words the desktop page uses",async()=>{
  renderWorkspace();await screen.findByText("AX-123");
  for(const [name,word] of [["Expenses","expenses"],["Settlements","settlements"],["Payment History","payments"],["Reports","reports"],["Review inbox","inbox"]]){
   click(name);expect(address()).toBe("/control/driver-pay?section="+word);
   expect(screen.getByRole("heading",{name})).toBeInTheDocument();
  }
  click("Overview");expect(address()).toBe("/control/driver-pay");
 });
 it("separates monitoring mileage, hides unknowns and supports filtering and pre-work plan",async()=>{
  renderWorkspace();
  await screen.findByText("AX-123");
  expect(screen.getByText("+399.75 mi")).toBeInTheDocument();
  expect(screen.getByText("£60.15")).toBeInTheDocument();
  change("Find a job","AX-456");
  expect(screen.queryByText("AX-123")).not.toBeInTheDocument();
  click("Plan / review");change("Reason","Reviewed route");click("Create financial plan");
  await called("driver_pay_plan_job_segments");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_plan_job_segments",expect.objectContaining({p_job_id:"job-2",p_expected_run_id:"run-2",p_split:null}));
 });
 it("filters incomplete costs and clears the old plan when the result scope changes",async()=>{
  renderWorkspace();await screen.findByText("AX-123");
  click("Check costs");
  expect(screen.queryByText("AX-123")).toBeNull();
  expect(screen.getByText("Financial plan needed.")).toBeVisible();
  click("Plan / review");
  expect(screen.getByText("Create financial plan")).toBeInTheDocument();
  click("Planned");
  expect(screen.queryByText("Create financial plan")).toBeNull();
  expect(screen.getByText("AX-123")).toBeVisible();
 });
 it("uses a complete previous calendar month without retaining an invalid range",async()=>{
  renderWorkspace();await screen.findByText("AX-123");
  fireEvent.click(screen.getByText(/Jobs · /));
  click("Previous month");
  const end=new Date(londonDate().slice(0,7)+"-01T00:00:00Z");
  end.setUTCDate(0);
  const last=end.toISOString().slice(0,10);
  expect(address()).toBe("/control/driver-pay?from="+last.slice(0,7)+"-01&to="+last);
  await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_workspace_jobs",{p_org_id:"org-1",p_from:last.slice(0,7)+"-01",p_to:last,p_limit:1000}));
  change("Jobs from","");
  expect(screen.getByText(/Choose both dates/)).toBeVisible();
  expect(screen.queryByText("AX-123")).toBeNull();
  click("Month to date");
  expect(await screen.findByText("AX-123")).toBeVisible();
 });
 it("submits structured split route details, never odometer or arbitrary earning amount",async()=>{
  renderWorkspace();await screen.findByText("AX-123");click("Plan / review");change("Plan type","split");
  fireEvent.change(screen.getAllByLabelText("Verified road miles")[0],{target:{value:"60"}});
  fireEvent.change(screen.getAllByLabelText("Verified road miles")[1],{target:{value:"40"}});
  fireEvent.change(screen.getAllByLabelText("Route evidence reference")[0],{target:{value:"Route A"}});
  fireEvent.change(screen.getAllByLabelText("Route evidence reference")[1],{target:{value:"Route B"}});
  change("Exchange / handover address","Harrogate");change("Driver","driver-2");change("Reason","Verified split");
  click("Create financial plan");await called("driver_pay_plan_job_segments");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_plan_job_segments",expect.objectContaining({p_split:[{driver_profile_id:"driver-1",planned_road_miles:"60",route_reference:"Route A",handover_address:"Harrogate"},{driver_profile_id:"driver-2",planned_road_miles:"40",route_reference:"Route B"}]}));
 });
 it("rebinds only through permission-checked RPC",async()=>{
  renderWorkspace();await screen.findByText("AX-123");click("Review 1 leg(s)");change("Reason","Verified rebind");click("Rebind before work");await called("driver_pay_rebind_segment");
 });
 it("reviews a source, records pending work, approves separately and links an adjustment",async()=>{
  renderWorkspace();await openTab("Earnings");
  change("Job","job-1");change("Segment","segment-1");click("Review current evidence");
  await screen.findByText("Current evidence retrieved.");
  fireEvent.click(screen.getByText("Additional verified pay facts (if agreed)"));
  change("Approved working hours","4.5");change("Bank holiday","false");
  expect(await screen.findByText(/Estimated gross.*61.45/)).toBeInTheDocument();
  expect(mock.rpc).not.toHaveBeenCalledWith("driver_pay_record_segment_work",expect.anything());
  const reference=screen.getAllByLabelText("Evidence / agreement reference")[0],reasons=screen.getAllByLabelText("Reason");
  fireEvent.change(reference,{target:{value:"Signed evidence"}});fireEvent.change(reasons[0],{target:{value:"Checked photographs"}});
  click("Record reviewed work");await called("driver_pay_record_segment_work");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_record_segment_work",expect.objectContaining({p_evidence_fingerprint:"hash",p_approved_facts:{approved_hours:"4.5",bank_holiday:false}}));
  change("Evidence approval reason","Evidence ratified");await screen.findByText("Will post · £60.15");click("Approve earning · £60.15");await called("driver_pay_approve_segment_evidence");
  fireEvent.click(screen.getByText("Adjustment"));change("Signed adjustment","2.50");
  const allReferences=screen.getAllByLabelText("Evidence / agreement reference"),allReasons=screen.getAllByLabelText("Reason");
  fireEvent.change(allReferences[allReferences.length-1],{target:{value:"Bonus ref"}});
  fireEvent.change(allReasons[allReasons.length-1],{target:{value:"Verified bonus"}});
  click("Approve adjustment");await called("driver_pay_approve_adjustment");
 });
 it("reviews and approves a closed aggregate",async()=>{
  renderWorkspace();await openTab("Earnings");
  const section=screen.getByText("Daily / retainer entitlement").closest("section")!;
  fireEvent.change(within(section).getByLabelText("Driver"),{target:{value:driver.id}});
  fireEvent.change(within(section).getByLabelText("Period kind"),{target:{value:"week"}});
  change("Period start","2026-12-07");click("Review period");await screen.findByText("Source set reviewed.");
  fireEvent.change(within(section).getByLabelText("Evidence / agreement reference"),{target:{value:"Approved sources"}});fireEvent.change(within(section).getByLabelText("Reason"),{target:{value:"Weekly review"}});
  await within(section).findByText("Will post · £60.15");click("Approve entitlement · £60.15");await called("driver_pay_approve_aggregate");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_aggregate",expect.objectContaining({p_day_fraction:null,p_source_fingerprint:"aggregate-hash"}));
 });
 it("shows nonreimbursable expenses and requires explicit review before approving",async()=>{
  renderWorkspace();await openTab("Expenses");await screen.findByText("company card");
  click("Review");
  expect(await screen.findByRole("option",{name:"AX0423 · Segment 3"})).toHaveValue("segment-1");
  click("Review eligibility");await screen.findByText("Reimbursement £12.34");
  change("Reason","Paid personally");change("Evidence / agreement reference","Receipt R1");
  click("Approve reimbursement");await called("driver_pay_approve_expense");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_expense",expect.objectContaining({p_fingerprint:"expense-hash",p_expense_id:expense.id}));
 });
 it("shows the repaid share and asks who agreed a claim before it can be approved",async()=>{
  mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_review_expense"?{...responses[name] as object,category:"Taxi",gross_minor:"617",claimed_minor:"1234",repaid_percent:"50",prior_approval_required:true}:responses[name]??{},error:null}));
  renderWorkspace();await openTab("Expenses");await screen.findByText("company card");
  click("Review");click("Review eligibility");await screen.findByText("Reimbursement £6.17");
  expect(screen.getByText("The agreement repays 50% of the £12.34 claimed.")).toBeInTheDocument();
  change("Reason","Paid personally");change("Evidence / agreement reference","Receipt R1");
  expect(screen.getByRole("button",{name:"Approve reimbursement"})).toBeDisabled();
  change("Who agreed this before the driver paid, and when?","Ops, 10 Dec by phone");
  click("Approve reimbursement");await called("driver_pay_approve_expense");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_expense",expect.objectContaining({p_prior_approval:"Ops, 10 Dec by phone"}));
 });
 it("asks whether the driver reached collection before an abort can be recorded",async()=>{
  mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_review_segment_evidence"?{...responses[name] as object,event:"abort",abort_stage_required:true,abort_from_status:"assigned",waiting_free_minutes:"30"}:responses[name]??{},error:null}));
  renderWorkspace();await openTab("Earnings");
  change("Job","job-1");change("Segment","segment-1");click("Review current evidence");await screen.findByText("Current evidence retrieved.");
  expect(screen.getByText(/first 30 minutes are taken off/)).toBeInTheDocument();expect(screen.getByText(/may still have been there/)).toBeInTheDocument();
  fireEvent.change(screen.getAllByLabelText("Evidence / agreement reference")[0],{target:{value:"Log"}});fireEvent.change(screen.getAllByLabelText("Reason")[0],{target:{value:"Checked"}});
  expect(screen.getByRole("button",{name:"Record reviewed work"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Did the driver reach collection/),{target:{value:"true"}});
  click("Record reviewed work");await called("driver_pay_record_segment_work");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_record_segment_work",expect.objectContaining({p_approved_facts:{abort_at_collection:true}}));
 });
 it("previews a settlement with exceptions, saves a revision and inspects history without paying",async()=>{
  renderWorkspace();await openTab("Settlements");await screen.findByText("Cutoff: 01/12/2026");
  const section=screen.getByText("Prepare settlement draft").closest("section")!;
  fireEvent.change(within(section).getByLabelText("Driver"),{target:{value:driver.id}});
  change("Period start","2026-12-07");click("Review draft");await screen.findByText("Draft source set reviewed.");
  expect(await within(section).findByText("AX0422")).toBeInTheDocument();
  expect(screen.getByText("Review exceptions (1)")).toBeInTheDocument();fireEvent.change(within(section).getByLabelText("Reason"),{target:{value:"Reviewed draft"}});click("Save draft revision");await called("driver_pay_prepare_settlement_draft");
  click("Inspect snapshot");expect(screen.getByText(/Saved revision 1/)).toBeInTheDocument();
  click("Payment History");expect(screen.getByText("Record an external bank transfer")).toBeInTheDocument();
 });
 it("reviews and saves a selected bulk draft without approving it",async()=>{
  renderWorkspace();await openTab("Settlements");
  fireEvent.click(await screen.findByText("Bulk draft preparation"));
  const bulk=screen.getByText("Bulk draft preparation").closest("details")!;
  fireEvent.click(within(bulk).getByLabelText("Sam Driver"));
  fireEvent.click(within(bulk).getByLabelText("Jamie Driver"));
  change("Bulk period start","2026-12-07");click("Review selected drivers");
  await waitFor(()=>expect(within(bulk).getAllByText("Reviewed")).toHaveLength(2));
  fireEvent.change(within(bulk).getByLabelText("Reason"),{target:{value:"Bulk review"}});
  click("Save reviewed drafts");
  await waitFor(()=>expect(within(bulk).getAllByText("Saved")).toHaveLength(2));
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_prepare_settlement_draft",expect.objectContaining({p_driver_profile_id:second.id,p_fingerprint:"draft-hash"}));
 });
 it("requires super admin to explicitly choose organisation and exposes a cutoff form",async()=>{
  mock.isSuperAdmin=true;renderWorkspace();await screen.findByText("Select an organisation to access its driver pay workspace.");
  expect(mock.rpc).not.toHaveBeenCalled();change("Organisation","org-1");await screen.findByText("AX-123");click("Settlements");
  fireEvent.click(await screen.findByText("Set the first pay date (super admin)"));
  const details=screen.getByText("Set the first pay date (super admin)").closest("details")!;
  fireEvent.change(within(details).getByLabelText("Driver"),{target:{value:driver.id}});
  expect(await within(details).findByRole("button",{name:"Amend unused cutoff"})).toBeDisabled();
  fireEvent.change(within(details).getByLabelText("Driver"),{target:{value:second.id}});
  fireEvent.change(within(details).getByLabelText("Evidence / agreement reference"),{target:{value:"Verified cutoff"}});
  fireEvent.change(within(details).getByLabelText("Reason"),{target:{value:"Pilot sign-off"}});
  click("Set cutoff");await called("driver_pay_set_pilot_cutoff");
  change("Organisation","org-2");await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_workspace_drivers",{p_org_id:"org-2"}));
 });
 it("blocks non-staff and surfaces RPC refusal rather than false empty results",async()=>{
  mock.isAdmin=false;const view=renderWorkspace();expect(screen.getByRole("alert")).toHaveTextContent("Staff access required");expect(mock.rpc).not.toHaveBeenCalled();view.unmount();
  mock.isAdmin=true;mock.rpc.mockResolvedValue({data:null,error:{message:"PERMISSION_DENIED"}});renderWorkspace();expect(await screen.findAllByRole("alert")).not.toHaveLength(0);
 });
});

describe("Batch 02 financial controls",()=>{
 function section(title:string){return screen.getByText(title,{exact:true}).closest("section")!;}
 function field(root:HTMLElement,label:string,value:string){fireEvent.change(within(root).getByLabelText(label,{exact:true}),{target:{value}});}
 it("explicitly reviews, acknowledges exceptions and locks the exact revision",async()=>{
  renderWorkspace();await openTab("Settlements");await screen.findByText("Verified opening");click("Inspect snapshot");click("Review for approval");
  await screen.findByText("Current draft and credits reviewed.");
  expect(screen.getByRole("button",{name:"Approve and lock settlement"})).toBeDisabled();
  const root=section("Draft history");field(root,"Reason","Reviewed current draft");
  fireEvent.click(within(root).getByLabelText(/Defer the unapproved expenses/));fireEvent.click(within(root).getByLabelText(/Approve and lock this exact revision/));
  click("Approve and lock settlement");await called("driver_pay_approve_settlement");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_settlement",expect.objectContaining({p_draft_id:draft.id,p_fingerprint:"lock-hash",p_acknowledge_expenses:true}));
 });
 it("reviews and approves a source reversal, not a destructive edit",async()=>{
  renderWorkspace();await openTab("Settlements");await screen.findByRole("button",{name:"Inspect locked settlement"});click("Inspect locked settlement");
  const root=screen.getByText("Reverse a locked source").closest("details")!;fireEvent.click(within(root).getByText("Reverse a locked source"));
  field(root,"Original settlement item","line-1");click("Review reversal");await screen.findByText("Balancing entry reviewed.");
  field(root,"Reason","Verified correction");field(root,"Evidence / agreement reference","Receipt check");fireEvent.click(within(root).getByLabelText(/I verified that the original item/));
  click("Approve balancing entry");await called("driver_pay_approve_correction");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_correction",expect.objectContaining({p_line_id:"line-1",p_fingerprint:"cor-hash"}));
 });
 it("requires explicit external cash confirmation and advance allocation",async()=>{
  renderWorkspace();await openTab("Payment History");const root=section("Record an external bank transfer");
  field(root,"Driver",driver.id);await screen.findByText("Outstanding £50.15");
  field(root,"Bank transfer total (major units)","60.15");field(root,"Allocation · lock-123","50.15");field(root,"Unique bank transaction reference","BANK-NEW");field(root,"Reason","Verified bank payment");
  fireEvent.click(within(root).getByLabelText(/I verified the actual bank movement/));expect(screen.getByRole("button",{name:"Record payment"})).toBeDisabled();
  fireEvent.click(within(root).getByLabelText(/Record the unallocated amount/));
  click("Record payment");await called("driver_pay_record_payment");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_record_payment",expect.objectContaining({p_amount_minor:"6015",p_confirm_credit:true,p_allocations:[{settlement_id:locked.id,amount_minor:"5015"}]}));
 });
 it("applies available credit before cash and explains a payment refused for unused credit",async()=>{
  renderWorkspace();await openTab("Payment History");const root=section("Record an external bank transfer");
  field(root,"Driver",driver.id);await screen.findByText("Outstanding £50.15");
  expect(screen.getByRole("button",{name:"Apply available credit"})).toBeDisabled();
  field(root,"Reason","Net correction credit");click("Apply available credit");await called("driver_pay_apply_available_credits");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_apply_available_credits",expect.objectContaining({p_driver_profile_id:driver.id,p_currency:"GBP",p_currency_exponent:2,p_reason:"Net correction credit"}));
  await screen.findByText("£15.00");
  mock.rpc.mockImplementation(async(name:string)=>name==="driver_pay_record_payment"?{data:null,error:{message:"DRIVER_PAY_UNUSED_CREDIT_AVAILABLE"}}:{data:responses[name]??{},error:null});
  field(root,"Bank transfer total (major units)","50.15");field(root,"Allocation · lock-123","50.15");field(root,"Unique bank transaction reference","BANK-CREDIT");
  fireEvent.click(within(root).getByLabelText(/I verified the actual bank movement/));click("Record payment");
  await screen.findByText(/unused correction or negative-period credit that can pay this settlement/);
 });
 it("explains final zero entitlements in plain language",()=>{
  expect(readableState("DRIVER_PAY_ENTITLEMENT_REVERSED")).toMatch(/zero entitlement is final/);
  expect(readableState("DRIVER_PAY_INVALID_PAYMENT")).toBe("invalid payment");
 });
 it("records a verified reversal and preserves existing payment history",async()=>{
  renderWorkspace();await openTab("Payment History");const root=section("Payment history");field(root,"Payment date from","2026-12-01");field(root,"Payment date to","2026-12-31");
  await screen.findByText("BANK-TEST");click("Inspect transfer");field(root,"Unique reversal bank reference","BANK-REVERSE");field(root,"Reason","Verified reversal");fireEvent.click(within(root).getByLabelText(/I verified the actual bank reversal/));click("Record reversal");await called("driver_pay_reverse_payment");
 });
 it("reviews neutral account totals and internal export filters",async()=>{
  renderWorkspace();await openTab("Reports");click("Review account totals");await screen.findByText("Approved finance totals retrieved.");expect(screen.getByText("Balanced")).toBeInTheDocument();expect(screen.getByText("driver remuneration")).toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Download account totals CSV"})).toBeEnabled();
  const internal=section("Internal driver reports");field(internal,"Service from","2026-12-01");field(internal,"Service to","2026-12-31");await expect(screen.findByRole("button",{name:"Export earnings (1)"})).resolves.toBeEnabled();
 });
 it("reviews and verifies opening balance as super admin",async()=>{
  mock.isSuperAdmin=true;renderWorkspace();await screen.findByText("Select an organisation to access its driver pay workspace.");change("Organisation","org-1");await openTab("Settlements");
  const root=(await screen.findByText("Verify opening balance")).closest("details")!;fireEvent.click(within(root).getByText("Verify opening balance"));
  field(root,"Driver",driver.id);field(root,"Signed opening balance (major units)","-10.00");field(root,"Evidence / agreement reference","Opening reference");field(root,"Reason","Verified");fireEvent.click(within(root).getByLabelText(/I have independently checked/));click("Verify balance");await called("driver_pay_verify_opening_balance");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_verify_opening_balance",expect.objectContaining({p_signed_minor:"-1000"}));
 });
 it("review and close are distinct, super-admin-only controls",async()=>{
  mock.isSuperAdmin=true;renderWorkspace();await screen.findByText("Select an organisation to access its driver pay workspace.");change("Organisation","org-1");await openTab("Reports");click("Review period close");await screen.findByText("Period close reviewed.");
  const root=section("Close accounting month");field(root,"Reason","Reconciled");fireEvent.click(within(root).getByLabelText(/I have reconciled the month/));click("Close finance month");await called("driver_pay_close_finance_period");
 });
 it("creates a real PDF from the statement whitelist, parses amounts and sanitises CSV",()=>{
  expect(parseMoneyInput("60.15",2)).toBe("6015");
  expect(parseMoneyInput("-10.00",2,true)).toBe("-1000");
  expect(parseMoneyInput("0",2,true)).toBe("0");
  expect(parseMoneyInput("1.001",2)).toBeNull();
  expect(parseMoneyInput("1e2",2)).toBeNull();
  expect(parseMoneyInput("-5",2)).toBeNull();
  expect(parseMoneyInput("123456789012345",2)).toBeNull();
  expect(parseMoneyInput("0",2)).toBeNull();
  expect(parseMoneyInput("12",5)).toBeNull();
  expect(moneyAmount(locked,"123")).toBe("£1.23");
  expect(settlementLabel({...locked,period:null,kind:"urgent_reimbursement"})).toContain("urgent reimbursement");
  expect(financeCsv([["=SUM(1,1)","-20",'a"b',null]])).toBe('"\'=SUM(1,1)","-20","a""b",""');
  const pdf=buildStatementPdf(statement);const bytes=pdf.output();expect(bytes.startsWith("%PDF-")).toBe(true);expect(bytes).toContain("/Title (Pay statement ");expect(bytes).not.toContain("odometer");
 });
});
describe("money, time, retry contract",()=>{
 it("formats exact money and unknown mileage, London date across DST",()=>{
  expect(formatMinor({currency:"GBP",currency_exponent:2,gross_minor:"-1"})).toBe("−£0.01");
  expect(formatMinor({currency:"JPY",currency_exponent:0,gross_minor:"12345678"})).toBe("JPY 12,345,678");
  expect(formatMinor({currency:"GBP",currency_exponent:2,gross_minor:"invalid"})).toBe("—");
  expect(mileageVariance(null,"10")).toBe("—");expect(mileageVariance("10","7")).toBe("-3 mi");expect(mileageVariance("x","2")).toBe("—");
  expect(londonDate(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02");
  expect(readableState("held:DRIVER_PAY_EVIDENCE_CHANGED")).toBe("held: evidence changed");
 });
 it("retains the id for exact retry after a lost response",async()=>{
  const ids:string[]=[];let fail=true;
  function Probe(){const action=useAction();return <><ActionButton busy={action.busy} onClick={()=>void action.run("same",async id=>{ids.push(id);if(fail)throw new Error("Network failure");},"Done")}>Try</ActionButton><ActionFeedback action={action}/></>;}
  render(<Probe/>);click("Try");await screen.findByRole("alert");fail=false;click("Try");await screen.findByText("Done");expect(ids[0]).toBe(ids[1]);
 });
 it("does not convert RPC failure into an empty success",async()=>{
  mock.rpc.mockResolvedValueOnce({data:null,error:{message:"denied"}});
  await expect(payRpc("driver_pay_workspace_drivers",{p_org_id:"org-1"})).rejects.toThrow("denied");
 });
});

describe("Batch 03 draft automation",()=>{
 it("shows pending review tasks and scheduler health without an admin activation control",async()=>{
  renderWorkspace();await openTab("Review inbox");
  expect(await screen.findByText("evidence review required")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"AX0109 · segment"}).getAttribute("href")).toMatch(/^\/jobs\/job-109\?/);
  expect(screen.getByRole("link",{name:"AX0110 · expense"}).getAttribute("href")).toMatch(/^\/jobs\/job-110\?/);
  expect(screen.getByText("AX0110 · expense")).toBeInTheDocument();
  expect(screen.getByText("AX0111")).toBeInTheDocument();
  expect(screen.getByText("Job number unavailable")).toBeInTheDocument();
  expect(screen.queryByText(/1d1cbdbb|7ae768db|deadbeef|fade1234/)).not.toBeInTheDocument();
  expect(await screen.findByText("prepared")).toBeInTheDocument();
  expect(screen.queryByText("Configure automatic drafts")).not.toBeInTheDocument();
  expect(screen.queryByText("Unusual finance activity")).not.toBeInTheDocument();
  expect(mock.rpc.mock.calls.some(c=>c[0]==="driver_pay_finance_alerts")).toBe(false);
  change("Driver","driver-2");expect(screen.getByText("No review tasks returned.")).toBeInTheDocument();
 });
 it("requires explicit super-admin confirmation before saving a pilot schedule",async()=>{
  mock.isSuperAdmin=true;renderWorkspace();await screen.findByRole("option",{name:"Axentra Fixture"});change("Organisation","org-1");
  await openTab("Review inbox");await screen.findByText("Configure automatic drafts");
  expect(screen.getByText("Unusual finance activity")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Configure automatic drafts"));
  const selects=screen.getAllByLabelText("Driver");fireEvent.change(selects[1],{target:{value:driver.id}});
  change("Reason","Authorised test pilot");
  expect(screen.getByRole("button",{name:"Save automation settings"})).toBeDisabled();
  fireEvent.click(screen.getByLabelText("I independently verified this configuration. This does not approve or pay settlements."));
  click("Save automation settings");await called("driver_pay_configure_automation");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_configure_automation",expect.objectContaining({p_enabled:true,p_cycle:"weekly",p_first_starts_on:"2026-12-07",p_overdue_days:7}));
 });
});

it("reviews and explicitly approves final leaver reconciliation",async()=>{
 renderWorkspace();await openTab("Final settlement");await screen.findByText("16/12/2026");
 change("Driver",driver.id);change("Verified last service date","2026-12-16");click("Review final settlement");
 await screen.findByText("Final reconciliation reviewed.");
 change("Evidence / agreement reference","Verified departure");change("Reason","Last service reconciled");
 expect(screen.getByRole("button",{name:"Approve final reconciliation"})).toBeDisabled();
 fireEvent.click(screen.getByLabelText("Verify the leaving date and current reconciliation. Existing unpaid balances and credits remain in the ledger. No payment is sent."));
 click("Approve final reconciliation");await called("driver_pay_approve_final_settlement");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_final_settlement",expect.objectContaining({p_last_service_date:"2026-12-16",p_fingerprint:"final-hash"}));
});

it("shows known contribution, flags incomplete input and filters source allocations",async()=>{
 renderWorkspace();await openTab("Profitability");click("Review job contribution");
 await screen.findByText("Operational contribution retrieved.");
 expect(screen.getByText("Company total · 1 jobs")).toBeInTheDocument();
 expect(screen.getAllByText("£39.01")).toHaveLength(3);
 expect(screen.getByText(/contribution is not final profit/)).toBeInTheDocument();
 change("Driver","driver-2");expect(screen.getByText("No matching job allocations.")).toBeInTheDocument();
 await called("driver_pay_profitability");
});

it("requires a verified current archive and explicit manual send confirmation",async()=>{
 renderWorkspace();await openTab("Settlements");await screen.findByRole("button",{name:"Inspect locked settlement"});click("Inspect locked settlement");
 await screen.findByLabelText("Current archived statement");
 change("Current archived statement","statement-1");
 const send=screen.getByRole("button",{name:"Send private statement"});
 expect(send).toBeDisabled();
 const form=send.parentElement!;
 fireEvent.change(within(form).getByLabelText("Reason"),{target:{value:"Verified manual delivery"}});
 fireEvent.click(within(form).getByLabelText("Send the current archived statement to this verified mailbox only."));
 fireEvent.click(send);
 await waitFor(()=>expect(mock.invoke).toHaveBeenCalledWith("driver-statement",{body:expect.objectContaining({action:"send",statement_id:"statement-1",recipient_id:"recipient-1",confirmed:true})}));
 expect(await screen.findByText("Email provider accepted the request. Delivery is not yet confirmed.")).toBeInTheDocument();
});

function field(root:HTMLElement,label:string,value:string){fireEvent.change(within(root).getByLabelText(label,{exact:true}),{target:{value}});}

it("verifies and revokes a recipient only after independently confirming a matching email",async()=>{
 renderWorkspace();await openTab("Settlements");await screen.findByRole("button",{name:"Inspect locked settlement"});click("Inspect locked settlement");
 const details=(await screen.findByText("Verify or revoke statement recipient")).closest("details")!;
 fireEvent.click(within(details).getByText("Verify or revoke statement recipient"));
 field(details,"Independently verified mailbox","wrong@example.test");
 field(details,"Reason","Checked outside of the application");
 field(details,"Evidence / agreement reference","Verified synthetic contact");
 fireEvent.click(within(details).getByLabelText(/I independently confirmed the driver's mailbox/));
 expect(within(details).getByRole("button",{name:"Verify mailbox"})).toBeDisabled();
 field(details,"Independently verified mailbox","driver@example.test");
 expect(within(details).getByRole("button",{name:"Verify mailbox"})).toBeDisabled();
 fireEvent.click(within(details).getByLabelText(/I independently confirmed the driver's mailbox/));
 fireEvent.click(within(details).getByRole("button",{name:"Verify mailbox"}));await called("driver_pay_verify_statement_recipient");
 await screen.findByText("Recipient verification recorded.");
 fireEvent.click(within(details).getByRole("button",{name:"Revoke verified mailbox"}));
 await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_verify_statement_recipient",expect.objectContaining({p_email:null,p_verified:false})));
});

it("holds ambiguous manual send outcomes instead of asserting delivery",async()=>{
 mock.invoke.mockResolvedValue({data:{status:"review_required"},error:null});
 renderWorkspace();await openTab("Settlements");await screen.findByRole("button",{name:"Inspect locked settlement"});click("Inspect locked settlement");
 await screen.findByLabelText("Current archived statement");change("Current archived statement","statement-1");
 const form=screen.getByRole("button",{name:"Send private statement"}).parentElement!;
 field(form,"Reason","Verified request");fireEvent.click(within(form).getByLabelText(/Send the current archived statement/));
 click("Send private statement");expect(await screen.findByText(/Do not resend until reviewed/i)).toBeInTheDocument();
 expect(screen.queryByText(/Email provider accepted/)).not.toBeInTheDocument();
});

it("refuses missing or invalid archived PDF responses",async()=>{
 mock.invoke.mockResolvedValue({data:{},error:null});
 renderWorkspace();await openTab("Settlements");await screen.findByRole("button",{name:"Inspect locked settlement"});click("Inspect locked settlement");
 await screen.findByRole("button",{name:"Download archived PDF"});click("Download archived PDF");
 expect(await screen.findByText(/PDF archive unavailable/i)).toBeInTheDocument();
 mock.invoke.mockResolvedValue({data:{pdf_base64:btoa("not pdf")},error:null});click("Download archived PDF");
 expect(await screen.findByText(/Invalid archived PDF/i)).toBeInTheDocument();
});
it("saves an archived PDF under its statement number",async()=>{
 const saved:string[]=[];
 mock.invoke.mockResolvedValue({data:{},error:null});
 renderWorkspace();await openTab("Settlements");await screen.findByRole("button",{name:"Inspect locked settlement"});click("Inspect locked settlement");
 await screen.findByRole("button",{name:"Download archived PDF"});const anchor=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this:HTMLAnchorElement){saved.push(this.download);});
 vi.stubGlobal("URL",class extends URL {static createObjectURL=()=>"blob:test";static revokeObjectURL=()=>undefined;});
 mock.invoke.mockResolvedValue({data:{pdf_base64:btoa("%PDF-1.4 test")},error:null});click("Download archived PDF");
 expect(await screen.findByText("Private archived PDF downloaded.")).toBeInTheDocument();
 expect(saved).toHaveLength(1);expect(saved[0]).toMatch(/^AXENTRA_PAY_[^a-z]{1,8}\.pdf$/);
 anchor.mockRestore();vi.unstubAllGlobals();
});


it("reviews a consumed advance and requires confirmation of the exact reopened balance",async()=>{
 mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_list_payments"?[{...payment,advance_minor:"1000",allocations:[]}]:responses[name]??{},error:null}));
 renderWorkspace();await openTab("Payment History");
 await screen.findByText("BANK-TEST");click("Inspect transfer");
 const root=(await screen.findByText("Review consumed advance reversal")).closest("details")!;
 const parent=root.parentElement!;
 field(parent,"Unique reversal bank reference","BANK-REVIEWED");
 field(parent,"Reason","Verified bank movement");
 fireEvent.click(within(root).getByText("Review consumed advance reversal"));click("Review advance reversal");
 await screen.findByText("Advance reversal reviewed.");
 const approve=within(root).getByRole("button",{name:"Approve reviewed advance reversal"});
 expect(approve).toBeDisabled();
 fireEvent.click(within(root).getByLabelText(/I verified the actual bank reversal and the reopened balances/));
 expect(approve).toBeEnabled();field(parent,"Unique reversal bank reference","BANK-CHANGED");expect(approve).toBeDisabled();
 fireEvent.click(within(root).getByLabelText(/I verified the actual bank reversal and the reopened balances/));
 fireEvent.click(approve);await called("driver_pay_approve_advance_reversal");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_advance_reversal",expect.objectContaining({p_fingerprint:"adv-hash",p_bank_reference:"BANK-CHANGED"}));
});

it("prevents approval of a blocked reviewed reversal",async()=>{
 mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_list_payments"?[{...payment,advance_minor:"1000",allocations:[]}]:name==="driver_pay_review_advance_reversal"?{...advanceReview,blocked:true,impacts:advanceReview.impacts.map(i=>({...i,blocked:true}))}:responses[name]??{},error:null}));
 renderWorkspace();await openTab("Payment History");await screen.findByText("BANK-TEST");click("Inspect transfer");
 const root=(await screen.findByText("Review consumed advance reversal")).closest("details")!;
 fireEvent.click(within(root).getByText("Review consumed advance reversal"));click("Review advance reversal");
 await screen.findByText(/Reconciliation blocked/);expect(within(root).getByRole("button",{name:"Approve reviewed advance reversal"})).toBeDisabled();
});

it("requires super-admin confirmation and validated accountant mapping codes",async()=>{
 mock.isSuperAdmin=true;renderWorkspace();await screen.findByText("Select an organisation to access its driver pay workspace.");change("Organisation","org-1");await openTab("Reports");
 const root=(await screen.findByText("Configure verified account mapping")).closest("details")!;
 fireEvent.click(within(root).getByText("Configure verified account mapping"));
 field(root,"Accounting destination","sage");field(root,"Driver remuneration account code","=BAD");field(root,"Evidence / agreement reference","Accountant verification");field(root,"Reason","Verified mapping");
 const confirm=within(root).getByLabelText(/I have verified the mapping with the accountant/);fireEvent.click(confirm);
 expect(within(root).getByRole("button",{name:"Save verified mapping"})).toBeDisabled();
 field(root,"Driver remuneration account code","0007");fireEvent.click(confirm);click("Save verified mapping");await called("driver_pay_configure_accounting_map");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_configure_accounting_map",expect.objectContaining({p_destination:"sage",p_codes:expect.objectContaining({driver_remuneration:"0007"})}));
});

it("issues a closed month accounting package after review without posting",async()=>{
 renderWorkspace();await openTab("Reports");await screen.findByText(/Current destination:/);
 const root=screen.getByText("Mapped monthly accounting packages",{exact:true}).closest("section")!;
 expect(screen.queryByText("Configure verified account mapping")).not.toBeInTheDocument();field(root,"Closed month","close-1");click("Review accounting package");
 await screen.findByText("Closed-month package reviewed.");expect(screen.getByText("0050")).toBeInTheDocument();
 field(root,"Reason","Reviewed closed month");expect(screen.getByRole("button",{name:"Issue accounting package"})).toBeDisabled();
 fireEvent.click(within(root).getByLabelText(/Issue one immutable, approved aggregate package/));click("Issue accounting package");await called("driver_pay_issue_accounting_package");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_issue_accounting_package",expect.objectContaining({p_fingerprint:"package-hash",p_finance_close_id:"close-1"}));
 await screen.findByText("Accounting package issued; not uploaded.");
});

it("records an independent external handoff and blocks a second package for that month",async()=>{
 mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_list_accounting_packages"?[packageFixture]:responses[name]??{},error:null}));
 renderWorkspace();await openTab("Reports");await screen.findByText("No unissued closed months.");
 expect(screen.getByRole("button",{name:"Review accounting package"})).toBeDisabled();
 const root=(await screen.findByText("Record independently verified external handoff")).closest("details")!;
 fireEvent.click(within(root).getByText("Record independently verified external handoff"));
 field(root,"Unique external handoff reference","ACC-1");field(root,"Reason","Accountant confirmed receipt");
 expect(within(root).getByRole("button",{name:"Confirm external handoff"})).toBeDisabled();
 fireEvent.click(within(root).getByLabelText(/I verified the actual handoff outside this application/));click("Confirm external handoff");await called("driver_pay_confirm_accounting_handoff");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_confirm_accounting_handoff",expect.objectContaining({p_external_reference:"ACC-1",p_package_id:"package-1"}));
});

it("shows missing mapping, then prevents a package review until one is verified",async()=>{
 mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_current_accounting_map"?null:responses[name]??{},error:null}));
 renderWorkspace();await openTab("Reports");await screen.findByText("No verified account mapping configured.");
 const root=screen.getByText("Mapped monthly accounting packages",{exact:true}).closest("section")!;
 field(root,"Closed month","close-1");expect(within(root).getByRole("button",{name:"Review accounting package"})).toBeDisabled();
});
it("shows issued handoffs and downloads only the saved package",async()=>{
 mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_list_accounting_packages"?[{...packageFixture,handoff:{handed_off_on:"2026-12-16",external_reference:"EXTERNAL-1"}}]:responses[name]??{},error:null}));
 renderWorkspace();await openTab("Reports");await screen.findByText(/External handoff recorded: 16\/12\/2026/);
 expect(screen.queryByRole("button",{name:"Confirm external handoff"})).not.toBeInTheDocument();
 const create=vi.fn((_blob:Blob)=> "blob:fixture"),revoke=vi.fn();
 vi.stubGlobal("URL",class extends URL {static createObjectURL=create;static revokeObjectURL=revoke;});const anchor=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});
 try {click("Download mapped CSV");expect(create).toHaveBeenCalledTimes(1);expect(anchor).toHaveBeenCalledTimes(1);
 const csv=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsText(create.mock.calls[0][0]);});
 expect(csv).toContain('"0050"');expect(csv).toContain('"package-1"');expect(csv).toContain('"6015"');expect(csv).not.toContain("BANK-TEST");expect(csv).not.toContain(driver.name);
 } finally{anchor.mockRestore();vi.unstubAllGlobals();}
});

it.each([true,false])("finds the original daily draft without authorising a lock (match %s)",async match=>{
 const review={job_id:"job",documents:[],proposal:null,preview:null,original_facts:{},unlocked_day:{id:match?earning.id:"unknown",date:earning.period_start}};
 mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_get_earning_correction"?review:responses[name]??{},error:null}));
 renderWorkspace();
 await openTab("Settlements");
 fireEvent.click(await screen.findByRole("button",{name:"Inspect locked settlement"}));
 fireEvent.click(screen.getByText("Recalculate locked earnings"));
 change("Locked earning","line-1");
 click("Load earning correction");
 fireEvent.click(await screen.findByRole("button",{name:"Find original settlement draft"}));
 expect(await screen.findByText(match?/Matching revision selected/:/No unique open revision found/)).toBeInTheDocument();
 if(match) expect(await screen.findByRole("button",{name:"Review for approval"})).toBeInTheDocument();
 expect(mock.rpc).not.toHaveBeenCalledWith("driver_pay_approve_settlement",expect.anything());
});

function withPayData(data: Record<string,unknown>) {
 mock.rpc.mockImplementation(async(name:string)=>({data:data[name]??responses[name]??{},error:null}));
 renderWorkspace();
}

it("approves only checked, priced jobs with the reviewed evidence and amount",async()=>{
 const amount={currency:"GBP",currency_exponent:2,gross_minor:"6145"};
 withPayData({driver_pay_standard_review:[
  {segment:segment.id,job:job.id,ref:job.reference,work_date:job.job_date,miles:171.5,amount,fingerprint:"hash"}
 ]});
 await openTab("Earnings");
 const tick=await screen.findByLabelText("Tick AX-123");
 await waitFor(()=>expect(tick).toBeEnabled());
 fireEvent.click(tick);
 fireEvent.click(await screen.findByLabelText(/^Not paid yet/));
 const approve=screen.getByRole("button",{name:/Approve 1 job ·/});
 expect(approve).toBeDisabled();
 change("What did you check?","Checked handover and agreed mileage");
 fireEvent.click(approve);
 await called("driver_pay_approve_standard");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_standard",expect.objectContaining({p_items:[{segment:segment.id,amount,fingerprint:"hash"}]}));
});

it("confirms an unknown company expense without approving a reimbursement",async()=>{
 withPayData({driver_pay_list_expense_reviews:[{...expense,funded_by:"unknown",review_key:"current"}]});
 await openTab("Expenses");
 fireEvent.click(await screen.findByRole("button",{name:"Review"}));
 expect(screen.getByRole("button",{name:"Confirm payer"})).toBeDisabled();
 change("Verified payer","company_card");
 change("How did you verify the payer and job?","Card statement and receipt");
 click("Confirm payer");
 await called("driver_pay_confirm_funding");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_confirm_funding",expect.objectContaining({p_driver_profile_id:null,p_expected:"current",p_funded_by:"company_card"}));
 expect(mock.rpc).not.toHaveBeenCalledWith("driver_pay_approve_expense",expect.anything());
});

it("checks the saved cutoff version and resets confirmation when the date changes",async()=>{
 mock.isSuperAdmin=true;
 withPayData({driver_pay_workspace_cutoffs:[{driver_profile_id:driver.id,starts_on:"2027-01-07",request_id:"saved"}]});
 await screen.findByText("Select an organisation to access its driver pay workspace.");
 change("Organisation","org-1");
 await openTab("Settlements");
 const summary=await screen.findByText("Set the first pay date (super admin)");
 fireEvent.click(summary);
 const form=within(summary.closest("details")!);
 function fill(label:string,value:string){fireEvent.change(form.getByLabelText(label),{target:{value}});}
 fill("Driver",driver.id);
 fill("First eligible service date","2026-12-01");
 fill("Evidence / agreement reference","Account check");
 fill("Reason","Verified against payment history");
 fireEvent.click(form.getByRole("checkbox"));
 fill("First eligible service date","2026-12-02");
 expect(form.getByRole("button",{name:"Amend unused cutoff"})).toBeDisabled();
 fireEvent.click(form.getByRole("checkbox"));
 click("Amend unused cutoff");
 await called("driver_pay_amend_unused_cutoff");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_amend_unused_cutoff",expect.objectContaining({p_starts_on:"2026-12-02",p_expected_request:"saved"}));
});

it("requires a fresh additions review before releasing held evidence",async()=>{
 withPayData({driver_pay_list_work_records:[{...work,review_state:"approved",source_state:"held:DRIVER_PAY_EVIDENCE_CHANGED"}],
 driver_pay_review_additions:{fingerprint:"new",photos:2,damage:0,other:0}});
 await openTab("Earnings");
 fireEvent.click(await screen.findByRole("button",{name:"Check additions"}));
 expect(await screen.findByRole("button",{name:"Confirm unchanged pay"})).toBeDisabled();
 change("Why does the additional evidence leave pay unchanged?","Only additional photos");
 click("Confirm unchanged pay");
 await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_review_additions",expect.objectContaining({p_expected:"new",p_work_record_id:work.id})));
});

it("keeps historical cash outside settlement payments and clears confirmation on edits",async()=>{
 withPayData({driver_pay_history_register:[]});
 await openTab("Payment History");
 fireEvent.click(await screen.findByText("Reconcile historical payments"));
 fireEvent.click(await screen.findByText("Enter payment manually"));
 const form=within(screen.getByText("Reconcile historical payments").closest("details")!);
 function enter(label:string,value:string){fireEvent.change(form.getByLabelText(label),{target:{value}});}
 enter("Driver",driver.id);
 enter("Date paid","2026-12-24");
 enter("Historical payment method","cash");
 enter("Amount paid in GBP","75");
 enter("Unique bank or cash receipt reference","Receipt-123");
 fireEvent.click(await form.findByText(/Match one or more jobs · 1/));
 fireEvent.change(form.getByLabelText(/AX-123/),{target:{value:"50"}});
 expect(form.getByText("Unmatched · £25.00")).toBeInTheDocument();
 enter("Historical review reason or evidence","Verified signed receipt");
 const verify=form.getByLabelText(/I verified the driver/);
 fireEvent.click(verify);
 enter("Amount paid in GBP","80");
 expect(verify).not.toBeChecked();
 fireEvent.click(verify);
 click("Save verified history");
 await called("driver_pay_history_review");
 expect(mock.rpc).toHaveBeenCalledWith("driver_pay_history_review",expect.objectContaining({p_minor:"8000",p_method:"cash",p_parts:[{job:job.id,run:job.run_id,ref:job.reference,minor:"5000"}]}));
 expect(mock.rpc).not.toHaveBeenCalledWith("driver_pay_record_payment",expect.anything());
});

it("suggests the driver but waits for a verified statement match",async()=>{
 withPayData({driver_pay_history_register:[]});
 await openTab("Payment History");
 fireEvent.click(await screen.findByText("Reconcile historical payments"));
 const file={size:90,text:async()=>"Date,Money Out,Description,Transaction ID\n24/12/2026,20.05,Sam Driver AX-123,ABC"};
 fireEvent.change(await screen.findByLabelText("Bank statement CSV"),{target:{files:[file]}});
 fireEvent.click(await screen.findByText("Review suggested driver · Sam Driver"));
 expect(screen.getByLabelText("Amount paid in GBP")).toHaveValue("20.05");
 expect(screen.getByLabelText("Unique bank or cash receipt reference")).toHaveValue("ABC");
 expect(screen.getByRole("button",{name:"Save verified history"})).toBeDisabled();
 expect(mock.rpc).not.toHaveBeenCalledWith("driver_pay_history_review",expect.anything());
});
describe("large fleets",()=>{
 const rows=(from:number,count:number)=>Array.from({length:count},(_,i)=>({...earning,id:"earning-"+(from+i)}));
 it("reads every page of a long list, once each, and stops at the short page",async()=>{
  const page=(from=0)=>from===0?rows(0,1000):from===1000?[...rows(999,1),...rows(1000,999)]:rows(1999,5);
  mock.rpc.mockImplementation(async(_:string,args:{p_offset?:number})=>({data:page(args.p_offset),error:null}));
  const all=await payRpc("driver_pay_list_earnings",{p_org_id:"org-1",p_driver_profile_id:null});
  expect(all).toHaveLength(2004);
  expect(new Set(all.map(e=>e.id)).size).toBe(2004);
  expect(mock.rpc.mock.calls.map(c=>[c[1].p_limit,c[1].p_offset])).toEqual([[1000,undefined],[1000,1000],[1000,2000]]);
 });
 it("reads the rest of any other long list from the API",async()=>{
  const range=vi.fn((from:number)=>Promise.resolve({data:rows(from,3),error:null}));
  mock.rpc.mockImplementation(()=>Object.assign(Promise.resolve({data:rows(0,1000),error:null}),{range}));
  expect(await payRpc("driver_pay_list_payments",{p_org_id:"org-1",p_driver_profile_id:null})).toHaveLength(1003);
  expect(range.mock.calls).toEqual([[1000,1999]]);
 });
 it("fails rather than show part of a list",async()=>{
  mock.rpc.mockImplementation(()=>Object.assign(Promise.resolve({data:rows(0,1000),error:null}),{range:()=>Promise.resolve({data:null,error:{message:"timed out"}})}));
  await expect(payRpc("driver_pay_list_payments",{p_org_id:"org-1",p_driver_profile_id:null})).rejects.toThrow("timed out");
 });
 it("never repeats a call that is not a list",async()=>{
  const range=vi.fn();
  mock.rpc.mockImplementation(()=>Object.assign(Promise.resolve({data:rows(0,1000),error:null}),{range}));
  await payRpc("driver_pay_reconcile_finance",{p_org_id:"org-1",p_driver_profile_id:null});
  expect(range).not.toHaveBeenCalled();expect(mock.rpc).toHaveBeenCalledTimes(1);
 });
 it("asks for earnings in the chosen dates only",async()=>{
  renderWorkspace();await openTab("Earnings");await screen.findByText(/1 payable · /);
  const dates={p_from:londonDate().slice(0,7)+"-01",p_to:londonDate()};
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_list_earnings",expect.objectContaining(dates));
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_list_work_records",expect.objectContaining(dates));
 });
 it("counts only pay still to settle, from any date, and says where the rest has got to",async()=>{
  const row=(id:string,gross:string,date:string,extra:object)=>({...earning,id,job_reference:id,gross_minor:gross,period_start:date,period_end:date,eligibility:"payable",...extra});
  const list=[
   row("OLD","1000","2020-01-31",{settled:false,to_settle:true}),row("DONE","20000",londonDate(),{settled:true,to_settle:false}),
   row("BEFORE","300000",londonDate(),{settled:false,to_settle:false}),row("HELD","4000000","2020-01-30",{settled:false,to_settle:true,eligibility:"superseded"})];
  mock.rpc.mockImplementation(async(name:string)=>({data:name==="driver_pay_list_earnings"?list:responses[name]??{},error:null}));
  renderWorkspace();await openTab("Earnings");
  expect(await screen.findByText(/^1 payable · not yet settled, any date$/)).toBeInTheDocument();
  expect(screen.getByText("Payable earnings").closest("div")).toHaveTextContent("£10.00");
  expect(screen.getByText("Earnings in the selected dates. Pay not yet settled is always listed.")).toBeInTheDocument();
  const line=(ref:string)=>within(screen.getByRole("heading",{name:"Earnings ledger"}).closest("section")!).getByText(ref).closest("tr")!;
  expect(line("OLD")).toHaveTextContent("payable");expect(line("DONE")).toHaveTextContent(/settled/);expect(line("DONE")).not.toHaveTextContent("payable");
  expect(line("BEFORE")).toHaveTextContent("before first pay date");expect(line("HELD")).toHaveTextContent("superseded");
 });
 it("limits all-driver settlements by date but shows one driver's in full",async()=>{
  renderWorkspace();await openTab("Settlements");
  const picker=await screen.findByLabelText("Approved from");
  await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_list_locked_settlements",{p_org_id:"org-1",p_driver_profile_id:null,p_from:londonDate(new Date(Date.now()-28*86400000))}));
  fireEvent.change(within(picker.closest("section")!).getAllByLabelText("Driver")[0],{target:{value:driver.id}});
  await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith("driver_pay_list_locked_settlements",{p_org_id:"org-1",p_driver_profile_id:driver.id}));
  expect(screen.queryByLabelText("Approved from")).not.toBeInTheDocument();
 });
});
describe("jobs that run past midnight",()=>{
 it("shows the collection day beside the delivery day that is paid",async()=>{
  withPayData({driver_pay_list_work_records:[],driver_pay_review_segment_evidence:{...responses.driver_pay_review_segment_evidence as object,collected_on:"2026-12-09"}});
  await openTab("Earnings");change("Job","job-1");change("Segment","segment-1");click("Review current evidence");
  expect(await screen.findByText("Collected 09/12/2026, delivered 10/12/2026. Pay counts on the delivery day.")).toBeInTheDocument();
 });
 it("tells the reviewer when a day's only work was collected the day before",async()=>{
  withPayData({driver_pay_review_aggregate:{fingerprint:"aggregate-hash",overnight_only:true}});
  await openTab("Earnings");await screen.findByText("Daily / retainer entitlement");
  const section=screen.getByText("Daily / retainer entitlement").closest("section")!;
  fireEvent.change(within(section).getByLabelText("Driver"),{target:{value:driver.id}});change("Period start","2026-12-10");click("Review period");
  expect(await screen.findByText(/only work on this day was collected the day before/)).toBeInTheDocument();
 });
 it("shows which agreement pays a day whose jobs were planned under two",async()=>{
  const agreement={currency:"GBP",currency_exponent:2,jobs:1};
  withPayData({driver_pay_review_aggregate:{fingerprint:"aggregate-hash",agreements:[
   {...agreement,version_no:1,starts_on:"2026-11-02",pays_period:false,rates:[{kind:"per_day",unit:"day",rate:"150"}]},
   {...agreement,version_no:2,starts_on:"2026-12-10",pays_period:true,rates:[{kind:"per_day",unit:"day",rate:"160.5"}]}]}});
  await openTab("Earnings");await screen.findByText("Daily / retainer entitlement");
  const section=screen.getByText("Daily / retainer entitlement").closest("section")!;
  fireEvent.change(within(section).getByLabelText("Driver"),{target:{value:driver.id}});change("Period start","2026-12-10");click("Review period");
  expect(await screen.findByText(/planned under 2 agreements\. The day is paid once/)).toBeInTheDocument();
  expect(screen.getAllByRole("listitem").map(x=>x.textContent)).toEqual(expect.arrayContaining(["From 02/11/2026 · £150.00 a day · 1 job","From 10/12/2026 · £160.50 a day · 1 job · Pays this day"]));
 });
});
