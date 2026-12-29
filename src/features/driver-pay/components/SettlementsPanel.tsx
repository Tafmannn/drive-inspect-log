import { useSourceJobs } from "../useSourceJobs";
import {HistoryAlert} from "./HistoricalPayments";
import { ukDate } from "@/lib/formatDisplay";
import { LockDraftForm, LockedSettlements, OpeningBalances } from "./SettlementLedger";
import { useAction } from "../usePayAction";
import { BulkDrafts } from "./BulkDrafts";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatMinor,londonDate,payRpc,type Cutoff,type Driver,type DraftSnapshot } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,LoadState,ReasonFields,selectClass,Status,Table } from "./PayShared";
import { driverName } from "../workspaceApi";

function DraftPreview({org,snapshot}:Readonly<{org:string;snapshot:DraftSnapshot}>) {
 const lookup=useSourceJobs(org,[...snapshot.exceptions,...(snapshot.reconciliation??[])]);
 return <div className="space-y-3">
 <div className="grid sm:grid-cols-3 gap-2">{snapshot.totals.map(m=><div className="rounded-md bg-muted/60 border p-3" key={m.currency+":"+m.currency_exponent}><div className="text-xs text-muted-foreground">Draft gross · {m.currency}</div><div className="text-xl font-semibold tabular-nums">{formatMinor(m)}</div></div>)}</div>
 {!snapshot.totals.length&&<Empty>No eligible monetary items; total is not inferred.</Empty>}
 {snapshot.items.length>0&&<Table headers={["Source date","Type","Amount","Timing"]}>{snapshot.items.map(i=><tr key={i.kind+i.source_id}><Cell>{ukDate(i.source_date)}</Cell><Cell>{i.event_kind}</Cell><Cell>{formatMinor(i)}</Cell><Cell>{i.carried_forward?"Carried forward":"Current period"}</Cell></tr>)}</Table>}
 {Boolean(snapshot.reconciliation?.length)&&<div className="rounded-md border p-3 space-y-2"><strong className="text-sm">Draft reconciliation (not posted)</strong>{snapshot.reconciliation?.map(r=><div key={r.kind+r.source_id} className="flex justify-between gap-2 text-sm"><span>{r.kind} {lookup(r)?.job_reference || "Job reference unavailable"}</span><span>{formatMinor(r)} · removed from draft</span></div>)}</div>}
 {snapshot.exceptions.length>0&&<div className="rounded-md border border-warning/30 bg-warning-soft p-3 space-y-2"><strong className="text-sm">Review exceptions ({snapshot.exceptions.length})</strong>{snapshot.exceptions.map((x,i)=><div key={x.kind+x.source_id+i} className="flex gap-2 flex-wrap items-center text-sm"><Status value={x.exception}/><span className="font-mono text-xs">{lookup(x)?.job_reference || "Job reference unavailable"}</span></div>)}</div>}
 </div>;
}
function CutoffForm({org,drivers,refresh,cutoffs}:Readonly<{cutoffs:Cutoff[];org:string;drivers:Driver[];refresh:()=>void}>) {
 const [driver,setDriver]=useState(""),[date,setDate]=useState(londonDate()),[reason,setReason]=useState(""),[reference,setReference]=useState("");
 const existing=cutoffs.find(c=>c.driver_profile_id===driver);
 const [confirmed,setConfirmed]=useState("");
 const decision=JSON.stringify([driver,date,existing?.request_id,reason,reference]);
 const action=useAction(refresh);
 return <details className="rounded-md border p-3 space-y-3"><summary className="cursor-pointer text-sm font-medium">Set the first pay date (super admin)</summary>
 <p className="text-xs text-muted-foreground">Settlements include work done from this date, which can be up to a year ago. Work before it is never settled here, so choose the first day you have not already paid for, or the day a new driver started. If it falls part-way through a retainer's week or month, the driver gets a share of the retainer for the days from it. Corrections are available only before any balance, settlement or automation has been set up.</p>
 <div className="grid sm:grid-cols-2 gap-3"><DriverSelect drivers={drivers} value={driver} onChange={id=>{setDriver(id);setDate(cutoffs.find(c=>c.driver_profile_id===id)?.starts_on??londonDate());setReference("");setReason("");setConfirmed("");}}/><Field label="First eligible service date"><Input type="date" min={londonDate(new Date(Date.now()-365*86400000))} value={date} onChange={e=>setDate(e.target.value)}/></Field></div>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 {existing&&<div className="space-y-2 text-sm"><p>Saved first service date · {ukDate(existing.starts_on)}</p>
 {existing.starts_on!==date&&date&&<label className="flex items-start gap-2"><input type="checkbox" checked={confirmed===decision} onChange={e=>setConfirmed(e.target.checked?decision:"")}/>I checked external payments for the work {date<existing.starts_on?"becoming eligible":"being excluded"} from {ukDate(date<existing.starts_on?date:existing.starts_on)} up to but excluding {ukDate(date<existing.starts_on?existing.starts_on:date)}. This changes settlement eligibility only.</label>}</div>}
 <ActionButton busy={action.busy} disabled={!driver||!date||!reason.trim()||!reference.trim()||!!existing&&(!existing.request_id||existing.starts_on===date||confirmed!==decision||reference.trim().length<3||reason.trim().length<5)} onClick={()=>void action.run(decision,id=>existing?.request_id?payRpc("driver_pay_amend_unused_cutoff",{p_org_id:org,p_driver_profile_id:driver,p_expected_request:existing.request_id,p_starts_on:date,p_verified_reference:reference,p_reason:reason,p_request_id:id}):payRpc("driver_pay_set_pilot_cutoff",{p_org_id:org,p_driver_profile_id:driver,p_starts_on:date,p_verified_reference:reference,p_reason:reason,p_request_id:id}),"Driver cutoff configured; no settlement approved.")}>{existing?"Amend unused cutoff":"Set cutoff"}</ActionButton><ActionFeedback action={action}/></details>;
}
function DraftPrepare({org,drivers,refresh}:{org:string;drivers:Driver[];refresh:()=>void}) {
 const [driver,setDriver]=useState(""),[cycle,setCycle]=useState("weekly"),[start,setStart]=useState(""),[reason,setReason]=useState(""),[snapshot,setSnapshot]=useState<DraftSnapshot|null>(null);
 const review=useAction(),action=useAction(refresh),args={p_org_id:org,p_driver_profile_id:driver,p_cycle:cycle,p_starts_on:start};
 const reset=(setter:(v:string)=>void)=>(v:string)=>{setter(v);setSnapshot(null);};
 return <ControlSection title="Prepare settlement draft" description="Weekly Monday–Sunday or calendar monthly. Dates use Europe/London; only closed periods can be prepared.">
 <div className="grid sm:grid-cols-3 gap-3"><DriverSelect drivers={drivers} value={driver} onChange={reset(setDriver)}/><Field label="Cycle"><select className={selectClass} value={cycle} onChange={e=>reset(setCycle)(e.target.value)}><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field><Field label="Period start"><Input type="date" value={start} onChange={e=>reset(setStart)(e.target.value)}/></Field></div>
 <div className="mt-3 space-y-3"><ActionButton busy={review.busy} disabled={!driver||!start} onClick={()=>void review.run(JSON.stringify(args),async()=>{setSnapshot(null);setSnapshot(await payRpc("driver_pay_review_settlement_draft",args));},"Draft source set reviewed.")}>Review draft</ActionButton><ActionFeedback action={review}/>
 {snapshot&&<><DraftPreview org={org} snapshot={snapshot}/><ReasonFields reason={reason} setReason={setReason}/><ActionButton busy={action.busy} disabled={!reason.trim()} onClick={()=>void action.run(JSON.stringify([args,snapshot.fingerprint,reason]),id=>payRpc("driver_pay_prepare_settlement_draft",{...args,p_fingerprint:snapshot.fingerprint,p_reason:reason,p_request_id:id}),"Draft snapshot saved. Not approved, locked or paid.")}>Save draft revision</ActionButton><ActionFeedback action={action}/></>}</div>
 </ControlSection>;
}
export function SettlementsPanel({org,drivers,refresh,isSuperAdmin}:{org:string;drivers:Driver[];refresh:()=>void;isSuperAdmin:boolean}) {
 const [driver,setDriver]=useState(""),[selected,setSelected]=useState("");
 const query=useQuery({queryKey:["driver-pay",org,"drafts",driver],queryFn:()=>payRpc("driver_pay_list_settlement_drafts",{p_org_id:org,p_driver_profile_id:driver||null})});
 const openings=useQuery({queryKey:["driver-pay",org,"openings"],queryFn:()=>payRpc("driver_pay_list_opening_balances",{p_org_id:org,p_driver_profile_id:null})});
 const cutoffs=useQuery({queryKey:["driver-pay",org,"cutoffs"],queryFn:()=>payRpc("driver_pay_workspace_cutoffs",{p_org_id:org})});
 const chosen=query.data?.find(d=>d.id===selected);
 const [resolution,setResolution]=useState("");
 async function resolveDay(id:string) {
  setSelected("");
  setResolution("Checking saved settlement drafts…");
  document.getElementById("pay-draft-resolution")?.scrollIntoView?.({block:"center"});
  try {
   const drafts=await payRpc("driver_pay_list_settlement_drafts",{p_org_id:org,p_driver_profile_id:null});
   const matches=drafts.filter(d=>d.latest&&!d.locked_id&&d.snapshot.items.some(item=>item.kind==="earning"&&item.source_id===id));
   if(matches.length!==1){
    setResolution("No unique open revision found. Check the driver and service date in Prepare settlement draft, then review the complete period.");
    return;
   }
   setDriver("");
   setSelected(matches[0].id);
   refresh();
   setResolution("Matching revision selected. Check all items in the snapshot before locking the complete settlement.");
  } catch {
   setResolution("Unable to load the original draft. Refresh the settlement history and try again.");
  }
 }
 return <div className="space-y-4"><HistoryAlert org={org} drivers={drivers}/><LockedSettlements resolveDay={resolveDay} org={org} drivers={drivers} refresh={refresh}/>
 <ControlSection title="Draft history"><DriverSelect drivers={drivers} value={driver} onChange={v=>{setDriver(v);setSelected("");}} all/><LoadState loading={query.isLoading} error={query.error}/>
 <div className="mt-3">{query.data?.length?<Table headers={["Driver","Period","Version","Totals","State","Review"]}>{query.data.map(d=><tr key={d.id}><Cell>{driverName(drivers,d.period.driver_profile_id)}</Cell><Cell>{ukDate(d.period.starts_on)} – {ukDate(d.period.ends_before)} (exclusive)</Cell><Cell>{d.revision}</Cell><Cell>{d.snapshot.totals.map(m=><div key={m.currency+":"+m.currency_exponent}>{formatMinor(m)}</div>)}</Cell><Cell><Status value={d.status==="locked"?"locked":d.latest?"draft":"historical_revision"}/></Cell><Cell><Button variant="outline" size="sm" onClick={()=>setSelected(d.id)}>Inspect snapshot</Button></Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No drafts prepared.</Empty>}</div>
 <div id="pay-draft-resolution" role="status">{resolution}</div>
 {chosen&&<div className="border rounded-md p-3 mt-3"><h3 className="font-medium text-sm mb-3">Saved revision {chosen.revision} (historical snapshot; refresh before review)</h3><DraftPreview org={org} snapshot={chosen.snapshot}/>{chosen.latest&&!chosen.locked_id&&<LockDraftForm key={chosen.id} org={org} draft={chosen} refresh={refresh}/>}</div>}</ControlSection>
 <ControlSection title="Pilot eligibility"><LoadState loading={cutoffs.isLoading} error={cutoffs.error}/>{cutoffs.data?.length?<div className="grid gap-2 mb-3">{cutoffs.data.map(c=><div key={c.driver_profile_id} className="flex flex-wrap justify-between border rounded-md p-2 text-sm"><span>{driverName(drivers,c.driver_profile_id)}</span><span>Cutoff: {ukDate(c.starts_on)}</span>
 {c.starts_on>londonDate()&&<strong>Future start · earlier earnings excluded</strong>}
 {openings.data&&!openings.data.some(b=>b.driver_profile_id===c.driver_profile_id&&b.currency==="GBP")&&<span>GBP opening balance required before locking</span>}</div>)}</div>:!cutoffs.isLoading&&!cutoffs.error&&<Empty>No driver cutoff configured.</Empty>}{isSuperAdmin&&cutoffs.data&&!cutoffs.isError&&<CutoffForm cutoffs={cutoffs.data} org={org} drivers={drivers} refresh={refresh}/>}</ControlSection>
 <OpeningBalances org={org} drivers={drivers} refresh={refresh} isSuperAdmin={isSuperAdmin}/><DraftPrepare org={org} drivers={drivers} refresh={refresh}/><BulkDrafts org={org} drivers={drivers} refresh={refresh}/>
 </div>;
}
