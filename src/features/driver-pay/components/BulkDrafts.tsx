import { useState } from "react";
import { Input } from "@/components/ui/input";
import { formatMinor,payRpc,type Driver,type DraftSnapshot } from "../workspaceApi";
import { ActionButton,Cell,Field,Notice,ReasonFields,selectClass,Table } from "./PayShared";

type Review={driver:Driver;snapshot?:DraftSnapshot;error?:string;requestId:string;result?:string};
const errorText=(e:unknown)=>e instanceof Error?e.message:"Request failed";
export function BulkDrafts({org,drivers,refresh}:{org:string;drivers:Driver[];refresh:()=>void}) {
 const [selected,setSelected]=useState<string[]>([]),[cycle,setCycle]=useState("weekly"),[start,setStart]=useState(""),[reason,setReason]=useState("");
 const [rows,setRows]=useState<Review[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const reset=()=>{setRows([]);setError("");};
 const args={p_org_id:org,p_cycle:cycle,p_starts_on:start};
 async function reviewAll(){
  setBusy(true);setError("");setRows([]);
  try{
   const reviewed:Review[]=[];
   // Sequential review keeps the request and DB load bounded.
   for(const d of drivers.filter(d=>selected.includes(d.id))){
    try{reviewed.push({driver:d,snapshot:await payRpc("driver_pay_review_settlement_draft",{...args,p_driver_profile_id:d.id}),requestId:crypto.randomUUID()});}
    catch(e){reviewed.push({driver:d,error:errorText(e),requestId:crypto.randomUUID()});}
   }
   setRows(reviewed);
  }finally{setBusy(false);}
 }
 async function saveAll(){
  setBusy(true);setError("");
  const next:Review[]=[];
  try{
   for(const row of rows){
    if(!row.snapshot||row.result==="Saved"){next.push(row);continue;}
    try{
     await payRpc("driver_pay_prepare_settlement_draft",{...args,p_driver_profile_id:row.driver.id,p_fingerprint:row.snapshot.fingerprint,p_reason:reason,p_request_id:row.requestId});
     next.push({...row,result:"Saved",error:undefined});
    }catch(e){next.push({...row,result:"Not saved",error:errorText(e)});}
   }
   setRows(next);refresh();
   if(next.some(r=>r.error))setError("Some drafts could not be saved. Review each result; unchanged successful drafts are not submitted again.");
  }finally{setBusy(false);}
 }
 return <details className="rounded-lg border bg-card p-4 space-y-3"><summary className="cursor-pointer font-medium text-sm">Bulk draft preparation</summary>
 <p className="text-sm text-muted-foreground">Review each selected driver separately for the same closed cycle. Only reviewed draft snapshots can be saved; nothing is approved or paid.</p>
 <fieldset disabled={busy} className="grid grid-cols-2 sm:grid-cols-3 gap-2"><legend className="text-sm font-medium mb-2">Select drivers</legend>{drivers.map(d=><label className="flex items-center gap-2 text-sm" key={d.id}><input type="checkbox" checked={selected.includes(d.id)} onChange={e=>{reset();setSelected(e.target.checked?[...selected,d.id]:selected.filter(id=>id!==d.id));}}/>{d.name}</label>)}</fieldset>
 <div className="grid sm:grid-cols-2 gap-3"><Field label="Bulk cycle"><select className={selectClass} disabled={busy} value={cycle} onChange={e=>{reset();setCycle(e.target.value);}}><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field><Field label="Bulk period start"><Input disabled={busy} type="date" value={start} onChange={e=>{reset();setStart(e.target.value);}}/></Field></div>
 <ActionButton busy={busy} disabled={!selected.length||!start} onClick={()=>void reviewAll()}>Review selected drivers</ActionButton>
 {rows.length>0&&<><Table headers={["Driver","Draft totals","Exceptions","Result"]}>{rows.map(r=><tr key={r.driver.id}><Cell>{r.driver.name}</Cell><Cell>{r.snapshot?.totals.map(m=><div key={m.currency+":"+m.currency_exponent}>{formatMinor(m)}</div>)??"—"}</Cell><Cell>{r.snapshot?.exceptions.length??"—"}</Cell><Cell>{r.error??r.result??"Reviewed"}</Cell></tr>)}</Table>
 <fieldset disabled={busy||rows.some(r=>r.result!==undefined)}><ReasonFields reason={reason} setReason={setReason}/></fieldset>
 <ActionButton busy={busy} disabled={!reason.trim()||!rows.some(r=>r.snapshot&&r.result!=="Saved")} onClick={()=>void saveAll()}>Save reviewed drafts</ActionButton></>}
 {error&&<Notice error>{error}</Notice>}
 </details>;
}
