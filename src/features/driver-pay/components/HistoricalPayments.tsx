import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {ukDate} from "@/lib/formatDisplay";
import {parseMoneyInput} from "../financeFormat";
import {major,parseStatement,suggestDriver,type Debit} from "../statementImport";
import {driverName,londonDate,payRpc,type Driver,type HistoricalReceipt,type JobCost} from "../workspaceApi";
import {useAction} from "../usePayAction";
import {ActionButton,ActionFeedback,DriverSelect,Field,LoadState,Notice,selectClass,TextInput} from "./PayShared";

type Props=Readonly<{org:string;drivers:Driver[];refresh:()=>void}>;
type Entry=Readonly<{debit?:Debit;driver:string}>;
const methods:Record<string,string>={bank:"Bank transfer",cash:"Cash",advance_bank:"Bank advance",advance_cash:"Cash advance"};
function useRegister(org:string){
 return useQuery({queryKey:["driver-pay",org,"historical"],queryFn:()=>payRpc("driver_pay_history_register",{p_org_id:org}),retry:false});
}
export function HistoryAlert({org,drivers}:Readonly<{org:string;drivers:Driver[]}>){
 const register=useRegister(org);
 if(register.error)return <Notice error>Could not check historical payments. Verify payment history before approval.</Notice>;
 if(!register.data?.length)return null;
 const names=Array.from(new Set(register.data.map(r=>driverName(drivers,r.driver))));
 return <Notice error>Check historical payments for {names.join(", ")} before approving or paying. These records do not reduce settlement totals.</Notice>;
}

