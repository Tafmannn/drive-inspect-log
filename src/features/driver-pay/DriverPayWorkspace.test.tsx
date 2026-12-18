import { beforeEach,describe,it,expect,vi } from "vitest";
import { render,screen,fireEvent,waitFor,within } from "@testing-library/react";
import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const mock=vi.hoisted(()=>({
 rpc:vi.fn(),user:{id:"admin",roles:["ADMIN"]},isAdmin:true,isSuperAdmin:false,
 from:vi.fn(),
}));
vi.mock("@/context/AuthContext",()=>({useAuth:()=>({user:mock.user,isAdmin:mock.isAdmin,isSuperAdmin:mock.isSuperAdmin})}));
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:mock.rpc,from:mock.from}}));
import { DriverPayWorkspace } from "./DriverPayWorkspace";
import { formatMinor,londonDate,mileageVariance,readableState,payRpc } from "./workspaceApi";
import { useAction } from "./usePayAction";
import { ActionFeedback,ActionButton } from "./components/PayShared";

const driver={id:"driver-1",name:"Sam Driver",active:true};
const second={id:"driver-2",name:"Jamie Driver",active:false};
const segment={id:"segment-1",segment_no:1,planned_miles:"100.25",pickup_address:"Leeds",delivery_address:"York",driver_profile_id:"driver-1",agreement_version_id:"version"};
const job={id:"job-1",run_id:"run-1",reference:"AX-123",vehicle_reg:"XY01 ABC",job_date:"2026-12-10",status:"delivery_complete",driver_profile_id:driver.id,planned_miles:"100.25",planned_source:"locked_segments",odometer_miles:"500",segment_count:1,segments:[segment],direct_earnings:[{currency:"GBP",currency_exponent:2,gross_minor:"6015"}],logged_expenses:[{currency:"GBP",amount:"12.34"}]};
const unplanned={...job,id:"job-2",reference:"AX-456",run_id:"run-2",status:"assigned",segment_count:0,segments:[],planned_source:"operational_route_only",odometer_miles:null,direct_earnings:[],logged_expenses:[]};
const earning={id:"earning-1",driver_profile_id:driver.id,event_kind:"segment",period_start:"2026-12-10",period_end:"2026-12-10",eligibility:"payable",currency:"GBP",currency_exponent:2,gross_minor:"6015"};
const work={id:"work-1",job_id:job.id,segment_id:segment.id,driver_profile_id:driver.id,work_date:"2026-12-10",evidence_fingerprint:"hash",review_state:"pending",source_state:"current"};
const expense={id:"expense-1",job_id:job.id,driver_profile_id:driver.id,date:"2026-12-10",category:"Fuel",currency:"GBP",amount:"12.34",funded_by:"driver_personal",receipt_count:1,segment_ids:[segment.id],state:"pending_review"};
const snapshot={fingerprint:"draft-hash",cutoff:"2026-12-01",period:{starts_on:"2026-12-07",ends_before:"2026-12-14",cycle:"weekly"},items:[{...earning,kind:"earning",source_id:earning.id,source_date:earning.period_start,carried_forward:false}],exceptions:[{kind:"expense",source_id:"expense-2",exception:"expense_approval_required"}],totals:[earning]};
const draft={id:"draft-1",revision:1,created_at:"2026-12-15",latest:true,period:{...snapshot.period,driver_profile_id:driver.id},snapshot};
const responses:Record<string,unknown>={
 driver_pay_workspace_drivers:[driver,second],driver_pay_workspace_jobs:[job,unplanned],driver_pay_workspace_cutoffs:[{driver_profile_id:driver.id,starts_on:"2026-12-01"}],
 driver_pay_list_work_records:[work],driver_pay_list_earnings:[earning],
 driver_pay_review_segment_evidence:{fingerprint:"hash",event:"segment",planned_miles:100.25,work_date:"2026-12-10",driver_profile_id:driver.id},
 driver_pay_record_segment_work:work,driver_pay_approve_segment_evidence:{ok:true},driver_pay_review_aggregate:{fingerprint:"aggregate-hash"},driver_pay_approve_aggregate:{ok:true},
 driver_pay_approve_adjustment:{ok:true},driver_pay_plan_job_segments:[segment],driver_pay_rebind_segment:{ok:true},
 driver_pay_list_expense_reviews:[expense,{...expense,id:"expense-2",state:"not_reimbursable",funded_by:"company_card",segment_ids:[]}],driver_pay_review_expense:{...earning,fingerprint:"expense-hash",expense_date:"2026-12-10",category:"Fuel",receipts:[{id:"r1"}],gross_minor:"1234"},driver_pay_approve_expense:{ok:true},
 driver_pay_list_settlement_drafts:[draft],driver_pay_review_settlement_draft:snapshot,driver_pay_prepare_settlement_draft:draft,driver_pay_set_pilot_cutoff:{ok:true},
 driver_pay_list_agreement_versions:[{id:"version",version_no:1,effective_from:"2026-12-01T00:00:00Z",settlement_cycle:"weekly",currency:"GBP",verified_reference:"Signed fixture",rules:{components:[{kind:"per_mile",rate:"0.60"}]}}],driver_pay_activate_agreement_version:{ok:true},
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
function renderWorkspace(){
 const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:1000}}});
 return render(<MemoryRouter><QueryClientProvider client={client}><DriverPayWorkspace/></QueryClientProvider></MemoryRouter>);
}
async function openTab(name:string){await screen.findByText("AX-123");fireEvent.click(screen.getByRole("button",{name}));}
function change(label:string,value:string){fireEvent.change(screen.getByLabelText(label,{exact:true}),{target:{value}});}
function click(name:string){fireEvent.click(screen.getByRole("button",{name}));}
async function called(name:string){await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith(name,expect.objectContaining({p_org_id:"org-1"})));}
beforeEach(()=>{vi.clearAllMocks();mock.isAdmin=true;mock.isSuperAdmin=false;mock.user={id:"admin",roles:["ADMIN"]};setupClient();});

