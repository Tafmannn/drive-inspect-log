import { ukDate } from "@/lib/formatDisplay";
import { PaySummary } from "./PaySummary";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { driverName,londonDate,payRpc,readableState,type AutomationSetting,type Driver,type ReviewTask } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,LoadState,ReasonFields,selectClass,Status,Table } from "./PayShared";
import { PayJobLink } from "./PayJobLink";
import { usePayMemory } from "../usePayMemory";
import { Confirm } from "./SettlementLedger";

function reviewSource(task: ReviewTask) {
 const kind = readableState(task.kind);
 if (!["job", "segment", "expense"].includes(task.kind)) return kind;
 const reference = task.job_reference?.trim() || "Job number unavailable";
 const label = task.kind === "job" ? reference : reference + " · " + kind;
 return task.job_id ? <PayJobLink job={task.job_id} className="font-semibold text-primary underline underline-offset-2">{label}</PayJobLink> : label;
}

type Props={org:string;drivers:Driver[];refresh:()=>void;isSuperAdmin:boolean};
function SettingsForm({org,drivers,refresh,settings}:Omit<Props,"isSuperAdmin">&{settings:AutomationSetting[]}) {
 const [driver,setDriver]=useState(""),[enabled,setEnabled]=useState(false),[cycle,setCycle]=useState("weekly"),[start,setStart]=useState(""),[days,setDays]=useState("7"),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh);
 const choose=(id:string)=>{
  const existing=settings.find(x=>x.driver_profile_id===id);
  setDriver(id);setEnabled(existing?.enabled??false);setCycle(existing?.cycle??"weekly");
  setStart(existing?.first_starts_on??"");setDays(String(existing?.overdue_days??7));setConfirmed(false);
 };
 const args={p_org_id:org,p_driver_profile_id:driver,p_enabled:enabled,p_cycle:cycle,p_first_starts_on:start,p_overdue_days:Number(days),p_reason:reason};
 const validDays=/^\d{1,2}$/.test(days)&&Number(days)<=90;
 return <details className="rounded-md border p-3 space-y-3"><summary className="cursor-pointer font-medium">Configure automatic drafts</summary>
 <p className="text-sm text-muted-foreground">Opt in only after the pilot, agreement and opening balance have been authorised. Enter a Monday for weekly or the first of the month for monthly. The scheduler prepares missing closed periods from this boundary and captures primary assignment-time rates for future operational assignments. Staff still plan legs and approve every settlement.</p>
 <DriverSelect drivers={drivers} value={driver} onChange={choose}/>
 <div className="grid sm:grid-cols-2 gap-3"><Field label="Draft cycle"><select className={selectClass} value={cycle} onChange={e=>{setCycle(e.target.value);setConfirmed(false);}}><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field>
 <Field label="First automated period"><Input type="date" max={londonDate()} value={start} onChange={e=>{setStart(e.target.value);setConfirmed(false);}}/></Field>
 <Field label="Payment reminder days after approval"><Input inputMode="numeric" value={days} onChange={e=>setDays(e.target.value)}/></Field></div>
 <Confirm checked={enabled} change={v=>{setEnabled(v);setConfirmed(false);}}>Enable scheduled drafts and assignment rate capture for this driver</Confirm>
 <ReasonFields reason={reason} setReason={setReason}/>
 <Confirm checked={confirmed} change={setConfirmed}>I independently verified this configuration. This does not approve or pay settlements.</Confirm>
 <ActionButton busy={action.busy} disabled={!confirmed||!driver||!start||!validDays||!reason.trim()} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_configure_automation",{...args,p_request_id:id}),"Draft automation configuration saved.")}>Save automation settings</ActionButton><ActionFeedback action={action}/>
 </details>;
}
export function DraftAutomation({org,drivers,refresh,isSuperAdmin}:Props) {
 const settings=useQuery({queryKey:["driver-pay",org,"automation"],queryFn:()=>payRpc("driver_pay_list_automation",{p_org_id:org})});
 return <ControlSection title="Draft automation" description="Starts disabled for every driver. System drafts retain their own audit attribution.">
 <LoadState loading={settings.isLoading} error={settings.error}/>
 {settings.data?.length?<Table headers={["Driver","Schedule","First period","Latest run"]}>{settings.data.map(s=><tr key={s.id}><Cell>{driverName(drivers,s.driver_profile_id)}</Cell><Cell>{s.enabled?readableState(s.cycle):"Disabled"}</Cell><Cell>{ukDate(s.first_starts_on)}</Cell><Cell>{s.health?<><Status value={s.health.status}/><div>{s.health.checked_at.slice(0,16).replace("T"," ")}</div>{s.health.code&&<div>{readableState(s.health.code)}</div>}</>:"Not checked"}</Cell></tr>)}</Table>:!settings.isLoading&&!settings.error&&<Empty>No automatic draft schedules configured.</Empty>}
 {isSuperAdmin&&settings.data&&<SettingsForm org={org} drivers={drivers} refresh={refresh} settings={settings.data}/>}
 </ControlSection>;
}
export function AutomationPanel({org,drivers,refresh,isSuperAdmin}:Props) {
 const inbox=useQuery({queryKey:["driver-pay",org,"review-inbox"],queryFn:()=>payRpc("driver_pay_review_inbox",{p_org_id:org}),refetchInterval:60000});
 const [filter,setFilter]=usePayMemory("review-driver-"+org,"");
 const tasks=inbox.data?.filter(t=>!filter||t.driver_profile_id===filter)??[];
 return <div className="space-y-4">{inbox.data&&<PaySummary kind="inbox" label="Open reviews" value={tasks.length}>
 {inbox.data.length>=500?"Oldest 500 records · ":""}{filter?"Selected driver":"All drivers"}
 </PaySummary>}
 <ControlSection title="Finance review inbox" description="Live internal review tasks. Completion and scheduling never authorise payment. Up to 500 oldest items are shown.">
 <DriverSelect drivers={drivers} value={filter} onChange={setFilter} all/><LoadState loading={inbox.isLoading} error={inbox.error}/>
 {tasks.length>0?<Table headers={["Driver","Service / approval date","Source","Action required"]}>{tasks.map(t=><tr key={t.kind+":"+t.source_id}><Cell>{driverName(drivers,t.driver_profile_id)}</Cell><Cell>{ukDate(t.service_date??"—")}</Cell><Cell>{reviewSource(t)}</Cell><Cell><Status value={t.code}/></Cell></tr>)}</Table>:!inbox.isLoading&&!inbox.error&&<Empty>No review tasks returned.</Empty>}
 </ControlSection><DraftAutomation org={org} drivers={drivers} refresh={refresh} isSuperAdmin={isSuperAdmin}/></div>;
}
