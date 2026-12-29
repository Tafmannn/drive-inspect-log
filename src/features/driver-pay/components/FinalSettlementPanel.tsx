import { useSourceJobs } from "../useSourceJobs";
import { ukDate } from "@/lib/formatDisplay";
import { PaySummary } from "./PaySummary";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { driverName,formatMinor,londonDate,payRpc,type Driver,type FinalReview } from "../workspaceApi";
import { moneyAmount } from "../financeFormat";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,LoadState,Notice,ReasonFields,Status,Table } from "./PayShared";
import { Confirm,MoneySummary } from "./SettlementLedger";

type Props={org:string;drivers:Driver[];refresh:()=>void};
function Preview({org,review}:Readonly<{org:string;review:FinalReview}>) {
 const lookup=useSourceJobs(org,review.exceptions.filter(e=>e.kind!=="settlement"));
 return <div className="space-y-3">
 {review.totals.map(t=><MoneySummary key={t.currency+":"+t.currency_exponent} value={t} offset={review.credit?.offset_minor??"0"}/>)}
 {!review.items.length&&<Empty>No additional eligible obligations. Existing balances are still shown below.</Empty>}
 {!!review.items.length&&<Table headers={["Service date","Source","Gross"]}>{review.items.map(x=><tr key={x.kind+x.source_id}><Cell>{ukDate(x.source_date)}</Cell><Cell>{x.event_kind}</Cell><Cell>{formatMinor(x)}</Cell></tr>)}</Table>}
 {!!review.prior_balances.length&&<Table headers={["Currency","Prior outstanding","Available credit","Reconciliation difference"]}>{review.prior_balances.map(b=><tr key={b.currency+":"+b.currency_exponent}><Cell>{b.currency}</Cell><Cell>{moneyAmount(b,b.outstanding_minor)}</Cell><Cell>{moneyAmount(b,b.available_credit_minor)}</Cell><Cell>{moneyAmount(b,b.difference_minor)}</Cell></tr>)}</Table>}
 {review.exceptions.length>0&&<Notice error>Final approval is blocked. Resolve every exception and review again.</Notice>}
 {review.exceptions.map((e,i)=><div key={e.kind+e.source_id+i} className="flex flex-wrap gap-2 items-center text-sm"><Status value={e.exception}/><span>{e.kind==="settlement" ? "Settlement" : lookup(e)?.job_reference || "Job reference unavailable"}</span></div>)}
 {review.totals.length>1&&<Notice error>Multiple currencies require separate finance review.</Notice>}
 </div>;
}
function FinalForm({org,drivers,refresh}:Props) {
 const [driver,setDriver]=useState(""),[last,setLast]=useState(""),[preview,setPreview]=useState<FinalReview|null>(null),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const review=useAction(),action=useAction(refresh),scope={p_org_id:org,p_driver_profile_id:driver,p_last_service_date:last};
 const reset=()=>{setPreview(null);setConfirmed(false);};
 const blocked=preview!==null&&(preview.exceptions.length>0||preview.totals.length>1||preview.prior_balances.some(b=>b.difference_minor!=="0"));
 return <div className="space-y-3">
 <DriverSelect drivers={drivers} value={driver} onChange={v=>{setDriver(v);reset();}}/>
 <Field label="Verified last service date"><Input type="date" value={last} max={londonDate()} onChange={e=>{setLast(e.target.value);reset();}}/></Field>
 <ActionButton busy={review.busy} disabled={!driver||!last||last>=londonDate()} onClick={()=>void review.run(JSON.stringify(scope),async()=>{reset();setPreview(await payRpc("driver_pay_review_final_settlement",scope));},"Final reconciliation reviewed.")}>Review final settlement</ActionButton><ActionFeedback action={review}/>
 {preview&&<><Preview org={org} review={preview}/><ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/><Confirm checked={confirmed} change={setConfirmed}>Verify the leaving date and current reconciliation. Existing unpaid balances and credits remain in the ledger. No payment is sent.</Confirm>
 <ActionButton busy={action.busy} disabled={blocked||!confirmed||!reference.trim()||!reason.trim()} onClick={()=>void action.run(JSON.stringify([scope,preview.fingerprint,reference,reason]),id=>payRpc("driver_pay_approve_final_settlement",{...scope,p_fingerprint:preview.fingerprint,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Final review approved. Any new obligation is locked; record external payment separately.")}>Approve final reconciliation</ActionButton><ActionFeedback action={action}/></>}
 </div>;
}
export function FinalSettlementPanel({org,drivers,refresh}:Props) {
 const history=useQuery({queryKey:["driver-pay",org,"final-reviews"],queryFn:()=>payRpc("driver_pay_list_final_reviews",{p_org_id:org})});
 return <ControlSection title="Leaver / final settlement" description="Review approved unallocated earnings and reimbursements through a closed last service date, even before the regular cycle ends. Pause automatic drafts first. This does not deactivate the driver or automatically pay or collect a balance.">
 {history.data&&<PaySummary kind="final" label="Final reconciliations" value={history.data.length}>Check earnings, expenses and prior balances before approval.</PaySummary>}
 <FinalForm org={org} drivers={drivers} refresh={refresh}/>
 <LoadState loading={history.isLoading} error={history.error}/>
 {history.data?.length?<Table headers={["Driver","Last service date","Approved","Additional obligation"]}>{history.data.map(f=><tr key={f.id}><Cell>{driverName(drivers,f.driver_profile_id)}</Cell><Cell>{ukDate(f.last_service_date)}</Cell><Cell>{ukDate(f.approved_at.slice(0,10))}</Cell><Cell>{f.settlement_id?"Locked":"None"}</Cell></tr>)}</Table>:!history.isLoading&&!history.error&&<Empty>No final reconciliations.</Empty>}
 </ControlSection>;
}
