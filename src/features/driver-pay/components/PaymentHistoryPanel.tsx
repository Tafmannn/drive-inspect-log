import {HistoricalPayments,HistoryAlert} from "./HistoricalPayments";
import { PaidOutsideList } from "./PaidOutside";
import { ukDate } from "@/lib/formatDisplay";
import { moneyTotals } from "../financeFormat";
import { PaySummary } from "./PaySummary";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAction } from "../usePayAction";
import { driverName, formatMinor, londonDate, monthStart, payRpc, type AdvanceReversalReview, type Driver, type LockedSettlement, type Payment } from "../workspaceApi";
import { downloadFinanceCsv, moneyAmount, parseMoneyInput, settlementLabel } from "../financeFormat";
import { ActionButton, ActionFeedback, Cell, DriverSelect, Empty, Field, LoadState, Notice, ReasonFields, Status, Table } from "./PayShared";
import { Confirm, CurrencyFields } from "./SettlementLedger";
type Props={org:string;drivers:Driver[];refresh:()=>void};

function paymentAllocations(values:Record<string,string>,settlements:LockedSettlement[],exponent:number) {
 const entries:{settlement_id:string;amount_minor:string}[]=[];
 for(const s of settlements) {
  const value=values[s.id]?.trim();
  if(!value)continue;
  const minor=parseMoneyInput(value,exponent);
  if(!minor||BigInt(minor)>BigInt(s.due_minor))return null;
  entries.push({settlement_id:s.id,amount_minor:minor});
 }
 return entries;
}
function AllocationFields({settlements,amounts,update}:{settlements:LockedSettlement[];amounts:Record<string,string>;update:(id:string,value:string)=>void}) {
 if(!settlements.length)return <Empty>No eligible outstanding settlements for this driver and currency. An explicitly confirmed advance can still be recorded.</Empty>;
 return <div className="grid gap-2">{settlements.map(s=><div key={s.id} className="grid sm:grid-cols-2 gap-2 items-center border rounded-md p-3"><div className="text-sm"><span className="font-medium">{settlementLabel(s)}</span><span className="block text-muted-foreground">Outstanding {moneyAmount(s,s.due_minor)}</span></div><Field label={"Allocation · "+s.id.slice(0,8)}><Input inputMode="decimal" placeholder="Leave blank if not allocated" value={amounts[s.id]??""} onChange={e=>update(s.id,e.target.value)}/></Field></div>)}</div>;
}
function ApplyCredits({org,driver,currency,exponent,reason,done}:{org:string;driver:string;currency:string;exponent:number;reason:string;done:()=>void}) {
 const action=useAction(done),[applied,setApplied]=useState<string|null>(null);
 const args={p_org_id:org,p_driver_profile_id:driver,p_currency:currency,p_currency_exponent:exponent,p_reason:reason};
 const invalid=!/^[A-Z]{3}$/.test(currency)||!reason.trim();
 return <div className="rounded-md border p-3 space-y-2 text-sm">
 <p>Unused correction or negative-period credit must be applied before cash is recorded against a settlement. Advances normally offset later settlements; apply them now only if that is what was agreed. Uses the reason entered below.</p>
 <ActionButton busy={action.busy} disabled={invalid} onClick={()=>void action.run(JSON.stringify(args),async id=>{setApplied(null);const r=await payRpc("driver_pay_apply_available_credits",{...args,p_request_id:id});setApplied(r.applied_minor);},"Available credit applied. No money sent.")}>Apply available credit</ActionButton>
 {applied!==null&&<p>Credit applied: <strong>{moneyAmount({currency,currency_exponent:exponent},applied)}</strong></p>}
 <ActionFeedback action={action}/>
 </div>;
}
function RecordPayment({org,drivers,refresh}:Props) {
 const [driver,setDriver]=useState(""),[currency,setCurrency]=useState("GBP"),[exponent,setExponent]=useState(2),[amount,setAmount]=useState(""),[paid,setPaid]=useState(londonDate),[reference,setReference]=useState(""),[reason,setReason]=useState("");
 const [values,setValues]=useState<Record<string,string>>({}),[confirmCredit,setConfirmCredit]=useState(false),[confirmSimilar,setConfirmSimilar]=useState(false),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh);
 const query=useQuery({queryKey:["driver-pay",org,"payment-obligations",driver],enabled:!!driver,queryFn:()=>payRpc("driver_pay_list_locked_settlements",{p_org_id:org,p_driver_profile_id:driver})});
 const settlements=(query.data??[]).filter(s=>!s.has_hold&&s.currency===currency&&s.currency_exponent===exponent&&BigInt(s.due_minor)>0n);
 const allocations=paymentAllocations(values,settlements,exponent),minor=parseMoneyInput(amount,exponent);
 const allocated=allocations?.reduce((sum,a)=>sum+BigInt(a.amount_minor),0n)??0n;
 const credit=minor?BigInt(minor)-allocated:0n;
 const args={p_org_id:org,p_driver_profile_id:driver,p_currency:currency,p_currency_exponent:exponent,p_amount_minor:minor??"",p_paid_on:paid,p_bank_reference:reference,p_allocations:allocations??[],p_confirm_credit:confirmCredit,p_confirm_similar:confirmSimilar,p_reason:reason};
 const invalid=!driver||!/^[A-Z]{3}$/.test(currency)||(currency==="GBP"&&exponent!==2)||!minor||!allocations||credit<0n||!paid||!reference.trim()||!reason.trim()||!confirmed||(credit>0n&&!confirmCredit)||query.isLoading||!!query.error;
 function changeScope<T>(setter:(value:T)=>void,value:T){setter(value);setValues({});setConfirmed(false);setConfirmCredit(false);setConfirmSimilar(false);}
 return <ControlSection title="Record an external bank transfer" description="Record only transfers already completed outside Axentra. This action cannot send money.">
 <div className="space-y-3">
 <DriverSelect drivers={drivers} value={driver} onChange={v=>changeScope(setDriver,v)}/>
 <CurrencyFields currency={currency} exponent={exponent} setCurrency={v=>changeScope(setCurrency,v)} setExponent={v=>changeScope(setExponent,v)}/>
 <div className="grid sm:grid-cols-2 gap-3"><Field label="Payment date"><Input type="date" max={londonDate()} value={paid} onChange={e=>{setPaid(e.target.value);setConfirmed(false);}}/></Field><Field label="Bank transfer total (major units)"><Input inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setConfirmed(false);setConfirmCredit(false);}}/></Field></div>
 <Field label="Unique bank transaction reference"><Input maxLength={200} value={reference} onChange={e=>{setReference(e.target.value);setConfirmed(false);}}/></Field>
 <LoadState loading={!!driver&&query.isLoading} error={query.error}/>
 {driver&&<ApplyCredits org={org} driver={driver} currency={currency} exponent={exponent} reason={reason} done={()=>{setValues({});setConfirmed(false);void query.refetch();refresh();}}/>}
 {driver&&<AllocationFields settlements={settlements} amounts={values} update={(id,value)=>{setValues(old=>({...old,[id]:value}));setConfirmCredit(false);setConfirmed(false);}}/>}
 {minor&&allocations&&<div className="rounded-md border bg-muted/30 p-3 text-sm"><p>Allocated: <strong>{moneyAmount({currency,currency_exponent:exponent},allocated.toString())}</strong></p><p>Unallocated advance / excess: <strong>{moneyAmount({currency,currency_exponent:exponent},credit.toString())}</strong></p></div>}
 {credit>0n&&<Confirm checked={confirmCredit} change={setConfirmCredit}>Record the unallocated amount as an advance to offset later approved settlements.</Confirm>}
 <Confirm checked={confirmSimilar} change={setConfirmSimilar}>If a similar same-day transfer exists, I have verified this is a separate bank transaction. Exact references are still blocked.</Confirm>
 <ReasonFields reason={reason} setReason={setReason}/><Confirm checked={confirmed} change={setConfirmed}>I verified the actual bank movement and allocation.</Confirm>
 <ActionButton busy={action.busy} disabled={invalid} onClick={()=>void action.run(JSON.stringify(args),async id=>{await payRpc("driver_pay_record_payment",{...args,p_request_id:id});setConfirmed(false);},"External transfer recorded. No money sent.")}>Record payment</ActionButton><ActionFeedback action={action}/>
 </div></ControlSection>;
}
function ConsumedAdvanceReview({org,payment,date,reference,reason,refresh}:{org:string;payment:Payment;date:string;reference:string;reason:string;refresh:()=>void}) {
 const [preview,setPreview]=useState<AdvanceReversalReview|null>(null),[confirmedFor,setConfirmedFor]=useState("");
 const review=useAction(),action=useAction(refresh),scope={p_org_id:org,p_payment_id:payment.id,p_reversed_on:date};
 const confirmationKey=JSON.stringify([scope,reference,reason,preview?.fingerprint]);
 const confirmed=confirmedFor===confirmationKey;
 return <details className="mt-3 space-y-2 border rounded-md p-3"><summary className="font-medium cursor-pointer">Review consumed advance reversal</summary>
 <p className="text-sm text-muted-foreground">If an advance has already been applied to settlements, review the exact allocations to reopen. Corrected or held balances remain blocked.</p>
 <ActionButton busy={review.busy} disabled={!date} onClick={()=>void review.run(JSON.stringify(scope),async()=>{setPreview(null);setConfirmedFor("");setPreview(await payRpc("driver_pay_review_advance_reversal",scope));},"Advance reversal reviewed.")}>Review advance reversal</ActionButton><ActionFeedback action={review}/>
 {preview&&<div className="space-y-2"><p className="text-sm">Cash reopened: {moneyAmount(preview,preview.cash_reopened_minor)} · Credits reopened: {moneyAmount(preview,preview.credit_reopened_minor)} · Unused credit cancelled: {moneyAmount(preview,preview.unused_credit_cancelled_minor)}</p>
 <Table headers={["Settlement","Due before","Due after","Review"]}>{preview.impacts.map(i=><tr key={i.settlement_id}><Cell>{i.settlement_id.slice(0,8)}</Cell><Cell>{moneyAmount(preview,i.due_before_minor)}</Cell><Cell>{moneyAmount(preview,i.due_after_minor)}</Cell><Cell>{i.blocked?"Blocked":"Reviewed"}</Cell></tr>)}</Table>
 {preview.blocked&&<Notice error>Reconciliation blocked. A corrected, held, inconsistent or later allocation requires separate review.</Notice>}
 <Confirm checked={confirmed} change={value=>setConfirmedFor(value?confirmationKey:"")}>I verified the actual bank reversal and the reopened balances shown above.</Confirm>
 <ActionButton busy={action.busy} disabled={preview.blocked||!confirmed||!reference.trim()||!reason.trim()} onClick={()=>void action.run(JSON.stringify([scope,reference,reason,preview.fingerprint]),id=>payRpc("driver_pay_approve_advance_reversal",{...scope,p_bank_reference:reference,p_reason:reason,p_fingerprint:preview.fingerprint,p_request_id:id}),"Reviewed bank reversal recorded; no money moved.")}>Approve reviewed advance reversal</ActionButton><ActionFeedback action={action}/></div>}
 </details>;
}
function ReversalForm({org,payment,refresh}:{org:string;payment:Payment;refresh:()=>void}) {
 const [date,setDate]=useState(londonDate),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh),args={p_org_id:org,p_payment_id:payment.id,p_reversed_on:date,p_bank_reference:reference,p_reason:reason};
 if(payment.reversal)return <p className="text-sm">Bank reversal recorded on {ukDate(payment.reversal.reversed_on)}.</p>;
 return <div className="mt-3 space-y-3 border rounded-md p-3"><h3 className="font-medium">Record a verified bank reversal</h3><p className="text-sm text-muted-foreground">This preserves the original transfer and reopens its allocations. A consumed advance requires a reviewed reversal below; subsequent corrections remain blocked.</p>
 <Field label="Reversal date"><Input type="date" min={payment.paid_on} max={londonDate()} value={date} onChange={e=>{setDate(e.target.value);setConfirmed(false);}}/></Field><Field label="Unique reversal bank reference"><Input value={reference} onChange={e=>setReference(e.target.value)} maxLength={200}/></Field>
 <ReasonFields reason={reason} setReason={setReason}/><Confirm checked={confirmed} change={setConfirmed}>I verified the actual bank reversal.</Confirm>
 <ActionButton busy={action.busy} disabled={!date||!reference.trim()||!reason.trim()||!confirmed} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_reverse_payment",{...args,p_request_id:id}),"Bank reversal recorded; original retained.")}>Record reversal</ActionButton><ActionFeedback action={action}/>
 {BigInt(payment.advance_minor)>0n&&<ConsumedAdvanceReview key={date} org={org} payment={payment} date={date} reference={reference} reason={reason} refresh={refresh}/>}
 </div>;
}
function CashHistory({org,drivers,refresh}:Props) {
 const [driver,setDriver]=useState(""),[from,setFrom]=useState(()=>monthStart(londonDate())),[to,setTo]=useState(londonDate),[selected,setSelected]=useState("");
 const query=useQuery({queryKey:["driver-pay",org,"payments",driver],queryFn:()=>payRpc("driver_pay_list_payments",{p_org_id:org,p_driver_profile_id:driver||null})});
 const payments=(query.data??[]).filter(p=>p.paid_on>=from&&p.paid_on<=to);
 const chosen=payments.find(p=>p.id===selected);
 const exportRows=()=>downloadFinanceCsv("driver-payment-history.csv",[["Driver","Payment date","Bank reference","Currency","Exponent","Amount minor","Advance minor","Reversed on"],...payments.map(p=>[driverName(drivers,p.driver_profile_id),p.paid_on,p.bank_reference,p.currency,p.currency_exponent,p.amount_minor,p.advance_minor,p.reversal?.reversed_on??""])]);
 return <ControlSection title="Payment history" description="Filter by actual cash date. This internal report includes bank references and driver names.">
 {query.data&&from&&to&&from<=to&&<PaySummary kind="payments" label="Bank transfers recorded" value={moneyTotals(payments.filter(p=>!p.reversal).map(p=>({...p,gross_minor:p.amount_minor})))}>
   Selected payment dates · Reversed transfers excluded
 </PaySummary>}
 <div className="grid sm:grid-cols-3 gap-3"><DriverSelect drivers={drivers} value={driver} onChange={v=>{setDriver(v);setSelected("");}} all/><Field label="Payment date from"><Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></Field><Field label="Payment date to"><Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></Field></div>
 <LoadState loading={query.isLoading} error={query.error}/>
 {payments.length>0?<><Button variant="outline" className="my-3" onClick={exportRows}>Export payment history CSV</Button><Table headers={["Driver","Cash date","Reference","Total","Advance","Status","Review"]}>{payments.map(p=><tr key={p.id}><Cell>{driverName(drivers,p.driver_profile_id)}</Cell><Cell>{ukDate(p.paid_on)}</Cell><Cell>{p.bank_reference}</Cell><Cell>{formatMinor(p)}</Cell><Cell>{moneyAmount(p,p.advance_minor)}</Cell><Cell><Status value={p.reversal?"reversed":"recorded"}/></Cell><Cell><Button size="sm" variant="outline" onClick={()=>setSelected(p.id)}>Inspect transfer</Button></Cell></tr>)}</Table></>:!query.isLoading&&!query.error&&<Empty>No payments in this filter.</Empty>}
 {chosen&&<div className="mt-3"><Table headers={["Settlement reference","Allocated amount"]}>{chosen.allocations.map(a=><tr key={a.settlement_id}><Cell>{a.settlement_id}</Cell><Cell>{moneyAmount(chosen,a.amount_minor)}</Cell></tr>)}</Table><ReversalForm key={chosen.id} org={org} payment={chosen} refresh={refresh}/></div>}
 </ControlSection>;
}
function CreditHistory({org,drivers}:Props) {
 const query=useQuery({queryKey:["driver-pay",org,"credits"],queryFn:()=>payRpc("driver_pay_list_credits",{p_org_id:org,p_driver_profile_id:null})});
 return <ControlSection title="Advances and balancing credits"><LoadState loading={query.isLoading} error={query.error}/>
 {query.data?.length?<Table headers={["Driver","Origin","Original credit","Available to offset"]}>{query.data.map(c=><tr key={c.id}><Cell>{driverName(drivers,c.driver_profile_id)}</Cell><Cell><Status value={c.source_kind}/></Cell><Cell>{formatMinor(c)}</Cell><Cell>{moneyAmount(c,c.remaining_minor)}</Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No recorded credits.</Empty>}
 </ControlSection>;
}
export function PaymentHistoryPanel(props:Props) {return <div className="space-y-4"><HistoryAlert org={props.org} drivers={props.drivers}/><HistoricalPayments key={props.org} {...props}/><CashHistory {...props}/><PaidOutsideList {...props}/><RecordPayment {...props}/><CreditHistory {...props}/></div>;}
