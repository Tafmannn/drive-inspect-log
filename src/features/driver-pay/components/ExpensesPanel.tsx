import { useSourceJobs } from "../useSourceJobs";
import { PayJobLink } from "./PayJobLink";
import { ukDate } from "@/lib/formatDisplay";
import { RecordFilter, RecordToggle } from "./RecordTools";
import { PaySummary } from "./PaySummary";
import { usePayMemory } from "../usePayMemory";
import { useAction } from "../usePayAction";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { formatMinor,payRpc,type Driver,type Expense,type ExpenseReview } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,LoadState,ReasonFields,selectClass,Status,Table,TextInput } from "./PayShared";
import { driverName } from "../workspaceApi";

export function FundingReview({expense,org,drivers,refresh}:Readonly<{expense:Expense;org:string;drivers:Driver[];refresh:()=>void}>) {
 const [payer,setPayer]=useState(""), [driver,setDriver]=useState(expense.driver_profile_id??""),[reason,setReason]=useState("");
 const action=useAction(refresh);
 const args={p_org_id:org,p_expense_id:expense.id,p_expected:expense.review_key??"",p_funded_by:payer,p_driver_profile_id:payer==="driver_personal"?driver:null,p_reason:reason};
 return <div className="space-y-3">
   <PayJobLink job={expense.job_id} className="text-primary">Check {expense.job_reference??"job"} and receipt</PayJobLink>
   <Field label="Verified payer"><select className={selectClass} value={payer} onChange={e=>setPayer(e.target.value)}>
     <option value="">Choose after checking the receipt</option><option value="driver_personal">Driver personally</option><option value="company_card">Company card</option><option value="company_account">Company account</option><option value="customer">Customer</option><option value="third_party">Third party</option>
   </select></Field>
   {payer==="driver_personal"&&<DriverSelect drivers={drivers} value={driver} onChange={setDriver}/>}
   <TextInput label="How did you verify the payer and job?" value={reason} onChange={setReason}/>
   <p className="text-sm">Confirming records the payer for the current job run. Driver reimbursement needs separate approval.</p>
   <ActionButton busy={action.busy} disabled={!expense.review_key||!payer||reason.trim().length<5||(payer==="driver_personal"&&!driver)} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_confirm_funding",{...args,p_request_id:id}),"Payer recorded.")}>Confirm payer</ActionButton>
   <div className="space-y-1"><Button type="button" variant="outline" disabled>Review eligibility</Button>
   <p className="text-sm text-muted-foreground">Eligibility review opens after personal payment is confirmed and a pay plan is linked.</p></div>
   <ActionFeedback action={action}/>
 </div>;
}
export function ExpenseApproval({org,expense,refresh}:{org:string;expense:Expense;refresh:()=>void}) {
 const lookup=useSourceJobs(org,expense.segment_ids.map(source_id=>({kind:"segment",source_id})));
 const [segment,setSegment]=useState(expense.segment_ids.length===1?expense.segment_ids[0]:"");
 const [review,setReview]=useState<ExpenseReview|null>(null),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[agreed,setAgreed]=useState("");
 const action=useAction(refresh),reading=useAction();
 const args={p_org_id:org,p_expense_id:expense.id,p_segment_id:segment};
 return <ControlSection title={`Review ${expense.category} · ${expense.currency} ${expense.amount}`} description="Reimbursement only for the recorded claimant's personally funded expense. Verify receipt and payment evidence outside the financial ledger.">
 <div className="space-y-3"><PayJobLink className="text-sm text-primary hover:underline" job={expense.job_id}>Open job and receipt evidence</PayJobLink>
 <Field label="Verified financial segment"><select className={selectClass} value={segment} onChange={e=>{setReview(null);setSegment(e.target.value);}}><option value="">Select segment</option>{expense.segment_ids.map((id,index)=>{
   const leg=lookup({kind:"segment",source_id:id});
   return <option value={id} key={id}>{expense.job_reference || leg?.job_reference || "Job number unavailable"} · {leg?.segment_no ? "Segment "+leg.segment_no : "Linked option "+(index+1)}</option>;
 })}</select></Field>
 <ActionButton busy={reading.busy} disabled={!segment} onClick={()=>void reading.run(JSON.stringify(args),async()=>{setReview(null);setReview(await payRpc("driver_pay_review_expense",args));},"Expense eligibility and receipt references reviewed.")}>Review eligibility</ActionButton><ActionFeedback action={reading}/>
 {review&&<div className="space-y-3 rounded-md border p-3"><div className="flex flex-wrap justify-between gap-2"><strong>Reimbursement {formatMinor(review)}</strong><span className="text-sm text-muted-foreground">{review.receipts.length} receipt reference(s)</span></div>
 {review.repaid_percent&&review.claimed_minor&&<p className="text-sm">The agreement repays {review.repaid_percent}% of the {formatMinor({...review,gross_minor:review.claimed_minor})} claimed.</p>}
 {review.prior_approval_required&&<TextInput label="Who agreed this before the driver paid, and when?" value={agreed} onChange={setAgreed}/>}<ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <ActionButton busy={action.busy} disabled={!reason.trim()||!reference.trim()||(review.prior_approval_required&&!agreed.trim())} onClick={()=>void action.run(JSON.stringify([args,review.fingerprint,reason,reference,agreed]),id=>payRpc("driver_pay_approve_expense",{...args,p_fingerprint:review.fingerprint,p_review_reference:reference,p_reason:reason,p_request_id:id,...(agreed.trim()?{p_prior_approval:agreed.trim()}:{})}),"Reimbursement approved. No payment executed.")}>Approve reimbursement</ActionButton><ActionFeedback action={action}/></div>}</div></ControlSection>;
}
export function ExpensesPanel({org,drivers,refresh}:{org:string;drivers:Driver[];refresh:()=>void}) {
 const [driver,setDriver]=usePayMemory("driver",""),[selected,setSelected]=usePayMemory("claim","");
 const query=useQuery({queryKey:["driver-pay",org,"expenses",driver],queryFn:()=>payRpc("driver_pay_list_expense_reviews",{p_org_id:org,p_driver_profile_id:driver||null})});
 const expense=query.data?.find(e=>e.id===selected);
 const [filter,setFilter]=usePayMemory("filter","All");
 const needsReview=(e:Expense)=>e.funded_by==="unknown"||e.state==="pending_review";
 const visible=query.data?.filter(e=>filter==="All"||(filter==="To review")===needsReview(e));
 const pending=query.data?.filter(needsReview);
 return <div className="space-y-4">
 {pending&&<PaySummary kind="expenses" label="Claims awaiting review" value={pending.length}>
   Without receipts: {pending.filter(e=>!e.receipt_count).length}
 </PaySummary>}
 {expense&&<div id="pay-expense">{expense.funded_by==="unknown"?<FundingReview key={expense.id} org={org} expense={expense} drivers={drivers} refresh={refresh}/>:expense.state==="pending_review"&&<ExpenseApproval key={expense.id} org={org} expense={expense} refresh={refresh}/>}</div>}
 <ControlSection title="Expense reimbursement review" description="Company, customer or third-party funding is not reimbursed to drivers. Unknown funding and unapproved claims require review."><DriverSelect drivers={drivers} value={driver} onChange={v=>{setSelected("");setDriver(v);}} all/><LoadState loading={query.isLoading} error={query.error}/>
 <RecordFilter options={["All","To review","Other"]} value={filter} change={f=>{setSelected("");setFilter(f);}}/>
 <div className="mt-3">{visible?.length?<Table headers={["Date","Driver","Category","Amount","Funding","Receipts","State","Review"]}>{visible.map(e=><tr key={e.id}><Cell>{ukDate(e.date)}</Cell><Cell>{driverName(drivers,e.driver_profile_id)}</Cell><Cell>{e.job_reference} {e.category}</Cell><Cell>{e.currency} {e.amount}</Cell><Cell secondary>{e.funded_by.replace(/_/g," ")}</Cell><Cell>{e.receipt_count || <span className="pay-state blocked">No receipt</span>}</Cell><Cell><Status value={e.state}/></Cell><Cell>{needsReview(e)?<Button variant="outline" onClick={()=>{setSelected(e.id);requestAnimationFrame(()=>document.getElementById("pay-expense")?.scrollIntoView?.({block:"start"}));}} size="sm">Review</Button>:<PayJobLink className="text-primary text-sm hover:underline" job={e.job_id}>View job</PayJobLink>}</Cell><RecordToggle label="Funding details"/></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No matching expenses.</Empty>}</div></ControlSection></div>;
}
