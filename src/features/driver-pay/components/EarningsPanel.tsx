import { PayJobLink } from "./PayJobLink";
import { WaitingJobsPanel } from "./WaitingJobsPanel";
import { PaidOutsideForm, PaidOutsideList } from "./PaidOutside";
import { UnsignedNote } from "./UnsignedDelivery";
import { Notice } from "./PayShared";
import { ukDate } from "@/lib/formatDisplay";
import { moneyTotals } from "../financeFormat";
import { PaySummary } from "./PaySummary";
import { usePayMemory } from "../usePayMemory";
import { useAction } from "../usePayAction";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import type { Json } from "@/integrations/supabase/types";
import { formatMinor, payRpc, PAY_FACTS, PAY_FLAGS, type Driver, type JobCost, type Evidence, type Work, type Earning, type PeriodAgreement, type ReplacedRetainer } from "../workspaceApi";
import { ActionButton, ActionFeedback, Cell, DriverSelect, Empty, Field, LoadState, ReasonFields, selectClass, Status, Table, TextInput } from "./PayShared";
import { SplitLegCheck } from "./Batch05Controls";
import { PayLines, PostingAmount } from "./PostingAmount";
import { usePostingAmount, withAmount, type PostingInputs } from "../usePostingAmount";
import { factText } from "../financeFormat";
import { readableState, driverName } from "../workspaceApi";

