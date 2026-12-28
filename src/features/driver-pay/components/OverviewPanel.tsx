import { useQueryClient } from "@tanstack/react-query";
import { refreshPlan } from "../refreshPlan";
import { ukDate } from "@/lib/formatDisplay";
import { RecordFilter, RecordToggle } from "./RecordTools";
import { PaySummary } from "./PaySummary";
import { useAction } from "../usePayAction";
import { useState } from "react";
import { UKPlate } from "@/components/UKPlate";
import { Search } from "lucide-react";
import { Link } from "react-router-dom";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMinor, mileageVariance, payRpc, driverName, type Driver, type JobCost, type Segment } from "../workspaceApi";
import { ActionButton, ActionFeedback, Cell, DriverSelect, Empty, Field, ReasonFields, selectClass, Status, Table, TextInput } from "./PayShared";

type Props={org:string;drivers:Driver[];jobs:JobCost[];refresh:()=>void};
const plannedLabel:Record<string,string>={operational_route_only:"Not locked",locked_segments:"Rate-plan route",unknown:"Unknown"};
function payReviewReason(job:JobCost):string|null {
 if (!job.driver_profile_id && !job.segment_count) return "Assign a driver before planning pay.";
 if (!job.segment_count) return "Financial plan needed.";
 if (job.segments.length !== job.segment_count) return "Check the plan. Some legs are unavailable.";
 const missing = job.segments.filter(leg => !leg.agreement_version_id).map(leg => leg.segment_no);
 if (missing.length) return "No locked rate for " + (missing.length === 1 ? "leg " : "legs ") + missing.join(", ") + ".";
 if (!job.direct_earnings.length) return "No direct earnings recorded. Check Earnings for work evidence or daily pay.";
 return null;
}

function CostCheck({job}:Readonly<{job:JobCost}>) {
 const reason = payReviewReason(job);
 return reason ? <p className="mb-2 text-left text-xs font-medium text-warning">{reason}</p> : null;
}