describe("driver pay workspace",()=>{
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
  const reference=screen.getAllByLabelText("Evidence / agreement reference")[0],reasons=screen.getAllByLabelText("Reason");
  fireEvent.change(reference,{target:{value:"Signed evidence"}});fireEvent.change(reasons[0],{target:{value:"Checked photographs"}});
  click("Record reviewed work");await called("driver_pay_record_segment_work");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_record_segment_work",expect.objectContaining({p_evidence_fingerprint:"hash",p_approved_facts:{approved_hours:"4.5",bank_holiday:false}}));
  change("Evidence approval reason","Evidence ratified");click("Approve earning");await called("driver_pay_approve_segment_evidence");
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
  click("Approve entitlement");await called("driver_pay_approve_aggregate");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_aggregate",expect.objectContaining({p_day_fraction:null,p_source_fingerprint:"aggregate-hash"}));
 });
 it("shows nonreimbursable expenses and requires explicit review before approving",async()=>{
  renderWorkspace();await openTab("Expenses");await screen.findByText("company card");
  click("Review");click("Review eligibility");await screen.findByText("Reimbursement £12.34");
  change("Reason","Paid personally");change("Evidence / agreement reference","Receipt R1");
  click("Approve reimbursement");await called("driver_pay_approve_expense");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_approve_expense",expect.objectContaining({p_fingerprint:"expense-hash",p_expense_id:expense.id}));
 });
 it("previews a settlement with exceptions, saves a revision and inspects history without paying",async()=>{
  renderWorkspace();await openTab("Settlements");await screen.findByText("Cutoff: 2026-12-01");
  const section=screen.getByText("Prepare settlement draft").closest("section")!;
  fireEvent.change(within(section).getByLabelText("Driver"),{target:{value:driver.id}});
  change("Period start","2026-12-07");click("Review draft");await screen.findByText("Draft source set reviewed.");
  expect(screen.getByText("Review exceptions (1)")).toBeInTheDocument();change("Reason","Reviewed draft");click("Save draft revision");await called("driver_pay_prepare_settlement_draft");
  click("Inspect snapshot");expect(screen.getByText(/Saved revision 1/)).toBeInTheDocument();
  click("Payment History");expect(screen.getByText(/reserved for Batch 02/)).toBeInTheDocument();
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
 it("supports graduated bands and scoped terms",async()=>{
  renderWorkspace();await openTab("Agreements");change("Driver",driver.id);await screen.findByText("Signed fixture");
  change("Unit","graduated_miles");change("Up to miles","50");
  const rates=screen.getAllByLabelText("Rate per mile");fireEvent.change(rates[0],{target:{value:"0.80"}});fireEvent.change(rates[1],{target:{value:"0.55"}});
  change("Evidence / agreement reference","Banded signed agreement");change("Reason","New rates");
  fireEvent.click(screen.getByLabelText(/I have verified the signed agreement/));click("Activate verified agreement");await called("driver_pay_activate_agreement_version");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_activate_agreement_version",expect.objectContaining({p_rules:expect.objectContaining({components:[{kind:"per_mile",unit:"graduated_miles",bands:[{up_to:"50",rate:"0.80"},{up_to:null,rate:"0.55"}]}]})}));
 });
 it("activates structured verified agreement with selected expense category",async()=>{
  renderWorkspace();await openTab("Agreements");change("Driver",driver.id);await screen.findByText("Signed fixture");
  change("Exact rate","0.60");change("Evidence / agreement reference","Signed new version");change("Reason","Future agreement");
  fireEvent.click(screen.getByLabelText("Fuel"));fireEvent.click(screen.getByLabelText(/I have verified the signed agreement/));
  click("Activate verified agreement");await called("driver_pay_activate_agreement_version");
  expect(mock.rpc).toHaveBeenCalledWith("driver_pay_activate_agreement_version",expect.objectContaining({p_rules:expect.objectContaining({expense_policy:{allowed_categories:["Fuel"],receipt_required:true},components:[{kind:"per_mile",unit:"mile",rate:"0.60"}]})}));
 });
 it("requires super admin to explicitly choose organisation and exposes a cutoff form",async()=>{
  mock.isSuperAdmin=true;renderWorkspace();await screen.findByText("Select an organisation to access its driver pay workspace.");
  expect(mock.rpc).not.toHaveBeenCalled();change("Organisation","org-1");await screen.findByText("AX-123");click("Settlements");
  fireEvent.click(await screen.findByText("Configure a future pilot cutoff (super admin)"));
  const details=screen.getByText("Configure a future pilot cutoff (super admin)").closest("details")!;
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
