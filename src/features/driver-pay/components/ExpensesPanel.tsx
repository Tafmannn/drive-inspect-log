import { useAction } from "../usePayAction";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { formatMinor,payRpc,type Driver,type Expense,type ExpenseReview } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,LoadState,ReasonFields,selectClass,Status,Table } from "./PayShared";
import { driverName } from "../workspaceApi";

function ExpenseApproval({org,expense,refresh}:{org:string;expense:Expense;refresh:()=>void}) {
 const [segment,setSegment]=useState(expense.segment_ids.length===1?expense.segment_ids[0]:"");
 const [review,setReview]=useState<ExpenseReview|null>(null),[reference,setReference]=useState(""),[reason,setReason]=useState("");
 const action=useAction(refresh),reading=useAction();
 const args={p_org_id:org,p_expense_id:expense.id,p_segment_id:segment};
 return <ControlSection title={`Review ${expense.category} · ${expense.currency} ${expense.amount}`} description="Reimbursement only for the recorded claimant's personally funded expense. Verify receipt and payment evidence outside the financial ledger.">
 <div className="space-y-3"><Link className="text-sm text-primary hover:underline" to={`/jobs/${expense.job_id}?from=/control/driver-pay`}>Open job and receipt evidence</Link>
 <Field label="Verified financial segment"><select className={selectClass} value={segment} onChange={e=>{setReview(null);setSegment(e.target.value);}}><option value="">Select segment</option>{expense.segment_ids.map(id=><option value={id} key={id}>Linked segment · {id.slice(0,8)}</option>)}</select></Field>
 <ActionButton busy={reading.busy} disabled={!segment} onClick={()=>void reading.run(JSON.stringify(args),async()=>{setReview(null);setReview(await payRpc("driver_pay_review_expense",args));},"Expense eligibility and receipt references reviewed.")}>Review eligibility</ActionButton><ActionFeedback action={reading}/>
 {review&&<div className="space-y-3 rounded-md border p-3"><div className="flex flex-wrap justify-between gap-2"><strong>Reimbursement {formatMinor(review)}</strong><span className="text-sm text-muted-foreground">{review.receipts.length} receipt reference(s)</span></div><ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <ActionButton busy={action.busy} disabled={!reason.trim()||!reference.trim()} onClick={()=>void action.run(JSON.stringify([args,review.fingerprint,reason,reference]),id=>payRpc("driver_pay_approve_expense",{...args,p_fingerprint:review.fingerprint,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Reimbursement approved. No payment executed.")}>Approve reimbursement</ActionButton><ActionFeedback action={action}/></div>}</div></ControlSection>;
}
export function ExpensesPanel({org,drivers,refresh}:{org:string;drivers:Driver[];refresh:()=>void}) {
 const [driver,setDriver]=useState(""),[selected,setSelected]=useState("");
 const query=useQuery({queryKey:["driver-pay",org,"expenses",driver],queryFn:()=>payRpc("driver_pay_list_expense_reviews",{p_org_id:org,p_driver_profile_id:driver||null})});
 const expense=query.data?.find(e=>e.id===selected);
 return <div className="space-y-4">{expense&&<ExpenseApproval key={expense.id} org={org} expense={expense} refresh={refresh}/>}
 <ControlSection title="Expense reimbursement review" description="Company, customer or third-party funding is not reimbursed to drivers. Unknown funding and unapproved claims require review."><DriverSelect drivers={drivers} value={driver} onChange={v=>{setSelected("");setDriver(v);}} all/><LoadState loading={query.isLoading} error={query.error}/>
 <div className="mt-3">{query.data?.length?<Table headers={["Date","Driver","Category","Amount","Funding","Receipts","State","Review"]}>{query.data.map(e=><tr key={e.id}><Cell>{e.date}</Cell><Cell>{driverName(drivers,e.driver_profile_id)}</Cell><Cell>{e.category}</Cell><Cell>{e.currency} {e.amount}</Cell><Cell>{e.funded_by.replace(/_/g," ")}</Cell><Cell>{e.receipt_count}</Cell><Cell><Status value={e.state}/></Cell><Cell>{e.state==="pending_review"?<Button variant="outline" onClick={()=>setSelected(e.id)} size="sm">Review</Button>:<Link className="text-primary text-sm hover:underline" to={`/jobs/${e.job_id}?from=/control/driver-pay`}>View job</Link>}</Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No expenses.</Empty>}</div></ControlSection></div>;
}
