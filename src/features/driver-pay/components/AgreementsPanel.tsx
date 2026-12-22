import { PaySummary } from "./PaySummary";
import { useAction } from "../usePayAction";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { EXPENSE_CATEGORIES } from "@/lib/expenseApi";
import type { Json } from "@/integrations/supabase/types";
import { driverName,payRpc,type Driver } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,LoadState,ReasonFields,selectClass,Table,TextInput } from "./PayShared";

const kinds={
 per_mile:["mile","graduated_miles"],per_job:["job"],per_day:["day"],hourly:["hour"],retainer:["week","month"],
 minimum_job:["job"],daily_guarantee:["day"],waiting:["hour"],weekend_uplift:["percent","job"],
 bank_holiday_uplift:["percent","job"],overnight:["night"],urgent:["percent","job"],repositioning:["mile"]
} as const;
type Kind=keyof typeof kinds;
type Band={id:string;upTo:string;rate:string};
type Component={id:string;kind:Kind;unit:string;rate:string;client:string;vehicle:string;bands:Band[]};
const band=():Band=>({id:crypto.randomUUID(),upTo:"",rate:""});
const component=():Component=>({id:crypto.randomUUID(),kind:"per_mile",unit:"mile",rate:"",client:"",vehicle:"",bands:[band(),band()]});
function buildComponent(c:Component):Json {
 const scope={...(c.client?{client_id:c.client}:{}),...(c.vehicle.trim()?{vehicle_type:c.vehicle.trim().toLowerCase()}:{})};
 return c.unit==="graduated_miles"?{kind:c.kind,unit:c.unit,bands:c.bands.map((b,i)=>({up_to:i===c.bands.length-1?null:b.upTo,rate:b.rate})),...scope}:{kind:c.kind,unit:c.unit,rate:c.rate,...scope};
}
function BandEditor({bands,onChange}:{bands:Band[];onChange:(value:Band[])=>void}) {
 function update(id:string,change:Partial<Band>){onChange(bands.map(b=>b.id===id?{...b,...change}:b));}
 return <div className="space-y-2">{bands.map((b,i)=><div className="grid sm:grid-cols-3 gap-2 items-end" key={b.id}>
 {i===bands.length-1?<div className="text-sm py-2">Remaining miles</div>:<TextInput label="Up to miles" value={b.upTo} inputMode="decimal" onChange={v=>update(b.id,{upTo:v})}/>}<TextInput label="Rate per mile" value={b.rate} inputMode="decimal" onChange={v=>update(b.id,{rate:v})}/><Button variant="outline" disabled={bands.length<=2} onClick={()=>onChange(bands.filter(x=>x.id!==b.id))}>Remove band</Button></div>)}
 <Button variant="outline" disabled={bands.length>=30} onClick={()=>onChange([...bands.slice(0,-1),band(),bands[bands.length-1]])}>Add band</Button></div>;
}
function ComponentEditor({value,clients,onChange,onRemove,canRemove}:{value:Component;clients:{id:string;name:string}[];onChange:(v:Component)=>void;onRemove:()=>void;canRemove:boolean}) {
 const patch=(change:Partial<Component>)=>onChange({...value,...change});
 return <div className="rounded-md border p-3 space-y-3"><div className="grid sm:grid-cols-3 gap-3"><Field label="Component"><select className={selectClass} value={value.kind} onChange={e=>{const kind=e.target.value as Kind;patch({kind,unit:kinds[kind][0]});}}>{Object.keys(kinds).map(k=><option key={k} value={k}>{k.replace(/_/g," ")}</option>)}</select></Field>
 <Field label="Unit"><select value={value.unit} className={selectClass} onChange={e=>patch({unit:e.target.value})}>{kinds[value.kind].map(u=><option key={u}>{u}</option>)}</select></Field>
 {value.unit!=="graduated_miles"&&<TextInput label="Exact rate" value={value.rate} inputMode="decimal" onChange={rate=>patch({rate})}/>}</div>
 {value.unit==="graduated_miles"&&<BandEditor bands={value.bands} onChange={bands=>patch({bands})}/>}
 <div className="grid sm:grid-cols-2 gap-3"><Field label="Customer restriction (optional)"><select className={selectClass} value={value.client} onChange={e=>patch({client:e.target.value})}><option value="">All customers</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><TextInput label="Vehicle type restriction (optional)" value={value.vehicle} onChange={vehicle=>patch({vehicle})}/></div>
 {canRemove&&<Button variant="outline" size="sm" onClick={onRemove}>Remove component</Button>}</div>;
}
function AgreementForm({org,driver,refresh}:{org:string;driver:string;refresh:()=>void}) {
 const [components,setComponents]=useState<Component[]>(()=>[component()]);
 const [currency,setCurrency]=useState("GBP"),[exponent,setExponent]=useState("2"),[vat,setVat]=useState("none"),[vatRate,setVatRate]=useState("0"),[cycle,setCycle]=useState("weekly");
 const [stack,setStack]=useState("single"),[partial,setPartial]=useState("full_day"),[abort,setAbort]=useState("full_agreed"),[abortRate,setAbortRate]=useState("");
 const [categories,setCategories]=useState<string[]>([]),[receipt,setReceipt]=useState(true),[effective,setEffective]=useState(""),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirm,setConfirm]=useState(false);
 const action=useAction(refresh);
 const clients=useQuery({queryKey:["driver-pay",org,"clients"],queryFn:async()=>{const {data,error}=await supabase.from("clients").select("id,name").eq("org_id",org).order("name");if(error)throw new Error(error.message);return data??[];}});
 const rules:Json={schema_version:1,base_stack:stack,rounding:"half_up_per_component",partial_day:partial,hourly_breaks:"approved_net_hours",abort:abort==="fixed"?{mode:abort,rate:abortRate}:{mode:abort},expense_policy:{allowed_categories:categories,receipt_required:receipt},components:components.map(buildComponent)};
 // Timezone offset is explicit: never interpret a "local" datetime in the browser timezone.
 const validEffective=!effective||/T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(effective);
 const args={p_org_id:org,p_driver_profile_id:driver,p_effective_from:effective||null,p_verified_reference:reference,p_currency:currency.toUpperCase(),p_currency_exponent:Number(exponent),p_vat_mode:vat,p_vat_rate:vat==="none"?0:Number(vatRate),p_settlement_cycle:cycle,p_rules:rules,p_reason:reason};
 return <ControlSection title="Activate a new agreement version" description="Signed, verified terms only. New versions are future-effective; already locked jobs keep their original agreement. No legacy rate is copied.">
 <div className="space-y-4"><div className="grid sm:grid-cols-3 gap-3"><Field label="Settlement cycle"><select className={selectClass} value={cycle} onChange={e=>setCycle(e.target.value)}><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field><TextInput label="Currency code" value={currency} onChange={setCurrency}/><Field label="Currency minor digits"><select className={selectClass} value={exponent} onChange={e=>setExponent(e.target.value)}>{[0,1,2,3,4].map(v=><option key={v}>{v}</option>)}</select></Field>
 <Field label="VAT treatment"><select className={selectClass} value={vat} onChange={e=>setVat(e.target.value)}><option value="none">None</option><option value="exclusive">Exclusive</option><option value="inclusive">Inclusive</option></select></Field>{vat!=="none"&&<TextInput label="VAT rate %" value={vatRate} inputMode="decimal" onChange={setVatRate}/>}
 <TextInput label="Future effective timestamp (ISO with offset, or blank for now)" value={effective} onChange={setEffective}/></div>
 <div className="grid sm:grid-cols-3 gap-3"><Field label="Base rate stacking"><select className={selectClass} value={stack} onChange={e=>setStack(e.target.value)}><option value="single">Single base</option><option value="additive">Explicit hybrid / additive</option></select></Field><Field label="Daily pay rule"><select className={selectClass} value={partial} onChange={e=>setPartial(e.target.value)}><option value="full_day">Full eligible day</option><option value="approved_fraction">Approved fraction</option></select></Field><Field label="Abort rule"><select className={selectClass} value={abort} onChange={e=>setAbort(e.target.value)}><option value="full_agreed">Full agreed segment fee</option><option value="fixed">Fixed verified driver fee</option></select></Field>{abort==="fixed"&&<TextInput label="Fixed abort fee" inputMode="decimal" value={abortRate} onChange={setAbortRate}/>}</div>
 <h3 className="font-medium text-sm">Pay components</h3><LoadState loading={clients.isLoading} error={clients.error}/>
 {components.map(c=><ComponentEditor key={c.id} value={c} clients={clients.data??[]} canRemove={components.length>1} onRemove={()=>setComponents(components.filter(x=>x.id!==c.id))} onChange={v=>setComponents(components.map(x=>x.id===v.id?v:x))}/>)}
 <Button variant="outline" disabled={components.length>=100} onClick={()=>setComponents([...components,component()])}>Add pay component</Button>
 <fieldset className="rounded-md border p-3 space-y-3"><legend className="px-1 text-sm font-medium">Expense eligibility</legend><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">{EXPENSE_CATEGORIES.map(c=><label key={c} className="flex gap-2 items-center text-sm"><input type="checkbox" checked={categories.includes(c)} onChange={e=>setCategories(e.target.checked?[...categories,c]:categories.filter(x=>x!==c))}/>{c}</label>)}</div><label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={receipt} onChange={e=>setReceipt(e.target.checked)}/>Receipt required</label></fieldset>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>I have verified the signed agreement, its rates, effective date and expense policy.</label>
 <ActionButton busy={action.busy} disabled={!confirm||!reference.trim()||!reason.trim()||!validEffective||!/^[A-Z]{3}$/i.test(currency)} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_activate_agreement_version",{...args,p_request_id:id}),"New agreement version activated.")}>Activate verified agreement</ActionButton><ActionFeedback action={action}/>
 </div></ControlSection>;
}
export function AgreementsPanel({org,drivers,refresh}:{org:string;drivers:Driver[];refresh:()=>void}) {
 const [driver,setDriver]=useState("");
 const query=useQuery({queryKey:["driver-pay",org,"agreements",driver],enabled:!!driver,queryFn:()=>payRpc("driver_pay_list_agreement_versions",{p_org_id:org,p_driver_profile_id:driver})});
 return <div className="space-y-4"><PaySummary kind="agreements" label="Driver agreements" value={driver ? driverName(drivers,driver) : "Select a driver"}>
 {driver&&query.data ? query.data.length+" agreement versions" : "Review rates and effective dates"}
 </PaySummary>
 <ControlSection title="Agreement history"><DriverSelect drivers={drivers} value={driver} onChange={setDriver}/>{driver&&<><LoadState loading={query.isLoading} error={query.error}/><div className="mt-3">{query.data?.length?<Table headers={["Version","Effective from","Cycle","Currency","Verified reference","Terms"]}>{query.data.map(a=><tr key={a.id}><Cell>{a.version_no}</Cell><Cell>{new Date(a.effective_from).toLocaleString("en-GB",{timeZone:"Europe/London"})}</Cell><Cell>{a.settlement_cycle}</Cell><Cell>{a.currency}</Cell><Cell>{a.verified_reference}</Cell><Cell><details><summary className="cursor-pointer text-sm text-primary">Inspect terms</summary><pre className="whitespace-pre-wrap break-all text-xs max-w-[420px] mt-2">{JSON.stringify(a.rules,null,2)}</pre></details></Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No verified agreement. Earnings are blocked until a rate is locked.</Empty>}</div></>}</ControlSection>
 {driver&&<AgreementForm key={driver} org={org} driver={driver} refresh={refresh}/>}</div>;
}