function driverLabel(driver?:Driver){return driver?"Review suggested driver · "+driver.name:"Choose driver";}
function Statement({drivers,choose,history}:Readonly<{history:HistoricalReceipt[];drivers:Driver[];choose:(entry:Entry)=>void}>){
 const [rows,setRows]=useState<Debit[]>([]),[message,setMessage]=useState(""),[page,setPage]=useState(0),[busy,setBusy]=useState(false);
 async function read(file:File){
  setRows([]);setPage(0);setBusy(true);
  try{
   if(file.size>2_000_000)throw new Error("Use a CSV under 2 MB.");
   const parsed=parseStatement(await file.text());
   setRows(parsed);setMessage(parsed.length+" outgoing transactions. Incoming payments and zero amounts excluded.");
  }catch(error){setMessage(String(error));}finally{setBusy(false);}
 }
 return <div className="space-y-2">
  <p>Use a GBP CSV with Date (DD/MM/YYYY or YYYY-MM-DD), Amount (negative spending) or Money Out (positive), Description and optional Transaction ID. Confirm the currency before importing. The file stays in this tab.</p>
  <Field label="Bank statement CSV"><Input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{
   const file=e.target.files?.[0];e.target.value="";if(file)void read(file);
  }}/></Field>
  <p role="status">{message}</p>
  {rows.slice(page*10,page*10+10).map((r,i)=>{
   const match=suggestDriver(r.description,drivers);
   const recorded=!!r.reference&&history.some(h=>h.reference.toUpperCase()===r.reference.toUpperCase());
   return <div key={[r.date,r.minor,r.reference,page*10+i].join("-")} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
    <span className="min-w-0 break-words">{ukDate(r.date)} · £{major(r.minor)} · {r.description} {r.reference}</span>
    {recorded?<span>Reference already recorded</span>:<Button variant="outline" onClick={()=>choose({debit:r,driver:match?.id??""})}>{driverLabel(match)}</Button>}
   </div>;
  })}
  {!!rows.length&&<div className="flex flex-wrap gap-2">
   <Button variant="outline" disabled={!page} onClick={()=>setPage(page-1)}>Previous rows</Button>
   <Button variant="outline" disabled={(page+1)*10>=rows.length} onClick={()=>setPage(page+1)}>Next rows</Button>
   <Button variant="outline" onClick={()=>{setRows([]);setMessage("");}}>Clear statement</Button>
  </div>}
 </div>;
}
type Part=HistoricalReceipt["parts"][number];
function buildParts(jobs:JobCost[],values:Record<string,string>):Part[]|null {
 const parts:Part[]=[];
 for(const [id,value] of Object.entries(values)){
  if(!value.trim())continue;
  const job=jobs.find(j=>j.id===id),minor=parseMoneyInput(value,2);
  if(!job||!minor)return null;
  parts.push({job:id,run:job.run_id,ref:job.reference,minor});
 }
 return parts;
}
function remainder(minor:string,parts:Part[]){
 return parts.reduce((left,p)=>left-BigInt(p.minor),BigInt(minor));
}
function jobChoices(jobs:JobCost[],driver:string){
 return jobs.filter(j=>j.driver_profile_id===driver&&j.reference&&j.run_id&&["completed","pod_ready","delivery_complete","aborted"].includes(j.status)
  &&j.segments.every(s=>s.driver_profile_id===driver));
}
function MatchJobs({jobs,values,change,memo}:Readonly<{jobs:JobCost[];values:Record<string,string>;change:(id:string,value:string)=>void;memo:string}>){
 const refs=memo.toUpperCase().split(/[^A-Z0-9]+/);
 return <details className="space-y-2"><summary className="cursor-pointer">Match one or more jobs · {jobs.length} available</summary>
 <p>Enter only the amount paid against each job. Shared or disputed assignments need separate review.</p>
 {jobs.map(j=><TextInput key={j.id} label={j.reference+" · "+ukDate(j.job_date)+(refs.includes((j.reference??"").toUpperCase())?" · reference found":"")}
 value={values[j.id]??""} inputMode="decimal" onChange={v=>change(j.id,v)}/>)}</details>;
}
function Check({checked,change,children}:Readonly<{checked:boolean;change:(v:boolean)=>void;children:string}>){
 return <label className="flex gap-2"><input type="checkbox" checked={checked} onChange={e=>change(e.target.checked)}/>{children}</label>;
}
function Approval({org,refresh,receipt,valid,voiding=false}:Props & Readonly<{receipt:HistoricalReceipt;valid:boolean;voiding?:boolean}>){
 const [reason,setReason]=useState(""),[similar,setSimilar]=useState(false),[checked,setChecked]=useState("");
 const action=useAction(refresh);
 const args={p_org_id:org,p_driver_profile_id:receipt.driver,p_paid_on:receipt.paid_on,p_minor:receipt.minor,p_method:receipt.method,
  p_reference:receipt.reference,p_parts:receipt.parts,p_void_id:voiding?receipt.id:null,p_reason:reason,p_similar:similar};
 const key=JSON.stringify(args);
 return <div className="space-y-3">
  <TextInput label="Historical review reason or evidence" value={reason} onChange={setReason}/>
  {!voiding&&<Check checked={similar} change={setSimilar}>I checked that a similar payment on this date was a separate transaction.</Check>}
  <Check checked={checked===key} change={v=>setChecked(v?key:"")}>{voiding?"I verified the removal of this historical match.":"I verified the driver, payment, job allocations and any unmatched amount."}</Check>
  <ActionButton busy={action.busy} disabled={!valid||checked!==key||reason.trim().length<5||!!action.success}
   onClick={()=>void action.run(key,id=>payRpc("driver_pay_history_review",{...args,p_request_id:id}),"Register updated. Settlement balances unchanged.")}>
   {voiding?"Void historical match":"Save verified history"}
  </ActionButton><ActionFeedback action={action}/>
 </div>;
}
function ReviewForm(props:Props & Readonly<{entry:Entry}>){
 const {entry,org,drivers}=props;
 const [driver,setDriver]=useState(entry.driver),[paid,setPaid]=useState(entry.debit?.date??londonDate());
 const [amount,setAmount]=useState(entry.debit?major(entry.debit.minor):""),[reference,setReference]=useState(entry.debit?.reference??"");
 const [method,setMethod]=useState("bank"),[values,setValues]=useState<Record<string,string>>({});
 const from=new Date(Date.parse(paid||londonDate())-365*86400000).toISOString().slice(0,10);
 const query=useQuery({queryKey:["driver-pay",org,"history-jobs",from,paid],enabled:!!driver&&!!paid,
  queryFn:()=>payRpc("driver_pay_workspace_jobs",{p_org_id:org,p_from:from,p_to:paid})});
 const jobs=jobChoices(query.data??[],driver);
 const parts=buildParts(jobs,values),minor=parseMoneyInput(amount,2);
 const left=remainder(minor??"0",parts??[]);
 const receipt={driver,method,reference,paid_on:paid,minor:minor??"",parts:parts??[],id:"",reason:""};
 const valid=!!driver&&!!paid&&paid<=londonDate()&&!!minor&&!!parts&&left>=0n&&!!reference.trim()&&!query.isFetching&&!query.error;
 return <div className="space-y-3 rounded-lg border p-3">
  {entry.debit&&<p>Statement description · {entry.debit.description}</p>}
  <DriverSelect drivers={drivers} value={driver} onChange={v=>{setDriver(v);setValues({});}}/>
  <Field label="Historical payment method"><select className={selectClass} value={method} onChange={e=>setMethod(e.target.value)}>
   {Object.entries(methods).filter(([id])=>!entry.debit||!id.includes("cash")).map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></Field>
  <Field label="Date paid"><Input disabled={!!entry.debit} type="date" max={londonDate()} value={paid} onChange={e=>{setPaid(e.target.value);setValues({});}}/></Field>
  <Field label="Amount paid in GBP"><Input disabled={!!entry.debit} inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></Field>
  <TextInput label="Unique bank or cash receipt reference" value={reference} onChange={setReference}/>
  <LoadState loading={query.isFetching} error={query.error}/>
  <MatchJobs jobs={jobs} values={values} change={(id,v)=>setValues(old=>({...old,[id]:v}))} memo={entry.debit?.description??reference}/>
  {minor&&<p>{parts&&left>=0n?"Unmatched · £"+major(String(left)):"Correct the job amounts before saving."}</p>}
  <Approval {...props} receipt={receipt} valid={valid}/>
 </div>;
}
function RegisterRows(props:Props & Readonly<{rows:HistoricalReceipt[]}>){
 const [filter,setFilter]=useState("");
 const rows=props.rows.filter(r=>!filter||r.driver===filter);
 const total=rows.reduce((n,r)=>n+BigInt(r.minor),0n);
 const left=rows.reduce((n,r)=>n+remainder(r.minor,r.parts),0n);
 return <div className="space-y-2">
  <Field label="Filter verified history"><select className={selectClass} value={filter} onChange={e=>setFilter(e.target.value)}>
   <option value="">All drivers</option>{props.drivers.map(d=><option value={d.id} key={d.id}>{d.name}</option>)}
  </select></Field>
  <p>Historical payments £{major(String(total))} · Matched £{major(String(total-left))} · Unmatched £{major(String(left))}</p>
  {rows.map(r=><details key={r.id} className="border-t py-2"><summary className="cursor-pointer">{driverName(props.drivers,r.driver)} · {ukDate(r.paid_on)} · £{major(r.minor)} · {r.reference}</summary>
   <p>{methods[r.method]} · {r.reason}</p>
   {r.parts.map(p=><p key={p.job}>{p.ref} · £{major(p.minor)}</p>)}
   <p>Unmatched £{major(String(remainder(r.minor,r.parts)))}</p>
   <details><summary className="cursor-pointer">Correct by voiding this match and entering a replacement</summary><Approval {...props} receipt={r} valid voiding/></details>
  </details>)}
 </div>;
}
export function HistoricalPayments(props:Props){
 const register=useRegister(props.org);
 const [entry,setEntry]=useState<Entry>();
 return <details className="space-y-4 rounded-lg border p-4 text-sm">
  <summary className="cursor-pointer text-base font-semibold">Reconcile historical payments</summary>
  <Notice>These entries document previous payments. They do not reduce balances or send money. Reconcile them against the opening balance and ledger before paying.</Notice>
  <LoadState loading={register.isLoading} error={register.error}/>
  {Array.isArray(register.data)&&<>
   <div hidden={!!entry}><Button onClick={()=>setEntry({driver:""})}>Enter payment manually</Button>
   <Statement history={register.data} drivers={props.drivers} choose={setEntry}/></div>
   {entry&&<><Button variant="outline" onClick={()=>setEntry(undefined)}>Back to statement and manual entry</Button><ReviewForm {...props} entry={entry}/></>}
   <RegisterRows {...props} rows={register.data}/>
  </>}
 </details>;
}