function MileageTable({ jobs, drivers,choose }: {jobs:JobCost[];drivers:Driver[];choose:(j:JobCost)=>void}) {
 return <div className="pay-mileage"><Table headers={["Job","Driver","Planned road mi","Odometer mi","Variance","Direct earnings","Logged expenses","Financial plan"]}>
  {jobs.map(j=><tr key={j.id}><Cell><Link className="font-medium text-primary hover:underline" to={`/jobs/${j.id}?from=/control/driver-pay`}>{j.reference}</Link><div className="text-xs text-muted-foreground">{ukDate(j.job_date??"No date")}</div><UKPlate reg={j.vehicle_reg} size="table"/></Cell>
   <Cell>{driverName(drivers,j.driver_profile_id)}</Cell><Cell>{j.planned_miles==null?"—":Number(j.planned_miles)}<div className="text-xs text-muted-foreground">{plannedLabel[j.planned_source]??"Unknown"}</div></Cell>
   <Cell>{j.odometer_miles??"—"}</Cell><Cell>{mileageVariance(j.planned_miles,j.odometer_miles)}</Cell>
   <Cell secondary>{j.direct_earnings.length?j.direct_earnings.map(m=><div key={m.currency+":"+m.currency_exponent}>{formatMinor(m)}</div>):"—"}</Cell>
   <Cell secondary>{j.logged_expenses.length?j.logged_expenses.map(m=><div key={m.currency}>{m.currency} {m.amount}</div>):"—"}</Cell>
   <Cell><CostCheck job={j}/><Button variant="outline" size="sm" onClick={()=>choose(j)}>{j.segment_count? `Review ${j.segment_count} leg(s)`:"Plan / review"}</Button></Cell><RecordToggle label="Job costs"/></tr>)}
 </Table></div>;
}
type Leg={id:string;driver:string;handover:string;miles:string;reference:string};
const newLeg=(driver=""):Leg=>({id:crypto.randomUUID(),driver,handover:"",miles:"",reference:""});
function SplitPlan({drivers,first,legs,setLegs}:{drivers:Driver[];first:string;legs:Leg[];setLegs:(l:Leg[])=>void}) {
 function patch(id:string,value:Partial<Leg>){setLegs(legs.map(l=>l.id===id?{...l,...value}:l));}
 return <div className="grid gap-3">{legs.map((l,i)=><div className="rounded-md border p-3 grid gap-3" key={l.id}><div className="flex justify-between items-center"><strong className="text-sm">Leg {i+1}</strong>{i>0&&legs.length>2&&<Button variant="ghost" size="sm" onClick={()=>setLegs(legs.filter(x=>x.id!==l.id))}>Remove</Button>}</div>
  {i===0?<p className="text-sm">Assigned driver: {driverName(drivers,first)}</p>:<DriverSelect drivers={drivers} value={l.driver} onChange={v=>patch(l.id,{driver:v})}/>}
  <div className="grid sm:grid-cols-3 gap-3">{i<legs.length-1&&<TextInput label="Exchange / handover address" value={l.handover} onChange={v=>patch(l.id,{handover:v})}/>}<TextInput label="Verified road miles" inputMode="decimal" value={l.miles} onChange={v=>patch(l.id,{miles:v})}/><TextInput label="Route evidence reference" value={l.reference} onChange={v=>patch(l.id,{reference:v})}/></div>
 </div>)}<Button variant="outline" disabled={legs.length>=10} onClick={()=>setLegs([...legs,newLeg()])}>Add leg</Button></div>;
}
function Rebind({org,segment,drivers,refresh}:{org:string;segment:Segment;drivers:Driver[];refresh:()=>void}) {
 const [driver,setDriver]=useState(segment.driver_profile_id??""),[reason,setReason]=useState("");
 const action=useAction(refresh);
 return <div className="rounded-md border p-3 space-y-3"><div className="flex flex-wrap gap-2 justify-between"><strong className="text-sm">Leg {segment.segment_no} · {segment.planned_miles==null?"Unknown":Number(segment.planned_miles)} mi</strong><Status value={segment.agreement_version_id?"rate_locked":"missing_agreement"}/></div>
 <p className="text-sm text-muted-foreground">{segment.pickup_address} → {segment.delivery_address}</p>
 <div className="grid sm:grid-cols-2 gap-3"><DriverSelect drivers={drivers} value={driver} onChange={setDriver}/><ReasonFields reason={reason} setReason={setReason}/></div>
 <ActionButton busy={action.busy} disabled={!driver||!reason.trim()} onClick={()=>void action.run(JSON.stringify([segment.id,driver,reason]),id=>payRpc("driver_pay_rebind_segment",{p_org_id:org,p_segment_id:segment.id,p_driver_id:driver,p_reason:reason,p_request_id:id}),"Rate-lock review saved.")}>Rebind before work</ActionButton><ActionFeedback action={action}/>
 </div>;
}
export function PlanReview({org,job,drivers,refresh}:{org:string;job:JobCost;drivers:Driver[];refresh:()=>void}) {
 const [mode,setMode]=useState("single"),[reason,setReason]=useState(""),[legs,setLegs]=useState<Leg[]>(()=>[newLeg(job.driver_profile_id??""),newLeg()]);
 const client=useQueryClient();
 const refreshJob=()=>{void refreshPlan(client,org,job,refresh);};
 const action=useAction(refreshJob);
 const split=mode==="split"?legs.map((l,i)=>({driver_profile_id:i===0?job.driver_profile_id:l.driver,planned_road_miles:l.miles,route_reference:l.reference,...(i<legs.length-1?{handover_address:l.handover}:{})})):null;
 const invalid=mode==="split"&&legs.some((l,i)=>!l.miles.trim()||!l.reference.trim()||(i>0&&!l.driver)||(i<legs.length-1&&!l.handover.trim()));
 return <ControlSection title={`Financial plan – ${job.reference}`} description="Plan a job before work starts, or once it is finished. A finished job takes the agreement in force when it was collected. The operational job assignment is not changed here.">
 {job.segments.length? <div className="grid gap-3">{job.segments.map(segment=><Rebind key={segment.id} org={org} segment={segment} drivers={drivers} refresh={refreshJob}/>)}</div>:
 <div className="space-y-3"><Field label="Plan type"><select className={selectClass} value={mode} onChange={e=>setMode(e.target.value)}><option value="single">Single driver / route</option><option value="split">Split journey</option></select></Field>
 {mode==="split"&&<SplitPlan first={job.driver_profile_id??""} drivers={drivers} legs={legs} setLegs={setLegs}/>}
 <ReasonFields reason={reason} setReason={setReason}/><ActionButton busy={action.busy} disabled={!job.driver_profile_id||!reason.trim()||invalid} onClick={()=>void action.run(JSON.stringify([job.id,split,reason]),id=>payRpc("driver_pay_plan_job_segments",{p_org_id:org,p_job_id:job.id,p_expected_run_id:job.run_id,p_reason:reason,p_request_id:id,p_split:split}),"Run plan saved.")}>Create financial plan</ActionButton><ActionFeedback action={action}/></div>}
 </ControlSection>;
}
export function OverviewPanel({org,drivers,jobs,refresh}:Props) {
 const [selected,setSelected]=useState(""),[search,setSearch]=useState("");

 const [filter,setFilter]=useState("All");
 const results=jobs.filter(j=>{
   if(filter==="Needs plan" && j.segment_count) return false;
   if(filter==="Planned" && !j.segment_count) return false;
   if(filter==="Check costs" && !payReviewReason(j)) return false;
   const names = [j.driver_profile_id, ...j.segments.map(s=>s.driver_profile_id)].map(id=>driverName(drivers,id));
   return [j.reference,j.vehicle_reg,...names].join(" ").toLowerCase().includes(search.trim().toLowerCase());
 });
 const job=results.find(j=>j.id===selected);
 const missing=jobs.filter(j=>!j.segment_count).length;
 const unrated=jobs.filter(j=>j.segments.some(s=>!s.agreement_version_id)).length;
 const comparable=jobs.filter(j=>j.planned_miles===null||j.odometer_miles===null).length;
 return <div className="space-y-4">
 <PaySummary kind="overview" label="Jobs needing a financial plan" value={missing+" of "+jobs.length}>
   <p>{jobs.some(j=>j.segments.length) ? "Planned jobs missing a locked rate: "+unrated : "Rate checks start once plans are in place."}</p>
   <p>Jobs without comparable mileage: {comparable}</p>
 </PaySummary>
 {job&&<div id="pay-plan"><PlanReview key={job.id+job.run_id} org={org} job={job} drivers={drivers} refresh={refresh}/></div>}
 <ControlSection title="Job cost & mileage" description="Odometer and variance are monitoring only. Direct earnings exclude daily/retainer allocations; logged expenses are costs, not additional remuneration.">
 <RecordFilter options={["All","Needs plan","Planned","Check costs"]} value={filter} change={next=>{setSelected("");setFilter(next);}}/>
 <Field label="Find a job"><span className="pay-search"><Search aria-hidden="true"/><Input value={search} onChange={e=>{setSelected("");setSearch(e.target.value);}} placeholder="Job, registration or driver"/></span></Field>
 <div className="mt-3">{results.length?<MileageTable jobs={results} drivers={drivers} choose={j=>{setSelected(j.id);requestAnimationFrame(()=>document.getElementById("pay-plan")?.scrollIntoView?.({block:"start"}));}}/>:<Empty>{search||filter!=="All"?"No matching jobs.":"No jobs in this date range."}</Empty>}</div></ControlSection></div>;
}
