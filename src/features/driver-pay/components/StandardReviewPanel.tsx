import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ukDate } from "@/lib/formatDisplay";
import { moneyTotals } from "../financeFormat";
import { payRpc, formatMinor, readableState, type JobCost, type Driver, type StandardReview } from "../workspaceApi";
import { useAction } from "../usePayAction";
import { ActionButton, ActionFeedback, TextInput, LoadState } from "./PayShared";

export function StandardReviewPanel({org,drivers,jobs,refresh}:Readonly<{org:string;drivers:Driver[];jobs:JobCost[];refresh:()=>void}>) {
  const [driver,setDriver]=useState("");
  const segments=jobs.filter(j=>j.segment_count===1 && j.segments[0]?.driver_profile_id===driver &&
    ["completed","delivery_complete","pod_ready"].includes(j.status)).map(j=>j.segments[0].id);
  const [turned,setPage]=useState(0);
  // Approved jobs leave the list, so the page last opened may no longer exist.
  const page=Math.min(turned,Math.max(0,Math.ceil(segments.length/50)-1));
  const ids=segments.slice(page*50,page*50+50);
  const review=useQuery({
    queryKey:["driver-pay",org,"standard",driver,ids],
    queryFn:()=>payRpc("driver_pay_standard_review",{p_org_id:org,p_driver_profile_id:driver,p_segments:ids}),
    enabled:!!driver&&!!ids.length, retry:false,refetchOnWindowFocus:false,
  });
  return <details className="space-y-3 rounded-lg border p-3">
    <summary className="cursor-pointer font-medium">Review standard jobs together</summary>
    <p className="text-sm">Finished single-driver jobs not recorded yet. Review split jobs, extras and corrections individually.</p>
    <label className="block text-sm">Standard review driver<select className="mt-1 block w-full rounded-md border bg-background p-2" value={driver} onChange={e=>{setDriver(e.target.value);setPage(0);}}><option value="">Select a driver for review</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <LoadState loading={review.isLoading} error={review.error}/>
    {driver&&!review.isFetching&&!review.isError&&!review.data?.length&&<p>No unrecorded jobs on this page.</p>}
    {segments.length>50&&<div className="flex gap-4"><button type="button" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
    <span>Page {page+1}</span><button type="button" disabled={(page+1)*50>=segments.length} onClick={()=>setPage(page+1)}>Next</button></div>}
    {review.data?.length>0&&!review.isError&&<Approvals key={driver+"-"+page+"-"+review.dataUpdatedAt} org={org} driver={driver} rows={review.data} refresh={refresh}/>}
  </details>;
}

function Approvals({org,driver,rows,refresh}:Readonly<{org:string;driver:string;rows:StandardReview[];refresh:()=>void}>) {
  const [selected,setSelected]=useState<string[]>([]),[reason,setReason]=useState("");
  const action=useAction(refresh);
  const items=rows.flatMap(r=>selected.includes(r.segment)&&r.amount&&r.fingerprint&&!r.issue?
    [{segment:r.segment,fingerprint:r.fingerprint,amount:r.amount}]:[]);
  return <div className="space-y-3 text-sm">
    <p>Open each job and check the handover. Tick only verified jobs with no extra pay due and no previous payment.</p>
    {rows.map(r=><div key={r.segment} className="flex flex-wrap items-center gap-3 border-b py-2">
      <input type="checkbox" aria-label={`Verified ${r.ref||r.job}`} disabled={!!r.issue||!r.amount||!r.fingerprint||action.busy}
        checked={selected.includes(r.segment)} onChange={e=>setSelected(e.target.checked?[...selected,r.segment]:selected.filter(s=>s!==r.segment))}/>
      <Link to={`/jobs/${r.job}?from=/control/driver-pay`} target="_blank" rel="noopener" className="font-medium text-primary">{r.ref||"Open job"}</Link>
      {r.work_date&&<span>{ukDate(r.work_date)} · {Number(r.miles)} mi</span>}
      {r.amount&&<strong>{formatMinor(r.amount)}</strong>}
      {r.issue&&<span className="text-muted-foreground">{r.issue==="DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED"?"Delivery signatures missing":readableState(r.issue)}</span>}
    </div>)}
    {items.length>0&&<><TextInput label="Evidence review and approval reason" value={reason} onChange={setReason}/>
    <p>Posts earnings only. Expenses and settlement approval are separate.</p>
    <ActionButton busy={action.busy} disabled={reason.trim().length<5||!!action.success}
      onClick={()=>void action.run(JSON.stringify([driver,items,reason]),id=>payRpc("driver_pay_approve_standard",{
        p_org_id:org,p_driver_profile_id:driver,p_items:items,p_request_id:id,p_reason:reason
      }),"Selected earnings approved.")}>Approve {items.length} · {moneyTotals(items.map(i=>i.amount))}</ActionButton></>}
    <ActionFeedback action={action}/>
  </div>;
}
