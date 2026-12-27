import { ukDate } from "@/lib/formatDisplay";
import { moneyTotals } from "../financeFormat";
import { PaySummary } from "./PaySummary";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { useAction } from "../usePayAction";
import { driverName, formatMinor, londonDate, payRpc, readableState, type CorrectionReview, type Draft, type Driver, type LockReview, type LockedSettlement, type Money, type UrgentReview } from "../workspaceApi";
import { moneyAmount, parseMoneyInput, settlementLabel } from "../financeFormat";
import { ActionButton, ActionFeedback, Confirm, Cell, DriverSelect, Empty, Field, LoadState, Notice, ReasonFields, selectClass, Status, Table } from "./PayShared";

import { StatementDeliveryPanel } from "./StatementDeliveryPanel";
import { VerifiedEarningCorrection } from "./VerifiedEarningCorrection";
import { CorrectionHistory, PartialCorrectionForm } from "./Batch05Controls";

type Props = { org:string; drivers:Driver[]; refresh:()=>void };
export { Confirm } from "./PayShared";
export function CurrencyFields({currency,exponent,setCurrency,setExponent}:{currency:string;exponent:number;setCurrency:(v:string)=>void;setExponent:(v:number)=>void}) {
 return <div className="grid grid-cols-2 gap-3"><Field label="Currency code"><Input maxLength={3} value={currency} onChange={e=>setCurrency(e.target.value.toUpperCase())}/></Field><Field label="Decimal places"><select className={selectClass} value={exponent} onChange={e=>setExponent(Number(e.target.value))}>{[0,1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></Field></div>;
}
export function MoneySummary({value,offset,children}:{value:Money;offset:string;children?:React.ReactNode}) {
 const due=(BigInt(value.gross_minor)>0n?BigInt(value.gross_minor):0n)-BigInt(offset);
 return <div className="grid sm:grid-cols-3 gap-2 rounded-md border bg-muted/30 p-3 text-sm">
 <div><span className="text-muted-foreground">Original gross</span><p className="text-lg font-semibold tabular-nums">{formatMinor(value)}</p></div>
 <div><span className="text-muted-foreground">Credit offset</span><p className="text-lg font-semibold tabular-nums">{moneyAmount(value,offset)}</p></div>
 <div><span className="text-muted-foreground">Outstanding after offset</span><p className="text-lg font-semibold tabular-nums">{moneyAmount(value,due.toString())}</p></div>{children}
 </div>;
}
export function OpeningBalances({org,drivers,refresh,isSuperAdmin}:Props&{isSuperAdmin:boolean}) {
 const query=useQuery({queryKey:["driver-pay",org,"openings"],queryFn:()=>payRpc("driver_pay_list_opening_balances",{p_org_id:org,p_driver_profile_id:null})});
 return <ControlSection title="Verified opening balances" description="A super admin must explicitly confirm a balance (including zero) for each pilot driver and currency. No historical jobs are imported.">
 <LoadState loading={query.isLoading} error={query.error}/>
 {query.data?.length? <Table headers={["Driver","Cutoff","Opening balance","Verified reference"]}>{query.data.map(b=><tr key={b.id}><Cell>{driverName(drivers,b.driver_profile_id)}</Cell><Cell>{ukDate(b.cutoff)}</Cell><Cell>{moneyAmount(b,b.signed_minor)}</Cell><Cell>{b.reference}</Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No verified balances.</Empty>}
 {isSuperAdmin&&<OpeningForm org={org} drivers={drivers} refresh={refresh}/>}
 </ControlSection>;
}
function OpeningForm({org,drivers,refresh}:Props) {
 const [driver,setDriver]=useState(""),[currency,setCurrency]=useState("GBP"),[exponent,setExponent]=useState(2),[amount,setAmount]=useState(""),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh),minor=parseMoneyInput(amount,exponent,true);
 const args={p_org_id:org,p_driver_profile_id:driver,p_currency:currency,p_currency_exponent:exponent,p_signed_minor:minor??"",p_reference:reference,p_reason:reason};
 return <details className="mt-3 rounded-md border p-3 space-y-3"><summary className="cursor-pointer font-medium">Verify opening balance</summary>
 <DriverSelect drivers={drivers} value={driver} onChange={setDriver}/><CurrencyFields currency={currency} exponent={exponent} setCurrency={setCurrency} setExponent={setExponent}/>
 <Field label="Signed opening balance (major units)"><Input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></Field>
 <p className="text-sm text-muted-foreground">Positive: owed to driver. Negative: verified advance owed back to company. Zero: no balance.</p>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/><Confirm checked={confirmed} change={setConfirmed}>I have independently checked this balance and cutoff.</Confirm>
 <ActionButton busy={action.busy} disabled={!driver||minor===null||!reference.trim()||!reason.trim()||!confirmed} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_verify_opening_balance",{...args,p_request_id:id}),"Opening balance verified.")}>Verify balance</ActionButton><ActionFeedback action={action}/>
 </details>;
}
export function LockDraftForm({org,draft,refresh}:{org:string;draft:Draft;refresh:()=>void}) {
 const [preview,setPreview]=useState<LockReview|null>(null),[reason,setReason]=useState(""),[ack,setAck]=useState(false),[confirmed,setConfirmed]=useState(false);
 const review=useAction(),action=useAction(refresh),scope={p_org_id:org,p_draft_id:draft.id};
 return <div className="mt-4 border-t pt-4 space-y-3">
 <ActionButton busy={review.busy} onClick={()=>void review.run(draft.id,async()=>{setPreview(null);setConfirmed(false);setAck(false);setPreview(await payRpc("driver_pay_review_settlement_lock",scope));},"Current draft and credits reviewed.")}>Review for approval</ActionButton><ActionFeedback action={review}/>
 {preview&&<><MoneySummary value={preview.total} offset={preview.credit.offset_minor}/>
 {preview.snapshot.exceptions.length>0&&<Confirm checked={ack} change={setAck}>Defer the unapproved expenses listed in this snapshot to later review.</Confirm>}
 <ReasonFields reason={reason} setReason={setReason}/><Confirm checked={confirmed} change={setConfirmed}>Approve and lock this exact revision. No bank transfer will be made.</Confirm>
 <ActionButton busy={action.busy} disabled={!reason.trim()||!confirmed||(preview.snapshot.exceptions.length>0&&!ack)} onClick={()=>void action.run(JSON.stringify([scope,preview.fingerprint,ack,reason]),id=>payRpc("driver_pay_approve_settlement",{...scope,p_fingerprint:preview.fingerprint,p_acknowledge_expenses:ack,p_reason:reason,p_request_id:id}),"Settlement approved and locked. No bank transfer.")}>Approve and lock settlement</ActionButton><ActionFeedback action={action}/></>}
 </div>;
}
function UrgentForm({org,drivers,refresh}:Props) {
 const [driver,setDriver]=useState(""),[approval,setApproval]=useState(""),[preview,setPreview]=useState<UrgentReview|null>(null),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const query=useQuery({queryKey:["driver-pay",org,"urgent-expenses",driver],enabled:!!driver,queryFn:()=>payRpc("driver_pay_list_expense_reviews",{p_org_id:org,p_driver_profile_id:driver})});
 const review=useAction(),action=useAction(refresh),scope={p_org_id:org,p_approval_id:approval};
 return <details className="rounded-md border p-3 space-y-3"><summary className="cursor-pointer font-medium">Approve standalone urgent reimbursement</summary>
 <p className="text-sm text-muted-foreground">Use only for an already approved personal expense. It is removed from future settlement drafts without paying it twice.</p>
 <DriverSelect drivers={drivers} value={driver} onChange={v=>{setDriver(v);setApproval("");setPreview(null);}}/>
 <LoadState loading={!!driver&&query.isLoading} error={query.error}/>
 <Field label="Approved expense"><select className={selectClass} value={approval} onChange={e=>{setApproval(e.target.value);setPreview(null);setConfirmed(false);}}><option value="">Select reimbursement</option>{query.data?.filter(e=>e.approval?.eligibility==="payable").map(e=><option key={e.id} value={e.approval?.id}>{ukDate(e.date)} · {e.category} · {e.approval&&formatMinor(e.approval)}</option>)}</select></Field>
 <ActionButton busy={review.busy} disabled={!approval} onClick={()=>void review.run(approval,async()=>{setPreview(null);setConfirmed(false);setPreview(await payRpc("driver_pay_review_urgent_reimbursement",scope));},"Urgent reimbursement reviewed.")}>Review urgent reimbursement</ActionButton><ActionFeedback action={review}/>
 {preview&&<><MoneySummary value={preview.item} offset={preview.credit.offset_minor}/><ReasonFields reason={reason} setReason={setReason}/><Confirm checked={confirmed} change={setConfirmed}>Approve a standalone obligation, not a transfer.</Confirm>
 <ActionButton busy={action.busy} disabled={!confirmed||!reason.trim()} onClick={()=>void action.run(JSON.stringify([scope,preview.fingerprint,reason]),id=>payRpc("driver_pay_approve_urgent_reimbursement",{...scope,p_fingerprint:preview.fingerprint,p_reason:reason,p_request_id:id}),"Urgent reimbursement locked.")}>Approve urgent reimbursement</ActionButton><ActionFeedback action={action}/></>}
 </details>;
}
function CorrectionForm({org,settlement,refresh}:{org:string;settlement:LockedSettlement;refresh:()=>void}) {
 const [line,setLine]=useState(""),[preview,setPreview]=useState<CorrectionReview|null>(null),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const review=useAction(),action=useAction(refresh),scope={p_org_id:org,p_line_id:line};
 return <details className="rounded-md border p-3 space-y-3"><summary className="cursor-pointer font-medium">Reverse a locked source</summary>
 <p className="text-sm text-muted-foreground">Correct an invalid original item with an append-only balancing entry. A previously paid amount becomes a future credit; the original remains visible.</p>
 <Field label="Original settlement item"><select className={selectClass} value={line} onChange={e=>{setLine(e.target.value);setPreview(null);setConfirmed(false);}}><option value="">Select item</option>{settlement.lines.filter(l=>l.state!=="corrected"&&l.source_kind!=="correction").map(l=><option key={l.id} value={l.id}>{ukDate(l.source_date??"—")} · {l.event_kind??l.source_kind} · {moneyAmount(settlement,l.gross_minor)} · {readableState(l.state)}</option>)}</select></Field>
 <ActionButton busy={review.busy} disabled={!line} onClick={()=>void review.run(line,async()=>{setPreview(null);setConfirmed(false);setPreview(await payRpc("driver_pay_review_correction",scope));},"Balancing entry reviewed.")}>Review reversal</ActionButton><ActionFeedback action={review}/>
 {preview&&<><div className="grid sm:grid-cols-3 gap-2 text-sm border rounded-md p-3"><div>Balancing amount <strong className="block">{formatMinor(preview)}</strong></div><div>Reduction of unpaid balance <strong className="block">{moneyAmount(preview,preview.reduction_minor)}</strong></div><div>Carried credit <strong className="block">{moneyAmount(preview,preview.credit_minor)}</strong></div><div>Additional payable <strong className="block">{moneyAmount(preview,preview.additional_payable_minor)}</strong></div></div>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/><Confirm checked={confirmed} change={setConfirmed}>I verified that the original item needs full reversal.</Confirm>
 <ActionButton busy={action.busy} disabled={!confirmed||!reference.trim()||!reason.trim()} onClick={()=>void action.run(JSON.stringify([scope,preview.fingerprint,reference,reason]),id=>payRpc("driver_pay_approve_correction",{...scope,p_fingerprint:preview.fingerprint,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Correction recorded; history retained.")}>Approve balancing entry</ActionButton><ActionFeedback action={action}/></>}
 </details>;
}
function StatementControl({org,settlement,refresh}:{org:string;settlement:LockedSettlement;refresh:()=>void}) {
 const action=useAction(refresh),download=useAction(),[issueNo,setIssueNo]=useState(0);
 const history=useQuery({queryKey:["driver-pay",org,"statement-history",settlement.id],queryFn:()=>payRpc("driver_pay_list_statements",{p_org_id:org,p_settlement_id:settlement.id})});
 const issue=async(id:string)=>{const statement=await payRpc("driver_pay_issue_statement",{p_org_id:org,p_settlement_id:settlement.id,p_request_id:id});const {downloadStatement}=await import("../statementPdf");downloadStatement(statement);setIssueNo(n=>n+1);};
 return <div className="space-y-2 border rounded-md p-3">
 <ActionButton busy={action.busy} disabled={settlement.has_hold} onClick={()=>void action.run(settlement.id+":"+issueNo,issue,"Private statement generated for download.")}>Download statement PDF</ActionButton><ActionFeedback action={action}/>
 <p className="text-xs text-muted-foreground">Statements exclude mileage and internal review data. Manual delivery uses a separately verified private PDF archive.</p>
 <LoadState loading={history.isLoading} error={history.error}/>{history.data?.map(s=><div key={s.id} className="flex flex-wrap justify-between items-center gap-2 text-sm"><span>Issued {ukDate(s.issued_at.slice(0,10))} · {s.id.slice(0,8)}</span><Button variant="outline" size="sm" disabled={download.busy} onClick={()=>void download.run(s.id,async()=>{const {downloadStatement}=await import("../statementPdf");downloadStatement(s);},"Stored statement downloaded.")}>Download revision</Button></div>)}<ActionFeedback action={download}/>
 </div>;
}
function LockedDetail({org,s,refresh,resolveDay}:{org:string;s:LockedSettlement;refresh:()=>void;resolveDay?:(id:string)=>void}) {
 return <div className="space-y-3 border rounded-md p-3 mt-3">
 {s.has_hold&&<Notice error>Source changed after approval. Review and correct before recording further payments or issuing a statement.</Notice>}
 <div className="grid sm:grid-cols-4 gap-3 text-sm">{[["Original gross",s.gross_minor],["Cash allocated",s.cash_minor],["Credits offset",s.credit_minor],["Outstanding",s.due_minor]].map(([label,amount])=><div key={label}><span className="text-muted-foreground">{label}</span><p className="text-lg font-semibold tabular-nums">{moneyAmount(s,amount)}</p></div>)}</div>
 <Table headers={["Service date","Item","Amount","Current state"]}>{s.lines.map(l=><tr key={l.id}><Cell>{ukDate(l.source_date??"—")}</Cell><Cell>{readableState(l.event_kind??l.source_kind)}</Cell><Cell>{moneyAmount(s,l.gross_minor)}</Cell><Cell><Status value={l.state}/></Cell></tr>)}</Table>
 <CorrectionHistory org={org} settlement={s}/>
 <CorrectionForm key={s.id} org={org} settlement={s} refresh={refresh}/><PartialCorrectionForm key={"partial:"+s.id} org={org} settlement={s} refresh={refresh}/><VerifiedEarningCorrection resolveDay={resolveDay} key={"earning:"+s.id} org={org} settlement={s} refresh={refresh}/><StatementControl org={org} settlement={s} refresh={refresh}/><StatementDeliveryPanel org={org} settlement={s} refresh={refresh}/>
 </div>;
}
export function LockedSettlements({org,drivers,refresh,resolveDay}:Props & {resolveDay?:(id:string)=>void}) {
 const [driver,setDriver]=useState(""),[selected,setSelected]=useState("");
 const [from,setFrom]=useState(()=>londonDate(new Date(Date.now()-28*86400000)));
 // One driver's list is short, so it is never cut by date.
 const since=!driver&&from?{p_from:from}:{};
 const query=useQuery({queryKey:["driver-pay",org,"locked",driver,since.p_from],queryFn:()=>payRpc("driver_pay_list_locked_settlements",{p_org_id:org,p_driver_profile_id:driver||null,...since})});
 const chosen=query.data?.find(s=>s.id===selected);
 return <ControlSection title="Approved and locked settlements" description="Original obligations remain immutable. Cash and credits are tracked separately.">
 {query.data&&<PaySummary kind="settlements" label="Remaining to pay" value={moneyTotals(query.data.map(s=>({...s,gross_minor:s.due_minor})))}>
   Locked settlements · Includes held balances
 </PaySummary>}
 <div className="mt-3 grid gap-3 sm:grid-cols-2"><DriverSelect drivers={drivers} value={driver} onChange={v=>{setDriver(v);setSelected("");}} all/>
 {!driver&&<Field label="Approved from"><Input type="date" value={from} onChange={e=>{setFrom(e.target.value);setSelected("");}}/></Field>}</div>
 {!driver&&!!from&&<p className="mt-2 text-xs text-muted-foreground">Anything still owed is listed whatever its date. Choose a driver to see all of theirs.</p>}
 <LoadState loading={query.isLoading} error={query.error}/>
 {query.data?.length?<Table headers={["Driver","Period / type","Gross","Outstanding","Status","Review"]}>{query.data.map(s=><tr key={s.id}><Cell>{driverName(drivers,s.driver_profile_id)}</Cell><Cell>{settlementLabel(s)}</Cell><Cell>{formatMinor(s)}</Cell><Cell>{moneyAmount(s,s.due_minor)}</Cell><Cell><Status value={s.has_hold?"held:source_changed":s.payment_status}/></Cell><Cell><Button size="sm" variant="outline" onClick={()=>setSelected(s.id)}>Inspect locked settlement</Button></Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No approved settlements.</Empty>}
 <UrgentForm org={org} drivers={drivers} refresh={refresh}/>
 {chosen&&<LockedDetail resolveDay={resolveDay} key={chosen.id} org={org} s={chosen} refresh={refresh}/>}
 </ControlSection>;
}
