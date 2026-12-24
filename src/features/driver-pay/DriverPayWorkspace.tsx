import { useState } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { ControlShell,ControlHeader } from "@/features/control/components/shared/ControlShell";
import { PayNavigation,type Tab } from "./PayNavigation";


import { londonDate,monthStart,payRpc } from "./workspaceApi";
import { Field,LoadState,Notice,selectClass,Empty } from "./components/PayShared";
import { OverviewPanel } from "./components/OverviewPanel";
import { EarningsPanel } from "./components/EarningsPanel";
import { ExpensesPanel } from "./components/ExpensesPanel";
import { SettlementsPanel } from "./components/SettlementsPanel";
import { PaymentHistoryPanel } from "./components/PaymentHistoryPanel";
import { FinanceReportsPanel } from "./components/FinanceReportsPanel";
import { AgreementsPanel } from "./components/AgreementsPanel";

import { AutomationPanel } from "./components/AutomationPanel";

import { FinalSettlementPanel } from "./components/FinalSettlementPanel";

import { ProfitabilityPanel } from "./components/ProfitabilityPanel";
import { FinanceAlertsPanel } from "./components/Batch05Controls";

function Workspace({org,orgName,isSuperAdmin,focus,setFocus}:{org:string;orgName:string;isSuperAdmin:boolean;focus:boolean;setFocus:(focus:boolean)=>void}) {
 const client=useQueryClient(),[tab,setTab]=useState<Tab>("Overview"),[from,setFrom]=useState(()=>monthStart(londonDate())),[to,setTo]=useState(londonDate);
 const refresh=()=>{void client.invalidateQueries({queryKey:["driver-pay",org]});};
 const drivers=useQuery({queryKey:["driver-pay",org,"drivers"],queryFn:()=>payRpc("driver_pay_workspace_drivers",{p_org_id:org})});
 const jobs=useQuery({queryKey:["driver-pay",org,"jobs",from,to],enabled:!!from&&!!to&&from<=to&&(tab==="Overview"||tab==="Earnings"),queryFn:()=>payRpc("driver_pay_workspace_jobs",{p_org_id:org,p_from:from,p_to:to})});
 const inbox=useQuery({queryKey:["driver-pay",org,"review-inbox"],queryFn:()=>payRpc("driver_pay_review_inbox",{p_org_id:org}),refetchInterval:60000});
 return <div className="space-y-4">
 {!focus&&<PayNavigation tab={tab} select={setTab} refresh={refresh} count={inbox.data?.length}
   from={from} to={to} setFrom={setFrom} setTo={setTo}/>}
 <LoadState loading={drivers.isLoading} error={drivers.error}/>
 {(tab==="Overview"||tab==="Earnings")&&<LoadState loading={jobs.isLoading} error={jobs.error}/>}
 {drivers.data&&tab==="Overview"&&jobs.data&&<OverviewPanel org={org} drivers={drivers.data} jobs={jobs.data} refresh={refresh}/>}
 {drivers.data&&tab==="Earnings"&&jobs.data&&<EarningsPanel org={org} drivers={drivers.data} jobs={jobs.data} refresh={refresh}/>}
 {drivers.data&&tab==="Expenses"&&<ExpensesPanel org={org} drivers={drivers.data} refresh={refresh}/>}
 {drivers.data&&tab==="Settlements"&&<SettlementsPanel org={org} drivers={drivers.data} refresh={refresh} isSuperAdmin={isSuperAdmin}/>}
 {drivers.data&&tab==="Agreements"&&<AgreementsPanel org={org} orgName={orgName} setFocus={setFocus} drivers={drivers.data} refresh={refresh}/>}
 {drivers.data&&tab==="Payment History"&&<PaymentHistoryPanel org={org} drivers={drivers.data} refresh={refresh}/>}
 {drivers.data&&tab==="Profitability"&&<ProfitabilityPanel org={org} drivers={drivers.data}/>}
 {drivers.data&&tab==="Final settlement"&&<FinalSettlementPanel org={org} drivers={drivers.data} refresh={refresh}/>}
 {drivers.data&&tab==="Review inbox"&&<AutomationPanel org={org} drivers={drivers.data} refresh={refresh} isSuperAdmin={isSuperAdmin}/>}
 {drivers.data&&tab==="Review inbox"&&isSuperAdmin&&<FinanceAlertsPanel org={org} drivers={drivers.data}/>}
 {drivers.data&&tab==="Reports"&&<FinanceReportsPanel org={org} drivers={drivers.data} refresh={refresh} isSuperAdmin={isSuperAdmin}/>}
 </div>;
}
export function DriverPayWorkspace() {
 const { user,isAdmin,isSuperAdmin }=useAuth();
 const [org,setOrg]=useState("");
 // The agreement steps take over the page: header, organisation and tabs step aside.
 const [focus,setFocus]=useState(false);
 const organisations=useQuery({queryKey:["driver-pay-orgs",user?.id,isSuperAdmin],enabled:!!user&&(isAdmin||isSuperAdmin),queryFn:async()=>{
  if(isSuperAdmin){const {data,error}=await supabase.from("organisations").select("id,name").order("name");if(error)throw new Error(error.message);return data??[];}
  const {data:profile,error}=await supabase.from("user_profiles").select("org_id").eq("auth_user_id",user!.id).maybeSingle();
  if(error||!profile?.org_id)throw new Error(error?.message??"No authorised organisation.");
  const {data,error:orgError}=await supabase.from("organisations").select("id,name").eq("id",profile.org_id).maybeSingle();
  if(orgError)throw new Error(orgError.message);
  return [{id:profile.org_id,name:data?.name??"Your organisation"}];
 }});
 // Super admin must explicitly choose; admin never gets a default production
 // or cross-tenant org fallback.
 const selected=isSuperAdmin?org:organisations.data?.[0]?.id??"";
 if(!isAdmin&&!isSuperAdmin)return <Notice error>Staff access required.</Notice>;
 return <ControlShell className={"pay-shell"+(focus?" pay-focus":"")}>{!focus&&<ControlHeader title="Driver Pay & Settlements"/>}
 <LoadState loading={organisations.isLoading} error={organisations.error}/>
 {!focus&&isSuperAdmin&&<Field label="Organisation"><select value={org} className={selectClass} onChange={e=>setOrg(e.target.value)}><option value="">Select organisation</option>{organisations.data?.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
 {!focus&&!isSuperAdmin&&organisations.data?.length===1&&<p className="text-sm text-muted-foreground">{organisations.data[0].name}</p>}
 {selected&&organisations.data?.some(o=>o.id===selected)?<Workspace key={user?.id+":"+selected} org={selected} orgName={organisations.data.find(o=>o.id===selected)?.name??""} isSuperAdmin={isSuperAdmin} focus={focus} setFocus={setFocus}/>:!organisations.isLoading&&!organisations.error&&<Empty>Select an organisation to access its driver pay workspace.</Empty>}
 </ControlShell>;
}