function LegEvidence({org,segment,refresh}:{org:string;segment:string;refresh:()=>void}) {
 const docs=useQuery({queryKey:["driver-pay",org,"leg-docs",segment],queryFn:()=>payRpc("driver_pay_workspace_leg_documents",{p_org_id:org,p_segment_id:segment})});
 const [pickup,setPickup]=useState(""),[delivery,setDelivery]=useState(""),[reference,setReference]=useState(""),[reason,setReason]=useState("");
 const action=useAction(refresh);
 return <div className="rounded-md border p-3 space-y-3"><h3 className="text-sm font-medium">Register signed leg handovers</h3><p className="text-xs text-muted-foreground">Open the operational proof first. Only separate documents captured by this driver can be used.</p>
 <LoadState loading={docs.isLoading} error={docs.error}/>
 <div className="grid sm:grid-cols-2 gap-3">{(["pickup","delivery"] as const).map(stage=><Field key={stage} label={stage==="pickup"?"Pickup document":"Delivery document"}><select className={selectClass} value={stage==="pickup"?pickup:delivery} onChange={e=>(stage==="pickup"?setPickup:setDelivery)(e.target.value)}><option value="">Select document</option>{docs.data?.filter(d=>d.stage===stage&&d.review_status!=="rejected").map(d=><option key={d.id} value={d.id}>{new Date(d.captured_at).toLocaleString("en-GB")} · {d.id.slice(0,8)}</option>)}</select></Field>)}</div>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <ActionButton busy={action.busy} disabled={!pickup||!delivery||!reason.trim()||!reference.trim()} onClick={()=>void action.run(JSON.stringify([pickup,delivery,reference,reason]),id=>payRpc("driver_pay_register_split_evidence",{p_org_id:org,p_segment_id:segment,p_pickup_document_id:pickup,p_delivery_document_id:delivery,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Handover evidence registered.")}>Register handovers</ActionButton><ActionFeedback action={action}/></div>;
}
function RecordReview({org,segment,refresh,jobRef}:Readonly<{jobRef:string;org:string;segment:string;refresh:()=>void}>) {
 const [review,setReview]=useState<Evidence|null>(null),[facts,setFacts]=useState<Record<string,Json>>({}),[reference,setReference]=useState(""),[reason,setReason]=useState("");
 const action=useAction(refresh), reading=useAction();
 const preview=useQuery({
   queryKey:["driver-pay",org,"preview",segment,review?.fingerprint,facts],
   enabled:!!review&&(!review.abort_stage_required||facts.abort_at_collection!==undefined),
   retry:false,
   queryFn:()=>payRpc("driver_pay_preview_segment",{p_org_id:org,p_segment_id:segment,p_evidence_fingerprint:review!.fingerprint,p_approved_facts:facts})
 });
 function setFact(key:string,val:Json|undefined){setFacts(prev=>{const next={...prev};if(val===undefined)delete next[key];else next[key]=val;return next;});}
 async function read(){setReference(v=>v||jobRef);setReview(null);setFacts(({abort_at_collection:_,...rest})=>rest);await reading.run("review",async()=>setReview(await payRpc("driver_pay_review_segment_evidence",{p_org_id:org,p_segment_id:segment})),"Current evidence retrieved.");}
 return <div className="space-y-3"><ActionButton busy={reading.busy} onClick={()=>void read()}>Review current evidence</ActionButton><ActionFeedback action={reading}/>
 {review&&<div className="rounded-md bg-muted/40 p-3 space-y-3"><div className="grid grid-cols-2 sm:grid-cols-3 text-sm gap-3"><div>Work date<br/><strong>{ukDate(review.work_date)}</strong></div><div>Planned miles<br/><strong>{review.planned_miles??"Unknown"}</strong></div><div>Event<br/><strong>{review.event}</strong></div></div>
 {review.unsigned_delivery&&<UnsignedNote value={review.unsigned_delivery}/>}
 {review.collected_on&&<p className="text-sm">Collected {ukDate(review.collected_on)}, delivered {ukDate(review.work_date)}. Pay counts on the delivery day.</p>}
 {preview.isFetching&&<p>Calculating expected earnings…</p>}
 {!preview.isFetching&&preview.isError&&<p role="alert">Estimate unavailable. Check the agreed pay facts before approving.</p>}
 {!preview.isFetching&&!preview.isError&&preview.data?.lines&&<div className="space-y-1 rounded-md border p-3 text-sm">
 <strong>Estimated gross · {formatMinor(preview.data)}</strong>
 <PayLines value={preview.data}/>
 <p>Excludes expense reimbursements. Approval is still required.</p></div>}
 {review.abort_stage_required&&<div className="space-y-1.5"><Field label="Did the driver reach collection before the job was aborted?"><select className={selectClass} value={factText(facts.abort_at_collection)} onChange={e=>setFact("abort_at_collection",e.target.value===""?undefined:e.target.value==="true")}><option value="">Choose an answer</option><option value="true">Yes, pay the abort fee</option><option value="false">No, nothing is paid</option></select></Field><p className="text-xs text-muted-foreground">{review.abort_from_status==="pickup_in_progress"?"Collection had been started in the app when the job was aborted.":"Collection had not been started in the app. The driver may still have been there, so check with them."}</p></div>}
 {review.waiting_free_minutes&&<p className="text-sm text-muted-foreground">Enter the full waiting time as decimal hours, such as 0.75 for 45 minutes. The first {review.waiting_free_minutes} minutes are taken off for you.</p>}
 <details className="rounded-md border bg-background p-3"><summary className="cursor-pointer font-medium text-sm">Additional verified pay facts (if agreed)</summary><div className="grid gap-3 sm:grid-cols-2 mt-3">{PAY_FACTS.map(([key,label])=><TextInput key={key} label={label} inputMode="decimal" value={factText(facts[key])} onChange={v=>setFact(key,v===""?undefined:v)}/>)}{PAY_FLAGS.map(([key,label])=><Field key={key} label={label}><select className={selectClass} value={factText(facts[key])} onChange={e=>setFact(key,e.target.value===""?undefined:e.target.value==="true")}><option value="">Not verified / not applicable</option><option value="true">Yes – verified</option><option value="false">No – verified</option></select></Field>)}</div></details>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <ActionButton busy={action.busy} disabled={!reason.trim()||!reference.trim()||(review.abort_stage_required&&facts.abort_at_collection===undefined)} onClick={()=>void action.run(JSON.stringify([review.fingerprint,facts,reference,reason]),id=>payRpc("driver_pay_record_segment_work",{p_org_id:org,p_segment_id:segment,p_evidence_fingerprint:review.fingerprint,p_approved_facts:facts,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Work recorded as pending; no earning posted.")}>Record reviewed work</ActionButton><ActionFeedback action={action}/></div>}
 </div>;
}
const jobOption=(j:JobCost)=><option key={j.id} value={j.id}>{j.reference} · {ukDate(j.job_date)??"No date"}</option>;
/** `waiting` is every finished job still to review, whatever its date. It is undefined until it loads, or if it can't. */
function WorkReview({org,waiting,dated,refresh}:Readonly<{org:string;waiting?:JobCost[];dated:JobCost[];refresh:()=>void}>) {
 const [picked,setPicked]=usePayMemory<JobCost|undefined>("review-job",undefined),[segmentId,setSegment]=usePayMemory("review-leg","");
 const listed=[...waiting??[],...dated];
 // Recording an older job takes it off both lists: keep it open so its result can be read.
 const job=listed.find(j=>j.id===picked?.id)??picked;
 const others=job&&!listed.includes(job)?[job,...dated]:dated;
 return <ControlSection title="Evidence review"><div className="grid sm:grid-cols-2 gap-3"><Field label="Job"><select className={selectClass} value={job?.id??""} onChange={e=>{setPicked(listed.find(j=>j.id===e.target.value));setSegment("");}}><option value="">Select planned job</option>
  {!!waiting?.length&&<optgroup label="Waiting for review, any date">{waiting.map(jobOption)}</optgroup>}
  {!!others.length&&<optgroup label={waiting?"Other jobs on the dates chosen":"Jobs on the dates chosen"}>{others.map(jobOption)}</optgroup>}
 </select></Field>
 <Field label="Segment"><select className={selectClass} value={segmentId} onChange={e=>setSegment(e.target.value)}><option value="">Select leg</option>{job?.segments.map(s=><option key={s.id} value={s.id}>Leg {s.segment_no} · {s.planned_miles==null?"?":Number(s.planned_miles).toLocaleString("en-GB",{maximumFractionDigits:4})} mi</option>)}</select></Field></div>
 {waiting&&!waiting.length&&<p className="mt-3 text-sm text-muted-foreground">Nothing is waiting for review. A finished job appears here once it's in driver pay.</p>}
 {job&&<PayJobLink className="mt-3 inline-block text-sm text-primary hover:underline" job={job.id}>Open job evidence before approval</PayJobLink>}
 {job&&job.segments.some(s=>s.id===segmentId)&&<div className="space-y-3 mt-3" key={segmentId}>{job&&job.segment_count>1&&<><LegEvidence org={org} segment={segmentId} refresh={refresh}/><SplitLegCheck org={org} jobId={job.id} segmentId={segmentId} refresh={refresh}/></>}<RecordReview jobRef={job.reference} org={org} segment={segmentId} refresh={refresh}/></div>}
 </ControlSection>;
}
function AdditionalEvidence({org,work,refresh}:Readonly<{org:string;work:Work;refresh:()=>void}>) {
 const [reason,setReason]=useState("");
 const action=useAction(refresh);
 const args={p_org_id:org,p_work_record_id:work.id};
 const review=useQuery({queryKey:["driver-pay",org,"additions",work.id],enabled:false,retry:false,
   queryFn:()=>payRpc("driver_pay_review_additions",args)});
 const delta=review.data;
 return <div className="space-y-2">
   <ActionButton busy={review.isFetching} disabled={action.busy} onClick={()=>void review.refetch()}>Check additions</ActionButton>
   <LoadState loading={false} error={review.error}/>
   {delta&&!review.isError&&<><p>Added · {delta.photos} photos, {delta.damage} damage entries, {delta.other} other items</p>
   <PayJobLink job={work.job_id} className="text-primary">Inspect job evidence</PayJobLink>
   <TextInput label="Why does the additional evidence leave pay unchanged?" value={reason} onChange={setReason}/>
   <ActionButton busy={action.busy} disabled={reason.trim().length<5||review.isFetching} onClick={()=>void action.run(JSON.stringify([delta.fingerprint,reason]),id=>payRpc("driver_pay_review_additions",{...args,p_reason:reason,p_request_id:id,p_expected:delta.fingerprint}),"Additional evidence reviewed. No new earning posted.")}>Confirm unchanged pay</ActionButton></>}
   <ActionFeedback action={action}/>
 </div>;
}
function ApproveWork({org,work,refresh}:{org:string;work:Work;refresh:()=>void}) {
 const [reason,setReason]=useState(""),action=useAction(refresh);
 const amount=usePostingAmount(org,{agreement_version_id:work.agreement_version_id,context:work.calculation_context});
 return <div className="min-w-[190px] space-y-2"><PostingAmount amount={amount}/><Input aria-label="Evidence approval reason" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Approval reason"/><ActionButton busy={action.busy} disabled={!reason.trim()||!amount.data} onClick={()=>void action.run(JSON.stringify([work.id,reason]),id=>payRpc("driver_pay_approve_segment_evidence",{p_org_id:org,p_work_record_id:work.id,p_evidence_fingerprint:work.evidence_fingerprint,p_reason:reason,p_request_id:id}),"Evidence approved; earning posted.")}>{withAmount("Approve earning",amount)}</ActionButton><ActionFeedback action={action}/></div>;
}
const PERIOD_RATE: Record<string,string>={per_day:"a day",daily_guarantee:"daily guarantee"};
function PeriodAgreements({list,day}:Readonly<{list:PeriodAgreement[];day:boolean}>) {
 const period=day?"day":"period";
 const money=(a:PeriodAgreement,rate:string)=>Number(rate).toLocaleString("en-GB",{style:"currency",currency:a.currency});
 return <div role="status" className="text-sm space-y-1">
   <p>Jobs in this {period} were planned under {list.length} agreements. The {period} is paid once, on the agreement marked below. Each job keeps its own mileage, job or hourly pay.</p>
   <ul className="list-disc pl-5">{list.map(a=><li key={a.version_no} className={a.pays_period?"font-semibold":undefined}>
     From {ukDate(a.starts_on)} · {a.rates?.map(r=>`${money(a,r.rate)} ${PERIOD_RATE[r.kind]??`a ${r.unit}`}`).join(" + ")??`no ${day?"daily rate":"retainer"}`} · {a.jobs} {a.jobs===1?"job":"jobs"}{a.pays_period&&` · Pays this ${period}`}
   </li>)}</ul>
 </div>;
}
/** The first pay date falls inside this week or month, so only a share of the retainer is due. */
function PartRetainer({proof,unit}:Readonly<{proof:AggregateReview;unit:string}>) {
 const {retainer_days:days,retainer_period_days:all}=proof.context as {retainer_days?:string;retainer_period_days?:string};
 const replaced=(proof.replaces??[]).map(r=>{
  const adjusted=r.adjustments_minor&&r.adjustments_minor!=="0"?` Its adjustments of ${formatMinor({...r,gross_minor:r.adjustments_minor})} won't be either, so add them again if they still apply.`:"";
  return `This replaces the ${formatMinor(r)} approved before the first pay date changed. That amount won't be paid.${adjusted}`;
 }).join(" ");
 return <>
   {days!=null&&proof.period_start&&<output className="block text-sm">This driver's first pay date is {ukDate(proof.period_start)}, so this {unit} pays {days} of its {all} days. Jobs before that date aren't counted.</output>}
   {replaced&&<output className="block text-sm">{replaced}</output>}
 </>;
}
type AggregateReview=PostingInputs&{fingerprint:string;period_start?:string;overnight_only?:boolean;agreements?:PeriodAgreement[];replaces?:ReplacedRetainer[]};
function AggregateApproval({org,drivers,refresh}:{org:string;drivers:Driver[];refresh:()=>void}) {
 const [driver,setDriver]=useState(""),[kind,setKind]=useState("day"),[date,setDate]=useState(""),[fraction,setFraction]=useState("1"),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[proof,setProof]=useState<AggregateReview|null>(null);
 const review=useAction(),action=useAction(refresh);
 const args={p_org_id:org,p_driver_profile_id:driver,p_period_kind:kind,p_period_start:date};
 const reset=(setter:(v:string)=>void)=>(v:string)=>{setter(v);setProof(null);};
 // The server adds the day fraction to the reviewed inputs in the same way when it posts.
 const amount=usePostingAmount(org,proof&&{agreement_version_id:proof.agreement_version_id,context:kind==="day"?{...proof.context,day_fraction:fraction}:proof.context});
 return <ControlSection title="Daily / retainer entitlement" description="Review all approved work in the closed period. The server blocks missing or changed work."><div className="grid sm:grid-cols-3 gap-3"><DriverSelect drivers={drivers} value={driver} onChange={reset(setDriver)}/><Field label="Period kind"><select className={selectClass} value={kind} onChange={e=>reset(setKind)(e.target.value)}><option value="day">Day</option><option value="week">Week (Monday)</option><option value="month">Calendar month</option></select></Field><Field label="Period start"><Input type="date" value={date} onChange={e=>reset(setDate)(e.target.value)}/></Field></div>
 <div className="mt-3 space-y-3"><ActionButton busy={review.busy} disabled={!driver||!date} onClick={()=>void review.run(JSON.stringify(args),async()=>{setProof(null);setProof(await payRpc("driver_pay_review_aggregate",args));},"Source set reviewed.")}>Review period</ActionButton><ActionFeedback action={review}/>
 {proof&&<>{proof.overnight_only&&<output className="block text-sm">The only work on this day was collected the day before and delivered after midnight. Approving adds a separate daily entitlement for this date.</output>}{(proof.agreements?.length??0)>1&&<PeriodAgreements list={proof.agreements!} day={kind==="day"}/>}{kind!=="day"&&<PartRetainer proof={proof} unit={kind}/>}{kind==="day"&&<TextInput label="Approved day fraction" inputMode="decimal" value={fraction} onChange={setFraction}/>}<PostingAmount amount={amount}/><ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/><ActionButton busy={action.busy} disabled={!reason.trim()||!reference.trim()||!amount.data} onClick={()=>void action.run(JSON.stringify([args,proof.fingerprint,fraction,reference,reason]),id=>payRpc("driver_pay_approve_aggregate",{...args,p_source_fingerprint:proof.fingerprint,p_day_fraction:kind==="day"?fraction:null,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Aggregate earning posted.")}>{withAmount("Approve entitlement",amount)}</ActionButton><ActionFeedback action={action}/></>}</div></ControlSection>;
}
/** Pay approved here before anyone said it had already been handed over. */
function MarkPaid({org,earning,segment,refresh}:Readonly<{org:string;earning:Earning;segment:string;refresh:()=>void}>) {
 return <details className="space-y-2"><summary className="cursor-pointer text-primary text-sm">Already paid</summary><p className="text-left text-sm">Use this only if the driver has had this pay in full. It keeps the job out of settlements.</p>
 <PaidOutsideForm org={org} driver={earning.driver_profile_id} items={[{segment}]} label="Mark as already paid" onDone={refresh}/></details>;
}
function Adjustment({org,earning,refresh}:{org:string;earning:Earning;refresh:()=>void}) {
 const [amount,setAmount]=useState(""),[reference,setReference]=useState(""),[reason,setReason]=useState(""),action=useAction(refresh);
 return <details className="space-y-2"><summary className="cursor-pointer text-primary text-sm">Adjustment</summary>{earning.paid_outside&&<p className="text-left text-sm">This job is already paid, so an adjustment changes its recorded cost only. It won't go into a settlement.</p>}<TextInput label="Signed adjustment" inputMode="decimal" value={amount} onChange={setAmount}/><ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/><ActionButton busy={action.busy} disabled={!amount||!reason.trim()||!reference.trim()} onClick={()=>void action.run(JSON.stringify([earning.id,amount,reference,reason]),id=>payRpc("driver_pay_approve_adjustment",{p_org_id:org,p_earning_id:earning.id,p_amount:amount,p_review_reference:reference,p_reason:reason,p_request_id:id}),"Linked adjustment posted.")}>Approve adjustment</ActionButton><ActionFeedback action={action}/></details>;
}
/** Held for a reason the reader has to act on somewhere else, so the row says where. */
const EXPLAINED=new Set(["held:DRIVER_PAY_SETTLED_BEFORE_REOPEN","held:DRIVER_PAY_RETAINER_START_CHANGED"]);
/** What can be done with a ledger row, or why nothing can. */
function EarningAction({org,earning:e,refresh}:Readonly<{org:string;earning:Earning;refresh:()=>void}>) {
 if(e.eligibility==="payable"&&e.event_kind!=="adjustment")return <>{e.segment_id&&!e.paid_outside&&<MarkPaid org={org} earning={e} segment={e.segment_id} refresh={refresh}/>}<Adjustment org={org} earning={e} refresh={refresh}/></>;
 if(e.segment_id&&e.eligibility==="held:DRIVER_PAY_PAID_BEFORE_REOPEN")return <MarkPaid org={org} earning={e} segment={e.segment_id} refresh={refresh}/>;
 return <>{EXPLAINED.has(e.eligibility)?readableState(e.eligibility.slice("held:".length)):"—"}</>;
}
/** An earning stays payable in itself once settled, so say where it has got to. */
function ledgerState(e:Earning) {
 if(e.paid_outside)return "already_paid";
 if(e.eligibility!=="payable"||e.to_settle!==false)return e.eligibility;
 return e.settled?"settled":"before_first_pay_date";
}
export function EarningsPanel({org,drivers,jobs,range,refresh,isSuperAdmin=false}:{org:string;drivers:Driver[];jobs:JobCost[];range?:{from:string;to:string};refresh:()=>void;isSuperAdmin?:boolean}) {
 const [driver,setDriver]=usePayMemory("driver","");
 const args={p_org_id:org,p_driver_profile_id:driver||null,...(range&&{p_from:range.from,p_to:range.to})};
 const work=useQuery({queryKey:["driver-pay",org,"work",driver,range?.from,range?.to],queryFn:()=>payRpc("driver_pay_list_work_records",args)});
 const earnings=useQuery({queryKey:["driver-pay",org,"earnings",driver,range?.from,range?.to],queryFn:()=>payRpc("driver_pay_list_earnings",args)});
 const toReview=useQuery({queryKey:["driver-pay",org,"to-review"],queryFn:()=>payRpc("driver_pay_jobs_to_review",{p_org_id:org})});
 const waiting=toReview.data;
 const dated=jobs.filter(j=>j.segments.length>0&&!waiting?.some(w=>w.id===j.id));
 function workAction(w:Work) {
   return w.review_state==="pending"&&w.source_state==="current"?<ApproveWork org={org} work={w} refresh={refresh}/>:"—";
 }
 // The list is the selected dates plus all pay still to settle, so only the latter can be counted as payable.
 const payable=earnings.data?.filter(e=>e.eligibility==="payable"&&!e.paid_outside&&e.to_settle!==false);
 const outside=useQuery({queryKey:["driver-pay",org,"paid-outside"],queryFn:()=>payRpc("driver_pay_list_paid_outside",{p_org_id:org})});
 const settledOutside=outside.data?.length;
 return <div className="space-y-4">
 {payable&&<PaySummary kind="earnings" label="Payable earnings" value={moneyTotals(payable)}>
   {payable.length} payable · not yet settled, any date{!!settledOutside&&` · ${settledOutside} already-paid records (all dates), excluded`}
 </PaySummary>}
 {toReview.isError&&!waiting&&<Notice error>Finished jobs waiting for pay couldn't be loaded. Refresh to try again, or choose a job's date at the top of this page and use Evidence review.</Notice>}
 {/* Only the server knows which jobs are finished and unpaid, so nothing stands in for its list. */}
 <LoadState loading={toReview.isLoading} error={null}/>
 {waiting&&<WaitingJobsPanel key={org} org={org} drivers={drivers} jobs={waiting} refresh={refresh} isSuperAdmin={isSuperAdmin}/>}
 <PaidOutsideList org={org} drivers={drivers} refresh={refresh}/>
 <WorkReview org={org} waiting={waiting} dated={dated} refresh={refresh}/>
 <AggregateApproval org={org} drivers={drivers} refresh={refresh}/>
 <ControlSection title="Pending and approved work" description={range&&"Approved work in the selected dates. Work waiting for approval is always listed."}><DriverSelect drivers={drivers} value={driver} onChange={setDriver} all/><LoadState loading={work.isLoading} error={work.error}/><div className="mt-3">{work.data?.length?<Table headers={["Job","Driver","Date","Review","Source","Action"]}>{work.data.map(w=><tr key={w.id}><Cell><PayJobLink job={w.job_id}>{w.job_reference||jobs.find(j=>j.id===w.job_id)?.reference||"Open job"}</PayJobLink></Cell><Cell>{driverName(drivers,w.driver_profile_id)}</Cell><Cell>{ukDate(w.work_date)}</Cell><Cell><Status value={w.review_state}/></Cell><Cell><Status value={w.source_state}/></Cell><Cell>{w.review_state==="approved"&&w.source_state==="held:DRIVER_PAY_EVIDENCE_CHANGED"?<AdditionalEvidence org={org} work={w} refresh={refresh}/>:workAction(w)}</Cell></tr>)}</Table>:!work.isLoading&&!work.error&&<Empty>No recorded work.</Empty>}</div></ControlSection>
 <ControlSection title="Earnings ledger" description={range&&"Earnings in the selected dates. Pay not yet settled is always listed."}><LoadState loading={earnings.isLoading} error={earnings.error}/>{earnings.data?.length?<Table headers={["Job","Driver","Period","Type","Gross","Eligibility","Action"]}>{earnings.data.map(e=><tr key={e.id}><Cell>{e.job_reference??"—"}</Cell><Cell>{driverName(drivers,e.driver_profile_id)}</Cell><Cell>{ukDate(e.period_start)}{e.period_end!==e.period_start&&" – "+ukDate(e.period_end)}</Cell><Cell>{e.event_kind}</Cell><Cell>{formatMinor(e)}</Cell><Cell><Status value={ledgerState(e)}/></Cell><Cell><EarningAction org={org} earning={e} refresh={refresh}/></Cell></tr>)}</Table>:!earnings.isLoading&&!earnings.error&&<Empty>No earnings.</Empty>}</ControlSection>
 </div>;
}
